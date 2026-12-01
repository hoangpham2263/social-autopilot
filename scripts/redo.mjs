// "Tạo lại" (Posts > Preview): the person asks for the WHOLE image set of a draft to be made again (a post's images belong
// together: cover + extras are one set), with an optional note for the whole set. There is no per-image redo.
// The request lives in the draft folder (redo-request.json: { set: true, images: [n..], count, whole: true, partial, note, at }),
// images = the images of the set still to make (n = 1 cover, 2..4 extras): every image when saved; after a run that finished
// only part of the set, the rest (partial: true), still made as part of the same set. An OLD per-image file (no "set", from
// before 2026-11-28) is read as a whole-post request; its per-image notes are folded into the note.
// ONE create-mode agent run makes every pending request (server: POST /api/redo/run, prompt from redoPrompt below).
// An image counts as done when its file was written after the request time (register-image writes a new file and keeps the
// old one aside); draft.mjs redo-done --id <draft> and the end of the run drop the done images, the rest stays pending.
import fs from 'node:fs';
import path from 'node:path';
import { findDraft, listDrafts, readJson, writeJson, stamp, toolRoot, workspace, discoverBrands } from './lib.mjs';
import { draftImages } from './draft-lib.mjs';
import { skillLine, imagesText } from './prompts.mjs';

export const REDO_FILE = 'redo-request.json';
const NOTE_MAX = 300;
const clean = (t) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// Why a draft cannot take a request ('' = it can): approved / scheduled / posted posts and dropped ones are out.
export function redoBlock(d) {
  if (d.status?.brand_post) return 'Post is approved: press Back to review before redoing it.';
  if (d.status?.status === 'rejected') return 'Post was dropped.';
  return '';
}

// The request of one draft folder, always a whole-set request (null = none). images = the images of the set still to make.
export function readRedo(dir, draft = null) {
  const r = readJson(path.join(dir, REDO_FILE), null);
  if (!r || typeof r !== 'object') return null;
  const count = draftImages(draft || readJson(path.join(dir, 'draft.json'), {})).length;
  const all = Array.from({ length: count }, (_, i) => i + 1);
  if (r.set) {
    const images = (Array.isArray(r.images) ? r.images : []).filter((n) => Number.isInteger(n) && n >= 1 && n <= count).sort((x, y) => x - y);
    if (!images.length) return null;
    return { images, whole: true, partial: images.length < count, count, note: clean(r.note), at: String(r.at || '') };
  }
  // Old per-image file: the whole set, its per-image notes folded into the one note.
  if (!Array.isArray(r.images) || !r.images.length) return null;
  const per = Object.entries(r.notes && typeof r.notes === 'object' ? r.notes : {}).map(([n, t]) => clean(t) && `image ${n}: ${clean(t)}`).filter(Boolean);
  return { images: all, whole: true, partial: false, count, note: clean([clean(r.note), ...per].filter(Boolean).join('; ')), at: String(r.at || '') };
}

// Ask for the whole set of one draft to be made again (every image, one note), or clear the request: { clear: true }, or an
// empty request (no whole, no images, no note). images[] and notes{} of older clients are ignored (they only mean "set").
export function setRedo(id, { clear = false, images = [], whole = false, note = '' } = {}) {
  const d = findDraft(String(id || ''));
  const file = path.join(d.dir, REDO_FILE);
  const empty = !whole && !(Array.isArray(images) && images.length) && !clean(note);
  if (clear === true || empty) { fs.rmSync(file, { force: true }); return { id: d.draft.id, cleared: true }; }
  const block = redoBlock(d);
  if (block) throw new Error(block);
  const count = draftImages(d.draft).length;
  const req = { set: true, images: Array.from({ length: count }, (_, i) => i + 1), count, whole: true, partial: false, note: clean(note), at: stamp() };
  writeJson(file, req);
  return { id: d.draft.id, request: req };
}

// Every pending request (eligible drafts only), oldest first.
export function pendingRedos(brand) {
  const out = [];
  for (const d of listDrafts(brand || undefined)) {
    const r = readRedo(d.dir, d.draft);
    if (!r || redoBlock(d)) continue;
    out.push({ id: d.id, brand: d.draft.brand, dir: d.dir, count: draftImages(d.draft).length, ...r });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

// The images of a request already made again (file written after the request time).
export function doneImages(dir, draft, req) {
  const files = draftImages(draft), t = Date.parse(req.at) || 0;
  return req.images.filter((n) => files[n - 1] && mtime(path.join(dir, files[n - 1])) > t);
}

// Drop the done images of a draft's request; the file goes when the whole set is made.
export function redoDone(id) {
  const d = findDraft(String(id || ''));
  const r = readRedo(d.dir, d.draft);
  if (!r) return { id: d.draft.id, pending: [], cleared: [] };
  const done = doneImages(d.dir, d.draft, r), left = r.images.filter((n) => !done.includes(n));
  const file = path.join(d.dir, REDO_FILE);
  if (!left.length) fs.rmSync(file, { force: true });
  // Part of the set made: the rest stays pending, still as part of the same whole-set redo (same note, same request time).
  else if (done.length) writeJson(file, { set: true, images: left, count: r.count, whole: true, partial: true, note: r.note, at: r.at });
  return { id: d.draft.id, cleared: done, pending: left };
}

// End of a redo run: every request whose set was made again is cleared (whatever the run status); the rest stays pending.
export function clearDoneRedos(ids = null) {
  const res = [];
  for (const p of pendingRedos()) if (!ids || ids.includes(p.id)) { try { res.push(redoDone(p.id)); } catch {} }
  return res;
}

// Progress of a redo run (live bar): the snapshot taken at start ({ items: [{ id, images }] }), images written since the run started.
export function redoProgress(redo, started) {
  const t0 = (Date.parse(started) || 0) - 5000, posts = [], runTimes = [];
  let total = 0, done = 0, next = null;
  for (const it of Array.isArray(redo?.items) ? redo.items : []) {
    let d; try { d = findDraft(it.id); } catch { continue; }
    const files = draftImages(d.draft), list = (it.images || []).filter((n) => files[n - 1]);
    const times = list.map((n) => mtime(path.join(d.dir, files[n - 1])));
    const ok = times.filter((t) => t && t >= t0);
    runTimes.push(...ok);
    total += list.length; done += ok.length;
    const miss = list.find((n, i) => !(times[i] && times[i] >= t0));
    if (!next && miss) next = { id: it.id, n: miss };
    posts.push({ id: it.id, brand: d.draft.brand, images: ok.length, total: list.length, caption: true, state: ok.length >= list.length ? 'done' : ok.length ? 'partial' : 'todo' });
  }
  runTimes.sort((a, b) => a - b);
  return { posts, next, imagesTotal: total, imagesDone: done, imagesRun: runTimes.length, drafts: posts.length };
}

const ENGINE_FLAG = { antigravity: ' --engine antigravity', flow: '' };
// The BROWSER line of a Flow run (the same wording the Run tab puts in OPTIONS for a Create run with Flow).
export function browserLine(info = {}) {
  if (info.mode !== 'own') return 'BROWSER: the person\'s everyday Chrome through the Playwright extension (see the RUN-NOW NOTE above)' + (info.flow_account ? `; for Google Flow use ONLY the already logged-in Google account ${info.flow_account} (docs/flow-images.md "Google account")` : '') + '.';
  return `BROWSER: the tool's OWN already logged-in browser, no Connect step, nothing to wait for: the Playwright MCP of THIS session must be started with --browser chrome --user-data-dir ${info.profile_dir || '<tool>/workspace/browser-profile'}${info.headless === false ? '' : ' --headless'} ${info.flow_account ? ` For Google Flow use ONLY the already logged-in Google account ${info.flow_account} (docs/flow-images.md "Google account"); ` : ''}(a login wall or checkpoint: stop and report, the person re-opens Browser > Open browser to log in)`;
}

// The prompt of ONE redo run: every listed post gets its WHOLE image set made again as one consistent set.
// items = pendingRedos(); engine = flow | antigravity; agent = claude | antigravity; browser = browserInfo() (Flow only).
export function redoPrompt({ items, engine, agent = 'claude', browser = {}, brands = discoverBrands().brands }) {
  if (!['flow', 'antigravity'].includes(engine)) throw new Error('Redo needs Images = Flow or Antigravity (Run tab > Images); Codex cannot redo the image set of an existing post.');
  if (!items.length) throw new Error('No post is waiting for a redo.');
  const ids = [...new Set(items.map((x) => x.brand))].sort();
  const skills = ids.map((id) => brands.find((b) => b.id === id)).filter(Boolean).map(skillLine);
  const nImg = items.reduce((a, x) => a + x.images.length, 0);
  const who = agent === 'antigravity' ? 'Antigravity' : 'Claude Code';
  const flag = ENGINE_FLAG[engine];
  const name = (n) => (n === 1 ? '1 (cover)' : String(n));
  const rows = items.map((x) => {
    const made = Array.from({ length: x.count }, (_, i) => i + 1).filter((n) => !x.images.includes(n));
    const what = x.partial
      ? `whole set of ${x.count} images, PART of it already remade in this redo (image(s) ${made.map(name).join(', ')}: keep them, they are the new set) · still to make: image(s) ${x.images.map(name).join(', ')}, matched to the remade images`
      : `whole set: ALL ${x.count} images (cover first, then the extras)`;
    return `- ${x.id} · ${what}${x.note ? ` · note for the whole set: "${x.note}"` : ''}`;
  });
  let images = imagesText(engine);
  if (engine === 'flow' && agent === 'antigravity') images += '\n  REGISTER: Flow is driven by Antigravity: add --engine antigravity-flow to every register-image command.';
  return [
    `TASK: Redo the WHOLE image set of ${items.length} existing post(s), ${nImg} image(s) in all — brand: ${ids.join(', ')} — agent: ${who}. NO new posts, no pipeline.mjs create / publish, and NO Metricool at all (no Metricool MCP tools, no publish.json, no createScheduledPost, no Metricool drafts).`,
    "WHY: the person reviewed these drafts in the app (Posts > Preview > Redo whole post) and asked for the whole image set of each post to be made again. A post's images belong together: cover and extras are ONE set. The note (the person's words, often Vietnamese) says what was wrong or what to change, for the whole set; follow it within the skill rules.",
    'REDO (post · set · note):',
    ...rows,
    `DRAFTS: folder ${path.join(workspace, 'drafts', '<brand>', '<draft id>')}. Keep each draft's idea, product, album type and image count.`,
    'ONE SET: every image of a post is made again together as one consistent set: the same scene, lighting, colour palette and photo style across the cover and the extras, the same product, and the same sign wording on every image. A post marked PART already remade: the remade images are the new set, match the rest to them (above all to the cover).',
    `TOOL: ${toolRoot}`,
    ...(engine === 'flow' ? [browserLine(browser)] : []),
    ...skills,
    images,
    'NOTE ON THE IMAGES LINES: they describe a normal Create run. Here there is no pipeline: ignore every "pipeline.mjs create --resume" and "waiting for ... images" part. flow-queue does NOT list these images (their old files still exist): take them from the REDO list above.',
    'STEPS:',
    `1. cd ${toolRoot}; read AGENTS.md, RUNBOOK.md "Rules for every run" and 2.3a (sign mode checklist)${engine === 'flow' ? ', docs/flow-images.md, docs/flow-ui-notes.md, workspace/flow-ui-lessons.md' : ''}; read what the SKILL line(s) name (only these brands).`,
    `2. Per post: read draft.json and brief.md, LOOK at the current images (the old set) and read the note. Keep the sign wording (draft.json sign_text) unless the note asks for other wording or it breaks the skill's sign rules; to change it: node scripts/draft.mjs reprompt --id <draft> --sign-text "<wording>" (a [CAUSE:..] error = fix that step), then node scripts/draft.mjs check-prompt --id <draft>. A post marked PART keeps the wording of its remade images.`,
    `3. Make the set, one post at a time: the COVER first (n 1, unless it is already remade), LOOK at it, then each extra matched to the new cover (same scene, light, palette, style, product, wording). node scripts/draft.mjs flow-brief --id <draft> --n <k>${flag} prints the prompt, reference and register command of each image; add the note as a short English change to the prompt of EVERY image of the set (never against the skill rules). The IMAGES rules above apply (pacing, gate, stop rules). register-image keeps the old file aside by itself. LOOK at each picture; run sign-check / size-check when draft.mjs asks; at most one redo for a wrong sign.`,
    "4. Captions: ONLY when the wording changed, rewrite that draft's captions (the files named in draft.json captions, per the skill) so they match; otherwise do not touch them. Then node scripts/draft.mjs check --id <draft> until it passes (status ready), then node scripts/draft.mjs redo-done --id <draft>. Never approve.",
    '5. Report in Vietnamese: per post the set remade (how many images), the sign wording, the check result; anything skipped and why.',
    'STATUS LINES: one short English sentence per step, post and image first (e.g. "Post signlurex-20261122-01 image 2: image passed, matches the new cover, text Lily"). No CLI names.',
    'NEVER: Metricool tools, approve posts, pipeline.mjs, write into a skill or brand folder, put logos on products, add AI labels, use a placeholder or the reference wording, touch drafts that are not in the REDO list, remake only part of a set (a partial post: only its images still to make).',
  ].join('\n');
}
