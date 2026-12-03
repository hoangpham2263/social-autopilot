// The notes of ONE video, built when the video is queued (one composer for Create/auto/create), so every video of a batch has its own notes.
// Reelfast has no voice / wardrobe fields: only Notes steers Muse. So every note is a short production brief from ONE editable template,
// config/video-notes-standard.json (voice, goal, wardrobe, product fidelity, scene, avoid, style tone), followed by what is specific:
//   [standard sections, order from the template] with the product facts from the scan after the goal, then [brand default notes] + [collection notes].
// composeParts() returns the labelled parts (the preview shows them one by one); composeNotes() is the same joined into the text that is sent.
// Too long (template "max")? The template's trim_first sections go first; brand / collection notes are never cut (the very end is cut as a last resort).
// Voice: "both" (voiceover + talking to camera) | "voiceover" | "none" (no clause) | "auto" (= by style, config/video-auto-rules.json voice_by_style).
// Brand defaults live in the brand override (workspace/brands/<id>.json video_notes { default, collections, voice, voice_clause }, see lib.mjs).
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
export const VOICE_MODES = ["auto", "both", "voiceover", "none"];
const CFG = join(dirname(fileURLToPath(import.meta.url)), "..", "config");
const cached = new Map(); // file -> { mt, v }: re-read when the file changes
const load = (name) => { const f = join(CFG, name); let mt = 0; try { mt = statSync(f).mtimeMs; } catch { /* missing */ } const c = cached.get(name); if (c && c.mt === mt) return c.v; const v = JSON.parse(readFileSync(f, "utf8")); cached.set(name, { mt, v }); return v; };
export const standard = () => load("video-notes-standard.json");
export const rules = () => load("video-auto-rules.json");
const t = (x) => String(x ?? "").trim();
// the voice a video really gets: the run's choice, else the brand's, else by style
export function resolveVoice({ voice = "", brandNotes = null, style = "" } = {}) {
  const pick = [voice, brandNotes?.voice].find((v) => VOICE_MODES.includes(v) && v !== "auto" && v !== "");
  return pick || rules().voice_by_style?.[style] || "both";
}
const LABELS = { voice: "Voice", goal: "Goal", facts: "Product", fidelity: "Fidelity", wardrobe: "Wardrobe", avoid: "Avoid", scene: "Scene", style: "Style tone", brand: "Brand", collection: "Collection" };
export const isReelfastDefault = (brandNotes) => brandNotes?.mode === "reelfast_default";
export function composeParts({ product = null, collections = [], brandNotes = null, voice = "", style = "" } = {}) {
  if (isReelfastDefault(brandNotes)) { // this brand keeps Reelfast's own output: only the brand / collection notes (empty by default)
    const cn0 = brandNotes?.collections || {}, mine0 = product ? (product.collections || []).filter((h) => h !== "uncollected") : [];
    return [{ id: "brand", text: t(brandNotes?.default) }, { id: "collection", text: mine0.map((h) => t(cn0[h])).filter(Boolean).join(" ") }].filter((p) => p.text).map((p) => ({ ...p, label: LABELS[p.id] }));
  }
  const std = standard(), titles = new Map(collections.map((c) => [c.handle, c.title]));
  const mine = product ? (product.collections || []).filter((h) => h !== "uncollected") : [];
  const names = mine.map((h) => titles.get(h) || h), name = product && t(product.title) ? t(product.title) : "";
  const short = name.split("|")[0].trim(), fill = (s) => t(s).replaceAll("{product}", short || "product"); // clauses use the short title (before "|")
  const mode = resolveVoice({ voice, brandNotes, style });
  const cn = brandNotes?.collections || {};
  const sec = {
    voice: mode === "none" ? "" : fill(brandNotes?.voice_clause || std.voice[mode]),
    goal: fill(std.goal), wardrobe: fill(std.wardrobe), fidelity: fill(std.fidelity), scene: fill(std.scene), avoid: fill(std.avoid), style: fill(std.styles?.[style]),
    facts: name ? `${name}${t(product.type) ? ` (${t(product.type)})` : ""}${names.length ? `, collection: ${names.join(", ")}` : ""}.` : "",
  };
  const tail = { brand: t(brandNotes?.default), collection: mine.map((h) => t(cn[h])).filter(Boolean).join(" ") };
  const build = () => [...std.order.map((k) => ({ id: k, text: sec[k] })), ...Object.entries(tail).map(([id, text]) => ({ id, text }))].filter((p) => p.text).map((p) => ({ ...p, label: LABELS[p.id] }));
  for (const k of std.trim_first || []) { if (build().map((p) => p.text).join(" ").length <= std.max) break; sec[k] = ""; }
  return build();
}
export function composeNotes(args = {}) { const parts = composeParts(args), max = standard().max; return parts.map((p) => p.text).join(" ").slice(0, max + 100); }

// The project CORE: what every product of a brand shares (the Create tab shows it once). The same composer with a placeholder product, so there is no second copy of the text.
// -> { parts: [{label, text}] (without the style tone), tones: { style: text } for the given styles, brand: text ("" = none), chars }
export function composeCore({ brandNotes = null, styles = [] } = {}) {
  const std = standard(), product = { title: "[product]", type: "[type]", collections: ["[collection]"] };
  const parts = composeParts({ product, collections: [], brandNotes, voice: "", style: "" }).filter((p) => p.id !== "collection");
  const tones = Object.fromEntries(styles.map((s) => [s, t(std.styles?.[s])]).filter(([, v]) => v));
  return { parts, tones, brand: t(brandNotes?.default), chars: parts.map((p) => p.text).join(" ").length };
}
