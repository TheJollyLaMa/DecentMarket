import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ethers, BASE } from '../js/supporter-mint.mjs';
import { RESALE_ABI, SUPPORTER_LISTINGS } from '../js/supporter-resale.mjs';
import { TREASURY_ABI } from '../js/market-earnings.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const seller = `0x${'1'.repeat(40)}`, owner = `0x${'2'.repeat(40)}`;
const listings = new ethers.Interface(RESALE_ABI), escrow = new ethers.Interface(TREASURY_ABI);
let credit = 0n, reads = 0;
function reply({ id, method, params }) {
  const result = value => ({ jsonrpc: '2.0', id, result: value });
  if (method === 'eth_chainId') return result('0x2105');
  assert.equal(method, 'eth_call');
  const { to, data } = params[0];
  if (ethers.getAddress(to) === BASE.ESCROW) {
    escrow.decodeFunctionData('owner', data);
    return result(escrow.encodeFunctionResult('owner', [owner]));
  }
  assert.equal(ethers.getAddress(to), SUPPORTER_LISTINGS);
  assert.deepEqual([...listings.decodeFunctionData('owed', data)], [seller, BASE.USDC]);
  reads++;
  return result(listings.encodeFunctionResult('owed', [credit]));
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install();
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['mainnet.base.org', 'base-rpc.publicnode.com'].includes(url.hostname)) {
      const payload = route.request().postDataJSON();
      return route.fulfill({ json: Array.isArray(payload) ? payload.map(reply) : reply(payload) });
    }
    if (url.origin !== 'https://market.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
    return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL(`..${url.pathname}`, import.meta.url)) });
  });
  await page.goto('https://market.test/');
  await page.evaluate(async address => {
    const { mountEarningsAlert } = await import('/js/market-earnings.mjs');
    const alert = mountEarningsAlert();
    window.DecentHead = { getWallet: () => ({ snapshot: () => ({ connected: true, address }) }) };
    await alert.check();
  }, seller);
  const alert = page.locator('.market-earnings');
  assert.equal(await alert.isVisible(), false);
  credit = 7200000n;
  await page.clock.fastForward(60000);
  await alert.getByRole('button', { name: '💰 Collect 7.2 USDC' }).waitFor();
  await alert.locator('summary').click();
  const before = reads;
  const refreshed = page.waitForResponse(response => response.request().postData()?.includes('eth_call'));
  await page.clock.fastForward(60000);
  await refreshed;
  assert.ok(reads > before);
  assert.ok(await alert.locator('details[open]').isVisible());
  credit = 9000000n;
  await page.clock.fastForward(6000);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await alert.getByRole('button', { name: '💰 Collect 9 USDC' }).waitFor();
  credit = 0n;
  await page.clock.fastForward(60000);
  await alert.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log('PASS: external credits appear, persist while inspected, update on return and clear after withdrawal.');
} finally { await browser.close(); }
