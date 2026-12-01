// The crawl of the "Scan latest" button: plain HTTP GETs of ONE brand's own public website (no login, no cookies, no forms, no JavaScript).
// Polite: robots.txt is read first and its Disallow rules for "*" are obeyed, a pause between requests, a cap on pages, one request at a time.
// Output: snapshots under workspace/skills-drafts/<id>/<ts>/crawl/ (pages as .html + extracted .txt, crawl.json, facts.json, products.json, social-posts.json).
// Nothing here writes into skills/ and nothing is sent anywhere. fetchImpl and sleep are injectable (tests run on a local server).
import fs from 'node:fs';
import path from 'node:path';

export const UA = 'social-autopilot-skill-scan/1.0 (read-only brand site scan)';
export const PARTS = ['products', 'store', 'voice'];
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (u) => (new URL(u).pathname.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 60) || 'home');

// robots.txt: the Disallow/Allow rules of the "*" group (and of our own token), longest match wins.
export function parseRobots(text) {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'disallow' || k === 'allow')) cur.rules.push({ allow: k === 'allow', path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => UA.toLowerCase().startsWith(a) || a === 'social-autopilot-skill-scan'));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  return (pathname) => {
    let best = null;
    for (const r of rules) {
      if (!r.path) continue;
      const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
      if (re.test(pathname) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
    }
    return !best || best.allow;
  };
}

export function createCrawler({ site, fetchImpl = fetch, delayMs = 800, maxPages = 25, timeoutMs = 15000, sleep = sleepReal, log = () => {} } = {}) {
  const origin = new URL(site).origin;
  let allowed = () => true, robotsInfo = { fetched: false, status: 0 }, count = 0, last = 0;
  const pages = [], skipped = [];
  async function raw(url, { count: counted = true } = {}) {
    const u = new URL(url, origin);
    if (u.origin !== origin) { skipped.push({ url: u.href, why: 'other origin' }); return null; }
    if (!allowed(u.pathname)) { skipped.push({ url: u.href, why: 'robots.txt' }); return null; }
    if (counted && count >= maxPages) { skipped.push({ url: u.href, why: 'page cap' }); return null; }
    const wait = delayMs - (Date.now() - last); if (wait > 0) await sleep(wait);
    last = Date.now(); if (counted) count++;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(u.href, { headers: { 'user-agent': UA, accept: 'text/html,application/json,application/xml;q=0.9,*/*;q=0.5' }, redirect: 'follow', signal: ctl.signal });
      const text = await res.text();
      log(`GET ${u.pathname} ${res.status}`);
      return { url: u.href, status: res.status, ok: res.ok, text: text.slice(0, 2_000_000), type: res.headers?.get?.('content-type') || '' };
    } catch (e) { skipped.push({ url: u.href, why: 'error: ' + (e.name === 'AbortError' ? 'timeout' : e.message) }); return null; } finally { clearTimeout(timer); }
  }
  return {
    origin, pages, skipped, count: () => count,
    async init() { const r = await raw('/robots.txt', { count: false }); robotsInfo = { fetched: !!r, status: r?.status || 0 }; if (r?.ok) allowed = parseRobots(r.text); return robotsInfo; },
    get: raw,
    robots: () => robotsInfo,
    async page(url) { const r = await raw(url); if (r) pages.push({ url: r.url, status: r.status, bytes: r.text.length }); return r; },
  };
}

// ----- HTML helpers (regex only: snapshots, not a browser) -----
export const decode = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
export function textOf(html) {
  return decode(String(html).replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|br)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const meta = (html, name) => decode((new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i').exec(html) || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, 'i').exec(html) || [])[1] || '');
export const titleOf = (html) => decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
export const linksOf = (html, base) => [...new Set([...String(html).matchAll(/<a\s[^>]*href=["']([^"'#]+)["']/gi)].map((m) => { try { return new URL(decode(m[1]), base).href; } catch { return ''; } }).filter(Boolean))];
const SOCIAL = { facebook: /facebook\.com/i, instagram: /instagram\.com/i, pinterest: /pinterest\./i, youtube: /youtube\.com|youtu\.be/i, tiktok: /tiktok\.com/i, x: /(?:^|\.)(?:twitter|x)\.com/i, linkedin: /linkedin\.com/i };
export function socialLinks(html, base) {
  const out = {};
  for (const href of linksOf(html, base)) { let h; try { h = new URL(href); } catch { continue; } for (const [n, re] of Object.entries(SOCIAL)) if (re.test(h.hostname) && !out[n] && h.pathname.length > 1 && !/\/(sharer|share|intent|dialog)/i.test(h.pathname)) out[n] = href.split('?')[0]; }
  return out;
}
export const contactsOf = (html) => ({
  emails: [...new Set([...String(html).matchAll(/[\w.+-]+@[\w-]+\.[\w.-]+/g)].map((m) => m[0].toLowerCase()).filter((e) => !/\.(png|jpe?g|webp|gif|svg|css|js)$/.test(e) && !/sentry|example\./.test(e)))].slice(0, 5),
  phones: [...new Set([...String(html).matchAll(/href=["']tel:([^"']+)["']/gi)].map((m) => decode(m[1]).trim()))].slice(0, 3),
});
export function jsonLd(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { out.push(JSON.parse(m[1])); } catch {} }
  return out.slice(0, 6);
}
const KEYWORDS = /about|our-story|story|shipping|deliver|return|refund|exchange|polic|terms|privacy|contact|faq|help|warranty|custom/i;
export const interestingLinks = (links, origin) => links.filter((l) => { try { const u = new URL(l); return u.origin === origin && KEYWORDS.test(u.pathname) && !/\.(png|jpe?g|webp|pdf|zip)$/i.test(u.pathname) && !/\/(products|collections|cart|account|search|blogs)\//i.test(u.pathname); } catch { return false; } });

// ----- products: Shopify /products.json (public, paged), else the sitemap's product URLs -----
// A store that rate-limits (HTTP 429/503) is asked again after a pause, not read as "no products".
async function getPatient(c, url, waits, sleep) {
  let r = await c.get(url, { count: false });
  for (const w of waits) { if (!r || (r.status !== 429 && r.status !== 503)) break; await sleep(w); r = await c.get(url, { count: false }); }
  return r;
}
export async function crawlProducts(c, { maxApiPages = 8, retryWaits = [20000, 65000, 65000], sleep = sleepReal } = {}) {
  const products = [];
  let source = '';
  for (let page = 1; page <= maxApiPages; page++) {
    const r = await getPatient(c, `/products.json?limit=250&page=${page}`, retryWaits, sleep);
    if (!r || !r.ok) { if (page === 1) source = ''; break; }
    let j; try { j = JSON.parse(r.text); } catch { break; }
    const batch = j.products || [];
    source = 'shopify';
    for (const p of batch) {
      const prices = (p.variants || []).map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n > 0);
      products.push({ handle: p.handle, title: p.title, type: p.product_type || '', url: `${c.origin}/products/${p.handle}`, price_from: prices.length ? Math.min(...prices) : null, price_to: prices.length ? Math.max(...prices) : null, available: (p.variants || []).some((v) => v.available !== false), image: p.images?.[0]?.src || '', tags: Array.isArray(p.tags) ? p.tags.slice(0, 12) : String(p.tags || '').split(/,\s*/).filter(Boolean).slice(0, 12) });
    }
    if (batch.length < 250) break;
  }
  const collections = [];
  if (source === 'shopify') {
    for (let page = 1; page <= 3; page++) {
      const r = await c.get(`/collections.json?limit=250&page=${page}`, { count: false });
      if (!r?.ok) break; let j; try { j = JSON.parse(r.text); } catch { break; }
      for (const x of j.collections || []) collections.push({ handle: x.handle, title: x.title, url: `${c.origin}/collections/${x.handle}`, products_count: x.products_count ?? null });
      if ((j.collections || []).length < 250) break;
    }
  } else {
    // Not Shopify: product URLs from the sitemap (title/price from JSON-LD of each page would be many requests: capped by maxPages).
    const locs = (t) => [...String(t).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1]));
    const sm = await c.get('/sitemap.xml', { count: false });
    let urls = sm?.ok ? locs(sm.text) : [];
    // a sitemap index lists child sitemaps: read the ones about products
    for (const child of urls.filter((x) => /sitemap.*\.xml/i.test(x) && /product/i.test(x)).slice(0, 5)) { const u = new URL(child); const cr = await getPatient(c, u.pathname + u.search, retryWaits, sleep); if (cr?.ok) urls = urls.concat(locs(cr.text)); }
    for (const u of urls.filter((x) => /\/products?\//i.test(x)).slice(0, 200)) products.push({ handle: new URL(u).pathname.split('/').filter(Boolean).pop(), title: '', type: '', url: u, price_from: null, price_to: null, available: null, image: '', tags: [] });
    if (products.length) source = 'sitemap';
  }
  return { source, products, collections };
}

// ----- the voice inputs that need no network: the brand's own recent posts (the tool's register) -----
export function ownPosts(postsRoot, { max = 20 } = {}) {
  let cat = { posts: [] };
  try { cat = JSON.parse(fs.readFileSync(path.join(postsRoot, 'catalog.json'), 'utf8')); } catch {}
  const posts = (cat.posts || []).slice(-max).reverse(), caps = [], tags = {};
  for (const p of posts) {
    const name = p.captions?.en || Object.values(p.captions || {})[0]; if (!name || !p.folder) continue;
    let text = ''; try { text = fs.readFileSync(path.join(postsRoot, p.folder, name), 'utf8'); } catch { continue; }
    caps.push({ id: p.id, status: p.status || '', text: text.slice(0, 1200) });
    for (const m of text.matchAll(/#[\p{L}\p{N}_]+/gu)) tags[m[0]] = (tags[m[0]] || 0) + 1;
  }
  return { posts: caps, hashtags: Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag, n]) => ({ tag, n })) };
}

// The whole crawl for the parts asked. Returns { facts, pages, products?, voice?, robots, skipped, count }. Writes the snapshots when outDir is given.
export async function scanSite({ site, parts = PARTS, outDir = '', postsRoot = '', fetchImpl, delayMs, maxPages, sleep, log } = {}) {
  const c = createCrawler({ site, fetchImpl, delayMs, maxPages, sleep, log });
  const result = { site: c.origin, started: new Date().toISOString(), parts, robots: await c.init() };
  const save = (rel, data) => { if (!outDir) return; const f = path.join(outDir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'); };
  const wantText = parts.includes('store') || parts.includes('voice');
  if (parts.includes('products')) {
    const p = await crawlProducts(c);
    result.products = { source: p.source, products: p.products.length, collections: p.collections.length };
    result.feed = { updated: new Date().toISOString().slice(0, 10), site: c.origin + '/', source: p.source, products: p.products, collections: p.collections };
    save('crawl/products.json', result.feed);
  }
  if (wantText) {
    const home = await c.page(c.origin + '/');
    const facts = { title: '', description: '', og_site_name: '', socials: {}, ...(home ? {} : { error: 'home page not readable' }) };
    const fetched = [];
    if (home?.ok) {
      Object.assign(facts, { title: titleOf(home.text), description: meta(home.text, 'description') || meta(home.text, 'og:description'), og_site_name: meta(home.text, 'og:site_name'), socials: socialLinks(home.text, home.url), ...contactsOf(home.text), jsonld: jsonLd(home.text).map((x) => JSON.stringify(x).slice(0, 1500)) });
      save('crawl/pages/home.html', home.text.slice(0, 500_000)); save('crawl/pages/home.txt', textOf(home.text).slice(0, 20_000)); fetched.push({ url: home.url, file: 'pages/home.txt' });
      let want = interestingLinks(linksOf(home.text, home.url), c.origin);
      // The usual Shopify policy pages are tried too (a 404 costs one request).
      if (parts.includes('store')) want = [...want, ...['/policies/shipping-policy', '/policies/refund-policy', '/policies/privacy-policy', '/policies/terms-of-service', '/pages/contact', '/pages/about-us'].map((p) => c.origin + p)];
      for (const u of [...new Set(want.map((x) => x.split('?')[0]))]) {
        if (c.count() >= (maxPages || 25)) break;
        const r = await c.page(u);
        if (r?.ok) { const f = 'pages/' + slug(r.url); save(`crawl/${f}.html`, r.text.slice(0, 500_000)); save(`crawl/${f}.txt`, textOf(r.text).slice(0, 20_000)); fetched.push({ url: r.url, file: f + '.txt' }); Object.assign(facts.socials, { ...socialLinks(r.text, r.url), ...facts.socials }); }
      }
    }
    result.facts = facts; result.fetched = fetched;
    save('crawl/facts.json', facts);
  }
  if (parts.includes('voice') && postsRoot) { result.voice = ownPosts(postsRoot); save('crawl/social-posts.json', result.voice); }
  result.pages = c.pages; result.skipped = c.skipped; result.requests = c.count(); result.finished = new Date().toISOString();
  save('crawl/crawl.json', { ...result, feed: undefined });
  return result;
}
