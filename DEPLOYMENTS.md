# DecentMarket — Deployment Log

Single source of truth for all on-chain deployments of DecentMarket smart contracts.

---

## Deployed Contracts

| Network | Contract | Version | Address | ABI | Explorer |
|---------|----------|---------|---------|-----|----------|
| Polygon Mainnet (retired) | DecentNFT | v0.1 | `0x4cE20F0bbF7eA38488F9c9555EfD2b502E86A53E` | not tracked in repo | [Polygonscan](https://polygonscan.com/address/0x4cE20F0bbF7eA38488F9c9555EfD2b502E86A53E) |
| Optimism Mainnet (retired) | DecentNFT | v0.2 | `0xe870f7b1D10C41dbc6b75598a5308B9a2Bb52958` | `abis/DecentNFT_v0.2.json` | [Optimism Etherscan](https://optimistic.etherscan.io/address/0xe870f7b1D10C41dbc6b75598a5308B9a2Bb52958) |
| Optimism Mainnet (retired) | DecentEscrow | v0.1 | `0x23A457AD3C33d68E4fAd2FCa7c5d9a511E0C350e` | `abis/DecentEscrow_v0.1.json` | [Optimism Etherscan](https://optimistic.etherscan.io/address/0x23A457AD3C33d68E4fAd2FCa7c5d9a511E0C350e) |
| Base Mainnet | DecentNFT | v0.2 | `0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B` | legacy app collection | [BaseScan](https://basescan.org/address/0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B) |
| Base Mainnet | DecentNFT | v0.3 | `0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3` | `abis/DecentNFT_v0.3.json` | [BaseScan](https://basescan.org/address/0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3) |
| Base Mainnet | DecentJukeBox | v0.1 | `0x153ef59a57C9A88cbB7822252B5d9D0B11E48F0E` | `abis/DecentJukeBox_v0.1.json` | [BaseScan](https://basescan.org/address/0x153ef59a57C9A88cbB7822252B5d9D0B11E48F0E) |
| Base Mainnet | DeVert | v0.1 | `0x135Cbc573F87637158eb3186C87c584fb0B34CD9` | `abis/DeVert_v0.1.json` | [BaseScan](https://basescan.org/address/0x135Cbc573F87637158eb3186C87c584fb0B34CD9) |
| Base Mainnet | DeVertQueue | v0.1 | `0x9ebf98367319E6c8b15b5517d808CCfEb3dddA61` | `abis/DeVertQueue_v0.1.json` | [BaseScan verified source](https://basescan.org/address/0x9ebf98367319E6c8b15b5517d808CCfEb3dddA61#code) |
| Base Mainnet | DeVertQueue | v0.2 | `0xe54609f022A8D760417E7cc0Eea6360b6E1D11Bb` | `abis/DeVertQueue_v0.2.json` | [BaseScan verified source](https://basescan.org/address/0xe54609f022A8D760417E7cc0Eea6360b6E1D11Bb#code) |
| Base Mainnet | DecentBuskingTipRouter | v0.1 | `0xAa0207731e9F836273634F7B08cE87FfAA125183` | `abis/DecentBuskingTipRouter.json` | [BaseScan verified source (exact match)](https://basescan.org/address/0xAa0207731e9F836273634F7B08cE87FfAA125183#code) |
| Base Mainnet | DecentBuskingTipRouter | v0.2 | `0xf774E24cda0732Fa57B167A57D30204842df30DD` | `abis/DecentBuskingTipRouter_v0.2.json` | [Sourcify exact match](https://repo.sourcify.dev/8453/0xf774E24cda0732Fa57B167A57D30204842df30DD) |
| Base Mainnet | DecentSongSplitWalletFactory | v0.1 | `0x05D1151d75b4369343f983F5F0233bdcEc5ba84A` | `abis/DecentSongSplitWalletFactory_v0.1.json` | [Sourcify exact match](https://repo.sourcify.dev/8453/0x05D1151d75b4369343f983F5F0233bdcEc5ba84A) |
| Base Mainnet | CreatorSupporterMinter (v0.2 sidecar) | v0.1 | `0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD` | inline in `js/` clients | [BaseScan verified source](https://basescan.org/address/0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD#code) |
| Base Mainnet | DecentSupporterListings | v0.1 | `0x77a4D39E1926dB9870De6172aB8079c2CfA68946` | inline in `js/` clients | [BaseScan verified source](https://basescan.org/address/0x77a4D39E1926dB9870De6172aB8079c2CfA68946#code) |
| Base Mainnet | DecentPooledSale (per-sale pooled DVert editions, #102) | v0.1 | `0x01718253239f2C94913da8Ace63CbA0B64668791` | `abis/DecentPooledSale_v0.1.json` | [BaseScan verified source](https://basescan.org/address/0x01718253239f2C94913da8Ace63CbA0B64668791#code) |
| Base Mainnet | DecentCollabSplit (clone implementation; one clone per collaboration) | v0.1 | `0xA83BB2434d55d7992c68Cd6D91B51628c306e13F` | `abis/DecentCollabSplit_v0.1.json` | [BaseScan verified source](https://basescan.org/address/0xA83BB2434d55d7992c68Cd6D91B51628c306e13F#code) |
| Base Mainnet | DecentBaskets (redeemable Supporter baskets, #114) | v0.1 | `0x435a9c0dB7234E31AF25cA4aDbEa86366C202E0b` | `abis/DecentBaskets_v0.1.json` | [BaseScan verified source](https://basescan.org/address/0x435a9c0dB7234E31AF25cA4aDbEa86366C202E0b#code) |

Everything in the Decent ecosystem now runs on Base. Polygon and Optimism rows
are retired legacy history only; they are not used and receive no new listings.
The Market app configures only Base (8453). The retired Polygon deploy script is
kept for reference in `scripts/legacy/polygon/`.

### DecentBaskets v0.1

Deployed January 1, 2027 by decentagency.eth `0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a`
([transaction](https://basescan.org/tx/0x7776d4f8664565685e1cc9b699a96430b293fd585bde2a37a422dee3951d26bc)).
The Agency is the administrator and the 10% resale recipient; prices are in Base USDC.
A Base-fork rehearsal (`scripts/rehearse_decent_baskets_fork.js`) used real Supporter editions and USDC. It checked
the exact pack, the maker's royalty-free first sale, a 10% resale, the exact unpack, a blocked pack while paused, blocked
recovery of reserved assets, stray recovery and an emergency return. On mainnet, basket 1 held one Supporter #85 and
was unpacked back to the Agency; the approval was revoked
([pack](https://basescan.org/tx/0xebe3ee486da2c825905cf8911aefc8704046ad95e74c0bcf75ba60a6f0fd769c),
[unpack](https://basescan.org/tx/0x9f5d894b6837fcf06c0110de35b64655a76904189b1c7e88944ec4fff32f2a34)).
Record: `deployments/decent-baskets-base.json`.

### DeVert paid queue v0.1

Deployed October 17, 2026, transaction
[`0x787351b818b6621bd1ced2606d825aab6b8d18fc40c6a455d370c14a5b0706bf`](https://basescan.org/tx/0x787351b818b6621bd1ced2606d825aab6b8d18fc40c6a455d370c14a5b0706bf),
block 52722248. Constructor arguments are recorded in
[`deployments/devert-queue-base.json`](deployments/devert-queue-base.json).
The verified compiler is Solidity 0.8.26, optimizer 200 runs, Cancun EVM.
The admin is `0x807061DF657A7697c04045dA7d16D941861cAABc`; the fulfiller is
`0x4894698f2B5cAF13Fad4Aa8fbaFE3618b960909F`. Roles and dependencies were
independently read back after deployment.

This independent FIFO queue does not replace the campaign source. Requests
require an active explicitly approved campaign and reserve native Base USDC
until the trusted radio fulfiller attests completed audible playback. Starting
price is 1 USDC, doubling per seven pending requests, with a bounded 128-position
window. Expiry does not invalidate purchased playback. Removal authorizes a
full refund to each payer for their unplayed requests, including while paused.
There is no automatic waiting-time refund or administrative withdrawal.
Completed payments route 45% playback, 45% Top 10, 8% pinners and 2% repo
development through the existing settlement router.

Validation: eight contract unit tests plus a Base fork rehearsal purchasing
against the deployed campaign source, settling through the deployed router and
claiming a removed-request refund. Run
`BASE_FORK_RPC=https://mainnet.base.org npx hardhat test test/DeVertQueue_base_fork.test.js`.
The rehearsal mines a local block before calls; no mainnet transaction is sent.
The authorized $1 live test passed on October 17, 2026, with automatic
[settlement](https://basescan.org/tx/0xd3bb497a52c16d3854710e453ffe5f62c4e8a5229cc06b04a6129adf74e936cd).
Public checkout was subsequently disabled because v0.1 does not distinguish
normal-slot bumps from double-price immediate plays. Existing purchases remain
valid; do not reinterpret their purchased priority.
Verification uses `ETHERSCAN_API_KEY` with Etherscan V2.

### DeVert paid queue v0.2 (deployed, checkout disabled)

Deployed October 17, 2026, [transaction](https://basescan.org/tx/0x48e8c5ce12cefc8a735e9af016d5475ac290db50e2924bba9d54fd9fc58b5240),
block 52723789. The [deployment record](deployments/devert-queue-v02-base.json)
includes constructor arguments. Source is verified on Basescan using Solidity
0.8.26, optimizer 200 runs, Cancun EVM. Roles, dependency addresses, 1 USDC bump
quote, 2 USDC immediate quote, zero pending requests and worker gas were
independently read back. The operator authorized deployment and read-only
publication only; no new live paid acceptance request has been submitted.

The campaign contract and $5 USDC/week campaign purchases are unchanged.
`contracts/DeVertQueue_v0.2.sol` adds two separate FIFO tiers:

- `tier=0`: queue bump at the base quote, for the next normal advert-break slot.
- `tier=1`: immediate extra break after the current recording, costing exactly
  twice that quote. Immediate requests take priority before playback starts;
  no request interrupts audio already playing or a protected show.

The shared base quote is $1 times `2 ** floor(pendingCount / 7)` across both
tiers. `quoteForTier` exposes exact quotes and `headRequestIdForTier` exposes
each tier's FIFO head. Settlement enforces FIFO per tier, rather than a global
head that would prevent an immediate play from settling ahead of an older bump.
Escrow, immutable purchased media, moderation roles, payer-only removal refunds,
128-position scan bounds, unique playback proofs and 45/45/8/2 routing are
preserved. The fulfiller still attests naturally completed playback; scheduling
timing is enforced by the radio, not independently proven on-chain.

Validation: six v0.2 unit tests plus the unchanged eight v0.1 unit tests, and
local Base-fork settlement/refund rehearsals for both versions. The fork test
funds an impersonated payer only within Hardhat when necessary; it never sends
a mainnet transaction.

Use `DEVERT_QUEUE_VERSION=2` with `scripts/deploy_devert_queue.js` for a dry run.
Separate authorization and `CONFIRM_DEPLOY=yes` are required to broadcast.
The script checks that the legacy queue's pending count and USDC reserves are
empty and writes a new `deployments/devert-queue-v02-base.json` record rather
than overwriting the verified v0.1 deployment. Configure the worker with the
new address and version 2, retain checkout disabled, and perform separately
authorized live acceptance of both tiers before enabling it.

### DeVert v0.1 (Deployed, Paused)

DeVert v0.1 is deployed on Base but remains paused and is not live. Address:
`0x135Cbc573F87637158eb3186C87c584fb0B34CD9`. Deployment transaction:
`0x4850be6aa2539550b74800eebc47e8636dbd9eac92a71f9fd64a9026427dfeb4`, block
`52453922`. The deployed code and roles were independently verified. The project
owner `0x807061DF657A7697c04045dA7d16D941861cAABc` has the admin role; the
existing DJuke fulfiller `0x4894698f2B5cAF13Fad4Aa8fbaFE3618b960909F` has the
DeVert scheduler role. Deployment metadata is in
`deployments/devert-v01-base.json`.

Each campaign purchase also includes a separate Base ETH scheduler top-up. The
checkout quotes 500,000 scheduler gas units at the current fee cap; the contract
checks that the attached value covers the included transaction's effective gas
price and forwards the full amount to the scheduler wallet. Any fee-cap surplus
stays in that wallet as operating reserve. This does not change the USDC offer,
the 45/45/8/2 split, or the advertiser's separate transaction gas cost. Only set
the public app's DeVert address and unpause after main-radio staging playback,
durable impression recovery, and role/expiry/overbid checks pass. The public
checkout address remains unset; no campaign purchase or ad playback has occurred.

### DecentBusking tip router v0.1 (deployed, not yet enabled in the app)

Deployed November 14, 2026, transaction
[`0xb046e5c7197eecc3318f1667f6df6dee39114a941aed30ce4365c4ff86e9030f`](https://basescan.org/tx/0xb046e5c7197eecc3318f1667f6df6dee39114a941aed30ce4365c4ff86e9030f),
block 57465793; the contract has code at that block and none at the block before.
The [deployment record](deployments/busking-tip-router-base.json) holds the
address, start block, compiler settings and source hash. Solidity 0.8.26,
optimizer 200 runs, Cancun EVM, no imports. The source is
[verified on BaseScan as an exact match](https://basescan.org/address/0xAa0207731e9F836273634F7B08cE87FfAA125183#code)
(single-file form, MIT license, no constructor arguments), and BaseScan's ABI
equals `abis/DecentBuskingTipRouter.json`. The deployer
`0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a` has no
special role: the router has no owner, fee, pause, allowlist, upgrade path or
storage, and no receive/fallback function.

`tip(address recipient, uint8 sourceKind, string contextRef)` forwards 100% of the
attached ETH to `recipient` in the same transaction and emits
`TipSent(sender, recipient, contextId, sourceKind, amount, contextRef)` with
`contextId = keccak256(contextRef)`, so a ledger can tell a live-show, radio or
archive tip from a plain wallet transfer. Source kinds: 0 live show, 1 radio
play, 2 archived recording. The contract rejects a zero recipient, a zero amount,
an unknown source kind and an empty or over-256-byte reference, and reverts the
whole tip if the recipient refuses the payment, so an event always means the
money was delivered. Canonical references are
`decentbusking:live:<bookingId>` and
`decentbusking:<radio|archive>:<chainId>:<collection>:<tokenId>`; the ledger
checks them off-chain. A wallet may tip itself, so apps should not celebrate
tips whose sender equals their recipient.

Validation: 16 unit tests (`test/DecentBuskingTipRouter.test.js`), the existing
escrow tests, a local rehearsal of `scripts/deploy_busking_tip_router.js`, and
DecentBusking's own `js/tip-protocol.mjs` receipt verifier accepting real router
receipts for live, radio and archive tips while rejecting any mismatched amount,
recipient, payer, source or router. The deploy script is a dry run unless
`CONFIRM_DEPLOY=yes` is set, saves the record before running its post-deploy
checks, and refuses a second Base deployment unless `ALLOW_REDEPLOY=yes`.

Rehearsal on November 14, 2026: three real tips totalling 0.000012 ETH, sent from
the deployer to the DecentBusking admin wallet
`0x807061DF657A7697c04045dA7d16D941861cAABc` (the tip wallet of the radio tracks
used). A radio tip for track #12 (0.000005 ETH,
[`0x728b…9e0e`](https://basescan.org/tx/0x728ba31b4f74ddd40d3d3f58976e61db41f51b6206ace5a15143b5ec93e09e0e),
block 57490129) and an archive tip for track #11 (0.000004 ETH,
[`0x6361…4f7b`](https://basescan.org/tx/0x6361ffdd356b365f9bde623c1af7d6790bd6f1f960eb813c335c60d166c04f7b),
block 57490808) were verified by DecentBusking's tip ledger and source resolver.
A tip labelled as an invented live show (0.000003 ETH,
[`0xb146…77f7`](https://basescan.org/tx/0xb146d1b5c97693683c14169afe7b338e9b5a0c8ea77bf4c77fc60862408c77f7),
block 57490820) was refused as a mismatch. In each tip's block the recipient's
balance rose by exactly the tip amount. Started from block 57465793 on public RPC
only, the ledger was ready and caught up in about 7 seconds and totalled 0.000009
ETH attributed and 0.000003 ETH unattributed. Not yet proven: a real live-show tip
to a booked performer's wallet, the site's tip button and interrupted-tip
recheck, and the render worker settings.

Release order, which must not be skipped:

1. Deploy and verify the source (done; this entry).
2. Set the render worker's `TIP_ROUTER_ADDRESS=0xAa0207731e9F836273634F7B08cE87FfAA125183`
   and `TIP_START_BLOCK=57465793`, next to the existing
   `LIVE_PERFORMANCE_ESCROW_ADDRESS`. The worker's RPC must serve historical
   `eth_getCode` and `eth_getLogs` at that block.
3. Wait until the worker's tip ledger reports ready and caught up, with no
   entries that still need restoring.
4. Only then set the public `tipRouterAddress` in the DecentBusking
   `decent.config.js`, refresh the frontend cache version, and rehearse live,
   radio, archive and interrupted tips through the site (the router and ledger
   themselves were rehearsed on November 14; see above). That site change needs
   explicit approval.

Direct wallet transfers that happened before the router are never backfilled.

### DecentBusking tip router v0.2 (split, USDC and NFT gifts)

Deployed November 23, 2026 at `0xf774E24cda0732Fa57B167A57D30204842df30DD`,
transaction
[`0xa750…5abc`](https://basescan.org/tx/0xa75061804bd64f41ed8d375c3880d5fbce7413aebe6fe203eb1d946854465abc),
block 61220951. Source is an
[exact match on Sourcify](https://repo.sourcify.dev/8453/0xf774E24cda0732Fa57B167A57D30204842df30DD)
(creation and runtime); the BaseScan relay hit its daily limit. ABI:
`abis/DecentBuskingTipRouter_v0.2.json`; record:
[deployments/busking-tip-router-v02-base.json](deployments/busking-tip-router-v02-base.json).
Constructor: owner `0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a`, allowed tokens
`[Base USDC]`.

Adds `tipSplit` (ETH by song shares, DJuke `configureSong` rules), `tipToken` /
`tipTokenSplit` for allowlisted ERC-20s and `giftNfts` (up to 32 ERC-721/1155
gifts). Custody-free: every transfer goes from the tipper to the recipients in
the same call; there is no receive/fallback, NFT receiver hook, recovery or
withdrawal function. The owner can only allow or disallow ERC-20 tokens.
Post-deploy checks confirmed the runtime code equals the compiled artifact and
11 read-only simulations behaved as expected. The worker reads it via
`TIP_SPLIT_ROUTER_ADDRESS` / `TIP_SPLIT_START_BLOCK`; the site enables it via
`tipSplitRouterAddress`.

### Song split wallets v0.1 (DMTv song splits)

Deployed November 23, 2026: factory `0x05D1151d75b4369343f983F5F0233bdcEc5ba84A`,
wallet implementation `0xC42D8aAE0EF078cAe573824CA784Da2e9743Da6D`, transaction
[`0x0655…6ba1`](https://basescan.org/tx/0x0655a0e586e9a636f1483e92c86f619ab2b33ab66d372c42b6d2e58093c06ba1),
block 61335876. Both are exact matches on Sourcify (creation and runtime). ABIs:
`abis/DecentSongSplitWalletFactory_v0.1.json`, `abis/DecentSongSplitWallet_v0.1.json`;
record: [deployments/song-split-wallets-v01-base.json](deployments/song-split-wallets-v01-base.json).
Owner `0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a` (`Ownable2Step`).

Lets single-address payers such as the DMTv escrow (`0x82a21D2039C239d141a26Fa82999bFC2b295aba6`)
honor a song's split. `walletFor(recipients, sharesBps)` predicts a deterministic
EIP-1167 clone (salt `keccak256(abi.encode(recipients, sharesBps))`, DJuke
`configureSong` rules: 1–16 unique non-zero recipients, shares total 10000);
`createWallet` is permissionless and idempotent. Each wallet's permissionless
`distribute(token)` pays its whole balance by share (the last recipient takes rounding).
Wallets hold funds between payment and distribution, so the factory owner can
`recover` native or ERC-20 balances (prototype recovery policy). Post-deploy checks
confirmed code equals the compiled artifacts, the implementation is locked and the
off-chain CREATE2 prediction matches. The DecentBusking worker reads it via
`SONG_SPLIT_WALLET_FACTORY` / `SONG_SPLIT_WALLET_IMPLEMENTATION`; the site via
`songSplitWalletFactory` / `songSplitWalletImplementation`.

### Creator Supporter sidecar and listings v0.1 (live)

Deployed December 1, 2026 by the Canopy steward
`0x807061DF657A7697c04045dA7d16D941861cAABc` with
[`scripts/supporter_rollout_base.js`](scripts/supporter_rollout_base.js); record:
[deployments/creator-supporter-base.json](deployments/creator-supporter-base.json).

| Contract | Address | Transaction | Block |
| --- | --- | --- | --- |
| `CreatorSupporterMinter_v0_1(v02, steward, 500)` | `0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD` | [`0xf79f…ae24`](https://basescan.org/tx/0xf79f6dc03f69087f81ad3613e13874e26bea46d58b09071f001ab1665975ae24) | 64577285 |
| `DecentSupporterListings_v0_1(steward, [USDC], [v02])` | `0x77a4D39E1926dB9870De6172aB8079c2CfA68946` | [`0xc56c…4914`](https://basescan.org/tx/0xc56c7067bc2e93e42d4d4796ef23c95c4b271a045f5b5506748ab9e763d54914) | 64577294 |

Configuration (blocks 64577980–64577992): listings `setCreatorSource(v02, sidecar)`,
`setPlatformFees(1000, 500, decentagency.eth)` and sidecar
`setEditionGiftRecipient(decentagency.eth)`, where `decentagency.eth` is
`0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a`. Both contracts are verified on
BaseScan and are exact matches on Sourcify
([sidecar](https://repo.sourcify.dev/8453/0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD),
[listings](https://repo.sourcify.dev/8453/0x77a4D39E1926dB9870De6172aB8079c2CfA68946)):
Solidity 0.8.26, optimizer 200 runs, Cancun EVM, MIT.

Grant: the steward gave the sidecar v0.2 `DEFAULT_ADMIN_ROLE` in
[`0x709e…4c5d`](https://basescan.org/tx/0x709e2f39ece18f789a33aa1612fc6707cfbbde2f43ee02dc842eb53140844c5d)
(block 64582265). `SUPPORTER_ROLLOUT=check` now reports `ready: true`. Market
`community-supporter.json` and Canopy `community-rewards.json#firstProject` carry these
addresses. The Busking worker `SUPPORTER_*` variables are set when its campaign
release deploys. `npm run accept:creator-supporter:live-fork` replays authorization,
mint, gift, listing, purchase and First Project qualification against these contracts
on a fork of the latest block. Prototype recovery: the sidecar has
`recoverERC20/721/1155/ETH`; listings has `emergencyReturn` and stray-asset recovery.

### Retired Optimism Escrow Tokens (legacy history)

These tokens applied only to the retired Optimism escrow. Current Base escrow
tokens are ETH, Base USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` and
Base BNUT (see the README).

| Token | Symbol | Address | Decimals | Notes |
|-------|--------|---------|----------|-------|
| Ether | ETH | _(native)_ | 18 | Native currency; deposit via `depositETH()` |
| USD Coin | USDC | `0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85` | 6 | Native USDC (Circle) |
| Bridged USDC | USDCe | `0x7F5c764cBc14f9669B88837ca1490cCa17c31607` | 6 | Bridged USDC |
| BigNuten Token | $BNUT | `0x733c4d2Aae900E608147dd89Fa93606f89722823` | 18 | Governance & bounty rewards token; displayed in escrow balance panel |

Base Mainnet is the active deployment target. DecentNFT v0.2 remains the existing
collection; v0.3 is a fresh, empty collection and does not migrate any v0.2 token
IDs. DecentJukeBox v0.1 is deployed with the 90/8/2 artist/pinner/repo allocation.
Its deployer and dedicated fulfiller/registrar roles were verified on Base on
2026-10-10. Deployment transactions: NFT
`0x4d9d38f11eb1c8f4babc4002c488c23d1bbf3663e8ce3cd8e6eaa14345cc1eff`; DJuke
`0xd2e6905a525edb53f1a8a88d683ad8581b0c5f8068d740b26289fac72d2a16ca`. Worker
role grants: FULFILLER
`0x924e3b96405d85ce3500fe8e3dd96c207477eb165012ddd24d7c5fc757dc265a`; REGISTRAR
`0x368159e6601a2ac33631f8fe1023b18bf224971bd9e2bcf8ac791dea4e08b3fb`.
Addresses and receipt metadata are in `deployments/dbusk-base.json`. The deploy
script now writes addresses before worker role setup and refuses a second Base
deployment when the manifest exists. The UI does not provide an in-app network
switch; use MetaMask to change chains.

The fresh Base v0.3 collection currently has no products. Legacy Optimism
metadata CIDs are not assumed available. For the fresh Base collection, store
each token JSON and `collection.json` as separate IPFS objects through the
wallet-authorized Pinata relay and pin the same files with IPFS Desktop. Record
the returned CIDs and use the per-token URI and collection URI setters. Publish
the metadata CIDs as community data so independent BigNuten network nodes can
retrieve and pin them under the community reward workflow. The Render relay
authorizes Pinata uploads; it is not itself a persistent replica. Keep the
deployer's local Kubo node and independent node pins as additional replicas.

---

## How the UI Chooses the Contract

The UI selects the correct contract address based on the user's active MetaMask network.

**Config file:** [`js/config/contracts.js`](js/config/contracts.js)

Each entry in the `CONTRACTS` object maps a network key to its chain ID, RPC, block explorer, and
contract addresses. Example (Base, the current chain):

```js
base: {
  chainId: '0x2105',        // 8453 in decimal
  chainName: 'Base Mainnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://mainnet.base.org'],
  blockExplorerUrls: ['https://basescan.org'],
  addresses: {
    DNFT: '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B',
    DNFT_BUSKING: '0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3',
    ESCROW: '0x31b07b83e99A9bdF379bf40225b8A80d3804C89d',
  },
},
```

The UI component that reads this config and reports the active MetaMask network is:
[`js/components/DecentCanvas/RightToolbar.js`](js/components/DecentCanvas/RightToolbar.js)

### Adding a New Chain or Updating an Address

1. **Update `js/config/contracts.js`** — add a new key under `CONTRACTS` (or update an existing
   address in `addresses.DNFT`).
2. **Update `js/components/DecentCanvas/RightToolbar.js`** — update the active-chain status display.
3. **Update this file** — add a row to the [Deployed Contracts](#deployed-contracts) table above.

---

## Remix Deployment Notes

All contracts are deployed via [Remix IDE](https://remix.ethereum.org) (no Hardhat deploy scripts).

### Constructor Arguments

`DecentNFT_v0_2` takes three constructor arguments:

| Argument | Type | Description |
|----------|------|-------------|
| `baseURI_` | `string` | IPFS base URI including trailing slash, e.g. `ipfs://<rootCID>/`. It may be blank at deployment; then registration is blocked until metadata is set, or each token is registered with its direct IPFS URI. |
| `royaltyReceiver` | `address` | Wallet that receives ERC-2981 royalties |
| `royaltyFeeBps` | `uint96` | Royalty in basis points (e.g. `500` = 5%) |

### Steps

1. Open [Remix](https://remix.ethereum.org), load `contracts/DecentNFT_v0.2.sol`.
2. Compile with Solidity 0.8.26, optimizer enabled (200 runs), EVM target: Cancun.
3. Under **Deploy & Run**, select **Injected Provider** and connect your admin wallet.
4. Fill in the three constructor arguments, then click **Deploy**.
5. Copy the deployed address and update `js/config/contracts.js` and this file.

For standalone JSON pins, set the collection file CID with `setContractURI` and
each token file CID with `setTokenURI` (or pass the URI to `registerToken`).
This avoids requiring a directory/root CID and lets Pinata, local IPFS Desktop,
and community nodes independently pin the same metadata files.

### Verifying Roles After Deployment

1. In the DecentMarket UI, open the right toolbar and paste the new contract address.
2. The panel displays the connected wallet's role (e.g. **ADMIN**). Confirm the deployer wallet
   shows `DEFAULT_ADMIN_ROLE`.
3. To grant `MINTER_ROLE` to another wallet, call `grantRole` from the admin wallet via Remix or
   the contract's block explorer "Write Contract" tab.

---

## Contract Upgrade Process

When a new contract version is deployed:

1. Deploy via Remix (see above).
2. Add a row to the [Deployed Contracts](#deployed-contracts) table with the new address, version,
   network, and ABI file path.
3. Add or update the ABI file in `abis/` (e.g. `abis/DecentNFT_v0.3.json`).
4. Update `js/config/contracts.js` with the new address (and new ABI import if the interface changed).
5. Open a PR referencing this file so the change is reviewed before going live.
# DVert v0.2 platform-funded scheduler

Deployed on Base at blocks 53048694 (campaigns:
`0xc73c9623C6E8E9c43872b1883ae4A290F2BAdD6F`) and 53048696 (replacement queue:
`0x3A771295af7F15B68c53251683916b65440eD8d3`). Both have exact creation/runtime
matches on Sourcify (2026-10-25 UTC). Both were activated on 2026-10-25 UTC
after the Render/site cutover and scheduler readiness verification; legacy
purchases remain paused and the paid lanes were drained.
The deployment manifest records all transaction hashes. Basescan's automatic
source submission hit its daily limit; the independent Sourcify matches succeeded.

`DeVert_v0_2` reuses v0.1 campaign scheduling and 45/45/8/2 settlement, but
accepts zero worker ETH only. Operators manually fund the shared DJuke worker;
advertisers still pay normal Base network gas. `quoteSchedulerGasTopUp` returns
zero. The v0.1 deployed contract retains its original mandatory contribution.

`scripts/deploy_devert_v02.js` performs read-only Base preflight by default.
It refuses a cutover while any legacy campaign's paid term remains, or while
pending paid requests/unclaimed refund reserves remain. Broadcasting requires
the project owner signer and `CONFIRM_DEPLOY=v0.2-base`. It journals each
transaction, pauses the legacy contracts, deploys the campaign and a replacement
v0.2 queue, and leaves the replacements paused. Activation is separate:
`CONFIRM_ACTIVATE=v0.2-base`, after updating the worker and site to matching
addresses/versions. The script verifies worker funding and API identities before
unpausing. The old queue cannot be repointed because its campaign source is
immutable. Preserve all old manifests, journals, NFT ownership and fund receipts.

Deployment output, when authorized, is recorded in
`deployments/devert-v02-base.json`; do not label the release live until that
manifest and the worker/site cutover are verified.
# Watch-party pricing v2 (Base)

`WatchPartyEscrow` now reports `pricingVersion=2` and signs EIP-712 domain version `"2"`.
The [verified Base deployment](https://basescan.org/address/0xB3dcFF996EB00E0b59b05D9748e75A7B6CD4B90e#code)
is recorded in [`deployments/watch-party-escrow-v2-base.json`](deployments/watch-party-escrow-v2-base.json).
Its ENS name, `watch-party-escrow.decentbusking.decentagency.eth`, has a Base address record
published through the Ethereum ENS registry.
Price is `ceil(max(180, ceil(seconds/10)*10) * unitPrice / 300)` USDC micro-units.
At the default rate (`unitPrice=1_000_000`):
180s = $0.60, 300s = $1, 301s = $1.033334. Positive aired time uses that formula,
bounded by the booked actual video length; zero aired time refunds the full booking.
The existing router API and 50/50 Playback/Top10 proportions remain unchanged, with any odd
micro-unit going to Top10. No per-increment truncation is accumulated. Only the owner can call
`setUnitPrice`. A new quote signs the current rate and reverts if it becomes stale; already
paid bookings keep their own rate, including for partial settlement.

The verified Base address `0x0B8D553157cCe9cCc596f9433d72Eb09C23F092A` remains immutable v1.
Do not overwrite its deployment record or reprice existing bookings. A steward must deploy and
verify a replacement with the same native Base USDC/router, pause new v1 bookings and drain legacy held bookings with the
legacy worker, then coordinate Busking worker address + `WATCH_PARTY_PRICING_VERSION=2` and site
address changes. Archive the legacy store/address for recovery; no funds move in this source change.
Adapted existing MIT `priceFor`/`settle` from main `f7cb337`; no new payout abstraction.
