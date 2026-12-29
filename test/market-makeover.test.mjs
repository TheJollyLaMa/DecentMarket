import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASE, ethers, validateRelease } from '../js/supporter-mint.mjs';
import { assetKey, listingPrices, listingTerms, readFundedListings, executeMarketPurchase, MARKET_ESCROW_ABI, parseMarketPurchase, parseSupporterPrice,
  readPooledSales, mergePooledSales, executePooledPurchase, POOLED_SALE, POOLED_SALE_ABI, resolvePurchaseListing } from '../js/market-listings.mjs';
import { ESCROW_STEWARD_ABI, stewardWithdrawPlan } from '../js/market-steward.mjs';
import { TREASURY_ABI, collectCalls, readEarnings } from '../js/market-earnings.mjs';
import { readOwnedCounts } from '../js/market-owned.mjs';
import { validateModeration, moderationKey, isMarketAdmin, ADMIN } from '../js/market-moderation.mjs';
import { coinCaption, drawOwnedBadge, starPoints } from '../js/market-coin.mjs';
import { COIN_RADIUS, SPIRAL_RADIUS, timelinePosition, viewingDistance, nearbyFlipKeys, advanceStarDepth } from '../js/market-flight.mjs';

test('Supporter purchase links bind exact Base escrow and accept listing zero, rejecting duplicates and invalid IDs', () => {
  const base = `?chainId=8453&escrow=${BASE.ESCROW}&listingId=`;
  assert.equal(parseMarketPurchase(`${base}0`), '0');
  assert.equal(parseMarketPurchase(`${base}123`), '123');
  for (const search of ['', `${base}-1`, `${base}01`, `${base}1&listingId=2`, `${base}1&chainId=8453`,
    `${base}1`.replace('8453', '10'), `${base}1`.replace(BASE.ESCROW, BASE.DNFT)])
    assert.throws(() => parseMarketPurchase(search));
});
test('Supporter route defaults to historical 10 USDC and accepts only explicit canonical 100 USDC', () => {
  assert.equal(parseSupporterPrice(''), '10000000');
  assert.equal(parseSupporterPrice('?priceUSDC=100000000'), '100000000');
  for (const value of ['100', '1', '0100000000', '', '100000000&priceUSDC=100000000'])
    assert.throws(() => parseSupporterPrice(`?priceUSDC=${value}`));
  const studio = readFileSync(new URL('../supporter.html', import.meta.url), 'utf8');
  assert.doesNotMatch(studio, /1,000 editions · 10 USDC each/);
});
test('starfield gently approaches the viewer and wraps behind at a frame-rate independent speed', () => {
  assert.equal(advanceStarDepth(-50, 1), -47.5);
  assert.equal(advanceStarDepth(-3, 1), -118.5);
  assert.equal(advanceStarDepth(advanceStarDepth(-50, .5), .5), advanceStarDepth(-50, 1));
});
test('collectible outline has five outer tips and five inner notches', () => {
  const points = starPoints();
  assert.equal(points.length, 10);
  points.forEach((point, index) => assert.ok(Math.abs(Math.hypot(point.x, point.y) - COIN_RADIUS * (index % 2 ? .52 : 1)) < 1e-10));
  assert.ok(Math.abs(points[0].x) < 1e-10);
  assert.equal(points[0].y, COIN_RADIUS);
});

test('larger coins follow a spaced spiral and fit a portrait camera', () => {
  assert.equal(COIN_RADIUS, 5.5);
  assert.deepEqual(timelinePosition(0), { x: 0, y: 28, z: -4 });
  const positions = Array.from({ length: 20 }, (_, index) => timelinePosition(index));
  for (let i = 1; i < positions.length; i++) {
    assert.equal(positions[i - 1].z - positions[i].z, 12);
    assert.notEqual(positions[i].x, positions[i - 1].x);
    assert.ok(Math.abs(positions[i].x) <= SPIRAL_RADIUS);
    assert.ok(Math.abs(Math.hypot(positions[i].x, positions[i].y) - SPIRAL_RADIUS) < 1e-10);
  }
  assert.ok(viewingDistance(.5) > viewingDistance(1.5));
  assert.ok(viewingDistance(.5) * Math.tan(75 * Math.PI / 360) * .5 > COIN_RADIUS);
});
test('flip controls are limited to two nearby coins, preferring focus but never distant focus', () => {
  const entries = Array.from({ length: 30 }, (_, i) => [String(i), { x: 0, y: 0, z: -i * 12 }]);
  assert.deepEqual(nearbyFlipKeys(entries, { x: 0, y: 0, z: 0 }, '2'), ['2', '0']);
  assert.deepEqual(nearbyFlipKeys(entries, { x: 0, y: 0, z: 0 }, '29'), ['0', '1']);
  assert.deepEqual(nearbyFlipKeys(entries, { x: 0, y: 0, z: 100 }, '0'), []);
});
test('three-product preparation cannot be mistaken for a mint-ready release', () => {
  const queue = JSON.parse(readFileSync(new URL('../data/supporter-release-queue.json', import.meta.url)));
  assert.equal(queue.status, 'draft-not-mintable');
  assert.deepEqual(queue.products.map(product => product.repo), [
    'TheJollyLaMa/DecentFooter', 'TheJollyLaMa/DecentCanvas', 'TheJollyLaMa/DecentMarket',
  ]);
  for (const product of queue.products) {
    if (product.repo === 'TheJollyLaMa/DecentMarket') {
      const manifest = validateRelease(JSON.parse(readFileSync(new URL(`../${product.preparedManifest}`, import.meta.url))));
      for (const key of ['version', 'commit', 'metadataURI', 'codeArchiveCid']) assert.equal(product[key], manifest[key]);
    } else {
      assert.equal(product.commit, null);
      assert.equal(product.metadataURI, null);
    }
    assert.throws(() => validateRelease(product), /prepared repository/);
  }
});

const raw = (overrides = {}) => ({ nftContract: BASE.DNFT, tokenId: 70n, priceETH: 0n, priceToken: BASE.USDC,
  priceAmount: 10000000n, available: 1000n, active: true, note: 'Head', ...overrides });
function fixture(rows = [raw()], { paused = false, stock = 1000n } = {}) {
  return {
    escrow: { nextListingId: async () => BigInt(rows.length), paused: async () => paused, listings: async id => {
      const row = rows[Number(id)]; if (row instanceof Error) throw row; return row;
    } },
    nftFor: () => ({ uri: async () => 'ipfs://CID/{id}', balanceOf: async () => stock }),
    tokenFor: () => ({ decimals: async () => 6n, symbol: async () => 'USDC' }),
    blockTag: 123, fetchMetadata: async uri => ({ name: uri }),
  };
}
test('listing zero is automatically discovered, priced exactly and ready with funded stock', async () => {
  const result = await readFundedListings(fixture());
  assert.deepEqual(result.errors, []);
  const product = result.products[0], listing = product.listings[0];
  assert.equal(listing.id, '0'); assert.equal(listing.purchasable, true);
  assert.equal(listing.status, 'Ready to purchase');
  assert.deepEqual(listingPrices(listing), [{ method: 'token', label: '10 USDC' }]);
  assert.match(product.metadata.name, /0000000000000046$/);
  assert.equal(coinCaption(product), '10 USDC');
  assert.equal(product.escrowStock, '1000');
});
test('Market ENS preparation uses real local artwork without inventing a website CID or recipient', () => {
  const prepared = JSON.parse(readFileSync(new URL('../data/market-ens.json', import.meta.url)));
  assert.equal(prepared.name, 'decentmarket.decentagency.eth');
  assert.equal(prepared.status, 'prepared-not-published');
  assert.equal(prepared.textRecords.url, 'https://thejollylama.github.io/DecentMarket/');
  assert.equal(prepared.contenthash, null);
  assert.equal(prepared.address, null);
  for (const key of ['avatar', 'header']) {
    const url = new URL(prepared.textRecords[key]);
    assert.equal(url.origin, 'https://thejollylama.github.io');
    assert.equal(url.pathname.startsWith('/DecentMarket/img/ens/'), true);
    const image = readFileSync(new URL(`..${url.pathname.slice('/DecentMarket'.length)}`, import.meta.url));
    assert.equal(image.subarray(1, 4).toString(), 'PNG');
    assert.equal(image.readUInt32BE(16), key === 'avatar' ? 512 : 1500);
  }
});
test('paused, sold-out, uncovered and overlapping reservations never advertise a buy', async () => {
  for (const result of [
    await readFundedListings(fixture([raw()], { paused: true })),
    await readFundedListings(fixture([raw()], { stock: 999n })),
    await readFundedListings(fixture([raw(), raw()], { stock: 1000n })),
  ]) assert.ok(result.products.every(p => p.listings.every(l => !l.purchasable)));
  assert.equal((await readFundedListings(fixture([raw({ available: 0n })]))).products.length, 0);
  assert.equal((await readFundedListings(fixture([raw({ active: false })]))).products.length, 0);
});
test('different collections with the same token ID remain distinct; native and 18-decimal prices stay exact', async () => {
  const result = await readFundedListings(fixture([raw(), raw({ nftContract: '0x' + '2'.repeat(40) })]));
  assert.equal(new Set(result.products.map(assetKey)).size, 2);
  assert.deepEqual(listingPrices(raw({ priceETH: 1234567890123456n, priceAmount: 1000000000000000001n,
    tokenInfo: { symbol: 'TEST', decimals: 18 } })), [
    { method: 'eth', label: '0.001234567890123456 ETH' }, { method: 'token', label: '1.000000000000000001 TEST' },
  ]);
});
test('failed verification is explicit and cannot enable partial unsafe buy offers', async () => {
  const result = await readFundedListings(fixture([raw(), new Error('RPC 429')]));
  assert.match(result.errors[0], /RPC 429/);
  assert.equal(result.products[0].listings[0].purchasable, false);
  const f = fixture(); f.fetchMetadata = async () => { throw new Error('gateway offline'); };
  const metadataFailure = await readFundedListings(f);
  assert.match(metadataFailure.errors[0], /gateway offline/);
  assert.equal(metadataFailure.products[0].listings[0].purchasable, true, 'Metadata failure is not a fabricated stock failure');
});
test('one known listing payment read failure does not disable independently verified editions', async () => {
  const f = fixture([raw({ tokenId: 79n }), raw({ tokenId: 80n, priceToken: '0x' + '3'.repeat(40) })]);
  const original = f.tokenFor;
  f.tokenFor = address => address === BASE.USDC ? original(address) : {
    decimals: async () => 6n, symbol: async () => { throw new Error('RPC symbol call failed'); },
  };
  const result = await readFundedListings(f);
  assert.match(result.errors[0], /symbol call failed/);
  assert.equal(result.products.find(p => p.tokenId === '79').listings[0].purchasable, true);
});
test('transient USDC symbol failure on a newer listing cannot poison Canopy readiness', async () => {
  const f = fixture([raw({ tokenId: 79n, available: 900n }), raw({ tokenId: 80n, available: 900n })]);
  let symbols = 0;
  f.tokenFor = () => ({ decimals: async () => 6n, symbol: async () => {
    if (++symbols === 1) throw new Error('missing revert data for symbol');
    return 'USDC';
  } });
  const result = await readFundedListings(f);
  assert.match(result.errors[0], /missing revert data/);
  const canopy = result.products.find(product => product.tokenId === '79');
  assert.equal(canopy.listings[0].purchasable, true);
  assert.equal(canopy.listings[0].status, 'Ready to purchase');
});
test('failed known listing still reserves its inventory when payment verification fails', async () => {
  const f = fixture([raw({ available: 600n }), raw({ available: 600n, priceToken: '0x' + '3'.repeat(40) })]);
  const original = f.tokenFor;
  f.tokenFor = address => address === BASE.USDC ? original(address) : {
    decimals: async () => { throw new Error('RPC decimals failed'); }, symbol: async () => 'OTHER',
  };
  const result = await readFundedListings(f);
  assert.equal(result.products[0].listings[0].purchasable, false);
  assert.equal(result.products[0].listings[0].status, 'Uncovered escrow stock');
});
function purchaseFixture() {
  const f = fixture(), calls = [], account = ADMIN;
  const listing = { ...raw(), id: '0', tokenId: '70', purchasable: true, tokenInfo: { symbol: 'USDC', decimals: 6 } };
  const iface = new ethers.Interface(MARKET_ESCROW_ABI);
  const encoded = iface.encodeEventLog(iface.getEvent('Purchased'), [0n, account, 1n, BASE.USDC, 10000000n]);
  const receipt = { status: 1, logs: [{ address: BASE.ESCROW, ...encoded }] };
  const tx = () => ({ hash: '0x' + '1'.repeat(64), wait: async () => receipt });
  const token = { balanceOf: async () => 10000000n, allowance: async () => 0n,
    approve: async (address, amount) => { calls.push(['approve', address, amount]); return { wait: async () => ({ status: 1 }) }; } };
  Object.assign(f.escrow, { interface: iface,
    purchaseWithToken: async (...args) => { calls.push(['buy-token', ...args]); return tx(); },
    purchaseWithETH: async (...args) => { calls.push(['buy-eth', ...args]); return tx(); } });
  return { ...f, listing, method: 'token', provider: { getNetwork: async () => ({ chainId: 8453n }) },
    tokenFor: () => token, account, assertSession: async () => {}, status: () => {}, token, calls, receipt };
}
test('one-edition purchase approves exact amount, waits and verifies the expected receipt', async () => {
  const f = purchaseFixture();
  assert.match(await executeMarketPurchase(f), /^0x1{64}$/);
  assert.deepEqual(f.calls, [['approve', BASE.ESCROW, 10000000n], ['buy-token', '0', 1n, { chainId: 8453n }]]);
});
test('sufficient allowance skips approval; ETH buys send exact reviewed wei', async () => {
  const f = purchaseFixture(); f.token.allowance = async () => 10000000n;
  await executeMarketPurchase(f);
  assert.equal(f.calls.length, 1);
  const e = purchaseFixture(); e.method = 'eth'; e.listing.priceETH = 123n;
  e.escrow.listings = async () => raw({ priceETH: 123n });
  const iface = e.escrow.interface;
  e.receipt.logs[0] = { address: BASE.ESCROW, ...iface.encodeEventLog(iface.getEvent('Purchased'), [0n, ADMIN, 1n, ethers.ZeroAddress, 123n]) };
  await executeMarketPurchase(e);
  assert.deepEqual(e.calls, [['buy-eth', '0', 1n, { value: 123n, chainId: 8453n }]]);
});
test('price, stock, pause, chain, account and insufficient funds failures happen before approval', async () => {
  const changes = [
    f => { f.escrow.listings = async () => raw({ priceAmount: 12000000n }); },
    f => { f.escrow.paused = async () => true; },
    f => { f.nftFor = () => ({ balanceOf: async () => 0n }); },
    f => { f.provider.getNetwork = async () => ({ chainId: 10n }); },
    f => { f.assertSession = async () => { throw new Error('account changed'); }; },
    f => { f.token.balanceOf = async () => 1n; },
  ];
  for (const change of changes) { const f = purchaseFixture(); change(f); await assert.rejects(executeMarketPurchase(f)); assert.deepEqual(f.calls, []); }
});
test('changed context after approval and missing purchase events never produce success', async () => {
  const f = purchaseFixture(); let checks = 0;
  f.assertSession = async () => { if (++checks === 4) throw new Error('account changed after approval'); };
  await assert.rejects(executeMarketPurchase(f), /account changed/);
  assert.equal(f.calls.length, 1);
  const e = purchaseFixture(); e.receipt.logs = [];
  await assert.rejects(executeMarketPurchase(e), /lacks the expected purchase event/);
  const r = purchaseFixture(); r.receipt.status = 0;
  await assert.rejects(executeMarketPurchase(r), /not confirmed/);
});
test('overlapping reservations and user rejection cannot broadcast a purchase', async () => {
  const f = purchaseFixture(); f.escrow.nextListingId = async () => 2n; f.escrow.listings = async () => raw();
  await assert.rejects(executeMarketPurchase(f), /overlapping/); assert.deepEqual(f.calls, []);
  const rejected = purchaseFixture();
  rejected.token.approve = async () => { throw new Error('User rejected request'); };
  await assert.rejects(executeMarketPurchase(rejected), /User rejected/); assert.deepEqual(rejected.calls, []);
});
test('several editions are bought in one transaction for the exact total, and too many never reach the wallet', async () => {
  const f = purchaseFixture(); f.quantity = '3'; f.token.balanceOf = async () => 30000000n;
  const iface = f.escrow.interface;
  f.receipt.logs[0] = { address: BASE.ESCROW, ...iface.encodeEventLog(iface.getEvent('Purchased'), [0n, ADMIN, 3n, BASE.USDC, 30000000n]) };
  const steps = []; f.status = text => steps.push(text);
  await executeMarketPurchase(f);
  assert.deepEqual(f.calls, [['approve', BASE.ESCROW, 30000000n], ['buy-token', '0', 3n, { chainId: 8453n }]]);
  assert.ok(steps.includes('Approve exactly 30 USDC for 3 editions in your wallet.'));
  assert.deepEqual(listingPrices(f.listing, 3n), [{ method: 'token', label: '30 USDC' }]);
  const e = purchaseFixture(); e.method = 'eth'; e.quantity = 2n; e.listing.priceETH = 123n;
  e.escrow.listings = async () => raw({ priceETH: 123n });
  e.receipt.logs[0] = { address: BASE.ESCROW, ...iface.encodeEventLog(iface.getEvent('Purchased'), [0n, ADMIN, 2n, ethers.ZeroAddress, 246n]) };
  await executeMarketPurchase(e);
  assert.deepEqual(e.calls, [['buy-eth', '0', 2n, { value: 246n, chainId: 8453n }]]);
  const one = purchaseFixture(); one.quantity = 3n; one.token.balanceOf = async () => 30000000n;
  await assert.rejects(executeMarketPurchase(one), /lacks the expected purchase event/, 'a one-edition receipt never confirms a 3-edition buy');
  const sold = purchaseFixture(); sold.quantity = 3n; sold.escrow.listings = async () => raw({ available: 2n });
  await assert.rejects(executeMarketPurchase(sold), /Only 2 left/); assert.deepEqual(sold.calls, []);
  for (const quantity of ['0', '1.5', '', 'x', 1001n]) {
    const bad = purchaseFixture(); bad.quantity = quantity;
    await assert.rejects(executeMarketPurchase(bad), /whole number|Only 1000 available/); assert.deepEqual(bad.calls, []);
  }
});
test('public moderation uses chain/collection/token keys and only the Base steward can preview', () => {
  const key = moderationKey({ tokenId: '70' });
  assert.deepEqual(validateModeration({ version: 1, hidden: [key, key] }).hidden, [key]);
  assert.throws(() => validateModeration({ version: 1, hidden: ['70'] }));
  assert.equal(isMarketAdmin({ connected: true, address: ADMIN, chainId: '0x2105' }), true);
  assert.equal(isMarketAdmin({ connected: true, address: ADMIN, chainId: '0xa' }), false);
  assert.equal(isMarketAdmin({ connected: false, address: ADMIN, chainId: '0x2105' }), false);
  assert.notEqual(listingTerms(raw()), listingTerms(raw({ tokenId: 71n })));
});
test('published hide policy applies to everyone; local preview applies only to the Base steward', async () => {
  const policy = await import('../js/market-moderation.mjs?policy-test');
  const product = { tokenId: '70' }, key = moderationKey(product), saved = new Map();
  const before = Object.fromEntries(['document', 'localStorage', 'DecentHead', 'fetch'].map(key => [key, globalThis[key]]));
  let state = { connected: false };
  try {
    globalThis.document = new EventTarget();
    globalThis.localStorage = { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) };
    globalThis.DecentHead = { getWallet: () => ({ snapshot: () => state }) };
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ version: 1, hidden: [key] }) });
    assert.deepEqual(policy.visibleMarketProducts([product]), [], 'Withhold display while policy is unknown');
    await policy.loadModeration();
    assert.deepEqual(policy.visibleMarketProducts([product]), []);
    assert.throws(() => policy.previewHidden(key, false), /admin wallet/);
    state = { connected: true, address: ADMIN, chainId: '0x2105' };
    policy.previewHidden(key, false);
    assert.deepEqual(policy.visibleMarketProducts([product]), [product]);
    state = { connected: false };
    assert.deepEqual(policy.visibleMarketProducts([product]), [], 'Disconnect must restore published policy');
    state = { connected: true, address: ADMIN, chainId: '0x2105' };
    policy.clearModerationPreview();
    assert.deepEqual(policy.visibleMarketProducts([product]), []);
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});

test('an open collaboration sale is offered from its own pool, bought one edition at the checked price, and hidden when unsafe', async () => {
  const BUSKING = '0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3', SPLIT = `0x${'5'.repeat(40)}`, BUYER = `0x${'6'.repeat(40)}`;
  const sale = (overrides = {}) => ({ collection: BUSKING, tokenId: 250n, payToken: BASE.USDC, unitPrice: 10000000n, remaining: 4444n,
    proceeds: SPLIT, open: true, ...overrides });
  const reads = (rows, { paused = false, stock = 4444n } = {}) => ({
    sale: { saleCount: async () => BigInt(rows.length), paused: async () => paused, getSale: async id => rows[Number(id)] },
    nftFor: () => ({ uri: async () => 'ipfs://ad', balanceOf: async holder => holder === POOLED_SALE ? stock : 0n }),
    tokenFor: () => ({ decimals: async () => 6n, symbol: async () => 'USDC' }), blockTag: 9, fetchMetadata: async () => ({ name: 'Canopy invite' }) });
  const pooled = await readPooledSales(reads([sale({ open: false }), sale(), sale({ tokenId: 70n, collection: BASE.DNFT, remaining: 5n })]));
  assert.deepEqual(pooled.listings.map(l => [l.id, l.tokenId, l.purchasable, l.available]), [['pool-2', '70', true, 5n], ['pool-1', '250', true, 4444n]]);
  assert.equal(listingPrices(pooled.listings[1])[0].label, '10 USDC');
  const merged = mergePooledSales(await readFundedListings(fixture()), pooled);
  assert.deepEqual(merged.products.map(p => [assetKey(p), p.listings.map(l => l.id)]),
    [['70', ['0', 'pool-2']], [`${BUSKING.toLowerCase()}:250`, ['pool-1']]], 'a token listed both ways shows both offers on one card');
  assert.equal((await readPooledSales(reads([sale()], { paused: true }))).listings[0].purchasable, false);
  assert.equal((await readPooledSales(reads([sale()], { stock: 4443n }))).listings[0].purchasable, false);

  const listing = pooled.listings[1], iface = new ethers.Interface(POOLED_SALE_ABI), sent = [];
  let live = sale(), allowance = 0n;
  const run = (quantity = 1n) => executePooledPurchase({ listing, account: BUYER, assertSession: async () => {}, status: () => {}, quantity,
    provider: { getNetwork: async () => ({ chainId: 8453n }) },
    nftFor: () => ({ balanceOf: async () => 4444n }),
    tokenFor: () => ({ balanceOf: async () => 100000000n, allowance: async () => allowance,
      approve: async (spender, amount) => { sent.push(['approve', spender, amount]); allowance = amount; return { wait: async () => ({ status: 1 }) }; } }),
    sale: { interface: iface, getSale: async () => live, paused: async () => false,
      buy: async (id, quantity, max) => { sent.push(['buy', id, quantity, max]);
        const log = iface.encodeEventLog(iface.getEvent('Purchased'), [1, BUYER, quantity, max]);
        return { hash: '0xbuy', wait: async () => ({ status: 1, logs: [{ address: POOLED_SALE, topics: log.topics, data: log.data }] }) }; } } });
  assert.equal(await run(), '0xbuy');
  assert.deepEqual(sent, [['approve', POOLED_SALE, 10000000n], ['buy', '1', 1n, 10000000n]], 'approves exactly one edition and caps the price');
  sent.length = 0; allowance = 0n;
  assert.equal(await run(3n), '0xbuy');
  assert.deepEqual(sent, [['approve', POOLED_SALE, 30000000n], ['buy', '1', 3n, 30000000n]], 'three editions in one capped transaction');
  sent.length = 0; live = sale({ remaining: 2n });
  await assert.rejects(run(3n), /Only 2 left/);
  assert.equal(sent.length, 0);
  live = sale({ unitPrice: 12000000n });
  await assert.rejects(run(), /Sale changed/, 'a changed price is never paid without a fresh review');
  assert.equal(sent.length, 0);
});

const resale = await import('../js/supporter-resale.mjs');
const STEWARD = ADMIN, ARTIST = '0x405Bb3Cdf23833bb27BAD6629b7cd4f01688235f', HOLDER = '0x1111111111111111111111111111111111111111';
const ZERO = ethers.ZeroAddress;
function resaleMarket({ allowed = [BASE.DNFT], verified = {}, paused = false } = {}) {
  return { allowedCollection: async c => allowed.some(a => a.toLowerCase() === c.toLowerCase()), feesConfigured: async () => true,
    paused: async () => paused, resaleFeeBps: async () => 500n, creatorSaleFeeBps: async () => 1000n,
    creatorSource: async () => ZERO, verifiedCreator: async (c, id) => verified[`${c.toLowerCase()}:${id}`] || ZERO };
}
const royaltyNft = royalties => ({ royaltyInfo: async id => royalties[id] });

test('resale terms mirror the listing contract: creator sale, capped resale, missing creator and royalty over the cap', async () => {
  const listings = resaleMarket({ verified: { [`${BASE.DNFT.toLowerCase()}:70`]: STEWARD, [`${BASE.DNFT.toLowerCase()}:71`]: STEWARD } });
  const nft = royaltyNft({ 70: [STEWARD, 500n], 71: [STEWARD, 1000n], 72: [STEWARD, 500n] });
  const terms = (tokenId, seller) => resale.readResaleTerms({ listings, nft, sourceFor: () => null, collection: BASE.DNFT, tokenId, seller });
  const sold = await terms(70, HOLDER);
  assert.deepEqual([sold.eligible, sold.creatorSale, sold.feeBps, sold.royaltyBps], [true, false, 500n, 500n]);
  assert.deepEqual(resale.resaleSplit(sold, 10_000_000n, 2n), { total: 20_000_000n, fee: 1_000_000n, royalty: 1_000_000n, proceeds: 18_000_000n });
  const own = await terms(70, STEWARD);
  assert.deepEqual([own.eligible, own.creatorSale, own.feeBps, own.royaltyBps], [true, true, 1000n, 0n]);
  assert.equal((await terms(71, HOLDER)).eligible, false);
  assert.equal((await terms(72, HOLDER)).reason, 'Resale for this token opens soon');
  assert.equal((await resale.readResaleTerms({ listings: resaleMarket({ allowed: [] }), nft, sourceFor: () => null, collection: BASE.DNFT, tokenId: 70, seller: HOLDER })).eligible, false);
});

test('steward plan allows the collection, records missing creators, lowers only over-cap royalties and skips mismatches', async () => {
  const V3 = BASE.DNFT_BUSKING, SPLIT = '0x56dc806791bD8b2970b6942115fBEdC444e81FC2';
  const listings = resaleMarket({ verified: { [`${BASE.DNFT.toLowerCase()}:83`]: STEWARD } });
  const nfts = { [BASE.DNFT.toLowerCase()]: royaltyNft({ 70: [STEWARD, 1000n], 83: [STEWARD, 500n], 85: [ARTIST, 500n] }),
    [V3.toLowerCase()]: royaltyNft({ 250: [SPLIT, 1000n] }) };
  const plan = await resale.stewardResalePlan({ listings, nftFor: c => nfts[c.toLowerCase()], sourceFor: () => null, tokens: [
    { collection: BASE.DNFT, tokenId: '70', creator: STEWARD }, { collection: BASE.DNFT, tokenId: '83', creator: STEWARD },
    { collection: BASE.DNFT, tokenId: '85', creator: STEWARD }, { collection: V3, tokenId: '250', creator: SPLIT }] });
  const market = new ethers.Interface(resale.RESALE_ABI), nft = new ethers.Interface(resale.RESALE_NFT_ABI);
  const decoded = plan.calls.map(c => {
    const parsed = (c.to.toLowerCase() === resale.SUPPORTER_LISTINGS.toLowerCase() ? market : nft).parseTransaction({ data: c.data });
    return `${c.to.slice(0, 6)} ${parsed.name}(${parsed.args.map(String).join(',')})`;
  });
  assert.deepEqual(decoded, [
    `0x77a4 setVerifiedCreator(${BASE.DNFT},70,${STEWARD})`, `${BASE.DNFT.slice(0, 6)} setTokenRoyalty(70,${STEWARD},500)`,
    `0x77a4 setCollectionAllowed(${V3},true)`, `0x77a4 setVerifiedCreator(${V3},250,${SPLIT})`, `${V3.slice(0, 6)} setTokenRoyalty(250,${SPLIT},500)`]);
  assert.equal(plan.notes.length, 1);
  assert.match(plan.notes[0], /#85/);
});

test('seller listings show only active USDC offers and mark unquotable ones as not purchasable', async () => {
  const rows = [
    { active: true, quantity: 3n, payToken: BASE.USDC, seller: HOLDER, creator: STEWARD, collection: BASE.DNFT, tokenId: 70n, unitPrice: 12_000_000n },
    { active: false, quantity: 1n, payToken: BASE.USDC, seller: HOLDER, creator: STEWARD, collection: BASE.DNFT, tokenId: 71n, unitPrice: 1n },
    { active: true, quantity: 1n, payToken: ZERO, seller: HOLDER, creator: STEWARD, collection: BASE.DNFT, tokenId: 72n, unitPrice: 1n },
    { active: true, quantity: 2n, payToken: BASE.USDC, seller: STEWARD, creator: STEWARD, collection: BASE.DNFT, tokenId: 73n, unitPrice: 10_000_000n }];
  const listings = { nextListingId: async () => BigInt(rows.length), paused: async () => false, getListing: async id => rows[id],
    quote: async id => { if (id === 3) throw new Error('RoyaltyChanged'); return [0n]; } };
  const { listings: offers, errors } = await resale.readResaleListings({ listings, nftFor: () => ({ uri: async () => 'ipfs://m/{id}' }),
    fetchMetadata: async () => ({ name: 'Supporter' }) });
  assert.deepEqual(errors, []);
  assert.deepEqual(offers.map(o => [o.id, o.purchasable, o.fromCreator, o.available]), [['resale-3', false, true, 2n], ['resale-0', true, false, 3n]]);
  const merged = mergePooledSales({ products: [{ tokenId: '70', nftContract: BASE.DNFT, listings: [{ id: '4' }] }], errors: [] }, { listings: offers, errors });
  assert.deepEqual(merged.products.find(p => p.tokenId === '70').listings.map(l => l.id), ['4', 'resale-0']);
});

test('wallet calls go out as atomic batches of ten on smart accounts and one by one elsewhere, stopping on failure', async () => {
  const calls = Array.from({ length: 12 }, (_, i) => ({ to: STEWARD, value: '0x0', data: `0x0${i % 10}` }));
  const wallet = ({ atomic, failHash }) => {
    const sent = [];
    return { sent, request: async ({ method, params }) => {
      if (method === 'eth_accounts') return [STEWARD];
      if (method === 'eth_chainId') return '0x2105';
      if (method === 'wallet_getCapabilities') { if (!atomic) throw new Error('unsupported'); return { '0x2105': { atomic: { status: 'supported' } } }; }
      if (method === 'wallet_sendCalls') { sent.push(params[0].calls.length); return { id: `b${sent.length}` }; }
      if (method === 'wallet_getCallsStatus') return { status: 200, receipts: [{ status: '0x1' }] };
      if (method === 'eth_sendTransaction') { sent.push(params[0].data); return `0x${sent.length}`; }
      if (method === 'eth_getTransactionReceipt') return { status: params[0] === failHash ? '0x0' : '0x1' };
    } };
  };
  const smart = wallet({ atomic: true });
  await resale.sendWalletCalls({ raw: smart, from: STEWARD, calls, sleep: async () => {} });
  assert.deepEqual(smart.sent, [10, 2]);
  const plain = wallet({ atomic: false, failHash: '0x2' });
  await assert.rejects(resale.sendWalletCalls({ raw: plain, from: STEWARD, calls: calls.slice(0, 3), sleep: async () => {} }), /turned down/);
  assert.equal(plain.sent.length, 2);
});

const steward = new ethers.Interface(ESCROW_STEWARD_ABI);
const decoded = calls => calls.map(({ to, data }) => {
  assert.equal(to, BASE.ESCROW);
  const parsed = steward.parseTransaction({ data });
  return [parsed.name, ...parsed.args.map(String)];
});
function stewardFixture(rows, stock) {
  return {
    escrow: { owner: async () => ADMIN, nextListingId: async () => BigInt(rows.length), listings: async id => rows[Number(id)] },
    nft: { balanceOf: async (holder, tokenId) => { assert.equal(holder, BASE.ESCROW); assert.equal(tokenId, 73n); return stock; } },
  };
}
const dvert = (overrides = {}) => raw({ tokenId: 73n, available: 99n, note: 'DVert v0.2.1 Supporter DNFT', ...overrides });
test('steward move closes a fully reserved listing, sends the editions and relists the rest on the same terms', async () => {
  const rows = [raw(), raw(), raw(), dvert()];
  const plan = await stewardWithdrawPlan({ ...stewardFixture(rows, 99n), listingId: '3', quantity: '3', to: ADMIN });
  assert.deepEqual(decoded(plan.calls), [
    ['delistDNFT', '3'],
    ['withdrawNFT', BASE.DNFT, '73', '3', ADMIN],
    ['listDNFT', BASE.DNFT, '73', '0', BASE.USDC, '10000000', '96', 'DVert v0.2.1 Supporter DNFT'],
  ]);
  assert.equal(plan.remaining, 96n); assert.equal(plan.relisted, true);
  const all = await stewardWithdrawPlan({ ...stewardFixture(rows, 99n), listingId: '3', quantity: '99', to: ADMIN });
  assert.deepEqual(decoded(all.calls).map(([name]) => name), ['delistDNFT', 'withdrawNFT']);
  assert.equal(all.relisted, false);
});
test('steward move takes unlisted escrow editions first and never uncovers other listings of the token', async () => {
  const rows = [dvert({ available: 50n }), dvert({ available: 49n }), dvert({ available: 5n, active: false })];
  const spare = await stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '1', quantity: '2', to: ADMIN });
  assert.deepEqual(decoded(spare.calls), [['withdrawNFT', BASE.DNFT, '73', '2', ADMIN]]);
  const mixed = await stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '1', quantity: '5', to: ADMIN });
  assert.deepEqual(decoded(mixed.calls).at(-1).slice(0, 7), ['listDNFT', BASE.DNFT, '73', '0', BASE.USDC, '10000000', '46']);
  await assert.rejects(stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '1', quantity: '52', to: ADMIN }), /between 1 and 51/);
  await assert.rejects(stewardWithdrawPlan({ ...stewardFixture(rows, 98n), listingId: '1', quantity: '1', to: ADMIN }), /does not cover/);
  for (const quantity of ['0', '1.5', '', '-1'])
    await assert.rejects(stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '1', quantity, to: ADMIN }), /whole number/);
  await assert.rejects(stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '2', quantity: '1', to: ADMIN }), /already closed/);
  await assert.rejects(stewardWithdrawPlan({ ...stewardFixture(rows, 101n), listingId: '1', quantity: '1', to: BASE.DNFT }), /escrow owner/);
});
test('buy links to a relisted escrow offer follow the one later listing of the same token and price', async () => {
  const offer = (id, overrides = {}) => ({ id, nftContract: BASE.DNFT, tokenId: '73', priceETH: 0n, priceToken: BASE.USDC,
    priceAmount: 10000000n, available: 96n, purchasable: true, ...overrides });
  const product = listings => ({ tokenId: '73', nftContract: BASE.DNFT, metadata: { name: 'DVert' }, listings });
  const original = dvert({ active: false, available: 0n });
  const reads = [];
  const read = async id => { reads.push(id); return original; };
  const relisted = offer('28');
  assert.equal((await resolvePurchaseListing([product([relisted])], '3', read)).listing, relisted);
  assert.equal((await resolvePurchaseListing([product([offer('3')])], '3', read)).listing.id, '3');
  assert.deepEqual(reads, ['3']);
  for (const listings of [[offer('2')], [offer('28', { priceAmount: 100000000n })], [offer('28'), offer('29')],
    [offer('pool-0', { pool: true }), offer('resale-28', { resale: true })]])
    assert.equal(await resolvePurchaseListing([product(listings)], '3', read), null);
});
test('resale buys of several editions pay the quoted total once and check the receipt quantity', async () => {
  const iface = new ethers.Interface(resale.RESALE_ABI), sent = [];
  const listing = { purchasable: true, listingId: 4n, priceAmount: 10000000n, priceToken: BASE.USDC, seller: HOLDER,
    nftContract: BASE.DNFT, tokenId: '70', available: 5n };
  let live = { active: true, quantity: 5n, unitPrice: 10000000n, payToken: BASE.USDC, seller: HOLDER, collection: BASE.DNFT, tokenId: 70n };
  const run = quantity => resale.executeResalePurchase({ listing, quantity, account: ADMIN, assertSession: async () => {}, status: () => {},
    provider: { getNetwork: async () => ({ chainId: 8453n }) },
    tokenFor: () => ({ balanceOf: async () => 50000000n, allowance: async () => 0n,
      approve: async (spender, amount) => { sent.push(['approve', spender, amount]); return { wait: async () => ({ status: 1 }) }; } }),
    listings: { interface: iface, getListing: async () => live, paused: async () => false, quote: async () => ({}),
      purchaseWithToken: async (id, quantity, max) => { sent.push(['buy', id, quantity, max]);
        const log = iface.encodeEventLog(iface.getEvent('Purchased'), [id, ADMIN, HOLDER, quantity, BASE.USDC, max]);
        return { hash: '0xresale', wait: async () => ({ status: 1, logs: [{ address: resale.SUPPORTER_LISTINGS, ...log }] }) }; } } });
  assert.equal(await run(3n), '0xresale');
  assert.deepEqual(sent, [['approve', resale.SUPPORTER_LISTINGS, 30000000n], ['buy', 4n, 3n, 30000000n]]);
  sent.length = 0; live = { ...live, quantity: 2n };
  await assert.rejects(run(3n), /Only 2 left/);
  await assert.rejects(run(6n), /between 1 and 5/);
  assert.deepEqual(sent, []);
});

test('earnings add escrow treasury sales only for the escrow owner and collect everything in one press', async () => {
  const SELLER = '0x476E2651BF97dE8a26e4A05a9c8e00A6EFa1390c';
  const listings = { owed: async (account, token) => { assert.equal(token, BASE.USDC); return account === SELLER ? 1800000n : 0n; } };
  const escrow = { owner: async () => ADMIN, getBalance: async token => { assert.equal(token, BASE.USDC); return 30000000n; } };
  assert.deepEqual(await readEarnings({ listings, escrow, address: SELLER }), { owed: 1800000n, treasury: 0n, total: 1800000n });
  const steward = await readEarnings({ listings, escrow, address: ADMIN.toLowerCase() });
  assert.deepEqual(steward, { owed: 0n, treasury: 30000000n, total: 30000000n });
  assert.deepEqual(collectCalls({ owed: 0n, treasury: 0n }), []);
  const calls = collectCalls({ owed: 1800000n, treasury: 30000000n });
  const resaleIface = new ethers.Interface(resale.RESALE_ABI), treasury = new ethers.Interface(TREASURY_ABI);
  assert.deepEqual(calls.map(c => c.to), [resale.SUPPORTER_LISTINGS, BASE.ESCROW]);
  assert.deepEqual([...resaleIface.decodeFunctionData('withdraw', calls[0].data)], [BASE.USDC]);
  assert.deepEqual([...treasury.decodeFunctionData('withdrawToken', calls[1].data)].map(String), [BASE.USDC, '30000000', 'Decent Market sales payout']);
});
test('owned edition counts read each collection in batches of 100 and keep other collections when one fails', async () => {
  const other = '0x1111111111111111111111111111111111111111', broken = '0x2222222222222222222222222222222222222222';
  const me = '0x807061DF657A7697c04045dA7d16D941861cAABc', calls = [];
  const products = [...Array.from({ length: 150 }, (_, id) => ({ tokenId: String(id) })), { tokenId: '73', nftContract: BASE.DNFT },
    { tokenId: '250', nftContract: other }, { tokenId: '5', nftContract: broken }, { tokenId: 'x' }];
  const nftFor = contract => ({ balanceOfBatch: async (accounts, ids) => {
    if (contract === broken) throw new Error('not ERC-1155');
    calls.push({ contract, accounts, ids });
    return ids.map(id => (id === 73n ? 4n : id === 250n ? 2n : 0n));
  } });
  const { counts, failed } = await readOwnedCounts({ address: me, products, nftFor });
  assert.deepEqual(calls.map(call => [call.contract, call.ids.length]), [[BASE.DNFT, 100], [other, 1], [BASE.DNFT, 50]]);
  assert.ok(calls.every(call => call.accounts.every(account => account === me)));
  assert.equal(counts.size, 151);
  assert.equal(counts.get('73'), 4n);
  assert.equal(counts.get(assetKey(products[151])), 2n);
  assert.equal(counts.get('0'), 0n);
  assert.deepEqual([...failed], [assetKey(products[152])]);
});
test('owned editions retry only the failed collection on the second Base RPC', async () => {
  const pooled = { nftContract: '0x1111111111111111111111111111111111111111', tokenId: '250' };
  const calls = [];
  const nftFor = (contract, provider) => ({ balanceOfBatch: async () => {
    const rpc = new URL(provider._getConnection().url).hostname;
    calls.push([contract, rpc]);
    if (contract === BASE.DNFT) return [4n];
    if (rpc === 'mainnet.base.org') throw new Error('RPC unavailable');
    return [1778n];
  } });
  const { counts, failed } = await readOwnedCounts({ address: ADMIN, products: [{ tokenId: '73' }, pooled], nftFor });
  assert.deepEqual(calls, [[BASE.DNFT, 'mainnet.base.org'], [pooled.nftContract, 'mainnet.base.org'],
    [pooled.nftContract, 'base-rpc.publicnode.com']]);
  assert.equal(counts.get('73'), 4n);
  assert.equal(counts.get(assetKey(pooled)), 1778n);
  assert.equal(failed.size, 0);
});
test('star badges paint the full wallet count even above 999 and beyond safe integers', () => {
  const labels = [];
  const context = {
    save() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, restore() {},
    measureText: text => ({ width: text.length * 22 }),
    fillText(text, x, y, maxWidth) { if (text.startsWith('×')) labels.push([text, maxWidth]); },
  };
  drawOwnedBadge(context, 1778n);
  drawOwnedBadge(context, 9007199254740993n);
  assert.deepEqual(labels, [['×1778', 96], ['×9007199254740993', 96]]);
});
