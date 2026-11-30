// One-off, idempotent: bring the brand skills INSIDE the tool (skills/). Never deletes anything, never writes into the source folder.
//   node scripts/migrate-skills.mjs [--from <brand-content-skills>] [--to <skills folder>] [--brands a,b] [--dry-run | --apply]
//        [--workspace-config [--workspace <dir>]] [--workspace-only] [--force]
//   (no flag = dry run; --apply writes into --to only; --workspace-config also cleans workspace/settings.json (drops the old skillsRoot / brandsRoot keys) and workspace/metricool-brands.json (drops skill_path: a brand
//   is mapped to skills/brands/<skill_id> only), keeping a .bak-skills copy; idempotent; --workspace-only does just that step, without the source folder)
// Source S = brand-content-skills (SKILL.md, README.md, standard/, references/, templates/, agents/, brands/<id>/{project,context.md,products.json,...}).
// Target (default <tool>/skills): _core/ (the shared CORE) and brands/<id>/ {brand.json, brief.md, rules/, context.md, sources/, assets/}.
// COPIED per brand: project/project.md -> brief.md, project/social.json -> brand.json, project/website-products.json -> rules/website-products.json (the selection rules),
//   project/sources/** (assets/ -> assets/, the rest -> sources/), context.md, products.json -> sources/website-products.json (the generated product list).
//   sources/inputs/ (per-job reference images, tens of MB) only when brand.json lists it in product_images.sources: it goes to sources/inputs/, a git-ignored folder.
// NOT copied: posts/, published/, covers/, local/ (runtime data, GB), catalog.json (the tool keeps its own register under workspace/posts/<brand>/), scripts/ (the adapted ones ship in scripts/skill/),
//   TOOL-CONTRACT.md (now docs/SKILLS.md). Existing files at the target are kept (re-running never overwrites an in-tool edit; --force overwrites the copies).
// Text paths are rewritten (project/project.md -> brief.md, project/social.json -> brand.json, project/sources/assets/ -> assets/, project/sources/ -> sources/, brands/<id>/local/ -> local/, ...).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { toolRoot, parseArgs, readJson, writeJson, isMain } from './lib.mjs';

const CORE_FILES = ['SKILL.md', 'README.md', 'agents', 'standard', 'references', 'templates'];
const TEXT = /\.(md|json|txt|yaml|yml|html|csv)$/i;
const MB = 1024 * 1024;

// Path/name rewrite for text that mentions the old layout (longest first).
export const RULES = [
  [/brands\/<id>\/project\/sources\/assets\//g, 'brands/<id>/assets/'], [/brands\/<id>\/project\/sources\//g, 'brands/<id>/sources/'],
  [/brands\/<id>\/project\/project\.md/g, 'brands/<id>/brief.md'], [/brands\/<id>\/project\/social\.json/g, 'brands/<id>/brand.json'],
  [/brands\/<id>\/project\/website-products\.json/g, 'brands/<id>/rules/website-products.json'], [/brands\/<id>\/project\//g, 'brands/<id>/'],
  [/project\/sources\/assets\//g, 'assets/'], [/project\/sources\/assets/g, 'assets'], [/project\/sources\//g, 'sources/'], [/project\/sources/g, 'sources'],
  [/project\/website-products\.json/g, 'rules/website-products.json'], [/project\/project\.md/g, 'brief.md'], [/project\/social\.json/g, 'brand.json'],
  [/brands\/[a-z0-9-]+\/local\//g, 'local/'], [/(?<!skill\/)\bscripts\/(check-skill|check-post|clean-image|manifest|mark-published|new-brand|product-source|sync-product-links|_brand)\.mjs/g, 'scripts/skill/$1.mjs'], [/\bproject\.md\b/g, 'brief.md'], [/\bsocial\.json\b/g, 'brand.json'],
];
export const mapText = (s) => RULES.reduce((t, [re, to]) => t.replace(re, to), String(s));

const rel = (p) => p.split(path.sep).join('/');
function size(p) { try { const st = fs.statSync(p); return st.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + size(path.join(p, f)), 0) : st.size; } catch { return 0; } }
const walk = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); } catch { return []; } };

export function plan({ from, to, brands = null, force = false }) {
  const acts = []; // { op: 'copy'|'write'|'mkdir', src?, dst, text?, bytes, note, state: 'new'|'exists'|'overwrite' }
  const skipped = [];
  const add = (a) => { const exists = fs.existsSync(a.dst); acts.push({ ...a, state: exists ? (force ? 'overwrite' : 'exists') : 'new' }); };
  const copyTree = (srcDir, dstDir, { transform = false, skip = () => false } = {}) => {
    for (const f of walk(srcDir)) {
      const r = path.relative(srcDir, f);
      if (skip(rel(r))) continue;
      const dst = path.join(dstDir, r);
      if (transform && TEXT.test(f)) add({ op: 'write', src: f, dst, text: mapText(fs.readFileSync(f, 'utf8')), bytes: size(f) });
      else add({ op: 'copy', src: f, dst, bytes: size(f) });
    }
  };
  // CORE
  const core = path.join(to, '_core');
  for (const n of CORE_FILES) {
    const src = path.join(from, n);
    if (!fs.existsSync(src)) continue;
    if (n === 'templates') {
      for (const f of fs.readdirSync(src)) {
        if (f === 'catalog.json') { skipped.push({ path: path.join(src, f), bytes: size(path.join(src, f)), why: 'the tool keeps its own register' }); continue; }
        const name = f === 'project.md' ? 'brief.md' : f === 'social.json' ? 'brand.json' : f;
        add({ op: 'write', src: path.join(src, f), dst: path.join(core, 'templates', name), text: mapText(fs.readFileSync(path.join(src, f), 'utf8')), bytes: size(path.join(src, f)) });
      }
    } else if (fs.statSync(src).isDirectory()) copyTree(src, path.join(core, n), { transform: true });
    else add({ op: 'write', src, dst: path.join(core, n), text: n === 'SKILL.md' ? coreHeader(mapText(fs.readFileSync(src, 'utf8'))) : mapText(fs.readFileSync(src, 'utf8')), bytes: size(src) });
  }
  // BRANDS
  const bdir = path.join(from, 'brands');
  const ids = fs.existsSync(bdir) ? fs.readdirSync(bdir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort() : [];
  const report = [];
  for (const id of ids) {
    if (brands && !brands.includes(id)) continue;
    const B = path.join(bdir, id), P = path.join(B, 'project'), T = path.join(to, 'brands', id);
    if (!fs.existsSync(path.join(P, 'social.json'))) { skipped.push({ path: B, bytes: 0, why: 'no project/social.json' }); continue; }
    const before = acts.length;
    const socialRaw = fs.readFileSync(path.join(P, 'social.json'), 'utf8');
    let social = {}; try { social = JSON.parse(socialRaw); } catch {}
    const wantsInputs = (social.product_images?.sources || []).some((x) => /^project\/sources\/inputs\/?/.test(String(x?.path || '')));
    add({ op: 'write', src: path.join(P, 'social.json'), dst: path.join(T, 'brand.json'), text: mapText(socialRaw).replace(/"(?:project|sources)\/inputs\/?"/g, '"sources/inputs/"'), bytes: size(path.join(P, 'social.json')) });
    if (fs.existsSync(path.join(P, 'project.md'))) add({ op: 'write', src: path.join(P, 'project.md'), dst: path.join(T, 'brief.md'), text: mapText(fs.readFileSync(path.join(P, 'project.md'), 'utf8')), bytes: size(path.join(P, 'project.md')) });
    if (fs.existsSync(path.join(P, 'website-products.json'))) add({ op: 'write', src: path.join(P, 'website-products.json'), dst: path.join(T, 'rules', 'website-products.json'), text: mapText(fs.readFileSync(path.join(P, 'website-products.json'), 'utf8')), bytes: size(path.join(P, 'website-products.json')) });
    if (fs.existsSync(path.join(B, 'context.md'))) add({ op: 'write', src: path.join(B, 'context.md'), dst: path.join(T, 'context.md'), text: mapText(fs.readFileSync(path.join(B, 'context.md'), 'utf8')), bytes: size(path.join(B, 'context.md')) });
    if (fs.existsSync(path.join(B, 'products.json'))) add({ op: 'copy', src: path.join(B, 'products.json'), dst: path.join(T, 'sources', 'website-products.json'), bytes: size(path.join(B, 'products.json')) });
    add({ op: 'write', dst: path.join(T, 'rules', 'manual.md'), text: MANUAL_HEADER(id), bytes: 0 });
    const S = path.join(P, 'sources');
    if (fs.existsSync(S)) {
      copyTree(path.join(S, 'assets'), path.join(T, 'assets'));
      const inputs = path.join(S, 'inputs');
      copyTree(S, path.join(T, 'sources'), { transform: false, skip: (r) => r === 'manifest.json' || r.startsWith('assets/') || (r.startsWith('inputs/') && !wantsInputs) });
      if (!wantsInputs && fs.existsSync(inputs)) skipped.push({ path: inputs, bytes: size(inputs), why: 'per-job reference images, not listed in brand.json product_images.sources' });
    }
    for (const d of ['sources', 'assets']) add({ op: 'mkdir', dst: path.join(T, d), bytes: 0 });
    for (const d of ['posts', 'published', 'covers', 'local']) if (fs.existsSync(path.join(B, d))) skipped.push({ path: path.join(B, d), bytes: size(path.join(B, d)), why: 'runtime data, stays outside' });
    if (fs.existsSync(path.join(B, 'catalog.json'))) skipped.push({ path: path.join(B, 'catalog.json'), bytes: size(path.join(B, 'catalog.json')), why: 'the tool keeps its own register' });
    report.push({ id, files: acts.length - before, bytes: acts.slice(before).reduce((n, a) => n + a.bytes, 0), inputs_copied: wantsInputs });
  }
  return { acts, skipped, report, ids };
}

const MANUAL_HEADER = (id) => `<!-- ${id}: hand-written rules of this brand (caption, image, hashtag, website line). A scan NEVER overwrites this file.
     Nothing was separable from the old project.md when it was migrated: the brand's rules are still in brief.md sections 8, 10 and 11
     (the scan keeps sections 10 and 11 as they are). Move or add rules here when you want them protected from a rewrite. -->
`;
// The CORE SKILL.md still describes the old layout; this header says how to read it inside the tool.
const coreHeader = (text) => text.replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n)/, `$1
> **Trong social-autopilot (skills nằm trong tool):** đường dẫn \`brands/<id>/...\` tính từ thư mục \`skills/\` của tool; CORE (file này, \`references/\`, \`templates/\`) ở \`skills/_core/\`; script ở \`scripts/skill/\` của tool (chạy từ thư mục tool, luôn kèm \`--brand <id>\`).
> Một thương hiệu gồm \`brand.json\`, \`brief.md\`, \`rules/\` (\`manual.md\` là luật viết tay, không bao giờ bị ghi đè), \`context.md\`, \`sources/\`, \`assets/\`.
> Bài (\`posts/\`, \`published/\`, \`covers/\`, \`catalog.json\`, \`local/\`) KHÔNG nằm trong skill: là dữ liệu chạy của tool ở \`workspace/\`; bỏ qua các dòng nhắc \`brands/<id>/posts|published|covers|local|catalog.json\` và làm bước đó bằng script của tool.
`);

// Where workspace/settings.json and workspace/metricool-brands.json change (only with --workspace-config): skillsRoot / brandsRoot and skill_path are dropped (nothing points a brand outside skills/brands/<skill_id>).
export function workspacePlan(workspace, to) {
  const changes = [];
  const sf = path.join(workspace, 'settings.json');
  if (fs.existsSync(sf)) {
    const s = readJson(sf, {});
    const next = { ...s };
    const removed = {};
    for (const k of ['skillsRoot', 'brandsRoot']) if (k in next) { removed[k] = next[k]; delete next[k]; }
    if (Object.keys(removed).length) changes.push({ file: sf, removed, next });
  }
  const mf = path.join(workspace, 'metricool-brands.json');
  if (fs.existsSync(mf)) {
    const m = readJson(mf, {});
    const list = [];
    const brands = (m.brands || []).map((b) => {
      if (!('skill_path' in b)) return b;
      const { skill_path, ...rest } = b;
      list.push({ name: b.name, skill_id: b.skill_id || null, dropped_skill_path: skill_path, target_exists: !!b.skill_id && fs.existsSync(path.join(to, 'brands', b.skill_id, 'brand.json')) });
      return rest;
    });
    if (list.length) changes.push({ file: mf, brands: list, next: { ...m, brands } });
  }
  return changes;
}

export function run(args) {
  if (args['workspace-only'] === true) {
    const to = path.resolve(toolRoot, String(args.to || 'skills')), apply = args.apply === true && args['dry-run'] !== true;
    const workspace = path.resolve(toolRoot, String(args.workspace || 'workspace')), ch = workspacePlan(workspace, to);
    if (apply) for (const c of ch) { fs.copyFileSync(c.file, c.file + '.bak-skills'); writeJson(c.file, c.next); }
    return { mode: apply ? 'apply' : 'dry-run', workspace_config: ch.map(({ next, ...rest }) => rest) };
  }
  const from = path.resolve(toolRoot, String(args.from || '../../vaniecom-workspace/brand-content-skills'));
  const to = path.resolve(toolRoot, String(args.to || 'skills'));
  const apply = args.apply === true && args['dry-run'] !== true;
  const brands = args.brands ? String(args.brands).split(',').map((x) => x.trim()).filter(Boolean) : null;
  if (!fs.existsSync(path.join(from, 'SKILL.md'))) throw new Error(`Source is not a brand-content-skills folder: ${from}`);
  if (path.resolve(from) === path.resolve(to) || path.resolve(to).startsWith(path.resolve(from) + path.sep)) throw new Error('--to must be outside the source folder.');
  const p = plan({ from, to, brands, force: args.force === true });
  const written = [], kept = [];
  if (apply) {
    for (const a of p.acts) {
      if (a.op === 'mkdir') { fs.mkdirSync(a.dst, { recursive: true }); continue; }
      if (a.state === 'exists') { kept.push(a.dst); continue; }
      fs.mkdirSync(path.dirname(a.dst), { recursive: true });
      if (a.op === 'copy') fs.copyFileSync(a.src, a.dst); else fs.writeFileSync(a.dst, a.text);
      written.push(a.dst);
    }
    fs.mkdirSync(path.join(to, 'brands'), { recursive: true });
    const gi = path.join(to, '.gitignore');
    if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# Runtime / bulky data of a brand, never tracked\nbrands/*/local/\nbrands/*/sources/inputs/\n');
    for (const id of p.ids) if (!brands || brands.includes(id)) {
      const B = path.join(to, 'brands', id);
      if (!fs.existsSync(path.join(B, 'brand.json'))) continue;
      const r = spawnSync(process.execPath, [path.join(toolRoot, 'scripts', 'skill', 'manifest.mjs'), '--brand', id], { env: { ...process.env, SA_SKILLS_ROOT: to }, encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) written.push(`(manifest ${id} failed: ${String(r.stderr || r.stdout).trim().slice(0, 200)})`);
    }
  }
  const bytes = p.acts.filter((a) => a.state !== 'exists' && a.op !== 'mkdir').reduce((n, a) => n + a.bytes, 0);
  const big = p.acts.filter((a) => a.bytes >= MB).map((a) => ({ file: rel(path.relative(to, a.dst)), mb: +(a.bytes / MB).toFixed(1), state: a.state })).sort((x, y) => y.mb - x.mb);
  const result = {
    mode: apply ? 'apply' : 'dry-run', from, to, brands: p.report.map((r) => ({ ...r, mb: +(r.bytes / MB).toFixed(1) })),
    core_files: p.acts.filter((a) => a.dst.startsWith(path.join(to, '_core'))).length,
    files: p.acts.filter((a) => a.op !== 'mkdir').length, would_copy_mb: +(bytes / MB).toFixed(1), new: p.acts.filter((a) => a.state === 'new' && a.op !== 'mkdir').length, kept_existing: p.acts.filter((a) => a.state === 'exists' && a.op !== 'mkdir').length,
    written: written.length, big_files: big.slice(0, 15),
    not_copied: p.skipped.map((s) => ({ path: s.path, mb: +(s.bytes / MB).toFixed(1), why: s.why })),
    scripts: 'scripts/skill/ ships with the tool (adapted to this layout); nothing is copied from S/scripts.',
  };
  if (args['workspace-config'] === true) {
    const workspace = path.resolve(toolRoot, String(args.workspace || 'workspace'));
    const ch = workspacePlan(workspace, to);
    result.workspace_config = ch.map(({ next, ...rest }) => rest);
    if (apply) for (const c of ch) { fs.copyFileSync(c.file, c.file + '.bak-skills'); writeJson(c.file, c.next); }
  }
  return result;
}

if (isMain(import.meta.url)) {
  try { process.stdout.write(JSON.stringify({ ok: true, ...run(parseArgs()) }, null, 2) + '\n'); } catch (e) { process.stdout.write(JSON.stringify({ ok: false, error: e.message }) + '\n'); process.exit(1); }
}
