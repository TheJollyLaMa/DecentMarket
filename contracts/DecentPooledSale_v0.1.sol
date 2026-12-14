// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/proxy/Clones.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/Multicall.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IDecentCollabSplit {
    function initialize(address admin, address[] calldata payees, uint16[] calldata sharesBps) external;
}

/**
 * @title DecentPooledSale v0.1
 * @notice One shared primary sale per collaboration token (DecentMarket#102).
 *
 * Every sale has its own figures, chosen when it is opened: which ERC-1155 token, how many editions are in the
 * pool, the price per edition, the payment token and where the proceeds go. Buyers buy from the one pool; they do
 * not choose a collaborator. Proceeds go straight to the sale's `proceeds` address, normally a DecentCollabSplit
 * wallet created here, where each collaborator claims their fixed share independently. The same wallet can be the
 * token's ERC-2981 royalty receiver, so royalties are shared the same way.
 *
 * This contract holds only the unsold pool editions; payments never rest here. `multicall` lets the owner create
 * the collaboration wallet and open the sale in one transaction.
 *
 * Prototype safety: the owner can pause buying, change a price, close a sale (unsold editions go where the owner
 * says) and recover any token or edition that no open sale accounts for.
 */
contract DecentPooledSale_v0_1 is Ownable, ERC1155Holder, Pausable, ReentrancyGuard, Multicall {
    using SafeERC20 for IERC20;

    struct Sale {
        address collection;
        uint256 tokenId;
        address payToken;
        uint256 unitPrice;
        uint256 remaining;
        address proceeds;
        bool open;
    }

    /// @notice Implementation that every collaboration wallet clones.
    address public immutable splitImplementation;
    Sale[] private _sales;
    /// @notice Editions held for open sales: collection => tokenId => quantity.
    mapping(address => mapping(uint256 => uint256)) public pooled;
    /// @notice Latest sale for a token, plus one (0 = none).
    mapping(address => mapping(uint256 => uint256)) public saleIdPlusOne;

    event SplitCreated(address indexed split, address indexed creator, bytes32 salt, address[] payees, uint16[] sharesBps);
    event SaleOpened(uint256 indexed saleId, address indexed collection, uint256 indexed tokenId, uint256 quantity,
        address payToken, uint256 unitPrice, address proceeds);
    event Purchased(uint256 indexed saleId, address indexed buyer, uint256 quantity, uint256 total);
    event PriceChanged(uint256 indexed saleId, uint256 unitPrice);
    event SaleClosed(uint256 indexed saleId, address indexed to, uint256 returnedQuantity);
    event Recovered(address indexed token, uint256 indexed tokenId, address indexed to, uint256 amount);

    error InvalidSale();
    error NotEnoughEditions();
    error PriceAboveLimit();
    error SaleNotOpen();
    error ZeroAddress();

    constructor(address initialOwner, address splitImplementation_) Ownable(initialOwner) {
        if (splitImplementation_ == address(0)) revert ZeroAddress();
        splitImplementation = splitImplementation_;
    }

    // ── Collaboration wallets ────────────────────────────────────────────────────────────────────

    /// @notice Address `createSplit` will give `creator` for `salt`, so it can be set as a royalty receiver first.
    function predictSplit(address creator, bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(splitImplementation, keccak256(abi.encode(creator, salt)));
    }

    /// @notice Create a collaboration wallet with fixed shares (basis points summing to 10 000). This contract's
    /// owner at that moment becomes its recovery administrator.
    function createSplit(address[] calldata payees, uint16[] calldata sharesBps, bytes32 salt) external returns (address split) {
        split = Clones.cloneDeterministic(splitImplementation, keccak256(abi.encode(msg.sender, salt)));
        IDecentCollabSplit(split).initialize(owner(), payees, sharesBps);
        emit SplitCreated(split, msg.sender, salt, payees, sharesBps);
    }

    // ── Sales ────────────────────────────────────────────────────────────────────────────────────

    /// @notice Open a sale for editions already sent to this contract (for example minted straight to it).
    function openSale(address collection, uint256 tokenId, uint256 quantity, address payToken, uint256 unitPrice, address proceeds)
        external onlyOwner returns (uint256 saleId)
    {
        if (collection == address(0) || payToken == address(0) || proceeds == address(0)) revert ZeroAddress();
        if (quantity == 0 || unitPrice == 0) revert InvalidSale();
        uint256 current = saleIdPlusOne[collection][tokenId];
        if (current != 0 && _sales[current - 1].open) revert InvalidSale();
        if (stray(collection, tokenId) < quantity) revert NotEnoughEditions();
        pooled[collection][tokenId] += quantity;
        saleId = _sales.length;
        _sales.push(Sale(collection, tokenId, payToken, unitPrice, quantity, proceeds, true));
        saleIdPlusOne[collection][tokenId] = saleId + 1;
        emit SaleOpened(saleId, collection, tokenId, quantity, payToken, unitPrice, proceeds);
    }

    /// @notice Buy `quantity` editions. `maxTotal` protects the buyer if the price changes before the purchase lands.
    function buy(uint256 saleId, uint256 quantity, uint256 maxTotal) external whenNotPaused nonReentrant {
        Sale storage sale = _open(saleId);
        if (quantity == 0 || quantity > sale.remaining) revert NotEnoughEditions();
        uint256 total = sale.unitPrice * quantity;
        if (total > maxTotal) revert PriceAboveLimit();
        sale.remaining -= quantity;
        pooled[sale.collection][sale.tokenId] -= quantity;
        if (sale.remaining == 0) {
            sale.open = false;
            emit SaleClosed(saleId, address(0), 0);
        }
        IERC20(sale.payToken).safeTransferFrom(msg.sender, sale.proceeds, total);
        IERC1155(sale.collection).safeTransferFrom(address(this), msg.sender, sale.tokenId, quantity, "");
        emit Purchased(saleId, msg.sender, quantity, total);
    }

    function setPrice(uint256 saleId, uint256 unitPrice) external onlyOwner {
        Sale storage sale = _open(saleId);
        if (unitPrice == 0) revert InvalidSale();
        sale.unitPrice = unitPrice;
        emit PriceChanged(saleId, unitPrice);
    }

    /// @notice End a sale and send its unsold editions to `to`.
    function closeSale(uint256 saleId, address to) external onlyOwner nonReentrant {
        Sale storage sale = _open(saleId);
        if (to == address(0)) revert ZeroAddress();
        uint256 left = sale.remaining;
        sale.remaining = 0;
        sale.open = false;
        pooled[sale.collection][sale.tokenId] -= left;
        IERC1155(sale.collection).safeTransferFrom(address(this), to, sale.tokenId, left, "");
        emit SaleClosed(saleId, to, left);
    }

    /// @notice Ownership cannot be given up: open sales would be stranded. Transfer it instead.
    function renounceOwnership() public view override onlyOwner {
        revert InvalidSale();
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ── Recovery ─────────────────────────────────────────────────────────────────────────────────

    /// @notice Editions of a token held here that no open sale accounts for.
    function stray(address collection, uint256 tokenId) public view returns (uint256) {
        return IERC1155(collection).balanceOf(address(this), tokenId) - pooled[collection][tokenId];
    }

    function recoverERC1155(address collection, uint256 tokenId, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount > stray(collection, tokenId)) revert NotEnoughEditions();
        IERC1155(collection).safeTransferFrom(address(this), to, tokenId, amount, "");
        emit Recovered(collection, tokenId, to, amount);
    }

    /// @notice Payments never rest here, so any ERC-20 balance is stray.
    function recoverERC20(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        IERC20(token).safeTransfer(to, amount);
        emit Recovered(token, 0, to, amount);
    }

    // ── Views ────────────────────────────────────────────────────────────────────────────────────

    function saleCount() external view returns (uint256) {
        return _sales.length;
    }

    function getSale(uint256 saleId) external view returns (Sale memory) {
        return _sales[saleId];
    }

    function _open(uint256 saleId) private view returns (Sale storage sale) {
        if (saleId >= _sales.length) revert InvalidSale();
        sale = _sales[saleId];
        if (!sale.open) revert SaleNotOpen();
    }
}
