// Rehearses the pooled DVert sale on a Base fork with the live DecentNFT v0.3 and native USDC. Sends nothing to mainnet.
//   BASE_FORK_RPC=https://base-rpc.publicnode.com npx hardhat run scripts/rehearse_pooled_sale_fork.js
const { ethers, network } = require("hardhat");
const ADMIN = "0x807061DF657A7697c04045dA7d16D941861cAABc";
const NFT = "0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

async function main() {
  if ((await ethers.provider.getNetwork()).chainId !== 8453n) throw new Error("Run on a Base fork");
  // Calls at the fork block itself need remote hardfork history; run on a fresh local block instead.
  await network.provider.send("hardhat_mine", ["0x1"]);
  const [, a, b, buyer] = await ethers.getSigners();
  await network.provider.request({ method: "hardhat_impersonateAccount", params: [ADMIN] });
  await network.provider.send("hardhat_setBalance", [ADMIN, "0x56BC75E2D63100000"]);
  const admin = await ethers.getSigner(ADMIN);
  const nft = await ethers.getContractAt("DecentNFT_v0_3", NFT, admin);
  const usdc = await ethers.getContractAt("@openzeppelin/contracts/token/ERC20/IERC20.sol:IERC20", USDC);
  // FiatToken keeps balances in slot 9.
  await network.provider.send("hardhat_setStorageAt", [USDC,
    ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [buyer.address, 9])),
    ethers.zeroPadValue(ethers.toBeHex(1_000_000_000n), 32)]);
  if (await usdc.balanceOf(buyer.address) !== 1_000_000_000n) throw new Error("Could not fund the rehearsal buyer");

  const implementation = await (await ethers.getContractFactory("DecentCollabSplit_v0_1", admin)).deploy();
  const sale = await (await ethers.getContractFactory("DecentPooledSale_v0_1", admin)).deploy(ADMIN, implementation.target);
  const supply = 8888n, pool = 4444n, each = 2222n, price = 10_000_000n, key = ethers.id("rehearsal");
  const split = await sale.predictSplit(ADMIN, key);
  const tokenId = await nft.nextTokenId();
  const mintTx = await (await nft.multicall([
    nft.interface.encodeFunctionData("registerToken", [supply, "ipfs://rehearsal", 0, split, 1000]),
    nft.interface.encodeFunctionData("mintProduct", [a.address, tokenId, each]),
    nft.interface.encodeFunctionData("mintProduct", [b.address, tokenId, each]),
    nft.interface.encodeFunctionData("mintProduct", [sale.target, tokenId, pool]),
  ])).wait();
  const saleTx = await (await sale.multicall([
    sale.interface.encodeFunctionData("createSplit", [[a.address, b.address], [5000, 5000], key]),
    sale.interface.encodeFunctionData("openSale", [NFT, tokenId, pool, USDC, price, split]),
  ])).wait();
  await (await usdc.connect(buyer).approve(sale.target, price * 3n)).wait();
  const buyTx = await (await sale.connect(buyer).buy(0, 3, price * 3n)).wait();
  const wallet = await ethers.getContractAt("DecentCollabSplit_v0_1", split);
  await (await wallet.connect(a).release(USDC, a.address)).wait();
  const royalty = await nft.royaltyInfo(tokenId, 1_000_000n);
  const result = {
    tokenId: String(tokenId), minted: String(await nft.totalMinted(tokenId)),
    balances: [await nft.balanceOf(a.address, tokenId), await nft.balanceOf(b.address, tokenId), await nft.balanceOf(sale.target, tokenId),
      await nft.balanceOf(buyer.address, tokenId)].map(String),
    claimedByA: String(await usdc.balanceOf(a.address)), claimableByB: String(await wallet.releasable(USDC, b.address)),
    royalty: [royalty[0] === split, String(royalty[1])],
    gas: { mint: String(mintTx.gasUsed), openSale: String(saleTx.gasUsed), buy: String(buyTx.gasUsed) },
  };
  console.log(JSON.stringify(result));
  const ok = result.minted === "8888" && result.balances.join() === "2222,2222,4441,3" && result.claimedByA === "15000000" &&
    result.claimableByB === "15000000" && royalty[0] === split && royalty[1] === 100_000n;
  if (!ok) throw new Error("Rehearsal mismatch");
  console.log("Rehearsal passed");
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
