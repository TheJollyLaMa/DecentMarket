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

`community-supporter.json` pins the v0.2 collection and the live sidecar and
listings addresses recorded in `deployments/creator-supporter-base.json`. The app
still rereads `minter.collection()` and `listings.creatorSource(collection)` and stays
unavailable on any mismatch or missing address. Never fill unreviewed placeholders.

## Deployment and activation runbook (not authorized by this document)

After separate review and explicit deployment approval, use
[`scripts/supporter_rollout_base.js`](../scripts/supporter_rollout_base.js). Each
phase is a dry run unless confirmed, refuses any wallet except the steward, and
records progress in `deployments/creator-supporter-base.json` after every
transaction. Reviewed pilot terms:

| Setting | Value |
| --- | --- |
| Sidecar admin/pauser and listings owner | Canopy steward `0x807061DF657A7697c04045dA7d16D941861cAABc` |
| Creator royalty cap | 5% (500 bps), so every Supporter stays resellable under the 10% combined cap |
| Agency fees | 10% creator sale, 5% resale |
| Fee and edition-gift recipient | `decentagency.eth`, pinned as `0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a` |
| Pay tokens | ETH and Base USDC |

```sh
npm run rehearse:creator-supporter-rollout:fork                  # keyless pinned-fork rehearsal
SUPPORTER_ROLLOUT=check     npm run rollout:creator-supporter:base   # read-only status + app addresses
SUPPORTER_ROLLOUT=deploy    npm run rollout:creator-supporter:base   # add CONFIRM_DEPLOY=yes to broadcast
SUPPORTER_ROLLOUT=configure npm run rollout:creator-supporter:base   # add CONFIRM_DEPLOY=yes to broadcast
SUPPORTER_ROLLOUT=grant     npm run rollout:creator-supporter:base   # add CONFIRM_GRANT=<sidecar address>
```

1. `deploy` creates `CreatorSupporterMinter_v0.1` `(v02, steward, 500)` and
   `DecentSupporterListings_v0.1` `(steward, [USDC], [v02])`. Before each
   broadcast it records the steward nonce, predicted address and ABI-encoded
   constructor arguments. A rerun first resolves that entry: reviewed bytecode at
   the address completes it, a nonce consumed without code is set aside, a
   still-pending transaction stops the run, and an unsent nonce is reused. Other
   code at a recorded address stops the rollout for review.
2. `configure` sets `creatorSource(v02, sidecar)`, the fees and recipient, and the
   edition-gift recipient. It sends only settings that differ, then rereads them.
3. Verify both sources on BaseScan and Sourcify.

   Steps 1–3 are done on Base: sidecar `0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD`,
   listings `0x77a4D39E1926dB9870De6172aB8079c2CfA68946`, both verified (see
   [DEPLOYMENTS.md](../DEPLOYMENTS.md#creator-supporter-sidecar-and-listings-v01-live)).
   Build the standard-JSON input from the build-info named in the artifact's
   `.dbg.json`; older build-info files can hold stale bytecode. Paste
   `encodedConstructorArgs` from the record, because BaseScan's guess can be wrong.
4. `grant` gives the sidecar v0.2 `DEFAULT_ADMIN_ROLE` only when everything above
   holds, both sources match on Sourcify, and `CONFIRM_GRANT` equals the recorded
   sidecar address. Never grant the role to a frontend or creator wallet.
5. `check` must report `ready: true`. Copy its `app` addresses into Market
   `community-supporter.json`, Canopy `community-rewards.json#firstProject` and the
   Busking worker `SUPPORTER_*` variables. Preserve campaign journals during any
   worker update.
6. Re-run the mint/list/purchase and First Project campaign checks against the
   live addresses before announcing creator minting.

   Steps 4–5 are done: grant
   [`0x709e…4c5d`](https://basescan.org/tx/0x709e2f39ece18f789a33aa1612fc6707cfbbde2f43ee02dc842eb53140844c5d)
   (block 64582265); `check` reports `ready: true`; Market and Canopy configs carry
   the addresses. The Busking worker variables wait for its campaign release. For
   step 6, `npm run accept:creator-supporter:live-fork` (set
   `BUSKING_CAMPAIGNS_ROOT` to include the First Project verifier) replays the steward
   authorization, mint, gift, listing, purchase and qualification on a fork of the
   latest block without broadcasting.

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
