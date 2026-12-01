// The tool's own post register (user, 10/11/2026: the tool keeps ALL of its work inside its workspace; brand skills are
// READ-ONLY for the tool: rules, product images, brand data). One register per brand:
//   workspace/posts/<brand>/catalog.json      { updated, posts: [ { id, draft, folder, status, captions, image, media_url,
//                                                metricool.<network>, schedule.<network>, published.<network>, ... } ] }
//   workspace/posts/<brand>/<POST-id>/        final image + content-<lang>.txt of an approved post
//   workspace/posts/<brand>/archive/<POST-id>-<time>/   posts sent back to review (their numbers are never used again)
// `folder` is relative to workspace/posts/<brand>/. Post ids are the tool's own numbering per brand (POST-xx, after the
// highest id in the register or its archive). Approve (finalize.mjs -> writeback.mjs) writes here; payload/record/status,
// host-image, the queue, the app and the run log read here. Nothing is ever written into a skill folder.
//   node scripts/posts.mjs list  --brand <id>
//   node scripts/posts.mjs check --brand <id> --post POST-xx           delivery check of one register post
//   node scripts/posts.mjs mark-published --brand <id> --post POST-xx --date yyyy-mm-dd [--url <link>] [--network facebook] [--lang en]
//   node scripts/posts.mjs fill-alt --brand <id>     media_alt for approved posts that have none (from the draft's idea)
//   node scripts/posts.mjs unsend --brand <id> --post POST-xx --reason "<why>" [--metricool-id <id> --uuid <uuid>] [--network facebook]
//        pulled back from Metricool (a person turned it into a draft or deleted it there; there is no delete tool): the post
//        is "approved, not sent" again (Approved, waiting to send), its Metricool id(s) go to metricool_history (never matched or
//        recorded again: status lists them in ignore_ids), and the next Publish approved sends it fresh as a scheduled
//        post. --metricool-id/--uuid: the id it has in Metricool now when that changed (e.g. turned into a draft).
import { specOf } from './networks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main, out, isMain, parseArgs, need, workspace, readJson, writeJson, withLock, loadBrand, today, projectField, hasHidden, aiLabelHits, brandLanguages, inside, brandSocial, skillScript } from './lib.mjs';

export const postsDir = (brandId) => path.join(workspace, 'posts', brandId);
export const postsCatalogFile = (brandId) => path.join(postsDir(brandId), 'catalog.json');
export const postsArchiveDir = (brandId) => path.join(postsDir(brandId), 'archive');
export const readPosts = (brandId) => readJson(postsCatalogFile(brandId), { updated: '', posts: [] });
export const postFolder = (brandId, entry) => (entry?.folder ? path.join(postsDir(brandId), entry.folder) : '');
export const findPost = (brandId, postId) => (readPosts(brandId).posts || []).find((p) => p.id === postId) || null;

// Next POST-xx of the brand in the tool's own numbering: after the highest id in the register and its archive.
export function nextPostId(brandId) {
  const num = (s) => Number(/^POST-(\d+)(?:$|-)/.exec(s || '')?.[1] || 0);
  const archived = fs.existsSync(postsArchiveDir(brandId)) ? fs.readdirSync(postsArchiveDir(brandId)).map(num) : [];
  const n = Math.max(0, ...archived, ...(readPosts(brandId).posts || []).map((p) => num(p.id))) + 1;
  return `POST-${String(n).padStart(2, '0')}`;
}

// Read-modify-write of the register under its lock.
export function updatePosts(brandId, fn) {
  const file = postsCatalogFile(brandId);
  return withLock(file, () => {
    const catalog = readJson(file, { updated: '', posts: [] });
    const r = fn(catalog);
    writeJson(file, catalog);
    return r;
  });
}

// Template placeholders in Title/upper case ("Your Names", "YOUR LOGO"); a CTA like "send us your logo" is fine.
const PLACEHOLDER = /\bY(?:our|OUR)\s+(?:N(?:ames?|AMES?)|L(?:ogo|OGO)|B(?:ar|AR)\s+N(?:ame|AME)|B(?:usiness|USINESS)\s+N(?:ame|AME)|T(?:ext|EXT)|S(?:hop|HOP)\s+N(?:ame|AME))\b/;

// Delivery check of one register post (the rules of the skill standard's check-post.mjs, run on the tool's own copy):
// folder, captions of the posted languages (no hidden characters, no Markdown, website footer, fixed hashtag, no AI
// label, no placeholder for custom-text products, the sign text quoted), image PNG/JPEG without metadata (the skill's
// clean-image.mjs --check, read only), https media links. Returns { errors: <count>, results: [{ errors, warnings }] }.
export function checkPost(brand, postOrId) {
  const entry = typeof postOrId === 'string' ? findPost(brand.id, postOrId) : postOrId;
  const errors = [], warnings = [];
  if (!entry) return { errors: 1, results: [{ id: postOrId, errors: [`${postOrId} is not in the tool post ledger (workspace/posts/${brand.id}/catalog.json).`], warnings }] };
  const folder = postFolder(brand.id, entry);
  if (!folder || !inside(postsDir(brand.id), folder) || !fs.existsSync(folder)) errors.push(`Missing post folder ${entry.folder || ''}.`);
  else {
    const project = brand.project ?? fs.readFileSync(path.join(brand.dir, 'brief.md'), 'utf8');
    const social = brand.social ?? (() => { try { return brandSocial(brand.dir); } catch { return {}; } })();
    const website = projectField(project, 'Website').split(/\s/)[0];
    const tag = projectField(project, 'Hashtag cố định').split(/\s/)[0];
    const langs = brandLanguages(social);
    for (const l of langs.length ? langs : Object.keys(entry.captions || {})) {
      const name = entry.captions?.[l];
      if (!name) { errors.push(`Catalog is missing caption "${l}".`); continue; }
      const file = path.join(folder, name);
      if (!fs.existsSync(file)) { errors.push(`Missing ${name}.`); continue; }
      const text = fs.readFileSync(file, 'utf8');
      if (!text.trim()) errors.push(`${name} is empty.`);
      if (hasHidden(text)) errors.push(`${name} has hidden characters.`);
      // A network whose text limit the caption passes is skipped for this post at send time (the others still go): warn here.
      for (const c of (social.channels || []).filter((x) => x?.enabled)) { const sp = specOf(c.network), n = Array.from(text).length; if (sp && sp.limit && n > sp.limit) warnings.push(`${name} has ${n} characters: over the ${sp.label} limit (${sp.limit}), so ${sp.label} will be skipped for this post.`); }
      if (/\*\*|`|^#{1,6}\s|^>\s|\\#/m.test(text)) errors.push(`${name} has Markdown.`);
      if (aiLabelHits(text).length) errors.push(`${name} has an AI label.`);
      if (website && !text.includes(`🌐 Website: ${website}`)) errors.push(`${name} is missing the line "🌐 Website: ${website}".`);
      if (tag && !text.trim().split(/\r?\n/).at(-1)?.split(/\s+/).includes(tag)) errors.push(`${name} is missing hashtag ${tag} on the last line.`);
      if (social.product_images?.custom_text === true && PLACEHOLDER.test(text)) errors.push(`${name} still has sample text like "Your Names"/"Your Logo".`);
      if (entry.sign_text && !text.toLowerCase().includes(String(entry.sign_text).toLowerCase())) errors.push(`${name} does not mention the exact text on the sign "${entry.sign_text}".`);
    }
    const images = [...new Set([...(entry.images || []), ...(entry.image ? [entry.image] : [])])];
    // Album rules: English text on images, so never per-language images; one alt text per image.
    if (images.some((n) => /^image-[a-z]{2}\.(png|jpe?g)$/i.test(n))) errors.push('Per-language images (image-vn/image-en) are not used: text on images is always English.');
    const alts = [].concat(entry.media_alt || []).filter(Boolean).length;
    if (images.length > 1 && alts < images.length) warnings.push(`media_alt has ${alts}/${images.length} alts (posts.mjs fill-alt).`);
    if (!images.length && !entry.video && !entry.media_url && !entry.video_url) errors.push('No image in the catalog yet.');
    const cleaner = skillScript(brand.dir, 'clean-image.mjs'); // shared at the skill root (legacy: the brand skill's own copy); brand independent
    for (const name of images) {
      const file = path.join(folder, name);
      if (path.basename(name) !== name || !fs.existsSync(file)) { errors.push(`Missing ${name}.`); continue; }
      const data = fs.readFileSync(file);
      const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const jpeg = data[0] === 255 && data[1] === 216;
      if (!png && !jpeg) { errors.push(`${name} is not PNG/JPEG.`); continue; }
      if (fs.existsSync(cleaner)) {
        const r = spawnSync(process.execPath, [cleaner, '--check', file], { encoding: 'utf8', windowsHide: true });
        if (r.status !== 0 || !/(SẠCH|CLEAN):/.test(r.stdout || '')) errors.push(`${name} still has metadata: ${(r.stdout || r.stderr || '').trim().slice(0, 300)}`);
      } else warnings.push('the skill has no scripts/clean-image.mjs: metadata check skipped');
    }
    if (entry.video && !fs.existsSync(path.join(folder, entry.video))) errors.push(`Missing ${entry.video}.`);
  }
  for (const k of ['media_url', 'video_url', 'video_thumbnail_url']) if (entry[k] && !/^https:\/\//.test(String(entry[k]))) errors.push(`${k} must be a public https link.`);
  return { errors: errors.length, results: [{ id: entry.id, errors, warnings }] };
}

// Posted (reconcile step, getScheduledPosts says PUBLISHED): status "published" + published.<network> in the register.
export function markPublished({ brand: brandId, post, date, url = '', network = '', lang = '' }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('--date must be yyyy-mm-dd.');
  if (url && !/^https?:\/\//.test(url)) throw new Error('--url must be an http(s) link.');
  const brand = loadBrand(brandId, { allowDisabled: true });
  return updatePosts(brand.id, (catalog) => {
    const entry = (catalog.posts || []).find((p) => p.id === post);
    if (!entry) throw new Error(`${post} is not in the tool post ledger (${postsCatalogFile(brand.id)}).`);
    const networks = network ? [network] : (entry.channels?.length ? entry.channels : Object.keys(entry.metricool || {}));
    entry.published = { ...(entry.published || {}) };
    for (const n of networks.length ? networks : ['facebook']) entry.published[n] = { date, ...(url ? { url } : {}), ...(lang ? { languages: lang.split(',') } : {}) };
    entry.status = 'published';
    catalog.updated = today(brand.timezone);
    return { brand: brand.id, post, status: entry.status, published: entry.published };
  });
}

export function unsend({ brand: brandId, post, reason = '', metricoolId = '', uuid = '', network = '' }) {
  if (!String(reason).trim()) throw new Error('--reason is required (why the post was pulled back).');
  const brand = loadBrand(brandId, { allowDisabled: true });
  return updatePosts(brand.id, (catalog) => {
    const entry = (catalog.posts || []).find((p) => p.id === post);
    if (!entry) throw new Error(`${post} is not in the tool post ledger (${postsCatalogFile(brand.id)}).`);
    if (entry.status === 'published') throw new Error(`${post} is already published: it cannot be unsent.`);
    const nets = network ? [network] : Object.keys(entry.metricool || {});
    if (!nets.length) throw new Error(`${post} has no Metricool id: nothing to unsend.`);
    const at = new Date().toISOString();
    entry.metricool_history ||= [];
    for (const n of nets) {
      const m = entry.metricool?.[n];
      if (!m) continue;
      entry.metricool_history.push({ network: n, ...m, unsent_at: at, reason: String(reason) });
      // The id it has in Metricool now (a person turned it into a draft there): also never matched again.
      if (metricoolId && String(metricoolId) !== String(m.id)) entry.metricool_history.push({ network: n, blog_id: m.blog_id, id: String(metricoolId), uuid: String(uuid || ''), draft: true, replaced_draft: String(m.id), unsent_at: at, reason: String(reason) });
      delete entry.metricool[n];
      if (entry.schedule) delete entry.schedule[n];
    }
    if (entry.metricool && !Object.keys(entry.metricool).length) delete entry.metricool;
    if (entry.schedule && !Object.keys(entry.schedule).length) delete entry.schedule;
    entry.status = 'approved';
    catalog.updated = today(brand.timezone);
    return { brand: brand.id, post, status: entry.status, history: entry.metricool_history, next: 'Delete or keep the Metricool draft(s) by hand; the next Publish approved sends this post fresh as a scheduled post.' };
  });
}

// Alt text for approved posts that have none (posts approved before Approve wrote media_alt): from their draft's idea.
export async function fillAlt(brandId) {
  const { altTexts } = await import('./writeback.mjs');
  const { findDraft } = await import('./lib.mjs');
  return updatePosts(brandId, (catalog) => {
    const filled = [];
    for (const p of catalog.posts || []) {
      const imgs = Array.isArray(p.images) && p.images.length ? p.images.length : 1, have = (Array.isArray(p.media_alt) ? p.media_alt : [p.media_alt]).filter(Boolean).length;
      if (have >= imgs || !p.draft) continue; // album: one alt per image
      try { p.media_alt = altTexts(findDraft(p.draft).draft).slice(0, imgs); filled.push({ post: p.id, alt: p.media_alt }); } catch {}
    }
    return { brand: brandId, filled };
  });
}

if (isMain(import.meta.url)) main(async () => {
  const args = parseArgs();
  const cmd = args._[0];
  const brandId = need(args, 'brand');
  if (cmd === 'list') return out({ brand: brandId, catalog: postsCatalogFile(brandId), posts: readPosts(brandId).posts || [] });
  if (cmd === 'check') { const r = checkPost(loadBrand(brandId, { allowDisabled: true }), need(args, 'post')); return out({ ok: !r.errors, ...r }); }
  if (cmd === 'mark-published') return out(markPublished({ brand: brandId, post: need(args, 'post'), date: need(args, 'date'), url: args.url === true ? '' : args.url || '', network: args.network === true ? '' : args.network || '', lang: args.lang === true ? '' : args.lang || '' }));
  if (cmd === 'fill-alt') return out(await fillAlt(brandId));
  if (cmd === 'unsend') return out(unsend({ brand: brandId, post: need(args, 'post'), reason: need(args, 'reason'), metricoolId: args['metricool-id'] === true ? '' : args['metricool-id'] || '', uuid: args.uuid === true ? '' : args.uuid || '', network: args.network === true ? '' : args.network || '' }));
  throw new Error('Commands: unsend --brand <id> --post POST-xx --reason .. [--metricool-id .. --uuid ..] | list --brand <id> | check --brand <id> --post POST-xx | mark-published --brand <id> --post POST-xx --date yyyy-mm-dd [--url ..] [--network ..] [--lang ..]');
});
