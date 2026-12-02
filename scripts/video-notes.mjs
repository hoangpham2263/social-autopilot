// The notes of ONE video, built when the video is queued (one composer for Create/auto and Add links), so every video of a batch has its own notes.
// Reelfast has no voice / wardrobe fields: only Notes steers Muse. So every note is a short production brief from ONE editable template,
// config/video-notes-standard.json (voice, goal, wardrobe, product fidelity, scene, avoid, style tone), followed by what is specific:
//   [standard sections, order from the template] with the product facts from the scan after the goal, then [brand default notes] + [collection notes] + [the user's extra text].
// Too long (template "max")? The template's trim_first sections go first; brand / collection / extra notes are never cut (the very end is cut as a last resort).
// Brand defaults live in the brand override (workspace/brands/<id>.json video_notes { default, collections, voice, voice_clause }, see lib.mjs).
// Voice modes: "both" (voiceover + talking to camera, default) | "voiceover" | "none" (no voice clause). voice_clause (brand, optional) replaces the template's voice text.
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
export const VOICE_MODES = ["both", "voiceover", "none"];
const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "config", "video-notes-standard.json");
let cache = null; // re-read when the file changes
export function standard() { const mt = (() => { try { return statSyncMtime(); } catch { return 0; } })(); if (!cache || cache.mt !== mt) cache = { mt, v: JSON.parse(readFileSync(FILE, "utf8")) }; return cache.v; }
const statSyncMtime = () => statSync(FILE).mtimeMs;
const t = (x) => String(x ?? "").trim();
export const voiceOf = (v, brandNotes) => (VOICE_MODES.includes(v) ? v : VOICE_MODES.includes(brandNotes?.voice) ? brandNotes.voice : "both");
export function composeNotes({ product = null, collections = [], brandNotes = null, extra = "", voice = "", style = "" } = {}) {
  const std = standard(), titles = new Map(collections.map((c) => [c.handle, c.title]));
  const mine = product ? (product.collections || []).filter((h) => h !== "uncollected") : [];
  const names = mine.map((h) => titles.get(h) || h), name = product && t(product.title) ? t(product.title) : "";
  const short = name.split("|")[0].trim(), fill = (s) => t(s).replaceAll("{product}", short || "product"); // clauses use the short title (before "|")
  const mode = voiceOf(voice, brandNotes);
  const sec = {
    voice: mode === "none" ? "" : fill(brandNotes?.voice_clause || std.voice[mode]),
    goal: fill(std.goal), wardrobe: fill(std.wardrobe), fidelity: fill(std.fidelity), scene: fill(std.scene), avoid: fill(std.avoid), style: fill(std.styles?.[style]),
    facts: name ? `Product: ${name}${t(product.type) ? ` (${t(product.type)})` : ""}${names.length ? `, collection: ${names.join(", ")}` : ""}.` : "",
  };
  const cn = brandNotes?.collections || {};
  const tail = [t(brandNotes?.default), ...mine.map((h) => t(cn[h])), t(extra)].filter(Boolean).join(" ");
  const build = () => [...std.order.map((k) => sec[k]), tail].filter(Boolean).join(" ");
  for (const k of std.trim_first || []) { if (build().length <= std.max) break; sec[k] = ""; }
  return build().slice(0, std.max + 100);
}
