// Sales money waiting for the connected wallet, and one press to collect it. Resale and creator sales credit sellers,
// creators and the Agency fee wallet inside DecentSupporterListings (they collect with `withdraw`). Escrow listing sales
// pay the Market treasury, which only the escrow owner can withdraw.
import { ethers, BASE } from './supporter-mint.mjs';
import { element, externalLink } from './market-dialog.mjs';
import { readOnBase } from './market-gallery.mjs';
import { RESALE_ABI, SUPPORTER_LISTINGS, sendWalletCalls, withdrawCall } from './supporter-resale.mjs';

export const TREASURY_ABI = ['function owner() view returns(address)', 'function getBalance(address) view returns(uint256)',
  'function withdrawToken(address,uint256,string)'];
const treasuryIface = new ethers.Interface(TREASURY_ABI);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export const usdcAmount = units => `${ethers.formatUnits(units, 6).replace(/\.0+$/, '')} USDC`;

/** USDC credited to `address` from sales and royalties, plus the Market treasury balance when `address` owns the escrow. */
export async function readEarnings({ listings, escrow, address }) {
  const [owed, owner] = await Promise.all([listings.owed(address, BASE.USDC), escrow.owner()]);
  const treasury = same(owner, address) ? await escrow.getBalance(BASE.USDC) : 0n;
  return { owed, treasury, total: owed + treasury };
}

/** The calls that move everything `readEarnings` found into the wallet. */
export function collectCalls({ owed, treasury }) {
  const calls = [];
  if (owed > 0n) calls.push(withdrawCall());
  if (treasury > 0n) calls.push({ to: BASE.ESCROW, value: '0x0',
    data: treasuryIface.encodeFunctionData('withdrawToken', [BASE.USDC, treasury, 'Decent Market sales payout']) });
  return calls;
}

/** `readEarnings` on Base, moving to the next public RPC when one is busy or failing. */
export const readEarningsOnBase = address => readOnBase(ethers, provider => readEarnings({ address,
  listings: new ethers.Contract(SUPPORTER_LISTINGS, RESALE_ABI, provider),
  escrow: new ethers.Contract(BASE.ESCROW, TREASURY_ABI, provider) }), 'Market earnings');

/** Sends the collect calls from the connected wallet and resolves to the last receipt hash. */
export async function collectEarnings(earnings, status) {
  const wallet = globalThis.DecentHead.getWallet(), state = wallet.snapshot();
  if (!state.connected || !wallet.rawProvider) throw new Error('Connect your wallet with the fox first');
  const calls = collectCalls(earnings);
  if (!calls.length) throw new Error('Nothing is waiting to collect');
  const receipts = await sendWalletCalls({ raw: wallet.rawProvider, from: state.address, calls, status });
  document.dispatchEvent(new Event('market:earnings-collected'));
  return receipts.at(-1)?.transactionHash;
}

/** A corner alert that appears by itself whenever the connected wallet has sales money waiting, with one Collect press. */
export function mountEarningsAlert(doc = document) {
  const box = element('aside', undefined, 'market-earnings');
  box.hidden = true;
  box.setAttribute('aria-live', 'polite');
  doc.body.append(box);
  let generation = 0, busy = false, shown = null, displayed = null, checkedAt = 0;
  const check = async (force = false) => {
    const state = globalThis.DecentHead?.getWallet?.().snapshot();
    const address = state?.connected && state.address ? state.address.toLowerCase() : null;
    if (address !== shown) {
      shown = address;
      box.hidden = true;
      displayed = null;
      busy = false;
    } else if (!force || busy) return;
    const run = ++generation;
    if (!address) return;
    checkedAt = Date.now();
    let earnings;
    try { earnings = await readEarningsOnBase(state.address); }
    catch (error) {
      if (run !== generation) return;
      console.warn('[Market earnings] Cannot refresh the balance', error);
      if (displayed?.total > 0n) box.querySelector('[role=status]').textContent = 'Last known balance. Retrying on Base…';
      displayed = null;
      return;
    }
    if (run !== generation || busy) return;
    if (displayed?.owed === earnings.owed && displayed.treasury === earnings.treasury) return;
    displayed = earnings;
    if (earnings.total === 0n) { box.hidden = true; return; }
    const amount = usdcAmount(earnings.total);
    const collect = element('button', `💰 Collect ${amount}`);
    collect.type = 'button';
    const info = element('details', undefined, 'market-info');
    info.append(element('summary', 'ⓘ'), element('p', `Your sales${earnings.treasury > 0n ? ' and the Market treasury' : ''} wait safely on Base until `
      + 'collected. One press moves them into this wallet.'));
    const status = element('p'); status.setAttribute('role', 'status');
    box.replaceChildren(element('strong', `${amount} from your sales is ready`), collect, info, status);
    box.hidden = false;
    collect.onclick = async () => {
      const collecting = ++generation;
      busy = true; collect.disabled = true;
      try {
        const hash = await collectEarnings(earnings, text => { status.textContent = text; });
        if (generation !== collecting) return;
        displayed = null;
        status.textContent = `✨ ${amount} is in your wallet. `;
        const link = hash && externalLink('Receipt ↗', `https://basescan.org/tx/${hash}`);
        if (link) status.append(link);
        collect.hidden = true;
        setTimeout(() => {
          if (generation !== collecting) return;
          busy = false; void check(true);
        }, 8000);
      } catch (error) {
        console.error('[Market earnings]', error);
        if (generation !== collecting) return;
        status.textContent = error.code === 4001 || error.code === 'ACTION_REJECTED' ? 'Declined in your wallet. Nothing changed.'
          : `${error.shortMessage || error.message}`;
        busy = false; collect.disabled = false;
      }
    };
  };
  // A sale or withdrawal in Canopy changes Base without emitting a Market wallet event.
  const recheck = () => {
    if (shown && !doc.hidden && Date.now() - checkedAt >= 5000) void check(true);
  };
  window.addEventListener('decenthead:wallet', () => { void check(); });
  window.addEventListener('focus', recheck);
  doc.addEventListener('visibilitychange', recheck);
  window.setInterval(recheck, 60000);
  doc.addEventListener('market:earnings-collected', () => { void check(true); });
  void check();
  return { node: box, check };
}
