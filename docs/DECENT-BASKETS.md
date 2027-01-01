# DecentBaskets · v0.1 on Base

Deployed at [`0x435a9c0dB7234E31AF25cA4aDbEa86366C202E0b`](https://basescan.org/address/0x435a9c0dB7234E31AF25cA4aDbEa86366C202E0b#code)
(verified source). See `DEPLOYMENTS.md` for the rehearsal and live round trip.

One ERC-721 represents one fixed basket of 1–32 Base asset rows. `pack` consumes
only its caller's approvals, in token base units. Use `kind` 0 for a standard
ERC-20 (ID 0), 1 for an ERC-721 (amount 1), 2 for ERC-1155 editions. The URI
must identify public IPFS metadata with a front and optional back. The actual
contents are read from `contents`, never inferred from art or metadata.

`price` is independent of the contents, in six-decimal Base USDC; zero means
unlisted. A transfer clears the ask. `buy` checks the exact seller and price.
The maker's first sale has no resale royalty. Subsequent packed sales through
this contract pay 10% to the Agency. ERC-2981 also advertises that rate;
outside markets may ignore it. Transfers are not sales. Unpacking burns the
wrapper and returns the original assets atomically to its holder, with their
own royalty rules unchanged. No component sales occur while packed.

The prototype reuses the OpenZeppelin primitives and mocks from Market's
Supporter listings, not the existing single-collection listing contract.
DecentAirdrop distributes rather than holding assets and cannot back a wrapper.
Use standard, exact-transfer assets only. Rebasing, transfer-tax, malicious or
frozen assets may block redemption. Pausing blocks new packs and purchases;
the administrator can return a basket to its holder or recover unreserved assets.
Run `npx hardhat test test/DecentBaskets.test.js` locally, and
`BASE_FORK_RPC=https://base-rpc.publicnode.com npx hardhat run scripts/rehearse_decent_baskets_fork.js`
against real Supporter editions without broadcasting. `scripts/deploy_decent_baskets.js` deploys and verifies;
`scripts/smoke_decent_baskets_base.js` repeats the live pack-and-unpack round trip.
