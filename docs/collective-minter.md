# Busking collective minter (prototype, not deployed)

`contracts/BuskingCollectiveMinter_v0.1.sol` is a sidecar for the **existing**
Base DecentNFT v0.3 song collection
(`0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3`) used by DecentBusking. It
copies the CreatorSupporterMinter v0.1 sidecar pattern (DecentMarket PR #93),
but adapts it for a **collective of whitelisted minters**. Any active minter
can register and mint any song, for themselves or for an artist who cannot
mint, whenever they want.

Tracked under [DecentBusking #404](https://github.com/TheJollyLaMa/DecentBusking/issues/404)
(temporary/expiring authority, succession). **Not live:** nothing has been
deployed and no role has been granted on Base.

## How it replaces the admin mint queue

| Today (admin mint queue) | Collective minter |
| --- | --- |
| Artist submits; one v0.3 admin wallet runs `registerAndMintProductsBatch` | Any active collective minter calls `registerAndMintSong` / `registerAndMintSongsBatch` (≤ 20) |
| Minting stops while the root admin is away | Any active minter can keep minting |
| `creatorOf` = admin wallet | `creatorOf` = sidecar; `songArtist(tokenId)` = artist, `songMintedBy(tokenId)` = minter |
| Royalty receiver chosen per row | Royalty receiver is always the artist, ≤ `artistRoyaltyCapBps` (hard max 10 %) |

Songs land in the same v0.3 collection, so there is no migration. Existing tokens,
holders and reads stay the same. `artist` zero means the caller (self-mint).
`recipient` zero means the artist. `mintEditions` adds editions to any song the
sidecar registered. It cannot mint admin-registered tokens.

## Setup (for a future reviewed rollout only)

1. Deploy `BuskingCollectiveMinter_v0_1(collection, rootAdmin, royaltyCapBps, maxSupplyCap)`.
2. A v0.3 admin calls `grantRole(DEFAULT_ADMIN_ROLE, sidecar)` on v0.3. This is required
   because v0.3 `registerToken`/`mintProduct` require `DEFAULT_ADMIN_ROLE`.
3. Root calls `grantMinter(member, expiresAt)` for each collective member (`0` = no expiry).

To roll back, revoke the sidecar's v0.3 role. Minted songs stay with their holders.

## Permissions matrix

| Action | Root (sidecar admin) | Pauser | Active minter | Expired/revoked minter | Anyone |
| --- | --- | --- | --- | --- | --- |
| `grantMinter` / `revokeMinter` / caps | ✅ | – | – | – | – |
| `collapseExpiredMinter` (expired only) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Register / mint songs for self or any artist | – (unless also minter) | – | ✅ (when unpaused) | ❌ | ❌ |
| `pause` | ✅ | ✅ | – | – | – |
| `unpause` | ✅ | – | – | – | – |
| Recover stray ERC-20/721/1155/ETH | ✅ | – | – | – | – |
| Any v0.3 admin function (roles, URIs, royalties, base URI) | ❌ via sidecar | ❌ | ❌ | ❌ | ❌ |

The generic `grantRole` function cannot grant `MINTER_ROLE`. Use `grantMinter` so
every grant records an expiry.

## Threat model (prototype)

- **Rogue or compromised minter.** A minter can register spam songs or mint extra
  editions of collective songs, up to each song's `maxSupply`. They cannot change
  URIs, royalties or roles, and cannot touch admin-registered tokens. The damage
  is limited by `maxSupplyCap`, the royalty cap, short expiries, and pause and
  revoke. Every mint emits provenance (`CollectiveSongMinted` /
  `CollectiveEditionsMinted`) that names `mintedBy`.
- **Mis-attributed artist.** A minter chooses the artist address, so the
  off-chain artist submission/consent remains the source of truth. Before
  going live, require an artist signature, or at least a queue record that the
  app can check.
- **Sidecar holds v0.3 `DEFAULT_ADMIN_ROLE`.** The sidecar has no forwarding,
  `multicall`, role-granting or URI/royalty functions. It only calls
  `registerToken` and `mintProduct`. Other v0.3 admins keep full power. This is
  an operational policy, not code.
- **Root key loss.** Active minters keep minting until their grants expire.
  They cannot add members or unpause. See succession below.
- **Stray assets.** Root can recover them under the prototype policy. The
  sidecar never mints to itself and has no payable entry point.

## Relationship to #404 succession

- **Expiring authority:** grants expire automatically. `isActiveMinter` returns
  false immediately, and anyone can clear a stale role with
  `collapseExpiredMinter`.
- **Continuity:** the collective keeps the release pipeline running if root is
  unavailable. Use long-lived grants for trusted stewards and short grants for
  trial members.
- **Next steps (not built):** move sidecar `DEFAULT_ADMIN_ROLE` to a steward
  multisig or timelock/governor. That requires a quorum, a voting delay and
  conflict-of-interest rules, and it must not use shared keys. Until that
  ships, root remains the only way to add members, unpause or recover assets.

## Tests

- `test/BuskingCollectiveMinter_v01.test.js` (9 tests): whitelist, self-mint, mint-for-others,
  batch/caps, non-minter rejection, expiry collapse, revoke/renounce, pause, no v0.3
  admin reach / no forwarding, recovery.
- `test/BuskingCollectiveMinter_base_fork.test.js`: local Base fork dry run. It impersonates
  the on-chain v0.3 admin, deploys the sidecar and mints for a non-minter artist.
  Then it revokes the sidecar. Skipped unless `BASE_FORK_RPC` is set:
  `BASE_FORK_RPC=https://base-rpc.publicnode.com npx hardhat test test/BuskingCollectiveMinter_base_fork.test.js`.

## Before going live

1. Security review/audit of the sidecar and the v0.3 admin-role grant.
2. DecentBusking reads: `nft-loader`/`space`/Discord currently treat `creatorOf`
   as the artist. For sidecar songs they must read `songArtist`, or index
   `CollectiveSongMinted`.
3. Busking minter UI or worker: wallet flow for collective members and artist
   consent/signature capture. Show unavailable/error states clearly.
4. Choose the caps, expiry policy and initial members. Decide who holds root
   and the pauser roles, ideally a multisig.
5. Run a reviewed Base deployment and v0.3 role grant, and update `DEPLOYMENTS.md`
   and the ABIs.
