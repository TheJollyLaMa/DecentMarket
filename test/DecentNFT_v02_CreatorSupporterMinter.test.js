// CreatorSupporterMinter_v0.1 sidecar against the real DecentNFT_v0.2 source.
// The file name matches the existing `test/DecentNFT_v0*.test.js` CI path filter.
const { expect } = require("chai");
const { ethers, network } = require("hardhat");

const ADMIN = ethers.ZeroHash;
const MINTER_ROLE = ethers.id("MINTER_ROLE");
const CREATOR_ROLE = ethers.id("CREATOR_ROLE");
const PRODUCT = 0;
const ACHIEVEMENT = 1;
const URI = "ipfs://bafcreatorsupporter";

describe("CreatorSupporterMinter_v0_1 on DecentNFT_v0_2", function () {
  let v02Admin, stewardAdmin, creator, other, gift, holder, issuer, pauser;
  let nft, minter, N, M, legacyId;

  const projectId = (wallet, key = "forest") => `decent-project:${wallet.toLowerCase()}:${key}`;
  const projectHash = (wallet, key) => ethers.id(projectId(wallet, key));

  async function approve(wallet, key = "forest", limit = 100) {
    await minter.connect(stewardAdmin).authorizeCreator(wallet, limit);
    await minter.connect(stewardAdmin).setCreatorProjectApproval(wallet, projectId(wallet, key), true);
  }
  async function release(signer = creator, { amount = 10, maxSupply = 100, royalty = 500, key = "forest" } = {}) {
    const id = await minter.connect(signer).registerAndMintProduct.staticCall(
      amount, maxSupply, URI, signer.address, royalty, projectHash(signer.address, key));
    await minter.connect(signer).registerAndMintProduct(amount, maxSupply, URI, signer.address, royalty, projectHash(signer.address, key));
    return id;
  }

  beforeEach(async function () {
    [v02Admin, stewardAdmin, creator, other, gift, holder, issuer, pauser] = await ethers.getSigners();
    // The live v0.2 has a non-empty base URI, an existing Agency product and an issuer wallet.
    nft = await (await ethers.getContractFactory("DecentNFT_v0_2")).deploy("ipfs://root/", v02Admin.address, 500);
    N = await nft.getAddress();
    await nft.grantRole(MINTER_ROLE, issuer.address);
    await nft.registerToken(50, "", PRODUCT, ethers.ZeroAddress, 0);
    legacyId = 0n;
    await nft.mintProduct(holder.address, legacyId, 3);
    await nft.registerToken(0, "", ACHIEVEMENT, ethers.ZeroAddress, 0);

    minter = await (await ethers.getContractFactory("CreatorSupporterMinter_v0_1")).deploy(N, stewardAdmin.address, 1000);
    M = await minter.getAddress();
    // The single grant transaction the current v0.2 admin sends (see the runbook).
    await nft.connect(v02Admin).grantRole(ADMIN, M);
  });

  it("exposes no role-forwarding or arbitrary-call surface", async function () {
    const names = minter.interface.fragments.filter(f => f.type === "function").map(f => f.name);
    for (const banned of ["multicall", "execute", "call", "delegatecall", "setCollection", "upgradeTo"]) {
      expect(names).to.not.include(banned);
    }
    // grant/revoke/renounce act only on the sidecar's own AccessControl, never on v0.2.
    await minter.connect(stewardAdmin).grantRole(ADMIN, other.address);
    await minter.connect(stewardAdmin).renounceRole(ADMIN, stewardAdmin.address);
    expect(await nft.hasRole(ADMIN, other.address)).to.equal(false);
    expect(await nft.hasRole(ADMIN, stewardAdmin.address)).to.equal(false);
    expect(await nft.hasRole(ADMIN, v02Admin.address)).to.equal(true);
    expect(await minter.collection()).to.equal(N);
    await expect(minter.connect(stewardAdmin).grantRole(ADMIN, stewardAdmin.address))
      .to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
  });

  it("registers and mints an approved creator's Supporter into the existing v0.2 collection", async function () {
    await approve(creator.address);
    const hash = projectHash(creator.address);
    const tx = minter.connect(creator).registerAndMintProduct(10, 100, URI, creator.address, 500, hash);
    await expect(tx).to.emit(minter, "CreatorProductRegistered").withArgs(2, creator.address, creator.address, 500, 100)
      .and.to.emit(minter, "CreatorProjectLinked").withArgs(2, creator.address, hash)
      .and.to.emit(minter, "CreatorEditionMinted").withArgs(2, creator.address, creator.address, 10)
      .and.to.emit(nft, "TokenRegistered").withArgs(2, M, 100, PRODUCT, URI)
      .and.to.emit(nft, "TransferSingle").withArgs(M, ethers.ZeroAddress, creator.address, 2, 10);
    expect(await nft.balanceOf(creator.address, 2)).to.equal(10);
    expect(await nft.maxSupply(2)).to.equal(100);
    expect(await nft.kindOf(2)).to.equal(PRODUCT);
    expect(await nft.uri(2)).to.equal(URI);
    expect(await nft.creatorOf(2)).to.equal(M);
    expect(await minter.productCreator(2)).to.equal(creator.address);
    expect(await minter.productProject(2)).to.equal(hash);
    const [receiver, amount] = await nft.royaltyInfo(2, 10_000);
    expect([receiver, amount]).to.deep.equal([creator.address, 500n]);
    // Existing supporter tokens, holders, royalties and roles are untouched.
    expect(await nft.balanceOf(holder.address, legacyId)).to.equal(3);
    expect(await nft.creatorOf(legacyId)).to.equal(v02Admin.address);
    expect(await nft.uri(legacyId)).to.equal("ipfs://root/0.json");
    expect((await nft.royaltyInfo(legacyId, 10_000))[0]).to.equal(v02Admin.address);
    expect(await minter.productCreator(legacyId)).to.equal(ethers.ZeroAddress);
    expect(await nft.hasRole(MINTER_ROLE, issuer.address)).to.equal(true);
    expect(await nft.hasRole(ADMIN, v02Admin.address)).to.equal(true);
    await nft.connect(issuer).mintAchievement(holder.address, 1, 1);
    await nft.connect(v02Admin).mintProduct(holder.address, legacyId, 1);
  });

  it("mints more of the creator's own product within supply and gifts only to the reviewed recipient", async function () {
    await approve(creator.address);
    await minter.connect(stewardAdmin).setEditionGiftRecipient(gift.address);
    const id = await minter.connect(creator).registerAndMintProductWithGift.staticCall(
      25, 40, URI, creator.address, 0, projectHash(creator.address), gift.address);
    await expect(minter.connect(creator).registerAndMintProductWithGift(
      25, 40, URI, creator.address, 0, projectHash(creator.address), gift.address))
      .to.emit(minter, "CreatorEditionsGifted").withArgs(id, creator.address, gift.address, 2);
    expect(await nft.balanceOf(creator.address, id)).to.equal(23);
    expect(await nft.balanceOf(gift.address, id)).to.equal(2);
    expect((await nft.royaltyInfo(id, 10_000))).to.deep.equal([creator.address, 0n]);
    await minter.connect(creator).mintCreatorProduct(id, 5);
    await expect(minter.connect(creator).mintCreatorProductWithGift(id, 10, other.address))
      .to.be.revertedWithCustomError(minter, "GiftRecipientMismatch");
    await expect(minter.connect(creator).mintCreatorProduct(id, 11)).to.be.revertedWith("DecentNFT: exceeds supply cap");
    await minter.connect(creator).mintCreatorProductWithGift(id, 10, gift.address);
    expect(await nft.totalMinted(id)).to.equal(40);
    await minter.connect(stewardAdmin).setEditionGiftRecipient(ethers.ZeroAddress);
    await expect(minter.connect(creator).registerAndMintProductWithGift(
      1, 1, URI, creator.address, 0, projectHash(creator.address), ethers.ZeroAddress))
      .to.be.revertedWithCustomError(minter, "GiftRecipientMismatch");
    await expect(minter.connect(stewardAdmin).setEditionGiftRecipient(N)).to.be.revertedWithCustomError(minter, "InvalidGiftRecipient");
  });

  it("enforces approved creators, their own projects, supply, metadata and royalty caps", async function () {
    const hash = projectHash(creator.address);
    await expect(minter.connect(creator).registerAndMintProduct(1, 1, URI, creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await expect(minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address), true))
      .to.be.revertedWithCustomError(minter, "CreatorNotAuthorized");
    await minter.connect(stewardAdmin).authorizeCreator(creator.address, 50);
    await expect(minter.connect(creator).registerAndMintProduct(1, 1, URI, creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "CreatorProjectNotApproved");
    await expect(minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(other.address), true))
      .to.be.revertedWithCustomError(minter, "InvalidCanopyProjectId");
    await expect(minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, `${projectId(creator.address)}!`, true))
      .to.be.revertedWithCustomError(minter, "InvalidCanopyProjectId");
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address), true);
    expect(await minter.isCreatorProjectApproved(creator.address, hash)).to.equal(true);
    await expect(minter.connect(creator).registerAndMintProduct(1, 51, URI, creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorSupply");
    await expect(minter.connect(creator).registerAndMintProduct(1, 0, URI, creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorSupply");
    await expect(minter.connect(creator).registerAndMintProduct(0, 5, URI, creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "ZeroAmount");
    await expect(minter.connect(creator).registerAndMintProduct(6, 5, URI, creator.address, 0, hash))
      .to.be.revertedWith("DecentNFT: exceeds supply cap");
    await expect(minter.connect(creator).registerAndMintProduct(1, 5, "", creator.address, 0, hash))
      .to.be.revertedWithCustomError(minter, "MetadataURIRequired");
    await expect(minter.connect(creator).registerAndMintProduct(1, 5, URI, other.address, 100, hash))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorRoyalty");
    await expect(minter.connect(creator).registerAndMintProduct(1, 5, URI, creator.address, 1001, hash))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorRoyalty");
    await minter.connect(stewardAdmin).setCreatorRoyaltyCap(300);
    await expect(minter.connect(creator).registerAndMintProduct(1, 5, URI, creator.address, 301, hash))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorRoyalty");
    await expect(minter.connect(stewardAdmin).setCreatorRoyaltyCap(1001)).to.be.revertedWithCustomError(minter, "RoyaltyCapTooHigh");
    await expect((await ethers.getContractFactory("CreatorSupporterMinter_v0_1")).deploy(N, stewardAdmin.address, 1001))
      .to.be.revertedWithCustomError(minter, "RoyaltyCapTooHigh");
    await expect(minter.connect(creator).authorizeCreator(creator.address, 1000))
      .to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
  });

  it("limits each creator to their own tokens and never touches Agency or Achievement tokens", async function () {
    await approve(creator.address);
    await approve(other.address, "river");
    const id = await release();
    for (const target of [id, legacyId, 1n]) {
      await expect(minter.connect(other).mintCreatorProduct(target, 1)).to.be.revertedWithCustomError(minter, "NotProductCreator");
      await expect(minter.connect(other).setCreatorProductRoyalty(target, other.address, 100))
        .to.be.revertedWithCustomError(minter, "NotProductCreator");
    }
    await expect(minter.connect(creator).mintCreatorProduct(legacyId, 1)).to.be.revertedWithCustomError(minter, "NotProductCreator");
    await expect(minter.connect(other).registerAndMintProduct(1, 1, URI, other.address, 0, projectHash(creator.address)))
      .to.be.revertedWithCustomError(minter, "CreatorProjectNotApproved");
  });

  it("revokes projects and creators while existing tokens and capped royalty control stay with the creator", async function () {
    await approve(creator.address);
    const id = await release();
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address), false);
    await expect(minter.connect(creator).mintCreatorProduct(id, 1)).to.be.revertedWithCustomError(minter, "CreatorProjectNotApproved");
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address), true);
    await minter.connect(creator).mintCreatorProduct(id, 1);
    await expect(minter.connect(stewardAdmin).revokeCreator(creator.address)).to.emit(minter, "CreatorRevoked").withArgs(creator.address);
    expect(await minter.creatorEditionLimit(creator.address)).to.equal(0);
    await expect(minter.connect(creator).mintCreatorProduct(id, 1)).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await minter.connect(stewardAdmin).authorizeCreator(creator.address, 100);
    expect(await minter.isCreatorProjectApproved(creator.address, projectHash(creator.address))).to.equal(false);
    await expect(minter.connect(creator).mintCreatorProduct(id, 1)).to.be.revertedWithCustomError(minter, "CreatorProjectNotApproved");
    await minter.connect(stewardAdmin).revokeCreator(creator.address);
    expect(await nft.balanceOf(creator.address, id)).to.equal(11);
    expect(await minter.productCreator(id)).to.equal(creator.address);
    await expect(minter.connect(creator).setCreatorProductRoyalty(id, creator.address, 250))
      .to.emit(minter, "CreatorProductRoyaltyUpdated").withArgs(id, creator.address, 250);
    expect(await nft.royaltyInfo(id, 10_000)).to.deep.equal([creator.address, 250n]);
    await expect(minter.connect(creator).setCreatorProductRoyalty(id, other.address, 250))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorRoyalty");
    await expect(minter.connect(creator).setCreatorProductRoyalty(id, creator.address, 1001))
      .to.be.revertedWithCustomError(minter, "InvalidCreatorRoyalty");
  });

  it("caps the number of distinct approved projects per creator", async function () {
    await minter.connect(stewardAdmin).authorizeCreator(creator.address, 10);
    await minter.connect(stewardAdmin).setCreatorProjectLimit(creator.address, 1);
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address, "a"), true);
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address, "a"), false);
    await minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address, "a"), true);
    await expect(minter.connect(stewardAdmin).setCreatorProjectApproval(creator.address, projectId(creator.address, "b"), true))
      .to.be.revertedWithCustomError(minter, "CreatorProjectLimitReached");
  });

  it("pauses creator mints only; pausers cannot unpause and royalty control remains", async function () {
    await approve(creator.address);
    const id = await release();
    await minter.connect(stewardAdmin).grantRole(await minter.PAUSER_ROLE(), pauser.address);
    await expect(minter.connect(other).pause()).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await minter.connect(pauser).pause();
    await expect(release()).to.be.revertedWithCustomError(minter, "EnforcedPause");
    await expect(minter.connect(creator).mintCreatorProduct(id, 1)).to.be.revertedWithCustomError(minter, "EnforcedPause");
    await minter.connect(creator).setCreatorProductRoyalty(id, creator.address, 100);
    await nft.connect(v02Admin).mintProduct(holder.address, legacyId, 1);
    await expect(minter.connect(pauser).unpause()).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await minter.connect(stewardAdmin).unpause();
    await minter.connect(creator).mintCreatorProduct(id, 1);
  });

  it("stops entirely when the v0.2 admin revokes the sidecar role", async function () {
    await approve(creator.address);
    const id = await release();
    await nft.connect(v02Admin).revokeRole(ADMIN, M);
    await expect(minter.connect(creator).mintCreatorProduct(id, 1)).to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
    await expect(release()).to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
    expect(await nft.balanceOf(creator.address, id)).to.equal(10);
  });

  it("blocks re-entry into the sidecar or the collection from a creator receive hook", async function () {
    const attacker = await (await ethers.getContractFactory("MockReentrantCreator")).deploy(M, N);
    const A = await attacker.getAddress();
    await approve(A);
    for (const mode of [1, 2, 3]) {
      await attacker.setMode(mode);
      await attacker.create(1, 10, projectHash(A));
      expect(await attacker.attempted()).to.equal(true);
      expect(await attacker.reentrySucceeded()).to.equal(false);
    }
    const reentry = minter.interface.parseError(await attacker.reentryError());
    expect(reentry.name).to.equal("ReentrancyGuardReentrantCall");
    expect(await nft.nextTokenId()).to.equal(5);
  });

  it("lets only the sidecar admin recover stray ETH, ERC-20, ERC-721 and ERC-1155 assets", async function () {
    const erc20 = await (await ethers.getContractFactory("MockBookingToken")).deploy(6);
    const erc721 = await (await ethers.getContractFactory("MockTipNFT721")).deploy();
    await erc20.mint(M, 1000);
    await erc721.mint(M, 7);
    await nft.connect(holder).safeTransferFrom(holder.address, M, legacyId, 2, "0x");
    await network.provider.send("hardhat_setBalance", [M, "0x64"]);
    const admin = minter.connect(stewardAdmin);
    for (const call of [
      m => m.recoverERC20(erc20, other.address, 1000), m => m.recoverERC721(erc721, 7, other.address),
      m => m.recoverERC1155(N, legacyId, 2, holder.address), m => m.recoverETH(other.address, 100),
    ]) await expect(call(minter.connect(other))).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await expect(admin.recoverERC20(erc20, other.address, 1000)).to.emit(minter, "Recovered");
    await admin.recoverERC721(erc721, 7, other.address);
    await admin.recoverERC1155(N, legacyId, 2, holder.address);
    await expect(admin.recoverETH(other.address, 100)).to.changeEtherBalance(other, 100);
    expect(await erc20.balanceOf(other.address)).to.equal(1000);
    expect(await erc721.ownerOf(7)).to.equal(other.address);
    expect(await nft.balanceOf(holder.address, legacyId)).to.equal(3);
    await expect(admin.recoverERC20(erc20, ethers.ZeroAddress, 1)).to.be.revertedWithCustomError(minter, "ZeroAddress");
    await expect(stewardAdmin.sendTransaction({ to: M, value: 1 })).to.be.reverted;
  });

  it("gives seller listings on-chain creator provenance for sidecar tokens and steward records for Agency tokens", async function () {
    const usdc = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
    const listings = await (await ethers.getContractFactory("DecentSupporterListings_v0_1")).deploy(stewardAdmin.address, [usdc], [N]);
    const L = await listings.getAddress();
    await listings.connect(stewardAdmin).setPlatformFees(1000, 500, gift.address);
    await expect(listings.connect(stewardAdmin).setCreatorSource(N, M)).to.emit(listings, "CreatorSourceUpdated").withArgs(N, M);
    expect(await listings.creatorSource(N)).to.equal(M);
    expect(await listings.useProductCreator(N)).to.equal(true);
    await approve(creator.address);
    const id = await release();
    await nft.connect(creator).setApprovalForAll(L, true);
    await listings.connect(creator).list(N, id, 4, ethers.ZeroAddress, 1000);
    expect((await listings.getListing(0)).creator).to.equal(creator.address);
    expect((await listings.getListing(0)).feeBps).to.equal(1000);
    await nft.connect(holder).setApprovalForAll(L, true);
    await expect(listings.connect(holder).list(N, legacyId, 1, ethers.ZeroAddress, 1000))
      .to.be.revertedWithCustomError(listings, "CreatorUnavailable");
    await listings.connect(stewardAdmin).setVerifiedCreator(N, legacyId, v02Admin.address);
    await listings.connect(holder).list(N, legacyId, 1, ethers.ZeroAddress, 1000);
    expect((await listings.getListing(1)).creator).to.equal(v02Admin.address);
  });
});
