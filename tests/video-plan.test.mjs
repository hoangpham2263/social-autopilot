// Videos auto flow: scan (mock Shopify site, temp workspace), counting, ordering, routes plan/auto with a FAKE Reelfast client (creates nothing real).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-plan-'));
const { scanBrandProducts, readScan, needsScan, productKey } = await import('../scripts/video-products.mjs');
const { countsByProduct, pickProducts, busyKeys, collectionStats } = await import('../scripts/video-plan.mjs');
const { createVideoRoutes } = await import('../src/video-routes.mjs');
const { readIndex } = await import('../scripts/videos.mjs');

const P = (h, extra = {}) => ({ handle: h, title: h.toUpperCase(), product_type: 't', variants: [{ price: '10', available: true }], images: [{ src: 'i.jpg' }], ...extra });
const ALL = [P('a'), P('b'), P('c'), P('d', { variants: [{ price: '5', available: false }] }), P('e')];
const COLS = { red: ['a', 'b'], blue: ['b', 'c', 'd'] };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const fetchImpl = async (url) => {
  const u = new URL(url), p = u.pathname;
  if (p === '/robots.txt') return new Response('User-agent: *\nAllow: /', { status: 200 });
  if (p === '/products.json') return json({ products: ALL });
  if (p === '/collections.json') return json({ collections: [{ handle: 'red', title: 'Red' }, { handle: 'blue', title: 'Blue' }] });
  const m = /^\/collections\/(\w+)\/products\.json$/.exec(p);
  if (m) return json({ products: COLS[m[1]].map((h) => ({ handle: h })) });
  return new Response('no', { status: 404 });
};
const SITE = 'https://shop.test';
const scanIt = () => scanBrandProducts('tb', { site: SITE, fetchImpl, delayMs: 0, sleep: async () => {} });
const key = (h) => productKey(`${SITE}/products/${h}`);

test('scan maps products to collections, uncollected for the rest', async () => {
  assert.ok(needsScan('tb'));
  const d = await scanIt();
  assert.ok(!needsScan('tb')); assert.equal(readScan('tb').products.length, 5);
  const by = Object.fromEntries(d.products.map((p) => [p.handle, p.collections]));
  assert.deepEqual(by.b, ['red', 'blue']); assert.deepEqual(by.e, ['uncollected']);
  assert.deepEqual(d.collections.map((c) => [c.handle, c.count]), [['red', 2], ['blue', 3], ['uncollected', 1]]);
  assert.equal(d.products.find((p) => p.handle === 'd').available, false);
});

test('productKey normalises query, hash, slash, case, www and collection prefix', () => {
  assert.equal(productKey('HTTPS://WWW.Shop.test/collections/x/products/A/?utm=1#h'), 'https://shop.test/products/a');
});

test('counts: library + store (deduped by RF id), failed ignored', () => {
  const rows = [{ rf_id: 'RF-1', status: 'done', url: `${SITE}/products/a?x=1` }, { rf_id: 'RF-2', status: 'failed', url: `${SITE}/products/b` }, { rf_id: 'RF-3', status: 'running', url: `${SITE}/products/a/` }];
  const items = [{ rf_id: 'RF-1', status: 'done', product_url: `${SITE}/products/a` }, { rf_id: 'RF-9', status: 'running', product_url: `${SITE}/products/c` }, { rf_id: '', status: 'queued', product_url: `${SITE}/products/c` }, { rf_id: 'RF-8', status: 'failed', product_url: `${SITE}/products/e` }];
  const c = countsByProduct({ rows, items });
  assert.equal(c.get(key('a')), 2); assert.equal(c.get(key('b')), undefined); assert.equal(c.get(key('c')), 2); assert.equal(c.get(key('e')), undefined);
});

test('pick: lowest count first, stable ties, skips unavailable and queued, no upper limit', async () => {
  const scan = readScan('tb');
  const counts = new Map([[key('a'), 2], [key('b'), 1]]);
  const names = (x) => x.map((y) => y.product.handle).join('');
  assert.equal(names(pickProducts({ scan, counts, count: 3 })), 'ceb'); // c(0) e(0) b(1); d unavailable
  assert.equal(names(pickProducts({ scan, counts, count: 3, busy: new Set([key('c')]) })), 'ebe');
  assert.deepEqual(pickProducts({ scan, counts, count: 2 }).map((x) => x.videos), [0, 0]);
  const many = pickProducts({ scan, counts, count: 50 }); assert.equal(many.length, 50);
  assert.equal(pickProducts({ scan, counts, collection: 'red', count: 2 }).map((x) => x.product.handle).join(''), 'ba');
  const st = collectionStats({ scan, counts, busy: new Set() }); assert.deepEqual(st.find((x) => x.handle === 'all'), { handle: 'all', title: 'All products', products: 4, without_video: 2 });
});

test('routes: plan and auto create through the fake client only', async () => {
  const created = []; let n = 0;
  const fake = {
    async listVideos() { return { rows: [{ rf_id: 'RF-1', status: 'done', url: `${SITE}/products/a` }, { rf_id: 'RF-2', status: 'done', url: `${SITE}/products/a` }, { rf_id: 'RF-3', status: 'done', url: `${SITE}/products/c` }] }; },
    async createVideo({ url }) { created.push(url); return { ok: true, rfId: `RF-${100 + ++n}`, video: { rf_id: `RF-${100 + n}`, url, status: 'running', progress: 1 } }; },
    async getVideo(id) { return { rf_id: id, status: 'running', progress: 5 }; },
  };
  const routes = createVideoRoutes({ root: process.cwd(), discovered: () => ({ brands: [{ id: 'tb', brand: 'TB', website: SITE }] }), rf: fake, pollMs: 1e9, scanOpts: { fetchImpl, delayMs: 0, sleep: async () => {} } });
  const call = async (method, path, data) => {
    let out, pend; const api = (res, fn) => { pend = Promise.resolve().then(fn).then((v) => { out = v; }, (e) => { out = { error: e.message }; }); };
    await routes.handle(path.split('?')[0], { method, url: path, headers: {} }, {}, { api, body: async () => data || {}, send: () => {}, get: (k) => new URL('http://x' + path).searchParams.get(k) || '' });
    await pend; return out;
  };
  const plan = await call('GET', '/api/videos/plan?brand=tb&collection=all&count=3');
  assert.deepEqual(plan.picks.map((x) => [x.title, x.videos]), [['B', 0], ['E', 0], ['B', 1]]);
  const cols = await call('GET', '/api/videos/collections?brand=tb'); assert.equal(cols.collections[0].without_video, 2);
  const bad = await call('POST', '/api/videos/auto', { brand: 'tb', count: 0, style: '' }); assert.match(bad.error, /How many/);
  (await import('node:fs')).writeFileSync((await import('node:path')).join(process.env.SA_WORKSPACE, 'settings.json'), JSON.stringify({ threads: 1 })); // the ONE Threads setting
  const r = await call('POST', '/api/videos/auto', { brand: 'tb', collection: 'all', count: 3, style: 'gift' });
  assert.equal(r.count, 3); assert.equal(created.length, 1); // concurrency 1: one started, two queued
  assert.deepEqual(readIndex().items.map((x) => x.product_title).sort(), ['B', 'B', 'E']);
  const again = await call('GET', '/api/videos/plan?brand=tb&count=1'); assert.equal(again.picks[0].title, 'C'); // B and E are busy now; C (1 video) is lower than A (2)
  routes.stop();
});

test('assignStyles: only the ticked styles are used (best fit among them, rotation inside them); one ticked = all use it; a hand-set style still wins', async () => {
  const { assignStyles } = await import('../scripts/video-plan.mjs');
  const ranks = Array.from({ length: 6 }, () => [['lifestyle', 3], ['story', 1]]); // every product fits lifestyle best
  const some = assignStyles(6, [], 'b', ranks, [], ['story', 'gift']);
  assert.ok(some.every((s) => ['story', 'gift'].includes(s)), 'unticked lifestyle is never used even though it fits best: ' + some);
  assert.ok(some.every((s, i) => i === 0 || s !== some[i - 1]), 'no back to back');
  assert.deepEqual(assignStyles(3, [], 'b', ranks, [], ['detail']), ['detail', 'detail', 'detail']);
  assert.equal(assignStyles(2, [], 'b', ranks, ['ugc', ''], ['story'])[0], 'ugc', 'the product\'s own choice wins over the picker');
});

test('fixed_styles in config/video-auto-rules.json locks the allowed styles for every brand and refuses changes', async () => {
  const { readAllowedStyles, setAllowedStyles, fixedStyles } = await import('../scripts/video-prefs.mjs');
  const { STYLE_IDS } = await import('../scripts/video-plan.mjs');
  const fx = fixedStyles(STYLE_IDS);
  if (!fx.length) return; // picker mode: nothing is fixed
  assert.deepEqual(readAllowedStyles('any-brand', STYLE_IDS), fx);
  assert.deepEqual(readAllowedStyles('another', STYLE_IDS), fx, 'same list for every brand');
  assert.throws(() => setAllowedStyles('any-brand', ['ugc'], STYLE_IDS), /fixed in config\/video-auto-rules\.json/);
});

test('brand mode reelfast_default: only the brand / collection notes are composed (empty by default), no core, no style', async () => {
  const { composeNotes, composeParts } = await import('../scripts/video-notes.mjs');
  const p = { title: 'Unicorn Neon Sign', type: 'Neon', collections: ['kids'] };
  assert.equal(composeNotes({ product: p, brandNotes: { mode: 'reelfast_default', default: '', collections: {} }, style: 'lifestyle' }), '');
  const t = composeNotes({ product: p, collections: [], brandNotes: { mode: 'reelfast_default', default: 'Warm.', collections: { kids: 'Kids room.' } } });
  assert.equal(t, 'Warm. Kids room.');
  assert.ok(composeParts({ product: p, brandNotes: { mode: 'core', default: '' }, style: '' }).length > 3, 'core mode is unchanged');
});
