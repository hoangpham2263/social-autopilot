// Draft checks shared by draft.mjs and finalize.mjs (no command of its own).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanProblems } from './image-clean.mjs';
import { decodeImage, removeSparkle } from './image/unsparkle.mjs';
import { readStore, postKey } from './store.mjs';
import { ideaSignProblems, promptProblems, signCheckProblems, WORKFLOW_VERSION, draftSignMode } from './signtext.mjs';
import { loadBrand, readJson, brandSocial, projectField, hasHidden, sharedWords, aiLabelHits, brandLanguages, reviewLanguages } from './lib.mjs';

// Which caption languages of a draft are posted and which are only for the approver to read (brand.json
// language_policy.review_langs). Read from the brand's brand.json now, so older drafts follow the current policy.
export function draftLangs(draft, social) {
  if (!social) { try { social = brandSocial(draft.brand_dir); } catch { social = {}; } }
  const review = reviewLanguages(social);
  const postedNow = brandLanguages(social);
  const all = [...new Set([...Object.keys(draft.captions || {}), ...postedNow, ...review])];
  const posted = all.filter((l) => !review.includes(l) && (!postedNow.length || postedNow.includes(l)));
  return { posted, review, file: (l) => draft.captions?.[l] || `content-${l}.txt` };
}

// Reference-based posts (scene-swap, user 10/11/2026): the PRODUCT always comes from the reference photo and every foreign
// logo/shop name/watermark/phone/price goes. The agent looks at the reference and picks the mode:
//   keep-scene  no human face in the reference: keep its scene/background/framing, put NEW text on the product (same
//               language/script, the product's own font/colours/layout; no placeholder, no third-party brand, no real names)
//   new-scene   a face / identifiable person: a new real-life scene, every person removed, the product's text kept as is
// Drafts made before the rule have no ref_mode ("legacy": the old keep-text, new-background behaviour, no extra checks).
export const REF_MODES = ['keep-scene', 'new-scene'];
export const refModeOf = (draft) => (draft?.image_mode !== 'scene-swap' ? '' : REF_MODES.includes(draft.ref_mode) ? draft.ref_mode : 'legacy');
export const refTemplate = (draft) => { const m = refModeOf(draft); return m === 'keep-scene' ? 'ref-keep-scene.txt' : m ? 'ref-new-scene.txt' : 'scene-edit.txt'; };
// Two sign texts are "the same" when they differ only in case, spaces or punctuation.
export const sameSignText = (a, b) => { const n = (x) => String(x || '').normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ''); return !!n(a) && n(a) === n(b); };

// The prompt must keep the no-logo rule: the brand's logo never appears on the product (user, 07/11/2026).
export function logoWarnings(prompt) {
  const text = String(prompt || '');
  return /NO LOGO/.test(text) && /never appear on the product/i.test(text) ? [] : ['prompt.txt is missing the no-logo instruction ("NO LOGO ... must never appear on the product"): the logo must never be on the product'];
}

// The same delivery rules as the brand's check-post.mjs, plus a copy check against the reference caption, the
// no-logo prompt rule (warning) and, when the brand asks for one, the watermark overlay.
// Template placeholders in Title/upper case ("Your Names", "YOUR LOGO", "Your Bar Name"); a CTA like "send us your logo" is fine.
const PLACEHOLDER_IN_CAPTION = /\bY(?:our|OUR)\s+(?:N(?:ames?|AMES?)(?:\s+H(?:ere|ERE))?|L(?:ogo|OGO)|B(?:ar|AR)(?:\s+N(?:ame|AME))?|B(?:usiness|USINESS)(?:\s+N(?:ame|AME))?|T(?:ext|EXT)|S(?:hop|HOP)(?:\s+N(?:ame|AME))?)\b/;
// The caption rules shared by checkDraft and the app's caption workers (scripts/caption-worker.mjs): website line, fixed
// hashtag, the reference caption (no copied words) of this draft.
export function captionContext(draft) {
  let project = '';
  try { project = fs.readFileSync(path.join(draft.brand_dir, 'brief.md'), 'utf8'); } catch {}
  const website = projectField(project, 'Website').split(/\s/)[0];
  const tag = projectField(project, 'Hashtag cố định').split(/\s/)[0];
  let refCaption = '';
  // The reference caption from the brand's store (store_item; drafts made before the store: matched by the post link).
  try { const key = postKey(draft.inspiration.post_url); refCaption = readStore(draft.brand).items.find((r) => (draft.inspiration.store_item && r.id === draft.inspiration.store_item) || (!draft.inspiration.store_item && key && (r.post_keys || [r.post_key]).includes(key)))?.caption || ''; } catch {}
  return { website, tag, refCaption };
}
// Every caption file of a draft: its languages (posted + reviewer-only) and per-network variants already written.
export function captionFiles(dir, draft) {
  const langs = draftLangs(draft);
  const files = [...new Set([...Object.values(draft.captions || {}), ...langs.review.map(langs.file)])];
  try { for (const f of fs.readdirSync(dir)) if (/^content-[a-z]{2}-[a-z]+\.txt$/.test(f)) files.push(f); } catch {}
  return files;
}
export function captionTextProblems(draft, f, text, { website = '', tag = '', refCaption = '' } = {}) {
  const problems = [];
  if (!text.trim()) problems.push(`${f} is empty`);
  if (hasHidden(text)) problems.push(`${f} has hidden characters`);
  // User rule: never any AI label on a post (the record that AI made the image stays in the catalog's ai_disclosure).
  const ai = aiLabelHits(text);
  if (ai.length) problems.push(`${f} has an AI label (${ai.map((x) => `"${x}"`).join(', ')}): never put an AI label on a post`);
  if (/\*\*|`|^#{1,6}\s|^>\s|\\#/m.test(text)) problems.push(`${f} has Markdown`);
  if (/\n[\t ]*\n[\t ]*\n/.test(text.replace(/\r\n/g, '\n'))) problems.push(`${f} has extra blank lines`);
  if (website && !text.includes(`🌐 Website: ${website}`)) problems.push(`${f} is missing the line "🌐 Website: ${website}"`);
  if (tag && !text.trim().split(/\r?\n/).at(-1)?.split(/\s+/).includes(tag)) problems.push(`${f} is missing hashtag ${tag} on the last line`);
  const hits = sharedWords(text, refCaption);
  if (hits.length) problems.push(`${f} copies text from the reference post: "${hits[0]}"`);
  // Sign text: every caption (posted and reviewer-only) quotes it (sign mode placeholder: not quoted as a name); scene mode: never a template placeholder.
  if (draft.sign_text && draftSignMode(draft) !== 'placeholder' && !text.toLowerCase().includes(String(draft.sign_text).toLowerCase())) problems.push(`${f} does not mention the exact text on the sign "${draft.sign_text}"`);
  if (draft.custom_text && PLACEHOLDER_IN_CAPTION.test(text)) problems.push(`${f} still has sample text like "Your Names"/"Your Logo": use the exact text on the sign`);
  const shop = String(draft.inspiration?.source_shop || '').trim();
  if (draft.image_mode === 'scene-swap' && shop.length > 2 && text.toLowerCase().includes(shop.toLowerCase())) problems.push(`${f} mentions the source shop "${shop}"`);
  return problems;
}

// Google's star left on a Flow/Antigravity-Flow picture (an old remover missed it or painted a dark copy at the wrong place): the current
// detector must find nothing. Only a clear star match blocks; a weak/pill hit is a warning (soft blur can look like a pill).
export function markProblems(dir, status = {}) {
  const problems = [], warnings = [];
  for (const f of Object.keys(status.flow_images || {})) {
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) continue;
    try {
      const r = removeSparkle(decodeImage(fs.readFileSync(file)), { assumePresent: false });
      if (!r.applied) continue;
      if (r.kind === 'star' && r.method === 'detected') problems.push(`${f}: Google's star is still on the picture (right ${Math.round(r.right)} px, bottom ${Math.round(r.bottom)} px): draft.mjs register-image --id <draft> --n <k> --from <its -flow-original file>`);
      else warnings.push(`${f}: a faint mark may be left in the bottom right corner (${r.kind}, ${r.method}): look at it`);
    } catch {}
  }
  return { problems, warnings };
}

export function checkDraft(dir, draft, status = {}) {
  const problems = [];
  const promptFile = path.join(dir, 'prompt.txt');
  const warnings = logoWarnings(fs.existsSync(promptFile) ? fs.readFileSync(promptFile, 'utf8') : '');
  try {
    const social = brandSocial(draft.brand_dir);
    if (!isVideoDraft(draft) && social.product_images?.watermark?.enabled && !status.watermark) problems.push('the brand enables the watermark but it is not added yet (draft.mjs watermark)');
  } catch {}
  const ctx = captionContext(draft);
  const video = isVideoDraft(draft); // a Reelfast video post: no image, so no image/watermark/mark checks, only the video file and the captions
  if (video) { if (!fs.existsSync(path.join(dir, draft.video || 'video.mp4'))) problems.push('video.mp4 is missing'); }
  else if (!fs.existsSync(path.join(dir, 'image.png'))) problems.push('image.png is missing');
  // image.png must be the remove-watermark skill's clean copy: no metadata chunks, pixels identical to the original.
  else problems.push(...cleanProblems(dir, status));
  if (!video) { const m = markProblems(dir, status); problems.push(...m.problems); warnings.push(...m.warnings); }
  // Posted languages and reviewer-only languages are checked alike.
  const files = captionFiles(dir, draft);
  const captions = {};
  for (const f of files) {
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) { problems.push(`missing ${f}`); continue; }
    const text = fs.readFileSync(file, 'utf8');
    captions[f] = text;
    problems.push(...captionTextProblems(draft, f, text, ctx));
  }
  if (video) return { problems, warnings, captions };
  // Scene-swap: the source shop's name/logo/watermark must be gone from the image. A program cannot read that reliably,
  // so a person or the agent looks and confirms (draft.mjs confirm-clean); a new image needs a new confirmation.
  const mode = refModeOf(draft);
  // keep-scene: the product carries NEW text (draft.sign_text, quoted by every caption above), never the reference's own text.
  if (mode === 'keep-scene') {
    if (!draft.sign_text) problems.push('keep-scene: sign_text is missing (the new text on the product; reprompt --sign-text "..")');
    if (!draft.ref_text) problems.push('keep-scene: ref_text is missing (the text on the product in the reference image)');
    else if (sameSignText(draft.sign_text, draft.ref_text)) problems.push(`keep-scene: sign_text "${draft.sign_text}" matches the text of the reference image; it must be new text`);
  }
  // Sign wording workflow (brands with a sign mode: scene or placeholder), steps 1-5 once more; drafts made before it (no sign_workflow) only get warnings.
  if (draftSignMode(draft) && draft.sign_text) {
    const enforce = draft.sign_workflow >= WORKFLOW_VERSION, bucket = enforce ? problems : warnings;
    try {
      const m = refModeOf(draft);
      bucket.push(...ideaSignProblems(loadBrand(draft.brand, { allowDisabled: true }), { ...draft.idea, sign_text: draft.sign_text, ref_text: draft.ref_text || '', ref_mode: m === 'legacy' ? '' : m }, { exceptDraft: draft.id, exceptIdea: draft.idea?.id || '' }));
    } catch (e) { bucket.push(String(e.message)); }
    bucket.push(...promptProblems(dir, draft));
    if (fs.existsSync(path.join(dir, 'image.png'))) { const sc = signCheckProblems(dir, draft, status, albumHash(dir, draft)); problems.push(...sc.problems); warnings.push(...sc.warnings); }
  }
  problems.push(...albumProblems(dir, draft, status));
  if (draft.image_mode === 'scene-swap') {
    // Album: one confirmation covers every image of the post (albumHash); a single image keeps its own sha1.
    const hash = albumHash(dir, draft);
    if (draft.require_logo_removal !== false && (!status.logo_check || status.logo_check.image_sha1 !== hash)) {
      problems.push(`scene-swap: look at ${draftImages(draft).join(", ")} and confirm no shop name "${draft.inspiration.source_shop || draft.inspiration.source}", logo, watermark, size label or phone number is left (draft.mjs confirm-clean --id ${draft.id} --by <name>${mode === 'new-scene' ? ' --no-people' : ''})`);
    }
    // new-scene: the reference showed a person; the agent confirms nobody is left in the new image (confirm-clean --no-people).
    if (mode === 'new-scene' && status.logo_check?.image_sha1 === hash && status.logo_check.no_people !== true) problems.push(`new-scene: look at image.png and confirm no person is left (draft.mjs confirm-clean --id ${draft.id} --by <name> --no-people)`);
    warnings.push('scene-swap: the agent must compare the new image with the shop\'s original (reference_image; the app shows both).');
  }
  // Size (user 10/11/2026): the agent measures every new image (draft.mjs size-check). Over a limit for the current image
  // and not accepted = problem; not measured (or measured on an older image) = warning.
  // keep-scene keeps the reference's own framing: no proportion measurement.
  const image = path.join(dir, 'image.png');
  if (fs.existsSync(image) && mode !== 'keep-scene') {
    const sc = status.size_check;
    const hash = sha1File(image);
    if (!sc || sc.image_sha1 !== hash) warnings.push(`size not measured for this image: draft.mjs size-check --id ${draft.id} --product-pct N --object-pct N`);
    else if (!sc.ok && !sc.accepted) problems.push(`product too big: ${sc.over.map((o) => `${o.what} ${o.value}% > ${o.max}%`).join(', ')} (reprompt --smaller N + image --force, then size-check again)`);
  }
  return { problems, warnings, captions };
}

// sha1 of a file, remembered per path while its size and modification time stay the same (the Posts list asks for every image.png
// on every refresh; hashing a few MB per post each time was most of its cost).
const sha1Seen = new Map();
export function sha1File(file) {
  const st = fs.statSync(file), sig = `${st.size}:${st.mtimeMs}`, hit = sha1Seen.get(file);
  if (hit && hit.sig === sig) return hit.hash;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  sha1Seen.set(file, { sig, hash });
  return hash;
}
// The last size check for the app, with current = measured on the image.png there now.
function sizeShown(dir, sc) {
  if (!sc) return null;
  const { history, ...x } = sc;
  let current = false;
  try { current = sha1File(path.join(dir, 'image.png')) === sc.image_sha1; } catch {}
  return { ...x, current, tries: (history || []).length + 1 };
}
export function summary({ dir, draft, status }) {
  // captions = what is posted; review_captions = reviewer-only languages (read when approving, never posted).
  const langs = draftLangs(draft);
  // One directory listing instead of an existsSync per file (slow on Windows when a list shows every post).
  let names; try { names = new Set(fs.readdirSync(dir)); } catch { names = new Set(); }
  const has = (f) => names.has(f) || (/[\\/]/.test(f) && fs.existsSync(path.join(dir, f)));
  const read = (list) => { const o = {}; for (const l of list) { const f = langs.file(l); if (has(f)) o[f] = fs.readFileSync(path.join(dir, f), 'utf8'); } return o; };
  const captions = read(langs.posted), review_captions = read(langs.review);
  return { id: draft.id, brand: draft.brand, status: status.status, dir, image: path.join(dir, 'image.png'), images: draftImages(draft).filter(has).map((f) => path.join(dir, f)), image_count: draftImages(draft).length, ...(albumModeOf(draft) ? { album_mode: albumModeOf(draft), album_scenes: draft.album_scenes || [] } : {}), idea: `${draft.idea.product_type} · ${draft.idea.scene} · ${draft.idea.angle}`, inspiration: draft.inspiration.post_url || draft.inspiration.source_url, networks: draft.networks.map((n) => n.network), problems: status.problems || [], note: status.note || '', captions,
    posted_languages: langs.posted, review_languages: langs.review, review_captions,
    product_size: draft.product_size || '', size_compare: draft.size_compare || '', size_check: refModeOf(draft) === 'keep-scene' ? null : sizeShown(dir, status.size_check),
    ...(refModeOf(draft) === 'keep-scene' ? { framing: 'kept original framing' } : {}),
    image_mode: draft.image_mode || 'brand-image',
    ...(isVideoDraft(draft) ? { kind: 'video', video: path.join(dir, draft.video || 'video.mp4'), rf_id: draft.source?.rf_id || '' } : {}),
    // Scene-swap: the approver sees the shop's original photo next to the result.
    ...(draft.image_mode === 'scene-swap' ? { reference_image: draft.reference_image, ref_mode: refModeOf(draft), ref_has_face: draft.ref_has_face ?? null, ref_text: draft.ref_text || '', source_shop: draft.inspiration.source_shop || '', source_url: draft.inspiration.source_url || '', logo_check: status.logo_check || null } : {}) };
}


// Album (user 11/11/2026): every post gets a random number of images in a range, default [1, 4]
// (settings posts.images_per_post, overridable per brand in workspace/brands/<id>.json posts.images_per_post).
export function imagesRange(settings = {}, brandCfg = {}) {
  const ok = (r) => Array.isArray(r) && r.length === 2 && r.every((x) => Number.isInteger(x) && x >= 1 && x <= IMAGES_MAX) && r[0] <= r[1];
  const b = brandCfg?.posts?.images_per_post, s = settings?.posts?.images_per_post;
  return ok(b) ? b : ok(s) ? s : [1, 4];
}
// Run option --images N | min-max (1..4, IMAGES_MAX): a fixed N is [N, N]. Empty/undefined = no option (the range of settings/brand). Bad value = null.
export const IMAGES_MAX = 4;
export function parseImagesOpt(v) {
  if (v === undefined || v === null || v === '' || v === true) return null;
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(String(v).trim());
  if (!m) return null;
  const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
  return a >= 1 && b <= IMAGES_MAX && a <= b ? [a, b] : null;
}
export const pickImageCount = ([min, max], rand = Math.random) => min + Math.floor(rand() * (max - min + 1));
// Brand skill naming: 1 image -> image.png; several -> image-01.png, image-02.png, ... (image-01 = main/cover).
// Text on images is always English; never image-vn.png / image-en.png.
export const imageFiles = (n) => (n <= 1 ? ['image.png'] : Array.from({ length: n }, (_, i) => `image-${String(i + 1).padStart(2, '0')}.png`));
// Inside the DRAFT folder the main image stays image.png (every check, clean and confirm works on it as before) and the
// extras are image-02.png, image-03.png, ...; write-back copies them under the published names (imageFiles: image-01..).
export const draftImageFiles = (n) => imageFiles(n).map((f, i) => (i === 0 ? 'image.png' : f));
// The images of a draft in post order (cover first). Old drafts (no image_count) keep only image.png.
export const isVideoDraft = (draft = {}) => draft.kind === 'video';
export const draftImages = (draft = {}) => isVideoDraft(draft) ? [] : draftImageFiles(Math.max(1, Number(draft.image_count) || 1));
// Published name of each draft image (same order): image.png alone, or image-01.png (cover), image-02.png, ...
export const publishPairs = (draft = {}) => { const d = draftImages(draft), p = imageFiles(d.length); return d.map((f, i) => ({ from: f, to: p[i] })); };
// One hash over every image of the post (confirm-clean covers them all). One image: its own sha1, as before.
export function albumHash(dir, draft = {}) {
  const hashes = draftImages(draft).map((f) => { try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, f))).digest('hex'); } catch { return 'missing'; } });
  return hashes.length === 1 ? (hashes[0] === 'missing' ? '' : hashes[0]) : crypto.createHash('sha1').update(hashes.join(',')).digest('hex');
}
// Album extras present and metadata-clean (status.images[file].sha1 = the clean copy written by draft.mjs image).
export function albumProblems(dir, draft = {}, status = {}) {
  const out = [];
  for (const f of draftImages(draft).slice(1)) {
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) { out.push(`album: ${f} is missing (draft.mjs image --id ${draft.id})`); continue; }
    const sha = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
    if (status.images?.[f]?.sha1 !== sha) out.push(`album: ${f} has not been through metadata removal (draft.mjs image --id ${draft.id} --force-extras)`);
  }
  return out;
}
// Which extra shot an album image k (0-based, k >= 1) is: a close-up detail, then a wider/other angle, alternating.
export const extraShotOf = (k) => (k % 2 === 1 ? 'detail' : 'wide');

// Album type (user 13/11/2026): a post with 2+ images is "angle" (same scene, other camera shot per extra) or "scene"
// (same product and text in a different scene per extra). Chosen at random per post when the draft is created.
// Forced by settings posts.album_mode, the run option --album, or draft.mjs new --album. Single-image posts ignore it.
export const ALBUM_MODES = ['angle', 'scene'];
export const ALBUM_CHOICES = ['random', ...ALBUM_MODES];
// Run option --album angle|scene|random. Empty/undefined/true = no option (''), bad value = null.
export function parseAlbumOpt(v) {
  if (v === undefined || v === null || v === '' || v === true) return '';
  const s = String(v).trim().toLowerCase();
  return ALBUM_CHOICES.includes(s) ? s : null;
}
// The choice in force: the run option, else settings posts.album_mode, else random.
export const albumChoice = (opt, settings = {}) => parseAlbumOpt(opt) || parseAlbumOpt(settings?.posts?.album_mode) || 'random';
export const pickAlbumMode = (choice = 'random', rand = Math.random) => (ALBUM_MODES.includes(choice) ? choice : ALBUM_MODES[rand() < 0.5 ? 0 : 1]);
// A draft's album type: '' for a single image; drafts made before this rule (no album_mode) are "angle".
export const albumModeOf = (draft = {}) => (draftImages(draft).length < 2 ? '' : ALBUM_MODES.includes(draft.album_mode) ? draft.album_mode : 'angle');
// The scene text of album extra k (1-based extra number, i.e. image n = k + 1): draft.album_scenes[k - 1], else the line the
// agent wrote into prompt-0N.txt ("NEW SCENE FOR THIS IMAGE: ..."), else ''.
export function albumSceneOf(dir, draft = {}, n) {
  const fromDraft = String((draft.album_scenes || [])[n - 2] || '').trim();
  if (fromDraft) return fromDraft;
  try {
    const m = /^NEW SCENE FOR THIS IMAGE:[ \t]*(.+)$/m.exec(fs.readFileSync(path.join(dir, `prompt-${String(n).padStart(2, '0')}.txt`), 'utf8'));
    return m && !/\{\{\w+\}\}/.test(m[1]) ? m[1].trim() : '';
  } catch { return ''; }
}
