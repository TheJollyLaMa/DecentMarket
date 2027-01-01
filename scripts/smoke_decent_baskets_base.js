// Live Base round trip for DecentBaskets: decentagency.eth packs one Supporter edition into an unlisted basket,
// unpacks it and revokes the approval. Returns every asset; costs only gas.
//   DEPLOY_ENV_FILE=<ignored env with AGENCY_ENS_PRIVATE_KEY> CONFIRM_SMOKE=decent-baskets-base node scripts/smoke_decent_baskets_base.js
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const SUPPORTER = "0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B";
const TOKEN_ID = BigInt(process.env.SMOKE_TOKEN_ID || 85);
const manifest = require("../deployments/decent-baskets-base.json");
const { abi } = require("../artifacts/contracts/DecentBaskets.sol/DecentBaskets.json");

async function main() {
  if (process.env.CONFIRM_SMOKE !== "decent-baskets-base") throw new Error("Set CONFIRM_SMOKE=decent-baskets-base");
  const config = dotenv.parse(fs.readFileSync(process.env.DEPLOY_ENV_FILE));
  const provider = new ethers.JsonRpcProvider(config.BASE_RPC_URL || "https://mainnet.base.org", 8453, { staticNetwork: true });
  try {
    const key = config.AGENCY_ENS_PRIVATE_KEY || config.PRIVATE_KEY;
    const signer = new ethers.Wallet(key.startsWith("0x") ? key : `0x${key}`, provider);
    if (signer.address !== manifest.admin) throw new Error("decentagency.eth must run the smoke test");
    const baskets = new ethers.Contract(manifest.address, abi, signer);
    const supporter = new ethers.Contract(SUPPORTER, ["function balanceOf(address,uint256) view returns (uint256)",
      "function setApprovalForAll(address,bool)", "function isApprovedForAll(address,address) view returns (bool)"], signer);
    const txs = {};
    const send = async (name, promise) => { const receipt = await (await promise).wait(2); txs[name] = receipt.hash; return receipt; };
    // The public Base RPC is load-balanced; poll until a read reflects the transaction just confirmed.
    const settled = async (read, ok) => {
      for (let i = 0; i < 20; i++) {
        try { const value = await read(); if (ok(value)) return value; } catch {}
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      throw new Error("Base RPC did not reflect the confirmed transaction");
    };
    // SMOKE_BASKET_ID resumes a basket this wallet already packed.
    let id = process.env.SMOKE_BASKET_ID ? BigInt(process.env.SMOKE_BASKET_ID) : null;
    const before = await supporter.balanceOf(signer.address, TOKEN_ID) + (id ? 1n : 0n);
    if (!id) {
      if (!await supporter.isApprovedForAll(signer.address, manifest.address))
        await send("approve", supporter.setApprovalForAll(manifest.address, true));
      const receipt = await send("pack", baskets.pack([[2, SUPPORTER, TOKEN_ID, 1n]], "ipfs://decentbaskets-live-smoke-test", 0n));
      id = receipt.logs.map(log => { try { return baskets.interface.parseLog(log); } catch { return null; } })
        .find(event => event?.name === "Packed").args.basket;
    }
    await settled(() => baskets.ownerOf(id), owner => owner === signer.address);
    const held = { owner: await baskets.ownerOf(id), uri: await baskets.tokenURI(id), contents: (await baskets.contents(id)).map(a => a.map(String)),
      inContract: String(await supporter.balanceOf(manifest.address, TOKEN_ID)) };
    await send("unpack", baskets.unpack(id));
    if (await supporter.isApprovedForAll(signer.address, manifest.address))
      await send("revoke", supporter.setApprovalForAll(manifest.address, false));
    const after = await settled(() => supporter.balanceOf(signer.address, TOKEN_ID), value => value === before);
    await settled(() => supporter.isApprovedForAll(signer.address, manifest.address), approved => !approved);
    if (after !== before || await supporter.balanceOf(manifest.address, TOKEN_ID) !== 0n || await baskets.balanceOf(signer.address) !== 0n ||
        await supporter.isApprovedForAll(signer.address, manifest.address)) throw new Error("Round trip did not settle exactly");
    const result = { basket: String(id), held, supporterBalance: [String(before), String(after)], txs, checkedAt: new Date().toISOString() };
    const file = path.join(__dirname, "../deployments/decent-baskets-base.json");
    fs.writeFileSync(file, `${JSON.stringify({ ...manifest, liveSmokeTest: result }, null, 2)}\n`);
    console.log(JSON.stringify(result, null, 1));
  } finally { provider.destroy(); }
}
main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
