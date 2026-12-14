const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DecentPooledSale v0.1 with DecentCollabSplit wallets", function () {
  let nft, usdc, sale, admin, jolly, vac, buyer, other;
  const USDC = n => BigInt(Math.round(n * 1e6));
  const salt = ethers.id("dvert:canopy-invite");

  beforeEach(async function () {
    [admin, jolly, vac, buyer, other] = await ethers.getSigners();
    nft = await (await ethers.getContractFactory("DecentNFT_v0_3")).deploy("", admin.address, 500);
    usdc = await (await ethers.getContractFactory("MockDJukeToken")).deploy();
    const implementation = await (await ethers.getContractFactory("DecentCollabSplit_v0_1")).deploy();
    sale = await (await ethers.getContractFactory("DecentPooledSale_v0_1")).deploy(admin.address, implementation.target);
    await usdc.mint(buyer.address, USDC(1000));
    await usdc.connect(buyer).approve(sale.target, USDC(1000));
  });

  // Mint as the Studio does: the wallet is the royalty receiver, half the supply goes to the pool, the rest to the collaborators.
  async function issue({ supply, pool, price, payees, shares, key = salt }) {
    const split = await sale.predictSplit(admin.address, key);
    await sale.createSplit(payees.map(p => p.address), shares, key);
    const tokenId = await nft.nextTokenId();
    await nft.registerToken(supply, "ipfs://ad", 0, split, 1000);
    const kept = supply - pool;
    for (const [i, payee] of payees.entries()) await nft.mintProduct(payee.address, tokenId, Math.floor(kept * shares[i] / 10000));
    await nft.mintProduct(sale.target, tokenId, pool);
    await sale.openSale(nft.target, tokenId, pool, usdc.target, USDC(price), split);
    return { tokenId, split: await ethers.getContractAt("DecentCollabSplit_v0_1", split), saleId: (await sale.saleCount()) - 1n };
  }

  it("sells one pool at this ad's own price and lets each collaborator claim their share independently", async function () {
    const { tokenId, split, saleId } = await issue({ supply: 8888, pool: 4444, price: 10, payees: [jolly, vac], shares: [5000, 5000] });
    expect(await nft.balanceOf(jolly.address, tokenId)).to.equal(2222);
    expect(await nft.balanceOf(vac.address, tokenId)).to.equal(2222);
    expect(await sale.pooled(nft.target, tokenId)).to.equal(4444);
    expect((await nft.royaltyInfo(tokenId, USDC(100)))[0]).to.equal(split.target);

    await expect(sale.connect(buyer).buy(saleId, 3, USDC(30))).to.emit(sale, "Purchased").withArgs(saleId, buyer.address, 3, USDC(30));
    expect(await nft.balanceOf(buyer.address, tokenId)).to.equal(3);
    expect(await usdc.balanceOf(sale.target)).to.equal(0);
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(USDC(15));

    await split.connect(other).release(usdc.target, jolly.address);
    expect(await usdc.balanceOf(jolly.address)).to.equal(USDC(15));
    expect(await split.releasable(usdc.target, vac.address)).to.equal(USDC(15));

    await sale.connect(buyer).buy(saleId, 1, USDC(10));
    await usdc.mint(split.target, USDC(4)); // a resale royalty arriving as a plain transfer
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(USDC(7));
    expect(await split.releasable(usdc.target, vac.address)).to.equal(USDC(22));
    await split.release(usdc.target, vac.address);
    await expect(split.release(usdc.target, vac.address)).to.be.revertedWithCustomError(split, "NothingToRelease");
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(USDC(7));
  });

  it("takes different figures for every sale and rejects unset or unfair ones", async function () {
    const first = await issue({ supply: 100, pool: 50, price: 5, payees: [jolly, vac], shares: [6000, 4000] });
    const second = await issue({ supply: 14, pool: 4, price: 2.5, payees: [vac, other, jolly], shares: [7000, 2000, 1000], key: ethers.id("b") });
    expect(await nft.balanceOf(jolly.address, first.tokenId)).to.equal(30);
    await sale.connect(buyer).buy(second.saleId, 4, USDC(10));
    expect((await sale.getSale(second.saleId)).open).to.equal(false);
    expect(await second.split.releasable(usdc.target, vac.address)).to.equal(USDC(7));
    expect(await second.split.releasable(usdc.target, other.address)).to.equal(USDC(2));
    expect(await first.split.releasable(usdc.target, jolly.address)).to.equal(0);
    await expect(sale.connect(buyer).buy(second.saleId, 1, USDC(10))).to.be.revertedWithCustomError(sale, "SaleNotOpen");

    await expect(sale.createSplit([jolly.address, vac.address], [6000, 3000], ethers.id("c")))
      .to.be.revertedWithCustomError(first.split, "InvalidShares");
    await expect(sale.createSplit([jolly.address, jolly.address], [5000, 5000], ethers.id("d")))
      .to.be.revertedWithCustomError(first.split, "InvalidShares");
    await expect(sale.openSale(nft.target, first.tokenId, 1, usdc.target, USDC(5), first.split.target))
      .to.be.revertedWithCustomError(sale, "InvalidSale");
    await expect(sale.connect(other).openSale(nft.target, 99, 1, usdc.target, 1, other.address))
      .to.be.revertedWithCustomError(sale, "OwnableUnauthorizedAccount");
    await nft.registerToken(5, "ipfs://x", 0, admin.address, 0);
    await nft.mintProduct(sale.target, second.tokenId + 1n, 5);
    await expect(sale.openSale(nft.target, second.tokenId + 1n, 5, usdc.target, 0, admin.address))
      .to.be.revertedWithCustomError(sale, "InvalidSale");
    await expect(sale.openSale(nft.target, second.tokenId + 1n, 6, usdc.target, 1, admin.address))
      .to.be.revertedWithCustomError(sale, "NotEnoughEditions");
  });

  it("creates the wallet and opens the sale in one owner transaction", async function () {
    const key = ethers.id("one-tx"), split = await sale.predictSplit(admin.address, key), tokenId = await nft.nextTokenId();
    await nft.multicall([
      nft.interface.encodeFunctionData("registerToken", [10, "ipfs://ad", 0, split, 1000]),
      nft.interface.encodeFunctionData("mintProduct", [jolly.address, tokenId, 5]),
      nft.interface.encodeFunctionData("mintProduct", [sale.target, tokenId, 5]),
    ]);
    await sale.multicall([
      sale.interface.encodeFunctionData("createSplit", [[jolly.address, vac.address], [5000, 5000], key]),
      sale.interface.encodeFunctionData("openSale", [nft.target, tokenId, 5, usdc.target, USDC(1), split]),
    ]);
    await sale.connect(buyer).buy(0, 2, USDC(2));
    expect(await usdc.balanceOf(split)).to.equal(USDC(2));
    await expect(sale.connect(other).multicall([sale.interface.encodeFunctionData("setPrice", [0, 1])]))
      .to.be.revertedWithCustomError(sale, "OwnableUnauthorizedAccount");
  });

  it("charges a recovery to everyone by share and splits a shortfall in proportion, not first come first served", async function () {
    await sale.createSplit([jolly.address, vac.address, other.address], [5000, 2500, 2500], ethers.id("three"));
    const split = await ethers.getContractAt("DecentCollabSplit_v0_1", await sale.predictSplit(admin.address, ethers.id("three")));
    await usdc.mint(split.target, USDC(100));
    await split.release(usdc.target, jolly.address);
    await split.adminRecover(usdc.target, admin.address, USDC(40));
    expect(await split.releasable(usdc.target, vac.address)).to.equal(USDC(5));
    expect(await split.releasable(usdc.target, other.address)).to.equal(USDC(5));
    await split.release(usdc.target, vac.address);
    expect(await split.releasable(usdc.target, other.address)).to.equal(USDC(5), "one claim does not take the other's part");
    await split.release(usdc.target, other.address);
    expect(await usdc.balanceOf(split.target)).to.equal(0);
  });

  it("passes on the wait of a collaborator owed less than their part, so claims never race", async function () {
    await sale.createSplit([admin.address, jolly.address, vac.address, other.address], [4000, 2000, 2000, 2000], ethers.id("four"));
    const split = await ethers.getContractAt("DecentCollabSplit_v0_1", await sale.predictSplit(admin.address, ethers.id("four")));
    await usdc.mint(split.target, 295);
    await split.release(usdc.target, jolly.address);
    await usdc.mint(split.target, 205);
    await split.release(usdc.target, admin.address);
    await split.adminRecover(usdc.target, buyer.address, 200);
    expect(await usdc.balanceOf(split.target)).to.equal(41);
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(0);
    expect(await split.releasable(usdc.target, vac.address)).to.equal(20);
    expect(await split.releasable(usdc.target, other.address)).to.equal(20);
    await split.release(usdc.target, vac.address);
    // Rounding may move one base unit (a millionth of a USDC); never more than is held.
    expect(await split.releasable(usdc.target, other.address)).to.be.closeTo(20n, 1n);
    await usdc.mint(split.target, 1000);
    for (const payee of [admin, jolly, vac, other]) await split.release(usdc.target, payee.address);
    expect([await split.released(usdc.target, admin.address), await split.released(usdc.target, jolly.address),
      await split.released(usdc.target, vac.address), await split.released(usdc.target, other.address)])
      .to.deep.equal([600n, 300n, 300n, 300n], "later income brings everyone to their exact share");
  });

  it("protects buyers from a price change and lets the owner pause, reprice and close", async function () {
    const { tokenId, saleId } = await issue({ supply: 20, pool: 10, price: 10, payees: [jolly, vac], shares: [5000, 5000] });
    await sale.setPrice(saleId, USDC(12));
    await expect(sale.connect(buyer).buy(saleId, 1, USDC(10))).to.be.revertedWithCustomError(sale, "PriceAboveLimit");
    await expect(sale.connect(buyer).buy(saleId, 11, USDC(500))).to.be.revertedWithCustomError(sale, "NotEnoughEditions");
    await sale.pause();
    await expect(sale.connect(buyer).buy(saleId, 1, USDC(12))).to.be.revertedWithCustomError(sale, "EnforcedPause");
    await sale.unpause();
    await sale.connect(buyer).buy(saleId, 1, USDC(12));
    await expect(sale.connect(other).closeSale(saleId, other.address)).to.be.revertedWithCustomError(sale, "OwnableUnauthorizedAccount");
    await expect(sale.closeSale(saleId, admin.address)).to.emit(sale, "SaleClosed").withArgs(saleId, admin.address, 9);
    expect(await nft.balanceOf(admin.address, tokenId)).to.equal(9);
    expect(await sale.pooled(nft.target, tokenId)).to.equal(0);
  });

  it("recovers only what no open sale accounts for, and keeps wallet recovery with the administrator", async function () {
    const { tokenId, split } = await issue({ supply: 20, pool: 10, price: 10, payees: [jolly, vac], shares: [5000, 5000] });
    await expect(sale.recoverERC1155(nft.target, tokenId, 1, admin.address)).to.be.revertedWithCustomError(sale, "NotEnoughEditions");
    await nft.connect(jolly).safeTransferFrom(jolly.address, sale.target, tokenId, 2, "0x");
    await sale.recoverERC1155(nft.target, tokenId, 2, jolly.address);
    expect(await nft.balanceOf(jolly.address, tokenId)).to.equal(5);
    await usdc.mint(sale.target, 7);
    await sale.recoverERC20(usdc.target, 7, admin.address);

    await usdc.mint(split.target, USDC(20));
    await admin.sendTransaction({ to: split.target, value: 1000n });
    expect(await split.releasable(ethers.ZeroAddress, vac.address)).to.equal(500);
    await split.release(usdc.target, jolly.address);
    await expect(split.connect(jolly).adminRecover(usdc.target, jolly.address, 1)).to.be.revertedWithCustomError(split, "NotAdmin");
    await expect(split.adminRecover(usdc.target, admin.address, USDC(10))).to.emit(split, "AdminRecovered");
    expect(await split.releasable(usdc.target, vac.address)).to.equal(0);
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(0);
    await usdc.mint(split.target, USDC(10));
    expect(await split.releasable(usdc.target, vac.address)).to.equal(USDC(10), "later income first evens out the recovery");
    expect(await split.releasable(usdc.target, jolly.address)).to.equal(0);
    await expect(sale.renounceOwnership()).to.be.revertedWithCustomError(sale, "InvalidSale");
    await expect(split.initialize(other.address, [other.address], [10000])).to.be.revertedWithCustomError(split, "InvalidInitialization");
    expect(await split.admin()).to.equal(admin.address);
    expect(await split.payees()).to.deep.equal([jolly.address, vac.address]);
  });
});
