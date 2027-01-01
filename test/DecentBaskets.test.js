const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DecentBaskets", function () {
  const uri = "ipfs://bafkreif3f5phhxr46nrfivux6vknvpnvfoeq63b6xheivchmsyiiukidem";
  let admin, maker, buyer, collector, artist, agency, usd, nft, edition, baskets, assets;

  beforeEach(async function () {
    [admin, maker, buyer, collector, artist, agency] = await ethers.getSigners();
    usd = await ethers.deployContract("MockListingsUSDC");
    nft = await ethers.deployContract("MockTipNFT721");
    edition = await ethers.deployContract("MockCreatorRoyalty1155", [artist.address]);
    baskets = await ethers.deployContract("DecentBaskets", [admin.address, agency.address, usd.target]);
    await usd.mint(maker, 50);
    await nft.mint(maker, 6);
    await edition.mint(maker, 5);
    await usd.connect(maker).approve(baskets, 50);
    await nft.connect(maker).approve(baskets, 6);
    await edition.connect(maker).setApprovalForAll(baskets, true);
    assets = [[0, usd.target, 0, 50], [1, nft.target, 6, 1], [2, edition.target, 0, 3]];
  });

  it("sells the whole bundle, relists at a different price, then unpacks the original assets", async function () {
    await baskets.connect(maker).pack(assets, uri, 200);
    expect(await baskets.tokenURI(1)).to.equal(uri);
    expect(await baskets.contents(1)).to.have.length(3);
    await usd.mint(buyer, 200);
    await usd.connect(buyer).approve(baskets, 200);
    await baskets.connect(buyer).buy(1, maker, 200);
    expect(await baskets.ownerOf(1)).to.equal(buyer.address);
    expect(await usd.balanceOf(maker)).to.equal(200);
    expect(await baskets.royaltyInfo(1, 300)).to.deep.equal([agency.address, 30n]);
    await baskets.connect(buyer).setPrice(1, 300);
    await usd.mint(collector, 300);
    await usd.connect(collector).approve(baskets, 300);
    await baskets.connect(collector).buy(1, buyer, 300);
    expect(await usd.balanceOf(buyer)).to.equal(270);
    expect(await usd.balanceOf(agency)).to.equal(30);
    await expect(baskets.connect(buyer).unpack(1)).to.be.revertedWith("Holder only");
    await baskets.connect(collector).unpack(1);
    expect(await usd.balanceOf(collector)).to.equal(50);
    expect(await nft.ownerOf(6)).to.equal(collector.address);
    expect(await edition.balanceOf(collector, 0)).to.equal(3);
    expect(await edition.royaltyInfo(0, 300)).to.deep.equal([artist.address, 15n]);
    await expect(baskets.ownerOf(1)).to.be.revertedWithCustomError(baskets, "ERC721NonexistentToken");
  });

  it("rolls back a short deposit and cancels the old offer on transfer", async function () {
    await expect(baskets.connect(maker).pack([assets[0], assets[1], [2, edition.target, 0, 6]], uri, 10)).to.be.reverted;
    expect(await usd.balanceOf(maker)).to.equal(50);
    expect(await nft.ownerOf(6)).to.equal(maker.address);
    await baskets.connect(maker).pack(assets, uri, 10);
    await baskets.connect(maker).transferFrom(maker, buyer, 1);
    await expect(baskets.connect(collector).buy(1, maker, 10)).to.be.revertedWith("Offer changed");
    await baskets.pause();
    for (const a of assets) await expect(baskets.recoverStray(a, admin)).to.be.revertedWith("Reserved");
    await baskets.emergencyReturn(1);
    expect(await nft.ownerOf(6)).to.equal(buyer.address);
    expect(await usd.balanceOf(buyer)).to.equal(50);
  });

  it("rejects duplicates, stale offers and unapproved payments without losing backing", async function () {
    const row = [2, edition.target, 0, 1];
    await expect(baskets.connect(maker).pack([row, row], uri, 0)).to.be.revertedWith("Duplicate or conflicting asset");
    await baskets.connect(maker).pack(assets, uri, 0);
    await baskets.connect(maker).setPrice(1, 203);
    await expect(baskets.connect(buyer).buy(1, maker, 200)).to.be.revertedWith("Offer changed");
    await expect(baskets.connect(buyer).buy(1, maker, 203)).to.be.reverted;
    expect(await baskets.ownerOf(1)).to.equal(maker.address);
    await usd.mint(baskets, 12);
    await baskets.pause();
    await expect(baskets.connect(buyer).emergencyReturn(1)).to.be.revertedWithCustomError(baskets, "OwnableUnauthorizedAccount");
    await baskets.recoverStray([0,usd.target,0,12], admin);
    expect(await usd.balanceOf(baskets)).to.equal(50);
    await baskets.connect(maker).unpack(1);
    expect(await usd.balanceOf(maker)).to.equal(50);
    await expect(baskets.connect(maker).unpack(1)).to.be.revertedWithCustomError(baskets, "ERC721NonexistentToken");
  });
});
