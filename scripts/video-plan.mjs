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
export function pickProducts({ scan, counts, busy = new Set(), collection = "", count = 1, skipUnavailable = true }) {
  const order = new Map((scan?.collections || []).map((c, i) => [c.handle, i]));
  let list = (scan?.products || []).map((p, i) => ({ p, i, c: Math.min(9999, ...p.collections.map((h) => order.get(h) ?? 9999)) }));
  if (collection && collection !== "all") list = list.filter((x) => x.p.collections.includes(collection));
  list = list.filter((x) => !(skipUnavailable && x.p.available === false) && !busy.has(x.p.key));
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

// "Auto (varied)": the styles of the next n videos, deterministic. The 7 styles are ordered by how often this brand used them (least first, ties in list order)
// and handed out in that order, round and round: really varied, never the same style twice in a row.
export const STYLE_IDS = ["ugc", "unbox", "lifestyle", "problem", "gift", "detail", "story"];
export function assignStyles(n, items = [], brand = "") {
  const used = new Map(STYLE_IDS.map((s) => [s, 0]));
  for (const it of items) if (it.brand === brand && used.has(it.style)) used.set(it.style, used.get(it.style) + 1);
  const order = STYLE_IDS.map((s, i) => ({ s, i })).sort((a, b) => used.get(a.s) - used.get(b.s) || a.i - b.i).map((x) => x.s);
  return Array.from({ length: Math.max(0, n) }, (_, i) => order[i % order.length]);
}
