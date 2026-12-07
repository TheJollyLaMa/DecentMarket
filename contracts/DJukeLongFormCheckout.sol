// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface ILongFormDJuke {
    struct Request {
        bytes32 songId;
        address payer;
        uint256 amount;
        bool fulfilled;
        uint256 revision;
        address[] recipients;
        uint16[] sharesBps;
    }
    function paymentToken() external view returns (address);
    function fundRouter() external view returns (address);
    function gasWorker() external view returns (address);
    function gasQuoteNonces(address) external view returns (uint256);
    function quote() external view returns (uint256);
    function requestPlayWithGas(bytes32, uint256, uint256, uint256, bytes calldata) external payable returns (uint256);
    function replaceRequest(uint256, bytes32) external;
    function getRequest(uint256) external view returns (Request memory);
}

interface ILongFormFundRouter {
    function fundToken(bytes32, address, uint256) external;
}

/// @notice Atomic long-form surcharge alongside the existing DJuke; no catalog or artist-credit migration.
contract DJukeLongFormCheckout is Ownable2Step, ReentrancyGuard, Pausable, EIP712 {
    using SafeERC20 for IERC20;
    uint256 public constant SURCHARGE = 3_000_000;
    bytes32 public constant PLAYBACK_FUND = keccak256("dbusk-playback");
    bytes32 public constant TOP_TEN_FUND = keccak256("dbusk-top10");
    bytes32 private constant CHECKOUT_TYPEHASH = keccak256(
        "LongFormCheckout(address listener,bytes32 songId,uint256 maxPrice,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant REPLACEMENT_TYPEHASH = keccak256(
        "LongFormReplacement(address listener,uint256 requestId,bytes32 songId,uint256 revision,uint256 deadline)"
    );
    ILongFormDJuke public immutable djuke;
    IERC20 public immutable paymentToken;
    ILongFormFundRouter public immutable fundRouter;
    mapping(uint256 => address) public requestOwners;

    event LongFormRequested(uint256 indexed requestId, address indexed listener, bytes32 indexed songId,
        uint256 basePrice, uint256 surcharge);
    event LongFormReplaced(uint256 indexed requestId, address indexed listener, bytes32 indexed songId);
    event AdministratorRecovery(address indexed token, address indexed recipient, uint256 amount);

    constructor(address jukebox, address admin) Ownable(admin) EIP712("DJukeLongFormCheckout", "1") {
        require(jukebox.code.length > 0, "Invalid DJuke");
        djuke = ILongFormDJuke(jukebox);
        paymentToken = IERC20(djuke.paymentToken());
        fundRouter = ILongFormFundRouter(djuke.fundRouter());
    }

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
        paymentToken.forceApprove(address(fundRouter), SURCHARGE);
        fundRouter.fundToken(PLAYBACK_FUND, address(paymentToken), SURCHARGE / 2);
        fundRouter.fundToken(TOP_TEN_FUND, address(paymentToken), SURCHARGE / 2);
        paymentToken.forceApprove(address(fundRouter), 0);
        requestOwners[requestId] = msg.sender;
        emit LongFormRequested(requestId, msg.sender, songId, price, SURCHARGE);
    }

    function replaceRequest(uint256 requestId, bytes32 songId, uint256 revision, uint256 deadline,
        bytes calldata authorization) external whenNotPaused nonReentrant {
        _deadline(deadline);
        require(requestOwners[requestId] == msg.sender, "Not request owner");
        ILongFormDJuke.Request memory request = djuke.getRequest(requestId);
        require(!request.fulfilled && revision == request.revision, "Request changed");
        require(SignatureChecker.isValidSignatureNow(djuke.gasWorker(), _hashTypedDataV4(keccak256(
            abi.encode(REPLACEMENT_TYPEHASH, msg.sender, requestId, songId, revision, deadline)
        )), authorization), "Invalid replacement authorization");
        djuke.replaceRequest(requestId, songId);
        emit LongFormReplaced(requestId, msg.sender, songId);
    }

    function _deadline(uint256 deadline) private view {
        require(deadline >= block.timestamp && deadline <= block.timestamp + 5 minutes, "Expired authorization");
    }

    function setPaused(bool value) external onlyOwner {
        if (value) _pause(); else _unpause();
    }

    /// @notice Prototype steward recovery for accidental transfers and any core refunds to this checkout.
    function recoverToken(IERC20 token, address recipient, uint256 amount) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid recipient");
        token.safeTransfer(recipient, amount);
        emit AdministratorRecovery(address(token), recipient, amount);
    }
}
