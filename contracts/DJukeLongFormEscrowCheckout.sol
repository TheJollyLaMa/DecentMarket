// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "./DJukeLongFormCheckout.sol";

/// @notice Long-form radio slots whose $3 surcharge is escrowed like the DJuke song fee: it reaches the
/// Playback and Top10 funds only after DJuke records the request as played, and is otherwise refundable.
/// @dev DJuke v0.5 resolves single radio requests only through `fulfill` (its head refund is internal and
/// unreachable for this lane), so `fulfilled == true` is proof of playback for requests made here.
contract DJukeLongFormEscrowCheckout is Ownable2Step, ReentrancyGuard, Pausable, EIP712 {
    using SafeERC20 for IERC20;
    enum EscrowStatus { None, Held, Released, Refunded }
    struct Escrow { address listener; uint64 createdAt; EscrowStatus status; }

    uint256 public constant SURCHARGE = 3_000_000;
    uint256 public constant REFUND_DELAY = 24 hours;
    bytes32 public constant PLAYBACK_FUND = keccak256("dbusk-playback");
    bytes32 public constant TOP_TEN_FUND = keccak256("dbusk-top10");
    // Same signed payloads and domain name as the v1 checkout, so the existing site and worker signer work unchanged.
    bytes32 private constant CHECKOUT_TYPEHASH = keccak256(
        "LongFormCheckout(address listener,bytes32 songId,uint256 maxPrice,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant REPLACEMENT_TYPEHASH = keccak256(
        "LongFormReplacement(address listener,uint256 requestId,bytes32 songId,uint256 revision,uint256 deadline)"
    );
    ILongFormDJuke public immutable djuke;
    IERC20 public immutable paymentToken;
    ILongFormFundRouter public immutable fundRouter;
    mapping(uint256 => Escrow) public escrows;
    uint256 public heldTotal;
    uint256[] private _held;
    mapping(uint256 => uint256) private _heldSlot;

    event LongFormRequested(uint256 indexed requestId, address indexed listener, bytes32 indexed songId,
        uint256 basePrice, uint256 surcharge);
    event LongFormReplaced(uint256 indexed requestId, address indexed listener, bytes32 indexed songId);
    event SurchargeReleased(uint256 indexed requestId, uint256 playback, uint256 topTen);
    event SurchargeRefunded(uint256 indexed requestId, address indexed listener, address indexed by, uint256 amount);
    event AdministratorRecovery(address indexed token, address indexed recipient, uint256 amount);

    constructor(address jukebox, address admin) Ownable(admin) EIP712("DJukeLongFormCheckout", "1") {
        require(jukebox.code.length > 0, "Invalid DJuke");
        djuke = ILongFormDJuke(jukebox);
        paymentToken = IERC20(djuke.paymentToken());
        fundRouter = ILongFormFundRouter(djuke.fundRouter());
    }

    function requestOwners(uint256 requestId) external view returns (address) { return escrows[requestId].listener; }
    function heldRequests() external view returns (uint256[] memory) { return _held; }

    function requestPlay(bytes32 songId, uint256 maxPrice, uint256 nonce, uint256 deadline,
        bytes calldata coreSignature, bytes calldata authorization) external whenNotPaused nonReentrant returns (uint256 requestId) {
        _deadline(deadline);
        require(nonce == djuke.gasQuoteNonces(address(this)), "Refresh checkout quote");
        require(SignatureChecker.isValidSignatureNow(djuke.gasWorker(), _hashTypedDataV4(keccak256(
            abi.encode(CHECKOUT_TYPEHASH, msg.sender, songId, maxPrice, nonce, deadline)
        )), authorization), "Invalid listener authorization");
        uint256 price = djuke.quote();
        require(price <= maxPrice, "Price increased");
        paymentToken.safeTransferFrom(msg.sender, address(this), price + SURCHARGE);
        paymentToken.forceApprove(address(djuke), price);
        requestId = djuke.requestPlayWithGas(songId, maxPrice, 0, deadline, coreSignature);
        paymentToken.forceApprove(address(djuke), 0);
        require(escrows[requestId].status == EscrowStatus.None, "Request already escrowed");
        escrows[requestId] = Escrow(msg.sender, uint64(block.timestamp), EscrowStatus.Held);
        _heldSlot[requestId] = _held.length + 1;
        _held.push(requestId);
        heldTotal += SURCHARGE;
        emit LongFormRequested(requestId, msg.sender, songId, price, SURCHARGE);
    }

    function replaceRequest(uint256 requestId, bytes32 songId, uint256 revision, uint256 deadline,
        bytes calldata authorization) external whenNotPaused nonReentrant {
        _deadline(deadline);
        Escrow storage escrow = escrows[requestId];
        require(escrow.listener == msg.sender && escrow.status == EscrowStatus.Held, "Not request owner");
        ILongFormDJuke.Request memory request = djuke.getRequest(requestId);
        require(!request.fulfilled && revision == request.revision, "Request changed");
        require(SignatureChecker.isValidSignatureNow(djuke.gasWorker(), _hashTypedDataV4(keccak256(
            abi.encode(REPLACEMENT_TYPEHASH, msg.sender, requestId, songId, revision, deadline)
        )), authorization), "Invalid replacement authorization");
        djuke.replaceRequest(requestId, songId);
        emit LongFormReplaced(requestId, msg.sender, songId);
    }

    /// @notice Anyone may forward a played slot's surcharge to the funds; nothing moves before DJuke settles it.
    function releaseSurcharge(uint256 requestId) external nonReentrant {
        require(escrows[requestId].status == EscrowStatus.Held, "Surcharge not held");
        require(djuke.getRequest(requestId).fulfilled, "Slot not played yet");
        _close(requestId, EscrowStatus.Released);
        uint256 playback = SURCHARGE / 2;
        paymentToken.forceApprove(address(fundRouter), SURCHARGE);
        fundRouter.fundToken(PLAYBACK_FUND, address(paymentToken), playback);
        fundRouter.fundToken(TOP_TEN_FUND, address(paymentToken), SURCHARGE - playback);
        paymentToken.forceApprove(address(fundRouter), 0);
        emit SurchargeReleased(requestId, playback, SURCHARGE - playback);
    }

    /// @notice Returns an unplayed slot's surcharge to its listener. The worker or steward may do so when a slot
    /// cannot be delivered; the listener may reclaim it themself once REFUND_DELAY passes without playback.
    function refundSurcharge(uint256 requestId) external nonReentrant {
        Escrow storage escrow = escrows[requestId];
        require(escrow.status == EscrowStatus.Held, "Surcharge not held");
        require(!djuke.getRequest(requestId).fulfilled, "Slot already played");
        require(msg.sender == owner() || msg.sender == djuke.gasWorker() ||
            (msg.sender == escrow.listener && block.timestamp >= escrow.createdAt + REFUND_DELAY), "Refund not available yet");
        address listener = escrow.listener;
        _close(requestId, EscrowStatus.Refunded);
        paymentToken.safeTransfer(listener, SURCHARGE);
        emit SurchargeRefunded(requestId, listener, msg.sender, SURCHARGE);
    }

    function _close(uint256 requestId, EscrowStatus status) private {
        escrows[requestId].status = status;
        heldTotal -= SURCHARGE;
        uint256 slot = _heldSlot[requestId];
        uint256 last = _held[_held.length - 1];
        _held[slot - 1] = last;
        _heldSlot[last] = slot;
        _held.pop();
        delete _heldSlot[requestId];
    }

    function _deadline(uint256 deadline) private view {
        require(deadline >= block.timestamp && deadline <= block.timestamp + 5 minutes, "Expired authorization");
    }

    function setPaused(bool value) external onlyOwner {
        if (value) _pause(); else _unpause();
    }

    /// @notice Prototype steward recovery, including escrowed surcharges, per the Decent Agency recovery policy.
    function recoverToken(IERC20 token, address recipient, uint256 amount) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid recipient");
        token.safeTransfer(recipient, amount);
        emit AdministratorRecovery(address(token), recipient, amount);
    }
}
