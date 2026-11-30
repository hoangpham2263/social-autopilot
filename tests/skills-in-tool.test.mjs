// The skills live inside the tool (skills/_core + skills/brands/<id>): discovery and helpers, the migration script (scripts/migrate-skills.mjs),
// and the per-brand "Scan latest": crawl (local fixture site, robots, cap), Products applied, draft / protection / validation / diff / Accept / Discard,
// status chips, Add brand, and the /api/skill/* routes with the stand-in agent. Temp dirs and a local HTTP server only: no real site, no real agent run.
// npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-inTool-test-'));
const skills = path.join(tmp, 'skills'), ws = path.join(tmp, 'workspace');
process.env.SA_WORKSPACE = ws; process.env.SA_SKILLS_ROOT = skills; process.env.SA_NO_READY_CACHE = '1';
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const read = (f) => fs.readFileSync(f, 'utf8');

// ----- a fixture "site": Shopify-like feed, robots.txt (one blocked path), a few pages; counts the requests -----
const hits = [];
const site = http.createServer((req, res) => {
  hits.push(req.url);
  const send = (type, body, code = 200) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  if (req.url === '/robots.txt') return send('text/plain', 'User-agent: *\nDisallow: /pages/private\nDisallow: /cart\n');
  if (req.url.startsWith('/products.json')) return send('application/json', JSON.stringify({ products: [
    { handle: 'oak-sign', title: 'Oak Sign', product_type: 'Sign', tags: 'wood, oak', variants: [{ price: '49.00', available: true }, { price: '79.00', available: true }], images: [{ src: 'https://cdn.test/a.jpg' }] },
    { handle: 'pine-sign', title: 'Pine Sign', product_type: 'Sign', tags: '', variants: [{ price: '39.00', available: false }], images: [] },
  ] }));
  if (req.url.startsWith('/collections.json')) return send('application/json', JSON.stringify({ collections: [{ handle: 'signs', title: 'Signs', products_count: 2 }] }));
  if (req.url === '/') return send('text/html', '<html><head><title>Demo Shop | Wood signs</title><meta name="description" content="Handmade wooden signs."></head><body><a href="/pages/about-us">About</a> <a href="/pages/private">Private</a> <a href="/policies/shipping-policy">Shipping</a> <a href="https://www.facebook.com/demoshop">fb</a><a href="mailto:hi@demo.test">m</a> hi@demo.test</body></html>');
  if (req.url === '/pages/about-us') return send('text/html', '<html><title>About</title><body><h1>Our story</h1><p>We make signs by hand.</p></body></html>');
  if (req.url === '/policies/shipping-policy') return send('text/html', '<html><title>Shipping</title><body><p>Ships in 5 days.</p></body></html>');
  if (req.url === '/pages/private') return send('text/html', 'SECRET');
  return send('text/plain', 'nope', 404);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}`;

// ----- the brand: in-tool layout, fake check-skill (tests/fixtures/skill-scripts) -----
process.env.SA_SKILL_SCRIPTS = path.join(tool, 'tests', 'fixtures', 'skill-scripts');
const BRIEF = `# Demo\n\nCập nhật: 2026-01-01. Trống = chưa có.\n\n## 1. Nhận diện\n- Tên thương hiệu (*): Demo\n- Website (*): ${SITE}/\n\n## 2. Thương hiệu\n- Tagline EN: chưa có\n\n## 10. Quy tắc riêng sản phẩm\n- Kích thước: 60 cm\n\n## 11. Lưu ý riêng\n- Giữ nguyên dòng này.\n\n## 12. Tài liệu gốc\n- chưa có\n\n## 13. Còn thiếu\n- chưa có\n`;
const social = (o = {}) => JSON.stringify({ version: 1, brand: 'Demo', enabled: true, research: { sources: [], discovery: { enabled: true, keywords: ['wood sign'], hashtags: ['woodsign'], platforms: [{ id: 'google', enabled: true }], product_fit: { types: ['sign'], must_have: [], must_not: ['kids'] } } }, channels: [{ network: 'facebook', enabled: true, lang: ['en'], url: 'https://www.facebook.com/demoshop' }], language_policy: { mode: 'single' }, product_images: { sources: [{ path: 'assets/photos/' }] }, caption_rules: { project_md_sections: ['1. Nhận diện'] }, cadence: { posts_per_day: 1, timezone: 'America/New_York' }, ...o }, null, 2);
write(path.join(skills, '_core', 'SKILL.md'), '---\nname: brand-content-skills\ndescription: Demo. Use when testing.\n---\n# core\n');
write(path.join(skills, '_core', 'templates', 'brief.md'), BRIEF.replace('# Demo', '# {{TEN_DU_AN}}').replace('Tên thương hiệu (*): Demo', 'Tên thương hiệu (*): {{TEN_DU_AN}}').replace(`${SITE}/`, ''));
write(path.join(skills, '_core', 'templates', 'brand.json'), social({ brand: '{{TEN_DU_AN}}', enabled: false }));
const B = path.join(skills, 'brands', 'demo');
write(path.join(B, 'brief.md'), BRIEF); write(path.join(B, 'brand.json'), social()); write(path.join(B, 'context.md'), '# Trạng thái\n');
write(path.join(B, 'rules', 'manual.md'), '# manual\nLuật viết tay: không bao giờ bị ghi đè.\n');
write(path.join(B, 'sources', 'website-products.json'), JSON.stringify({ updated: '2026-01-01', site: SITE + '/', products: Array.from({ length: 12 }, (_, i) => ({ handle: 'p' + i, title: 'P' + i })) }));
write(path.join(B, 'assets', 'photos', 'a.png'), 'x');
const rules0 = read(path.join(B, 'rules', 'manual.md'));

const lib = await import('../scripts/lib.mjs');
const D = await import('../scripts/skill-draft.mjs');
const S = await import('../scripts/skill-scan.mjs');
const M = await import('../scripts/migrate-skills.mjs');
const fast = { delayMs: 1, sleep: async () => {} };

test('helpers: the CORE is skills/_core, the brand id is the folder name, scripts are the tool\'s own and always get --brand', () => {
  assert.equal(lib.skillRootOf(B), path.join(skills, '_core'));
  assert.equal(lib.skillIdOf(B), 'demo');
  delete process.env.SA_SKILL_SCRIPTS;
  try { assert.equal(lib.skillScript(B, 'clean-image.mjs'), path.join(tool, 'scripts', 'skill', 'clean-image.mjs')); }
  finally { process.env.SA_SKILL_SCRIPTS = path.join(tool, 'tests', 'fixtures', 'skill-scripts'); }
  assert.deepEqual(lib.skillScriptArgs(B, ['--tool-ready']), ['--tool-ready', '--brand', 'demo']);
  assert.equal(lib.isSkillDir(B), true);
  assert.equal(lib.isSkillDir(path.join(skills, 'brands', 'nope')), false);
});

test('discovery: skills/brands/*/brand.json only; the old layouts (<id>-skills, project/social.json) are not read', () => {
  write(path.join(skills, 'old-skills', 'SKILL.md'), '# old'); write(path.join(skills, 'old-skills', 'project', 'social.json'), '{}');
  write(path.join(skills, 'brands', 'halfbrand', 'brief.md'), '# no brand.json');
  const found = lib.discoverBrands();
  assert.deepEqual(found.brands.map((b) => b.id), ['demo']);
  assert.equal(found.brands[0].usable, true);
  assert.equal(found.brands[0].dir, B);
  assert.equal(found.brands[0].skillRoot, path.join(skills, '_core'));
  fs.rmSync(path.join(skills, 'old-skills'), { recursive: true, force: true }); fs.rmSync(path.join(skills, 'brands', 'halfbrand'), { recursive: true, force: true });
});

test('the prompt line names the brand folder, the CORE, rules/manual.md and --brand; no outside folder', async () => {
  const { skillLine } = await import('../scripts/prompts.mjs');
  const b = lib.discoverBrands().brands[0], line = skillLine(b);
  assert.match(line, /brand folder .*demo/); assert.match(line, /CORE .*_core/); assert.match(line, /brief\.md/); assert.match(line, /manual\.md/); assert.match(line, /--brand demo/);
  assert.doesNotMatch(line, /vaniecom|brand-content-skills\/brands|project\/project\.md/);
});

test('a Metricool brand maps to skills/brands/<skill_id> only: a leftover skill_path is ignored, no outside folder, skillsRoot is not a setting', () => {
  assert.equal(lib.brandDirOfMetricool({ skill_id: 'demo' }), B);
  assert.equal(lib.brandDirOfMetricool({ skill_id: 'demo', skill_path: 'C:/old/vaniecom-workspace/brand-content-skills/brands/demo' }), B, 'a leftover skill_path key is ignored');
  assert.equal(lib.brandDirOfMetricool({ skill_id: null }), '');
  assert.equal('skillsRoot' in lib.rawSettings(), false, 'skillsRoot is not a setting any more');
  assert.equal('skillsRoot' in lib.saveSettings({ image_engine: 'codex' }), false);
});

// ----- migration -----
function externalLayout(root, ids = ['alpha']) {
  write(path.join(root, 'SKILL.md'), '---\nname: brand-content-skills\ndescription: X. Use when y.\n---\nRun node scripts/check-skill.mjs --brand <id>; read brands/<id>/project/project.md and project/social.json, sources in project/sources/assets/logo/.\n');
  write(path.join(root, 'README.md'), 'readme project.md'); write(path.join(root, 'references', 'facebook.md'), 'see social.json'); write(path.join(root, 'templates', 'project.md'), '# T\n\n## 1. Nhận diện\n'); write(path.join(root, 'templates', 'social.json'), '{}'); write(path.join(root, 'templates', 'catalog.json'), '{}');
  write(path.join(root, 'scripts', 'check-skill.mjs'), '// never copied'); write(path.join(root, 'TOOL-CONTRACT.md'), 'contract');
  for (const id of ids) {
    const b = path.join(root, 'brands', id);
    write(path.join(b, 'project', 'project.md'), `# ${id}\n- Website (*): https://${id}.test/\nsee project/sources/assets/logo/x.png and social.json\n`);
    write(path.join(b, 'project', 'social.json'), JSON.stringify({ brand: id, product_images: { sources: [...(id === ids[0] ? [{ path: 'project/sources/inputs/' }] : []), { path: 'brands/' + id + '/local/import/' }], watermark: { file: 'project/sources/assets/logo/x.png' } } }));
    write(path.join(b, 'project', 'website-products.json'), '{"allow_types":["Sign"]}');
    write(path.join(b, 'project', 'sources', 'assets', 'logo', 'x.png'), 'png'); write(path.join(b, 'project', 'sources', 'policies', '01-shipping-en.txt'), 'ship');
    write(path.join(b, 'project', 'sources', 'inputs', 'job-1', 'ref.png'), 'ref'); write(path.join(b, 'project', 'sources', 'website', '2026-01-01', 'index.html'), '<p>project.md stays in snapshots</p>');
    write(path.join(b, 'project', 'sources', 'manifest.json'), '{"files":[]}');
    write(path.join(b, 'context.md'), 'ctx see project.md'); write(path.join(b, 'products.json'), '{"products":[{"handle":"a"}]}'); write(path.join(b, 'catalog.json'), '{"posts":[]}');
    write(path.join(b, 'posts', 'POST-a', 'image.png'), 'big'); write(path.join(b, 'published', 'x.txt'), 'p'); write(path.join(b, 'covers', 'c.png'), 'c'); write(path.join(b, 'local', 'runs', 'r.bin'), 'huge');
  }
}
const dirHash = (root) => fs.readdirSync(root, { recursive: true }).sort().map((p) => { const f = path.join(root, p); return fs.statSync(f).isFile() ? p + ':' + fs.statSync(f).size + ':' + fs.statSync(f).mtimeMs : p; }).join('|');

test('migrate-skills: dry run writes nothing; apply copies only what the tool needs and never touches the source', () => {
  const ext = path.join(tmp, 'ext'), to = path.join(tmp, 'migrated');
  externalLayout(ext, ['alpha', 'beta']);
  const before = dirHash(ext);
  const dry = M.run({ from: ext, to });
  assert.equal(dry.mode, 'dry-run'); assert.equal(fs.existsSync(to), false);
  const r = M.run({ from: ext, to, apply: true });
  assert.equal(dirHash(ext), before, 'the source folder is untouched');
  const a = path.join(to, 'brands', 'alpha');
  for (const f of ['brand.json', 'brief.md', 'context.md', 'rules/manual.md', 'rules/website-products.json', 'sources/website-products.json', 'sources/policies/01-shipping-en.txt', 'assets/logo/x.png', 'sources/manifest.json']) assert.ok(fs.existsSync(path.join(a, f)), f);
  for (const f of ['posts', 'published', 'covers', 'local', 'catalog.json', 'project']) assert.equal(fs.existsSync(path.join(a, f)), false, f + ' must not be copied');
  assert.ok(fs.existsSync(path.join(a, 'sources', 'inputs', 'job-1', 'ref.png')), 'inputs listed in product_images.sources are copied (git-ignored)');
  assert.equal(fs.existsSync(path.join(to, 'brands', 'beta', 'sources', 'inputs')), false, 'inputs not listed are not copied');
  for (const f of ['SKILL.md', 'README.md', 'references/facebook.md', 'templates/brief.md', 'templates/brand.json']) assert.ok(fs.existsSync(path.join(to, '_core', f)), f);
  assert.equal(fs.existsSync(path.join(to, '_core', 'templates', 'catalog.json')), false);
  assert.equal(fs.existsSync(path.join(to, '_core', 'scripts')), false);
  // paths are rewritten in the CORE, the brief and brand.json; site snapshots stay as they were
  const core = read(path.join(to, '_core', 'SKILL.md'));
  assert.match(core, /scripts\/skill\/check-skill\.mjs/); assert.match(core, /brands\/<id>\/brief\.md/); assert.match(core, /assets\/logo\//); assert.doesNotMatch(core, /project\/project\.md|project\/sources/);
  const bj = JSON.parse(read(path.join(a, 'brand.json')));
  assert.deepEqual(bj.product_images.sources.map((x) => x.path), ['sources/inputs/', 'local/import/']);
  assert.equal(bj.product_images.watermark.file, 'assets/logo/x.png');
  assert.match(read(path.join(a, 'sources', 'website', '2026-01-01', 'index.html')), /project\.md stays/);
  assert.match(read(path.join(a, 'rules', 'manual.md')), /NEVER overwrites/);
  assert.ok(r.not_copied.some((x) => /local$/.test(x.path)) && r.written > 20);
  assert.match(read(path.join(to, '.gitignore')), /sources\/inputs/);
});

test('migrate-skills: idempotent; an in-tool edit is kept; --force restores the copy', () => {
  const ext = path.join(tmp, 'ext'), to = path.join(tmp, 'migrated');
  write(path.join(to, 'brands', 'alpha', 'rules', 'manual.md'), 'MY HAND RULES\n');
  const again = M.run({ from: ext, to, apply: true });
  assert.equal(again.new, 0, 'nothing new on a second run');
  assert.equal(read(path.join(to, 'brands', 'alpha', 'rules', 'manual.md')), 'MY HAND RULES\n');
  M.run({ from: ext, to, apply: true, force: true });
  assert.match(read(path.join(to, 'brands', 'alpha', 'rules', 'manual.md')), /NEVER overwrites/);
  assert.throws(() => M.run({ from: ext, to: path.join(ext, 'inside') }), /outside the source/);
});

test('migrate-skills --workspace-config: skillsRoot / brandsRoot and skill_path dropped with a backup; plan only without --apply; idempotent', () => {
  const ext = path.join(tmp, 'ext'), to = path.join(tmp, 'migrated'), w2 = path.join(tmp, 'ws2');
  write(path.join(w2, 'settings.json'), JSON.stringify({ skillsRoot: '../../vaniecom-workspace', brandsRoot: '../x', image_engine: 'flow' }));
  write(path.join(w2, 'metricool-brands.json'), JSON.stringify({ brands: [{ name: 'A', skill_id: 'alpha', skill_path: 'C:/hoangpq/vaniecom-workspace/brand-content-skills/brands/alpha' }, { name: 'B', skill_id: null }] }));
  const dry = M.run({ from: ext, to, 'workspace-config': true, workspace: w2 });
  assert.equal(dry.workspace_config.length, 2); assert.match(read(path.join(w2, 'settings.json')), /vaniecom/);
  M.run({ from: ext, to, apply: true, 'workspace-config': true, workspace: w2 });
  const s = JSON.parse(read(path.join(w2, 'settings.json'))), m = JSON.parse(read(path.join(w2, 'metricool-brands.json')));
  assert.equal('skillsRoot' in s, false); assert.equal('brandsRoot' in s, false); assert.equal(s.image_engine, 'flow');
  assert.equal('skill_path' in m.brands[0], false); assert.equal(m.brands[0].skill_id, 'alpha'); assert.equal(m.brands[1].skill_id, null);
  assert.equal(M.run({ 'workspace-only': true, to, apply: true, workspace: w2 }).workspace_config.length, 0, 'a second run changes nothing');
  assert.ok(fs.existsSync(path.join(w2, 'settings.json.bak-skills')) && fs.existsSync(path.join(w2, 'metricool-brands.json.bak-skills')));
});

// ----- crawl -----
test('crawl: robots.txt obeyed, one request at a time with a pause, page cap, snapshots written', async () => {
  hits.length = 0;
  const sleeps = [];
  const out = path.join(tmp, 'crawl1');
  const r = await S.scanSite({ site: SITE + '/', parts: ['products', 'store', 'voice'], outDir: out, delayMs: 50, maxPages: 2, sleep: async (ms) => { sleeps.push(ms); }, postsRoot: path.join(ws, 'posts', 'demo') });
  assert.equal(r.robots.fetched, true);
  assert.ok(!hits.includes('/pages/private'), 'a disallowed page is never requested');
  assert.equal(r.requests, 2, 'page cap');
  assert.ok(!hits.includes('/policies/shipping-policy'), 'nothing past the cap');
  assert.ok(sleeps.length >= 1 && sleeps.every((n) => n > 0), 'a pause between requests');
  assert.equal(r.products.products, 2); assert.equal(r.products.collections, 1);
  assert.equal(r.feed.products[0].price_from, 49); assert.equal(r.feed.products[0].price_to, 79); assert.equal(r.feed.products[1].available, false);
  assert.equal(r.facts.title, 'Demo Shop | Wood signs'); assert.equal(r.facts.socials.facebook, 'https://www.facebook.com/demoshop'); assert.deepEqual(r.facts.emails, ['hi@demo.test']);
  for (const f of ['crawl/crawl.json', 'crawl/facts.json', 'crawl/products.json', 'crawl/pages/home.txt']) assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.deepEqual(S.parseRobots('User-agent: *\nDisallow: /a\nAllow: /a/b\n')('/a/b/c'), true);
  assert.equal(S.parseRobots('User-agent: *\nDisallow: /a\n')('/a/x'), false);
});

test('crawl: only the brand\'s own origin; an unreachable site fails cleanly', async () => {
  const c = S.createCrawler({ site: SITE, ...fast });
  await c.init();
  assert.equal(await c.get('https://example.com/x'), null);
  assert.ok(c.skipped.some((x) => x.why === 'other origin'));
  const dead = await S.scanSite({ site: 'http://127.0.0.1:9/', parts: ['store'], ...fast, fetchImpl: async () => { throw new Error('connect ECONNREFUSED'); } });
  assert.equal(dead.facts.error, 'home page not readable');
});


// ----- scan: Products applied at once, text waits for Accept -----
const productsFile = path.join(B, 'sources', 'website-products.json');
const setProducts = (n) => write(productsFile, JSON.stringify({ updated: '2026-01-01', site: SITE + '/', products: Array.from({ length: n }, (_, i) => ({ handle: 'old' + i, title: 'Old ' + i })) }));
const crawl = (parts, extra = {}) => D.crawlPhase({ id: 'demo', parts, ...fast, ...extra });
const reset = () => { fs.rmSync(path.join(ws, 'skills-drafts', 'demo'), { recursive: true, force: true }); write(path.join(B, 'brief.md'), BRIEF); write(path.join(B, 'brand.json'), social()); write(path.join(B, 'context.md'), '# Trạng thái\n'); setProducts(2); };

test('Products only: validated, applied at once, the previous list kept in skills-history; no draft, no agent', async () => {
  setProducts(2);
  const r = await crawl(['products']);
  assert.equal(r.needs_agent, false);
  const f = JSON.parse(read(productsFile));
  assert.equal(f.products.length, 2); assert.equal(f.products[0].url, SITE + '/products/oak-sign'); assert.equal(f.products[0].price_from, 49);
  assert.equal(r.applied.products.before, 2);
  const kept = path.join(ws, 'skills-history', 'demo', r.ts, 'sources', 'website-products.json');
  assert.equal(JSON.parse(read(kept)).products[0].handle, 'old0', 'the replaced list is kept');
  assert.equal(D.readState('demo').draft, undefined);
  assert.ok(D.readState('demo').last_scan);
  assert.equal(read(path.join(B, 'rules', 'manual.md')), rules0);
});

test('Products: more than half of the list gone looks wrong: refused, the old list stays', async () => {
  setProducts(12);
  const r = await crawl(['products']);
  assert.match(String(r.applied.products_error), /more than half gone/);
  assert.equal(JSON.parse(read(productsFile)).products.length, 12);
  assert.match(D.readState('demo').last_error, /more than half gone/);
  setProducts(2);
});

const writing = async (parts = ['store', 'voice'], agent = (x) => D.fakeAgent(x)) => {
  const r = await crawl(parts);
  assert.equal(r.needs_agent, true);
  const prompt = D.buildPrompt({ id: 'demo', ts: r.ts, parts });
  const a = agent({ id: 'demo', ts: r.ts });
  return { r, prompt, fin: D.finalize({ id: 'demo', ts: r.ts, agentOk: true, agentText: a?.text || '' }) };
};

test('the agent prompt is built by the server: CORE, snapshots, the working copy, the protected parts; starts with TASK:', async () => {
  reset();
  const r = await crawl(['store', 'voice']);
  const p = D.buildPrompt({ id: 'demo', ts: r.ts, parts: ['store', 'voice'] });
  assert.ok(p.startsWith('TASK:') && p.length > 200 && p.length < 60000);
  for (const x of [path.join(skills, '_core', 'SKILL.md'), path.join(B, 'rules'), 'manual.md', 'NEVER', r.ts.slice(0, 10), 'facts.json', 'social-posts.json', 'files', 'sections 10 and 11', 'STORE INFO', 'BRAND VOICE']) assert.ok(p.includes(x), x);
  assert.ok(!p.includes('PRODUCTS:'), 'only the parts asked');
  assert.ok(fs.existsSync(path.join(D.draftsDir('demo'), r.ts, 'files', 'brief.md')), 'the working copy exists');
});

test('text scan: a draft waits (status "draft", nothing changed yet); Accept applies it, keeps the old version, never touches rules/manual.md', async () => {
  reset();
  const { r, fin } = await writing();
  assert.equal(fin.status, 'ready');
  assert.equal(read(path.join(B, 'brief.md')), BRIEF, 'the active brief is unchanged until Accept');
  const st = D.skillStatus(lib.discoverBrands().brands[0]);
  assert.equal(st.status, 'draft'); assert.equal(st.label, 'Draft waiting'); assert.ok(st.draft.files.some((f) => f.file === 'brief.md' && f.added > 0));
  const info = D.draftInfo('demo');
  const brief = info.diff.files.find((f) => f.file === 'brief.md');
  assert.ok(brief.hunks.some((h) => h.lines.some((l) => l.t === '+' && /Quét website/.test(l.s))), 'a readable diff');
  const acc = D.acceptDraft('demo');
  assert.ok(acc.accepted.includes('brief.md') && acc.accepted.includes('context.md'));
  assert.match(read(path.join(B, 'brief.md')), /Quét website/);
  assert.equal(read(path.join(acc.history, 'brief.md')), BRIEF, 'the replaced version is in skills-history');
  assert.equal(read(path.join(B, 'rules', 'manual.md')), rules0);
  assert.equal(D.readState('demo').draft, null);
  assert.equal(D.draftInfo('demo', r.ts).status, 'accepted');
  assert.equal(D.skillStatus(lib.discoverBrands().brands[0]).status, 'ready');
});

test('protection: an agent that edits sections 10/11, rules/manual.md, brand.json outside the generated fields or the CORE is put back', async () => {
  reset();
  const { fin } = await writing(['store', 'voice'], ({ id, ts }) => {
    D.fakeAgent({ id, ts, tamper: true });
    const f = path.join(D.draftsDir(id), ts, 'files');
    const bj = JSON.parse(read(path.join(f, 'brand.json')));
    bj.enabled = false; bj.cadence.posts_per_day = 9; bj.research.discovery.keywords = ['wood sign', 'oak sign']; // only the last is a generated field
    write(path.join(f, 'brand.json'), JSON.stringify(bj, null, 2));
    write(path.join(f, '_core', 'SKILL.md'), 'hacked');
  });
  assert.equal(fin.status, 'ready');
  const notes = fin.notes.join(' | ');
  assert.match(notes, /restored section 11/); assert.match(notes, /rules\/manual\.md: ignored/); assert.match(notes, /brand\.json: ignored changes to .*enabled/); assert.match(notes, /_core\/SKILL\.md: ignored/);
  D.acceptDraft('demo');
  assert.match(read(path.join(B, 'brief.md')), /Giữ nguyên dòng này/); assert.doesNotMatch(read(path.join(B, 'brief.md')), /ĐÃ BỊ SỬA/);
  const bj = JSON.parse(read(path.join(B, 'brand.json')));
  assert.equal(bj.enabled, true); assert.equal(bj.cadence.posts_per_day, 1); assert.deepEqual(bj.research.discovery.keywords, ['wood sign', 'oak sign']);
  assert.equal(read(path.join(B, 'rules', 'manual.md')), rules0); assert.equal(read(path.join(skills, '_core', 'SKILL.md')).includes('hacked'), false);
});

test('protectBrief / mergeBrandJson / lineDiff units: manual blocks, _generated, hunks', () => {
  const act = '# T\n\n## 3. Giọng viết\n- a\n\n<!-- manual:start -->\nluật tay\n<!-- manual:end -->\n\n## 11. Lưu ý riêng\n- giữ\n';
  const dr = '# T\n\n## 3. Giọng viết\n- b\n\n<!-- manual:start -->\nBỊ SỬA\n<!-- manual:end -->\n\n## 11. Lưu ý riêng\n- đổi\n';
  const p = D.protectBrief(dr, act);
  assert.match(p.text, /- b/); assert.match(p.text, /luật tay/); assert.doesNotMatch(p.text, /BỊ SỬA|- đổi/); assert.ok(p.restored.length >= 2);
  const m = D.mergeBrandJson(JSON.stringify({ a: 1, b: { c: 1, d: 2 }, _generated: ['b.c'] }), JSON.stringify({ a: 9, b: { c: 5, d: 9 } }));
  assert.deepEqual(JSON.parse(m.text), { a: 1, b: { c: 5, d: 2 }, _generated: ['b.c'] }); assert.deepEqual(m.changed, ['b.c']); assert.ok(m.ignored.includes('a'));
  const d = D.lineDiff('a\nb\nc\nd\ne\nf\ng\nh', 'a\nb\nX\nd\ne\nf\ng\nh\ni');
  assert.equal(d.added, 2); assert.equal(d.removed, 1); assert.ok(d.hunks.length >= 1 && d.hunks[0].lines.some((l) => l.t === '-' && l.s === 'c'));
  assert.deepEqual(D.lineDiff('same', 'same'), { added: 0, removed: 0, hunks: [] });
});

test('nothing new: no draft; broken JSON from the agent: failed, never offered; a failed agent run: failed', async () => {
  reset();
  const none = await writing(['store'], () => ({ text: 'no change' }));
  assert.equal(none.fin.status, 'nochange'); assert.equal(D.readState('demo').draft, null);
  const bad = await writing(['store'], ({ id, ts }) => write(path.join(D.draftsDir(id), ts, 'files', 'brand.json'), '{ not json'));
  assert.equal(bad.fin.status, 'failed'); assert.match(bad.fin.error, /not valid JSON/); assert.equal(D.readState('demo').draft, null); assert.match(D.readState('demo').last_error, /not valid JSON/);
  const r = await crawl(['store']);
  D.buildPrompt({ id: 'demo', ts: r.ts, parts: ['store'] });
  const f = D.finalize({ id: 'demo', ts: r.ts, agentOk: false, agentText: 'The agent run timeout.' });
  assert.equal(f.status, 'failed'); assert.equal(read(path.join(B, 'brief.md')), BRIEF);
});

test('Accept refuses when the skill changed after the scan; Discard keeps everything as it was', async () => {
  reset();
  await writing();
  write(path.join(B, 'context.md'), '# someone edited this meanwhile\n');
  assert.throws(() => D.acceptDraft('demo'), /changed since the scan/);
  assert.equal(read(path.join(B, 'brief.md')), BRIEF);
  const ts = D.readState('demo').draft;
  assert.equal(D.discardDraft('demo').discarded, ts);
  assert.equal(D.readState('demo').draft, null); assert.equal(D.draftInfo('demo', ts).status, 'discarded');
  assert.throws(() => D.acceptDraft('demo'), /No draft/);
  assert.equal(read(path.join(B, 'context.md')), '# someone edited this meanwhile\n');
});

test('validation (check-skill on a staged copy): a failing check keeps the draft out; the real check-skill passes on the tool\'s own skills', async () => {
  reset();
  process.env.SA_FAKE_CHECK_FAIL = 'demo@stage'; // fails only on the staged copy of the draft
  try {
    const { fin } = await writing();
    assert.equal(fin.status, 'failed'); assert.match(fin.error, /Validation \(check-skill\) failed|\bfailed\b/);
  } finally { delete process.env.SA_FAKE_CHECK_FAIL; }
  for (const id of ['dreamyvows', 'grenheim', 'signlurex']) {
    if (!fs.existsSync(path.join(tool, 'skills', 'brands', id, 'brand.json'))) continue;
    const r = spawnSync(process.execPath, [path.join(tool, 'scripts', 'skill', 'check-skill.mjs'), '--brand', id, '--tool-ready'], { cwd: tool, env: { ...process.env, SA_SKILLS_ROOT: path.join(tool, 'skills'), SA_SKILL_SCRIPTS: '' }, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, id + ': ' + r.stdout.slice(0, 400));
  }
});

test('status chip: Ready / Outdated since N days / Missing / Draft waiting', () => {
  reset();
  const brand = () => lib.discoverBrands().brands[0];
  const fresh = D.skillStatus(brand()); assert.equal(fresh.status, 'ready');
  const old = D.skillStatus(brand(), { now: Date.now() + 45 * 86400000 });
  assert.equal(old.status, 'outdated'); assert.match(old.label, /^Outdated since \d+ days$/);
  process.env.SA_FAKE_CHECK_FAIL = 'demo';
  try { const miss = D.skillStatus(brand()); assert.equal(miss.status, 'missing'); assert.ok(miss.problems.length); } finally { delete process.env.SA_FAKE_CHECK_FAIL; }
});

test('Add brand: a folder from the CORE templates, the website filled in, never over an existing brand', () => {
  const r = D.createBrand({ name: 'Nova Studio', site: 'https://nova.test' });
  assert.equal(r.id, 'nova-studio');
  const d = path.join(skills, 'brands', 'nova-studio');
  assert.equal(JSON.parse(read(path.join(d, 'brand.json'))).enabled, false);
  assert.match(read(path.join(d, 'brief.md')), /Website \(\*\): https:\/\/nova\.test/);
  for (const f of ['rules/manual.md', 'context.md', 'sources/brand', 'assets/logo']) assert.ok(fs.existsSync(path.join(d, f)), f);
  assert.throws(() => D.createBrand({ name: 'Nova Studio' }), /already exists/);
  assert.throws(() => D.createBrand({ name: 'X', site: 'ftp://x' }), /Website/);
  assert.throws(() => D.createBrand({ name: '' }), /required/);
  fs.rmSync(d, { recursive: true, force: true });
});

// ----- the routes (server in dry mode: the stand-in agent, the fixture site) -----
test('routes: status, scan (409 while busy), draft, view, Accept / Discard, Add brand', async () => {
  reset();
  const port = 47400 + Math.floor(Math.random() * 400), base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, SA_PORT: String(port), SA_WORKSPACE: ws, SA_SKILLS_ROOT: skills, SA_SKILL_SCAN_DRY: '1', SA_SKILL_SCAN_DELAY_MS: '1', SA_SKILL_SCAN_MAX_PAGES: '6', SA_SKILL_SCRIPTS: process.env.SA_SKILL_SCRIPTS };
  const server = spawn(process.execPath, [path.join(tool, 'src', 'server.mjs'), '--no-open'], { env, stdio: 'ignore' });
  let token = '', cookie = '';
  const hdr = () => ({ 'content-type': 'application/json', 'x-sa-token': token, cookie });
  const get = async (p) => (await fetch(base + p, { headers: hdr() })).json();
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: hdr(), body: JSON.stringify(b || {}) }); return { status: r.status, ...(await r.json()) }; };
  const until = async (fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 150)); } throw new Error('timeout'); };
  try {
    await until(async () => { try { return (await fetch(base + '/api/root')).ok; } catch { return false; } });
    token = /name="sa-token" content="([0-9a-f]+)"/.exec(await (await fetch(base + '/')).text())[1];
    const lr = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sa-token': token }, body: JSON.stringify({ password: 'admin123' }) });
    cookie = String(lr.headers.get('set-cookie') || '').split(';')[0];
    const s0 = await get('/api/skill/status');
    assert.equal(s0.brands.demo.status, 'ready'); assert.equal(s0.busy, false); assert.deepEqual(s0.parts, ['products', 'store', 'voice']);
    assert.equal((await post('/api/skill/scan', { brand: 'nope', parts: ['store'] })).status, 400);
    assert.equal((await post('/api/skill/scan', { brand: 'demo', parts: ['bogus'] })).status, 400);
    const a = await post('/api/skill/scan', { brand: 'demo', parts: ['products', 'store', 'voice'] });
    assert.equal(a.status, 200);
    assert.equal((await post('/api/skill/scan', { brand: 'demo', parts: ['store'] })).status, 409);
    const s1 = await until(async () => { const s = await get('/api/skill/status'); return !s.busy ? s : null; });
    assert.equal(s1.brands.demo.status, 'draft');
    const d = (await get('/api/skill/draft?brand=demo')).draft;
    assert.equal(d.status, 'ready'); assert.ok(d.diff.files.length >= 1);
    const v = await get('/api/skill/view?brand=demo');
    assert.match(v.brief, /Demo/); assert.ok(v.rules.some((x) => x.name === 'rules/manual.md'));
    assert.equal((await post('/api/skill/discard', { brand: 'demo' })).status, 200);
    assert.equal((await get('/api/skill/status')).brands.demo.status, 'ready');
    await post('/api/skill/scan', { brand: 'demo', parts: ['store'] });
    await until(async () => { const s = await get('/api/skill/status'); return !s.busy && s.brands.demo.status === 'draft'; });
    assert.equal((await post('/api/skill/accept', { brand: 'demo' })).status, 200);
    assert.match(read(path.join(B, 'brief.md')), /Quét website/);
    const nb = await post('/api/skill/add-brand', { name: 'Route Brand', site: SITE });
    assert.equal(nb.status, 200); assert.equal(nb.id, 'route-brand'); assert.ok(nb.scan);
    await until(async () => !(await get('/api/skill/status')).busy);
    assert.ok(fs.existsSync(path.join(ws, 'skills-drafts', 'route-brand', 'state.json')));
    assert.equal(read(path.join(B, 'rules', 'manual.md')), rules0);
  } finally { try { await fetch(base + '/api/quit', { method: 'POST', headers: hdr() }); } catch {} server.kill(); fs.rmSync(path.join(skills, 'brands', 'route-brand'), { recursive: true, force: true }); }
});


// ----- Metricool is the source of brands -----
test('Metricool brands become brand folders: ids stable, mapped both ways, disabled, website from Metricool, removed ones untouched', () => {
  const file = path.join(ws, 'metricool-brands.json');
  write(file, JSON.stringify({ version: 1, account: { user_id: '55' }, brands: [
    { name: 'Demo MC', blog_id: '111', timezone: 'America/New_York', networks: ['facebook'], skill_id: 'demo' },
    { name: 'Fortera Apparel', blog_id: '222', timezone: 'America/New_York', networks: ['instagram'], skill_id: null, website: 'fortera.example' },
    { name: 'No Site Co', blog_id: '333', timezone: 'America/New_York', networks: [], skill_id: null },
    { name: 'Gone Co', blog_id: '444', timezone: 'America/New_York', networks: [], skill_id: null, removed: true },
  ] }));
  const r = D.mapMetricoolBrands();
  assert.deepEqual(r.created.sort(), ['fortera-apparel', 'no-site-co']);
  const cfg = JSON.parse(read(file)).brands;
  assert.equal(cfg[0].skill_id, 'demo'); assert.equal(cfg[1].skill_id, 'fortera-apparel'); assert.equal('skill_path' in cfg[1], false); assert.equal(cfg[3].skill_id, null, 'a removed brand gets nothing');
  const f = JSON.parse(read(path.join(skills, 'brands', 'fortera-apparel', 'brand.json')));
  assert.equal(f.enabled, false); assert.equal(f.website, 'https://fortera.example/'); assert.deepEqual([f.metricool.blog_id, f.metricool.user_id, f.metricool.name], ['222', '55', 'Fortera Apparel']);
  assert.equal(JSON.parse(read(path.join(B, 'brand.json'))).metricool.blog_id, '111', 'an existing brand is mapped by its link and gets the blog id');
  assert.equal(JSON.parse(read(path.join(B, 'brand.json'))).enabled, true, 'an existing brand is never switched');
  assert.deepEqual(D.mapMetricoolBrands().created, [], 'idempotent');
  assert.equal(lib.parseBrandSettings({ data: [{ blogId: 9, label: 'X', domain: 'x.example.com', timezone: 'America/New_York' }] })[0].website, 'https://x.example.com/');
  assert.equal(lib.parseBrandSettings([{ id: 9, title: 'X' }])[0].website, '');
  fs.rmSync(file); fs.rmSync(path.join(skills, 'brands', 'fortera-apparel'), { recursive: true }); fs.rmSync(path.join(skills, 'brands', 'no-site-co'), { recursive: true });
});

test('the one-time Website field: validated, stored in brand.json and the brief; a scan without a website says so', async () => {
  const d = D.createBrand({ name: 'Plain Co' });
  assert.throws(() => D.setWebsite('plain-co', 'not a url'), /http/);
  assert.equal(D.setWebsite('plain-co', 'plain.example').website, 'https://plain.example/');
  assert.equal(JSON.parse(read(path.join(d.dir, 'brand.json'))).website, 'https://plain.example/');
  assert.match(read(path.join(d.dir, 'brief.md')), /Website \(\*\): https:\/\/plain\.example\//);
  const d2 = D.createBrand({ name: 'Bare Co' });
  await assert.rejects(() => D.crawlPhase({ id: 'bare-co', parts: ['products'], ...fast }), /no website yet/);
  fs.rmSync(d.dir, { recursive: true }); fs.rmSync(d2.dir, { recursive: true });
});

test.after(() => { site.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
