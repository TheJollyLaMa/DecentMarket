const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const ADMIN = "0x807061DF657A7697c04045dA7d16D941861cAABc";
const WORKER = "0x4894698f2B5cAF13Fad4Aa8fbaFE3618b960909F";
const TOKEN = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ROUTER = "0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5";
const CONTRACT = "WatchPartyEscrow";
const ARGS = [TOKEN, ROUTER, WORKER, ADMIN];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const manifestPath = path.join(__dirname, "../deployments/watch-party-escrow-v2-base.json");

async function main() {
  if (!process.env.DBUSK_ENV_FILE) throw new Error("Provide the ignored root-owner environment file");
  const config = dotenv.parse(fs.readFileSync(process.env.DBUSK_ENV_FILE));
  const rpc = process.env.WATCH_PARTY_DEPLOY_RPC_URL || config.BASE_RPC_URL || "https://mainnet.base.org";
  const provider = new ethers.JsonRpcProvider(rpc, 8453, { staticNetwork: true, batchMaxCount: 1 });
  try {
    if (BigInt(await provider.send("eth_chainId", [])) !== 8453n) throw new Error("Base only");
    const signer = new ethers.Wallet(config[process.env.WATCH_PARTY_DEPLOY_KEY_NAME || "MINT_OWNER_PRIVATE_KEY"] || config.PRIVATE_KEY, provider);
    if (!same(signer.address, ADMIN)) throw new Error("Root administrator must deploy the prototype");
    const router = new ethers.Contract(ROUTER, ["function paused() view returns(bool)",
      "function approvedAssets(address) view returns(bool)",
      "function funds(bytes32) view returns(string metadataUri,bool active,bool exists)"], provider);
    if (await router.paused() || !await router.approvedAssets(TOKEN)) throw new Error("Fund router or native USDC unavailable");
    for (const fund of ["dbusk-playback", "dbusk-top10"]) {
      const state = await router.funds(ethers.id(fund));
      if (!state.active || !state.exists) throw new Error(`Fund unavailable: ${fund}`);
    }
    const artifact = require(`../artifacts/contracts/${CONTRACT}.sol/${CONTRACT}.json`);
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer);
    const deployment = await factory.getDeployTransaction(...ARGS);
    const live = process.env.CONFIRM_DEPLOY === "watch-party-escrow-v2-base";
    console.log(JSON.stringify({ mode: live ? "live" : "dry-run", token: TOKEN, router: ROUTER, worker: WORKER, admin: ADMIN,
      price: "Initial $1 per 5 minutes (owner-adjustable), 10-second increments, 3-minute minimum, max 2h",
      pricingVersion: 2, split: "aired share 50% Playback / 50% Top10, rest refunded",
      runtimeBytes: (artifact.deployedBytecode.length - 2) / 2,
      estimatedGas: String(await provider.estimateGas({ ...deployment, from: ADMIN })) }));
    if (!live) return;
    const verificationConfig = process.env.WATCH_PARTY_VERIFY_ENV_FILE
      ? dotenv.parse(fs.readFileSync(process.env.WATCH_PARTY_VERIFY_ENV_FILE)) : config;
    const verificationKey = verificationConfig.ETHERSCAN_API_KEY || verificationConfig.BASESCAN_API_KEY;
    if (!verificationKey) throw new Error("BaseScan source verification credentials required before deployment");
    let manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
    const deploymentDataHash = ethers.keccak256(deployment.data);
    if (manifest && manifest.deploymentDataHash !== deploymentDataHash) throw new Error("Existing deployment manifest mismatch");
    manifest ||= { schemaVersion: 1, chainId: 8453, contract: CONTRACT, token: TOKEN, router: ROUTER, worker: WORKER,
      admin: ADMIN, unitPriceUnits: "1000000", unitSeconds: 300, maxVideoSeconds: 7200,
      pricingVersion: 2, billingSeconds: 10, minBillableSeconds: 180,
      escrow: "held until the party airs; worker settles aired share 50/50 Playback/Top10 and refunds the rest; payer may reclaim 24h after the slot",
      deploymentDataHash, sourceVerified: false };
    const save = () => {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(`${manifestPath}.tmp`, manifestPath);
    };
    if (!manifest.transactionHash) {
      const contract = await factory.deploy(...ARGS);
      manifest.transactionHash = contract.deploymentTransaction().hash;
      save();
    }
    const receipt = await provider.waitForTransaction(manifest.transactionHash, 2, 180000);
    if (receipt?.status !== 1 || !receipt.contractAddress) throw new Error("Deployment did not confirm");
    const transaction = await provider.getTransaction(manifest.transactionHash);
    if (!transaction || !same(transaction.from, ADMIN) || transaction.to !== null ||
        ethers.keccak256(transaction.data) !== deploymentDataHash) throw new Error("Deployment transaction identity mismatch");
    manifest.address = receipt.contractAddress;
    manifest.blockNumber = receipt.blockNumber;
    save();
    const escrow = new ethers.Contract(manifest.address, artifact.abi, provider);
    if (!same(await escrow.owner(), ADMIN) || !same(await escrow.worker(), WORKER) ||
        !same(await escrow.paymentToken(), TOKEN) || !same(await escrow.fundRouter(), ROUTER) ||
        await escrow.pricingVersion() !== 2n || await escrow.unitPrice() !== 1000000n || await escrow.priceFor(180) !== 600000n ||
        await escrow.priceFor(301) !== 1033334n || await escrow.paused()) throw new Error("Deployed escrow identity mismatch");
    process.env.ETHERSCAN_API_KEY = verificationKey;
    process.env.BASE_RPC_URL = rpc;
    process.env.HARDHAT_NETWORK = "base";
    const hre = require("hardhat");
    // Under `hardhat run` the config is already loaded, so the key must be set on it directly.
    hre.config.etherscan.apiKey = verificationKey;
    try {
      await hre.run("verify:verify", { address: manifest.address, constructorArguments: ARGS,
        contract: `contracts/${CONTRACT}.sol:${CONTRACT}` });
    } catch (error) {
      if (!/already verified/i.test(error.message)) throw error;
      console.log("BaseScan reports this exact contract is already verified.");
    }
    manifest.sourceVerified = true;
    save();
    console.log(JSON.stringify({ address: manifest.address, blockNumber: manifest.blockNumber,
      transactionHash: manifest.transactionHash, sourceVerified: true }));
  } finally { provider.destroy(); }
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
