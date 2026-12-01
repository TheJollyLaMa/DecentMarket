const { expect } = require('chai');
const { ethers, network } = require('hardhat');

const fork = process.env.SUPPORTER_FORK_REHEARSAL === '1';
const describeBase = fork || process.env.LOCAL_BASE_REHEARSAL === '1' ? describe : describe.skip;
describeBase('Creator Supporter wallet transaction journal', function () {
  this.timeout(fork ? 120_000 : 40_000);
  let owner, creator, gift, buyer, nft, minter, listings, provider, storage, values, manifest, sends, sentHash, ambiguous;
  let CreatorSupporter, SupporterPurchase, readCreatorListings, snapshot;
  const usdcAddress = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const steward = '0x807061DF657A7697c04045dA7d16D941861cAABc';
  const price = fork ? 100n : 10_000_000n;
  before(async function () {
    if (network.name !== 'hardhat') throw new Error('Rehearsal requires the in-process Hardhat network');
    const meta = await network.provider.send('hardhat_metadata');
    expect(meta.chainId).to.equal(8453);
    if (fork) {
      expect(meta.forkedNetwork?.chainId).to.equal(8453);
      expect(meta.forkedNetwork.forkBlockHash).to.equal('0x54e87dfd9d6ed47af1471bc794ad47d574b93d77eb78cabd0685eb7425abbd5a');
      await network.provider.send('evm_mine');
    } else if (meta.forkedNetwork) throw new Error('Use the explicit fork rehearsal; synthetic fixtures replace USDC bytecode');
    ({ CreatorSupporter } = await import('../js/creator-supporter.mjs'));
    ({ SupporterPurchase } = await import('../js/supporter-purchase.mjs'));
    ({ readCreatorListings } = await import('../js/supporter-listings.mjs'));
  });
  beforeEach(async function () {
    snapshot = await network.provider.send('evm_snapshot');
    [owner, creator, gift, buyer] = await ethers.getSigners();
    nft = fork ? await ethers.getContractAt('DecentNFT_v0_2', require('../community-supporter.json').collectionAddress)
      : await (await ethers.getContractFactory('DecentNFT_v0_2')).deploy('ipfs://root/', owner.address, 500);
    minter = await (await ethers.getContractFactory('CreatorSupporterMinter_v0_1')).deploy(await nft.getAddress(), owner.address, 500);
    if (fork) {
      expect(await nft.hasRole(ethers.ZeroHash, steward)).to.equal(true);
      await asForkSteward(signer => nft.connect(signer).grantRole(ethers.ZeroHash, minter.target));
    } else await nft.grantRole(ethers.ZeroHash, await minter.getAddress());
    expect(await nft.hasRole(ethers.ZeroHash, creator.address)).to.equal(false);
    listings = await (await ethers.getContractFactory('DecentSupporterListings_v0_1')).deploy(owner.address,
      [usdcAddress], [await nft.getAddress()]);
    await listings.setPlatformFees(1000, 500, gift.address);
    await listings.setCreatorSource(await nft.getAddress(), await minter.getAddress());
    await minter.authorizeCreator(creator.address, 100);
    await minter.setCreatorProjectApproval(creator.address, `decent-project:${creator.address.toLowerCase()}:forest`, true);
    await minter.setEditionGiftRecipient(gift.address);
    values = new Map(); sends = 0; ambiguous = false;
    storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    provider = ethers.provider;
    manifest = { format: 'decentmarket-creator-supporter', version: 2, chainId: 8453,
      creator: creator.address.toLowerCase(), projectKey: 'forest', projectId: `decent-project:${creator.address.toLowerCase()}:forest`,
      collection: await nft.getAddress(), minter: await minter.getAddress(), listings: await listings.getAddress(),
      metadataURI: `ipfs://baf${'a'.repeat(40)}`, amount: '10', maxSupply: '100', listQuantity: '9',
      unitPrice: String(price), royaltyBps: 500, give: true, giftRecipient: gift.address };
  });
  afterEach(async function () {
    if (snapshot !== undefined) expect(await network.provider.send('evm_revert', [snapshot])).to.equal(true);
    snapshot = undefined;
  });
  const getWallet = async () => ({
    address: creator.address, check: async () => {},
    signer: { sendTransaction: async expected => {
      sends++;
      expect([...values.values()].some(raw => JSON.parse(raw).pending?.nonce !== undefined)).to.equal(true);
      const tx = await creator.sendTransaction(expected);
      sentHash = tx.hash;
      await network.provider.send('evm_mine');
      if (ambiguous) throw new Error('Wallet response unavailable after broadcast');
      return tx;
    } },
  });
  function client() { return new CreatorSupporter(manifest, { provider, storage, getWallet }); }
  async function asForkSteward(action) {
    if (!fork || network.name !== 'hardhat') throw new Error('Fork fixture only');
    const signer = await ethers.getImpersonatedSigner(steward);
    try {
      await network.provider.send('hardhat_setBalance', [steward, ethers.toQuantity(ethers.parseEther('1'))]);
      await (await action(signer)).wait();
    } finally { await network.provider.send('hardhat_stopImpersonatingAccount', [steward]); }
  }
  it('mints an approved project with an explicit gift and lists seller-custodied editions through three verified steps', async function () {
    const c = client();
    expect((await c.execute()).completed).to.equal('mint');
    expect(await nft.balanceOf(creator.address, c.session.tokenId)).to.equal(9);
    expect(await nft.balanceOf(gift.address, c.session.tokenId)).to.equal(1);
    expect((await c.execute()).completed).to.equal('approve');
    expect((await c.execute()).completed).to.equal('list');
    const listing = await listings.getListing(c.session.listingId);
    expect(listing.seller).to.equal(creator.address);
    expect(listing.creator).to.equal(creator.address);
    expect(listing.quantity).to.equal(9);
    expect(listing.feeBps).to.equal(1000);
    expect(await nft.balanceOf(await listings.getAddress(), c.session.tokenId)).to.equal(9);
    const restored = client(); await restored.verifyProgress();
    expect(restored.nextStep()).to.equal(null);
    await expect(restored.execute()).to.be.rejectedWith('already been minted and listed');
    expect(sends).to.equal(3);
  });
  it('recovers a real mint after an uncertain wallet response without issuing another mint', async function () {
    const c = client();
    ambiguous = true;
    await expect(c.execute()).to.be.rejectedWith('Wallet response unavailable');
    expect(c.session.pending.hash).to.equal(undefined);
    expect(sends).to.equal(1);
    const restored = client();
    await expect(restored.execute()).to.be.rejectedWith('transaction hash');
    ambiguous = false;
    expect((await restored.reconcile(sentHash)).completed).to.equal('mint');
    expect(sends).to.equal(1);
    await restored.execute(); await restored.execute();
    expect(sends).to.equal(3);
  });
  it('blocks revoked project approval and altered saved mint terms before any wallet broadcast', async function () {
    const c = client();
    await minter.setCreatorProjectApproval(creator.address, manifest.projectId, false);
    await expect(c.execute()).to.be.rejectedWith('steward must approve');
    expect(sends).to.equal(0);
    expect(() => new CreatorSupporter({ ...manifest, unitPrice: '20000000' }, { provider, storage, getWallet }))
      .to.throw('different mint terms');
  });
  async function buyerFixture() {
    const c = client(); await c.execute(); await c.execute(); await c.execute();
    let usdc;
    if (fork) {
      usdc = await ethers.getContractAt('IERC20', usdcAddress);
      await asForkSteward(signer => usdc.connect(signer).transfer(buyer.address, 2n * price));
    } else {
      const mock = await (await ethers.getContractFactory('MockListingsUSDC')).deploy();
      await network.provider.send('hardhat_setCode', [usdcAddress, await provider.getCode(await mock.getAddress())]);
      usdc = mock.attach(usdcAddress);
      await usdc.mint(buyer.address, 100_000_000n);
    }
    const config = { chainId: 8453, collectionAddress: manifest.collection, minterAddress: manifest.minter, listingsAddress: manifest.listings };
    let buyerSends = 0, unknown = false, hash;
    const purchase = () => new SupporterPurchase({ config, creator: creator.address, projectKey: 'forest',
      listingId: c.session.listingId, quantity: '2' }, {
      provider, storage, confirm: async () => true,
      getWallet: async () => ({ address: buyer.address, check: async () => {}, signer: {
        sendTransaction: async expected => {
          buyerSends++;
          const tx = await buyer.sendTransaction(expected); hash = tx.hash;
          await network.provider.send('evm_mine');
          if (unknown) throw new Error('Buyer wallet response unavailable after broadcast');
          return tx;
        },
      } }),
    });
    return { c, usdc, config, purchase, sends: () => buyerSends, hash: () => hash, uncertain: () => { unknown = true; } };
  }
  it('discovers project-bound inventory and separately approves then purchases real creator editions', async function () {
    const f = await buyerFixture(), before = await f.usdc.balanceOf(buyer.address);
    const rows = await readCreatorListings(f.config, creator.address, ['forest'], { ethers, provider });
    expect(rows.map(r => [r.projectKey, r.quantity, r.priceUnits])).to.deep.equal([['forest', '9', String(price)]]);
    const p = f.purchase();
    expect((await p.execute()).completed).to.equal('approve');
    expect(await nft.balanceOf(buyer.address, f.c.session.tokenId)).to.equal(0);
    expect((await p.execute()).completed).to.equal('purchase');
    expect(await nft.balanceOf(buyer.address, f.c.session.tokenId)).to.equal(2);
    expect(before - await f.usdc.balanceOf(buyer.address)).to.equal(2n * price);
    expect((await listings.getListing(f.c.session.listingId)).quantity).to.equal(7);
    expect(f.sends()).to.equal(2);
    const proceeds = 2n * price * 9n / 10n;
    expect(await listings.owed(creator.address, usdcAddress)).to.equal(proceeds);
    expect(await listings.owed(gift.address, usdcAddress)).to.equal(2n * price - proceeds);
    const creatorBefore = await f.usdc.balanceOf(creator.address);
    await (await listings.connect(creator).withdraw(usdcAddress)).wait();
    expect(await f.usdc.balanceOf(creator.address) - creatorBefore).to.equal(proceeds);
    expect(await listings.owed(creator.address, usdcAddress)).to.equal(0n);
    if (fork) {
      await asForkSteward(signer => nft.connect(signer).revokeRole(ethers.ZeroHash, minter.target));
      expect(await nft.hasRole(ethers.ZeroHash, minter.target)).to.equal(false);
      await expect(f.c.checkContracts()).to.be.rejectedWith('steward must approve');
      expect(await nft.balanceOf(buyer.address, f.c.session.tokenId)).to.equal(2);
    }
  });
  it('reconciles an uncertain real purchase without a duplicate and rejects another wallet’s receipt', async function () {
    const f = await buyerFixture();
    await f.purchase().execute(); f.uncertain();
    await expect(f.purchase().execute()).to.be.rejectedWith('Buyer wallet response unavailable');
    const restored = f.purchase();
    await expect(restored.execute()).to.be.rejectedWith('pending or unknown');
    await expect(restored.reconcile(f.c.session.completed.mint.hash)).to.be.rejectedWith('does not match');
    expect((await restored.reconcile(f.hash())).completed).to.equal('purchase');
    expect(await nft.balanceOf(buyer.address, f.c.session.tokenId)).to.equal(2);
    expect(f.sends()).to.equal(2);
  });
  it('keeps the reviewed price ceiling after approval and blocks a raised-price purchase', async function () {
    const f = await buyerFixture();
    await f.purchase().execute();
    await listings.connect(creator).update(f.c.session.listingId, 2n * price, 9);
    await expect(f.purchase().execute()).to.be.rejectedWith('Price or asset changed');
    expect(await nft.balanceOf(buyer.address, f.c.session.tokenId)).to.equal(0);
    expect(f.sends()).to.equal(1);
  });
});
