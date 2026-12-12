const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Watch party escrow", function () {
  let escrow, token, router, admin, listener, other, worker;
  const PLAYBACK = ethers.id("dbusk-playback"), TOP10 = ethers.id("dbusk-top10");
  const video = ethers.id("youtube:dQw4w9WgXcQ");
  const types = { WatchPartyBooking: [
    { name: "payer", type: "address" }, { name: "bookingId", type: "bytes32" }, { name: "videoHash", type: "bytes32" },
    { name: "startAt", type: "uint64" }, { name: "videoSeconds", type: "uint32" }, { name: "deadline", type: "uint256" },
  ] };
  beforeEach(async function () {
    [admin, listener, other, worker] = await ethers.getSigners();
    token = await (await ethers.getContractFactory("MockDJukeToken")).deploy();
    router = await (await ethers.getContractFactory("MockDJukeRouter")).deploy();
    escrow = await (await ethers.getContractFactory("WatchPartyEscrow")).deploy(token.target, router.target, worker.address, admin.address);
    await token.mint(listener.address, 100_000_000);
    await token.connect(listener).approve(escrow.target, 100_000_000);
  });
  async function args({ id = "party-1", seconds = 889, startIn = 3600, payer = listener.address, signer = worker } = {}) {
    const now = await time.latest();
    const value = { payer, bookingId: ethers.id(id), videoHash: video, startAt: now + startIn, videoSeconds: seconds, deadline: now + 600 };
    const signature = await signer.signTypedData({ name: "DecentBuskingWatchParty", version: "1",
      chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: escrow.target }, types, value);
    return [value.bookingId, video, value.startAt, seconds, value.deadline, signature];
  }

  it("prices $1 per started five minutes up to two hours", async function () {
    expect(await escrow.priceFor(1)).to.equal(1_000_000);
    expect(await escrow.priceFor(300)).to.equal(1_000_000);
    expect(await escrow.priceFor(889)).to.equal(3_000_000);
    expect(await escrow.priceFor(7200)).to.equal(24_000_000);
    await expect(escrow.priceFor(7201)).to.be.revertedWith("Video length out of range");
    await expect(escrow.priceFor(0)).to.be.revertedWith("Video length out of range");
  });

  it("holds a worker-signed booking, then charges only what aired: half Playback, half Top10, rest refunded", async function () {
    const booking = await args();
    await expect(escrow.connect(listener).book(...booking))
      .to.emit(escrow, "WatchPartyBooked").withArgs(booking[0], listener.address, video, booking[2], 889, 3_000_000);
    expect(await escrow.heldBookings()).to.deep.equal([booking[0]]);
    expect(await escrow.heldTotal()).to.equal(3_000_000);
    await expect(escrow.connect(listener).book(...booking)).to.be.revertedWith("Booking exists");
    await expect(escrow.connect(worker).settle(booking[0], 600)).to.be.revertedWith("Party has not started");
    await expect(escrow.connect(other).settle(booking[0], 0)).to.be.revertedWith("Not settlement worker");

    await time.increaseTo(booking[2] + 900);
    const before = await token.balanceOf(listener.address);
    // 444 of 889 seconds aired: 1,498,312 charged (floored for the listener), 1,501,688 back.
    await expect(escrow.connect(worker).settle(booking[0], 444))
      .to.emit(escrow, "WatchPartySettled").withArgs(booking[0], 444, 749_156, 749_156, 1_501_688);
    expect(await router.received(PLAYBACK)).to.equal(749_156);
    expect(await router.received(TOP10)).to.equal(749_156);
    expect(await token.balanceOf(listener.address) - before).to.equal(1_501_688);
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
      .to.emit(escrow, "WatchPartyRefunded").withArgs(first[0], listener.address, worker.address, 3_000_000);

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
    await expect(escrow.recoverToken(token.target, admin.address, 3_000_000))
      .to.emit(escrow, "AdministratorRecovery").withArgs(token.target, admin.address, 3_000_000);
    await expect(escrow.connect(other).setWorker(other.address)).to.be.revertedWithCustomError(escrow, "OwnableUnauthorizedAccount");
    await expect(escrow.setWorker(other.address)).to.emit(escrow, "WorkerUpdated").withArgs(other.address);
  });
});
