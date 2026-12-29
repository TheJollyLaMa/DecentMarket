// Holder resale on DecentSupporterListings v0.1: read offers, preview terms, list/delist/withdraw, buy, and the
// steward's one-time setup that makes Agency and collaboration Supporter tokens eligible.
import { ethers, BASE } from './supporter-mint.mjs';

export const SUPPORTER_LISTINGS = '0x77a4D39E1926dB9870De6172aB8079c2CfA68946';
export const RESALE_ABI = [
  'function nextListingId() view returns(uint256)', 'function paused() view returns(bool)', 'function owner() view returns(address)',
  'function getListing(uint256) view returns(tuple(address seller,address creator,address collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 quantity,uint16 feeBps,uint16 royaltyBps,bool active))',
  'function sellerListingIds(address) view returns(uint256[])',
  'function quote(uint256,uint256) view returns(uint256 total,uint256 sellerProceeds,address royaltyReceiver,uint256 royaltyAmount,uint256 platformFee)',
  'function allowedCollection(address) view returns(bool)', 'function allowedPayToken(address) view returns(bool)',
  'function creatorSource(address) view returns(address)', 'function verifiedCreator(address,uint256) view returns(address)',
  'function feesConfigured() view returns(bool)', 'function resaleFeeBps() view returns(uint16)', 'function creatorSaleFeeBps() view returns(uint16)',
  'function owed(address,address) view returns(uint256)',
  'function list(address,uint256,uint256,address,uint256) returns(uint256)', 'function update(uint256,uint256,uint256)',
  'function delist(uint256)', 'function withdraw(address)',
  'function purchaseWithToken(uint256,uint256,uint256)', 'function purchaseWithETH(uint256,uint256) payable',
  'function setCollectionAllowed(address,bool)', 'function setVerifiedCreator(address,uint256,address)',
  'event ListingCreated(uint256 indexed listingId,address indexed seller,address indexed collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 quantity,uint16 feeBps)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,address indexed seller,uint256 quantity,address payToken,uint256 totalPaid)',
];
export const RESALE_NFT_ABI = [
  'function uri(uint256) view returns(string)', 'function balanceOf(address,uint256) view returns(uint256)',
  'function royaltyInfo(uint256,uint256) view returns(address,uint256)', 'function isApprovedForAll(address,address) view returns(bool)',
  'function setApprovalForAll(address,bool)', 'function setTokenRoyalty(uint256,address,uint96)',
  'function hasRole(bytes32,address) view returns(bool)',
];
const SOURCE_ABI = ['function productCreator(uint256) view returns(address)'];
const ERC20 = ['function balanceOf(address) view returns(uint256)', 'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)'];
const MAX_DEDUCTION_BPS = 1000n;
const MAX_LISTINGS_READ = 400;
const BATCH_LIMIT = 10;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const zero = address => !address || same(address, ethers.ZeroAddress);
const usdc = units => `$${ethers.formatUnits(units, 6).replace(/\.0+$/, '')}`;
export const resaleKey = (collection, tokenId) => `${collection.toLowerCase()}:${tokenId}`;

/** The creator the listings contract will record, mirroring its `_creatorFor` (sidecar provenance, then steward record). */
async function creatorFor(listings, providerFor, collection, tokenId) {
  const source = await listings.creatorSource(collection);
  if (!zero(source)) {
    try {
      const found = await providerFor(source).productCreator(tokenId);
      if (!zero(found)) return found;
    } catch { return null; }
  }
  const verified = await listings.verifiedCreator(collection, tokenId);
  return zero(verified) ? null : verified;
}

/**
 * What a sale by `seller` would deduct, mirroring `list`: a creator sale pays only the Agency creator fee; a resale pays the
 * creator royalty plus the Agency resale fee, which together may not exceed 10%. `reason` explains any ineligible token.
 */
export async function readResaleTerms({ listings, nft, sourceFor, collection, tokenId, seller }) {
  const [allowed, configured, paused, resaleFee, creatorFee] = await Promise.all([listings.allowedCollection(collection),
    listings.feesConfigured(), listings.paused(), listings.resaleFeeBps(), listings.creatorSaleFeeBps()]);
  const base = { collection, tokenId: String(tokenId), eligible: false };
  if (paused) return { ...base, reason: 'DecentMarket resale is paused right now' };
  if (!allowed || !configured) return { ...base, reason: 'Resale for this collection opens soon' };
  const creator = await creatorFor(listings, sourceFor, collection, tokenId);
  if (!creator) return { ...base, reason: 'Resale for this token opens soon' };
  let receiver, royalty;
  try { [receiver, royalty] = await nft.royaltyInfo(tokenId, 10000n); }
  catch { return { ...base, reason: 'Royalty terms are unreadable' }; }
  if (!same(receiver, creator)) return { ...base, reason: 'Royalty terms are being updated' };
  const creatorSale = same(seller, creator);
  const feeBps = BigInt(creatorSale ? creatorFee : resaleFee), royaltyBps = creatorSale ? 0n : BigInt(royalty);
  if (royaltyBps > MAX_DEDUCTION_BPS || royaltyBps + feeBps > MAX_DEDUCTION_BPS) return { ...base, reason: 'Royalty terms are being updated' };
  return { ...base, eligible: true, creator, creatorSale, feeBps, royaltyBps };
}

/** Buyer total, creator royalty, Agency fee and seller proceeds for `quantity` editions at `unitPrice`, rounded like the contract. */
export function resaleSplit({ feeBps, royaltyBps }, unitPrice, quantity = 1n) {
  const total = BigInt(unitPrice) * BigInt(quantity);
  const fee = total * BigInt(feeBps) / 10000n, royalty = total * BigInt(royaltyBps) / 10000n;
  return { total, fee, royalty, proceeds: total - fee - royalty };
}

/**
 * Every active DecentMarket seller listing, shaped like escrow listings so the existing cards, prices and filters show it.
 * A listing whose current royalty or settings would fail at purchase is not offered.
 */
export async function readResaleListings({ listings, nftFor, blockTag, fetchMetadata, usdc: payToken = BASE.USDC }) {
  const offers = [], errors = [];
  const [count, paused] = await Promise.all([listings.nextListingId({ blockTag }), listings.paused({ blockTag })]);
  const first = Math.max(0, Number(count) - MAX_LISTINGS_READ);
  if (first) errors.push(`Only the newest ${MAX_LISTINGS_READ} DecentMarket seller listings were checked`);
  for (let id = Number(count) - 1; id >= first; id--) {
    try {
      const raw = await listings.getListing(id, { blockTag });
      if (!raw.active || raw.quantity === 0n) continue;
      if (!same(raw.payToken, payToken)) continue;
      let purchasable = !paused;
      try { await listings.quote(id, 1n, { blockTag }); } catch { purchasable = false; }
      const nft = nftFor(raw.collection);
      const listing = { id: `resale-${id}`, resale: true, listingId: String(id), nftContract: raw.collection, tokenId: String(raw.tokenId),
        priceETH: 0n, priceToken: raw.payToken, priceAmount: raw.unitPrice, available: raw.quantity, seller: raw.seller,
        creator: raw.creator, fromCreator: same(raw.seller, raw.creator), note: 'Seller listing', tokenInfo: { decimals: 6, symbol: 'USDC' },
        purchasable };
      listing.status = paused ? 'DecentMarket resale is paused'
        : !purchasable ? 'Royalty terms changed; the seller needs to relist'
          : listing.fromCreator ? 'Ready to purchase · straight from the creator' : 'Ready to purchase · resold by a collector';
      try { listing.metadata = await fetchMetadata((await nft.uri(listing.tokenId, { blockTag })).replace(/\{id\}/g, BigInt(listing.tokenId).toString(16).padStart(64, '0'))); }
      catch (error) {
        errors.push(`Seller listing ${id} artwork/metadata unavailable: ${error.message}`);
        listing.metadata = { name: `DNFT #${listing.tokenId}`, description: 'Metadata unavailable. Inspect the contract and token before buying.' };
      }
      listing.stock = raw.quantity;
      offers.push(listing);
    } catch (error) { errors.push(`Seller listing ${id} could not be verified: ${error.message}`); }
  }
  return { listings: offers, errors };
}

/** Buys `quantity` editions of a seller listing in one transaction: re-reads it, approves exactly the total, caps it and checks the receipt. */
export async function executeResalePurchase({ listing, provider, listings, tokenFor, account, assertSession, status, quantity = 1n }) {
  if (!listing.purchasable) throw new Error('This listing is not verified for purchase');
  const count = BigInt(quantity);
  if (count < 1n || count > BigInt(listing.available)) throw new Error(`Choose between 1 and ${listing.available} editions`);
  const unit = BigInt(listing.priceAmount), price = unit * count;
  const editions = count === 1n ? 'one edition' : `${count} editions`;
  const verify = async () => {
    await assertSession();
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Switch to Base before buying');
    const [raw, paused] = await Promise.all([listings.getListing(listing.listingId), listings.paused()]);
    if (!raw.active || raw.quantity < 1n || paused || raw.unitPrice !== unit || !same(raw.payToken, listing.priceToken) ||
      !same(raw.seller, listing.seller) || !same(raw.collection, listing.nftContract) || raw.tokenId !== BigInt(listing.tokenId))
      throw new Error('Listing changed, sold out or paused. Refresh and review it again.');
    if (raw.quantity < count) throw new Error(`Only ${raw.quantity} left. Choose fewer and try again.`);
    await listings.quote(listing.listingId, count);
    await assertSession();
  };
  status('Checking current price and stock...');
  await verify();
  if (same(listing.seller, account)) throw new Error('This is your own listing. Delist it from your portal instead.');
  const token = tokenFor(listing.priceToken);
  if (await token.balanceOf(account) < price) throw new Error('Insufficient payment-token balance');
  if (await token.allowance(account, SUPPORTER_LISTINGS) < price) {
    await assertSession();
    status(`Approve exactly ${usdc(price)} USDC for ${editions} in your wallet.`);
    const receipt = await (await token.approve(SUPPORTER_LISTINGS, price, { chainId: 8453n })).wait();
    if (receipt?.status !== 1) throw new Error('Payment-token approval did not confirm');
  }
  await verify();
  status(`Confirm purchase of ${editions} in your wallet...`);
  const tx = await listings.purchaseWithToken(listing.listingId, count, price, { chainId: 8453n });
  status('Purchase submitted. Waiting for confirmation; do not submit again...');
  const receipt = await tx.wait();
  if (receipt?.status !== 1) throw new Error(`Purchase not confirmed. Check ${tx.hash} before retrying.`);
  const event = receipt.logs.filter(log => same(log.address, SUPPORTER_LISTINGS)).map(log => {
    try { return listings.interface.parseLog(log); } catch { return null; }
  }).find(event => event?.name === 'Purchased' && event.args.listingId === BigInt(listing.listingId) &&
    same(event.args.buyer, account) && same(event.args.seller, listing.seller) && event.args.quantity === count && event.args.totalPaid === price);
  if (!event) throw new Error(`Receipt lacks the expected purchase event. Inspect ${tx.hash}; do not retry blindly.`);
  return tx.hash;
}

const call = (to, iface, method, args) => ({ to, value: '0x0', data: iface.encodeFunctionData(method, args) });
const listingsIface = new ethers.Interface(RESALE_ABI), nftIface = new ethers.Interface(RESALE_NFT_ABI);

/** Approval (only when missing) and the listing, so one press puts editions up for sale. */
export async function sellCalls({ nft, collection, tokenId, seller, quantity, unitPrice }) {
  if (BigInt(quantity) <= 0n || BigInt(unitPrice) <= 0n) throw new Error('Choose a price and at least one edition');
  const calls = [];
  if (!await nft.isApprovedForAll(seller, SUPPORTER_LISTINGS)) calls.push(call(collection, nftIface, 'setApprovalForAll', [SUPPORTER_LISTINGS, true]));
  calls.push(call(SUPPORTER_LISTINGS, listingsIface, 'list', [collection, tokenId, quantity, BASE.USDC, unitPrice]));
  return calls;
}
export const delistCall = listingId => call(SUPPORTER_LISTINGS, listingsIface, 'delist', [listingId]);
export const repriceCall = (listingId, unitPrice, quantity) => call(SUPPORTER_LISTINGS, listingsIface, 'update', [listingId, unitPrice, quantity]);
export const withdrawCall = () => call(SUPPORTER_LISTINGS, listingsIface, 'withdraw', [BASE.USDC]);

/** The connected wallet's active listings and its uncollected USDC from sales and royalties. */
export async function readSellerDesk({ listings, seller }) {
  const ids = await listings.sellerListingIds(seller);
  const active = [];
  for (const id of [...ids].reverse().slice(0, 100)) {
    const raw = await listings.getListing(id);
    if (raw.active && raw.quantity > 0n) active.push({ listingId: String(id), collection: raw.collection, tokenId: String(raw.tokenId),
      unitPrice: raw.unitPrice, quantity: raw.quantity, payToken: raw.payToken });
  }
  return { listings: active, owed: await listings.owed(seller, BASE.USDC) };
}

/**
 * The steward transactions that open resale for `tokens` (each `{ collection, tokenId, creator }`, where `creator` is the
 * reviewed royalty recipient: the Agency steward or a collaboration's shared wallet). Allows the collection, records the
 * creator when no provenance exists, and lowers a royalty only as far as the 10% combined cap requires.
 */
export async function stewardResalePlan({ listings, nftFor, sourceFor, tokens }) {
  const calls = [], notes = [], allowed = new Map();
  const resaleFee = BigInt(await listings.resaleFeeBps()), royaltyCap = MAX_DEDUCTION_BPS - resaleFee;
  for (const { collection, tokenId, creator } of tokens) {
    const key = collection.toLowerCase();
    if (!allowed.has(key)) {
      allowed.set(key, await listings.allowedCollection(collection));
      if (!allowed.get(key)) calls.push(call(SUPPORTER_LISTINGS, listingsIface, 'setCollectionAllowed', [collection, true]));
    }
    const nft = nftFor(collection);
    const [receiver, royalty] = await nft.royaltyInfo(tokenId, 10000n);
    if (!same(receiver, creator)) { notes.push(`#${tokenId}: royalty goes to ${receiver}, not the reviewed creator; left for review`); continue; }
    const recorded = await creatorFor(listings, sourceFor, collection, tokenId);
    if (recorded && !same(recorded, creator)) { notes.push(`#${tokenId}: on-chain creator differs from the reviewed creator; left for review`); continue; }
    if (!recorded) calls.push(call(SUPPORTER_LISTINGS, listingsIface, 'setVerifiedCreator', [collection, tokenId, creator]));
    if (BigInt(royalty) > royaltyCap) calls.push(call(collection, nftIface, 'setTokenRoyalty', [tokenId, creator, royaltyCap]));
  }
  return { calls, notes, royaltyCap };
}

/**
 * Sends calls from the connected wallet. Smart accounts get atomic batches of up to 10 (one wallet prompt each);
 * other wallets confirm each call in turn. Resolves to receipts with logs once everything has landed on Base.
 */
export async function sendWalletCalls({ raw, from, calls, status = () => {}, sleep = ms => new Promise(r => setTimeout(r, ms)), timeoutMs = 180000 }) {
  const poll = async check => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const result = await check().catch(error => { if (error.final) throw error; return null; });
      if (result) return result;
      await sleep(1500);
    }
    throw new Error('Base is taking longer than usual. Check your wallet activity before trying again.');
  };
  const receipt = hash => poll(async () => {
    const found = await raw.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    if (!found) return null;
    if (BigInt(found.status) !== 1n) throw Object.assign(new Error(`Transaction ${hash} was turned down on Base`), { final: true });
    return found;
  });
  const guard = async () => {
    const [accounts, chain] = await Promise.all([raw.request({ method: 'eth_accounts' }), raw.request({ method: 'eth_chainId' })]);
    if (!same(accounts?.[0], from)) throw new Error('Your wallet account changed. Press the button again.');
    if (BigInt(chain) !== 8453n) throw new Error('Your wallet left Base. Switch back and press the button again.');
  };
  let atomic = false;
  try { atomic = ['supported', 'ready'].includes((await raw.request({ method: 'wallet_getCapabilities', params: [from, ['0x2105']] }))?.['0x2105']?.atomic?.status); }
  catch { atomic = false; }
  const receipts = [];
  let rest = calls;
  if (atomic) {
    const batches = Math.ceil(calls.length / BATCH_LIMIT);
    for (let index = 0; rest.length; index++) {
      const batch = rest.slice(0, BATCH_LIMIT);
      await guard();
      status(`🦊 Confirm in your wallet${batches > 1 ? ` · ${index + 1} of ${batches}` : ''}`);
      let sent;
      try {
        sent = await raw.request({ method: 'wallet_sendCalls', params: [{ version: '2.0.0', from, chainId: '0x2105', atomicRequired: true, calls: batch }] });
      } catch (error) {
        if (error?.code === 4001 || error?.code === 'ACTION_REJECTED') throw error;
        break;
      }
      const id = typeof sent === 'string' ? sent : sent?.id;
      status('⏳ Landing on Base…');
      const result = await poll(async () => {
        const found = await raw.request({ method: 'wallet_getCallsStatus', params: [id] });
        const code = found?.status === 'CONFIRMED' ? 200 : Number(found?.status);
        if (code === 200) return found;
        if (code >= 400) throw Object.assign(new Error('Base turned the batch down. Nothing in it took effect.'), { final: true });
        return null;
      });
      receipts.push(...(result.receipts || []));
      rest = rest.slice(batch.length);
    }
  }
  for (const [index, next] of rest.entries()) {
    await guard();
    status(`🦊 Confirm in your wallet${rest.length > 1 ? ` · ${index + 1} of ${rest.length}` : ''}`);
    const hash = await raw.request({ method: 'eth_sendTransaction', params: [{ from, ...next }] });
    status('⏳ Landing on Base…');
    receipts.push(await receipt(hash));
  }
  return receipts;
}

/** A wallet shown as its first 6 characters, four ENS breathe icons and its last 4, per Decent convention. */
export function walletBadge(address, document = globalThis.document) {
  const badge = document.createElement('span');
  badge.className = 'market-wallet-badge';
  badge.title = address;
  badge.append(address.slice(0, 6));
  for (let i = 0; i < 4; i++) {
    const icon = document.createElement('img');
    icon.src = 'vendor/decent-head/2.0.0/img/Ens_Eth_Breathe.png'; icon.alt = ''; icon.setAttribute('aria-hidden', 'true');
    badge.append(icon);
  }
  badge.append(address.slice(-4));
  return badge;
}

export { usdc as formatUsdc };
