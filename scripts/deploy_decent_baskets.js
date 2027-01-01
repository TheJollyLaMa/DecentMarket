// Deploys DecentBaskets on Base from decentagency.eth, then verifies it on BaseScan.
//   DEPLOY_ENV_FILE=<ignored env with AGENCY_ENS_PRIVATE_KEY> node scripts/deploy_decent_baskets.js                              dry run
//   DEPLOY_ENV_FILE=… ETHERSCAN_API_KEY=… CONFIRM_DEPLOY=decent-baskets-base node scripts/deploy_decent_baskets.js    deploy + verify
// Safe to rerun: the manifest records the transaction, so a rerun resumes instead of deploying twice.
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const AGENCY = "0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ARGS = [AGENCY, AGENCY, USDC];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const manifestPath = path.join(__dirname, "../deployments/decent-baskets-base.json");

async function main() {
  if (!process.env.DEPLOY_ENV_FILE) throw new Error("Provide the ignored deployer environment file");
  const config = dotenv.parse(fs.readFileSync(process.env.DEPLOY_ENV_FILE));
  const rpc = process.env.BASKETS_DEPLOY_RPC_URL || config.BASE_RPC_URL || "https://mainnet.base.org";
  const provider = new ethers.JsonRpcProvider(rpc, 8453, { staticNetwork: true, batchMaxCount: 1 });
  try {
    if (BigInt(await provider.send("eth_chainId", [])) !== 8453n) throw new Error("Base only");
    const key = config.AGENCY_ENS_PRIVATE_KEY || config.PRIVATE_KEY;
    const signer = new ethers.Wallet(key.startsWith("0x") ? key : `0x${key}`, provider);
    if (!same(signer.address, AGENCY)) throw new Error("decentagency.eth must deploy DecentBaskets");
    const artifact = require("../artifacts/contracts/DecentBaskets.sol/DecentBaskets.json");
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer);
    const deployment = await factory.getDeployTransaction(...ARGS);
    if (process.env.CONFIRM_DEPLOY !== "decent-baskets-base") {
      console.log(JSON.stringify({ mode: "dry-run", deployer: AGENCY, args: ARGS,
        balanceEth: ethers.formatEther(await provider.getBalance(AGENCY)),
        runtimeBytes: (artifact.deployedBytecode.length - 2) / 2,
        estimatedGas: String(await provider.estimateGas({ ...deployment, from: AGENCY })) }));
      return;
    }
    const verificationKey = process.env.ETHERSCAN_API_KEY || config.ETHERSCAN_API_KEY || config.BASESCAN_API_KEY;
    if (!verificationKey) throw new Error("BaseScan source verification credentials required before deployment");
    const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {
      schemaVersion: 1, chainId: 8453, contract: "DecentBaskets", admin: AGENCY, agency: AGENCY, usdc: USDC,
      constructorArgs: ARGS, deploymentDataHash: ethers.keccak256(deployment.data),
      terms: "One ERC-721 per fixed basket of 1-32 Base ERC-20/721/1155 rows; own USDC price; maker's first sale has no " +
        "royalty, later sales through the contract pay 10% to the Agency; holders can always unpack; administrator can " +
        "pause, return a paused basket to its holder and recover only unreserved assets",
      sourceVerified: false };
    if (manifest.deploymentDataHash !== ethers.keccak256(deployment.data)) throw new Error("Existing manifest mismatch");
    const save = () => {
      fs.writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(`${manifestPath}.tmp`, manifestPath);
    };
    if (!manifest.transactionHash) {
      manifest.transactionHash = (await factory.deploy(...ARGS)).deploymentTransaction().hash;
      save();
    }
    const receipt = await provider.waitForTransaction(manifest.transactionHash, 2, 180000);
    if (receipt?.status !== 1 || !receipt.contractAddress) throw new Error("DecentBaskets deployment did not confirm");
    Object.assign(manifest, { address: receipt.contractAddress, blockNumber: receipt.blockNumber,
      deployedAt: new Date((await provider.getBlock(receipt.blockNumber)).timestamp * 1000).toISOString() });
    save();
    const baskets = new ethers.Contract(manifest.address, artifact.abi, provider);
    const royalty = await baskets.royaltyInfo(1, 10_000n);
    if (!same(await baskets.owner(), AGENCY) || !same(await baskets.agency(), AGENCY) || !same(await baskets.usdc(), USDC) ||
        await baskets.paused() || !same(royalty[0], AGENCY) || royalty[1] !== 1000n) throw new Error("Deployed identity mismatch");
    process.env.ETHERSCAN_API_KEY = verificationKey;
    process.env.BASE_RPC_URL = rpc;
    process.env.HARDHAT_NETWORK = "base";
    const hre = require("hardhat");
    hre.config.etherscan.apiKey = verificationKey;
    try {
      await hre.run("verify:verify", { address: manifest.address, constructorArguments: ARGS,
        contract: "contracts/DecentBaskets.sol:DecentBaskets" });
    } catch (error) {
      if (!/already verified/i.test(error.message)) throw error;
    }
    manifest.sourceVerified = true;
    save();
    console.log(JSON.stringify({ address: manifest.address, transactionHash: manifest.transactionHash, sourceVerified: true }));
  } finally { provider.destroy(); }
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
