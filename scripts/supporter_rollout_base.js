// Creator Supporter rollout on Base: creator-minter sidecar + seller listings for the existing DecentNFT v0.2.
// Every phase is a dry run unless explicitly confirmed. Choose a phase with SUPPORTER_ROLLOUT:
//   check      read-only status and app configuration (default)
//   deploy     deploy the sidecar and listings          CONFIRM_DEPLOY=yes
//   configure  listings source/fees, edition gifts      CONFIRM_DEPLOY=yes
//   grant      v0.2 DEFAULT_ADMIN_ROLE -> sidecar       CONFIRM_GRANT=<exact sidecar address>
//   Base:  SUPPORTER_ROLLOUT=deploy npx hardhat run scripts/supporter_rollout_base.js --network base
//   Fork rehearsal (no keys): npm run rehearse:creator-supporter-rollout:fork
const fs = require("fs");
const path = require("path");

const TERMS = Object.freeze({
  chainId: 8453,
  collection: "0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B",
  steward: "0x807061DF657A7697c04045dA7d16D941861cAABc",
  usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  // decentagency.eth (forward and reverse records) resolved 2026-12-01; pinned so ENS changes cannot redirect fees.
  agencyRecipient: "0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a",
  creatorRoyaltyCapBps: 500,
  creatorSaleFeeBps: 1000,
  resaleFeeBps: 500,
});
const MANIFEST = path.join(__dirname, "../deployments/creator-supporter-base.json");
const FORMAT = "decentmarket-supporter-rollout";
const PHASES = ["check", "deploy", "configure", "grant"];
const V02_ABI = ["function hasRole(bytes32,address) view returns(bool)", "function grantRole(bytes32,address)"];
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function sidecarArgs() { return [TERMS.collection, TERMS.steward, TERMS.creatorRoyaltyCapBps]; }
function listingsArgs() { return [TERMS.steward, [TERMS.usdc], [TERMS.collection]]; }

function readManifest(file) {
  if (!file || !fs.existsSync(file)) return { format: FORMAT, version: 1, chainId: TERMS.chainId, terms: { ...TERMS } };
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  if (record?.format !== FORMAT || record.version !== 1 || record.chainId !== TERMS.chainId)
    throw new Error(`${file} is not a recognized Supporter rollout manifest`);
  for (const [key, value] of Object.entries(TERMS))
    if (!same(record.terms?.[key], value)) throw new Error(`${file} was recorded with different ${key}; review before continuing`);
  return record;
}

function writeManifest(file, record) {
  if (!file) return;
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + "\n");
  fs.renameSync(temporary, file);
}

async function assertSteward(signer) {
  if (!signer || !same(await signer.getAddress(), TERMS.steward))
    throw new Error(`Rollout transactions must come from the reviewed steward ${TERMS.steward}`);
}

const deployed = entry => entry?.status === "deployed";
const CONTRACTS = Object.freeze([["sidecar", "CreatorSupporterMinter_v0_1", sidecarArgs], ["listings", "DecentSupporterListings_v0_1", listingsArgs]]);

/**
 * Resolve deployments recorded as pending before broadcast. Each pending entry holds the steward nonce and its
 * CREATE address, so only that nonce can ever place code there. Code with the reviewed runtime marks it deployed;
 * a consumed nonce without code can never deploy, so it is set aside; otherwise the nonce is reused.
 */
async function reconcilePending(ethers, record) {
  const provider = ethers.provider, inFlight = [], changes = [];
  for (const [key, name, args] of CONTRACTS) {
    const entry = record[key];
    if (!entry || deployed(entry)) continue;
    if (entry.status !== "pending" || !Number.isSafeInteger(entry.nonce) ||
        !same(entry.address, ethers.getCreateAddress({ from: TERMS.steward, nonce: entry.nonce })))
      throw new Error(`Recorded ${key} entry is malformed; review the manifest before continuing`);
    const code = await provider.getCode(entry.address);
    if (code !== "0x") {
      const factory = await ethers.getContractFactory(name);
      const expected = await provider.call({ from: TERMS.steward, data: (await factory.getDeployTransaction(...args())).data });
      if (code !== expected) throw new Error(`${key} at ${entry.address} does not match the reviewed bytecode; stop and review`);
      const receipt = entry.transactionHash ? await provider.getTransactionReceipt(entry.transactionHash) : null;
      record[key] = { ...entry, status: "deployed", blockNumber: receipt?.status === 1 ? receipt.blockNumber : null,
        reconciledAt: new Date().toISOString() };
      changes.push({ reconciled: key, address: entry.address });
    } else if (await provider.getTransactionCount(TERMS.steward, "latest") > entry.nonce) {
      (record.abandoned ||= []).push({ key, ...entry, reason: "nonce used without creating code" });
      delete record[key];
      changes.push({ abandoned: key, nonce: entry.nonce });
    } else if (await provider.getTransactionCount(TERMS.steward, "pending") > entry.nonce) inFlight.push(key);
  }
  return { inFlight, changes };
}

async function readState(ethers, record) {
  const provider = ethers.provider;
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== TERMS.chainId) throw new Error(`Base (8453) or a Base fork required; got ${chainId}`);
  for (const address of [TERMS.collection, TERMS.usdc])
    if ((await provider.getCode(address)) === "0x") throw new Error(`${address} has no code on this network`);
  const v02 = new ethers.Contract(TERMS.collection, V02_ABI, provider);
  const state = { stewardCollectionAdmin: await v02.hasRole(ethers.ZeroHash, TERMS.steward), sidecar: null, listings: null };
  const sidecarAddress = deployed(record.sidecar) && record.sidecar.address;
  const listingsAddress = deployed(record.listings) && record.listings.address;
  if (sidecarAddress) {
    if ((await provider.getCode(sidecarAddress)) === "0x") throw new Error(`Recorded sidecar ${sidecarAddress} has no code`);
    const s = await ethers.getContractAt("CreatorSupporterMinter_v0_1", sidecarAddress);
    state.sidecar = {
      address: sidecarAddress, collection: await s.collection(),
      stewardAdmin: await s.hasRole(ethers.ZeroHash, TERMS.steward),
      stewardPauser: await s.hasRole(await s.PAUSER_ROLE(), TERMS.steward),
      royaltyCapBps: Number(await s.creatorRoyaltyCapBps()), giftRecipient: await s.editionGiftRecipient(),
      paused: await s.paused(), collectionAdmin: await v02.hasRole(ethers.ZeroHash, sidecarAddress),
    };
  }
  if (listingsAddress) {
    if ((await provider.getCode(listingsAddress)) === "0x") throw new Error(`Recorded listings ${listingsAddress} has no code`);
    const l = await ethers.getContractAt("DecentSupporterListings_v0_1", listingsAddress);
    state.listings = {
      address: listingsAddress, owner: await l.owner(), collectionAllowed: await l.allowedCollection(TERMS.collection),
      usdcAllowed: await l.allowedPayToken(TERMS.usdc), feesConfigured: await l.feesConfigured(),
      creatorSaleFeeBps: Number(await l.creatorSaleFeeBps()), resaleFeeBps: Number(await l.resaleFeeBps()),
      feeRecipient: await l.feeRecipient(), creatorSource: await l.creatorSource(TERMS.collection), paused: await l.paused(),
    };
  }
  return state;
}

/** Owner-only settings on the new contracts. None of them touch the live v0.2 collection. */
function configurationSteps(state) {
  const steps = [], { sidecar, listings } = state;
  if (!sidecar || !listings) return steps;
  if (!same(listings.creatorSource, sidecar.address))
    steps.push({ contract: "listings", method: "setCreatorSource", args: [TERMS.collection, sidecar.address] });
  if (!listings.feesConfigured || listings.creatorSaleFeeBps !== TERMS.creatorSaleFeeBps ||
      listings.resaleFeeBps !== TERMS.resaleFeeBps || !same(listings.feeRecipient, TERMS.agencyRecipient))
    steps.push({ contract: "listings", method: "setPlatformFees",
      args: [TERMS.creatorSaleFeeBps, TERMS.resaleFeeBps, TERMS.agencyRecipient] });
  if (!same(sidecar.giftRecipient, TERMS.agencyRecipient))
    steps.push({ contract: "sidecar", method: "setEditionGiftRecipient", args: [TERMS.agencyRecipient] });
  return steps;
}

/** Everything except the collection grant must hold before the grant; `ready` also requires the grant. */
function readiness(state) {
  const problems = [], { sidecar, listings } = state;
  if (!state.stewardCollectionAdmin) problems.push("steward lacks v0.2 DEFAULT_ADMIN_ROLE");
  if (!sidecar) problems.push("sidecar not deployed");
  else {
    if (!same(sidecar.collection, TERMS.collection)) problems.push("sidecar targets another collection");
    if (!sidecar.stewardAdmin || !sidecar.stewardPauser) problems.push("steward is not sidecar admin and pauser");
    if (sidecar.royaltyCapBps !== TERMS.creatorRoyaltyCapBps) problems.push("sidecar royalty cap differs");
    if (sidecar.paused) problems.push("sidecar paused");
  }
  if (!listings) problems.push("listings not deployed");
  else {
    if (!same(listings.owner, TERMS.steward)) problems.push("steward does not own listings");
    if (!listings.collectionAllowed || !listings.usdcAllowed) problems.push("listings must allow v0.2 and Base USDC");
    if (listings.paused) problems.push("listings paused");
  }
  if (configurationSteps(state).length) problems.push("configuration incomplete");
  const grantProblems = problems.slice();
  if (sidecar && !sidecar.collectionAdmin) problems.push("sidecar lacks v0.2 DEFAULT_ADMIN_ROLE");
  return { grantReady: grantProblems.length === 0, ready: problems.length === 0, problems };
}

function appConfig(record) {
  const addresses = { collectionAddress: TERMS.collection, minterAddress: deployed(record.sidecar) ? record.sidecar.address : null,
    listingsAddress: deployed(record.listings) ? record.listings.address : null };
  return {
    market: { file: "community-supporter.json", ...addresses },
    canopy: { file: "community-rewards.json#firstProject", ...addresses },
    busking: { SUPPORTER_CREATOR_COLLECTION_ADDRESS: addresses.collectionAddress,
      SUPPORTER_CREATOR_MINTER_ADDRESS: addresses.minterAddress, SUPPORTER_SELLER_LISTINGS_ADDRESS: addresses.listingsAddress },
  };
}

async function deploy({ ethers, signer, confirm, manifestPath, confirmations = 1, compiler, log = () => {} }) {
  await assertSteward(signer);
  const record = readManifest(manifestPath);
  const { inFlight, changes } = await reconcilePending(ethers, record);
  if (changes.length) { log(changes); if (confirm) writeManifest(manifestPath, record); }
  if (inFlight.length) throw new Error(`${inFlight.join(", ")} deployment is still pending in the mempool; wait and re-run`);
  if (deployed(record.sidecar) && deployed(record.listings)) throw new Error("Sidecar and listings are already recorded; use configure or check");
  const state = await readState(ethers, record);
  if (!state.stewardCollectionAdmin) throw new Error("Steward lacks v0.2 DEFAULT_ADMIN_ROLE; the sidecar could never be granted");
  const plan = CONTRACTS.filter(([key]) => !deployed(record[key])).map(([key, name, args]) => [key, name, args()]);
  const fee = await ethers.provider.getFeeData(), price = fee.maxFeePerGas ?? fee.gasPrice;
  let gas = 0n;
  for (const [, name, args] of plan) {
    const factory = await ethers.getContractFactory(name, signer);
    gas += await ethers.provider.estimateGas({ ...(await factory.getDeployTransaction(...args)), from: TERMS.steward });
  }
  const cost = (gas + 250_000n) * 120n / 100n * price, balance = await ethers.provider.getBalance(TERMS.steward);
  const summary = { phase: "deploy", mode: confirm ? "broadcast" : "dry-run", deployer: TERMS.steward,
    contracts: plan.map(([key, name, args]) => ({ key, name, args })), deployGas: String(gas),
    estimatedCostEth: ethers.formatEther(cost), balanceEth: ethers.formatEther(balance) };
  log(summary);
  if (balance < cost) throw new Error("Insufficient ETH for deployment and configuration gas");
  if (!confirm) return { ...summary, record };
  for (const [key, name, args] of plan) {
    const factory = await ethers.getContractFactory(name, signer);
    const nonce = await ethers.provider.getTransactionCount(TERMS.steward, "pending");
    if (record[key] && record[key].nonce !== nonce) throw new Error(`${key} is pending at nonce ${record[key].nonce} but the steward is at ${nonce}; review before continuing`);
    // Record the CREATE address before broadcast so an interrupted run resumes instead of deploying twice.
    record[key] = { contract: name, status: "pending", address: ethers.getCreateAddress({ from: TERMS.steward, nonce }), nonce,
      constructorArgs: args, encodedConstructorArgs: factory.interface.encodeDeploy(args).slice(2), compiler };
    writeManifest(manifestPath, record);
    const contract = await factory.deploy(...args, { nonce });
    const tx = contract.deploymentTransaction();
    record[key].transactionHash = tx.hash;
    writeManifest(manifestPath, record);
    log({ broadcast: key, address: record[key].address, transactionHash: tx.hash });
    const receipt = await tx.wait(confirmations);
    if (receipt.status !== 1) throw new Error(`${name} deployment failed: ${tx.hash}`);
    if (!same(receipt.contractAddress, record[key].address)) throw new Error(`${name} landed at ${receipt.contractAddress}, not ${record[key].address}`);
    Object.assign(record[key], { status: "deployed", blockNumber: receipt.blockNumber, deployedAt: new Date().toISOString() });
    writeManifest(manifestPath, record);
    log({ deployed: key, address: record[key].address, transactionHash: tx.hash });
  }
  return { ...summary, record };
}

async function configure({ ethers, signer, confirm, manifestPath, confirmations = 1, log = () => {} }) {
  await assertSteward(signer);
  const record = readManifest(manifestPath);
  if (!deployed(record.sidecar) || !deployed(record.listings)) throw new Error("Deploy the sidecar and listings first");
  const state = await readState(ethers, record);
  if (!state.sidecar.stewardAdmin || !same(state.listings.owner, TERMS.steward)) throw new Error("Steward no longer administers the new contracts");
  const contracts = { sidecar: await ethers.getContractAt("CreatorSupporterMinter_v0_1", record.sidecar.address, signer),
    listings: await ethers.getContractAt("DecentSupporterListings_v0_1", record.listings.address, signer) };
  const steps = configurationSteps(state);
  log({ phase: "configure", mode: confirm ? "broadcast" : "dry-run", steps });
  if (!confirm || !steps.length) return { steps, record };
  record.configuration ||= [];
  for (const step of steps) {
    const tx = await contracts[step.contract][step.method](...step.args), receipt = await tx.wait(confirmations);
    if (receipt.status !== 1) throw new Error(`${step.method} failed: ${tx.hash}`);
    record.configuration.push({ ...step, args: step.args.map(String), transactionHash: tx.hash, blockNumber: receipt.blockNumber });
    writeManifest(manifestPath, record);
  }
  const remaining = configurationSteps(await readState(ethers, record));
  if (remaining.length) throw new Error(`Configuration did not take effect: ${remaining.map(step => step.method).join(", ")}`);
  return { steps, record };
}

async function sourcifyMatch(address, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(`https://sourcify.dev/server/v2/contract/${TERMS.chainId}/${address}`);
  if (!response.ok) return null;
  return (await response.json())?.match || null;
}

async function grant({ ethers, signer, confirmGrant, manifestPath, confirmations = 1, requireSource = true,
  fetchImpl, log = () => {} }) {
  await assertSteward(signer);
  const record = readManifest(manifestPath);
  if (!deployed(record.sidecar)) throw new Error("Deploy the sidecar first");
  const state = await readState(ethers, record), status = readiness(state);
  if (state.sidecar.collectionAdmin) return { granted: true, already: true, record };
  if (!status.grantReady) throw new Error(`Not ready for the collection grant: ${status.problems.join("; ")}`);
  if (requireSource) {
    for (const key of ["sidecar", "listings"])
      if (!await sourcifyMatch(record[key].address, fetchImpl)) throw new Error(`Verify the ${key} source (Sourcify and BaseScan) before the grant`);
  }
  const summary = { phase: "grant", collection: TERMS.collection, role: "DEFAULT_ADMIN_ROLE", grantee: record.sidecar.address,
    mode: same(confirmGrant, record.sidecar.address) ? "broadcast" : "dry-run" };
  log(summary);
  if (summary.mode === "dry-run") {
    if (confirmGrant) throw new Error("CONFIRM_GRANT does not match the recorded sidecar address");
    return { ...summary, granted: false, record };
  }
  const v02 = new ethers.Contract(TERMS.collection, V02_ABI, signer);
  const tx = await v02.grantRole(ethers.ZeroHash, record.sidecar.address), receipt = await tx.wait(confirmations);
  if (receipt.status !== 1 || !await v02.hasRole(ethers.ZeroHash, record.sidecar.address)) throw new Error(`Grant failed: ${tx.hash}`);
  record.collectionGrant = { transactionHash: tx.hash, blockNumber: receipt.blockNumber, grantedAt: new Date().toISOString() };
  writeManifest(manifestPath, record);
  return { ...summary, granted: true, record };
}

async function check({ ethers, manifestPath }) {
  const record = readManifest(manifestPath);
  const { inFlight, changes } = await reconcilePending(ethers, record), state = await readState(ethers, record);
  const status = readiness(state);
  for (const key of ["sidecar", "listings"]) if (record[key] && !deployed(record[key]))
    status.problems.unshift(`${key} deployment ${inFlight.includes(key) ? "in the mempool" : "pending; re-run deploy"}`);
  return { phase: "check", ...status, pendingResolved: changes, state, configuration: configurationSteps(state), app: appConfig(record) };
}

async function main() {
  const hre = require("hardhat");
  const { ethers, network } = hre;
  const phase = process.env.SUPPORTER_ROLLOUT || "check";
  if (!PHASES.includes(phase)) throw new Error(`SUPPORTER_ROLLOUT must be one of ${PHASES.join(", ")}`);
  const live = network.name === "base";
  if (!live) {
    const meta = await network.provider.send("hardhat_metadata");
    if (network.name !== "hardhat" || meta.forkedNetwork?.chainId !== TERMS.chainId)
      throw new Error("Use --network base, or the in-process Hardhat network with BASE_FORK_RPC");
    // Calls at the fork block itself have no hardfork history; execute on a local block above it.
    if (meta.latestBlockNumber === meta.forkedNetwork.forkBlockNumber) await network.provider.send("evm_mine");
  }
  const manifestPath = live ? MANIFEST : process.env.SUPPORTER_ROLLOUT_MANIFEST;
  const log = value => console.log(JSON.stringify(value, null, 2));
  const compiler = hre.config.solidity.compilers[0];
  const options = { ethers, manifestPath, confirmations: live ? 2 : 1, log,
    compiler: { version: compiler.version, settings: compiler.settings } };
  if (phase === "check") return log(await check(options));
  let signer;
  if (live) [signer] = await ethers.getSigners();
  else {
    await network.provider.send("hardhat_setBalance", [TERMS.steward, ethers.toQuantity(ethers.parseEther("1"))]);
    signer = await ethers.getImpersonatedSigner(TERMS.steward);
  }
  if (!signer) throw new Error("Set PRIVATE_KEY for the steward in DecentMarket/.env");
  const confirm = process.env.CONFIRM_DEPLOY === "yes";
  if (phase === "deploy") await deploy({ ...options, signer, confirm });
  if (phase === "configure") await configure({ ...options, signer, confirm });
  if (phase === "grant") log(await grant({ ...options, signer, confirmGrant: process.env.CONFIRM_GRANT, requireSource: live }));
  if (!confirm && phase !== "grant") console.log("Dry run only. Re-run with CONFIRM_DEPLOY=yes to broadcast.");
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { TERMS, MANIFEST, appConfig, check, configurationSteps, configure, deploy, grant, readManifest, readiness, sourcifyMatch };
