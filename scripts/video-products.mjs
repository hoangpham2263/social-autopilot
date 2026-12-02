// The product SCAN for the Videos page. ONE job: read ALL products of a brand's website (grouped by collection) and keep them in
// workspace/videos/<brand>/products.json. Read-only polite HTTP (the crawler of skill-scan.mjs: robots, delay, 429 patience). No Reelfast, no posting.
// Called by: src/video-routes.mjs, scripts/reelfast-cli.mjs. The picking is scripts/video-plan.mjs.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { workspace } from "./lib.mjs";
import { createCrawler, crawlProducts, retryLimited } from "./skill-scan.mjs";

export const UNCOLLECTED = "uncollected";
const safe = (s) => String(s || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
export const productsFile = (brand) => join(workspace, "videos", safe(brand), "products.json");
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

// Same product, same key: lower-case host (no www) + path, no query / hash / trailing slash, a collection prefix dropped (/collections/x/products/y -> /products/y).
export function productKey(url) {
  try {
    const u = new URL(String(url).trim()); const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = decodeURIComponent(u.pathname).toLowerCase().replace(/^\/collections\/[^/]+(?=\/products\/)/, "").replace(/\/+$/, "");
    return `https://${host}${path}`;
  } catch { return ""; }
}

export function readScan(brand) { try { return JSON.parse(readFileSync(productsFile(brand), "utf8")); } catch { return null; } }
export const needsScan = (brand) => !readScan(brand);
function saveScan(brand, data) { const f = productsFile(brand); mkdirSync(dirname(f), { recursive: true }); const t = f + ".tmp"; writeFileSync(t, JSON.stringify(data, null, 2)); renameSync(t, f); }

// Product handles of one Shopify collection: /collections/<h>/products.json, 250 per page, patient on 429.
async function collectionHandles(c, handle, { retryWaits, sleep }) {
  const out = [];
  for (let page = 1; ; page++) { // no page cap: it stops on a short or empty page
    const url = `/collections/${encodeURIComponent(handle)}/products.json?limit=250&page=${page}`;
    const r = await retryLimited(c, await c.get(url, { count: false }), url, retryWaits, sleep);
    if (!r?.ok) { if (page === 1) return null; break; }
    let j; try { j = JSON.parse(r.text); } catch { break; }
    const batch = j.products || []; out.push(...batch.map((p) => p.handle));
    if (batch.length < 250) break;
  }
  return out;
}

export async function scanBrandProducts(brand, { site, fetchImpl, delayMs = 800, sleep = sleepReal, retryWaits = [20000, 65000, 65000], progress = () => {}, now = () => new Date() } = {}) {
  if (!site) throw new Error("This brand has no website address: set it in Settings first.");
  const c = createCrawler({ site, fetchImpl, delayMs, maxPages: 100000, sleep });
  await c.init();
  progress({ phase: "products", done: 0, total: 0, products: 0 });
  const found = await crawlProducts(c, { maxApiPages: Number.MAX_SAFE_INTEGER, retryWaits, sleep });
  if (!found.products.length) throw new Error("No products were found on the website (is it a shop, and is it public?).");
  const byHandle = new Map(found.products.map((p) => [p.handle, { key: productKey(p.url), url: p.url, handle: p.handle, title: p.title || p.handle, type: p.type || "", image: p.image || "", available: p.available, collections: [] }]));
  const collections = [], colList = found.collections.filter((x) => x.handle);
  if (found.source === "shopify") {
    for (let i = 0; i < colList.length; i++) {
      progress({ phase: "collections", done: i, total: colList.length, products: byHandle.size });
      const handles = await collectionHandles(c, colList[i].handle, { retryWaits, sleep });
      if (!handles) continue;
      let n = 0; for (const h of handles) { const p = byHandle.get(h); if (p && !p.collections.includes(colList[i].handle)) { p.collections.push(colList[i].handle); n++; } }
      if (n) collections.push({ handle: colList[i].handle, title: colList[i].title || colList[i].handle, count: n });
    }
  } else {
    // not Shopify: a collection only when the product URL has /collections/<x>/ in its path
    const cnt = new Map();
    for (const p of byHandle.values()) { const m = /\/collections\/([^/]+)\//i.exec(new URL(p.url).pathname); if (m) { const h = m[1].toLowerCase(); p.collections.push(h); cnt.set(h, (cnt.get(h) || 0) + 1); } }
    for (const [h, n] of cnt) collections.push({ handle: h, title: h, count: n });
  }
  const loose = [...byHandle.values()].filter((p) => !p.collections.length);
  for (const p of loose) p.collections.push(UNCOLLECTED);
  if (loose.length) collections.push({ handle: UNCOLLECTED, title: "Uncollected", count: loose.length });
  const data = { updated: now().toISOString(), site: c.origin, source: found.source, collections, products: [...byHandle.values()] };
  saveScan(brand, data);
  progress({ phase: "done", done: colList.length, total: colList.length, products: data.products.length });
  return data;
}

// In-memory state of running scans (one per brand), for GET /api/videos/scan-status.
const states = new Map();
export const scanState = (brand) => states.get(brand) || { running: false, phase: "", done: 0, total: 0, products: 0, error: "" };
export function startScan(brand, opts) {
  if (states.get(brand)?.running) return states.get(brand);
  const st = { running: true, phase: "products", done: 0, total: 0, products: 0, error: "" }; states.set(brand, st);
  scanBrandProducts(brand, { ...opts, progress: (p) => Object.assign(st, p) })
    .then(async () => { // the scan is THE update: everything prepared per product is rebuilt with the current standard (dynamic imports: no import cycle)
      st.phase = "notes";
      const [{ rebuild }, { readBrandOverride }] = await Promise.all([import("./video-prepared.mjs"), import("./lib.mjs")]);
      rebuild(brand, readScan(brand), readBrandOverride(brand).video_notes); st.phase = "done";
    })
    .catch((e) => { st.error = e.message; }).finally(() => { st.running = false; });
  return st;
}
