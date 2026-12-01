// The style scan (scripts/skill-scan.mjs) on a mocked site: sitemap index -> samples, 429 patience, blog capture, small request cap, socials read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import * as S from '../scripts/skill-scan.mjs';

const O = 'https://shop.test';
const art = (n) => `<html><head><title>Post ${n}</title><meta property="article:published_time" content="2026-11-0${n}"><meta property="article:tag" content="care"></head><body><nav>menu</nav><article><h1>Post ${n}</h1><p>${'We love slow, honest making. '.repeat(15)}</p></article></body></html>`;
const xml = (locs, index = false) => { const tag = index ? 'sitemap' : 'url', root = index ? 'sitemapindex' : 'urlset'; return `<?xml version="1.0"?><${root}>${locs.map(([l, m]) => `<${tag}><loc>${l}</loc>${m ? `<lastmod>${m}</lastmod>` : ''}</${tag}>`).join('')}</${root}>`; };
function site({ limitProducts = 0 } = {}) {
  const hits = []; let pj = 0;
  const res = (body, status = 200, headers = {}) => ({ status, ok: status < 400, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (Buffer.isBuffer(body) ? '' : String(body)), arrayBuffer: async () => (Buffer.isBuffer(body) ? body : Buffer.from(String(body))) });
  const fetchImpl = async (url) => {
    const p = new URL(url).pathname; hits.push(p);
    if (p === '/robots.txt') return res('User-agent: *\nDisallow: /private\nSitemap: ' + O + '/sitemap.xml\n');
    if (p === '/sitemap.xml') return res(xml([[O + '/sitemap_pages.xml'], [O + '/sitemap_articles.xml.gz'], [O + '/sitemap_blogs.xml']], true));
    if (p === '/sitemap_pages.xml') return res(xml([[O + '/pages/about-us'], [O + '/pages/faq'], [O + '/pages/a-1'], [O + '/pages/a-2']]));
    if (p === '/sitemap_articles.xml.gz') return res(zlib.gzipSync(xml(Array.from({ length: 9 }, (_, i) => [O + `/blogs/news/p${i + 1}`, `2026-11-0${i + 1}`]))));
    if (p === '/sitemap_blogs.xml') return res(xml([[O + '/blogs/news']]));
    if (p === '/products.json') { if (limitProducts && pj++ < limitProducts) return res('', 429, { 'retry-after': '60' }); return res(JSON.stringify({ products: [{ handle: 'a', title: 'A', product_type: 'sign', body_html: '<p>Hand painted oak.</p>', variants: [{ price: '10' }], images: [], tags: 'x' }] })); }
    if (p === '/collections.json') return res(JSON.stringify({ collections: [] }));
    if (p === '/') return res('<html><head><title>Shop</title></head><body><a href="/pages/about-us">About</a></body></html>');
    if (p === '/blogs/news') return res('<html><body><a href="/blogs/news/p9">x</a></body></html>');
    if (/^\/blogs\/news\/p\d$/.test(p)) return res(art(p.slice(-1)));
    if (/^\/pages\//.test(p)) return res(`<html><title>${p}</title><body><main>${'Our story, told plainly. '.repeat(20)} Shipping takes 5 days.</main></body></html>`);
    return res('', 404);
  };
  return { fetchImpl, hits };
}

test('sitemap index (incl. .xml.gz) only picks samples: About/FAQ, the newest articles, a small request cap', async () => {
  const { fetchImpl, hits } = site(); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
  const r = await S.scanSite({ site: O, parts: ['products', 'voice', 'store'], outDir: out, fetchImpl, delayMs: 1, sleep: async () => {} });
  assert.ok(r.requests <= 30, 'cap ' + r.requests);
  const idx = JSON.parse(fs.readFileSync(path.join(out, 'crawl/blog/index.json'), 'utf8'));
  assert.equal(idx.in_sitemap, 9); assert.equal(idx.fetched, 6);
  assert.ok(idx.articles[0].date >= idx.articles.at(-1).date); assert.deepEqual(idx.articles[0].tags, ['care']);
  const txt = fs.readFileSync(path.join(out, 'crawl', idx.articles[0].file), 'utf8');
  assert.match(txt, /^URL: .*\nTitle: Post/); assert.ok(!/menu/.test(txt), 'the article text, not the menu');
  assert.ok(hits.includes('/pages/about-us') && hits.includes('/pages/faq'));
  assert.ok(!hits.includes('/pages/a-1'), 'no bulk download of pages');
  const sm = JSON.parse(fs.readFileSync(path.join(out, 'crawl/sitemap.json'), 'utf8'));
  assert.equal(sm.counts.article, 9); assert.equal(sm.urls, undefined);
  assert.ok(fs.existsSync(path.join(out, 'crawl/product-details.json')));
  const cj = JSON.parse(fs.readFileSync(path.join(out, 'crawl/crawl.json'), 'utf8')); assert.equal(cj.status, 'done'); assert.equal(cj.counts.blog, 6);
});

test('429 with Retry-After: waits at least that long, slows down, then reads the products', async () => {
  const { fetchImpl } = site({ limitProducts: 1 }); const sleeps = [];
  const c = S.createCrawler({ site: O, fetchImpl, delayMs: 1, sleep: async () => {} }); await c.init();
  const p = await S.crawlProducts(c, { sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(p.products.length, 1); assert.ok(sleeps[0] >= 60000, 'honours retry-after 60'); assert.ok(c.delay() >= 1500, 'the gap grows');
  assert.equal(p.details[0].description, 'Hand painted oak.');
});

test('three 429s in a row end the page crawl (no hammering)', async () => {
  const r = (s, b = '') => ({ status: s, ok: s < 400, headers: { get: () => null }, text: async () => b });
  const fetchImpl = async (url) => { const p = new URL(url).pathname; return p === '/robots.txt' ? r(404) : p === '/' ? r(200, '<html><title>x</title></html>') : r(429); };
  const res = await S.scanSite({ site: O, parts: ['store'], fetchImpl, delayMs: 1, sleep: async () => {} });
  assert.ok(res.requests < 15); assert.ok(res.skipped.some((x) => /rate limited/.test(x.why)));
});

test('socials: public pages only; robots.txt and login walls are reported, never bypassed', async () => {
  const r = (s, b = '') => ({ status: s, ok: s < 400, headers: { get: () => null }, text: async () => b });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes('facebook')) return u.pathname === '/robots.txt' ? r(200, 'User-agent: *\nDisallow: /') : r(200, 'must not be asked');
    if (u.pathname === '/robots.txt') return r(404);
    if (u.hostname.includes('pinterest')) return r(200, '<html><title>Log in</title></html>');
    return r(200, '<html><head><meta property="og:title" content="Shop"><meta property="og:description" content="Made slow #handmade #oak"></head></html>');
  };
  const out = await S.readSocials({ urls: { facebook: 'https://www.facebook.com/shop', pinterest: 'https://www.pinterest.com/shop/', instagram: 'https://www.instagram.com/shop/' }, fetchImpl, delayMs: 1, sleep: async () => {} });
  assert.equal(out[0].status, 'not readable'); assert.match(out[0].reason, /robots/);
  assert.match(out[1].reason, /login wall/);
  assert.equal(out[2].status, 'ok'); assert.deepEqual(out[2].hashtags, ['#handmade', '#oak']);
});

test('robots Crawl-delay and Sitemap lines are read', () => {
  const f = S.parseRobots('User-agent: *\nCrawl-delay: 3\nSitemap: https://a.test/s.xml\n');
  assert.equal(f.crawlDelay, 3); assert.deepEqual(f.sitemaps, ['https://a.test/s.xml']);
});
