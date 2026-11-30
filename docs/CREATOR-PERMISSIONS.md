# Creator Supporter minter sidecar v0.1

Status: **prototype only; not deployed or enabled.** This replaces the earlier
proposal to move creator Supporters onto a new DecentNFT v0.4 collection.

## Shared collection; separate minter

Creator Supporters are minted into the existing Base DecentNFT v0.2 collection:
`0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B`. Existing token IDs, holders,
balances and collection metadata remain in that contract; there is no migration
or second creator collection. Busking music remains on its separate v0.3
collection.

The sidecar, `CreatorSupporterMinter_v0.1`, is a separate contract with creator
approval, project approval, supply and royalty limits, pause controls, project
provenance and prototype asset recovery. The existing v0.2 admin must grant the
sidecar `DEFAULT_ADMIN_ROLE`; the sidecar uses that authority only to register
Products and mint editions into v0.2. It exposes no arbitrary call or role
forwarding. Its own admin separately manages the creator controls.

**Important v0.2 limitation:** the collection records the sidecar as the
registering creator/minter and its admin retains existing authority to change
token metadata and royalties or mint Product editions. The sidecar records the
actual creator and project. Seller listings and campaign verification must read
that sidecar provenance and cross-check the shared v0.2 collection. Do not
describe v0.2's `creatorOf` as the human creator.

## Creator and project controls

- The sidecar admin explicitly authorizes creators with an edition limit, then
  separately approves each canonical Canopy project ID:
  `decent-project:<lowercase creator wallet>:<project key>`.
- Project keys are case-sensitive and limited to 1-50 ASCII letters, digits,
  `_` or `-`. Approval is a steward attestation after checking the current signed
  public Canopy profile; it is not an on-chain proof of ownership.
- Each creator has a lifetime limit of 10 distinct approved projects by default.
  Revocation stops new mints but does not erase existing NFTs. Reapproval of a
  previously approved project does not consume another slot.
- A creator can register and mint only for their own approved projects. A mint
  records creator/project provenance in the sidecar, while v0.2's `TransferSingle`
  and `TokenRegistered` events identify the sidecar as operator/registering
  creator. Clients verify both event sources and the actual v0.2 token state.
- Optional Agency gifts are opt-in and come from the requested mint amount:
  `floor(amount / 10)`. The creator sees and confirms the configured recipient.
- Royalties pay the creator wallet and are capped at 10%. The listings contract
  separately applies the configured creator-sale fee and resale fee/royalty cap.
- Sidecar pausers can pause creator mints; only its admin can unpause. An admin
  can recover stray assets sent to the sidecar. No live collection state changes
  unless the v0.2 admin separately acts.

## Two-address application wiring

The creator flow has three distinct addresses:

1. `collection`: the existing v0.2 ERC-1155 used for token balances, transfer
   approval, listings and purchases.
2. `minter`: the sidecar used for creator approval, project provenance and
   creator mint transactions.
3. `listings`: the seller-custody marketplace contract, which lists the v0.2
   collection and reads creator identity from the sidecar.

The client checks that `minter.collection()` matches the configured collection,
the sidecar has `DEFAULT_ADMIN_ROLE` on v0.2, and `listings.creatorSource(collection)`
points back to the sidecar. Mint receipts are verified across both emitters:
sidecar creator/project events plus v0.2 Product registration and ERC-1155
transfers. The campaign verifier performs the same cross-contract checks before
accepting a First Project claim.

`community-supporter.json` pins the known v0.2 collection address. Sidecar and
listings addresses remain unset until deployment and separate review. This
preserves an explicit unavailable state; do not fill placeholders or enable the
creator controls before deployment.

## Deployment and activation runbook (not authorized by this document)

After separate review and explicit deployment approval:

1. Deploy `CreatorSupporterMinter_v0.1` with constructor arguments
   `(existingV02Collection, sidecarAdmin, creatorRoyaltyCapBps)`. Record the
   transaction and constructor arguments. Verify the source on BaseScan and
   Sourcify.
2. From the current v0.2 collection admin, grant the deployed sidecar
   `DEFAULT_ADMIN_ROLE`. Confirm the role on-chain. Do not grant the role to a
   frontend or creator wallet.
3. Configure the listings contract to allow the existing v0.2 collection and
   set `creatorSource(v02Collection, sidecar)`. Configure and verify the
   recipient and fee terms before enabling listings.
4. Configure the Market frontend with the v0.2 `collectionAddress`, deployed
   `minterAddress` and listings address. Configure Busking's First Project
   verifier with all three addresses. Preserve campaign journals during any
   worker update.
5. Re-run the local mint/list/purchase and First Project campaign rehearsals.
   Then perform an independently reviewed Base-fork rehearsal. Only after these
   checks should a separately approved live rollout be considered.

## Local validation

```sh
LOCAL_BASE_REHEARSAL=1 npx hardhat test test/DecentNFT_v02.test.js test/DecentNFT_v02_CreatorSupporterMinter.test.js test/DecentSupporterListings_v01.test.js test/CreatorSupporter.test.js
LOCAL_BASE_REHEARSAL=1 BUSKING_CAMPAIGNS_ROOT=/path/to/busking ARTFI_ROOT=/path/to/artfi npx hardhat test test/integration/FirstProjectCampaign.cjs
```

These are synthetic local-chain tests. For the same Studio mint, list, purchase
and receipt-recovery checks against the deployed v0.2 collection and native
USDC bytecode, run `npm run rehearse:creator-supporter:fork`. This uses a
disposable in-process Hardhat fork pinned to Base block **64423918** and checks
its hash. It needs a Base RPC with state at that block (`BASE_FORK_RPC`, default
`https://mainnet.base.org`), not a wallet key. Fork mode does not load `.env`.

The collection admin is simulated only on the fork. The fixture deploys local
copies of the sidecar and listings, grants the **sidecar**, not the creator, the
collection role, and seeds a simulated buyer with fork USDC. The Studio verifies
mint/list/buy receipts, the creator withdraws primary-sale proceeds, and
revoking the sidecar grant leaves the buyer's editions in their wallet.
Fixture addresses, fees, prices and receipts are not production terms or
deployment evidence. No live role, balance or listing changes.
