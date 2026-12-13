const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Watch party escrow", function () {
  let escrow, token, router, admin, listener, other, worker;
  const PLAYBACK = ethers.id("dbusk-playback"), TOP10 = ethers.id("dbusk-top10");
  const video = ethers.id("youtube:dQw4w9WgXcQ");
  const types = { WatchPartyBooking: [
    { name: "payer", type: "address" }, { name: "bookingId", type: "bytes32" }, { name: "videoHash", type: "bytes32" },
    { name: "startAt", type: "uint64" }, { name: "videoSeconds", type: "uint32" },
    { name: "unitPrice", type: "uint32" }, { name: "deadline", type: "uint256" },
  ] };
  beforeEach(async function () {
    [admin, listener, other, worker] = await ethers.getSigners();
    token = await (await ethers.getContractFactory("MockDJukeToken")).deploy();
    router = await (await ethers.getContractFactory("MockDJukeRouter")).deploy();
    escrow = await (await ethers.getContractFactory("WatchPartyEscrow")).deploy(token.target, router.target, worker.address, admin.address);
    await token.mint(listener.address, 100_000_000);
    await token.connect(listener).approve(escrow.target, 100_000_000);
  });
  async function args({ id = "party-1", seconds = 889, startIn = 3600, payer = listener.address,
    signer = worker, unitPrice = 1_000_000 } = {}) {
    const now = await time.latest();
    const value = { payer, bookingId: ethers.id(id), videoHash: video, startAt: now + startIn,
      videoSeconds: seconds, unitPrice, deadline: now + 600 };
    const signature = await signer.signTypedData({ name: "DecentBuskingWatchParty", version: "2",
      chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: escrow.target }, types, value);
    return [value.bookingId, video, value.startAt, seconds, unitPrice, value.deadline, signature];
  }

  it("prices ten-second increments with a three-minute minimum and rounds the total only once", async function () {
    expect(await escrow.pricingVersion()).to.equal(2);
    expect(await escrow.priceFor(1)).to.equal(600_000);
    expect(await escrow.priceFor(180)).to.equal(600_000);
    expect(await escrow.priceFor(181)).to.equal(633_334);
    expect(await escrow.priceFor(300)).to.equal(1_000_000);
    expect(await escrow.priceFor(301)).to.equal(1_033_334);
    expect(await escrow.priceFor(310)).to.equal(1_033_334);
    expect(await escrow.priceFor(311)).to.equal(1_066_667);
    expect(await escrow.priceFor(889)).to.equal(2_966_667);
    expect(await escrow.priceFor(7200)).to.equal(24_000_000);
    await expect(escrow.priceFor(7201)).to.be.revertedWith("Video length out of range");
    await expect(escrow.priceFor(0)).to.be.revertedWith("Video length out of range");
  });

  it("holds a worker-signed booking, then charges only what aired: half Playback, half Top10, rest refunded", async function () {
    const booking = await args();
    await expect(escrow.connect(listener).book(...booking))
      .to.emit(escrow, "WatchPartyBooked").withArgs(booking[0], listener.address, video, booking[2], 889, 2_966_667);
    expect(await escrow.heldBookings()).to.deep.equal([booking[0]]);
    expect(await escrow.heldTotal()).to.equal(2_966_667);
    await expect(escrow.connect(listener).book(...booking)).to.be.revertedWith("Booking exists");
    await expect(escrow.connect(worker).settle(booking[0], 600)).to.be.revertedWith("Party has not started");
    await expect(escrow.connect(other).settle(booking[0], 0)).to.be.revertedWith("Not settlement worker");

    await time.increaseTo(booking[2] + 900);
    const before = await token.balanceOf(listener.address);
    // 444 seconds bills 450 seconds: 1.50 USDC, with the rest returned.
    await expect(escrow.connect(worker).settle(booking[0], 444))
      .to.emit(escrow, "WatchPartySettled").withArgs(booking[0], 444, 750_000, 750_000, 1_466_667);
    expect(await router.received(PLAYBACK)).to.equal(750_000);
    expect(await router.received(TOP10)).to.equal(750_000);
    expect(await token.balanceOf(listener.address) - before).to.equal(1_466_667);
    expect(await token.balanceOf(escrow.target)).to.equal(0);
    expect(await escrow.heldBookings()).to.deep.equal([]);
    await expect(escrow.connect(worker).settle(booking[0], 444)).to.be.revertedWith("Booking not held");
  });

  it("caps played time at the paid length and refunds nothing for a full party", async function () {
    const booking = await args({ seconds: 600 });
    await escrow.connect(listener).book(...booking);
    await time.increaseTo(booking[2] + 700);
    await expect(escrow.connect(admin).settle(booking[0], 9999))
      .to.emit(escrow, "WatchPartySettled").withArgs(booking[0], 600, 1_000_000, 1_000_000, 0);
  });

  it("changes future prices only, rejecting stale or edited quotes without taking funds", async function () {
    const booked = await args({ seconds: 600 });
    await escrow.connect(listener).book(...booked);
    const stale = await args({ id: "stale-rate", seconds: 300 });
    await expect(escrow.connect(other).setUnitPrice(1_500_000))
      .to.be.revertedWithCustomError(escrow, "OwnableUnauthorizedAccount");
    await expect(escrow.setUnitPrice(0)).to.be.revertedWith("Invalid watch party rate");
    await expect(escrow.setUnitPrice(1_500_000)).to.emit(escrow, "UnitPriceUpdated").withArgs(1_000_000, 1_500_000);
    await expect(escrow.connect(listener).book(...stale)).to.be.revertedWith("Watch party rate changed");
    stale[4] = 1_500_000;
    await expect(escrow.connect(listener).book(...stale)).to.be.revertedWith("Invalid booking authorization");
    expect(await token.balanceOf(listener.address)).to.equal(98_000_000);
    const newBooking = await args({ id: "new-rate", seconds: 300, unitPrice: 1_500_000 });
    await expect(escrow.connect(listener).book(...newBooking))
      .to.emit(escrow, "WatchPartyBooked").withArgs(newBooking[0], listener.address, video, newBooking[2], 300, 1_500_000);
    await time.increaseTo(booked[2]);
    await expect(escrow.connect(worker).settle(booked[0], 300))
      .to.emit(escrow, "WatchPartySettled").withArgs(booked[0], 300, 500_000, 500_000, 1_000_000);
  });

  it("charges the minimum for short positive playback, refunds unplayed bookings and preserves the odd-unit split", async function () {
    const short = await args({ id: "short", seconds: 90 });
    await escrow.connect(listener).book(...short);
    await time.increaseTo(short[2]);
    await expect(escrow.connect(worker).settle(short[0], 1))
      .to.emit(escrow, "WatchPartySettled").withArgs(short[0], 1, 300_000, 300_000, 0);
    const unplayed = await args({ id: "unplayed", seconds: 301 });
    await escrow.connect(listener).book(...unplayed);
    await expect(escrow.connect(worker).settle(unplayed[0], 0))
      .to.emit(escrow, "WatchPartySettled").withArgs(unplayed[0], 0, 0, 0, 1_033_334);
    const odd = await args({ id: "odd", seconds: 311 });
    await escrow.connect(listener).book(...odd);
    await time.increaseTo(odd[2]);
    await expect(escrow.connect(worker).settle(odd[0], 311))
      .to.emit(escrow, "WatchPartySettled").withArgs(odd[0], 311, 533_333, 533_334, 0);
    expect(await token.allowance(escrow.target, router.target)).to.equal(0);
    expect(await escrow.heldTotal()).to.equal(0);
  });

  it("rejects unsigned, mis-signed, stale or already-started bookings", async function () {
    const forged = await args({ signer: other });
    await expect(escrow.connect(listener).book(...forged)).to.be.revertedWith("Invalid booking authorization");
    const forOther = await args({ payer: other.address });
    await expect(escrow.connect(listener).book(...forOther)).to.be.revertedWith("Invalid booking authorization");
    const longer = await args();
    longer[3] = 60;
    await expect(escrow.connect(listener).book(...longer)).to.be.revertedWith("Invalid booking authorization");
    const started = await args({ startIn: -3600 });
    await expect(escrow.connect(listener).book(...started)).to.be.revertedWith("Slot already started");
    const stale = await args();
    await time.increase(900);
    await expect(escrow.connect(listener).book(...stale)).to.be.revertedWith("Expired authorization");
    await escrow.setPaused(true);
    await expect(escrow.connect(listener).book(...await args({ id: "paused" }))).to.be.revertedWithCustomError(escrow, "EnforcedPause");
  });

  it("lets the worker refund at once and the payer reclaim only a day after the slot", async function () {
    const first = await args({ id: "cancelled" });
    await escrow.connect(listener).book(...first);
    await expect(escrow.connect(worker).refund(first[0]))
      .to.emit(escrow, "WatchPartyRefunded").withArgs(first[0], listener.address, worker.address, 2_966_667);

    const second = await args({ id: "never-settled" });
    await escrow.connect(listener).book(...second);
    await expect(escrow.connect(listener).refund(second[0])).to.be.revertedWith("Refund not available yet");
    await time.increaseTo(second[2] + 889 + 900 + 86400);
    await expect(escrow.connect(other).refund(second[0])).to.be.revertedWith("Refund not available yet");
    await expect(escrow.connect(listener).refund(second[0])).to.emit(escrow, "WatchPartyRefunded");
    expect(await token.balanceOf(listener.address)).to.equal(100_000_000);
  });

  it("keeps steward recovery and worker rotation owner-only", async function () {
    const booking = await args();
    await escrow.connect(listener).book(...booking);
    await expect(escrow.connect(other).recoverToken(token.target, other.address, 1)).to.be.revertedWithCustomError(escrow, "OwnableUnauthorizedAccount");
    await expect(escrow.recoverToken(token.target, admin.address, 2_966_667))
      .to.emit(escrow, "AdministratorRecovery").withArgs(token.target, admin.address, 2_966_667);
    await expect(escrow.connect(other).setWorker(other.address)).to.be.revertedWithCustomError(escrow, "OwnableUnauthorizedAccount");
    await expect(escrow.setWorker(other.address)).to.emit(escrow, "WorkerUpdated").withArgs(other.address);
  });
});
