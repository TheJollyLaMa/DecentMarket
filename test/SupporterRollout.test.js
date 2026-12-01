const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers, network } = require('hardhat');
const rollout = require('../scripts/supporter_rollout_base');

const { TERMS } = rollout;
const fork = process.env.SUPPORTER_FORK_REHEARSAL === '1';
(fork ? describe : describe.skip)('Creator Supporter Base rollout (pinned fork)', function () {
  this.timeout(180_000);
  let snapshot, steward, directory, manifestPath, sent;
  const options = () => ({ ethers, signer: steward, manifestPath });
  const nonce = () => ethers.provider.getTransactionCount(TERMS.steward);
  before(async function () {
    const meta = await network.provider.send('hardhat_metadata');
    expect(meta.forkedNetwork?.forkBlockHash).to.equal('0x54e87dfd9d6ed47af1471bc794ad47d574b93d77eb78cabd0685eb7425abbd5a');
    await network.provider.send('evm_mine');
  });
  beforeEach(async function () {
    snapshot = await network.provider.send('evm_snapshot');
    await network.provider.send('hardhat_setBalance', [TERMS.steward, ethers.toQuantity(ethers.parseEther('1'))]);
    steward = await ethers.getImpersonatedSigner(TERMS.steward);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'supporter-rollout-'));
    manifestPath = path.join(directory, 'creator-supporter-base.json');
    sent = 0;
  });
  afterEach(async function () {
    await network.provider.send('hardhat_stopImpersonatingAccount', [TERMS.steward]);
    expect(await network.provider.send('evm_revert', [snapshot])).to.equal(true);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function rolledOut() {
    await rollout.deploy({ ...options(), confirm: true });
    await rollout.configure({ ...options(), confirm: true });
    const verified = async () => ({ ok: true, json: async () => ({ match: 'exact_match' }) });
    await rollout.grant({ ...options(), confirmGrant: rollout.readManifest(manifestPath).sidecar.address, fetchImpl: verified });
    return rollout.readManifest(manifestPath);
  }

  it('previews every phase without sending transactions or writing a manifest', async function () {
    const start = await nonce();
    const preview = await rollout.deploy({ ...options(), confirm: false });
    expect(preview.mode).to.equal('dry-run');
    expect(preview.contracts.map(item => item.name)).to.deep.equal(['CreatorSupporterMinter_v0_1', 'DecentSupporterListings_v0_1']);
    expect(preview.contracts[0].args).to.deep.equal([TERMS.collection, TERMS.steward, 500]);
    expect(fs.existsSync(manifestPath)).to.equal(false);
    await rollout.deploy({ ...options(), confirm: true });
    const deployed = await nonce();
    expect(deployed - start).to.equal(2);
    expect((await rollout.configure({ ...options(), confirm: false })).steps.map(step => step.method))
      .to.deep.equal(['setCreatorSource', 'setPlatformFees', 'setEditionGiftRecipient']);
    await expect(rollout.grant({ ...options(), requireSource: false })).to.be.rejectedWith('configuration incomplete');
    await rollout.configure({ ...options(), confirm: true });
    const unverified = async () => ({ ok: false });
    await expect(rollout.grant({ ...options(), fetchImpl: unverified })).to.be.rejectedWith('Verify the sidecar source');
    const grantPreview = await rollout.grant({ ...options(), requireSource: false });
    expect(grantPreview).to.include({ mode: 'dry-run', granted: false });
    await expect(rollout.grant({ ...options(), requireSource: false, confirmGrant: TERMS.steward }))
      .to.be.rejectedWith('does not match');
    expect(await nonce() - deployed).to.equal(3);
    const status = await rollout.check({ ethers, manifestPath });
    expect(status).to.include({ grantReady: true, ready: false });
    expect(status.problems).to.deep.equal(['sidecar lacks v0.2 DEFAULT_ADMIN_ROLE']);
  });

  it('refuses another deployer, repeated deployment and changed recorded terms', async function () {
    const [other] = await ethers.getSigners();
    await expect(rollout.deploy({ ...options(), signer: other, confirm: true })).to.be.rejectedWith('reviewed steward');
    await rollout.deploy({ ...options(), confirm: true });
    await expect(rollout.deploy({ ...options(), confirm: true })).to.be.rejectedWith('already recorded');
    const record = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    record.terms.agencyRecipient = other.address;
    fs.writeFileSync(manifestPath, JSON.stringify(record));
    await expect(rollout.configure({ ...options(), confirm: true })).to.be.rejectedWith('different agencyRecipient');
  });

  it('resumes a deployment interrupted after broadcast without deploying it again', async function () {
    const { TransactionResponse } = require('ethers');
    const wait = TransactionResponse.prototype.wait;
    let drops = 1;
    TransactionResponse.prototype.wait = async function (...args) {
      if (drops-- > 0) throw new Error('simulated RPC drop after broadcast');
      return wait.apply(this, args);
    };
    const start = await nonce();
    try { await expect(rollout.deploy({ ...options(), confirm: true })).to.be.rejectedWith('simulated RPC drop'); }
    finally { TransactionResponse.prototype.wait = wait; }
    const interrupted = rollout.readManifest(manifestPath).sidecar;
    expect(interrupted).to.include({ status: 'pending', nonce: start });
    expect(interrupted.transactionHash).to.match(/^0x[0-9a-f]{64}$/);
    expect(await ethers.provider.getCode(interrupted.address)).to.not.equal('0x');
    const resumed = await rollout.deploy({ ...options(), confirm: true });
    expect(resumed.contracts.map(item => item.key)).to.deep.equal(['listings']);
    expect(resumed.record.sidecar).to.include({ status: 'deployed', address: interrupted.address });
    expect(resumed.record.sidecar.blockNumber).to.be.a('number');
    expect(await nonce() - start).to.equal(2);
  });

  async function failBeforeSend(action) {
    steward.sendTransaction = async () => { throw new Error('wallet closed before sending'); };
    try { await expect(action()).to.be.rejectedWith('wallet closed'); } finally { delete steward.sendTransaction; }
  }

  it('reuses an unsent nonce and sets aside one another transaction consumed', async function () {
    const start = await nonce();
    await failBeforeSend(() => rollout.deploy({ ...options(), confirm: true }));
    const unsent = rollout.readManifest(manifestPath).sidecar;
    expect(unsent).to.include({ status: 'pending', nonce: start });
    await (await steward.sendTransaction({ to: TERMS.steward, value: 0 })).wait();
    await failBeforeSend(() => rollout.deploy({ ...options(), confirm: true }));
    const { record } = await rollout.deploy({ ...options(), confirm: true });
    expect(record.abandoned.map(entry => [entry.key, entry.nonce])).to.deep.equal([['sidecar', start]]);
    expect(await ethers.provider.getCode(unsent.address)).to.equal('0x');
    expect(record.sidecar).to.include({ status: 'deployed', nonce: start + 1,
      address: ethers.getCreateAddress({ from: TERMS.steward, nonce: start + 1 }) });
    expect(record.listings).to.include({ status: 'deployed', nonce: start + 2 });
  });

  it('refuses unexpected code at a recorded deployment address', async function () {
    await failBeforeSend(() => rollout.deploy({ ...options(), confirm: true }));
    const other = await ethers.getContractFactory('DecentSupporterListings_v0_1', steward);
    await (await other.deploy(TERMS.steward, [], [])).waitForDeployment();
    await expect(rollout.deploy({ ...options(), confirm: true })).to.be.rejectedWith('does not match the reviewed bytecode');
    await expect(rollout.check({ ethers, manifestPath })).to.be.rejectedWith('does not match the reviewed bytecode');
  });

  it('produces a wiring that Market accepts for a creator mint, gift, listing and discovery', async function () {
    const record = await rolledOut();
    const status = await rollout.check({ ethers, manifestPath });
    expect(status).to.include({ ready: true });
    expect(status.state.listings).to.include({ feeRecipient: TERMS.agencyRecipient, creatorSaleFeeBps: 1000, resaleFeeBps: 500 });
    expect(status.app.busking.SUPPORTER_CREATOR_MINTER_ADDRESS).to.equal(record.sidecar.address);
    expect(record.sidecar.encodedConstructorArgs).to.match(/^[0-9a-f]+$/);
    expect(record.collectionGrant.transactionHash).to.match(/^0x[0-9a-f]{64}$/);

    const [, creator] = await ethers.getSigners();
    const sidecar = await ethers.getContractAt('CreatorSupporterMinter_v0_1', record.sidecar.address, steward);
    const projectId = `decent-project:${creator.address.toLowerCase()}:Forest`;
    await (await sidecar.authorizeCreator(creator.address, 100)).wait();
    await (await sidecar.setCreatorProjectApproval(creator.address, projectId, true)).wait();
    const { CreatorSupporter } = await import('../js/creator-supporter.mjs');
    const { readCreatorListings } = await import('../js/supporter-listings.mjs');
    const values = new Map();
    const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const manifest = { format: 'decentmarket-creator-supporter', version: 2, chainId: 8453, creator: creator.address.toLowerCase(),
      projectKey: 'Forest', projectId, collection: TERMS.collection, minter: record.sidecar.address, listings: record.listings.address,
      metadataURI: `ipfs://baf${'a'.repeat(40)}`, amount: '10', maxSupply: '100', listQuantity: '9', unitPrice: '1000000',
      royaltyBps: 500, give: true, giftRecipient: TERMS.agencyRecipient };
    const getWallet = async () => ({ address: creator.address, check: async () => {}, signer: { sendTransaction: async request => {
      sent++; const tx = await creator.sendTransaction(request); await network.provider.send('evm_mine'); return tx;
    } } });
    const client = new CreatorSupporter(manifest, { provider: ethers.provider, storage, getWallet });
    for (const step of ['mint', 'approve', 'list']) expect((await client.execute()).completed).to.equal(step);
    expect(sent).to.equal(3);
    const nft = await ethers.getContractAt('DecentNFT_v0_2', TERMS.collection);
    expect(await nft.balanceOf(TERMS.agencyRecipient, client.session.tokenId)).to.equal(1n);
    expect(await nft.hasRole(ethers.ZeroHash, creator.address)).to.equal(false);
    const app = status.app.market;
    const rows = await readCreatorListings({ chainId: 8453, ...app }, creator.address, ['Forest'], { ethers, provider: ethers.provider });
    expect(rows.map(row => String(row.listingId ?? row.id))).to.deep.equal([String(client.session.listingId)]);
  });
});
