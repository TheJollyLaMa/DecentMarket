// Steward-only escrow control on a Market card: move editions of a listed token to the escrow owner's wallet (for gifts
// or campaigns) while the rest stays for sale on the same terms.
import { ethers, BASE } from './supporter-mint.mjs';
import { element, externalLink } from './market-dialog.mjs';
import { publicMarketProvider } from './market-gallery.mjs';
import { isMarketAdmin } from './market-moderation.mjs';
import { sendWalletCalls } from './supporter-resale.mjs';

export const ESCROW_STEWARD_ABI = [
  'function owner() view returns(address)',
  'function nextListingId() view returns(uint256)',
  'function listings(uint256) view returns(address nftContract,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note)',
  'function delistDNFT(uint256)',
  'function withdrawNFT(address,uint256,uint256,address)',
  'function listDNFT(address,uint256,uint256,address,uint256,uint256,string) returns(uint256)',
];
const NFT = ['function balanceOf(address,uint256) view returns(uint256)'];
const RPCS = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
const escrowIface = new ethers.Interface(ESCROW_STEWARD_ABI);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const call = (method, args) => ({ to: BASE.ESCROW, value: '0x0', data: escrowIface.encodeFunctionData(method, args) });

/**
 * The escrow calls that move `quantity` editions of listing `listingId`'s token to `to`, which must be the escrow owner.
 * Unlisted escrow editions go first. Otherwise the listing closes, the editions move and the remainder relists on the
 * same terms: the escrow has no "reduce quantity" call, and withdrawing alone would leave the listing uncovered.
 */
export async function stewardWithdrawPlan({ escrow, nft, listingId, quantity, to }) {
  if (!/^[1-9]\d*$/.test(String(quantity))) throw new Error('Choose a whole number of editions');
  const amount = BigInt(quantity);
  if (!same(await escrow.owner(), to)) throw new Error('Only the escrow owner can move editions out of the Market');
  const listing = await escrow.listings(listingId);
  if (!listing.active || listing.available === 0n) throw new Error('This listing already closed. Refresh the card.');
  const count = await escrow.nextListingId();
  let reserved = 0n;
  for (let id = 0n; id < count; id++) {
    const other = await escrow.listings(id);
    if (other.active && same(other.nftContract, listing.nftContract) && other.tokenId === listing.tokenId) reserved += other.available;
  }
  const stock = await nft.balanceOf(BASE.ESCROW, listing.tokenId);
  if (stock < reserved) throw new Error('Escrow stock does not cover the listings for this token. Review it in the treasury panel first.');
  const spare = stock - reserved, most = spare + listing.available;
  if (amount > most) throw new Error(`Choose between 1 and ${most} editions`);
  const withdraw = call('withdrawNFT', [listing.nftContract, listing.tokenId, amount, to]);
  if (amount <= spare) return { calls: [withdraw], remaining: listing.available, relisted: false };
  const remaining = listing.available - (amount - spare);
  const calls = [call('delistDNFT', [listingId]), withdraw];
  if (remaining > 0n) calls.push(call('listDNFT', [listing.nftContract, listing.tokenId, listing.priceETH, listing.priceToken,
    listing.priceAmount, remaining, listing.note]));
  return { calls, remaining, relisted: remaining > 0n };
}

async function onBase(work) {
  let failure;
  for (const rpc of RPCS) {
    const provider = publicMarketProvider(ethers, rpc);
    try { return await work(provider); }
    catch (error) { failure = error; console.error('[Market steward RPC]', rpc, error); }
    finally { provider.destroy(); }
  }
  throw failure;
}

/**
 * One-press "move to my wallet" for an escrow listing, shown only while the Market steward wallet is connected on Base.
 * `lock`/`unlock` let the card block closing and other buttons while wallet prompts are open.
 */
export function stewardWithdrawControl(listing, { lock = () => {}, unlock = () => {} } = {}) {
  const box = element('div', undefined, 'market-steward');
  const form = element('div', undefined, 'market-resale-form');
  const quantity = element('input');
  quantity.type = 'number'; quantity.min = '1'; quantity.max = String(listing.available); quantity.value = '1';
  quantity.setAttribute('aria-label', 'Editions to move to your wallet');
  const move = element('button', '🎁 Move to my wallet');
  move.type = 'button';
  const info = element('details', undefined, 'market-info');
  info.append(element('summary', 'ⓘ'), element('p', 'Sends editions from this sale to your wallet for gifts or campaigns. '
    + 'The rest stays for sale at the same price under a new listing number; existing buy links follow it. Move them all to unlist. '
    + 'Buyers\' USDC lands in the Market treasury; 💰 Collect moves it to your wallet.'));
  form.append(quantity, move, info);
  const status = element('p'); status.setAttribute('role', 'status');
  box.append(element('h4', '☥ Steward'), form, status);
  const sync = () => { box.hidden = !isMarketAdmin(); };
  sync();
  move.onclick = async () => {
    const wallet = globalThis.DecentHead.getWallet(), state = wallet.snapshot();
    const count = quantity.value.trim();
    let plan;
    lock();
    try {
      if (!isMarketAdmin() || !wallet.rawProvider) throw new Error('Connect the Market steward wallet on Base');
      status.textContent = '🔎 Checking escrow stock on Base…';
      plan = await onBase(provider => stewardWithdrawPlan({ escrow: new ethers.Contract(BASE.ESCROW, ESCROW_STEWARD_ABI, provider),
        nft: new ethers.Contract(listing.nftContract, NFT, provider), listingId: listing.id, quantity: count, to: state.address }));
      const receipts = await sendWalletCalls({ raw: wallet.rawProvider, from: state.address, calls: plan.calls,
        status: text => { status.textContent = text; } });
      status.textContent = `🎁 ${count} in your wallet · ${plan.relisted ? `${plan.remaining} still for sale at the same price`
        : plan.remaining > 0n ? `${plan.remaining} still for sale` : 'listing closed'}. `;
      const hash = receipts.at(-1)?.transactionHash;
      if (hash) { const link = externalLink('Receipt ↗', `https://basescan.org/tx/${hash}`); if (link) status.append(link); }
      quantity.disabled = true; move.disabled = true;
      document.dispatchEvent(new Event('market:refresh-listings'));
      unlock(true);
    } catch (error) {
      console.error('[Market steward]', error);
      const declined = error.code === 4001 || error.code === 'ACTION_REJECTED';
      status.textContent = declined ? 'Declined in your wallet.' : `${error.shortMessage || error.message}`;
      // Wallets without batching confirm each call; a stop after the delist leaves the sale closed but nothing oversold.
      const closed = plan?.calls.length > 1 && await onBase(provider =>
        new ethers.Contract(BASE.ESCROW, ESCROW_STEWARD_ABI, provider).listings(listing.id)).then(raw => !raw.active).catch(() => false);
      if (closed) status.textContent += ` Listing #${listing.id} is now closed and its unsold editions are still in the escrow. Relist them from Treasury / escrow administration.`;
      else if (declined) status.textContent += ' Nothing changed.';
      unlock(false);
    }
  };
  return { node: box, sync };
}
