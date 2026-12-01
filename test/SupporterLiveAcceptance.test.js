const { expect } = require('chai');
const path = require('path');
const { pathToFileURL } = require('url');
const { ethers, network } = require('hardhat');
const rollout = require('../scripts/supporter_rollout_base');
const Records = require('../vendor/decent-canopy/e9fceef0/scripts/creator-records.js');

// Opt-in: BASE_FORK_RPC=<Base RPC> SUPPORTER_LIVE_FORK=1 [BUSKING_CAMPAIGNS_ROOT=<busking>] npx hardhat test test/SupporterLiveAcceptance.test.js
const live = process.env.SUPPORTER_LIVE_FORK === '1';
(live ? describe : describe.skip)('Creator Supporter live Base deployment (fork of the latest block)', function () {
  this.timeout(300_000);
  const { TERMS } = rollout;
  const record = require('../deployments/creator-supporter-base.json');
  const app = require('../community-supporter.json');
  const unitPrice = 100n;
  before(async function () {
    const meta = await network.provider.send('hardhat_metadata');
    expect(meta.forkedNetwork?.chainId).to.equal(8453);
    await network.provider.send('evm_mine');
  });

  it('mints, gifts, lists, sells and qualifies a creator project through the deployed contracts', async function () {
    expect(app).to.include({ chainId: 8453, collectionAddress: TERMS.collection,
      minterAddress: record.sidecar.address, listingsAddress: record.listings.address });
    const status = await rollout.check({ ethers, manifestPath: rollout.MANIFEST });
    expect(status).to.include({ ready: true });
    expect(status.problems).to.deep.equal([]);
    expect(status.app.market).to.include({ minterAddress: app.minterAddress, listingsAddress: app.listingsAddress });

    const [creator, buyer] = await ethers.getSigners();
    await network.provider.send('hardhat_setBalance', [TERMS.steward, ethers.toQuantity(ethers.parseEther('1'))]);
    const steward = await ethers.getImpersonatedSigner(TERMS.steward);
    const sidecar = await ethers.getContractAt('CreatorSupporterMinter_v0_1', app.minterAddress, steward);
    const usdc = await ethers.getContractAt('IERC20', TERMS.usdc, steward);
    const projectKey = 'forest', projectId = `decent-project:${creator.address.toLowerCase()}:${projectKey}`;
    const startedAt = (await ethers.provider.getBlock('latest')).timestamp * 1000;
    await (await sidecar.authorizeCreator(creator.address, 100)).wait();
    await (await sidecar.setCreatorProjectApproval(creator.address, projectId, true)).wait();
    await (await usdc.transfer(buyer.address, 2n * unitPrice)).wait();
    await network.provider.send('hardhat_stopImpersonatingAccount', [TERMS.steward]);

    const { CreatorSupporter } = await import('../js/creator-supporter.mjs');
    const { SupporterPurchase } = await import('../js/supporter-purchase.mjs');
    const { readCreatorListings } = await import('../js/supporter-listings.mjs');
    const values = new Map();
    const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const walletFor = signer => async () => ({ address: signer.address, check: async () => {}, signer: {
      sendTransaction: async request => { const tx = await signer.sendTransaction(request); await network.provider.send('evm_mine'); return tx; },
    } });
    const client = new CreatorSupporter({ format: 'decentmarket-creator-supporter', version: 2, chainId: 8453,
      creator: creator.address.toLowerCase(), projectKey, projectId, collection: app.collectionAddress,
      minter: app.minterAddress, listings: app.listingsAddress, metadataURI: `ipfs://baf${'a'.repeat(40)}`,
      amount: '10', maxSupply: '100', listQuantity: '9', unitPrice: String(unitPrice), royaltyBps: 500,
      give: true, giftRecipient: TERMS.agencyRecipient }, { provider: ethers.provider, storage, getWallet: walletFor(creator) });
    for (const step of ['mint', 'approve', 'list']) expect((await client.execute()).completed).to.equal(step);
    const { tokenId, listingId } = client.session;
    const nft = await ethers.getContractAt('DecentNFT_v0_2', app.collectionAddress);
    expect(await nft.balanceOf(TERMS.agencyRecipient, tokenId)).to.equal(1n);
    expect(await nft.hasRole(ethers.ZeroHash, creator.address)).to.equal(false);
    const rows = await readCreatorListings(app, creator.address, [projectKey], { ethers, provider: ethers.provider });
    expect(rows.map(row => [String(row.listingId ?? row.id), row.quantity])).to.deep.equal([[String(listingId), '9']]);

    const purchase = new SupporterPurchase({ config: app, creator: creator.address, projectKey, listingId, quantity: '2' },
      { provider: ethers.provider, storage, confirm: async () => true, getWallet: walletFor(buyer) });
    expect((await purchase.execute()).completed).to.equal('approve');
    expect((await purchase.execute()).completed).to.equal('purchase');
    expect(await nft.balanceOf(buyer.address, tokenId)).to.equal(2n);
    const listings = await ethers.getContractAt('DecentSupporterListings_v0_1', app.listingsAddress);
    expect((await listings.getListing(listingId)).quantity).to.equal(7n);
    expect(await listings.owed(creator.address, TERMS.usdc)).to.equal(2n * unitPrice * 9n / 10n);

    if (!process.env.BUSKING_CAMPAIGNS_ROOT) return;
    const busking = pathToFileURL(path.resolve(process.env.BUSKING_CAMPAIGNS_ROOT, 'discord-bot/first-project.js')).href;
    const { createFirstProjectVerifier } = await import(busking);
    const at = new Date(startedAt).toISOString();
    const profile = Records.validate({ format: 'decentcanopy-creator', version: 2, consent: true, wallet: creator.address,
      revision: 1, previousCid: null, updatedAt: at, name: 'Live fork acceptance', bio: 'Synthetic signed publication',
      website: '', avatar: '', location: null, projects: [{ key: projectKey, name: 'Forest', description: 'Fork project',
        website: '', image: '', status: 'active', archiveId: '', wallet: '', related: [] }], funds: [], funding: [], journey: [] });
    const message = Records.message(profile);
    const entry = { record: profile, message, signature: await creator.signMessage(message), cid: `baf${'a'.repeat(40)}`, publishedAt: at };
    const fetchImpl = async url => ({ ok: true, text: async () => JSON.stringify(url.includes('/commits/main') ?
      { sha: 'a'.repeat(40) } : { version: 1, creators: [entry] }) });
    const verify = createFirstProjectVerifier({ provider: ethers.provider, collectionAddress: app.collectionAddress,
      minterAddress: app.minterAddress, listingsAddress: app.listingsAddress, fetchImpl });
    const campaign = { application: 'decentcanopy', qualificationVersion: 'canopy-first-project-v1',
      fund: 'decentcanopy-promotionals', asset: 'usdc', rewardUnits: '5000000', maxAwards: 12, budgetUnits: '60000000',
      startsAt: at, endsAt: new Date(startedAt + 86_400_000).toISOString() };
    const qualified = await verify({ wallet: creator.address, projectKey, mintTxHash: client.session.completed.mint.hash,
      listingId: String(listingId), campaign, joinedAt: at });
    expect(qualified).to.include({ projectId, minter: app.minterAddress.toLowerCase(),
      listings: app.listingsAddress.toLowerCase(), tokenId: String(tokenId), listingId: String(listingId) });
  });
});
