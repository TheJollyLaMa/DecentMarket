import { BASE } from './supporter-mint.mjs';
import { resolveCollectibleAsset } from './supporter-display.mjs';
import { collectibleArtwork, collectibleEditionDetails } from './market-card-view.mjs';
import { element, externalLink, openMarketDialog } from './market-dialog.mjs';
import { assetKey, listingPrices, loadMarketListings, purchaseMarketListing, purchaseQuantity } from './market-listings.mjs';
import { visibleMarketProducts } from './market-moderation.mjs';
import { dnftCategory } from './market-filters.mjs';
import { walletBadge } from './supporter-resale.mjs';
import { connectPurchaseWallet, purchaseWalletReady, trackPurchaseWallet } from './market-wallet-controls.mjs';
import { stewardWithdrawControl } from './market-steward.mjs';
import { ownedLine, ownedPill, watchOwned } from './market-owned.mjs';

const addLink = (root, label, url) => { const link = externalLink(label, url); if (link) root.append(link); };
export function openCollectibleCard(product) {
  const { metadata = {}, tokenId, nftContract = BASE.DNFT, listings = [] } = product;
  const { dialog, body } = openMarketDialog('nft-detail-modal', metadata.name || `DNFT #${tokenId ?? '?'}`, { purchase: true });
  trackPurchaseWallet(dialog);
  body.classList.add('market-collectible-card');
  const artwork = collectibleArtwork(metadata);
  const info = element('section');
  info.append(element('p', metadata.description || 'A Decent digital keepsake.'));
  if (tokenId !== undefined) info.append(element('p', `Base · DNFT #${tokenId}`, 'market-token-label'));
  const owned = ownedLine(element('p'), product);
  owned.setAttribute('aria-live', 'polite');
  info.append(owned);
  const syncOwned = () => ownedLine(owned, product);
  document.addEventListener('market:owned-counts', syncOwned);
  dialog.addEventListener('close', () => document.removeEventListener('market:owned-counts', syncOwned), { once: true });
  watchOwned([product]);
  const offers = element('section', undefined, 'market-offers');
  if (!listings.length) offers.append(element('p', 'Not verified for sale in this Base escrow. A metadata price alone is not an active listing.'));
  let busy = false;
  const status = element('p'); status.setAttribute('role', 'status');
  const refresh = element('button', 'Refresh price and availability');
  refresh.type = 'button';
  refresh.onclick = async () => {
    if (busy) return;
    busy = true;
    offers.querySelectorAll('button').forEach(button => { button.disabled = true; });
    dialog.addEventListener('cancel', preventClose);
    status.textContent = 'Rechecking Base listing prices, stock and payment tokens…';
    try {
      const result = await loadMarketListings();
      const updated = visibleMarketProducts(result.products).find(item => assetKey(item) === assetKey(product));
      if (result.errors.length) console.error('[Market listing refresh]', result.errors.join(' · '));
      document.dispatchEvent(new CustomEvent('market:listed-products', { detail: result }));
      if (dialog.isConnected && dialog.open) {
        openCollectibleCard(updated || { ...product, listings: [] });
      }
    } catch (error) {
      console.error('[Market listing refresh]', error);
      status.textContent = `Listing verification unavailable: ${error.message}. Refresh again to retry; no purchase submitted.`;
      refresh.disabled = false;
    } finally { busy = false; dialog.removeEventListener('cancel', preventClose); }
  };
  offers.append(refresh);
  const stewardControls = [];
  let saved = new Map();
  const lock = () => {
    busy = true;
    saved = new Map([...offers.querySelectorAll('button, input')].map(node => [node, node.disabled]));
    saved.forEach((_, node) => { node.disabled = true; });
    dialog.addEventListener('cancel', preventClose);
  };
  // After a steward move the shown offers are stale, so only Refresh comes back.
  const unlock = done => {
    busy = false;
    dialog.removeEventListener('cancel', preventClose);
    if (done) refresh.disabled = false;
    else saved.forEach((disabled, node) => { node.disabled = disabled; });
  };
  for (const listing of listings) {
    const heading = element('h3', `${listing.pool ? 'Collaboration sale' : listing.resale ? (listing.fromCreator ? 'From the creator' : 'Resale') : `Listing #${listing.id}`} · ${listing.available} editions`);
    if (listing.resale && !listing.fromCreator) heading.append(' · sold by ', walletBadge(listing.seller));
    offers.append(heading);
    offers.append(element('p', listing.status));
    const available = BigInt(listing.available);
    const row = element('div', undefined, 'market-resale-form');
    let quantity;
    if (listing.purchasable && available > 1n) {
      quantity = element('input');
      quantity.type = 'number'; quantity.min = '1'; quantity.max = String(available); quantity.value = '1';
      quantity.setAttribute('aria-label', 'Editions to buy');
      row.append(quantity);
    }
    const chosen = () => { try { return purchaseQuantity(quantity ? quantity.value : '1', available); } catch { return null; } };
    const buyButtons = [];
    const label = () => {
      const count = chosen();
      for (const { button, method } of buyButtons) {
        button.textContent = count ? `Buy ${count === 1n ? 'one' : count} · ${listingPrices(listing, count).find(p => p.method === method).label}`
          : `Buy · choose 1–${available}`;
        button.disabled = !listing.purchasable || !count;
      }
    };
    for (const price of listingPrices(listing)) {
      const button = element('button', `Buy one · ${price.label}`);
      button.disabled = !listing.purchasable;
      buyButtons.push({ button, method: price.method });
      button.onclick = async () => {
        if (busy) return;
        const count = chosen();
        if (!count) return;
        if (!purchaseWalletReady()) {
          busy = true; button.disabled = true;
          dialog.addEventListener('cancel', preventClose);
          status.textContent = 'Confirm wallet connection. No purchase will be submitted until you choose Buy again.';
          try {
            await connectPurchaseWallet();
            status.textContent = 'Wallet connected on Base. Review the price, then choose Buy again to purchase.';
          } catch (error) {
            console.error('[Market wallet connection]', error);
            status.textContent = `${error.code === 4001 || error.code === 'ACTION_REJECTED' ? 'Wallet connection declined.' : error.shortMessage || error.message} No purchase submitted. You can try Buy again.`;
          } finally {
            busy = false; button.disabled = !listing.purchasable || !chosen();
            dialog.removeEventListener('cancel', preventClose);
          }
          return;
        }
        busy = true;
        offers.querySelectorAll('button, input').forEach(node => { node.disabled = true; });
        dialog.addEventListener('cancel', preventClose);
        try {
          const hash = await purchaseMarketListing(listing, price.method, message => { status.textContent = message; }, count);
          status.textContent = `${count === 1n ? 'Edition' : `${count} editions`} purchased and confirmed. Welcome to its story. `;
          addLink(status, 'View your receipt ↗', `https://basescan.org/tx/${hash}`);
          document.dispatchEvent(new Event('market:refresh-listings'));
        } catch (error) {
          console.error('[Market purchase]', error);
          status.textContent = `${error.shortMessage || error.message} Check wallet activity before trying again. Close and reopen a refreshed listing to retry.`;
        } finally {
          busy = false; dialog.removeEventListener('cancel', preventClose);
        }
      };
      row.append(button);
    }
    if (quantity) quantity.oninput = () => { if (!busy) label(); };
    offers.append(row);
    if (!listing.pool && !listing.resale) {
      // The steward owns the escrow, so buying here would only pay their own treasury; they move editions instead.
      const steward = stewardWithdrawControl(listing, { lock, unlock });
      const sync = () => { steward.sync(); row.hidden = !steward.node.hidden; };
      sync();
      stewardControls.push({ sync });
      offers.append(steward.node);
    }
  }
  const syncSteward = () => stewardControls.forEach(control => control.sync());
  window.addEventListener('decenthead:wallet', syncSteward);
  dialog.addEventListener('close', () => window.removeEventListener('decenthead:wallet', syncSteward), { once: true });
  const preventClose = event => { event.preventDefault(); };
  dialog.querySelector('header button').addEventListener('click', event => {
    if (busy) { event.stopImmediatePropagation(); status.textContent = 'A wallet action is in progress. Check your wallet; do not submit again.'; }
  }, { capture: true });
  dialog.addEventListener('click', event => { if (busy && event.target === dialog) event.stopImmediatePropagation(); }, { capture: true });
  offers.append(status);
  info.append(offers);
  const provenance = element('nav'); provenance.setAttribute('aria-label', 'Collectible provenance and links');
  if (tokenId !== undefined && /^0x[a-fA-F0-9]{40}$/.test(nftContract)) {
    addLink(provenance, 'Purchases / transfers on Base ↗', `https://basescan.org/token/${nftContract}?a=${tokenId}`);
    addLink(provenance, 'Escrow contract / purchase events ↗', `https://basescan.org/address/${BASE.ESCROW}#events`);
  }
  const properties = metadata.properties || {}, source = properties.product || {};
  addLink(provenance, 'Release / project ↗', metadata.external_url);
  addLink(provenance, 'Source repository ↗', source.repo_url);
  addLink(provenance, 'Versioned commit ↗', source.commit);
  if (source.artifact_cid) addLink(provenance, 'Source archive on IPFS ↗', resolveCollectibleAsset(source.artifact_cid));
  const parent = metadata.parentTokenId ?? properties.parentTokenId;
  if (/^\d+$/.test(String(parent))) addLink(provenance, `Parent DNFT #${parent} ↗`, `https://basescan.org/token/${nftContract}?a=${parent}`);
  info.append(provenance);
  info.append(collectibleEditionDetails(metadata));
  body.append(artwork, info);
  return dialog;
}

export function openMarketCatalog(products, { supporters = false } = {}) {
  const { dialog, body } = openMarketDialog('market-catalog', supporters ? 'A Decent Series · Supporter DNFT Star' : 'Base marketplace', { purchase: true });
  trackPurchaseWallet(dialog);
  body.append(element('p', 'Live funded escrow listings. Review a collectible and its exact price before signing. Refresh to check new stock.'));
  const refresh = element('button', 'Refresh listings');
  refresh.onclick = () => document.dispatchEvent(new Event('market:refresh-listings'));
  body.append(refresh);
  const treasury = element('button', 'Public treasury / subscriptions');
  treasury.onclick = () => { dialog.close(); void document.querySelector('decent-right-toolbar')._openEscrowPanel(); };
  body.append(treasury);
  const rows = element('div', undefined, 'market-catalog-items');
  const render = items => {
    rows.replaceChildren();
    for (const product of items) {
      const button = element('button');
      button.append(element('strong', product.metadata?.name || `DNFT #${product.tokenId}`));
      const pill = ownedPill(product);
      if (pill) button.append(pill);
      for (const listing of product.listings || []) button.append(element('span',
        `${listingPrices(listing).map(p => p.label).join(' or ')} · ${listing.available} editions · ${listing.status}`));
      button.onclick = () => openCollectibleCard(product);
      rows.append(button);
    }
    if (!items.length) rows.append(element('p', 'No verified listings loaded. Check the status in the filter panel and refresh to retry.'));
    watchOwned(items);
  };
  let currentProducts = products;
  const moderated = () => render(visibleMarketProducts(currentProducts).filter(p => !supporters || dnftCategory(p.metadata) === 'supporter'));
  moderated();
  const update = event => { currentProducts = event.detail.products; moderated(); };
  document.addEventListener('market:listed-products', update);
  document.addEventListener('market:moderation', moderated);
  document.addEventListener('market:owned-counts', moderated);
  document.getElementById('market-catalog').addEventListener('close', () => {
    document.removeEventListener('market:listed-products', update);
    document.removeEventListener('market:moderation', moderated);
    document.removeEventListener('market:owned-counts', moderated);
  }, { once: true });
  body.append(rows);
}
