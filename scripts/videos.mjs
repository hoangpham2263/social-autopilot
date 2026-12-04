// The Videos STORE. ONE job: data on disk, no network, no polling. Called by src/video-worker.mjs, src/video-routes.mjs.
// Reelfast product videos: own data, separate from posts. workspace/videos/<brand|adhoc>/<RF-id>/{meta.json, video.mp4}. Nothing here touches workspace/posts, the register or Metricool.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { workspace } from "./lib.mjs";

export const STYLE_LABELS = [["", "Auto (varied)"], ["ugc", "UGC"], ["unbox", "Unbox"], ["lifestyle", "Lifestyle"], ["problem", "Problem, then solution"], ["gift", "Gift moment"], ["detail", "Close-up detail"], ["story", "Short story"]];
export const videosDir = () => join(workspace, "videos");
const indexFile = () => join(videosDir(), "index.json");
const safe = (s) => String(s || "adhoc").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "adhoc";
export const videoDir = (brand, rf) => join(videosDir(), safe(brand || "adhoc"), safe(rf));

const write = (file, data) => { mkdirSync(dirname(file), { recursive: true }); const t = file + ".tmp"; writeFileSync(t, JSON.stringify(data, null, 2)); renameSync(t, file); };
export function readIndex() {
  let d = {};
  try { d = JSON.parse(readFileSync(indexFile(), "utf8")); } catch {}
  return { settings: { concurrency: 3, ...(d.settings || {}) }, state: d.state && typeof d.state === "object" ? d.state : {}, items: Array.isArray(d.items) ? d.items : [] }; // state: worker memory (stuck_accounts)
}
export const saveIndex = (idx) => write(indexFile(), idx);
// item: { id, brand, product_url, product_title, style, notes, rf_id, status: queued|running|done|failed, progress, eta_min, stage, created, finished, duration_s, file, error }
export const newItem = ({ brand, product_url, product_title = "", style = "", notes = "" }) => ({ id: "q-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), brand: brand || "adhoc", product_url, product_title, style, notes, rf_id: "", status: "queued", progress: 0, eta_min: null, stage: "", created: new Date().toISOString(), finished: "", duration_s: 0, file: "", error: "" });
// Saves the item in the index and (once it has an RF id) its meta.json.
// A dropped item (removeItem) is remembered in state.dropped: an in-flight worker pass that still holds the item can NOT save it back (it would reappear).
export const isDropped = (idx, id) => (idx.state.dropped || []).some((d) => d.id === id);
export function saveItem(it) {
  const idx = readIndex(); if (isDropped(idx, it.id)) return it;
  const i = idx.items.findIndex((x) => x.id === it.id);
  if (i >= 0 && idx.items[i].dropped && !it.dropped) { it.dropped = true; it.dropped_at = idx.items[i].dropped_at; } // a stale copy held by a worker pass never un-drops (restoreItems does that)
  if (i < 0) idx.items.unshift(it); else idx.items[i] = it;
  saveIndex(idx);
  if (it.rf_id) { try { write(join(videoDir(it.brand, it.rf_id), "meta.json"), it); } catch {} }
  return it;
}
export function removeItem(id) {
  const idx = readIndex(); const it = idx.items.find((x) => x.id === id); if (!it) return false;
  idx.items = idx.items.filter((x) => x.id !== id);
  (idx.state.dropped ||= []).push({ id, rf_id: it.rf_id || "", at: new Date().toISOString() }); idx.state.dropped = idx.state.dropped.slice(-500); // the Reelfast job stays claimed: never re-imported by its link
  const b = it.batch && idx.state.batches?.[it.batch]; if (b && it.status !== "failed" && b.target > 0) b.target -= 1; // a USER drop shrinks the batch: no replacement is queued for it
  saveIndex(idx);
  if (it.rf_id) rmSync(videoDir(it.brand, it.rf_id), { recursive: true, force: true });
  return true;
}
// SOFT drop: the item leaves the review tabs (flag `dropped`), the local file stays; the worker ignores it. Restore brings it back, removeItem deletes it for good.
export function softDrop(id) {
  const idx = readIndex(), it = idx.items.find((x) => x.id === id); if (!it) return false; if (it.dropped) return true;
  it.dropped = true; it.dropped_at = new Date().toISOString();
  const b = it.batch && idx.state.batches?.[it.batch]; if (b && it.status !== "failed" && b.target > 0) b.target -= 1; // a USER drop shrinks the batch: no replacement
  saveIndex(idx); return true;
}
export function restoreItems(ids = []) {
  const idx = readIndex(); let n = 0;
  for (const it of idx.items) if (ids.includes(it.id) && it.dropped) { delete it.dropped; delete it.dropped_at; n++; const b = it.batch && idx.state.batches?.[it.batch]; if (b && it.status !== "failed") b.target += 1; }
  if (n) saveIndex(idx); return n;
}
export const videoFile = (it) => (it.rf_id ? join(videoDir(it.brand, it.rf_id), "video.mp4") : "");
export const hasFile = (it) => { const f = videoFile(it); return !!f && existsSync(f); };

// Products of a brand skill (skills/brands/<id>/sources/website-products.json): [{title, type, url}].
export function brandProducts(root, id) {
  if (!/^[a-z0-9-]+$/i.test(id || "")) return [];
  try {
    const j = JSON.parse(readFileSync(join(root, "skills", "brands", id, "sources", "website-products.json"), "utf8"));
    const site = String(j.site || "").replace(/\/+$/, "");
    return (j.products || []).filter((p) => p.handle && site).map((p) => ({ title: p.title || p.handle, type: p.type || "", url: `${site}/products/${p.handle}` }));
  } catch { return []; }
}

// The brand's website: from the brand list (Settings) else the site of its skill product file (read only).
export function brandSite(root, id, listed = "") {
  if (listed) return listed;
  if (!/^[a-z0-9-]+$/i.test(id || "")) return "";
  try { return String(JSON.parse(readFileSync(join(root, "skills", "brands", id, "sources", "website-products.json"), "utf8")).site || "").replace(/\/+$/, ""); } catch { return ""; }
}

// Reelfast connection (workspace/secrets/reelfast.json {base,password}); the password is never returned.
const RF_BASE = "http://192.168.9.137:8792", RF_PASSWORD = "24682468";
const rfFile = () => join(workspace, "secrets", "reelfast.json");
const rfRead = () => { try { return JSON.parse(readFileSync(rfFile(), "utf8")) || {}; } catch { return {}; } };
export const rfSettings = () => { const c = rfRead(); return { base: String(c.base || RF_BASE).replace(/\/+$/, ""), has_password: !existsSync(rfFile()) || !!c.password }; };
export function saveRfSettings(b) {
  const cur = rfRead(), next = { ...cur, base: cur.base || RF_BASE, password: cur.password || RF_PASSWORD };
  if (b.reelfast_base !== undefined && String(b.reelfast_base).trim() !== "") {
    const u = String(b.reelfast_base).trim();
    if (!/^https?:\/\/[^\s/]+[^\s]*$/i.test(u)) throw new Error("The Reelfast address must start with http:// or https://.");
    next.base = u.replace(/\/+$/, "");
  }
  if (b.reelfast_password !== undefined && String(b.reelfast_password) !== "") {
    const p = String(b.reelfast_password);
    if (p.length > 200) throw new Error("The password is too long (200 characters at most).");
    next.password = p;
  }
  mkdirSync(dirname(rfFile()), { recursive: true });
  const tmp = rfFile() + ".tmp"; writeFileSync(tmp, JSON.stringify(next, null, 2)); renameSync(tmp, rfFile());
}

