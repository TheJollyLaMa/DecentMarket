import './market-head.mjs';
import { BASE, ethers } from './supporter-mint.mjs';
import { MARKET_ESCROW_ABI, loadMarketListings, parseMarketPurchase, parseSupporterPrice, resolvePurchaseListing } from './market-listings.mjs';
import { publicMarketProvider } from './market-gallery.mjs';
import { openCollectibleCard } from './market-card.mjs';

const status = document.getElementById('purchase-status');
const review = document.getElementById('review-purchase');
const readEscrowListing = async id => {
  const provider = publicMarketProvider(ethers, 'https://mainnet.base.org');
  try { return await new ethers.Contract(BASE.ESCROW, MARKET_ESCROW_ABI, provider).listings(id); }
  finally { provider.destroy(); }
};
try {
  const id = parseMarketPurchase(location.search);
  const price = parseSupporterPrice(location.search), priceLabel = `${BigInt(price) / 1000000n} USDC`;
  const result = await loadMarketListings();
  if (result.errors.length) throw new Error(result.errors.join('; '));
  const { product, listing } = await resolvePurchaseListing(result.products, id, readEscrowListing) || {};
  if (!listing?.purchasable || listing.nftContract.toLowerCase() !== BASE.DNFT.toLowerCase()
    || listing.priceETH !== 0n || listing.priceToken.toLowerCase() !== BASE.USDC.toLowerCase()
    || listing.priceAmount !== BigInt(price))
    throw new Error(`This listing is not an active, funded ${priceLabel} Supporter offer`);
  status.textContent = `${product.metadata?.name || `DNFT #${product.tokenId}`} · Base listing #${listing.id} · ${listing.available} editions · ${priceLabel} each`;
  review.textContent = `Review this release · ${priceLabel}`;
  review.hidden = false;
  review.onclick = () => openCollectibleCard({ ...product, listings: [listing] });
} catch (error) {
  console.error('[Market Supporter purchase]', error);
  status.textContent = `Purchase unavailable: ${error.shortMessage || error.message}`;
  status.setAttribute('role', 'alert');
}
