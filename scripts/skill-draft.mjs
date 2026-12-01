// The skill scan, after the crawl: drafts, the agent prompt, validation, diff, Accept / Discard, status, View, Add brand.
// Layout and rules: docs/SKILLS.md. Everything the scan produces lives under workspace/ (git-ignored):
//   workspace/skills-drafts/<id>/state.json          last scan time, parts, the draft waiting (if any), last error
//   workspace/skills-drafts/<id>/<ts>/                crawl/ (snapshots), files/ (the proposed generated files), draft.json, diff.json, prompt.txt
//   workspace/skills-history/<id>/<ts>/               the versions an Accept (or a data-only apply) replaced
// What a scan may change: brief.md (all sections except 10 and 11), brand.json (only the fields listed in its "_generated", default research.discovery keywords/hashtags/product_fit),
// sources/website-products.json (data only, applied after validation), sources/policies|brand/*.txt. NEVER rules/**, skills/_core/**, brief.md sections 10 and 11,
// or a <!-- manual:start --> ... <!-- manual:end --> block: the server restores those from the active version whatever the agent wrote.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { channelUrl, workspace, toolRoot, settings, readJson, writeJson, projectField, skillScript, skillScriptArgs, coreDirOf, brandsDirOf, today, metricoolBrands, saveMetricoolBrands, normalizeWebsite, brandDirsIn } from './lib.mjs';
import { postsDir } from './posts.mjs';
import { scanSite, PARTS } from './skill-scan.mjs';

export { PARTS };
export const GENERATED_FILES = ['brief.md', 'brand.json'];
export const DEFAULT_GENERATED_JSON = ['research.discovery.keywords', 'research.discovery.hashtags', 'research.discovery.product_fit'];
const PROTECTED_HEAD = /^##\s+(10|11)\./;
const TEXT_SOURCE = /^sources\/(policies|brand)\/(?!style-samples\.txt$)[\w.-]+\.(txt|md)$/; // style-samples.txt is pasted by hand: a scan never writes it
const MB = 1024 * 1024;

export const draftsDir = (id) => path.join(workspace, 'skills-drafts', id);
export const historyDir = (id) => path.join(workspace, 'skills-history', id);
const stateFile = (id) => path.join(draftsDir(id), 'state.json');
export const readState = (id) => readJson(stateFile(id), {});
const patchState = (id, patch) => { const s = { ...readState(id), ...patch }; writeJson(stateFile(id), s); return s; };
export const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-').replace('Z', '');
const sha = (t) => crypto.createHash('sha1').update(t).digest('hex');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const rel = (p) => p.split(path.sep).join('/');
const brandDirOf = (id) => path.join(brandsDirOf(), id);
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const must = (id) => { if (!ID.test(String(id || ''))) throw new Error('Invalid brand id.'); const d = brandDirOf(id); if (!fs.existsSync(path.join(d, 'brand.json'))) throw new Error(`No brand "${id}" in skills/brands/.`); return d; };
const copyDir = (a, b, skip = () => false) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { if (skip(e)) continue; const s = path.join(a, e.name), d = path.join(b, e.name); if (e.isDirectory()) copyDir(s, d, skip); else fs.copyFileSync(s, d); } };

// ----- brief.md protection -----
export function splitSections(md) {
  const parts = [], lines = String(md).split(/\r?\n/);
  let cur = { head: '', lines: [] };
  for (const l of lines) { if (/^##\s/.test(l)) { parts.push(cur); cur = { head: l, lines: [l] }; } else cur.lines.push(l); }
  parts.push(cur);
  return parts.map((p) => ({ head: p.head, text: p.lines.join('\n') }));
}
const MANUAL = /<!--\s*manual:start\s*-->[\s\S]*?<!--\s*manual:end\s*-->/g;
// The draft's brief.md with the protected parts put back from the active one. Returns { text, restored: [what] }.
export function protectBrief(draftMd, activeMd) {
  const restored = [];
  const act = splitSections(activeMd), num = (h) => (/^##\s+(\d+)\./.exec(h) || [])[1] || '';
  const draft = splitSections(draftMd).map((s) => {
    if (!PROTECTED_HEAD.test(s.head)) return s;
    const a = act.find((x) => num(x.head) === num(s.head));
    if (a && a.text !== s.text) { restored.push(`section ${num(s.head)}`); return { head: a.head, text: a.text }; }
    return s;
  });
  // a protected section the draft dropped is put back at the end
  for (const a of act) if (PROTECTED_HEAD.test(a.head) && !draft.some((s) => num(s.head) === num(a.head))) { draft.push(a); restored.push(`section ${num(a.head)} (missing)`); }
  let text = draft.map((s) => s.text).join('\n');
  const am = activeMd.match(MANUAL) || [], dm = text.match(MANUAL) || [];
  if (am.length) {
    if (am.length === dm.length) { let i = 0; text = text.replace(MANUAL, () => { const b = am[i++]; return b; }); if (dm.some((b, k) => b !== am[k])) restored.push('manual block'); }
    else { text = text.replace(MANUAL, '').replace(/\n+$/, '\n') + '\n' + am.join('\n') + '\n'; restored.push('manual blocks'); }
  }
  return { text, restored };
}
const getPath = (o, p) => p.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
const setPath = (o, p, v) => { const ks = p.split('.'); let x = o; for (const k of ks.slice(0, -1)) { if (!x[k] || typeof x[k] !== 'object') x[k] = {}; x = x[k]; } x[ks.at(-1)] = v; };
// brand.json: the active one with ONLY its generated fields taken from the draft.
export function mergeBrandJson(activeText, draftText) {
  const act = JSON.parse(activeText), dr = JSON.parse(draftText);
  const gens = Array.isArray(act._generated) && act._generated.length ? act._generated.map(String) : DEFAULT_GENERATED_JSON;
  const next = JSON.parse(JSON.stringify(act)), changed = [];
  for (const p of gens) { const v = getPath(dr, p); if (v !== undefined && JSON.stringify(v) !== JSON.stringify(getPath(act, p))) { setPath(next, p, v); changed.push(p); } }
  const ignored = Object.keys(dr).filter((k) => JSON.stringify(dr[k]) !== JSON.stringify(act[k]) && !gens.some((g) => g === k || g.startsWith(k + '.')));
  return { text: JSON.stringify(next, null, 2) + '\n', changed, ignored };
}

// ----- diff -----
export function lineDiff(a, b, ctx = 2) {
  const x = String(a ?? '').split(/\r?\n/), y = String(b ?? '').split(/\r?\n/);
  let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0; while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const A = x.slice(s, x.length - e), B = y.slice(s, y.length - e), ops = [];
  if (A.length * B.length > 4_000_000) { A.forEach((t) => ops.push(['-', t])); B.forEach((t) => ops.push(['+', t])); }
  else {
    const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) { if (i < n && j < m && A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; } else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { ops.push(['+', B[j++]]); } else ops.push(['-', A[i++]]); }
  }
  const all = [...x.slice(0, s).map((t) => [' ', t]), ...ops, ...x.slice(x.length - e).map((t) => [' ', t])];
  const added = all.filter((o) => o[0] === '+').length, removed = all.filter((o) => o[0] === '-').length;
  // a / b = the line number in the old / new text (the Changes overlay shows both gutters)
  let na = 0, nb = 0; const num = all.map((p) => (p[0] === '+' ? [null, ++nb] : p[0] === '-' ? [++na, null] : [++na, ++nb]));
  const ln = (k) => ({ t: all[k][0], s: all[k][1], a: num[k][0], b: num[k][1] });
  const hunks = []; let cur = null, tail = 0;
  all.forEach((o, k) => {
    if (o[0] !== ' ') { if (!cur) { cur = { lines: Array.from({ length: k - Math.max(0, k - ctx) }, (_, j) => ln(Math.max(0, k - ctx) + j)) }; hunks.push(cur); } cur.lines.push(ln(k)); tail = 0; }
    else if (cur) { if (tail < ctx) { cur.lines.push(ln(k)); tail++; } else { cur = null; } }
  });
  return { added, removed, hunks: hunks.slice(0, 60) };
}

// ----- validation: the skill's own check-skill on a staged copy (CORE linked, brand files = active + the draft's) -----
function link(target, p) { try { fs.symlinkSync(target, p, 'junction'); } catch { copyDir(target, p); } }
function stage(id, filesDir, stageRoot) {
  fs.rmSync(stageRoot, { recursive: true, force: true });
  const src = brandDirOf(id), dst = path.join(stageRoot, 'brands', id);
  fs.mkdirSync(dst, { recursive: true });
  link(coreDirOf(), path.join(stageRoot, '_core'));
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.name === 'assets' || e.name === 'local') link(s, d);
    else if (e.name === 'sources' && e.isDirectory()) { fs.mkdirSync(d); for (const c of fs.readdirSync(s, { withFileTypes: true })) { const cs = path.join(s, c.name), cd = path.join(d, c.name); if (c.isDirectory() && (c.name === 'inputs' || c.name === 'website')) link(cs, cd); else if (c.isDirectory()) copyDir(cs, cd); else fs.copyFileSync(cs, cd); } }
    else if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
  if (fs.existsSync(filesDir)) for (const f of walk(filesDir)) { const r = path.relative(filesDir, f), d = path.join(dst, r); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(f, d); }
  return stageRoot;
}
const walk = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); } catch { return []; } };
export function checkIn(skillsRoot, id) {
  const run = (args) => spawnSync(process.execPath, [skillScript('', 'check-skill.mjs'), ...skillScriptArgs(path.join(skillsRoot, 'brands', id), args)], { cwd: toolRoot, env: { ...process.env, SA_SKILLS_ROOT: skillsRoot }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const plain = run([]), ready = run(['--tool-ready']);
  const lines = (r, re) => String(r.stdout).split(/\r?\n/).filter((l) => re.test(l));
  return { ok: plain.status === 0, errors: lines(plain, /^(?:LỖI|ERROR) /).map((l) => l.replace(/^(?:LỖI|ERROR) /, '').trim()), warnings: lines(plain, /^(?:CẢNH BÁO|WARNING) /).map((l) => l.replace(/^(?:CẢNH BÁO|WARNING) /, '').trim()), tool_ready: ready.status === 0, missing: lines(ready, /^\s+- /).map((l) => l.replace(/^\s+- /, '').trim()), spawn_error: plain.error?.message || ready.error?.message || '' };
}

// ----- crawl phase + Products (data only) -----
const siteOf = (id) => { const w = normalizeWebsite(readJson(path.join(brandDirOf(id), 'brand.json'), {}).website); if (w) return w; const md = read(path.join(brandDirOf(id), 'brief.md')) || ''; const s = projectField(md, 'Website').split(/\s/)[0]; return /^https?:\/\//.test(s) ? s : ''; };
export function applyProducts(id, feed, at = stamp()) {
  const dir = must(id), file = path.join(dir, 'sources', 'website-products.json');
  if (!feed || !Array.isArray(feed.products) || !feed.products.length) throw new Error('Products: the crawl returned no products; the old list is kept.');
  const old = readJson(file, null);
  if (old?.products?.length > 10 && feed.products.length < old.products.length * 0.5) throw new Error(`Products: ${feed.products.length} found against ${old.products.length} before (more than half gone): looks wrong, the old list is kept.`);
  if (fs.existsSync(file)) { const keep = path.join(historyDir(id), at, 'sources'); fs.mkdirSync(keep, { recursive: true }); fs.copyFileSync(file, path.join(keep, 'website-products.json')); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(feed, null, 2) + '\n');
  spawnSync(process.execPath, [skillScript(dir, 'manifest.mjs'), ...skillScriptArgs(dir)], { cwd: toolRoot, encoding: 'utf8', windowsHide: true });
  return { products: feed.products.length, collections: (feed.collections || []).length, before: old?.products?.length ?? 0, source: feed.source || '' };
}

// Step 1 of a scan: the crawl, Products applied. Returns { ts, dir, parts, needs_agent, applied }.
export async function crawlPhase({ id, parts = PARTS, fetchImpl, delayMs, maxPages, sleep, log = () => {}, step = () => {} } = {}) {
  must(id);
  parts = [...new Set(parts)].filter((p) => PARTS.includes(p)); if (!parts.length) throw new Error('Choose at least one part to scan.');
  const site = siteOf(id); if (!site) throw Object.assign(new Error('This brand has no website yet: type it in the Website field of its card first.'), { code: 'NO_WEBSITE' });
  const ts = stamp(), dir = path.join(draftsDir(id), ts);
  fs.mkdirSync(dir, { recursive: true });
  const draft = { id, ts, parts, status: 'crawling', created: new Date().toISOString(), site };
  writeJson(path.join(dir, 'draft.json'), draft); patchState(id, { running: { ts, parts, phase: 'crawling', at: draft.created } });
  step('crawling');
  // social profile links the person already typed in the brand (channels[].url), read together with the ones found on the website
  const socialUrls = {}; for (const ch of readJson(path.join(brandDirOf(id), 'brand.json'), {}).channels || []) if (ch?.network && /^https?:\/\//.test(ch.url || '')) socialUrls[ch.network] ||= ch.url;
  const r = await scanSite({ site, parts, outDir: dir, postsRoot: postsDir(id), socialUrls, fetchImpl, delayMs, maxPages, sleep, log, progress: (t) => step('crawling', t) });
  const applied = {};
  if (parts.includes('products')) {
    try { applied.products = applyProducts(id, r.feed, ts); } catch (e) { applied.products_error = e.message; }
    step('products');
  }
  const needsAgent = parts.some((p) => p !== 'products') && !!r.facts;
  const crawl = { requests: r.requests, pages: r.pages.length, skipped: r.skipped.length, robots: r.robots, products: r.products || null, sitemap: r.sitemap || null, social_readable: r.voice?.readable_sources ?? null };
  const base = {}; for (const f of GENERATED_FILES) base[f] = sha(read(path.join(brandDirOf(id), f)) ?? '');
  writeJson(path.join(dir, 'base.json'), base);
  writeJson(path.join(dir, 'draft.json'), { ...draft, status: needsAgent ? 'writing' : 'done', crawl, applied });
  patchState(id, { last_scan: new Date().toISOString(), last_parts: parts, last_error: applied.products_error || '', ...(needsAgent ? { running: { ts, parts, phase: 'writing', at: draft.created } } : { running: null }) });
  return { ts, dir, parts, needs_agent: needsAgent, applied, crawl };
}

// ----- the agent prompt: prompts/skill-scan.md filled with this scan's paths (server-built; the UI has no prompt text) -----
export const SCAN_STEPS = {
  store: 'STORE INFO: from the static pages, facts.json (`mentions` are candidates, verify on the page) and sitemap.json refresh brief.md section 1 (Website, industry, market only when the site says it), section 2 (tagline, promise, logo meaning, colours and fonts only when the site states them, word for word), section 6 (shipping, returns, warranty, payment, production time, policies: each fact with its page URL and date in brackets), section 7 (contact email/phone and the social links; mirror a social link into brand.json channels[].url only for a network that is already listed there), section 9 (only the files that really exist in assets/: logo, avatar and cover, photos; assets are read, never changed), sections 12 and 13 (what is now sourced, what is still missing, what the scan did not cover).',
  voice: 'BRAND VOICE: section 5 of this prompt, written into brief.md section 2 (core values), 3 (all its lines: personality, address, Nên/Tránh, words not to use, sentence rhythm, vocabulary, emoji/hashtag/CTA, sample sentences with URLs, confidence line), 4 (customers and occasions) and 8 (fixed hashtag, hashtags by theme, CTA direction, seasonal themes); in brand.json only these fields: {{GENERATED}}.',
  products: 'PRODUCTS: the product list was already refreshed by the tool (products.json). Refresh brief.md section 5 (categories, materials, size and price reference) from products.json and product-details.json (section 7 of this prompt).',
};
const metricoolBlog = (id) => { try { return String((metricoolBrands().brands || []).find((b) => b.skill_id === id)?.blog_id || ''); } catch { return ''; } };
const metricoolText = (blog, crawl) => blog
  ? `This brand is linked to Metricool (blogId ${blog}). If a Metricool connector is available, READ its already published posts of that blogId only: getScheduledPosts for the last 90 days (published ones), and getAnalyticsDataByMetrics only if you need engagement numbers. Keep at most 40: caption text, network, date, hashtags, engagement if given, and mark each post origin "tool" when its text matches a post in social-posts.json posts[] with origin tool, else "human". Save them as ${path.join(crawl, 'metricool-posts.json')} {"source":"metricool","blog_id":"${blog}","posts":[...]} . You may ONLY read: never create, update, schedule or delete anything on Metricool, never use another blogId. No connector, the brand not found, or no posts: write nothing and report "not in metricool" in section 13.`
  : 'This brand has no Metricool blogId in the tool: skip this step and report "not in metricool" in section 13.';
export function buildPrompt({ id, ts, parts }) {
  const dir = brandDirOf(id), core = coreDirOf(), d = path.join(draftsDir(id), ts), files = path.join(d, 'files'), crawl = path.join(d, 'crawl');
  const name = readJson(path.join(dir, 'brand.json'), {}).brand || id;
  fs.mkdirSync(files, { recursive: true });
  for (const f of GENERATED_FILES) { const t = read(path.join(dir, f)); if (t !== null) { fs.mkdirSync(path.dirname(path.join(files, f)), { recursive: true }); fs.writeFileSync(path.join(files, f), t); } }
  const gens = (() => { const a = readJson(path.join(dir, 'brand.json'), {})._generated; return Array.isArray(a) && a.length ? a : DEFAULT_GENERATED_JSON; })().join(', ');
  const fill = (t, v) => t.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in v ? v[k] : m));
  const vars = { BRAND: name, ID: id, PARTS: parts.join(', '), PARTS_DONE: parts.join(', '), DATE: ts.slice(0, 10), TODAY: today(), TOOL: toolRoot, CORE: core, CORE_SKILL: path.join(core, 'SKILL.md'), CORE_REFS: path.join(core, 'references') + path.sep, CORE_README: path.join(core, 'README.md'), CORE_BRIEF: path.join(core, 'templates', 'brief.md'), CORE_JSON: path.join(core, 'templates', 'brand.json'), BRAND_FILES: ['brief.md', 'brand.json'].map((f) => path.join(dir, f)).join(', '), BRAND_RULES: path.join(dir, 'rules') + path.sep, STYLE_SAMPLES: path.join(dir, 'sources', 'brand', 'style-samples.txt'), BRAND_DIR: dir, CRAWL: crawl + path.sep, FILES: files + path.sep, GENERATED: gens, METRICOOL: metricoolText(metricoolBlog(id), crawl) };
  vars.STEPS = parts.map((p, i) => `${i + 1}. ${fill(SCAN_STEPS[p], vars)}`).join('\n');
  const text = fill(fs.readFileSync(path.join(toolRoot, 'prompts', 'skill-scan.md'), 'utf8'), vars);
  fs.writeFileSync(path.join(d, 'prompt.txt'), text);
  return text;
}

// A stand-in for the agent (dry run / tests): writes a small, plausible change into the working copy. tamper: also tries to break the protection.
export function fakeAgent({ id, ts, tamper = false }) {
  const d = path.join(draftsDir(id), ts), files = path.join(d, 'files');
  const facts = readJson(path.join(d, 'crawl', 'facts.json'), {});
  let brief = read(path.join(files, 'brief.md')) ?? '';
  const day = today();
  brief = /^Cập nhật:/m.test(brief) ? brief.replace(/^Cập nhật:[^\n]*?\./m, `Cập nhật: ${day}.`) : brief;
  const note = `- Quét website ${day}: ${facts.title ? `"${facts.title}"` : 'trang chủ'}${facts.description ? `, mô tả: ${facts.description.slice(0, 120)}` : ''} (dry-run, nội dung mẫu).`;
  brief = brief.replace(/(^## 12\.[^\n]*\n)/m, `$1${note}\n`);
  if (tamper) brief = brief.replace(/(^## 11\.[^\n]*\n)/m, '$1- ĐÃ BỊ SỬA bởi agent giả (phải bị khôi phục).\n');
  fs.writeFileSync(path.join(files, 'brief.md'), brief);
  if (tamper) { fs.mkdirSync(path.join(files, 'rules'), { recursive: true }); fs.writeFileSync(path.join(files, 'rules', 'manual.md'), 'xóa hết luật'); }
  return { text: 'dry-run: wrote brief.md in the working copy.' };
}

// ----- after the agent: protect, validate, diff -----
export function finalize({ id, ts, agentOk = true, agentText = '' }) {
  const dir = must(id), d = path.join(draftsDir(id), ts), files = path.join(d, 'files');
  const meta = readJson(path.join(d, 'draft.json'), {}), base = readJson(path.join(d, 'base.json'), {});
  const set = (patch) => { writeJson(path.join(d, 'draft.json'), { ...readJson(path.join(d, 'draft.json'), {}), ...patch }); };
  const done = (status, extra = {}) => { set({ status, ...extra }); patchState(id, { running: null, last_scan: new Date().toISOString(), draft: status === 'ready' ? ts : null, last_error: status === 'failed' ? extra.error || '' : '' }); return { status, ...extra }; };
  if (!agentOk) return done('failed', { error: agentText || 'The agent run did not finish.' });
  if (!fs.existsSync(files)) return done('failed', { error: 'The agent wrote nothing.' });
  set({ status: 'validating', agent_report: String(agentText).slice(0, 2000) });
  const notes = [], changed = [];
  const stagedFiles = path.join(d, 'files-final');
  fs.rmSync(stagedFiles, { recursive: true, force: true });
  const put = (r, text) => { const f = path.join(stagedFiles, r); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const f of walk(files)) {
    const r = rel(path.relative(files, f)), draftText = read(f), activeText = read(path.join(dir, r));
    if (draftText === activeText) continue;
    if (r === 'brief.md') { const p = protectBrief(draftText, activeText ?? ''); if (p.restored.length) notes.push(`brief.md: restored ${p.restored.join(', ')} (not editable by a scan)`); if (p.text !== activeText) put(r, p.text); }
    else if (r === 'brand.json') {
      try { const m = mergeBrandJson(activeText ?? '{}', draftText); if (m.ignored.length) notes.push(`brand.json: ignored changes to ${m.ignored.join(', ')} (not generated fields)`); if (m.text !== activeText && m.changed.length) put(r, m.text); }
      catch (e) { return done('failed', { error: `brand.json from the agent is not valid JSON: ${e.message}`, notes }); }
    } else if (TEXT_SOURCE.test(r)) put(r, draftText);
    else notes.push(`${r}: ignored (a scan may not write this file)`);
  }
  const out = [];
  for (const f of walk(stagedFiles)) { const r = rel(path.relative(stagedFiles, f)), cur = read(path.join(dir, r)); if (cur === read(f)) continue; if (base[r] !== undefined && sha(cur ?? '') !== base[r]) return done('failed', { error: `${r} changed while the scan ran: scan again.` }); out.push(r); }
  if (!out.length) { fs.rmSync(stagedFiles, { recursive: true, force: true }); return done('nochange', { notes, message: 'Nothing new: the skill already matches the website.' }); }
  const before = checkIn(path.dirname(path.dirname(dir)), id);
  const sroot = stage(id, stagedFiles, path.join(d, 'stage'));
  const after = checkIn(sroot, id);
  fs.rmSync(sroot, { recursive: true, force: true });
  const problems = [...after.errors, ...(before.tool_ready && !after.tool_ready ? after.missing.map((m) => 'missing: ' + m) : [])];
  const diff = out.map((r) => { const dd = lineDiff(read(path.join(dir, r)), read(path.join(stagedFiles, r))); return { file: r, status: read(path.join(dir, r)) === null ? 'new' : 'changed', added: dd.added, removed: dd.removed, hunks: dd.hunks }; });
  writeJson(path.join(d, 'diff.json'), { files: diff, notes });
  set({ check: { ok: after.ok, tool_ready: after.tool_ready, errors: after.errors, warnings: after.warnings, missing: after.missing, was_ready: before.tool_ready } });
  if (problems.length) return done('failed', { error: `Validation (check-skill) failed: ${problems.slice(0, 5).join(' | ')}`, problems, notes, files: diff.map(({ hunks, ...x }) => x) });
  return done('ready', { notes, files: diff.map(({ hunks, ...x }) => x) });
}

export function draftInfo(id, ts = readState(id).draft) {
  if (!ts) return null;
  const d = path.join(draftsDir(id), ts), meta = readJson(path.join(d, 'draft.json'), null);
  if (!meta) return null;
  return { ...meta, diff: readJson(path.join(d, 'diff.json'), { files: [], notes: [] }) };
}
export function acceptDraft(id, ts = readState(id).draft) {
  const dir = must(id);
  if (!ts) throw new Error('No draft is waiting for this brand.');
  const d = path.join(draftsDir(id), ts), meta = readJson(path.join(d, 'draft.json'), {}), base = readJson(path.join(d, 'base.json'), {}), fin = path.join(d, 'files-final');
  if (meta.status !== 'ready') throw new Error(`The draft is ${meta.status || 'missing'}, not ready to accept.`);
  const list = walk(fin).map((f) => rel(path.relative(fin, f)));
  for (const r of list) if (base[r] !== undefined && sha(read(path.join(dir, r)) ?? '') !== base[r]) throw new Error(`${r} changed since the scan: discard this draft and scan again.`);
  const keep = path.join(historyDir(id), stamp());
  const done = [];
  try {
    for (const r of list) {
      const target = path.join(dir, r);
      if (fs.existsSync(target)) { fs.mkdirSync(path.dirname(path.join(keep, r)), { recursive: true }); fs.copyFileSync(target, path.join(keep, r)); }
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(path.join(fin, r), target); done.push(r);
    }
    const chk = checkIn(path.dirname(path.dirname(dir)), id);
    if (!chk.ok) throw new Error('check-skill failed after applying: ' + chk.errors.slice(0, 3).join(' | '));
  } catch (e) {
    for (const r of done) { const old = path.join(keep, r); if (fs.existsSync(old)) fs.copyFileSync(old, path.join(dir, r)); else fs.rmSync(path.join(dir, r), { force: true }); }
    throw e;
  }
  writeJson(path.join(d, 'draft.json'), { ...meta, status: 'accepted', accepted: new Date().toISOString(), replaced_in: rel(path.relative(workspace, keep)) });
  patchState(id, { draft: null, last_accept: new Date().toISOString() });
  spawnSync(process.execPath, [skillScript(dir, 'manifest.mjs'), ...skillScriptArgs(dir)], { cwd: toolRoot, encoding: 'utf8', windowsHide: true });
  return { accepted: list, history: keep };
}
export function discardDraft(id, ts = readState(id).draft) {
  must(id);
  if (!ts) throw new Error('No draft is waiting for this brand.');
  const f = path.join(draftsDir(id), ts, 'draft.json'), meta = readJson(f, null);
  if (meta) writeJson(f, { ...meta, status: 'discarded', discarded: new Date().toISOString() });
  patchState(id, { draft: null });
  return { discarded: ts };
}

// ----- status chip, View, Add brand -----
export function skillStatus(b, { now = Date.now() } = {}) {
  const id = b.id, st = readState(id), draft = st.draft ? draftInfo(id, st.draft) : null;
  let last = st.last_scan || null;
  if (!last) { try { last = fs.statSync(path.join(b.dir, 'brief.md')).mtime.toISOString(); } catch {} }
  const days = last ? Math.max(0, Math.floor((now - Date.parse(last)) / 86400000)) : null;
  const limit = Number(settings().skills?.outdated_days) > 0 ? Number(settings().skills.outdated_days) : 30;
  const waiting = draft?.status === 'ready';
  const status = waiting ? 'draft' : !b.ready ? 'missing' : days !== null && days > limit ? 'outdated' : 'ready';
  const label = { draft: 'Draft waiting', missing: 'Missing', outdated: `Outdated since ${Math.max(1, days - limit)} days`, ready: 'Ready' }[status];
  const bjson = readJson(path.join(b.dir, 'brand.json'), {});
  return { id, status, label, days, website: normalizeWebsite(bjson.website) || (siteOf(id) || ''), networks: arr(bjson.metricool?.networks), last_scan: st.last_scan || null, last_scan_guess: !st.last_scan, parts: st.last_parts || [], problems: status === 'missing' ? (b.problems || []).slice(0, 4) : [], last_error: st.last_error || '', running: st.running || null,
    draft: waiting ? { ts: draft.ts, parts: draft.parts, created: draft.created, files: (draft.files || draft.diff?.files || []).map((x) => ({ file: x.file, status: x.status, added: x.added, removed: x.removed })), notes: draft.notes || draft.diff?.notes || [] } : null };
}
const arr = (x) => (Array.isArray(x) ? x : []);
export function viewBrand(id) {
  const dir = must(id);
  const rules = fs.existsSync(path.join(dir, 'rules')) ? walk(path.join(dir, 'rules')).map((f) => ({ name: rel(path.relative(dir, f)), text: (read(f) || '').slice(0, 60000) })) : [];
  return { id, brief: (read(path.join(dir, 'brief.md')) || '').slice(0, 200000), rules };
}
export function createBrand({ name, site = '', id: wantId = '', metricool = null }) {
  const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  name = String(name || '').trim(); if (!name || name.length > 80) throw new Error('Brand name is required (up to 80 characters).');
  const id = wantId || plain(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); if (!ID.test(id)) throw new Error('The name does not make a valid id (letters or digits needed).');
  if (site && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(site)) throw new Error('Website must start with https:// (or http://).');
  site = site ? normalizeWebsite(site) : '';
  const out = brandDirOf(id);
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`The brand "${id}" already exists.`);
  const tpl = (f) => read(path.join(coreDirOf(), 'templates', f)) ?? '';
  if (!tpl('brief.md') || !tpl('brand.json')) throw new Error('skills/_core/templates is missing brief.md or brand.json (restore skills/_core/templates).');
  const username = plain(name).replace(/[^a-z0-9]/g, '');
  const fill = (t) => t.replaceAll('{{TEN_DU_AN}}', name).replaceAll('{{NGAY}}', today()).replaceAll('{{USERNAME}}', username);
  const put = (p, t) => { fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true }); fs.writeFileSync(path.join(out, p), t); };
  let brief = fill(tpl('brief.md'));
  if (site) brief = brief.replace(/^(- Website(?:[ \t]*\([^)\n]*\))*[ \t]*:)[ \t]*$/m, `$1 ${site}`);
  const bj = JSON.parse(fill(tpl('brand.json')));
  bj.enabled = false; // stays off until the first scan is accepted and the person switches it on
  if (site) bj.website = site;
  if (metricool) bj.metricool = { ...(bj.metricool || {}), ...metricool };
  put('brief.md', brief); put('brand.json', JSON.stringify(bj, null, 2) + '\n');
  put('rules/manual.md', `<!-- ${id}: hand-written rules of this brand (caption, image, hashtag, website line). A scan NEVER overwrites this file. -->\n`);
  for (const d of ['sources/brand', 'sources/policies', 'sources/website', 'assets/logo', 'assets/social', 'assets/photos']) fs.mkdirSync(path.join(out, d), { recursive: true });
  spawnSync(process.execPath, [skillScript(out, 'manifest.mjs'), ...skillScriptArgs(out)], { cwd: toolRoot, encoding: 'utf8', windowsHide: true });
  return { id, dir: out, site };
}

// ----- Metricool is the default source of brands -----
// After a sync (and on demand): every Metricool brand that is still in the account gets a brand folder skills/brands/<id>/ made from the CORE templates
// (enabled: false). The link is stored both ways: brand.json metricool { blog_id, user_id, name, networks } and metricool-brands.json skill_id.
// Existing folders are matched by blog_id (or the stored skill_id) and keep their id; nothing is ever enabled, scanned or posted here.
const slugOf = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function mapMetricoolBrands() {
  const cfg = metricoolBrands(), out = { created: [], linked: [], updated: [] };
  if (!Array.isArray(cfg.brands) || !cfg.brands.length) return out;
  const byBlog = new Map();
  for (const d of brandDirsIn(brandsDirOf())) { const b = readJson(path.join(d, 'brand.json'), {}); const k = String(b.metricool?.blog_id || ''); if (k) byBlog.set(k, path.basename(d)); }
  const user = String(cfg.account?.user_id || '');
  let changed = false;
  const brands = cfg.brands.map((b) => {
    if (b.removed || !b.blog_id) return b;
    const blog = String(b.blog_id);
    let id = b.skill_id && fs.existsSync(path.join(brandDirOf(b.skill_id), 'brand.json')) ? b.skill_id : byBlog.get(blog) || '';
    const meta = { blog_id: blog, ...(user ? { user_id: user } : {}), name: b.name };
    if (!id) {
      id = slugOf(b.name) || 'brand-' + blog;
      if (fs.existsSync(brandDirOf(id))) id = id + '-' + blog;
      createBrand({ name: b.name, site: normalizeWebsite(b.website), id, metricool: { ...meta, networks: b.networks || [] } });
      out.created.push(id);
    } else {
      const file = path.join(brandDirOf(id), 'brand.json'), bj = readJson(file, null);
      if (bj) {
        const m0 = bj.metricool && typeof bj.metricool === 'object' ? bj.metricool : {}, m1 = { ...m0 };
        for (const [k, v] of Object.entries(meta)) if (!m1[k]) m1[k] = v;
        if (Array.isArray(b.networks) && b.networks.length) m1.networks = b.networks;
        // Channels follow Metricool: a connected network the skill does not list yet is ADDED (enabled: false: posting stays the person's choice); an existing one only gets the account/url it lacks. Nothing is removed or switched on.
        const chans = Array.isArray(bj.channels) ? bj.channels.map((c) => ({ ...c })) : [];
        const lang0 = Array.isArray(chans[0]?.lang) && chans[0].lang.length ? chans[0].lang : ['en'];
        for (const n of Array.isArray(b.networks) ? b.networks : []) {
          const account = b.accounts?.[n] || '', url = channelUrl(n, account), have = chans.find((c) => String(c.network).toLowerCase() === n);
          if (have) { if (!have.account && account) have.account = account; if (!have.url && url) have.url = url; }
          else chans.push({ network: n, account, ...(url ? { url } : {}), lang: lang0, enabled: false });
        }
        const next = { ...bj, metricool: m1, ...(chans.length ? { channels: chans } : {}) };
        if (!normalizeWebsite(bj.website) && normalizeWebsite(b.website)) next.website = normalizeWebsite(b.website);
        if (JSON.stringify(next) !== JSON.stringify(bj)) { fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n'); out.updated.push(id); }
      }
      if (b.skill_id !== id) out.linked.push(id);
    }
    if (b.skill_id === id) return b;
    changed = true;
    return { ...b, skill_id: id };
  });
  if (changed) saveMetricoolBrands({ ...cfg, brands });
  return out;
}
// The one-time Website field of a card: stored in brand.json `website` (and the empty Website line of brief.md). Validated http(s); once saved it is not asked again.
export function setWebsite(id, value) {
  const dir = must(id), site = normalizeWebsite(value);
  if (!site) throw new Error('The website must be an http(s) address, for example https://example.com');
  const file = path.join(dir, 'brand.json'), bj = readJson(file, {});
  fs.writeFileSync(file, JSON.stringify({ ...bj, website: site }, null, 2) + '\n');
  const bf = path.join(dir, 'brief.md'), md = read(bf);
  if (md !== null) { const next = md.replace(/^(- Website(?:[ \t]*\([^)\n]*\))*[ \t]*:)[ \t]*$/m, `$1 ${site}`); if (next !== md) fs.writeFileSync(bf, next); }
  return { website: site };
}
