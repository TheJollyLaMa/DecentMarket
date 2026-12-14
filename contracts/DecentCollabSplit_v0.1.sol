// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title DecentCollabSplit v0.1
 * @notice One collaboration's shared income wallet (DecentMarket#102). Sale proceeds and royalties arrive here as
 * plain transfers of ETH or any ERC-20. Each collaborator's share is fixed when the wallet is created and does not
 * follow later token transfers.
 *
 * Every collaborator claims independently: what they may claim is their share of everything ever received, less
 * what they have already claimed. One collaborator claiming never moves or changes another's money.
 *
 * Prototype safety: the administrator can recover funds held here (for example to migrate a collaboration to a
 * later contract). Recovery is explicit and logged, and it is charged to every collaborator by their share. Money
 * already claimed cannot be taken back, so if a collaborator has by then been paid more than their share, the
 * others each wait for their part of that amount, by share, until later income covers it.
 *
 * Deployed as minimal clones of one verified implementation, one clone per collaboration.
 */
contract DecentCollabSplit_v0_1 is Initializable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant TOTAL_BPS = 10_000;
    uint256 public constant MAX_PAYEES = 20;

    address public admin;
    address[] private _payees;
    /// @notice Share in basis points; all shares sum to 10 000.
    mapping(address => uint16) public shareBps;
    /// @notice Total ever paid out per token (address(0) = ETH).
    mapping(address => uint256) public totalReleased;
    /// @notice Paid out per token per collaborator.
    mapping(address => mapping(address => uint256)) public released;

    event Received(address indexed from, uint256 amount);
    event Released(address indexed token, address indexed account, uint256 amount);
    event AdminRecovered(address indexed token, address indexed to, uint256 amount);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    error InvalidShares();
    error NotAdmin();
    error NothingToRelease();
    error TransferFailed();
    error ZeroAddress();

    constructor() {
        _disableInitializers();
    }

    function initialize(address admin_, address[] calldata payees_, uint16[] calldata sharesBps_) external initializer {
        if (admin_ == address(0)) revert ZeroAddress();
        uint256 count = payees_.length;
        if (count == 0 || count > MAX_PAYEES || count != sharesBps_.length) revert InvalidShares();
        uint256 sum;
        for (uint256 i = 0; i < count; i++) {
            address payee = payees_[i];
            if (payee == address(0)) revert ZeroAddress();
            if (sharesBps_[i] == 0 || shareBps[payee] != 0) revert InvalidShares();
            shareBps[payee] = sharesBps_[i];
            _payees.push(payee);
            sum += sharesBps_[i];
        }
        if (sum != TOTAL_BPS) revert InvalidShares();
        admin = admin_;
        emit AdminTransferred(address(0), admin_);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    function payees() external view returns (address[] memory) {
        return _payees;
    }

    /// @notice What `account` can claim now in `token` (address(0) = ETH).
    function releasable(address token, address account) public view returns (uint256) {
        uint256 held = _balance(token);
        uint256 received = held + totalReleased[token];
        uint256 owed = _owed(token, account, received);
        if (owed == 0) return 0;
        // Only after an administrator recovery can a collaborator have been paid more than their share. That overpaid
        // amount is missing for the others; each of them waits for their part of it, by share, until later income
        // covers it. Someone owed less than their part waits for all they are owed, and the rest of their part
        // passes to the others. The result does not depend on who claims first.
        uint256 count = _payees.length;
        uint256[] memory owedTo = new uint256[](count);
        uint256 overpaid;
        uint256 owedBps;
        for (uint256 i = 0; i < count; i++) {
            address payee = _payees[i];
            uint256 entitled = (received * shareBps[payee]) / TOTAL_BPS;
            uint256 paid = released[token][payee];
            if (paid > entitled) {
                overpaid += paid - entitled;
            } else if (entitled > paid) {
                owedTo[i] = entitled - paid;
                owedBps += shareBps[payee];
            }
        }
        if (overpaid != 0) {
            for (uint256 pass = 0; pass < count; pass++) {
                uint256 dropBps;
                uint256 dropOwed;
                for (uint256 i = 0; i < count; i++) {
                    if (owedTo[i] == 0) continue;
                    if (owedTo[i] <= _part(overpaid, shareBps[_payees[i]], owedBps)) {
                        if (_payees[i] == account) return 0;
                        dropBps += shareBps[_payees[i]];
                        dropOwed += owedTo[i];
                        owedTo[i] = 0;
                    }
                }
                if (dropBps == 0) break;
                owedBps -= dropBps;
                overpaid = overpaid > dropOwed ? overpaid - dropOwed : 0;
            }
            owed -= _part(overpaid, shareBps[account], owedBps);
        }
        return owed > held ? held : owed;
    }

    /// @notice Pay `account` everything it can claim in `token`. Anyone may trigger it; the money goes to `account`.
    function release(address token, address account) external nonReentrant returns (uint256 amount) {
        amount = releasable(token, account);
        if (amount == 0) revert NothingToRelease();
        released[token][account] += amount;
        totalReleased[token] += amount;
        _send(token, account, amount);
        emit Released(token, account, amount);
    }

    /// @notice Prototype recovery: move funds held here. Only the administrator.
    function adminRecover(address token, address to, uint256 amount) external nonReentrant {
        if (msg.sender != admin) revert NotAdmin();
        if (to == address(0)) revert ZeroAddress();
        // Charge the recovery to every collaborator by their share, as if each had been paid that part.
        uint256 charged;
        for (uint256 i = 0; i < _payees.length; i++) {
            uint256 part = (amount * shareBps[_payees[i]]) / TOTAL_BPS;
            released[token][_payees[i]] += part;
            charged += part;
        }
        totalReleased[token] += charged;
        _send(token, to, amount);
        emit AdminRecovered(token, to, amount);
    }

    function transferAdmin(address newAdmin) external {
        if (msg.sender != admin) revert NotAdmin();
        if (newAdmin == address(0)) revert ZeroAddress();
        emit AdminTransferred(admin, newAdmin);
        admin = newAdmin;
    }

    function _owed(address token, address account, uint256 received) private view returns (uint256) {
        uint256 entitled = (received * shareBps[account]) / TOTAL_BPS;
        uint256 paid = released[token][account];
        return entitled > paid ? entitled - paid : 0;
    }

    /// @dev `amount * bps / totalBps`, rounded up so waits always cover the overpaid amount.
    function _part(uint256 amount, uint256 bps, uint256 totalBps) private pure returns (uint256) {
        return (amount * bps + totalBps - 1) / totalBps;
    }

    function _balance(address token) private view returns (uint256) {
        return token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _send(address token, address to, uint256 amount) private {
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}
