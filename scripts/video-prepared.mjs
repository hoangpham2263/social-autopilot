// Notes prepared ahead for every scanned product, so the Create tab and the preview READ them instead of composing on click.
// workspace/videos/<brand>/prepared.json { fp, at, notes: { <product key>: text } }: composeNotes with the brand's default Voice and no style (the style tone is added when a
// style is assigned, see assignStyles). `fp` fingerprints every input (the scan, the standard template file, the brand's video notes incl. voice); when any of them
// changed the file is stale and is rebuilt on the next read (a cheap recompute, the shop is NOT scanned again). Styles for the next-up picks are never stored:
// the rotation is recomputed at read time from the current videos, so it always follows what was created or deleted.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { workspace } from "./lib.mjs";
import { composeNotes, rules } from "./video-notes.mjs";
import { styleRanking } from "./video-plan.mjs";
const CFG = join(dirname(fileURLToPath(import.meta.url)), "..", "config"), STD = join(CFG, "video-notes-standard.json"), RULES = join(CFG, "video-auto-rules.json");
const file = (brand) => join(workspace, "videos", String(brand).replace(/[^a-zA-Z0-9._-]/g, "_"), "prepared.json");
const read = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
export function fingerprint(scan, brandNotes) {
  let std = ""; for (const f of [STD, RULES]) { try { std += readFileSync(f, "utf8"); } catch { /* missing: composeNotes will say so */ } }
  return createHash("sha1").update(String(scan?.updated || "")).update(String(scan?.products?.length || 0)).update(std).update(JSON.stringify(brandNotes || {})).digest("hex");
}
// Modified time of the two standard files: "which standard were the notes built with".
const stdAt = () => new Date(Math.max(...[STD, RULES].map((f) => { try { return statSync(f).mtimeMs; } catch { return 0; } }))).toISOString();
// The scan's "Scan products" button calls this: always rebuilt with the CURRENT template, rules, brand + collection notes (the fingerprint cache is ignored).
// Per-product choices (product-prefs.json) live elsewhere and are not touched.
export const rebuild = (brand, scan, brandNotes) => prepared(brand, scan, brandNotes, true);
export function preparedInfo(brand) { const c = read(file(brand)); return c ? { at: c.at, std_at: c.std_at || "" } : null; }
// -> { notes: { key: text }, ranks: { key: [[style, score]] }, rebuilt: bool }. The fingerprint check is only the fallback for the paths that do not scan.
export function prepared(brand, scan, brandNotes, force = false) {
  const fp = fingerprint(scan, brandNotes), f = file(brand), cur = read(f);
  if (!force && cur && cur.fp === fp) return { notes: cur.notes, ranks: cur.ranks || {}, at: cur.at, rebuilt: false };
  const notes = {}, ranks = {}, titles = new Map((scan?.collections || []).map((c) => [c.handle, c.title])), rl = rules();
  for (const p of scan?.products || []) {
    notes[p.key] = composeNotes({ product: p, collections: scan.collections || [], brandNotes, voice: "", style: "" });
    const r = styleRanking(p, (p.collections || []).map((h) => titles.get(h) || h), rl); if (r.length) ranks[p.key] = r; // style suggestion chosen at scan time (sparse)
  }
  const out = { fp, at: new Date().toISOString(), std_at: stdAt(), notes, ranks };
  mkdirSync(dirname(f), { recursive: true }); const tmp = f + ".tmp"; writeFileSync(tmp, JSON.stringify(out)); renameSync(tmp, f);
  return { notes, ranks, at: out.at, rebuilt: true };
}
