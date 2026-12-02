// Which products get the next videos. ONE job: pure functions (no disk, no network): count videos per product and pick the products
// with the FEWEST videos first. Inputs are plain data (scan, Reelfast library rows, SA store items). Called by src/video-routes.mjs, scripts/reelfast-cli.mjs.
import { productKey } from "./video-products.mjs";

const live = (s) => s === "done" || s === "running" || s === "queued" || s === "pending";

// key -> number of videos. Library rows (any status except failed) plus SA store items the library does not show yet; one RF id counts once; failed never counts.
export function countsByProduct({ rows = [], items = [] } = {}) {
  const counts = new Map(), seen = new Set(), add = (url) => { const k = productKey(url); if (k) counts.set(k, (counts.get(k) || 0) + 1); };
  for (const r of rows) { if (r.rf_id) { if (seen.has(r.rf_id)) continue; seen.add(r.rf_id); } if (live(r.status)) add(r.url); }
  for (const it of items) { if (it.rf_id) { if (seen.has(it.rf_id)) continue; seen.add(it.rf_id); } if (live(it.status)) add(it.product_url); }
  return counts;
}

// Keys of products SA is making right now (queued / running in the store): not picked again.
export const busyKeys = (items = []) => new Set(items.filter((x) => x.status === "queued" || x.status === "running").map((x) => productKey(x.product_url)));

// [{product, videos}] fewest videos first; ties by collection order, then scan order. count has no upper limit: a product can come again
// (after one pick it counts one more), so the lowest total always goes next.
// skip = product urls given up recently (scripts/video-prefs.mjs skippedUrls): left out like busy ones.
export function pickProducts({ scan, counts, busy = new Set(), skip = new Set(), collection = "", count = 1, skipUnavailable = true }) {
  const order = new Map((scan?.collections || []).map((c, i) => [c.handle, i]));
  let list = (scan?.products || []).map((p, i) => ({ p, i, c: Math.min(9999, ...p.collections.map((h) => order.get(h) ?? 9999)) }));
  if (collection && collection !== "all") list = list.filter((x) => x.p.collections.includes(collection));
  list = list.filter((x) => !(skipUnavailable && x.p.available === false) && !busy.has(x.p.key) && !skip.has(x.p.url));
  const n = Math.max(0, Math.floor(Number(count)) || 0), extra = new Map(), out = [];
  if (!list.length) return out;
  for (let k = 0; k < n; k++) {
    let best = null, bv = 0;
    for (const x of list) { const v = (counts.get(x.p.key) || 0) + (extra.get(x.p.key) || 0); if (!best || v < bv || (v === bv && (x.c < best.c || (x.c === best.c && x.i < best.i)))) { best = x; bv = v; } }
    out.push({ product: best.p, videos: bv }); extra.set(best.p.key, (extra.get(best.p.key) || 0) + 1);
  }
  return out;
}

// Collections for the dropdown: products, and how many of them have no video yet (available ones only).
export function collectionStats({ scan, counts, busy = new Set() }) {
  const all = (scan?.products || []).filter((p) => p.available !== false);
  const stat = (title, handle, ps) => ({ handle, title, products: ps.length, without_video: ps.filter((p) => !(counts.get(p.key) || 0) && !busy.has(p.key)).length });
  return [stat("All products", "all", all), ...(scan?.collections || []).map((c) => stat(c.title, c.handle, all.filter((p) => p.collections.includes(c.handle))))];
}

export const STYLE_IDS = ["ugc", "unbox", "lifestyle", "problem", "gift", "detail", "story"];
// Keyword score of every style for one product (title + type + collection names): [[style, hits], ...] best first, only styles with a hit. Rules: config/video-auto-rules.json.
export function styleRanking(product, collectionTitles = [], rules = {}) {
  const hay = ` ${[product?.title, product?.type, ...collectionTitles].join(" ").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const out = [];
  for (const [s, words] of Object.entries(rules.style_keywords || {})) { const n = (words || []).filter((w) => hay.includes(` ${String(w).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`)).length; if (n) out.push([s, n]); }
  return out.sort((a, b) => b[1] - a[1] || STYLE_IDS.indexOf(a[0]) - STYLE_IDS.indexOf(b[0]));
}
// The styles of the next n videos, deterministic. Each pick takes the style with the best (keyword score x 1.5 - times already used by this brand or earlier in the batch),
// never the same as the previous one (unless only one style is allowed); ties in list order. ranks[i] = styleRanking of pick i; fixed[i] = a style set by hand for that product (kept, and counted as used).
export function assignStyles(n, items = [], brand = "", ranks = [], fixed = [], allowed = []) {
  const pool = STYLE_IDS.filter((s) => !allowed.length || allowed.includes(s)); // only the ticked styles may be picked (a hand-set style in `fixed` still wins)
  const used = new Map(STYLE_IDS.map((s) => [s, 0]));
  for (const it of items) if (it.brand === brand && used.has(it.style)) used.set(it.style, used.get(it.style) + 1);
  const out = []; let prev = "";
  for (let i = 0; i < Math.max(0, n); i++) {
    let s = fixed[i];
    if (!s) {
      const hit = new Map((ranks[i] || []).map(([k, v]) => [k, v]));
      let best = null, bv = 0;
      for (const k of pool) { if (k === prev && pool.length > 1) continue; const v = (hit.get(k) || 0) * 1.5 - used.get(k); if (best === null || v > bv) { best = k; bv = v; } }
      s = best;
    }
    out.push(s); used.set(s, (used.get(s) || 0) + 1); prev = s;
  }
  return out;
}
