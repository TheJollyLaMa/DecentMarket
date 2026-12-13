// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IWatchPartyFundRouter {
    function fundToken(bytes32 fundId, address asset, uint256 amount) external;
}

/// @notice DecentBusking public watch parties: an owner-set rate per five minutes, billed in ten-second increments
/// with a three-minute minimum. The rate is locked at booking; the worker then charges the billable aired time,
/// split evenly between the Playback and Top10 funds, and returns the rest to the listener.
/// @dev The worker signs each booking after checking that the slot is free. Paid length is also the length that
/// airs, so declaring a shorter video only buys a shorter slot.
contract WatchPartyEscrow is Ownable2Step, ReentrancyGuard, Pausable, EIP712 {
    using SafeERC20 for IERC20;
    enum Status { None, Held, Settled, Refunded }
    struct Booking {
        address payer;
        uint64 startAt;
        uint32 videoSeconds;
        uint96 amount;
        bytes32 videoHash;
        Status status;
        uint32 unitPrice;
    }

    uint32 public unitPrice = 1_000_000;
    uint256 public constant UNIT_SECONDS = 5 minutes;
    uint256 public constant BILLING_SECONDS = 10;
    uint256 public constant MIN_BILLABLE_SECONDS = 3 minutes;
    uint256 public constant pricingVersion = 2;
    uint256 public constant MAX_VIDEO_SECONDS = 2 hours;
    uint256 public constant SLOT_SLACK = 15 minutes;
    uint256 public constant REFUND_DELAY = 24 hours;
    bytes32 public constant PLAYBACK_FUND = keccak256("dbusk-playback");
    bytes32 public constant TOP_TEN_FUND = keccak256("dbusk-top10");
    bytes32 private constant BOOKING_TYPEHASH = keccak256(
        "WatchPartyBooking(address payer,bytes32 bookingId,bytes32 videoHash,uint64 startAt,uint32 videoSeconds,uint32 unitPrice,uint256 deadline)"
    );

    IERC20 public immutable paymentToken;
    IWatchPartyFundRouter public immutable fundRouter;
    address public worker;
    mapping(bytes32 => Booking) public bookings;
    uint256 public heldTotal;
    bytes32[] private _held;
    mapping(bytes32 => uint256) private _heldSlot;

    event WatchPartyBooked(bytes32 indexed bookingId, address indexed payer, bytes32 indexed videoHash,
        uint64 startAt, uint32 videoSeconds, uint256 amount);
    event WatchPartySettled(bytes32 indexed bookingId, uint32 playedSeconds, uint256 playback, uint256 topTen, uint256 refunded);
    event WatchPartyRefunded(bytes32 indexed bookingId, address indexed payer, address indexed by, uint256 amount);
    event WorkerUpdated(address indexed worker);
    event UnitPriceUpdated(uint32 previousPrice, uint32 newPrice);
    event AdministratorRecovery(address indexed token, address indexed recipient, uint256 amount);

    constructor(address token, address router, address worker_, address admin)
        Ownable(admin) EIP712("DecentBuskingWatchParty", "2") {
        require(token.code.length > 0 && router.code.length > 0, "Invalid token or router");
        paymentToken = IERC20(token);
        fundRouter = IWatchPartyFundRouter(router);
        _setWorker(worker_);
    }

    function priceFor(uint256 videoSeconds) external view returns (uint256) {
        return _priceFor(videoSeconds, unitPrice);
    }

    function _priceFor(uint256 videoSeconds, uint32 rate) private pure returns (uint256) {
        require(videoSeconds > 0 && videoSeconds <= MAX_VIDEO_SECONDS, "Video length out of range");
        uint256 billable = (videoSeconds + BILLING_SECONDS - 1) / BILLING_SECONDS * BILLING_SECONDS;
        if (billable < MIN_BILLABLE_SECONDS) billable = MIN_BILLABLE_SECONDS;
        return (billable * rate + UNIT_SECONDS - 1) / UNIT_SECONDS;
    }

    function heldBookings() external view returns (bytes32[] memory) { return _held; }

    function book(bytes32 bookingId, bytes32 videoHash, uint64 startAt, uint32 videoSeconds, uint32 quotedUnitPrice,
        uint256 deadline, bytes calldata authorization) external whenNotPaused nonReentrant {
        require(deadline >= block.timestamp && deadline <= block.timestamp + 15 minutes, "Expired authorization");
        require(bookings[bookingId].status == Status.None, "Booking exists");
        require(startAt + 10 minutes >= block.timestamp, "Slot already started");
        require(quotedUnitPrice == unitPrice, "Watch party rate changed");
        require(SignatureChecker.isValidSignatureNow(worker, _hashTypedDataV4(keccak256(abi.encode(
            BOOKING_TYPEHASH, msg.sender, bookingId, videoHash, startAt, videoSeconds, quotedUnitPrice, deadline
        ))), authorization), "Invalid booking authorization");
        uint256 amount = _priceFor(videoSeconds, quotedUnitPrice);
        paymentToken.safeTransferFrom(msg.sender, address(this), amount);
        bookings[bookingId] = Booking(msg.sender, startAt, videoSeconds, uint96(amount), videoHash, Status.Held, quotedUnitPrice);
        _heldSlot[bookingId] = _held.length + 1;
        _held.push(bookingId);
        heldTotal += amount;
        emit WatchPartyBooked(bookingId, msg.sender, videoHash, startAt, videoSeconds, amount);
    }

    /// @notice Charges the seconds that aired (half Playback, half Top10) and refunds the remainder to the payer.
    function settle(bytes32 bookingId, uint32 playedSeconds) external nonReentrant {
        require(msg.sender == worker || msg.sender == owner(), "Not settlement worker");
        Booking storage booking = bookings[bookingId];
        require(booking.status == Status.Held, "Booking not held");
        require(playedSeconds == 0 || block.timestamp >= booking.startAt, "Party has not started");
        uint32 played = playedSeconds > booking.videoSeconds ? booking.videoSeconds : playedSeconds;
        uint256 amount = booking.amount;
        uint256 charge = played == 0 ? 0 : _priceFor(played, booking.unitPrice);
        address payer = booking.payer;
        _close(bookingId, Status.Settled, amount);
        uint256 playback = charge / 2;
        if (charge > 0) {
            paymentToken.forceApprove(address(fundRouter), charge);
            if (playback > 0) fundRouter.fundToken(PLAYBACK_FUND, address(paymentToken), playback);
            fundRouter.fundToken(TOP_TEN_FUND, address(paymentToken), charge - playback);
            paymentToken.forceApprove(address(fundRouter), 0);
        }
        if (amount > charge) paymentToken.safeTransfer(payer, amount - charge);
        emit WatchPartySettled(bookingId, played, playback, charge - playback, amount - charge);
    }

    /// @notice Full refund. The worker or steward may refund at any time; the payer may reclaim a booking that was
    /// never settled once REFUND_DELAY has passed after its slot closed.
    function refund(bytes32 bookingId) external nonReentrant {
        Booking storage booking = bookings[bookingId];
        require(booking.status == Status.Held, "Booking not held");
        require(msg.sender == worker || msg.sender == owner() || (msg.sender == booking.payer &&
            block.timestamp >= uint256(booking.startAt) + booking.videoSeconds + SLOT_SLACK + REFUND_DELAY),
            "Refund not available yet");
        address payer = booking.payer;
        uint256 amount = booking.amount;
        _close(bookingId, Status.Refunded, amount);
        paymentToken.safeTransfer(payer, amount);
        emit WatchPartyRefunded(bookingId, payer, msg.sender, amount);
    }

    function _close(bytes32 bookingId, Status status, uint256 amount) private {
        bookings[bookingId].status = status;
        heldTotal -= amount;
        uint256 slot = _heldSlot[bookingId];
        bytes32 last = _held[_held.length - 1];
        _held[slot - 1] = last;
        _heldSlot[last] = slot;
        _held.pop();
        delete _heldSlot[bookingId];
    }

    function setWorker(address worker_) external onlyOwner { _setWorker(worker_); }

    function setUnitPrice(uint32 newPrice) external onlyOwner {
        require(newPrice > 0, "Invalid watch party rate");
        emit UnitPriceUpdated(unitPrice, newPrice);
        unitPrice = newPrice;
    }

    function _setWorker(address worker_) private {
        require(worker_ != address(0), "Invalid worker");
        worker = worker_;
        emit WorkerUpdated(worker_);
    }

    function setPaused(bool value) external onlyOwner {
        if (value) _pause(); else _unpause();
    }

    /// @notice Prototype steward recovery, including held bookings, per the Decent Agency recovery policy.
    function recoverToken(IERC20 token, address recipient, uint256 amount) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid recipient");
        token.safeTransfer(recipient, amount);
        emit AdministratorRecovery(address(token), recipient, amount);
    }
}
