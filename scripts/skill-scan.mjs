// The crawl of the "Scan latest" button: plain HTTP GETs of ONE brand's own public website (no login, no cookies, no forms, no JavaScript).
// Polite: robots.txt is read first and its Disallow rules for "*" are obeyed, a pause between requests, a cap on pages, one request at a time.
// Output: snapshots under workspace/skills-drafts/<id>/<ts>/crawl/ (pages as .html + extracted .txt, crawl.json, facts.json, products.json, social-posts.json).
// Nothing here writes into skills/ and nothing is sent anywhere. fetchImpl and sleep are injectable (tests run on a local server).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const UA = 'social-autopilot-skill-scan/1.0 (read-only brand site scan)';
export const PARTS = ['products', 'store', 'voice'];
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (u) => (new URL(u).pathname.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 60) || 'home');

// robots.txt: the Disallow/Allow rules of the "*" group (and of our own token), longest match wins.
export function parseRobots(text) {
  const groups = [], sitemaps = []; let cur = null, lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'sitemap') { sitemaps.push(v); continue; }
    if (k === 'user-agent') { if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'disallow' || k === 'allow')) cur.rules.push({ allow: k === 'allow', path: v });
    if (cur && k === 'crawl-delay' && Number.isFinite(Number(v))) cur.delay = Number(v);
  }
  const mine = groups.filter((g) => g.agents.some((a) => UA.toLowerCase().startsWith(a) || a === 'social-autopilot-skill-scan'));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  const grp = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const fn = (pathname) => {
    let best = null;
    for (const r of rules) {
      if (!r.path) continue;
      const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
      if (re.test(pathname) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
    }
    return !best || best.allow;
  };
  fn.crawlDelay = Math.max(0, ...grp.map((g) => g.delay || 0)); fn.sitemaps = sitemaps;
  return fn;
}

export function createCrawler({ site, fetchImpl = fetch, delayMs = 800, maxPages = 30, timeoutMs = 15000, sleep = sleepReal, log = () => {} } = {}) {
  const origin = new URL(site).origin;
  let allowed = () => true, robotsInfo = { fetched: false, status: 0 }, count = 0, all = 0, last = 0, sitemapsListed = [];
  const hardCap = maxPages + 15, xml = new Map(); // hardCap: pages + the structured reads (sitemaps, JSON), retries included
  const pages = [], skipped = [];
  async function raw(url, { count: counted = true } = {}) {
    const u = new URL(url, origin);
    if (u.origin !== origin) { skipped.push({ url: u.href, why: 'other origin' }); return null; }
    if (!allowed(u.pathname)) { skipped.push({ url: u.href, why: 'robots.txt' }); return null; }
    if (counted && count >= maxPages) { skipped.push({ url: u.href, why: 'page cap' }); return null; }
    if (all >= hardCap) { skipped.push({ url: u.href, why: 'request cap' }); return null; }
    const isXml = /.xml(.gz)?$/i.test(u.pathname); if (isXml && xml.has(u.href)) return xml.get(u.href);
    const wait = delayMs - (Date.now() - last); if (wait > 0) await sleep(wait);
    last = Date.now(); all++; if (counted) count++;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(u.href, { headers: { 'user-agent': UA, accept: 'text/html,application/json,application/xml;q=0.9,*/*;q=0.5' }, redirect: 'follow', signal: ctl.signal });
      let text;
      if (/.gz$/i.test(u.pathname) && res.ok) { const buf = Buffer.from(await res.arrayBuffer()); try { text = zlib.gunzipSync(buf).toString('utf8'); } catch { text = buf.toString('utf8'); } } else text = await res.text();
      log(`GET ${u.pathname} ${res.status}`);
      const out = { url: u.href, status: res.status, ok: res.ok, text: text.slice(0, 5_000_000), type: res.headers?.get?.('content-type') || '', retryAfter: Number(res.headers?.get?.('retry-after')) || 0 };
      if (isXml && res.ok) xml.set(u.href, out);
      return out;
    } catch (e) { skipped.push({ url: u.href, why: 'error: ' + (e.name === 'AbortError' ? 'timeout' : e.message) }); return null; } finally { clearTimeout(timer); }
  }
  return {
    origin, pages, skipped, count: () => count, total: () => all, hardCap,
    // a 429 lengthens the gap for the rest of the crawl; a robots Crawl-delay (at most 10 s) sets the floor
    bump() { delayMs = Math.min(5000, Math.max(delayMs * 2, 1500)); },
    delay: () => delayMs, sitemaps: () => sitemapsListed,
    async init() { const r = await raw('/robots.txt', { count: false }); robotsInfo = { fetched: !!r, status: r?.status || 0 }; if (r?.ok) { allowed = parseRobots(r.text); delayMs = Math.max(delayMs, Math.min(10000, allowed.crawlDelay * 1000)); sitemapsListed = allowed.sitemaps; robotsInfo.crawl_delay = allowed.crawlDelay || 0; } return robotsInfo; },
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
const limited = (r) => !!r && (r.status === 429 || r.status === 503);
// Waits as long as the site asks (Retry-After, at most 2 min, never less than the listed wait), up to waits.length more tries.
export async function retryLimited(c, r, url, waits, sleep = sleepReal) {
  for (const w of waits) { if (!limited(r)) break; c.bump?.(); await sleep(Math.min(120000, Math.max(w, (r.retryAfter || 0) * 1000))); r = await c.get(url, { count: false }); }
  return r;
}
async function getPatient(c, url, waits, sleep) { return retryLimited(c, await c.get(url, { count: false }), url, waits, sleep); }
export async function crawlProducts(c, { maxApiPages = 8, retryWaits = [20000, 65000, 65000], sleep = sleepReal } = {}) {
  const products = [], details = [];
  let source = '';
  for (let page = 1; page <= maxApiPages; page++) {
    const r = await getPatient(c, `/products.json?limit=250&page=${page}`, retryWaits, sleep);
    if (!r || !r.ok) { if (page === 1) source = ''; break; }
    let j; try { j = JSON.parse(r.text); } catch { break; }
    const batch = j.products || [];
    source = 'shopify';
    for (const p of batch) {
      const prices = (p.variants || []).map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n > 0);
      details.push({ handle: p.handle, title: p.title, type: p.product_type || '', vendor: p.vendor || '', tags: Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(/,s*/).filter(Boolean), description: textOf(p.body_html || '').slice(0, 1500), options: (p.options || []).map((o) => ({ name: o.name, values: (o.values || []).slice(0, 12) })), variants: (p.variants || []).length, images: (p.images || []).length });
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
  return { source, products, collections, details };
}

// ----- the voice inputs that need no network: the brand's own recent posts (the tool's register) -----
export function ownPosts(postsRoot, { max = 20 } = {}) {
  let cat = { posts: [] };
  try { cat = JSON.parse(fs.readFileSync(path.join(postsRoot, 'catalog.json'), 'utf8')); } catch {}
  const posts = (cat.posts || []).slice(-max).reverse(), caps = [], tags = {};
  for (const p of posts) {
    const name = p.captions?.en || Object.values(p.captions || {})[0]; if (!name || !p.folder) continue;
    let text = ''; try { text = fs.readFileSync(path.join(postsRoot, p.folder, name), 'utf8'); } catch { continue; }
    caps.push({ id: p.id, source: 'tool-register', origin: /^social-autopilot(\s|$)/.test(String(p.source || '')) ? 'tool' : 'human', status: p.status || '', text: text.slice(0, 1200) });
    for (const m of text.matchAll(/#[\p{L}\p{N}_]+/gu)) tags[m[0]] = (tags[m[0]] || 0) + 1;
  }
  return { posts: caps, hashtags: Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag, n]) => ({ tag, n })) };
}

// ----- page kinds, sitemaps (the primary discovery), main text -----
const STATIC_FIRST = /about|story|our-|faq|help|shipping|deliver|return|refund|exchange|polic|terms|contact|custom|size|care|material|how-|warranty|privacy/i;
export function kindOf(href, origin) {
  let u; try { u = new URL(href); } catch { return ''; }
  if (u.origin !== origin) return '';
  const p = u.pathname.replace(/\/+$/, '') || '/';
  if (p === '/' || /\.(png|jpe?g|webp|gif|svg|pdf|zip|css|js|xml|gz|json|mp4|ico)$/i.test(p)) return '';
  if (/^\/(cart|checkout|account|customer|search|apps|admin|orders|cdn|tools|a\/)/i.test(p)) return '';
  if (/^\/collections\/[^/]+\/products\//i.test(p)) return '';
  if (/^\/products?\//i.test(p)) return 'product';
  if (/^\/(collections?|categor(?:y|ies)|shop-by)(\/[^/]+)?$/i.test(p)) return 'collection';
  if (/\/tagged\/|\/tag\//i.test(p)) return '';
  if (/^\/blogs\/[^/]+$/i.test(p) || /^\/(blog|news|journal|articles?|stories|posts?)$/i.test(p)) return 'blog';
  if (/^\/blogs\/[^/]+\/[^/]+/i.test(p) || /^\/(blog|news|journal|articles?|stories|posts?)\/.+/i.test(p)) return 'article';
  return 'page';
}
const normUrl = (h) => { try { const u = new URL(h); u.hash = ''; u.search = ''; u.pathname = u.pathname.replace(/\/+$/, '') || '/'; return u.href; } catch { return ''; } };

// Sitemaps first: robots.txt "Sitemap:" lines + /sitemap.xml, index files followed recursively (also .xml.gz), every URL sorted into a kind.
export async function discoverSitemaps(c, { maxFiles = 12, maxDepth = 3, sleep = sleepReal, waits = [20000, 65000, 65000] } = {}) {
  const roots = [...new Set([...c.sitemaps(), c.origin + '/sitemap.xml'].map((x) => { try { return new URL(x, c.origin).href; } catch { return ''; } }).filter(Boolean))];
  const seen = new Set(), files = [], entries = new Map();
  const queue = roots.map((url) => ({ url, depth: 0 }));
  while (queue.length && files.length < maxFiles) {
    const { url, depth } = queue.shift(); if (seen.has(url)) continue; seen.add(url);
    const u = new URL(url); if (u.origin !== c.origin) { files.push({ url, status: 0, why: 'other origin' }); continue; }
    const r = await getPatient(c, u.pathname + u.search, waits, sleep);
    if (!r?.ok) { files.push({ url, status: r?.status || 0, why: r ? 'HTTP ' + r.status : 'not readable' }); continue; }
    const blocks = [...r.text.matchAll(/<(url|sitemap)>([\s\S]*?)<\/\1>/g)].map((m) => ({ tag: m[1], loc: decode((/<loc>\s*([^<]+?)\s*<\/loc>/.exec(m[2]) || [])[1] || ''), lastmod: (/<lastmod>\s*([^<]+?)\s*<\/lastmod>/.exec(m[2]) || [])[1] || '' }));
    const index = blocks.some((b) => b.tag === 'sitemap');
    files.push({ url, status: r.status, type: index ? 'index' : 'urlset', urls: blocks.length });
    for (const b of blocks) {
      if (!b.loc) continue;
      if (b.tag === 'sitemap') { if (depth < maxDepth) queue.push({ url: b.loc, depth: depth + 1 }); }
      else { const k = kindOf(b.loc, c.origin), n = normUrl(b.loc); if (k && n && !entries.has(n)) entries.set(n, { url: n, kind: k, lastmod: b.lastmod }); }
    }
  }
  for (const q of queue) files.push({ url: q.url, status: 0, why: 'file cap' });
  const counts = {}, urls = {};
  for (const e of entries.values()) { counts[e.kind] = (counts[e.kind] || 0) + 1; (urls[e.kind] ||= []).push({ url: e.url, lastmod: e.lastmod }); }
  return { files, counts, urls, found: entries.size > 0 };
}

const stripChrome = (h) => String(h).replace(/<(nav|header|footer|aside|form|button)[\s\S]*?<\/\1>/gi, ' ');
// The content part of a page (article / main), falling back to the whole body.
export function mainText(html) {
  const pick = (tag) => [...String(html).matchAll(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, 'gi'))].map((x) => textOf(stripChrome(x[0]))).sort((a, b) => b.length - a.length)[0] || '';
  const a = pick('article'), m = pick('main');
  const best = a.length >= 300 ? a : m.length >= 200 ? m : '';
  return best || textOf(stripChrome(html));
}
const metaAll = (html, name) => [...String(html).matchAll(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'gi'))].map((m) => decode(m[1]));
export function articleInfo(html) {
  const ld = jsonLd(html).flatMap((x) => (Array.isArray(x['@graph']) ? x['@graph'] : [x]));
  const art = ld.find((x) => /Article|BlogPosting|NewsArticle/i.test([].concat(x['@type'] || []).join(',')));
  const kw = art?.keywords ? (Array.isArray(art.keywords) ? art.keywords : String(art.keywords).split(/,\s*/)) : [];
  const tags = [...new Set([...metaAll(html, 'article:tag'), ...kw, ...[...String(html).matchAll(/<a[^>]+href=["'][^"']*\/tagged\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => textOf(m[1]))].filter(Boolean))].slice(0, 12);
  const h1 = textOf((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [])[1] || '');
  const author = art?.author?.name || (Array.isArray(art?.author) ? art.author[0]?.name : '') || meta(html, 'author') || '';
  return { title: art?.headline || h1 || meta(html, 'og:title') || titleOf(html), date: art?.datePublished || meta(html, 'article:published_time') || (/<time[^>]+datetime=["']([^"']+)["']/i.exec(html) || [])[1] || '', tags, author: String(author) };
}
export function productInfo(html) {
  const ld = jsonLd(html).flatMap((x) => (Array.isArray(x['@graph']) ? x['@graph'] : [x]));
  const pr = ld.find((x) => /Product/i.test([].concat(x['@type'] || []).join(',')));
  if (!pr) return null;
  const offers = [].concat(pr.offers?.offers || pr.offers || []);
  return { name: pr.name, description: String(pr.description || '').slice(0, 1500), material: pr.material || '', sku: pr.sku || '', brand: pr.brand?.name || '', price: offers.map((o) => o.price).filter(Boolean).slice(0, 6), currency: offers[0]?.priceCurrency || '', rating: pr.aggregateRating ? { value: pr.aggregateRating.ratingValue, count: pr.aggregateRating.reviewCount || pr.aggregateRating.ratingCount } : null };
}
const TOPICS = { shipping: /\bship|deliver|dispatch|processing time|transit|tracking/i, returns: /\breturn|refund|exchange|money.back|cancel/i, payment: /payment|paypal|visa|mastercard|klarna|afterpay|apple pay|credit card|tax|duties/i, production: /handmade|made to order|production time|lead time|turnaround|personali[sz]|custom/i };
export function mentions(texts) {
  const out = {};
  for (const [url, text] of texts) for (const sent of String(text).split(/(?<=[.!?])\s+|\n+/)) {
    const t = sent.trim(); if (t.length < 25 || t.length > 320) continue;
    for (const [k, re] of Object.entries(TOPICS)) if (re.test(t)) { const a = (out[k] ||= []); if (a.length < 8 && !a.some((x) => x.text === t)) a.push({ text: t, url }); }
  }
  return out;
}
// Social links in JSON-LD sameAs (a source next to the footer links).
export const sameAsOf = (html) => jsonLd(html).flatMap((x) => (Array.isArray(x['@graph']) ? x['@graph'] : [x])).flatMap((x) => [].concat(x.sameAs || [])).filter((u) => typeof u === 'string');

// ----- socials: public pages only, each host's robots.txt obeyed, no login, never past a wall. A reason is recorded, nothing is worked around. -----
const LOGIN_WALL = /log\s?in|sign\s?in|checkpoint|đăng nhập|not available|isn't available|unusual activity/i;
export async function readSocials({ urls, fetchImpl, delayMs = 800, sleep = sleepReal, max = 7 } = {}) {
  const out = [];
  for (const [network, url] of Object.entries(urls || {}).slice(0, max)) {
    const rec = { source: 'public-page', network, url, status: 'not readable', reason: '' };
    try {
      const c = createCrawler({ site: url, fetchImpl, delayMs, maxPages: 2, sleep });
      await c.init();
      const u = new URL(url), r = await c.get(u.pathname + u.search, { count: false });
      if (!r) { const w = c.skipped.at(-1)?.why || 'no answer'; rec.reason = w === 'robots.txt' ? 'blocked by robots.txt' : 'not reachable (' + w + ')'; }
      else if (!r.ok) rec.reason = 'HTTP ' + r.status;
      else {
        const title = meta(r.text, 'og:title') || titleOf(r.text), desc = meta(r.text, 'og:description') || meta(r.text, 'description');
        if (/\/(login|checkpoint|accounts\/login)/i.test(new URL(r.url).pathname) || (LOGIN_WALL.test(title) && !desc)) rec.reason = 'login wall';
        else if (!title && !desc) rec.reason = 'no public text (rendered by JavaScript)';
        else Object.assign(rec, { status: 'ok', title, description: desc.slice(0, 600), hashtags: [...new Set((desc.match(/#[\p{L}\p{N}_]+/gu) || []))].slice(0, 10), text: textOf(r.text).slice(0, 1500) });
      }
    } catch (e) { rec.reason = 'error: ' + e.message; }
    out.push(rec);
  }
  return out;
}

// The whole crawl for the parts asked. Returns { facts, pages, products?, voice?, robots, skipped, count }. Writes the snapshots when outDir is given.
// STYLE scan, not a full crawl (the tool's own rules are shared; a brand differs by its style). The sitemap only PICKS samples, nothing is downloaded in bulk:
// home, About/story (2), FAQ/policy (2), the blog index + the newest articles (6), product descriptions (from /products.json, free; product pages only when that is missing), then the social profiles.
export async function scanSite({ site, parts = PARTS, outDir = '', postsRoot = '', socialUrls = {}, fetchImpl, delayMs, maxPages, sleep = sleepReal, log, progress = () => {}, maxStatic = 4, maxArticles = 6, maxCollections = 0, maxProductPages = 8 } = {}) {
  const c = createCrawler({ site, fetchImpl, delayMs, maxPages, sleep, log });
  const cap = maxPages || 30;
  const result = { site: c.origin, started: new Date().toISOString(), parts, robots: await c.init() };
  const save = (rel, data) => { if (!outDir) return; const f = path.join(outDir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'); };
  const wantText = parts.includes('store') || parts.includes('voice');
  const snaps = { pages: [], blog: [], collections: [], products: [] }, used = new Set(), texts = [], notScanned = {};
  let done = 0, planned = 0, limitedRun = 0, stopped = '';
  const why = (w) => w.replace(/^error: .*/, 'error');
  const crawlJson = (status) => save('crawl/crawl.json', { ...result, feed: undefined, status, requests: c.count(), total_requests: c.total(), request_cap: cap, delay_ms: c.delay(), stopped, counts: Object.fromEntries(Object.entries(snaps).map(([k, v]) => [k, v.length])), skipped_by_reason: c.skipped.reduce((m, x) => { m[why(x.why)] = (m[why(x.why)] || 0) + 1; return m; }, {}), not_scanned: notScanned, pages: c.pages, skipped: c.skipped });
  const name = (u) => { let s = slug(u); if (used.has(s)) s += '-' + [...u].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36); used.add(s); return s; };
  // One page, politely: a 429/503 is waited out (Retry-After), the gap grows, and three in a row end the crawl.
  async function fetchPage(u) {
    if (stopped) { c.skipped.push({ url: u, why: 'crawl stopped: ' + stopped }); return null; }
    const pth = new URL(u).pathname + new URL(u).search;
    let r = await c.page(u);
    if (limited(r)) r = await retryLimited(c, r, pth, [20000, 65000], sleep);
    if (limited(r)) { c.skipped.push({ url: u, why: 'rate limited (HTTP ' + r.status + ')' }); if (++limitedRun >= 3) stopped = 'rate limited 3 times in a row'; return null; }
    limitedRun = 0; done++; progress(`Reading website: ${done}/${Math.max(done, Math.min(planned, cap))} pages`);
    if (r && !r.ok) c.skipped.push({ url: u, why: 'HTTP ' + r.status });
    return r?.ok ? r : null;
  }
  let p = null;
  if (parts.includes('products')) {
    progress('Reading the product list…');
    p = await crawlProducts(c, { sleep });
    result.products = { source: p.source, products: p.products.length, collections: p.collections.length };
    result.feed = { updated: new Date().toISOString().slice(0, 10), site: c.origin + '/', source: p.source, products: p.products, collections: p.collections };
    save('crawl/products.json', result.feed);
    const types = {}, sample = [];
    for (const d of p.details || []) { const t = d.type || 'untyped'; types[t] = (types[t] || 0) + 1; if (types[t] <= 3 && sample.length < 12) sample.push(d); }
    if (sample.length) save('crawl/product-details.json', { note: 'descriptions of up to 3 products per product type, 12 at most (from /products.json)', total_products: (p.details || []).length, sample });
  }
  if (wantText) {
    const home = await fetchPage(c.origin + '/');
    const facts = { title: '', description: '', og_site_name: '', socials: {}, ...(home ? {} : { error: 'home page not readable' }) };
    const fetched = [];
    if (home) {
      Object.assign(facts, { title: titleOf(home.text), description: meta(home.text, 'description') || meta(home.text, 'og:description'), og_site_name: meta(home.text, 'og:site_name'), socials: socialLinks(home.text, home.url), ...contactsOf(home.text), jsonld: jsonLd(home.text).map((x) => JSON.stringify(x).slice(0, 1500)) });
      for (const [n, v] of Object.entries(socialLinks(sameAsOf(home.text).map((h) => `<a href="${h}">`).join(''), home.url))) facts.socials[n] ||= v;
      save('crawl/pages/home.html', home.text.slice(0, 500_000)); save('crawl/pages/home.txt', textOf(home.text).slice(0, 20_000)); fetched.push({ url: home.url, file: 'pages/home.txt' }); texts.push([home.url, textOf(home.text)]); used.add('home');
      progress('Reading the sitemaps…');
      const sm = await discoverSitemaps(c, { sleep });
      const nav = linksOf(home.text, home.url).map((l) => ({ url: normUrl(l), kind: kindOf(l, c.origin) })).filter((x) => x.kind && x.url);
      const byKind = (k) => { const m = new Map(); for (const e of sm.urls[k] || []) m.set(normUrl(e.url), e); for (const n of nav.filter((x) => x.kind === k)) if (!m.has(n.url)) m.set(n.url, { url: n.url, lastmod: '' }); return [...m.values()]; };
      const seen = new Set([normUrl(c.origin + '/')]);
      const take = (list, n) => { const out = []; for (const e of list) { const u = normUrl(e.url); if (!u || seen.has(u)) continue; if (out.length >= n) break; seen.add(u); out.push(u); } return out; };
      const pagesAll = byKind('page').map((e) => e.url), path_ = (u) => new URL(u).pathname;
      const g1 = pagesAll.filter((u) => /about|story|our-/i.test(path_(u))), g2 = pagesAll.filter((u) => /faq|help/i.test(path_(u))), g3 = pagesAll.filter((u) => /shipping|deliver|return|refund|polic/i.test(path_(u)));
      const statics = take([...(g1.length ? g1.slice(0, 2) : ['/pages/about-us']), ...g2.slice(0, 1), ...g3.slice(0, 2), '/policies/shipping-policy', '/policies/refund-policy'].map((x) => ({ url: x.startsWith('http') ? x : c.origin + x })), maxStatic);
      const blogs = take(byKind('blog'), 1);
      const articlesAll = byKind('article').sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)));
      const articles = take(articlesAll, maxArticles);
      planned = 1 + statics.length + blogs.length + articles.length;
      const dirs = { article: 'blog', collection: 'collections', product: 'products' };
      const write = (kind, r, body, head = '') => { const f = `${dirs[kind]}/${name(r.url)}.txt`; save(`crawl/${f}`, `URL: ${r.url}\n${head}\n${body}`); return f; };
      progress(`Reading website: ${done}/${Math.min(planned, cap)} pages`);
      // 1. static pages
      for (const u of statics) {
        const r = await fetchPage(u); if (!r) continue;
        const f = 'pages/' + name(r.url), t = mainText(r.text);
        save(`crawl/${f}.html`, r.text.slice(0, 500_000)); save(`crawl/${f}.txt`, (t.length > 100 ? t : textOf(r.text)).slice(0, 20_000));
        fetched.push({ url: r.url, file: f + '.txt' }); snaps.pages.push({ url: r.url, file: f + '.txt', title: titleOf(r.text) }); texts.push([r.url, t]);
        Object.assign(facts.socials, { ...socialLinks(r.text, r.url), ...facts.socials });
      }
      crawlJson('running');
      // 2. blog: the index pages (they may list more articles), then the newest articles
      if (parts.includes('voice')) {
        const idx = [];
        for (const u of blogs) { const r = await fetchPage(u); if (!r) continue; idx.push({ url: r.url, title: titleOf(r.text) }); for (const l of linksOf(r.text, r.url)) { const n = normUrl(l); if (kindOf(l, c.origin) === 'article' && !seen.has(n) && articles.length < maxArticles) { seen.add(n); articles.push(n); planned++; } } }
        const arts = [];
        for (const u of articles) {
          const r = await fetchPage(u); if (!r) continue;
          const info = articleInfo(r.text), body = mainText(r.text).slice(0, 12_000);
          const f = write('article', r, body, `Title: ${info.title}\nDate: ${info.date}\nAuthor: ${info.author}\nTags: ${info.tags.join(', ')}\n`);
          arts.push({ url: r.url, file: f, ...info, words: body.split(/\s+/).length }); snaps.blog.push(arts.at(-1));
        }
        arts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        save('crawl/blog/index.json', { indexes: idx, in_sitemap: articlesAll.length, fetched: arts.length, articles: arts });
                crawlJson('running');
      }
      // 3. product descriptions: /products.json already gave several; product pages are opened only when it did not (not Shopify)
      if (parts.includes('products') && !(p?.details || []).length) {
        const pick = [...new Set((p?.products.length ? p.products.map((x) => x.url) : byKind('product').map((e) => e.url)).map(normUrl))];
        const step = Math.max(1, Math.floor(pick.length / maxProductPages));
        for (const u of pick.filter((_, i) => i % step === 0).slice(0, maxProductPages)) {
          const r = await fetchPage(u); if (!r) continue;
          const info = productInfo(r.text);
          const f = write('product', r, mainText(r.text).slice(0, 6000), `Title: ${info?.name || titleOf(r.text)}
JSON-LD: ${info ? JSON.stringify(info) : 'none'}
`);
          snaps.products.push({ url: r.url, file: f, title: info?.name || titleOf(r.text), json_ld: !!info });
        }
      }
      result.sitemap = { files: sm.files.length, counts: sm.counts };
      save('crawl/sitemap.json', { origin: c.origin, files: sm.files, counts: sm.counts, note: 'the sitemap only picked the samples; the URL lists are not kept' });
      facts.sitemap_counts = sm.counts; facts.mentions = mentions(texts);
    }
    result.facts = facts; result.fetched = fetched;
    save('crawl/facts.json', facts);
  }
  if (parts.includes('voice')) {
    progress('Reading the brand social profiles (public pages only)…');
    const urls = { ...(result.facts?.socials || {}), ...socialUrls };
    const external = Object.keys(urls).length ? await readSocials({ urls, fetchImpl, sleep, delayMs: c.delay() }) : [];
    const own = postsRoot ? ownPosts(postsRoot) : { posts: [], hashtags: [] };
    result.voice = { ...own, external, readable_sources: external.filter((x) => x.status === 'ok').length, note: 'posts[] = the tool register (origin tool = written by this tool, human = written by hand); external[] = public profile pages, each ok or not readable with the reason. Metricool posts: read by the agent (see the prompt).' };
    save('crawl/social-posts.json', result.voice);
  }
  result.pages = c.pages; result.skipped = c.skipped; result.requests = c.count(); result.finished = new Date().toISOString();
  crawlJson(stopped ? 'stopped' : 'done');
  return result;
}
