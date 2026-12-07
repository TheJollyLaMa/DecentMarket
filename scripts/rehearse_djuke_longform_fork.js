const fs = require("node:fs");
const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");
const dotenv = require("dotenv");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
  assert.equal(network.name, "hardhat");
  assert.ok(network.config.forking, "Local Base fork required; never run against a live network");
  assert.equal(Number((await ethers.provider.getNetwork()).chainId), 8453);
  await network.provider.send("hardhat_mine", ["0x3"]);
  if (!process.env.DBUSK_ENV_FILE) throw new Error("Provide the ignored worker environment file");
  const config = dotenv.parse(fs.readFileSync(process.env.DBUSK_ENV_FILE));
  const worker = new ethers.Wallet(config.DJUKE_FULFILLER_PRIVATE_KEY);
  const core = await ethers.getContractAt("DecentJukeBox_v0_5", "0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51");
  assert.equal((await core.gasWorker()).toLowerCase(), worker.address.toLowerCase());
  const [admin, listener, other] = await ethers.getSigners();
  const sidecar = await (await ethers.getContractFactory("DJukeLongFormEscrowCheckout")).deploy(core.target, admin.address);
  const tokenAddress = await core.paymentToken(), routerAddress = await core.fundRouter();
  const token = new ethers.Contract(tokenAddress, ["function balanceOf(address) view returns(uint256)",
    "function transfer(address,uint256) returns(bool)", "function approve(address,uint256) returns(bool)"], listener);
  const router = new ethers.Contract(routerAddress, ["function fundBalances(bytes32,address) view returns(uint256)"], ethers.provider);
  const playback = ethers.id("dbusk-playback"), top10 = ethers.id("dbusk-top10");
  const songId = "0x38f54594ed5f6d3bb0d3214b1e8a20ec68cab8a396f36ad1c0fd4d6a57b8b905";
  const replacement = "0x85eedb98d66dfb673e89b3d8bbc5b3029927cf31cd1be819a905f38c44b53571";
  assert.equal((await core.getSong(songId)).enabled, true);
  assert.equal((await core.getSong(replacement)).enabled, true);
  const price = await core.quote(), total = price + 3000000n;
  await network.provider.send("hardhat_impersonateAccount", [routerAddress]);
  await network.provider.send("hardhat_setBalance", [routerAddress, ethers.toBeHex(ethers.parseEther("1"))]);
  await (await token.connect(await ethers.getSigner(routerAddress)).transfer(listener.address, total)).wait();
  await (await token.approve(sidecar.target, total)).wait();
  if (!process.env.DBUSK_SOURCE_DIR) throw new Error("Provide the receiving app source checkout in DBUSK_SOURCE_DIR");
  const { LONG_FORM_TYPES, LONG_FORM_REPLACEMENT_TYPES, longFormDomain } =
    await import(pathToFileURL(path.join(process.env.DBUSK_SOURCE_DIR, "js/djuke-longform.mjs")).href);
  const gasTypes = { GasQuote: [
    { name: "listener", type: "address" }, { name: "songId", type: "bytes32" },
    { name: "maxPrice", type: "uint256" }, { name: "fulfillmentCostWei", type: "uint256" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
  ] };
  const nonce = await core.gasQuoteNonces(sidecar.target);
  const deadline = (await ethers.provider.getBlock("latest")).timestamp + 120;
  const authorization = { listener: listener.address, songId, maxPrice: price, nonce, deadline };
  const coreSignature = await worker.signTypedData({ name: "DecentJukeBox", version: "0.2",
    chainId: 8453, verifyingContract: core.target }, gasTypes,
    { ...authorization, listener: sidecar.target, fulfillmentCostWei: 0 });
  const signature = await worker.signTypedData(longFormDomain(sidecar.target), LONG_FORM_TYPES, authorization);
  const args = [songId, price, nonce, deadline, coreSignature, signature];
  const balances = async () => Promise.all([token.balanceOf(listener.address), token.balanceOf(core.target),
    router.fundBalances(playback, tokenAddress), router.fundBalances(top10, tokenAddress)]);
  const before = await balances(), requestId = await core.nextRequestId();
  await assert.rejects(sidecar.connect(other).requestPlay(...args), /Invalid listener authorization/);
  assert.deepEqual(await balances(), before);
  await (await sidecar.connect(listener).requestPlay(...args)).wait();
  const after = await balances();
  assert.equal(before[0] - after[0], total);
  assert.equal(after[1] - before[1], price);
  assert.equal(after[2], before[2]);
  assert.equal(after[3], before[3]);
  assert.equal(await token.balanceOf(sidecar.target), 3000000n);
  await assert.rejects(sidecar.releaseSurcharge(requestId), /Slot not played yet/);
  assert.equal(await sidecar.requestOwners(requestId), listener.address);
  assert.equal((await core.getRequest(requestId)).payer.toLowerCase(), sidecar.target.toLowerCase());
  const change = { listener: listener.address, requestId, songId: replacement, revision: 0, deadline };
  const changeSignature = await worker.signTypedData(longFormDomain(sidecar.target), LONG_FORM_REPLACEMENT_TYPES, change);
  await (await sidecar.connect(listener).replaceRequest(requestId, replacement, 0, deadline, changeSignature)).wait();
  assert.equal((await core.getRequest(requestId)).songId, replacement);
  assert.deepEqual(await balances(), after);

  const steward = "0x807061DF657A7697c04045dA7d16D941861cAABc";
  assert.ok(await core.hasRole(ethers.ZeroHash, steward));
  await network.provider.send("hardhat_impersonateAccount", [steward]);
  await network.provider.send("hardhat_setBalance", [steward, ethers.toBeHex(ethers.parseEther("1"))]);
  const stewardSigner = await ethers.getSigner(steward);
  await (await core.connect(stewardSigner).grantRole(await core.FULFILLER_ROLE(), admin.address)).wait();
  for (let head = await core.headRequestId(); head <= requestId; head++) {
    const pending = await core.getRequest(head);
    await (await core.connect(admin).fulfill(head, pending.songId, pending.revision, ethers.id(`fork-rehearsal-${head}`))).wait();
  }
  await (await sidecar.connect(other).releaseSurcharge(requestId)).wait();
  const released = await balances();
  assert.equal(released[2] - before[2], 1500000n);
  assert.equal(released[3] - before[3], 1500000n);
  assert.equal(await token.balanceOf(sidecar.target), 0n);

  const nextPrice = await core.quote(), nextNonce = await core.gasQuoteNonces(sidecar.target);
  const nextDeadline = (await ethers.provider.getBlock("latest")).timestamp + 120;
  const nextAuth = { listener: listener.address, songId, maxPrice: nextPrice, nonce: nextNonce, deadline: nextDeadline };
  await (await token.connect(await ethers.getSigner(routerAddress)).transfer(listener.address, nextPrice + 3000000n)).wait();
  await (await token.approve(sidecar.target, nextPrice + 3000000n)).wait();
  const refundId = await core.nextRequestId();
  await (await sidecar.connect(listener).requestPlay(songId, nextPrice, nextNonce, nextDeadline,
    await worker.signTypedData({ name: "DecentJukeBox", version: "0.2", chainId: 8453, verifyingContract: core.target }, gasTypes,
      { ...nextAuth, listener: sidecar.target, fulfillmentCostWei: 0 }),
    await worker.signTypedData(longFormDomain(sidecar.target), LONG_FORM_TYPES, nextAuth))).wait();
  const beforeRefund = await token.balanceOf(listener.address);
  await network.provider.send("hardhat_impersonateAccount", [worker.address]);
  await network.provider.send("hardhat_setBalance", [worker.address, ethers.toBeHex(ethers.parseEther("1"))]);
  await (await sidecar.connect(await ethers.getSigner(worker.address)).refundSurcharge(refundId)).wait();
  assert.equal(await token.balanceOf(listener.address) - beforeRefund, 3000000n);
  assert.deepEqual((await balances()).slice(2), released.slice(2));
  console.log(JSON.stringify({ localForkOnly: true, baseCore: core.target, surchargeUnits: "3000000",
    heldUntilFulfill: true, releasedPlaybackUnits: "1500000", releasedTop10Units: "1500000",
    workerRefundVerified: true, ownershipAndReplacementVerified: true }));
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
