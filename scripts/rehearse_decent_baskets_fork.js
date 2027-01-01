// Rehearses DecentBaskets on a LOCAL Base fork with real Supporter DNFTs and native USDC. Broadcasts nothing.
//   BASE_FORK_RPC=https://base-rpc.publicnode.com npx hardhat run scripts/rehearse_decent_baskets_fork.js
const { ethers, network } = require("hardhat");

const AGENCY = "0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a";
const SUPPORTER = "0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const [A, B] = [85n, 87n];
const ERC20 = "@openzeppelin/contracts/token/ERC20/IERC20.sol:IERC20";
const ERC1155 = "@openzeppelin/contracts/token/ERC1155/IERC1155.sol:IERC1155";

async function fundUsdc(usdc, holder, amount) {
  for (let slot = 0; slot < 20; slot++) {
    const key = ethers.solidityPackedKeccak256(["uint256", "uint256"], [holder, slot]);
    const previous = await network.provider.send("eth_getStorageAt", [USDC, key]);
    await network.provider.send("hardhat_setStorageAt", [USDC, key, ethers.toBeHex(amount, 32)]);
    if (await usdc.balanceOf(holder) === amount) return;
    await network.provider.send("hardhat_setStorageAt", [USDC, key, previous]);
  }
  throw new Error("Could not locate the fork USDC balance slot");
}

async function reverts(promise, reason) {
  try { await promise; } catch (error) {
    if (!String(error.message).includes(reason)) throw error;
    return;
  }
  throw new Error(`Expected revert: ${reason}`);
}

async function main() {
  if ((await ethers.provider.getNetwork()).chainId !== 8453n) throw new Error("Run on a Base fork");
  await network.provider.send("hardhat_mine", ["0x1"]);
  await network.provider.request({ method: "hardhat_impersonateAccount", params: [AGENCY] });
  await network.provider.send("hardhat_setBalance", [AGENCY, "0x56BC75E2D63100000"]);
  const agency = await ethers.getSigner(AGENCY);
  const [, buyer, collector] = await ethers.getSigners();
  const usdc = await ethers.getContractAt(ERC20, USDC);
  const supporter = await ethers.getContractAt(ERC1155, SUPPORTER, agency);
  for (const who of [buyer.address, collector.address]) await fundUsdc(usdc, who, 100_000_000n);

  const baskets = await (await ethers.getContractFactory("DecentBaskets", agency)).deploy(AGENCY, AGENCY, USDC);
  await (await supporter.setApprovalForAll(baskets.target, true)).wait();
  await (await usdc.connect(agency).approve(baskets.target, 1_000_000n)).wait();
  const start = { a: await supporter.balanceOf(AGENCY, A), b: await supporter.balanceOf(AGENCY, B), usdc: await usdc.balanceOf(AGENCY) };

  const rows = [[2, SUPPORTER, A, 2n], [2, SUPPORTER, B, 1n], [0, USDC, 0n, 1_000_000n]];
  const packTx = await (await baskets.connect(agency).pack(rows, "ipfs://rehearsal-basket", 5_000_000n)).wait();
  if (await supporter.balanceOf(baskets.target, A) !== 2n || await usdc.allowance(AGENCY, baskets.target) !== 0n)
    throw new Error("Pack did not hold the exact Supporter editions");

  await (await usdc.connect(buyer).approve(baskets.target, 5_000_000n)).wait();
  const agencyBefore = await usdc.balanceOf(AGENCY);
  const firstSale = await (await baskets.connect(buyer).buy(1, AGENCY, 5_000_000n)).wait();
  if (await usdc.balanceOf(AGENCY) - agencyBefore !== 5_000_000n) throw new Error("Maker's first sale should carry no royalty");

  await (await baskets.connect(buyer).setPrice(1, 6_000_000n)).wait();
  await (await usdc.connect(collector).approve(baskets.target, 6_000_000n)).wait();
  const [buyerBefore, agencyBeforeResale] = [await usdc.balanceOf(buyer.address), await usdc.balanceOf(AGENCY)];
  const resale = await (await baskets.connect(collector).buy(1, buyer.address, 6_000_000n)).wait();
  if (await usdc.balanceOf(buyer.address) - buyerBefore !== 5_400_000n || await usdc.balanceOf(AGENCY) - agencyBeforeResale !== 600_000n)
    throw new Error("Resale should pay 10% to the Agency");

  const unpackTx = await (await baskets.connect(collector).unpack(1)).wait();
  if (await supporter.balanceOf(collector.address, A) !== 2n || await supporter.balanceOf(collector.address, B) !== 1n ||
      await usdc.balanceOf(collector.address) !== 100_000_000n - 6_000_000n + 1_000_000n || await baskets.balanceOf(collector.address) !== 0n)
    throw new Error("Unpack did not return the exact contents");

  // Recovery: a paused basket returns to its holder; only unreserved strays can be recovered.
  await (await usdc.connect(agency).approve(baskets.target, 0n)).wait();
  await (await baskets.connect(agency).pack([[2, SUPPORTER, A, 1n]], "ipfs://rehearsal-basket-2", 0n)).wait();
  await (await baskets.connect(agency).transferFrom(AGENCY, buyer.address, 2)).wait();
  await (await supporter.safeTransferFrom(AGENCY, baskets.target, B, 1n, "0x")).wait();
  await (await baskets.connect(agency).pause()).wait();
  await reverts(baskets.connect(agency).pack([[2, SUPPORTER, A, 1n]], "ipfs://paused", 0n), "EnforcedPause");
  await reverts(baskets.connect(agency).recoverStray([2, SUPPORTER, A, 1n], AGENCY), "Reserved");
  await (await baskets.connect(agency).recoverStray([2, SUPPORTER, B, 1n], AGENCY)).wait();
  await (await baskets.connect(agency).emergencyReturn(2)).wait();
  await (await baskets.connect(agency).unpause()).wait();
  if (await supporter.balanceOf(buyer.address, A) !== 1n || await supporter.balanceOf(baskets.target, A) !== 0n ||
      await supporter.balanceOf(baskets.target, B) !== 0n) throw new Error("Recovery paths did not settle exactly");

  console.log(JSON.stringify({
    forkBlock: await ethers.provider.getBlockNumber(), contract: baskets.target,
    agencyDelta: { supporterA: String(await supporter.balanceOf(AGENCY, A) - start.a), supporterB: String(await supporter.balanceOf(AGENCY, B) - start.b),
      usdc: String(await usdc.balanceOf(AGENCY) - start.usdc) },
    royalty: (await baskets.royaltyInfo(1, 10_000n)).map(String),
    gas: { pack: String(packTx.gasUsed), firstSale: String(firstSale.gasUsed), resale: String(resale.gasUsed), unpack: String(unpackTx.gasUsed) },
    checks: ["exact pack", "first sale no royalty", "resale 10%", "exact unpack", "paused pack blocked",
      "reserved recovery blocked", "stray recovered", "emergency return to holder"],
  }, null, 1));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
