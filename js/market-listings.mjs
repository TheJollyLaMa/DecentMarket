import { ethers, BASE } from './supporter-mint.mjs';
import { publicMarketProvider, resolveMarketAsset } from './market-gallery.mjs';
import { marketBrowserProvider } from './market-wallet.mjs';
import { RESALE_ABI, SUPPORTER_LISTINGS, executeResalePurchase, readResaleListings } from './supporter-resale.mjs';

export const MARKET_ESCROW_ABI = [
  'function nextListingId() view returns(uint256)',
  'function paused() view returns(bool)',
  'function listings(uint256) view returns(address nftContract,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note)',
  'function purchaseWithETH(uint256,uint256) payable',
  'function purchaseWithToken(uint256,uint256)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 amount,address indexed paymentToken,uint256 totalPaid)',
];
/** One shared primary sale per collaboration token (DecentPooledSale v0.1). Payments go to the collaborators' shared wallet. */
export const POOLED_SALE = '0x01718253239f2C94913da8Ace63CbA0B64668791';
export const POOLED_SALE_ABI = [
  'function saleCount() view returns(uint256)',
  'function paused() view returns(bool)',
  'function getSale(uint256) view returns((address collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 remaining,address proceeds,bool open))',
  'function buy(uint256 saleId,uint256 quantity,uint256 maxTotal)',
  'event Purchased(uint256 indexed saleId,address indexed buyer,uint256 quantity,uint256 total)',
];
const NFT = ['function uri(uint256) view returns(string)', 'function balanceOf(address,uint256) view returns(uint256)'];
const ERC20 = ['function decimals() view returns(uint8)', 'function symbol() view returns(string)',
  'function balanceOf(address) view returns(uint256)', 'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)'];
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export function parseMarketPurchase(search) {
  const params = new URLSearchParams(search);
  for (const key of ['chainId', 'escrow', 'listingId']) {
    if (params.getAll(key).length !== 1) throw new Error(`Exactly one ${key} required`);
  }
  if (params.get('chainId') !== '8453' || !same(params.get('escrow'), BASE.ESCROW)
    || !/^(0|[1-9]\d*)$/.test(params.get('listingId') || ''))
    throw new Error('A valid Base Market escrow listing link is required');
  return params.get('listingId');
}
export function parseSupporterPrice(search) {
  const params = new URLSearchParams(search);
  const price = params.get('priceUSDC') ?? '10000000';
  if (params.getAll('priceUSDC').length > 1 || !['10000000', '100000000'].includes(price))
    throw new Error('Supporter price must be exactly 10 or 100 USDC');
  return price;
}
export const assetKey = product => same(product.nftContract || BASE.DNFT, BASE.DNFT)
  ? String(product.tokenId) : `${product.nftContract.toLowerCase()}:${product.tokenId}`;
export const listingTerms = listing => [listing.nftContract.toLowerCase(), String(listing.tokenId),
  String(listing.priceETH), listing.priceToken.toLowerCase(), String(listing.priceAmount)].join(':');

/**
 * The escrow offer a buy link opens. A link to a listing the steward closed and relisted (for example after moving
 * editions out for gifts) follows the one later listing of the same token on the same terms, as DecentHead's buy page
 * does. No match, or several, stays unavailable.
 */
export async function resolvePurchaseListing(products, listingId, readListing) {
  const offers = products.flatMap(product => product.listings.filter(listing => !listing.pool && !listing.resale)
    .map(listing => ({ product, listing })));
  const direct = offers.find(({ listing }) => listing.id === listingId);
  if (direct) return direct;
  const original = await readListing(listingId);
  const matches = offers.filter(({ listing }) => BigInt(listing.id) > BigInt(listingId) && listingTerms(listing) === listingTerms(original));
  return matches.length === 1 ? matches[0] : null;
}

/** Price labels for `quantity` editions (the total, since contracts charge unit price × quantity). */
export function listingPrices(listing, quantity = 1n) {
  const prices = [], count = BigInt(quantity);
  const trim = value => value.replace(/\.0+$/, '');
  if (listing.priceETH > 0n) prices.push({ method: 'eth', label: `${trim(ethers.formatEther(BigInt(listing.priceETH) * count))} ETH` });
  if (listing.priceAmount > 0n && listing.tokenInfo) prices.push({ method: 'token',
    label: `${trim(ethers.formatUnits(BigInt(listing.priceAmount) * count, listing.tokenInfo.decimals))} ${listing.tokenInfo.symbol}` });
  return prices;
}

/** A whole number of editions from 1 to `available`, as a bigint. */
export function purchaseQuantity(value, available) {
  if (!/^[1-9]\d*$/.test(String(value).trim())) throw new Error('Choose a whole number of editions');
  const quantity = BigInt(String(value).trim());
  if (quantity > BigInt(available)) throw new Error(`Only ${available} available. Choose fewer.`);
  return quantity;
}
export const editionCount = quantity => BigInt(quantity) === 1n ? 'one edition' : `${quantity} editions`;

export async function readFundedListings({ escrow, nftFor, tokenFor, blockTag, fetchMetadata, onProgress = () => {} }) {
  const [count, paused] = await Promise.all([escrow.nextListingId({ blockTag }), escrow.paused({ blockTag })]);
  if (count > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Listing count is too large');
  const listings = [], errors = [], stock = new Map(), totals = new Map(), tokens = new Map();
  const rows = [];
  let inventoryComplete = true;
  for (let id = Number(count) - 1; id >= 0; id--) {
    try {
      const raw = await escrow.listings(id, { blockTag });
      if (!raw.active || raw.available === 0n) continue;
      const key = assetKey(raw);
      totals.set(key, (totals.get(key) || 0n) + raw.available);
      rows.push({ id, raw });
    } catch (error) {
      inventoryComplete = false;
      errors.push(`Listing ${id} inventory could not be verified: ${error.message}`);
    }
    onProgress({ stage: 'inventory', checked: Number(count) - id, total: Number(count) });
  }
  // Read the small escrow index, not every registered NFT. Serial reads avoid public-RPC bursts.
  for (const [index, { id, raw }] of rows.entries()) {
    try {
      const listing = { id: String(id), nftContract: raw.nftContract, tokenId: String(raw.tokenId),
        priceETH: raw.priceETH, priceToken: raw.priceToken, priceAmount: raw.priceAmount,
        available: raw.available, note: raw.note };
      const key = assetKey(listing), nft = nftFor(listing.nftContract);
      if (!stock.has(key)) stock.set(key, await nft.balanceOf(BASE.ESCROW, listing.tokenId, { blockTag }));
      if (raw.priceAmount > 0n) {
        const address = raw.priceToken.toLowerCase();
        if (!tokens.has(address)) {
          const token = tokenFor(raw.priceToken);
          const [decimals, symbol] = await Promise.all([token.decimals({ blockTag }), token.symbol({ blockTag })]);
          if (Number(decimals) > 255 || typeof symbol !== 'string' || !symbol.trim() || symbol.length > 32) throw new Error('Invalid payment-token metadata');
          tokens.set(address, { decimals: Number(decimals), symbol });
        }
        listing.tokenInfo = tokens.get(address);
      }
      let metadata;
      try { metadata = await fetchMetadata((await nft.uri(listing.tokenId, { blockTag })).replace(/\{id\}/g, BigInt(listing.tokenId).toString(16).padStart(64, '0'))); }
      catch (error) {
        errors.push(`Listing ${id} artwork/metadata unavailable: ${error.message}`);
        metadata = { name: /\bsupporter\b/i.test(raw.note || '') ? raw.note : `DNFT #${listing.tokenId}`, description: 'Metadata unavailable; name may be the on-chain listing note. Inspect the contract before purchasing.' };
      }
      listings.push({ ...listing, metadata });
    } catch (error) { errors.push(`Listing ${id} could not be verified: ${error.message}`); }
    onProgress({ stage: 'metadata', checked: index + 1, total: rows.length });
  }
  // The escrow can list the same inventory twice. Do not advertise uncovered reservations.
  const products = new Map();
  for (const listing of listings) {
    const key = assetKey(listing);
    listing.purchasable = !paused && inventoryComplete && stock.get(key) >= totals.get(key) && listingPrices(listing).length > 0;
    listing.status = paused ? 'Escrow paused' : stock.get(key) < totals.get(key) ? 'Uncovered escrow stock'
      : !inventoryComplete ? 'Listing inventory incomplete: an escrow row could not be read. Refresh verification to retry safely.'
        : listing.purchasable ? 'Ready to purchase' : 'Payment verification incomplete. Refresh verification to retry.';
    if (!products.has(key)) products.set(key, { tokenId: listing.tokenId, nftContract: listing.nftContract,
      metadata: listing.metadata, escrowStock: stock.get(key).toString(), blockNumber: Number(listing.id), listings: [] });
    products.get(key).listings.push(listing);
  }
  return { products: [...products.values()], errors, paused };
}

/** Open collaboration sales as listings shaped like escrow listings, so the same cards, prices and filters show them. */
export async function readPooledSales({ sale, nftFor, tokenFor, blockTag, fetchMetadata }) {
  const listings = [], errors = [], tokens = new Map();
  const [count, paused] = await Promise.all([sale.saleCount({ blockTag }), sale.paused({ blockTag })]);
  for (let id = Number(count) - 1; id >= 0; id--) {
    try {
      const raw = await sale.getSale(id, { blockTag });
      if (!raw.open || raw.remaining === 0n) continue;
      const nft = nftFor(raw.collection), address = raw.payToken.toLowerCase();
      if (!tokens.has(address)) {
        const token = tokenFor(raw.payToken);
        const [decimals, symbol] = await Promise.all([token.decimals({ blockTag }), token.symbol({ blockTag })]);
        if (Number(decimals) > 255 || typeof symbol !== 'string' || !symbol.trim() || symbol.length > 32) throw new Error('Invalid payment-token metadata');
        tokens.set(address, { decimals: Number(decimals), symbol });
      }
      const stock = await nft.balanceOf(POOLED_SALE, raw.tokenId, { blockTag });
      const listing = { id: `pool-${id}`, pool: true, saleId: String(id), nftContract: raw.collection, tokenId: String(raw.tokenId),
        priceETH: 0n, priceToken: raw.payToken, priceAmount: raw.unitPrice, available: raw.remaining, proceeds: raw.proceeds,
        note: 'Collaboration sale', tokenInfo: tokens.get(address) };
      listing.purchasable = !paused && stock >= raw.remaining;
      listing.status = paused ? 'Sale paused' : stock < raw.remaining ? 'Sale stock is not fully held; not offered'
        : 'Ready to purchase · the collaborators share the proceeds';
      try { listing.metadata = await fetchMetadata((await nft.uri(listing.tokenId, { blockTag })).replace(/\{id\}/g, BigInt(listing.tokenId).toString(16).padStart(64, '0'))); }
      catch (error) {
        errors.push(`Collaboration sale ${id} artwork/metadata unavailable: ${error.message}`);
        listing.metadata = { name: `DNFT #${listing.tokenId}`, description: 'Metadata unavailable. Inspect the contract and token before buying.' };
      }
      listing.stock = stock;
      listings.push(listing);
    } catch (error) { errors.push(`Collaboration sale ${id} could not be verified: ${error.message}`); }
  }
  return { listings, errors };
}

/** Adds collaboration sales or seller listings to the escrow products; a token offered several ways shows every offer on one card. */
export function mergePooledSales(result, pooled) {
  const products = new Map(result.products.map(product => [assetKey(product), product]));
  for (const { metadata, stock, ...listing } of pooled.listings) {
    const key = assetKey(listing);
    if (!products.has(key)) products.set(key, { tokenId: listing.tokenId, nftContract: listing.nftContract, metadata,
      escrowStock: stock.toString(), blockNumber: Number(listing.tokenId), listings: [] });
    products.get(key).listings.push({ ...listing, metadata });
  }
  return { ...result, products: [...products.values()], errors: [...result.errors, ...pooled.errors] };
}

export async function loadMarketListings({ onProgress = () => {} } = {}) {
  let partial;
  const failures = [];
  for (const rpc of ['https://mainnet.base.org', 'https://base-rpc.publicnode.com']) {
    const provider = publicMarketProvider(ethers, rpc);
    try {
      if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Marketplace RPC is not Base');
      const blockTag = await provider.getBlockNumber();
      const reads = {
        nftFor: address => new ethers.Contract(address, NFT, provider),
        tokenFor: address => new ethers.Contract(address, ERC20, provider),
        blockTag,
        fetchMetadata: async uri => {
          const url = resolveMarketAsset(uri);
          if (!url) throw new Error('Missing metadata URL');
          const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
          if (!response.ok) throw new Error(`Metadata HTTP ${response.status}`);
          const value = await response.json();
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid metadata');
          return value;
        },
      };
      const escrowed = await readFundedListings({ ...reads, onProgress,
        escrow: new ethers.Contract(BASE.ESCROW, MARKET_ESCROW_ABI, provider) });
      const pooled = mergePooledSales(escrowed, await readPooledSales({ ...reads,
        sale: new ethers.Contract(POOLED_SALE, POOLED_SALE_ABI, provider) }));
      const result = mergePooledSales(pooled, await readResaleListings({ ...reads,
        listings: new ethers.Contract(SUPPORTER_LISTINGS, RESALE_ABI, provider) })
        .catch(error => ({ listings: [], errors: [`DecentMarket seller listings unavailable: ${error.message}`] })));
      if (!result.errors.some(error => error.includes('could not be verified'))) return result;
      partial = result;
      console.error('[Market listing RPC verification]', rpc, result.errors.join(' · '));
    } catch (error) {
      failures.push(`${rpc}: ${error.message}`);
      console.error('[Market listing RPC unavailable]', rpc, error);
    } finally { provider.destroy(); }
  }
  if (partial) return { ...partial, errors: [...partial.errors, ...failures] };
  throw new Error(`Base listing verification unavailable: ${failures.join(' · ')}`);
}

/** Buys `quantity` editions from a collaboration sale in one transaction: exact approval, a price ceiling, and a receipt check. */
export async function executePooledPurchase({ listing, provider, sale, tokenFor, nftFor, account, assertSession, status, quantity = 1n }) {
  if (!listing.purchasable) throw new Error('This sale is not verified for purchase');
  const count = purchaseQuantity(quantity, listing.available);
  const price = listing.priceAmount * count;
  const verify = async () => {
    await assertSession();
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Switch to Base before buying');
    const [raw, paused, stock] = await Promise.all([sale.getSale(listing.saleId), sale.paused(),
      nftFor(listing.nftContract).balanceOf(POOLED_SALE, listing.tokenId)]);
    if (!raw.open || raw.remaining < 1n || paused || stock < raw.remaining || raw.unitPrice !== listing.priceAmount ||
      !same(raw.payToken, listing.priceToken) || !same(raw.collection, listing.nftContract) || raw.tokenId !== BigInt(listing.tokenId) ||
      !same(raw.proceeds, listing.proceeds)) throw new Error('Sale changed, sold out or paused. Refresh and review it again.');
    if (raw.remaining < count) throw new Error(`Only ${raw.remaining} left. Choose fewer and try again.`);
    await assertSession();
  };
  status('Checking current price and stock...');
  await verify();
  const token = tokenFor(listing.priceToken);
  if (await token.balanceOf(account) < price) throw new Error('Insufficient payment-token balance');
  if (await token.allowance(account, POOLED_SALE) < price) {
    await assertSession();
    status(`Approve exactly ${listingPrices(listing, count)[0].label} for ${editionCount(count)} in your wallet.`);
    const receipt = await (await token.approve(POOLED_SALE, price, { chainId: 8453n })).wait();
    if (receipt?.status !== 1) throw new Error('Payment-token approval did not confirm');
  }
  await verify();
  status(`Confirm purchase of ${editionCount(count)} in your wallet...`);
  const tx = await sale.buy(listing.saleId, count, price, { chainId: 8453n });
  status('Purchase submitted. Waiting for confirmation; do not submit again...');
  const receipt = await tx.wait();
  if (receipt?.status !== 1) throw new Error(`Purchase not confirmed. Check ${tx.hash} before retrying.`);
  const event = receipt.logs.filter(log => same(log.address, POOLED_SALE)).map(log => {
    try { return sale.interface.parseLog(log); } catch { return null; }
  }).find(event => event?.name === 'Purchased' && event.args.saleId === BigInt(listing.saleId) &&
    same(event.args.buyer, account) && event.args.quantity === count && event.args.total === price);
  if (!event) throw new Error(`Receipt lacks the expected purchase event. Inspect ${tx.hash}; do not retry blindly.`);
  return tx.hash;
}

export async function executeMarketPurchase({ listing, method, provider, escrow, tokenFor, nftFor, account, assertSession, status, quantity = 1n }) {
  if (!['eth', 'token'].includes(method)) throw new Error('Unknown payment method');
  if (!listing.purchasable) throw new Error('This listing is not verified for purchase');
  const editions = purchaseQuantity(quantity, listing.available);
  const unit = method === 'eth' ? listing.priceETH : listing.priceAmount;
  if (unit <= 0n) throw new Error('This payment method is unavailable');
  const price = unit * editions;
  const verify = async () => {
    await assertSession();
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Switch to Base before buying');
    const [raw, paused, stock] = await Promise.all([
      escrow.listings(listing.id), escrow.paused(), nftFor(listing.nftContract).balanceOf(BASE.ESCROW, listing.tokenId),
    ]);
    if (listingTerms(raw) !== listingTerms(listing) || !raw.active || raw.available < 1n || paused || stock < raw.available)
      throw new Error('Listing changed, sold out, paused or uncovered. Refresh and review it again.');
    if (raw.available < editions) throw new Error(`Only ${raw.available} left. Choose fewer and try again.`);
    const count = await escrow.nextListingId();
    let reserved = 0n;
    for (let id = 0n; id < count; id++) {
      const other = await escrow.listings(id);
      if (other.active && same(other.nftContract, listing.nftContract) && other.tokenId === BigInt(listing.tokenId)) reserved += other.available;
    }
    if (stock < reserved) throw new Error('Escrow inventory is reserved by overlapping listings. Refresh after the steward corrects it.');
    await assertSession();
  };
  status('Checking current price and stock...');
  await verify();
  if (method === 'token') {
    const token = tokenFor(listing.priceToken);
    if (await token.balanceOf(account) < price) throw new Error('Insufficient payment-token balance');
    if (await token.allowance(account, BASE.ESCROW) < price) {
      await assertSession();
      status(`Approve exactly ${listingPrices(listing, editions).find(p => p.method === method).label} for ${editionCount(editions)} in your wallet.`);
      const receipt = await (await token.approve(BASE.ESCROW, price, { chainId: 8453n })).wait();
      if (receipt?.status !== 1) throw new Error('Payment-token approval did not confirm');
    }
  }
  await verify();
  status(`Confirm purchase of ${editionCount(editions)} in your wallet...`);
  const tx = method === 'eth' ? await escrow.purchaseWithETH(listing.id, editions, { value: price, chainId: 8453n })
    : await escrow.purchaseWithToken(listing.id, editions, { chainId: 8453n });
  status('Purchase submitted. Waiting for confirmation; do not submit again...');
  const receipt = await tx.wait();
  if (receipt?.status !== 1) throw new Error(`Purchase not confirmed. Check ${tx.hash} before retrying.`);
  const event = receipt.logs.filter(log => same(log.address, BASE.ESCROW)).map(log => {
    try { return escrow.interface.parseLog(log); } catch { return null; }
  }).find(event => event?.name === 'Purchased' && event.args.listingId === BigInt(listing.id) &&
    same(event.args.buyer, account) && event.args.amount === editions &&
    same(event.args.paymentToken, method === 'eth' ? ethers.ZeroAddress : listing.priceToken) && event.args.totalPaid === price);
  if (!event) throw new Error(`Receipt lacks the expected purchase event. Inspect ${tx.hash}; do not retry blindly.`);
  return tx.hash;
}

export async function purchaseMarketListing(listing, method, status, quantity = 1n) {
  const provider = await marketBrowserProvider();
  const signer = await provider.getSigner(), account = await signer.getAddress();
  const session = globalThis.DecentHead.getWallet();
  const rawProvider = session.rawProvider;
  const assertSession = async () => {
    const state = session.snapshot();
    const accounts = await rawProvider.request({ method: 'eth_accounts' });
    const chain = await rawProvider.request({ method: 'eth_chainId' });
    if (!state.connected || session.rawProvider !== rawProvider || !same(state.address, account) ||
      !same(accounts[0], account) || BigInt(chain) !== 8453n) throw new Error('Wallet account or chain changed. Review again.');
  };
  if (listing.resale) return executeResalePurchase({ listing, provider, account, assertSession, status, quantity,
    listings: new ethers.Contract(SUPPORTER_LISTINGS, RESALE_ABI, signer),
    tokenFor: address => new ethers.Contract(address, ERC20, signer) });
  if (listing.pool) return executePooledPurchase({ listing, provider, account, assertSession, status, quantity,
    sale: new ethers.Contract(POOLED_SALE, POOLED_SALE_ABI, signer),
    tokenFor: address => new ethers.Contract(address, ERC20, signer),
    nftFor: address => new ethers.Contract(address, NFT, provider) });
  return executeMarketPurchase({ listing, method, provider, account, assertSession, status, quantity,
    escrow: new ethers.Contract(BASE.ESCROW, MARKET_ESCROW_ABI, signer),
    tokenFor: address => new ethers.Contract(address, ERC20, signer),
    nftFor: address => new ethers.Contract(address, NFT, provider) });
}
