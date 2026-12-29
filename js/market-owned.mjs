// How many editions of each Market DNFT the connected wallet already holds (the Canopy's edition-wallet badges, for the
// Market). Stars and cards register what they show with `watchOwned`; balanceOfBatch reads each collection on
// Base and `market:owned-counts` tells everyone to redraw.
import { ethers, BASE } from './supporter-mint.mjs';
import { assetKey } from './market-listings.mjs';
import { readOnBase } from './market-gallery.mjs';
import { element } from './market-dialog.mjs';

const BATCH_ABI = ['function balanceOfBatch(address[],uint256[]) view returns(uint256[])'];
const CHUNK = 100;
const baseNft = (contract, provider) => new ethers.Contract(contract, BATCH_ABI, provider);

/** `address`'s balance of each product keyed by assetKey, plus the keys whose collection could not be read. */
export async function readOwnedCounts({ address, products, nftFor = baseNft }) {
  const groups = new Map();
  for (const product of products) {
    const contract = product.nftContract || BASE.DNFT, tokenId = String(product.tokenId);
    if (!/^0x[0-9a-fA-F]{40}$/.test(contract) || !/^\d+$/.test(tokenId)) continue;
    if (!groups.has(contract.toLowerCase())) groups.set(contract.toLowerCase(), { contract, items: new Map() });
    groups.get(contract.toLowerCase()).items.set(assetKey(product), BigInt(tokenId));
  }
  const counts = new Map(), failed = new Set();
  await Promise.all([...groups.values()].map(async ({ contract, items }) => {
    const entries = [...items];
    for (let start = 0; start < entries.length; start += CHUNK) {
      const chunk = entries.slice(start, start + CHUNK);
      const accounts = chunk.map(() => address), ids = chunk.map(([, id]) => id);
      try {
        const balances = await readOnBase(ethers, async provider => {
          const values = await nftFor(contract, provider).balanceOfBatch(accounts, ids);
          if (values.length !== chunk.length) throw new Error(`${contract} returned ${values.length} of ${chunk.length} balances`);
          return Array.from(values, BigInt);
        }, `Market owned editions ${contract}`);
        chunk.forEach(([key], index) => counts.set(key, balances[index]));
      } catch {
        // readOnBase logged each failed attempt. Keep successful batches from this and other collections.
        chunk.forEach(([key]) => failed.add(key));
      }
    }
  }));
  return { counts, failed };
}

const known = new Map(), counts = new Map(), failed = new Set();
let holder = null, generation = 0, scheduled = false, reading = false, stale = false, readAt = 0;
const connected = () => {
  const state = globalThis.DecentHead?.getWallet?.().snapshot();
  return state?.connected && state.address ? state.address.toLowerCase() : null;
};
const announce = () => document.dispatchEvent(new CustomEvent('market:owned-counts', { detail: { holder } }));

/** One product's count: a bigint once read, 'loading' or 'error', or null when no wallet is connected. */
export function ownedCount(product) {
  if (!holder || product?.tokenId === undefined) return null;
  const key = assetKey(product);
  return counts.has(key) ? counts.get(key) : failed.has(key) ? 'error' : 'loading';
}

/** Registers products the page shows; any not yet read for the connected wallet are read together. */
export function watchOwned(products) {
  for (const product of products || []) if (product?.tokenId !== undefined) known.set(assetKey(product), product);
  schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => { scheduled = false; void refresh(); });
}

async function refresh() {
  const address = connected();
  if (address !== holder) { holder = address; generation++; stale = false; counts.clear(); failed.clear(); announce(); }
  if (!holder || reading) return;
  const wanted = [...known.values()].filter(product => stale || (!counts.has(assetKey(product)) && !failed.has(assetKey(product))));
  if (!wanted.length) return;
  const run = generation, refreshAll = stale;
  reading = true;
  let result;
  try {
    result = await readOwnedCounts({ address, products: wanted });
  } catch (error) {
    console.error('[Market owned editions]', error);
    result = { counts: new Map(), failed: new Set(wanted.map(assetKey)) };
  } finally { reading = false; }
  if (run === generation) {
    // A refresh keeps the old counts on screen until the new ones arrive, so badges never blink off.
    if (refreshAll) { stale = false; counts.clear(); failed.clear(); }
    result.counts.forEach((count, key) => counts.set(key, count));
    result.failed.forEach(key => failed.add(key));
    readAt = Date.now();
    announce();
  }
  schedule();
}

function invalidate() { if (!holder) return; stale = true; generation++; schedule(); }

if (typeof window !== 'undefined') {
  window.addEventListener('decenthead:wallet', schedule);
  // Purchases, steward moves and resale changes all refresh listings; public RPCs can lag a block, so read twice.
  document.addEventListener('market:refresh-listings', () => { invalidate(); setTimeout(invalidate, 8000); });
  window.addEventListener('focus', () => { if (Date.now() - readAt > 30000) invalidate(); });
}

const STATES = { loading: ['loading', '🎒 Checking your wallet…'], error: ['error', '🎒 Could not check your wallet right now'] };
/** Card line: how many of this edition the connected wallet holds. Hidden until a wallet is connected. */
export function ownedLine(node, product) {
  const count = ownedCount(product);
  const [state, text] = count === null ? ['none', ''] : STATES[count]
    || (count > 0n ? ['owned', `🎒 ${count} in your wallet`] : ['zero', '🎒 None in your wallet yet']);
  node.className = 'market-owned';
  node.dataset.state = state;
  node.textContent = text;
  node.title = typeof count === 'bigint' && count > 0n ? `This wallet holds ${count} edition${count === 1n ? '' : 's'} of this DNFT on Base` : '';
  node.hidden = count === null;
  return node;
}

/** Catalog pill, shown only when the wallet holds at least one. */
export function ownedPill(product) {
  const count = ownedCount(product);
  if (typeof count !== 'bigint' || count === 0n) return null;
  const pill = element('b', `🎒 ×${count}`, 'market-owned');
  pill.dataset.state = 'owned';
  pill.title = `In your wallet: ${count}`;
  return pill;
}
