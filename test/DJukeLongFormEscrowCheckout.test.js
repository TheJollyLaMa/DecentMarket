const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DJuke long-form escrowed checkout", function () {
  let box, checkout, token, router, admin, listener, other, artist, worker;
  const song = ethers.id("long-recording"), replacement = ethers.id("replacement");
  const PLAYBACK = ethers.id("dbusk-playback"), TOP10 = ethers.id("dbusk-top10");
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
    checkout = await (await ethers.getContractFactory("DJukeLongFormEscrowCheckout")).deploy(box.target, admin.address);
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
  const play = (requestId, proof = "twenty-minute-proof") => box.connect(worker).fulfill(requestId, song, 0, ethers.id(proof));

  it("holds the $3 until DJuke records the slot as played, then releases $1.50 Playback / $1.50 Top10", async function () {
    const price = await box.quote();
    const before = await token.balanceOf(listener.address);
    await expect(checkout.connect(listener).requestPlay(...await quote()))
      .to.emit(checkout, "LongFormRequested").withArgs(0, listener.address, song, price, 3000000);
    expect(before - await token.balanceOf(listener.address)).to.equal(price + 3000000n);
    expect(await token.balanceOf(checkout.target)).to.equal(3000000);
    expect(await router.received(PLAYBACK)).to.equal(0);
    expect(await router.received(TOP10)).to.equal(0);
    expect(await checkout.heldRequests()).to.deep.equal([0n]);
    expect(await checkout.requestOwners(0)).to.equal(listener.address);
    await expect(checkout.releaseSurcharge(0)).to.be.revertedWith("Slot not played yet");

    await play(0);
    expect(await token.balanceOf(artist.address)).to.equal(225000);
    await expect(checkout.connect(other).releaseSurcharge(0)).to.emit(checkout, "SurchargeReleased").withArgs(0, 1500000, 1500000);
    expect(await router.received(PLAYBACK)).to.equal(1500000);
    expect(await router.received(TOP10)).to.equal(1500000);
    expect(await token.balanceOf(checkout.target)).to.equal(0);
    expect(await checkout.heldTotal()).to.equal(0);
    expect(await checkout.heldRequests()).to.deep.equal([]);
    expect(await token.allowance(checkout.target, router.target)).to.equal(0);
    await expect(checkout.releaseSurcharge(0)).to.be.revertedWith("Surcharge not held");
    await expect(checkout.refundSurcharge(0)).to.be.revertedWith("Surcharge not held");
  });

  it("refunds an unplayed slot: worker or steward immediately, the listener only after 24 hours", async function () {
    for (let i = 0; i < 3; i++) await checkout.connect(listener).requestPlay(...await quote());
    const balance = await token.balanceOf(listener.address);
    await expect(checkout.connect(other).refundSurcharge(0)).to.be.revertedWith("Refund not available yet");
    await expect(checkout.connect(listener).refundSurcharge(0)).to.be.revertedWith("Refund not available yet");
    await expect(checkout.connect(worker).refundSurcharge(1))
      .to.emit(checkout, "SurchargeRefunded").withArgs(1, listener.address, worker.address, 3000000);
    await checkout.connect(admin).refundSurcharge(2);
    expect(await token.balanceOf(listener.address)).to.equal(balance + 6000000n);
    expect(await checkout.heldRequests()).to.deep.equal([0n]);
    await expect(checkout.releaseSurcharge(1)).to.be.revertedWith("Surcharge not held");

    await ethers.provider.send("evm_increaseTime", [24 * 60 * 60]);
    await ethers.provider.send("evm_mine", []);
    await expect(checkout.connect(other).refundSurcharge(0)).to.be.revertedWith("Refund not available yet");
    await checkout.connect(listener).refundSurcharge(0);
    expect(await token.balanceOf(listener.address)).to.equal(balance + 9000000n);
    expect(await token.balanceOf(checkout.target)).to.equal(0);
    expect(await router.received(PLAYBACK) + await router.received(TOP10)).to.equal(0);
  });

  it("never refunds a slot that has played", async function () {
    await checkout.connect(listener).requestPlay(...await quote());
    await play(0);
    await ethers.provider.send("evm_increaseTime", [24 * 60 * 60]);
    await ethers.provider.send("evm_mine", []);
    for (const caller of [listener, worker, admin]) {
      await expect(checkout.connect(caller).refundSurcharge(0)).to.be.revertedWith("Slot already played");
    }
    await checkout.releaseSurcharge(0);
  });

  it("rolls back checkout atomically and keeps the escrow retryable if a fund rejects the release", async function () {
    await box.pauseRequests();
    await expect(checkout.connect(listener).requestPlay(...await quote())).to.be.reverted;
    expect(await token.balanceOf(listener.address)).to.equal(100000000);
    await box.resumeRequests();
    await checkout.connect(listener).requestPlay(...await quote());
    await play(0);
    await router.setRejectedFund(TOP10);
    await expect(checkout.releaseSurcharge(0)).to.be.revertedWith("Specific fund unavailable");
    expect(await checkout.heldRequests()).to.deep.equal([0n]);
    expect(await token.balanceOf(checkout.target)).to.equal(3000000);
    await router.setRejectedFund(ethers.ZeroHash);
    await checkout.releaseSurcharge(0);
    expect(await router.received(TOP10)).to.equal(1500000);
  });

  it("binds the listener authorization and keeps the escrow through an owner replacement", async function () {
    const args = await quote();
    await expect(checkout.connect(other).requestPlay(...args)).to.be.revertedWith("Invalid listener authorization");
    await checkout.connect(listener).requestPlay(...args);
    await expect(checkout.connect(listener).requestPlay(...args)).to.be.revertedWith("Refresh checkout quote");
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
    expect((await checkout.escrows(0)).status).to.equal(1);
  });

  it("retains steward recovery and pause, while settlement still works when paused", async function () {
    await checkout.connect(listener).requestPlay(...await quote());
    await play(0);
    await checkout.setPaused(true);
    await expect(checkout.connect(listener).requestPlay(...await quote())).to.be.revertedWithCustomError(checkout, "EnforcedPause");
    await checkout.releaseSurcharge(0);
    await token.mint(checkout.target, 123);
    await expect(checkout.connect(listener).recoverToken(token.target, listener.address, 123)).to.be.reverted;
    await checkout.recoverToken(token.target, listener.address, 123);
  });
});
