const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const CORE = "0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51";
const ADMIN = "0x807061DF657A7697c04045dA7d16D941861cAABc";
const WORKER = "0x4894698f2B5cAF13Fad4Aa8fbaFE3618b960909F";
const TOKEN = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ROUTER = "0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5";
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const CONTRACT = "DJukeLongFormEscrowCheckout";
const manifestPath = path.join(__dirname, "../deployments/djuke-longform-escrow-base.json");

async function main() {
  if (!process.env.DBUSK_ENV_FILE) throw new Error("Provide the ignored root-owner environment file");
  const config = dotenv.parse(fs.readFileSync(process.env.DBUSK_ENV_FILE));
  const rpc = process.env.DJUKE_DEPLOY_RPC_URL || config.BASE_RPC_URL || "https://mainnet.base.org";
  const provider = new ethers.JsonRpcProvider(rpc, 8453, { staticNetwork: true, batchMaxCount: 1 });
  try {
    if (BigInt(await provider.send("eth_chainId", [])) !== 8453n) throw new Error("Base only");
    const signer = new ethers.Wallet(config[process.env.DJUKE_DEPLOY_KEY_NAME || "MINT_OWNER_PRIVATE_KEY"] || config.PRIVATE_KEY, provider);
    if (!same(signer.address, ADMIN)) throw new Error("Root administrator must deploy the prototype");
    const core = new ethers.Contract(CORE, [
      "function CONTRACT_VERSION() view returns(string)", "function paymentToken() view returns(address)",
      "function fundRouter() view returns(address)", "function gasWorker() view returns(address)",
    ], provider);
    if (await core.CONTRACT_VERSION() !== "0.5" || !same(await core.paymentToken(), TOKEN) ||
        !same(await core.fundRouter(), ROUTER) || !same(await core.gasWorker(), WORKER)) {
      throw new Error("Unexpected core DJuke configuration");
    }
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
    const deployment = await factory.getDeployTransaction(CORE, ADMIN);
    const live = process.env.CONFIRM_DEPLOY === "djuke-longform-escrow-base";
    console.log(JSON.stringify({ mode: live ? "live" : "dry-run", core: CORE, admin: ADMIN,
      surchargeUnits: "3000000", playbackUnits: "1500000", top10Units: "1500000", escrow: "held until DJuke fulfill",
      runtimeBytes: (artifact.deployedBytecode.length - 2) / 2,
      estimatedGas: String(await provider.estimateGas({ ...deployment, from: ADMIN })) }));
    if (!live) return;
    const verificationConfig = process.env.DJUKE_VERIFY_ENV_FILE
      ? dotenv.parse(fs.readFileSync(process.env.DJUKE_VERIFY_ENV_FILE)) : config;
    const verificationKey = verificationConfig.ETHERSCAN_API_KEY || verificationConfig.BASESCAN_API_KEY;
    if (!verificationKey) throw new Error("BaseScan source verification credentials required before deployment");
    let manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
    const deploymentDataHash = ethers.keccak256(deployment.data);
    if (manifest && (manifest.core !== CORE || manifest.admin !== ADMIN ||
        manifest.deploymentDataHash !== deploymentDataHash)) throw new Error("Existing deployment manifest mismatch");
    manifest ||= { schemaVersion: 1, chainId: 8453, core: CORE, admin: ADMIN, token: TOKEN, router: ROUTER,
      worker: WORKER, contract: CONTRACT, surchargeUnits: "3000000", playbackUnits: "1500000", top10Units: "1500000",
      escrow: "released to funds only after DJuke fulfill; refundable by worker/steward, or listener after 24h",
      deploymentDataHash, sourceVerified: false };
    const save = () => {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(`${manifestPath}.tmp`, manifestPath);
    };
    if (!manifest.transactionHash) {
      const contract = await factory.deploy(CORE, ADMIN);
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
    const checkout = new ethers.Contract(manifest.address, artifact.abi, provider);
    if (!same(await checkout.owner(), ADMIN) || !same(await checkout.djuke(), CORE) ||
        !same(await checkout.paymentToken(), TOKEN) || !same(await checkout.fundRouter(), ROUTER) ||
        await checkout.SURCHARGE() !== 3000000n || await checkout.REFUND_DELAY() !== 86400n || await checkout.paused()) throw new Error("Deployed checkout identity mismatch");
    process.env.ETHERSCAN_API_KEY = verificationKey;
    process.env.BASE_RPC_URL = rpc;
    process.env.HARDHAT_NETWORK = "base";
    const hre = require("hardhat");
    try {
      await hre.run("verify:verify", { address: manifest.address, constructorArguments: [CORE, ADMIN],
        contract: `contracts/${CONTRACT}.sol:${CONTRACT}` });
    } catch (error) {
      if (!/already verified/i.test(error.message)) throw error;
      console.log("BaseScan reports this exact contract is already verified.");
    }
    manifest.sourceVerified = true;
    save();
    console.log(JSON.stringify({ address: manifest.address, transactionHash: manifest.transactionHash,
      sourceVerified: true, workerActivation: "Not performed; deploy compatible worker/site before setting DJUKE_LONG_FORM_CHECKOUT_ADDRESS" }));
  } finally { provider.destroy(); }
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
