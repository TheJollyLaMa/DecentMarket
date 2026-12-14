// Deploys DecentCollabSplit_v0_1 (clone implementation) and DecentPooledSale_v0_1 on Base, then verifies both on BaseScan.
//   DBUSK_ENV_FILE=<ignored root-owner env> node scripts/deploy_pooled_sale.js                      dry run
//   DBUSK_ENV_FILE=… CONFIRM_DEPLOY=pooled-sale-v01-base node scripts/deploy_pooled_sale.js       deploy + verify
// Safe to rerun: the manifest records each transaction, so a rerun resumes instead of deploying twice.
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const ADMIN = "0x807061DF657A7697c04045dA7d16D941861cAABc";
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const manifestPath = path.join(__dirname, "../deployments/pooled-sale-v01-base.json");
const STEPS = [
  { key: "split", contract: "DecentCollabSplit_v0_1", file: "DecentCollabSplit_v0.1.sol", args: () => [] },
  { key: "sale", contract: "DecentPooledSale_v0_1", file: "DecentPooledSale_v0.1.sol", args: manifest => [ADMIN, manifest.split.address] },
];

async function main() {
  if (!process.env.DBUSK_ENV_FILE) throw new Error("Provide the ignored root-owner environment file");
  const config = dotenv.parse(fs.readFileSync(process.env.DBUSK_ENV_FILE));
  const rpc = process.env.POOLED_SALE_DEPLOY_RPC_URL || config.BASE_RPC_URL || "https://mainnet.base.org";
  const provider = new ethers.JsonRpcProvider(rpc, 8453, { staticNetwork: true, batchMaxCount: 1 });
  try {
    if (BigInt(await provider.send("eth_chainId", [])) !== 8453n) throw new Error("Base only");
    const signer = new ethers.Wallet(config.MINT_OWNER_PRIVATE_KEY || config.PRIVATE_KEY, provider);
    if (!same(signer.address, ADMIN)) throw new Error("Root administrator must deploy the prototype");
    const live = process.env.CONFIRM_DEPLOY === "pooled-sale-v01-base";
    const verificationKey = config.ETHERSCAN_API_KEY || config.BASESCAN_API_KEY;
    let manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : { schemaVersion: 1,
      chainId: 8453, admin: ADMIN,
      terms: "Per-sale supply, pool size, price, pay token and collaborator shares; proceeds go to a DecentCollabSplit clone " +
        "where each collaborator claims independently; administrator recovery on both contracts",
      sourceVerified: false };
    const save = () => {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(`${manifestPath}.tmp`, manifestPath);
    };
    if (!live) {
      const report = { mode: "dry-run", admin: ADMIN, balanceEth: ethers.formatEther(await provider.getBalance(ADMIN)), steps: [] };
      for (const step of STEPS) {
        const artifact = require(`../artifacts/contracts/${step.file}/${step.contract}.json`);
        const args = step.key === "sale" ? [ADMIN, manifest.split?.address || ethers.ZeroAddress.replace(/0$/, "1")] : [];
        const deployment = await new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer).getDeployTransaction(...args);
        report.steps.push({ contract: step.contract, runtimeBytes: (artifact.deployedBytecode.length - 2) / 2,
          estimatedGas: String(await provider.estimateGas({ ...deployment, from: ADMIN })) });
      }
      console.log(JSON.stringify(report));
      return;
    }
    if (!verificationKey) throw new Error("BaseScan source verification credentials required before deployment");
    for (const step of STEPS) {
      const artifact = require(`../artifacts/contracts/${step.file}/${step.contract}.json`);
      const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer);
      const args = step.args(manifest);
      const dataHash = ethers.keccak256((await factory.getDeployTransaction(...args)).data);
      const entry = manifest[step.key] ||= { contract: step.contract, constructorArgs: args, deploymentDataHash: dataHash };
      if (entry.deploymentDataHash !== dataHash) throw new Error(`Existing manifest mismatch for ${step.contract}`);
      if (!entry.transactionHash) {
        entry.transactionHash = (await factory.deploy(...args)).deploymentTransaction().hash;
        save();
      }
      const receipt = await provider.waitForTransaction(entry.transactionHash, 2, 180000);
      if (receipt?.status !== 1 || !receipt.contractAddress) throw new Error(`${step.contract} deployment did not confirm`);
      entry.address = receipt.contractAddress;
      entry.blockNumber = receipt.blockNumber;
      save();
    }
    const sale = new ethers.Contract(manifest.sale.address, require("../artifacts/contracts/DecentPooledSale_v0.1.sol/DecentPooledSale_v0_1.json").abi, provider);
    if (!same(await sale.owner(), ADMIN) || !same(await sale.splitImplementation(), manifest.split.address) || await sale.paused() ||
        await sale.saleCount() !== 0n) throw new Error("Deployed sale identity mismatch");
    process.env.ETHERSCAN_API_KEY = verificationKey;
    process.env.BASE_RPC_URL = rpc;
    process.env.HARDHAT_NETWORK = "base";
    const hre = require("hardhat");
    hre.config.etherscan.apiKey = verificationKey;
    for (const step of STEPS) {
      try {
        await hre.run("verify:verify", { address: manifest[step.key].address, constructorArguments: manifest[step.key].constructorArgs,
          contract: `contracts/${step.file}:${step.contract}` });
      } catch (error) {
        if (!/already verified/i.test(error.message)) throw error;
      }
      manifest[step.key].sourceVerified = true;
      save();
    }
    manifest.sourceVerified = true;
    save();
    console.log(JSON.stringify({ split: manifest.split.address, sale: manifest.sale.address, sourceVerified: true }));
  } finally { provider.destroy(); }
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
