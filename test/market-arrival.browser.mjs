import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { ethers, BASE, NFT_ABI, ESCROW_ABI } from '../js/supporter-mint.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:8793/';
const dvert = process.env.ARRIVAL_KIND === 'dvert';
const title = dvert ? 'DVert fixture ad' : 'DecentCanopy Supporter v0.1.0';
const metadata = JSON.parse(readFileSync(new URL('../releases/decenthead-v2.0.0/supporter-metadata.json', import.meta.url)));
const image = readFileSync(new URL('../img/MetaMaskFox.png', import.meta.url));
const nft = new ethers.Interface(NFT_ABI);
const escrow = new ethers.Interface([...ESCROW_ABI, 'function nextListingId() view returns(uint256)']);
const erc20 = new ethers.Interface(['function decimals() view returns(uint8)', 'function symbol() view returns(string)',
  'function balanceOf(address) view returns(uint256)', 'function allowance(address,address) view returns(uint256)']);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.walletRequests = [];
    window.rejectConnection = true;
    const make = name => ({ on() {}, removeListener() {}, request: async r => {
      window.walletRequests.push({ name, method: r.method });
      if (r.method === 'eth_requestAccounts' && window.rejectConnection) throw Object.assign(new Error('Declined'), { code: 4001 });
      if (r.method === 'eth_accounts' || r.method === 'eth_requestAccounts') return [`0x${'1'.repeat(40)}`];
      if (r.method === 'eth_chainId') return '0x2105';
      if (r.method === 'eth_call' || r.method === 'eth_blockNumber') {
        const response = await fetch('https://mainnet.base.org/', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: r.method, params: r.params || [] }),
        });
        return (await response.json()).result;
      }
      throw new Error(`Unexpected wallet request ${r.method}`);
    } });
    window.ethereum = make('wrong-global');
    const wallets = ['A', 'B'].map((name, index) => ({ info: { name: `Test wallet ${name}`, uuid: String(index + 1), rdns: `test.${name}`, icon: '' }, provider: make(name) }));
    window.addEventListener('eip6963:requestProvider', () => wallets.forEach(detail => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }))));
  });
  await page.route('https://ethereum-rpc.publicnode.com/**', route => {
    const data = route.request().postDataJSON();
    const reply = call => ({ jsonrpc: '2.0', id: call.id, result: call.method === 'eth_chainId' ? '0x1' : `0x${'0'.repeat(64)}` });
    return route.fulfill({ json: Array.isArray(data) ? data.map(reply) : reply(data) });
  });
  await page.route('**/releases/listings.json', route => route.fulfill({ json: [] }));
  await page.route('https://gateway.pinata.cloud/**', route => {
    const url = route.request().url();
    const token = url.endsWith('/arrival79') ? '79' : url.endsWith('/arrival75') ? '75' : null;
    if (token) return route.fulfill({ json: dvert && token === '79'
      ? { name: title, image: 'ipfs://fixture-art', animation_url: 'ipfs://fixture-video', isDevertAd: true }
      : { ...metadata, name: token === '79' ? title : 'DecentBusking Supporter v1.2.0' } });
    return route.fulfill({ contentType: 'image/png', body: image });
  });
  let failedPrimarySymbol = false, fallbackReads = 0;
  const rpcRoute = route => {
    const fallback = route.request().url().includes('base-rpc.publicnode.com');
    if (fallback) fallbackReads++;
    const data = route.request().postDataJSON();
    const reply = call => {
      let result;
      if (call.method === 'eth_chainId') result = '0x2105';
      else if (call.method === 'eth_blockNumber') result = '0x100';
      else {
        assert.equal(call.method, 'eth_call');
        const tx = call.params[0], address = tx.to.toLowerCase();
        const iface = address === BASE.DNFT.toLowerCase() ? nft : address === BASE.USDC.toLowerCase() ? erc20 : escrow;
        const parsed = iface.parseTransaction({ data: tx.data });
        if (parsed.name === 'symbol' && !fallback && !failedPrimarySymbol) {
          failedPrimarySymbol = true;
          return { jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'Injected payment symbol RPC failure' } };
        }
        const id = parsed.args.length ? parsed.args[0] : 0n;
        const values = {
          owner: [BASE.DNFT], paused: [false], nextListingId: [2],
          listings: [BASE.DNFT, id === 1n ? 79 : 75, 0, BASE.USDC, id === 1n ? 10000000 : 100000000, 1000, true, 'Supporter'],
          balanceOf: [1000], uri: [`ipfs://arrival${id}`], decimals: [6], symbol: ['USDC'],
        };
        assert.ok(values[parsed.name], parsed.name);
        result = iface.encodeFunctionResult(parsed.name, values[parsed.name]);
      }
      return { jsonrpc: '2.0', id: call.id, result };
    };
    return route.fulfill({ json: Array.isArray(data) ? data.map(reply) : reply(data) });
  };
  await page.route('https://mainnet.base.org/**', rpcRoute);
  await page.route('https://base-rpc.publicnode.com/**', rpcRoute);
  const url = new URL(base);
  url.search = dvert ? `chainId=8453&contract=${BASE.DNFT}&tokenId=79`
    : `supporters=1&chainId=8453&nftContract=${BASE.DNFT}&tokenId=79`;
  let releaseRuntime;
  const runtimeGate = new Promise(resolve => { releaseRuntime = resolve; });
  await page.route('**/js/vendor/three-r128.min.js', async route => { await runtimeGate; await route.continue(); });
  const navigating = page.goto(url.href);
  await page.locator('#market-arrival-loading').waitFor();
  assert.ok((await page.locator('#market-arrival-loading').innerText()).includes(dvert ? 'Loading your DNFT' : 'Loading your Supporter DNFT'));
  assert.equal(await page.locator('#nft-detail-modal').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.walletRequests), []);
  releaseRuntime();
  await navigating;
  await page.locator('#nft-detail-modal').waitFor();
  assert.equal(await page.locator('#market-arrival-loading').count(), 0, 'loading hands off to exact NFT');
  assert.ok((await page.locator('#nft-detail-modal').innerText()).includes(title));
  assert.match(await page.locator('#nft-detail-modal').innerText(), /10 USDC/);
  assert.equal(await page.locator('#market-catalog .market-catalog-items > button').count(), 2);
  assert.equal(await page.evaluate(() => document.querySelector('decent-canvas')._selectedEdition), '79');
  assert.ok(failedPrimarySymbol);
  assert.ok(fallbackReads > 0, 'Incomplete primary verification must use the fallback RPC');
  assert.equal(await page.locator('#nft-detail-modal').getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).isEnabled(), true);
  await page.locator('#nft-detail-modal').getByRole('button', { name: 'Refresh price and availability', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#nft-detail-modal .market-offers').textContent.includes('Ready to purchase')
    && !document.querySelector('#nft-detail-modal .market-offers').textContent.includes('Rechecking'));
  assert.equal(await page.locator('#nft-detail-modal').getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => window.walletRequests), []);
  const card = page.locator('#nft-detail-modal');
  const headerWallet = page.locator('decent-header wallet-connect');
  assert.equal(await card.locator('.market-wallet-controls').count(), 0);
  assert.equal(await card.evaluate(e => e.matches(':modal')), false);
  assert.ok(await card.evaluate(e => e.classList.contains('market-wallet-needed')));
  assert.equal(await headerWallet.getAttribute('data-purchase-needed'), '');
  const disconnectedWidth = await card.evaluate(e => e.getBoundingClientRect().width);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await card.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
    const bounds = await card.boundingBox(), fox = await headerWallet.boundingBox();
    assert.ok(bounds.y >= fox.y + fox.height);
    if (process.env.SCREENSHOT_DIR) {
      mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/wallet-needed-${width}.png` });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await headerWallet.getByLabel('Choose wallet').selectOption('1');
  await card.getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#nft-detail-modal').textContent.includes('declined'));
  assert.equal(await card.isVisible(), true);
  assert.equal(await card.getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).isEnabled(), true);
  await page.evaluate(() => { window.rejectConnection = false; });
  await card.getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#nft-detail-modal').textContent.includes('Wallet connected on Base'));
  assert.equal(await card.isVisible(), true);
  assert.equal(await page.locator('#market-catalog').isVisible(), false);
  assert.equal(await headerWallet.getAttribute('data-purchase-needed'), null);
  assert.equal(await card.evaluate(e => e.classList.contains('market-wallet-needed')), false);
  await page.waitForFunction(width => document.querySelector('#nft-detail-modal').getBoundingClientRect().width > width, disconnectedWidth);
  assert.ok((await card.innerText()).includes(title));
  assert.equal(await card.getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).isEnabled(), true);
  assert.equal(await page.evaluate(() => window.walletRequests.some(r => r.name !== 'B')), false);
  assert.equal(await page.evaluate(() => window.walletRequests.some(r => /sendTransaction|sign/i.test(r.method))), false);
  await card.getByRole('button', { name: 'Buy one · 10 USDC', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#nft-detail-modal').textContent.includes('Insufficient payment-token balance'));
  assert.equal(await page.evaluate(() => window.walletRequests.some(r => /sendTransaction|sign/i.test(r.method))), false);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.locator('#nft-detail-modal').evaluate(e => e.scrollWidth <= e.clientWidth + 1));
    if (process.env.SCREENSHOT_DIR) {
      mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/market-arrival-${width}.png` });
    }
  }
  await page.locator('#nft-detail-close').click();
  await page.waitForFunction(() => !document.getElementById('nft-detail-modal'));
  assert.equal(await page.locator('#market-catalog').isVisible(), true);
  assert.ok((await page.locator('#market-catalog').innerText()).includes(title));
  assert.match(await page.locator('#market-catalog').innerText(), /10 USDC/);
  assert.match(await page.locator('#market-catalog').innerText(), /DecentBusking.*100 USDC/s);
  await page.evaluate(() => window.DecentHead.getWallet().forget());
  assert.equal(await headerWallet.getAttribute('data-purchase-needed'), '');
  await headerWallet.getByLabel('Choose wallet').selectOption('1');
  await headerWallet.getByRole('button', { name: 'Connect wallet', exact: true }).click();
  await page.waitForFunction(() => window.DecentHead.getWallet().snapshot().connected);
  assert.equal(await page.locator('#market-catalog').isVisible(), true);
  assert.equal(await headerWallet.getAttribute('data-purchase-needed'), null);
  assert.equal(await page.locator('#market-catalog .market-catalog-items > button').count(), 2);
  await page.getByRole('button', { name: 'Refresh listings', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('#market-catalog .market-catalog-items > button').length === 2);
  await page.goto(url.href.replace('tokenId=79', 'tokenId=78'));
  await page.locator('#market-catalog').waitFor();
  assert.match(await page.locator('#market-catalog').innerText(), /unavailable.*no replacement token selected/s);
  assert.equal(await page.locator('#nft-detail-modal').count(), 0);
  await page.goto(url.href + '&tokenId=78');
  await page.locator('#market-arrival-error').waitFor();
  assert.equal(await page.locator('#market-arrival-loading').count(), 0);
  assert.match(await page.locator('#market-arrival-error').innerText(), dvert ? /valid Base edition/ : /Exactly one tokenId/);
  assert.deepEqual(await page.evaluate(() => window.walletRequests), []);
  assert.deepEqual(errors, []);
  console.log(`PASS: ${dvert ? 'DVert' : 'Supporter'} arrival, exact token and price, chosen-wallet checkout guards, rejection/retry, missing/duplicate token handling, 1440/390/320px. No transaction/signing.`);
} finally { await browser.close(); }
