// Sales money waiting for the connected wallet, and one press to collect it. Resale and creator sales credit sellers,
// creators and the Agency fee wallet inside DecentSupporterListings (they collect with `withdraw`). Escrow listing sales
// pay the Market treasury, which only the escrow owner can withdraw.
import { ethers, BASE } from './supporter-mint.mjs';
import { element, externalLink } from './market-dialog.mjs';
import { publicMarketProvider } from './market-gallery.mjs';
import { RESALE_ABI, SUPPORTER_LISTINGS, sendWalletCalls, withdrawCall } from './supporter-resale.mjs';

export const TREASURY_ABI = ['function owner() view returns(address)', 'function getBalance(address) view returns(uint256)',
  'function withdrawToken(address,uint256,string)'];
const treasuryIface = new ethers.Interface(TREASURY_ABI);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const RPCS = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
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
export async function readEarningsOnBase(address) {
  let failure;
  for (const rpc of RPCS) {
    const provider = publicMarketProvider(ethers, rpc);
    try {
      return await readEarnings({ address, listings: new ethers.Contract(SUPPORTER_LISTINGS, RESALE_ABI, provider),
        escrow: new ethers.Contract(BASE.ESCROW, TREASURY_ABI, provider) });
    } catch (error) { failure = error; console.error('[Market earnings RPC]', rpc, error); }
    finally { provider.destroy(); }
  }
  throw failure;
}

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
  let generation = 0, busy = false, shown = null;
  // DecentHead emits on every identity update, so only a new address (or a collect) triggers another Base read.
  const check = async (force = false) => {
    if (busy) return;
    const state = globalThis.DecentHead?.getWallet?.().snapshot();
    const address = state?.connected && state.address ? state.address.toLowerCase() : null;
    if (!force && address === shown) return;
    shown = address;
    const run = ++generation;
    if (!address) { box.hidden = true; return; }
    let earnings;
    try { earnings = await readEarningsOnBase(state.address); } catch { shown = null; return; }
    if (run !== generation || busy) return;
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
      busy = true; collect.disabled = true;
      try {
        const hash = await collectEarnings(earnings, text => { status.textContent = text; });
        status.textContent = `✨ ${amount} is in your wallet. `;
        const link = hash && externalLink('Receipt ↗', `https://basescan.org/tx/${hash}`);
        if (link) status.append(link);
        collect.hidden = true;
        setTimeout(() => { busy = false; void check(true); }, 8000);
      } catch (error) {
        console.error('[Market earnings]', error);
        status.textContent = error.code === 4001 || error.code === 'ACTION_REJECTED' ? 'Declined in your wallet. Nothing changed.'
          : `${error.shortMessage || error.message}`;
        busy = false; collect.disabled = false;
      }
    };
  };
  window.addEventListener('decenthead:wallet', () => { void check(); });
  doc.addEventListener('market:earnings-collected', () => { void check(true); });
  void check();
  return { node: box, check };
}
