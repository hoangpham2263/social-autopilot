// Per-product choices the user made by hand (Style / Voice of one product), per brand: workspace/videos/<brand>/product-prefs.json { <product url>: { style?, voice? } }.
// Kept apart from the scan and the prepared notes, so a rescan or a notes refresh never loses them. Missing field = automatic.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { workspace } from "./lib.mjs";
const file = (brand) => join(workspace, "videos", String(brand).replace(/[^a-zA-Z0-9._-]/g, "_"), "product-prefs.json");
export function readPrefs(brand) { try { return JSON.parse(readFileSync(file(brand), "utf8")); } catch { return {}; } }
// patch: { style?, voice?, reset? }: a field set to "" (or reset) goes back to automatic
export function setPref(brand, url, patch = {}) {
  const all = readPrefs(brand), cur = { ...(all[url] || {}) };
  if (patch.reset) { delete cur.style; delete cur.voice; }
  for (const k of ["style", "voice"]) if (k in patch) { if (patch[k]) cur[k] = String(patch[k]); else delete cur[k]; }
  if (Object.keys(cur).length) all[url] = cur; else delete all[url];
  const f = file(brand); mkdirSync(dirname(f), { recursive: true }); const tmp = f + ".tmp"; writeFileSync(tmp, JSON.stringify(all)); renameSync(tmp, f);
  return all[url] || {};
}
