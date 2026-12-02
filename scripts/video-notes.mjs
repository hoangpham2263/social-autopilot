// The notes of ONE video, built when the video is queued (one composer for Create/auto and Add links), so every video of a batch has its own notes:
//   product (title, type, collection names from the scan) + the brand's default video notes + the notes of the product's collections + the user's extra text.
// Brand defaults live in the brand override (workspace/brands/<id>.json video_notes, see lib.mjs); the extra text is the optional Notes field of the Create tab.
// No product data (a pasted link that is not in the scan): brand default + extra only.
export const NOTES_MAX = 1000;
const t = (x) => String(x ?? "").trim();
export function composeNotes({ product = null, collections = [], brandNotes = null, extra = "" } = {}) {
  const titles = new Map(collections.map((c) => [c.handle, c.title]));
  const mine = product ? (product.collections || []).filter((h) => h !== "uncollected") : [];
  const names = mine.map((h) => titles.get(h) || h);
  const about = product && t(product.title) ? `Product: ${t(product.title)}${t(product.type) ? ` (${t(product.type)})` : ""}${names.length ? `, collection: ${names.join(", ")}` : ""}.` : "";
  const cn = brandNotes?.collections || {};
  const parts = [about, t(brandNotes?.default), ...mine.map((h) => t(cn[h])), t(extra)].filter(Boolean);
  return parts.join(" ").slice(0, NOTES_MAX);
}
