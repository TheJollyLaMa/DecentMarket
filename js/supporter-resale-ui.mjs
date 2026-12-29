// "Sell yours" desk in the profile portal and the steward's resale setup in the admin portal.
import { ethers, BASE } from './supporter-mint.mjs';
import { element } from './market-dialog.mjs';
import { publicMarketProvider } from './market-gallery.mjs';
import { dnftCategory } from './market-filters.mjs';
import { ADMIN } from './market-moderation.mjs';
import { RESALE_ABI, RESALE_NFT_ABI, SUPPORTER_LISTINGS, delistCall, formatUsdc, readResaleTerms, readSellerDesk,
  repriceCall, resaleSplit, sellCalls, sendWalletCalls, stewardResalePlan } from './supporter-resale.mjs';
import { TREASURY_ABI, collectCalls, readEarnings, usdcAmount } from './market-earnings.mjs';

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const COLLECTIONS = [BASE.DNFT, BASE.DNFT_BUSKING];
const known = () => (document.querySelector('decent-right-toolbar')?.spaceProducts || []).filter(product => COLLECTIONS.some(c => same(c, product.nftContract || BASE.DNFT)));
const nameOf = (collection, tokenId) => known().find(p => same(p.nftContract || BASE.DNFT, collection) && String(p.tokenId) === String(tokenId))
  ?.metadata?.name || `DNFT #${tokenId}`;
const lowestPrice = product => (product.listings || []).filter(l => l.priceAmount > 0n && l.tokenInfo?.decimals === 6)
  .reduce((low, l) => (low === null || l.priceAmount < low ? l.priceAmount : low), null);

const RPCS = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
/** Runs `work` against Base, moving to the next public RPC when one is busy or failing. */
async function withBase(work) {
  let failure;
  for (const rpc of RPCS) {
    const context = reads(rpc);
    try { return await work(context); }
    catch (error) { failure = error; console.error('[Market resale RPC]', rpc, error); }
    finally { context.provider.destroy(); }
  }
  throw failure;
}
function reads(rpc) {
  const provider = publicMarketProvider(ethers, rpc);
  return { provider, listings: new ethers.Contract(SUPPORTER_LISTINGS, RESALE_ABI, provider),
    escrow: new ethers.Contract(BASE.ESCROW, TREASURY_ABI, provider),
    nftFor: address => new ethers.Contract(address, RESALE_NFT_ABI, provider),
    sourceFor: address => new ethers.Contract(address, ['function productCreator(uint256) view returns(address)'], provider) };
}
function parsePrice(text) {
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(String(text).trim())) throw new Error('Enter a price in USDC, like 12 or 12.50');
  const units = ethers.parseUnits(String(text).trim(), 6);
  if (units <= 0n) throw new Error('Choose a price above zero');
  return units;
}
const plain = units => ethers.formatUnits(units, 6).replace(/\.0+$/, '');

async function act(button, status, calls, done) {
  const wallet = globalThis.DecentHead.getWallet(), state = wallet.snapshot();
  const root = button.closest('section');
  root?.querySelectorAll('button').forEach(b => { b.disabled = true; });
  try {
    if (!state.connected || !wallet.rawProvider) throw new Error('Connect your wallet with the fox first');
    await sendWalletCalls({ raw: wallet.rawProvider, from: state.address, calls: await calls(), status: text => { status.textContent = text; } });
    status.textContent = done;
    document.dispatchEvent(new Event('market:refresh-listings'));
    return true;
  } catch (error) {
    console.error('[Market resale]', error);
    status.textContent = error.code === 4001 || error.code === 'ACTION_REJECTED' ? 'Declined in your wallet. Nothing changed.'
      : `${error.shortMessage || error.message}`;
    root?.querySelectorAll('button').forEach(b => { b.disabled = false; });
    return false;
  }
}

/** Your Supporter tokens with one-press listing, your live listings, and uncollected earnings. */
export function renderResaleDesk(root, address) {
  const section = element('section', undefined, 'market-resale');
  section.append(element('h3', '🏷️ Sell your Supporter tokens'));
  const status = element('p', 'Looking for your Supporter tokens on Base…'); status.setAttribute('role', 'status');
  section.append(status);
  root.append(section);
  const rerender = () => { if (section.isConnected) section.replaceWith(renderResaleDesk(document.createElement('div'), address).firstChild); };
  const seen = known().length, events = ['gallery:products-loaded', 'market:listed-products'];
  const grown = () => setTimeout(() => {
    if (section.isConnected && known().length <= seen) return;
    events.forEach(name => document.removeEventListener(name, grown));
    rerender();
  });
  events.forEach(name => document.addEventListener(name, grown));
  void (async () => {
    try {
      const { desk, earnings, holdings } = await withBase(async ({ listings, escrow, nftFor, sourceFor }) => {
        const desk = await readSellerDesk({ listings, seller: address });
        const earnings = await readEarnings({ listings, escrow, address });
        const holdings = [];
        for (const product of known()) {
          const collection = product.nftContract || BASE.DNFT;
          const held = await nftFor(collection).balanceOf(address, product.tokenId);
          if (held > 0n) holdings.push({ product, collection, held,
            terms: await readResaleTerms({ listings, nft: nftFor(collection), sourceFor, collection, tokenId: product.tokenId, seller: address }) });
        }
        return { desk, earnings, holdings };
      });
      if (!section.isConnected) return;
      status.textContent = holdings.length || desk.listings.length || earnings.total ? '' :
        'No Supporter tokens in this wallet yet. Pick one up in the Market and it will show here, ready to resell.';
      if (earnings.total > 0n) {
        const row = element('div', undefined, 'market-resale-row');
        row.append(element('p', `💰 ${usdcAmount(earnings.total)} from your ${earnings.treasury > 0n ? 'Market treasury, ' : ''}sales and royalties is waiting for you.`));
        const collect = element('button', `Collect ${usdcAmount(earnings.total)} to your wallet`);
        const note = element('p'); note.setAttribute('role', 'status');
        collect.onclick = async () => {
          if (!await act(collect, note, async () => collectCalls(earnings), '✨ Collected. The USDC is in your wallet.')) return;
          document.dispatchEvent(new Event('market:earnings-collected'));
          setTimeout(rerender, 1500);
        };
        row.append(collect, note); section.append(row);
      }
      for (const { product, collection, held, terms } of holdings) {
        const row = element('div', undefined, 'market-resale-row');
        row.append(element('strong', product.metadata?.name || `DNFT #${product.tokenId}`), element('span', ` · you hold ${held}`));
        if (!terms.eligible) { row.append(element('p', `⏳ ${terms.reason}.`)); section.append(row); continue; }
        const form = element('div', undefined, 'market-resale-form');
        const price = element('input'); price.inputMode = 'decimal'; price.value = plain(lowestPrice(product) ?? 10000000n);
        price.setAttribute('aria-label', 'Price per edition in USDC');
        const quantity = element('input'); quantity.type = 'number'; quantity.min = '1'; quantity.max = String(held); quantity.value = '1';
        quantity.setAttribute('aria-label', 'Editions to list');
        const preview = element('p', undefined, 'market-resale-preview');
        const list = element('button');
        const note = element('p'); note.setAttribute('role', 'status');
        const show = () => {
          try {
            const units = parsePrice(price.value), count = BigInt(quantity.value || '0');
            if (count < 1n || count > held) throw new Error(`List between 1 and ${held}`);
            const split = resaleSplit(terms, units, count);
            preview.textContent = `Buyers pay ${formatUsdc(units)} each · ${terms.creatorSale ? '' : `creator royalty ${Number(terms.royaltyBps) / 100}% · `}Agency ${Number(terms.feeBps) / 100}% · you receive ${formatUsdc(split.proceeds)}`;
            list.textContent = `List ${count > 1n ? `${count} for` : 'for'} ${formatUsdc(units)}${count > 1n ? ' each' : ''}`;
            list.disabled = false;
          } catch (error) { preview.textContent = error.message; list.disabled = true; }
        };
        price.oninput = show; quantity.oninput = show; show();
        list.onclick = async () => {
          const units = parsePrice(price.value), count = BigInt(quantity.value);
          if (await act(list, note, () => withBase(({ nftFor }) => sellCalls({ nft: nftFor(collection), collection, tokenId: product.tokenId, seller: address, quantity: count, unitPrice: units })),
            '🎉 Listed! It is in the Market now for anyone to buy.')) setTimeout(rerender, 1500);
        };
        form.append(element('span', '$'), price, element('span', ' × '), quantity, list);
        row.append(form, preview, note); section.append(row);
      }
      if (desk.listings.length) section.append(element('h3', '🛍️ Your listings'));
      for (const item of desk.listings) {
        const row = element('div', undefined, 'market-resale-row');
        row.append(element('strong', nameOf(item.collection, item.tokenId)), element('span', ` · ${item.quantity} at ${formatUsdc(item.unitPrice)} each`));
        const form = element('div', undefined, 'market-resale-form');
        const price = element('input'); price.inputMode = 'decimal'; price.value = plain(item.unitPrice);
        price.setAttribute('aria-label', 'New price per edition in USDC');
        const note = element('p'); note.setAttribute('role', 'status');
        const reprice = element('button', 'Change price');
        reprice.onclick = async () => {
          let units;
          try { units = parsePrice(price.value); } catch (error) { note.textContent = error.message; return; }
          if (await act(reprice, note, async () => [repriceCall(item.listingId, units, item.quantity)], `✅ Now ${formatUsdc(units)} each.`)) setTimeout(rerender, 1500);
        };
        const delist = element('button', 'Delist to my wallet');
        delist.onclick = async () => { if (await act(delist, note, async () => [delistCall(item.listingId)], '↩️ Delisted. The editions are back in your wallet.')) setTimeout(rerender, 1500); };
        form.append(element('span', '$'), price, reprice, delist);
        row.append(form, note); section.append(row);
      }
    } catch (error) {
      console.error('[Market resale desk]', error);
      if (section.isConnected) status.textContent = `Base is busy, so your Supporter tokens could not be read. Reopen your portal in a moment. (${error.shortMessage || error.message})`;
    }
  })();
  return root;
}

/** Agency Supporter tokens (royalty to the steward) and collaboration tokens (royalty to their shared wallet) the Market sells. */
export async function resaleScope({ nftFor, products = known() }) {
  const tokens = [];
  for (const product of products) {
    const collection = product.nftContract || BASE.DNFT, pool = (product.listings || []).find(l => l.pool);
    if (pool) { tokens.push({ collection, tokenId: String(product.tokenId), creator: pool.proceeds }); continue; }
    if (!same(collection, BASE.DNFT) || dnftCategory(product.metadata) !== 'supporter') continue;
    const [receiver] = await nftFor(collection).royaltyInfo(product.tokenId, 10000n);
    if (same(receiver, ADMIN)) tokens.push({ collection, tokenId: String(product.tokenId), creator: ADMIN });
  }
  return tokens;
}

/** One press opens DecentMarket resale for every Supporter token the Market sells. */
export function renderStewardResale(root) {
  const section = element('section', undefined, 'market-resale');
  section.append(element('h3', '🏷️ Supporter resale'));
  const status = element('p', 'Checking which Supporter tokens can be resold…'); status.setAttribute('role', 'status');
  section.append(status); root.append(section);
  void (async () => {
    try {
      if (!known().length) { status.textContent = 'Load the Market listings first, then reopen this panel.'; return; }
      const { tokens, plan } = await withBase(async context => {
        const tokens = await resaleScope({ nftFor: context.nftFor });
        return { tokens, plan: await stewardResalePlan({ ...context, tokens }) };
      });
      if (!section.isConnected) return;
      for (const note of plan.notes) section.append(element('p', `⚠️ ${note}`));
      if (!plan.calls.length) { status.textContent = `✅ Resale is open for all ${tokens.length} Supporter tokens the Market sells.`; return; }
      status.textContent = `${tokens.length} Supporter tokens · ${plan.calls.length} setup changes. Royalties above ${Number(plan.royaltyCap) / 100}% drop to ${Number(plan.royaltyCap) / 100}% so royalty + Agency fee stays within 10%.`;
      const open = element('button', `Open resale for all ${tokens.length}`);
      const note = element('p'); note.setAttribute('role', 'status');
      open.onclick = async () => {
        if (await act(open, note, () => withBase(async context => (await stewardResalePlan({ ...context, tokens })).calls),
          '🎉 Resale is open. Holders can now list from their portal.')) setTimeout(() => { section.replaceWith(renderStewardResale(document.createElement('div')).firstChild); }, 1500);
      };
      section.append(open, note);
    } catch (error) {
      console.error('[Market steward resale]', error);
      if (section.isConnected) status.textContent = `Resale check unavailable: ${error.shortMessage || error.message}`;
    }
  })();
  return root;
}
