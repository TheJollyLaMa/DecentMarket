const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DJuke long-form atomic checkout", function () {
  let box, checkout, token, router, admin, listener, other, artist, worker;
  const song = ethers.id("long-recording"), replacement = ethers.id("replacement");
  const checkoutTypes = { LongFormCheckout: [
    { name: "listener", type: "address" }, { name: "songId", type: "bytes32" },
    { name: "maxPrice", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
  ] };
  const gasTypes = { GasQuote: [
    { name: "listener", type: "address" }, { name: "songId", type: "bytes32" },
    { name: "maxPrice", type: "uint256" }, { name: "fulfillmentCostWei", type: "uint256" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
  ] };
  const domain = async (name, version, address) => ({ name, version,
    chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: address });
  beforeEach(async function () {
    [admin, listener, other, artist, worker] = await ethers.getSigners();
    token = await (await ethers.getContractFactory("MockDJukeToken")).deploy();
    router = await (await ethers.getContractFactory("MockDJukeRouter")).deploy();
    const module = await (await ethers.getContractFactory("DJukeSponsoredPlaylistModule")).deploy();
    box = await (await ethers.getContractFactory("DecentJukeBox_v0_5")).deploy(
      token.target, router.target, ethers.id("repo"), ethers.id("pinners"), admin.address,
      worker.address, ethers.parseEther("0.001"), module.target, ethers.id("playback"), ethers.id("top10"));
    checkout = await (await ethers.getContractFactory("DJukeLongFormCheckout")).deploy(box.target, admin.address);
    await box.grantRole(await box.REGISTRAR_ROLE(), admin.address);
    await box.grantRole(await box.FULFILLER_ROLE(), worker.address);
    for (const id of [song, replacement]) await box.registerSong(id, `ipfs://${id.slice(2)}`, [artist.address], [10000]);
    await token.mint(listener.address, 100000000);
    await token.connect(listener).approve(checkout.target, 100000000);
  });
  async function quote(payer = listener.address) {
    const maxPrice = await box.quote(), nonce = await box.gasQuoteNonces(checkout.target);
    const deadline = (await ethers.provider.getBlock("latest")).timestamp + 180;
    const signature = await worker.signTypedData(await domain("DecentJukeBox", "0.2", box.target), gasTypes,
      { listener: checkout.target, songId: song, maxPrice, fulfillmentCostWei: 0, nonce, deadline });
    const authorization = await worker.signTypedData(await domain("DJukeLongFormCheckout", "1", checkout.target), checkoutTypes,
      { listener: payer, songId: song, maxPrice, nonce, deadline });
    return [song, maxPrice, nonce, deadline, signature, authorization];
  }
  it("adds exactly $3 at every queue tier and preserves the normal artist / fund allocation", async function () {
    for (let i = 0; i < 9; i++) {
      const price = await box.quote();
      const before = await token.balanceOf(listener.address);
      await expect(checkout.connect(listener).requestPlay(...await quote()))
        .to.emit(checkout, "LongFormRequested").withArgs(i, listener.address, song, price, 3000000);
      expect(before - await token.balanceOf(listener.address)).to.equal(price + 3000000n);
      expect((await box.getRequest(i)).amount).to.equal(price);
      expect(await checkout.requestOwners(i)).to.equal(listener.address);
    }
    expect(await router.received(ethers.id("dbusk-playback"))).to.equal(13500000);
    expect(await router.received(ethers.id("dbusk-top10"))).to.equal(13500000);
    await box.connect(worker).fulfill(0, song, 0, ethers.id("twenty-minute-proof"));
    expect(await token.balanceOf(artist.address)).to.equal(225000);
    expect(await router.received(ethers.id("repo"))).to.equal(5000);
    expect(await router.received(ethers.id("pinners"))).to.equal(20000);
    expect(await token.balanceOf(checkout.target)).to.equal(0);
    expect(await token.allowance(checkout.target, box.target)).to.equal(0);
    expect(await token.allowance(checkout.target, router.target)).to.equal(0);
  });
  it("binds listener, song, nonce and maximum price, with no partial payment on rejection", async function () {
    const args = await quote();
    await expect(checkout.connect(other).requestPlay(...args)).to.be.revertedWith("Invalid listener authorization");
    const changed = [...args]; changed[0] = replacement;
    await expect(checkout.connect(listener).requestPlay(...changed)).to.be.revertedWith("Invalid listener authorization");
    await checkout.connect(listener).requestPlay(...args);
    await expect(checkout.connect(listener).requestPlay(...args)).to.be.revertedWith("Refresh checkout quote");
    expect(await token.balanceOf(listener.address)).to.equal(96750000);
  });
  it("rolls back the entire checkout if the DJuke call or a fund deposit fails", async function () {
    const args = await quote();
    await box.pauseRequests();
    await expect(checkout.connect(listener).requestPlay(...args)).to.be.reverted;
    expect(await token.balanceOf(listener.address)).to.equal(100000000);
    expect(await box.nextRequestId()).to.equal(0);
    expect(await router.received(ethers.id("dbusk-top10"))).to.equal(0);
    await box.resumeRequests();
    await router.setRejectedFund(ethers.id("dbusk-top10"));
    await expect(checkout.connect(listener).requestPlay(...await quote())).to.be.revertedWith("Specific fund unavailable");
    expect(await token.balanceOf(listener.address)).to.equal(100000000);
    expect(await router.received(ethers.id("dbusk-playback"))).to.equal(0);
    expect(await box.nextRequestId()).to.equal(0);
    expect(await box.gasQuoteNonces(checkout.target)).to.equal(0);
    await router.setRejectedFund(ethers.ZeroHash);
    await checkout.connect(listener).requestPlay(...await quote());
  });
  it("allows only an owner and worker-authorized replacement, without charging the $3 again", async function () {
    await checkout.connect(listener).requestPlay(...await quote());
    const types = { LongFormReplacement: [
      { name: "listener", type: "address" }, { name: "requestId", type: "uint256" },
      { name: "songId", type: "bytes32" }, { name: "revision", type: "uint256" }, { name: "deadline", type: "uint256" },
    ] };
    const deadline = (await ethers.provider.getBlock("latest")).timestamp + 180;
    const signature = await worker.signTypedData(await domain("DJukeLongFormCheckout", "1", checkout.target), types,
      { listener: listener.address, requestId: 0, songId: replacement, revision: 0, deadline });
    await expect(checkout.connect(other).replaceRequest(0, replacement, 0, deadline, signature)).to.be.revertedWith("Not request owner");
    const before = await token.balanceOf(listener.address);
    await checkout.connect(listener).replaceRequest(0, replacement, 0, deadline, signature);
    expect((await box.getRequest(0)).songId).to.equal(replacement);
    expect(await token.balanceOf(listener.address)).to.equal(before);
    await expect(checkout.connect(listener).replaceRequest(0, replacement, 0, deadline, signature)).to.be.revertedWith("Request changed");
  });
  it("rejects expired / wrong-core signatures and lets a concurrent listener refresh after a shared nonce race", async function () {
    const first = await quote();
    const concurrent = await quote(other.address);
    await token.mint(other.address, 10000000);
    await token.connect(other).approve(checkout.target, 10000000);
    const wrongCore = [...first]; wrongCore[4] = "0x";
    await expect(checkout.connect(listener).requestPlay(...wrongCore)).to.be.reverted;
    expect(await token.balanceOf(listener.address)).to.equal(100000000);
    expect(await box.gasQuoteNonces(checkout.target)).to.equal(0);
    await checkout.connect(listener).requestPlay(...first);
    await expect(checkout.connect(other).requestPlay(...concurrent)).to.be.revertedWith("Refresh checkout quote");
    await checkout.connect(other).requestPlay(...await quote(other.address));
    expect(await checkout.requestOwners(1)).to.equal(other.address);
    const expired = await quote();
    await ethers.provider.send("evm_increaseTime", [181]);
    await ethers.provider.send("evm_mine", []);
    await expect(checkout.connect(listener).requestPlay(...expired)).to.be.revertedWith("Expired authorization");
    expect(await box.nextRequestId()).to.equal(2);
  });
  it("retains explicit steward recovery and a pause switch without granting them to listeners", async function () {
    await token.mint(checkout.target, 123);
    await expect(checkout.connect(listener).recoverToken(token.target, listener.address, 123)).to.be.reverted;
    await checkout.recoverToken(token.target, listener.address, 123);
    await checkout.setPaused(true);
    await expect(checkout.connect(listener).requestPlay(...await quote())).to.be.revertedWithCustomError(checkout, "EnforcedPause");
  });
});
