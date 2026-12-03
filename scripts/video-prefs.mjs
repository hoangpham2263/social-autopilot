// Per-product choices the user made by hand (Style / Voice of one product), per brand: workspace/videos/<brand>/product-prefs.json { <product url>: { style?, voice? } }.
// Kept apart from the scan and the prepared notes, so a rescan or a notes refresh never loses them. Missing field = automatic.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { workspace } from "./lib.mjs";
import { rules } from "./video-notes.mjs";
const file = (brand) => join(workspace, "videos", String(brand).replace(/[^a-zA-Z0-9._-]/g, "_"), "product-prefs.json");
export function readPrefs(brand) { try { return JSON.parse(readFileSync(file(brand), "utf8")); } catch { return {}; } }
// patch: { style?, voice?, reset?, skip? }: a field set to "" (or reset) goes back to automatic; skip = {reason, at, item} (set by the worker when a product is given up) or null/"" to clear
export function setPref(brand, url, patch = {}) {
  const all = readPrefs(brand), cur = { ...(all[url] || {}) };
  if (patch.reset) { delete cur.style; delete cur.voice; }
  for (const k of ["style", "voice"]) if (k in patch) { if (patch[k]) cur[k] = String(patch[k]); else delete cur[k]; }
  if ("skip" in patch) { if (patch.skip && typeof patch.skip === "object") cur.skip = { reason: String(patch.skip.reason || ""), at: patch.skip.at || new Date().toISOString(), ...(patch.skip.item ? { item: String(patch.skip.item) } : {}) }; else delete cur.skip; }
  if (Object.keys(cur).length) all[url] = cur; else delete all[url];
  const f = file(brand); mkdirSync(dirname(f), { recursive: true }); const tmp = f + ".tmp"; writeFileSync(tmp, JSON.stringify(all)); renameSync(tmp, f);
  return all[url] || {};
}
// Products given up recently (skip mark younger than days): the picker leaves them out. -> Set of product urls.
export const SKIP_DAYS = 7;
export function skippedUrls(brand, days = SKIP_DAYS, now = Date.now()) {
  const out = new Set(); for (const [url, v] of Object.entries(readPrefs(brand))) if (v?.skip && now - Date.parse(v.skip.at || 0) < days * 86400000) out.add(url);
  return out;
}

// Styles the user ticked in the Create tab picker (per brand): workspace/videos/<brand>/style-pref.json { allowed: [style ids] }. Missing / empty = all.
const styleFile = (brand) => join(workspace, "videos", String(brand).replace(/[^a-zA-Z0-9._-]/g, "_"), "style-pref.json");
// config/video-auto-rules.json fixed_styles = the ONE list for every brand (the picker is locked); empty / missing = per-brand picker.
export const fixedStyles = (all = []) => { try { return (rules().fixed_styles || []).filter((s) => all.includes(s)); } catch { return []; } };
export function readAllowedStyles(brand, all = []) { const fx = fixedStyles(all); if (fx.length) return fx; try { const a = JSON.parse(readFileSync(styleFile(brand), "utf8")).allowed; const ok = Array.isArray(a) ? a.filter((s) => all.includes(s)) : []; return ok.length ? ok : all; } catch { return all; } }
export function setAllowedStyles(brand, allowed, all = []) {
  if (fixedStyles(all).length) throw new Error("Styles are fixed in config/video-auto-rules.json.");
  const ok = (Array.isArray(allowed) ? allowed : []).filter((s) => all.includes(s)); if (!ok.length) throw new Error("At least one style must stay ticked.");
  const f = styleFile(brand); mkdirSync(dirname(f), { recursive: true }); const tmp = f + ".tmp"; writeFileSync(tmp, JSON.stringify({ allowed: ok })); renameSync(tmp, f); return ok;
}
