// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Address.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";

/// @dev The subset of the live DecentNFT v0.3 song collection used by the sidecar.
interface IDecentNFTv03 {
    enum TokenKind { Product, Achievement }
    function registerToken(uint256 maxSupply_, string calldata tokenURI_, TokenKind kind_, address royaltyReceiver, uint96 royaltyFeeBps)
        external returns (uint256 tokenId);
    function mintProduct(address to, uint256 tokenId, uint256 amount) external;
}

/**
 * @title BuskingCollectiveMinter v0.1 (prototype, not deployed)
 * @notice Collective minting sidecar for the EXISTING Base DecentNFT v0.3 song collection
 *         used by DecentBusking. The collection admin grants this contract DEFAULT_ADMIN_ROLE
 *         on v0.3; whitelisted collective minters then register and mint song NFTs into that
 *         same collection, for themselves or on behalf of artists who hold no minting
 *         ability, whenever they want. There is no per-item approval queue and no migration.
 *
 * Mirrors the CreatorSupporterMinter v0.1 sidecar pattern (DecentMarket PR #93) with a
 * collective twist: any active minter may mint for any artist, and the artist (not the
 * minter) is the recorded artist and the token's ERC-2981 royalty receiver.
 *
 * Toward DecentBusking #404 (temporary, expiring, revocable authority):
 *   - MINTER_ROLE grants carry an optional expiry. Expired minters are rejected at once
 *     and anyone may `collapseExpiredMinter` to remove the stale role on-chain.
 *   - Root (sidecar DEFAULT_ADMIN_ROLE) grants/revokes minters; PAUSER_ROLE or root
 *     pauses; only root unpauses.
 *   - The collective keeps minting if root is unavailable; replacing root itself is a
 *     later governance step (see docs/collective-minter.md).
 *
 * The sidecar never forwards arbitrary calls, never grants or revokes v0.3 roles, never
 * touches Achievement tokens, and only mints further editions of token IDs it registered.
 * v0.3 `creatorOf`, `TokenRegistered.creator` and `EditionMinted.minter` record this
 * sidecar; the artist and minter are recorded here in `songArtist`, `songMintedBy` and
 * `CollectiveSongMinted`.
 */
contract BuskingCollectiveMinter_v0_1 is AccessControl, Pausable, ReentrancyGuardTransient, ERC1155Holder, ERC721Holder {
    using SafeERC20 for IERC20;

    bytes32 public constant MINTER_ROLE = keccak256("COLLECTIVE_MINTER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    /// @notice Hard ceiling for the admin-configurable artist royalty cap (10 %).
    uint96 public constant MAX_ARTIST_ROYALTY_BPS = 1_000;
    /// @notice Songs per batch, matching the DecentBusking admin mint queue limit.
    uint256 public constant MAX_BATCH = 20;

    struct SongMint {
        address artist;        // zero = the calling minter (self-mint)
        address recipient;     // zero = the artist
        uint256 amount;        // editions minted now (> 0)
        uint256 maxSupply;     // 1..maxSupplyCap
        string tokenURI;       // required, e.g. ipfs://<CID>
        uint96 royaltyFeeBps;  // royalty to the artist, <= artistRoyaltyCapBps
    }

    /// @notice The shared DecentNFT v0.3 collection the sidecar mints into.
    IDecentNFTv03 public immutable collection;

    uint96 public artistRoyaltyCapBps;
    /// @notice Upper bound on maxSupply for new songs; zero blocks new registrations.
    uint256 public maxSupplyCap;

    /// @notice Unix time after which a minter grant is void; zero = no expiry.
    mapping(address => uint64) public minterExpiresAt;
    mapping(uint256 => address) public songArtist;
    mapping(uint256 => address) public songMintedBy;

    event MinterGranted(address indexed minter, uint64 expiresAt, address indexed grantedBy);
    event MinterRevoked(address indexed minter, address indexed revokedBy);
    event MinterExpiredCollapsed(address indexed minter, uint64 expiredAt, address indexed caller);
    event CollectiveSongMinted(
        uint256 indexed tokenId,
        address indexed artist,
        address indexed mintedBy,
        address recipient,
        uint256 amount,
        uint256 maxSupply,
        uint96 royaltyFeeBps,
        string tokenURI
    );
    event CollectiveEditionsMinted(uint256 indexed tokenId, address indexed artist, address indexed mintedBy, address recipient, uint256 amount);
    event ArtistRoyaltyCapUpdated(uint96 capBps);
    event MaxSupplyCapUpdated(uint256 cap);
    event Recovered(address indexed asset, address indexed to, uint256 tokenId, uint256 amount);

    error MinterNotActive(address account);
    error MinterNotExpired(address minter, uint64 expiresAt);
    error InvalidExpiry(uint64 expiresAt);
    error UseGrantMinter();
    error NotCollectiveSong(uint256 tokenId);
    error InvalidSupply(uint256 maxSupply, uint256 cap);
    error RoyaltyTooHigh(uint96 feeBps, uint96 capBps);
    error RoyaltyCapTooHigh(uint96 capBps);
    error InvalidBatch(uint256 length);
    error InvalidRecipient(address account);
    error MetadataURIRequired();
    error ZeroAmount();
    error ZeroAddress();

    /**
     * @param collection_          Live DecentNFT v0.3 collection (Base: 0x64D5…6fa3).
     * @param rootAdmin            Sidecar root admin (and initial pauser); not a v0.3 role.
     * @param artistRoyaltyCapBps_ Artist royalty cap, at most MAX_ARTIST_ROYALTY_BPS.
     * @param maxSupplyCap_        Maximum editions per new song.
     */
    constructor(address collection_, address rootAdmin, uint96 artistRoyaltyCapBps_, uint256 maxSupplyCap_) {
        if (collection_ == address(0) || rootAdmin == address(0)) revert ZeroAddress();
        collection = IDecentNFTv03(collection_);
        _setArtistRoyaltyCap(artistRoyaltyCapBps_);
        maxSupplyCap = maxSupplyCap_;
        emit MaxSupplyCapUpdated(maxSupplyCap_);
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(PAUSER_ROLE, rootAdmin);
    }

    // -------------------------------------------------------------------------
    // Collective whitelist (root)
    // -------------------------------------------------------------------------

    /// @notice Whitelist (or re-time) a collective minter. `expiresAt` zero = no expiry.
    function grantMinter(address minter, uint64 expiresAt) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (minter == address(0)) revert ZeroAddress();
        if (expiresAt != 0 && expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        minterExpiresAt[minter] = expiresAt;
        _grantRole(MINTER_ROLE, minter);
        emit MinterGranted(minter, expiresAt, _msgSender());
    }

    function revokeMinter(address minter) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _revokeRole(MINTER_ROLE, minter);
        emit MinterRevoked(minter, _msgSender());
    }

    /// @notice Anyone may clear an expired grant so on-chain role reads match reality.
    function collapseExpiredMinter(address minter) external {
        uint64 expiresAt = minterExpiresAt[minter];
        if (!hasRole(MINTER_ROLE, minter) || expiresAt == 0 || block.timestamp < expiresAt) {
            revert MinterNotExpired(minter, expiresAt);
        }
        _revokeRole(MINTER_ROLE, minter);
        emit MinterExpiredCollapsed(minter, expiresAt, _msgSender());
    }

    /// @dev Minter grants must go through grantMinter so an expiry is always recorded.
    function grantRole(bytes32 role, address account) public override {
        if (role == MINTER_ROLE) revert UseGrantMinter();
        super.grantRole(role, account);
    }

    function setArtistRoyaltyCap(uint96 capBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setArtistRoyaltyCap(capBps);
    }

    function setMaxSupplyCap(uint256 cap) external onlyRole(DEFAULT_ADMIN_ROLE) {
        maxSupplyCap = cap;
        emit MaxSupplyCapUpdated(cap);
    }

    function pause() external {
        if (!hasRole(PAUSER_ROLE, _msgSender())) _checkRole(DEFAULT_ADMIN_ROLE);
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // -------------------------------------------------------------------------
    // Collective minting (active MINTER_ROLE)
    // -------------------------------------------------------------------------

    /// @notice Register a new song for `song.artist` (or the caller) and mint editions.
    function registerAndMintSong(SongMint calldata song)
        external
        whenNotPaused
        nonReentrant
        onlyActiveMinter
        returns (uint256 tokenId)
    {
        return _registerAndMint(song);
    }

    /// @notice Register and mint up to MAX_BATCH songs, possibly for different artists.
    function registerAndMintSongsBatch(SongMint[] calldata songs)
        external
        whenNotPaused
        nonReentrant
        onlyActiveMinter
        returns (uint256[] memory tokenIds)
    {
        if (songs.length == 0 || songs.length > MAX_BATCH) revert InvalidBatch(songs.length);
        tokenIds = new uint256[](songs.length);
        for (uint256 i = 0; i < songs.length; i++) tokenIds[i] = _registerAndMint(songs[i]);
    }

    /// @notice Mint more editions of any collective song. `to` zero = the song's artist.
    function mintEditions(uint256 tokenId, address to, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        onlyActiveMinter
    {
        address artist = songArtist[tokenId];
        if (artist == address(0)) revert NotCollectiveSong(tokenId);
        if (amount == 0) revert ZeroAmount();
        address recipient = to == address(0) ? artist : to;
        _checkRecipient(recipient);
        collection.mintProduct(recipient, tokenId, amount);
        emit CollectiveEditionsMinted(tokenId, artist, _msgSender(), recipient, amount);
    }

    // -------------------------------------------------------------------------
    // Root recovery of stray assets (A Decent Agency prototype policy)
    // -------------------------------------------------------------------------

    function recoverERC20(address token, address to, uint256 amount) external nonReentrant onlyRole(DEFAULT_ADMIN_ROLE) {
        _checkRecovery(token, to);
        IERC20(token).safeTransfer(to, amount);
        emit Recovered(token, to, 0, amount);
    }

    function recoverERC721(address token, uint256 tokenId, address to) external nonReentrant onlyRole(DEFAULT_ADMIN_ROLE) {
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
    function recoverETH(address payable to, uint256 amount) external nonReentrant onlyRole(DEFAULT_ADMIN_ROLE) {
        if (to == address(0)) revert ZeroAddress();
        Address.sendValue(to, amount);
        emit Recovered(address(0), to, 0, amount);
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    /// @notice True when `account` holds MINTER_ROLE and its grant has not expired.
    function isActiveMinter(address account) public view returns (bool) {
        if (!hasRole(MINTER_ROLE, account)) return false;
        uint64 expiresAt = minterExpiresAt[account];
        return expiresAt == 0 || block.timestamp < expiresAt;
    }

    function supportsInterface(bytes4 interfaceId) public view override(AccessControl, ERC1155Holder) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    // -------------------------------------------------------------------------
    // Internal
    // -------------------------------------------------------------------------

    modifier onlyActiveMinter() {
        if (!isActiveMinter(_msgSender())) revert MinterNotActive(_msgSender());
        _;
    }

    function _registerAndMint(SongMint calldata song) private returns (uint256 tokenId) {
        address minter = _msgSender();
        address artist = song.artist == address(0) ? minter : song.artist;
        address recipient = song.recipient == address(0) ? artist : song.recipient;
        _checkRecipient(artist);
        _checkRecipient(recipient);
        if (song.amount == 0) revert ZeroAmount();
        if (bytes(song.tokenURI).length == 0) revert MetadataURIRequired();
        if (song.royaltyFeeBps > artistRoyaltyCapBps) revert RoyaltyTooHigh(song.royaltyFeeBps, artistRoyaltyCapBps);
        if (song.maxSupply == 0 || song.maxSupply > maxSupplyCap) revert InvalidSupply(song.maxSupply, maxSupplyCap);

        // A nonzero receiver (the artist) always sets a per-token royalty, even at 0 bps.
        tokenId = collection.registerToken(
            song.maxSupply, song.tokenURI, IDecentNFTv03.TokenKind.Product, artist, song.royaltyFeeBps
        );
        songArtist[tokenId] = artist;
        songMintedBy[tokenId] = minter;
        collection.mintProduct(recipient, tokenId, song.amount);
        emit CollectiveSongMinted(
            tokenId, artist, minter, recipient, song.amount, song.maxSupply, song.royaltyFeeBps, song.tokenURI
        );
    }

    function _checkRecipient(address account) private view {
        if (account == address(0)) revert ZeroAddress();
        if (account == address(this) || account == address(collection)) revert InvalidRecipient(account);
    }

    function _checkRecovery(address token, address to) private pure {
        if (to == address(0) || token == address(0)) revert ZeroAddress();
    }

    function _setArtistRoyaltyCap(uint96 capBps) private {
        if (capBps > MAX_ARTIST_ROYALTY_BPS) revert RoyaltyCapTooHigh(capBps);
        artistRoyaltyCapBps = capBps;
        emit ArtistRoyaltyCapUpdated(capBps);
    }

    function _revokeRole(bytes32 role, address account) internal override returns (bool revoked) {
        revoked = super._revokeRole(role, account);
        if (revoked && role == MINTER_ROLE) delete minterExpiresAt[account];
    }
}
