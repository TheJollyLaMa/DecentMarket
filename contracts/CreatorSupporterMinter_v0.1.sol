// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Address.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import "@openzeppelin/contracts/utils/Strings.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";

/// @dev The subset of the live DecentNFT v0.2 Supporter collection used by the sidecar.
interface IDecentNFTv02 {
    enum TokenKind { Product, Achievement }
    function registerToken(uint256 maxSupply_, string calldata tokenURI_, TokenKind kind_, address royaltyReceiver, uint96 royaltyFeeBps)
        external returns (uint256 tokenId);
    function mintProduct(address to, uint256 tokenId, uint256 amount) external;
    function setTokenRoyalty(uint256 tokenId, address receiver, uint96 feeBps) external;
}

/**
 * @title CreatorSupporterMinter v0.1
 * @notice Creator self-service sidecar for the EXISTING Base DecentNFT v0.2 Supporter
 *         collection. The collection admin grants this contract DEFAULT_ADMIN_ROLE on v0.2;
 *         creators then register and mint their own Product tokens into that shared
 *         collection without holding any v0.2 role. Nothing about v0.2, its existing tokens,
 *         holders or reads changes.
 *
 * Only the creator surface ported from the (superseded, never deployed) DecentNFT v0.4
 * is exposed: creator authorization and limits, steward Canopy project approvals with
 * epoch invalidation on revocation, register-and-mint (optionally with an edition gift),
 * further mints of the caller's own products, capped creator royalty updates, pause and
 * stray-asset recovery. The sidecar never forwards arbitrary calls, never grants or
 * revokes v0.2 roles, never touches Achievement tokens and only mints or re-royalties
 * token IDs it registered itself, for the creator it registered them for.
 *
 * Differences from v0.4 imposed by v0.2 (not upgradeable, admin functions not virtual):
 *   - v0.2 `creatorOf`, `TokenRegistered.creator` and `EditionMinted.minter` record this
 *     sidecar. The creator is recorded here in `productCreator`, `CreatorProductRegistered`
 *     and `CreatorProjectLinked`, and is the token's ERC-2981 royalty receiver.
 *   - v0.2 admins other than this sidecar keep their existing powers and can still mint,
 *     re-royalty or re-URI any token, including creator products. v0.4's admin lock-out
 *     cannot be retrofitted; it is an operational policy for the v0.2 admin instead.
 *   - Pause stops this sidecar only; v0.2 itself has no pause.
 *   - No `multicall`: each creator release is its own transaction.
 */
contract CreatorSupporterMinter_v0_1 is AccessControl, Pausable, ReentrancyGuardTransient, ERC1155Holder, ERC721Holder {
    using SafeERC20 for IERC20;

    bytes32 public constant CREATOR_ROLE = keccak256("CREATOR_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    /// @notice Hard ceiling for the admin-configurable creator royalty cap (10 %).
    uint96 public constant MAX_CREATOR_ROYALTY_BPS = 1_000;
    uint64 public constant INITIAL_CREATOR_PROJECT_LIMIT = 10;

    /// @notice The shared DecentNFT v0.2 collection the sidecar mints into.
    IDecentNFTv02 public immutable collection;

    /// @notice Royalty cap (basis points) applied to creator products.
    uint96 public creatorRoyaltyCapBps;

    /// @notice Approved recipient for optional edition gifts; zero disables gifts.
    address public editionGiftRecipient;

    /// @notice Maximum supply per creator product; zero prevents new registration.
    mapping(address => uint64) public creatorEditionLimit;
    mapping(address => uint64) public creatorProjectLimit;
    mapping(address => uint64) public creatorProjectCount;
    mapping(address => bool) private _creatorProjectLimitInitialized;
    mapping(address => mapping(bytes32 => bool)) private _previouslyApprovedProject;
    mapping(uint256 => address) private _productCreator;
    mapping(uint256 => bytes32) public productProject;
    mapping(address => uint256) private _creatorEpoch;
    mapping(address => mapping(bytes32 => uint256)) private _projectApprovalEpoch;

    event CreatorAuthorized(address indexed creator, uint64 maxEditionsPerProduct);
    event CreatorRevoked(address indexed creator);
    event CreatorProjectLimitUpdated(address indexed creator, uint64 limit);
    event CreatorProjectApproval(
        address indexed creator,
        bytes32 indexed projectHash,
        string projectId,
        bool approved
    );
    event CreatorProjectLinked(uint256 indexed tokenId, address indexed creator, bytes32 indexed projectHash);
    event CreatorProductRegistered(
        uint256 indexed tokenId,
        address indexed creator,
        address indexed royaltyReceiver,
        uint96 royaltyFeeBps,
        uint256 maxSupply
    );
    event CreatorEditionMinted(uint256 indexed tokenId, address indexed creator, address indexed to, uint256 amount);
    event CreatorProductRoyaltyUpdated(uint256 indexed tokenId, address indexed creator, uint96 royaltyFeeBps);
    event CreatorRoyaltyCapUpdated(uint96 capBps);
    event EditionGiftRecipientUpdated(address indexed recipient);
    event CreatorEditionsGifted(
        uint256 indexed tokenId,
        address indexed creator,
        address indexed recipient,
        uint256 amount
    );
    event Recovered(address indexed asset, address indexed to, uint256 tokenId, uint256 amount);

    error NotProductCreator(uint256 tokenId, address account);
    error CreatorNotAuthorized(address creator);
    error CreatorProjectNotApproved(address creator, bytes32 projectHash);
    error CreatorProjectLimitReached(address creator, uint64 limit);
    error InvalidCanopyProjectId();
    error InvalidCreatorSupply(uint256 maxSupply, uint256 limit);
    error InvalidCreatorRoyalty(address receiver, uint96 feeBps, uint96 capBps);
    error RoyaltyCapTooHigh(uint96 capBps);
    error MetadataURIRequired();
    error ZeroAmount();
    error ZeroAddress();
    error InvalidGiftRecipient();
    error GiftRecipientMismatch(address expected, address configured);

    /**
     * @param collection_            Live DecentNFT v0.2 collection (Base: 0xe63E…439B).
     * @param initialAdmin           Sidecar admin (and initial pauser); not a v0.2 role.
     * @param creatorRoyaltyCapBps_  Creator royalty cap, at most MAX_CREATOR_ROYALTY_BPS.
     */
    constructor(address collection_, address initialAdmin, uint96 creatorRoyaltyCapBps_) {
        if (collection_ == address(0) || initialAdmin == address(0)) revert ZeroAddress();
        collection = IDecentNFTv02(collection_);
        _setCreatorRoyaltyCap(creatorRoyaltyCapBps_);
        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(PAUSER_ROLE, initialAdmin);
    }

    // -------------------------------------------------------------------------
    // Creator administration (sidecar DEFAULT_ADMIN_ROLE)
    // -------------------------------------------------------------------------

    /**
     * @notice Grant CREATOR_ROLE and set the per-series supply limit. Each
     *         Canopy project also needs a separate steward approval.
     */
    function authorizeCreator(address creator, uint64 maxEditionsPerProduct)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (creator == address(0)) revert ZeroAddress();
        creatorEditionLimit[creator] = maxEditionsPerProduct;
        _grantRole(CREATOR_ROLE, creator);
        emit CreatorAuthorized(creator, maxEditionsPerProduct);
    }

    /// @notice Adjust the lifetime number of distinct projects a creator may be approved for.
    function setCreatorProjectLimit(address creator, uint64 limit) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (creator == address(0)) revert ZeroAddress();
        _creatorProjectLimitInitialized[creator] = true;
        creatorProjectLimit[creator] = limit;
        emit CreatorProjectLimitUpdated(creator, limit);
    }

    /**
     * @notice Record or revoke a steward-reviewed Canopy wallet/project association.
     *         The steward must verify the public signed record before approval.
     */
    function setCreatorProjectApproval(address creator, string calldata projectId, bool approved)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (creator == address(0)) revert ZeroAddress();
        bytes32 projectHash = _canopyProjectHash(creator, projectId);
        if (approved) {
            if (!hasRole(CREATOR_ROLE, creator)) revert CreatorNotAuthorized(creator);
            if (!_previouslyApprovedProject[creator][projectHash]) {
                uint64 count = creatorProjectCount[creator];
                uint64 limit = creatorProjectLimit[creator];
                if (count >= limit) revert CreatorProjectLimitReached(creator, limit);
                _previouslyApprovedProject[creator][projectHash] = true;
                creatorProjectCount[creator] = count + 1;
            }
        }
        _projectApprovalEpoch[creator][projectHash] = approved ? _creatorEpoch[creator] + 1 : 0;
        emit CreatorProjectApproval(creator, projectHash, projectId, approved);
    }

    /// @notice Revoke a creator. Their existing products stay theirs.
    function revokeCreator(address creator) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _revokeRole(CREATOR_ROLE, creator);
        emit CreatorRevoked(creator);
    }

    function setCreatorRoyaltyCap(uint96 capBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setCreatorRoyaltyCap(capBps);
    }

    /// @notice Set the Agency gift recipient, or zero to disable edition gifts.
    function setEditionGiftRecipient(address recipient) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (recipient == address(this) || recipient == address(collection)) revert InvalidGiftRecipient();
        editionGiftRecipient = recipient;
        emit EditionGiftRecipientUpdated(recipient);
    }

    function pause() external {
        if (!hasRole(PAUSER_ROLE, _msgSender())) _checkRole(DEFAULT_ADMIN_ROLE);
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // -------------------------------------------------------------------------
    // Creator self-service (CREATOR_ROLE)
    // -------------------------------------------------------------------------

    /**
     * @notice Register a new v0.2 Product owned by the caller and mint `amount`
     *         editions to the caller.
     * @param amount          Editions minted now (> 0).
     * @param maxSupply_      Finite supply, 1..maxEditionsPerProduct.
     * @param tokenURI_       Required per-token metadata URI (e.g. `ipfs://<CID>`).
     * @param royaltyReceiver Must be the creator's wallet.
     * @param royaltyFeeBps   Royalty, at most `creatorRoyaltyCapBps`.
     * @param projectHash     Keccak-256 of the approved canonical Canopy project ID.
     */
    function registerAndMintProduct(
        uint256 amount,
        uint256 maxSupply_,
        string calldata tokenURI_,
        address royaltyReceiver,
        uint96 royaltyFeeBps,
        bytes32 projectHash
    ) external whenNotPaused nonReentrant onlyRole(CREATOR_ROLE) returns (uint256 tokenId) {
        return _registerAndMintProduct(amount, maxSupply_, tokenURI_, royaltyReceiver, royaltyFeeBps, projectHash, address(0));
    }

    /**
     * @notice Register and mint with an explicit gift of floor(amount / 10) editions.
     *         The gift is included in `amount`, not added to it.
     * @param expectedRecipient The configured Agency recipient shown to the creator.
     *         Reverts if the recipient was changed or disabled.
     */
    function registerAndMintProductWithGift(
        uint256 amount,
        uint256 maxSupply_,
        string calldata tokenURI_,
        address royaltyReceiver,
        uint96 royaltyFeeBps,
        bytes32 projectHash,
        address expectedRecipient
    ) external whenNotPaused nonReentrant onlyRole(CREATOR_ROLE) returns (uint256 tokenId) {
        _checkGiftRecipient(expectedRecipient);
        return _registerAndMintProduct(amount, maxSupply_, tokenURI_, royaltyReceiver, royaltyFeeBps, projectHash, expectedRecipient);
    }

    /// @notice Mint more editions of the caller's own product, to the caller.
    function mintCreatorProduct(uint256 tokenId, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        onlyRole(CREATOR_ROLE)
    {
        address creator = _requireOwnProduct(tokenId);
        _checkCreatorProject(creator, productProject[tokenId]);
        _creatorMint(creator, tokenId, amount, address(0));
    }

    /// @notice Mint more of the caller's own product with an explicit edition gift.
    function mintCreatorProductWithGift(uint256 tokenId, uint256 amount, address expectedRecipient)
        external
        whenNotPaused
        nonReentrant
        onlyRole(CREATOR_ROLE)
    {
        address creator = _requireOwnProduct(tokenId);
        _checkCreatorProject(creator, productProject[tokenId]);
        _checkGiftRecipient(expectedRecipient);
        _creatorMint(creator, tokenId, amount, expectedRecipient);
    }

    /**
     * @notice Change the caller's own product royalty rate, within the cap. Remains
     *         available after creator revocation and while paused, like v0.4.
     */
    function setCreatorProductRoyalty(uint256 tokenId, address receiver, uint96 feeBps)
        external
        nonReentrant
    {
        address creator = _requireOwnProduct(tokenId);
        _checkCreatorRoyalty(receiver, feeBps);
        collection.setTokenRoyalty(tokenId, receiver, feeBps);
        emit CreatorProductRoyaltyUpdated(tokenId, creator, feeBps);
    }

    // -------------------------------------------------------------------------
    // Admin recovery of stray assets (A Decent Agency prototype policy)
    // -------------------------------------------------------------------------

    function recoverERC20(address token, address to, uint256 amount)
        external
        nonReentrant
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        _checkRecovery(token, to);
        IERC20(token).safeTransfer(to, amount);
        emit Recovered(token, to, 0, amount);
    }

    function recoverERC721(address token, uint256 tokenId, address to)
        external
        nonReentrant
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        _checkRecovery(token, to);
        IERC721(token).safeTransferFrom(address(this), to, tokenId);
        emit Recovered(token, to, tokenId, 1);
    }

    /// @notice Recover ERC-1155 editions sent here by mistake (the sidecar never mints to itself).
    function recoverERC1155(address token, uint256 tokenId, uint256 amount, address to)
        external
        nonReentrant
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        _checkRecovery(token, to);
        IERC1155(token).safeTransferFrom(address(this), to, tokenId, amount, "");
        emit Recovered(token, to, tokenId, amount);
    }

    /// @notice Recover force-sent ETH (the sidecar has no payable entry points).
    function recoverETH(address payable to, uint256 amount)
        external
        nonReentrant
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (to == address(0)) revert ZeroAddress();
        Address.sendValue(to, amount);
        emit Recovered(address(0), to, 0, amount);
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    /// @notice Creator of a sidecar-registered v0.2 token; zero for every other token.
    function productCreator(uint256 tokenId) external view returns (address) {
        return _productCreator[tokenId];
    }

    /// @notice Whether the current creator authorization includes this project.
    function isCreatorProjectApproved(address creator, bytes32 projectHash) public view returns (bool) {
        uint256 approval = _projectApprovalEpoch[creator][projectHash];
        return hasRole(CREATOR_ROLE, creator) && approval != 0 && approval == _creatorEpoch[creator] + 1;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(AccessControl, ERC1155Holder)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    // -------------------------------------------------------------------------
    // Internal
    // -------------------------------------------------------------------------

    function _registerAndMintProduct(
        uint256 amount,
        uint256 maxSupply_,
        string calldata tokenURI_,
        address royaltyReceiver,
        uint96 royaltyFeeBps,
        bytes32 projectHash,
        address giftRecipient
    ) private returns (uint256 tokenId) {
        address creator = _msgSender();
        if (amount == 0) revert ZeroAmount();
        if (bytes(tokenURI_).length == 0) revert MetadataURIRequired();
        _checkCreatorRoyalty(royaltyReceiver, royaltyFeeBps);
        _checkCreatorProject(creator, projectHash);

        uint64 limit = creatorEditionLimit[creator];
        if (maxSupply_ == 0 || maxSupply_ > limit) {
            revert InvalidCreatorSupply(maxSupply_, limit);
        }

        // registerToken sets a per-token royalty only for a nonzero receiver, which
        // _checkCreatorRoyalty guarantees (receiver == creator), including for 0 bps.
        tokenId = collection.registerToken(
            maxSupply_, tokenURI_, IDecentNFTv02.TokenKind.Product, royaltyReceiver, royaltyFeeBps
        );
        _productCreator[tokenId] = creator;
        productProject[tokenId] = projectHash;
        emit CreatorProductRegistered(tokenId, creator, royaltyReceiver, royaltyFeeBps, maxSupply_);
        emit CreatorProjectLinked(tokenId, creator, projectHash);

        _creatorMint(creator, tokenId, amount, giftRecipient);
    }

    function _requireOwnProduct(uint256 tokenId) private view returns (address creator) {
        creator = _msgSender();
        if (_productCreator[tokenId] != creator) revert NotProductCreator(tokenId, creator);
    }

    function _canopyProjectHash(address creator, string calldata projectId) private pure returns (bytes32) {
        bytes memory value = bytes(projectId);
        bytes memory prefix = bytes(string.concat("decent-project:", Strings.toHexString(creator), ":"));
        if (value.length <= prefix.length || value.length > prefix.length + 50) revert InvalidCanopyProjectId();
        for (uint256 i = 0; i < prefix.length; i++) {
            if (value[i] != prefix[i]) revert InvalidCanopyProjectId();
        }
        for (uint256 i = prefix.length; i < value.length; i++) {
            bytes1 c = value[i];
            if (!((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) ||
                  (c >= 0x61 && c <= 0x7a) || c == 0x5f || c == 0x2d)) revert InvalidCanopyProjectId();
        }
        return keccak256(value);
    }

    function _checkCreatorProject(address creator, bytes32 projectHash) private view {
        if (!isCreatorProjectApproved(creator, projectHash)) revert CreatorProjectNotApproved(creator, projectHash);
    }

    function _creatorMint(address creator, uint256 tokenId, uint256 amount, address giftRecipient) private {
        if (amount == 0) revert ZeroAmount();
        uint256 gifted = giftRecipient == address(0) ? 0 : amount / 10;
        _mintEdition(creator, creator, tokenId, amount - gifted);
        if (gifted > 0) _mintEdition(creator, giftRecipient, tokenId, gifted);
        if (giftRecipient != address(0)) emit CreatorEditionsGifted(tokenId, creator, giftRecipient, gifted);
    }

    function _mintEdition(address creator, address to, uint256 tokenId, uint256 amount) private {
        collection.mintProduct(to, tokenId, amount);
        emit CreatorEditionMinted(tokenId, creator, to, amount);
    }

    function _checkGiftRecipient(address expected) private view {
        address configured = editionGiftRecipient;
        if (expected == address(0) || expected != configured) revert GiftRecipientMismatch(expected, configured);
    }

    function _checkCreatorRoyalty(address receiver, uint96 feeBps) private view {
        if (receiver != _msgSender() || feeBps > creatorRoyaltyCapBps) {
            revert InvalidCreatorRoyalty(receiver, feeBps, creatorRoyaltyCapBps);
        }
    }

    function _checkRecovery(address token, address to) private pure {
        if (to == address(0) || token == address(0)) revert ZeroAddress();
    }

    function _setCreatorRoyaltyCap(uint96 capBps) private {
        if (capBps > MAX_CREATOR_ROYALTY_BPS) revert RoyaltyCapTooHigh(capBps);
        creatorRoyaltyCapBps = capBps;
        emit CreatorRoyaltyCapUpdated(capBps);
    }

    function _grantRole(bytes32 role, address account) internal override returns (bool) {
        if (role == CREATOR_ROLE && !_creatorProjectLimitInitialized[account]) {
            _creatorProjectLimitInitialized[account] = true;
            creatorProjectLimit[account] = INITIAL_CREATOR_PROJECT_LIMIT;
            emit CreatorProjectLimitUpdated(account, INITIAL_CREATOR_PROJECT_LIMIT);
        }
        return super._grantRole(role, account);
    }

    function _revokeRole(bytes32 role, address account) internal override returns (bool) {
        bool revoked = super._revokeRole(role, account);
        if (revoked && role == CREATOR_ROLE) {
            delete creatorEditionLimit[account];
            _creatorEpoch[account] += 1;
        }
        return revoked;
    }
}
