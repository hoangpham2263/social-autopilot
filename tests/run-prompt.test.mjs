// The run text of the Run page buttons is built on the server from the page's options (scripts/run-prompt.mjs); the page holds no prompt.
// node --test tests/run-prompt.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-runprompt-'));
process.env.SA_WORKSPACE = path.join(tmp, 'workspace');
process.env.SA_SKILLS_ROOT = path.join(tmp, 'skills');
const { buildRunPrompt } = await import('../scripts/run-prompt.mjs');
const { promptList } = await import('../scripts/prompts.mjs');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const brand = (id, extra = {}) => ({ id, name: id, usable: true, skill_line: `SKILL: ${id} -> /skills/${id}`, sources: ['a', 'b'], sources_info: [{ id: 'a', platform: 'facebook', url: 'https://facebook.com/a' }, { id: 'b', platform: 'pinterest', url: 'https://pinterest.com/b' }], suggested: [], discovery_enabled: false, ...extra });
const ctx = (brands = [brand('x'), brand('y')], more = {}) => ({ templates: promptList(), brands, registry: {}, defaults: { images_per_post: [1, 4], album_mode: 'random', image_engine: 'codex' }, browser: { profile_dir: '/p', headless: true, flow_account: '' }, toolRoot: '/tool', ...more });
const spec = (o = {}) => ({ mode: 'create', brand_pick: [], agent: 'claude', image_engine: 'codex', src_off: [], sug_on: [], plats_off: [], images: ['1', '4'], albums_off: [], ...o });

test('every mode fills the template: TASK first, no placeholder left, one SKILL line per usable brand', () => {
  for (const mode of ['research', 'create', 'publish']) {
    const r = buildRunPrompt(spec({ mode }), ctx());
    assert.ok(r.prompt.startsWith('TASK:'), mode);
    assert.doesNotMatch(r.prompt, /\{\{[A-Z]+\}\}/, mode);
    assert.equal((r.prompt.match(/^SKILL: /gm) || []).length, 2, mode);
    assert.deepEqual(r.brands, ['x', 'y']);
  }
  assert.match(buildRunPrompt(spec({ mode: 'nope' }), ctx()).error, /Unknown run mode/);
});

test('create: count, engine, images per post and album kinds become OPTIONS lines; the default image range adds no flag', () => {
  const t = (o) => buildRunPrompt(spec(o), ctx()).prompt;
  assert.match(t({ count: '3', images: ['2', '3'], image_engine: 'flow' }), /3 posts per brand \(pipeline\.mjs create --count 3\).*images by Google Flow \(pipeline\.mjs create --image-engine flow; this run only\).*2 to 3 images per post \(--images 2-3/);
  assert.match(t({}), /images per post: random 1 to 4/);
  assert.match(t({ images: ['1', '1'] }), /exactly 1 image \(pipeline\.mjs create --images 1/);
  assert.match(t({ albums_off: ['scene'] }), /album types: angle only \(--album angle/);
  assert.match(t({ item: { brand: 'x', id: 'S0001' }, swap: true }), /from library item S0001 \(--items S0001\).*scene-swap from S0001/);
});

test('publish: limit, window and start; Create-only options never leak into it', () => {
  const p = buildRunPrompt(spec({ mode: 'publish', count: '2', window: 'morning', start: 'today', images: ['2', '3'] }), ctx()).prompt;
  assert.match(p, /--limit 2/);
  assert.match(p, /time window morning 8–11 \(--window morning\)/);
  assert.match(p, /--start today/);
  assert.doesNotMatch(p, /--images|--image-engine/);
});

test('research: all sources = no --source flag; a ticked subset, platforms and max change the lines; nothing to run is an error', () => {
  const all = buildRunPrompt(spec({ mode: 'research', brand_pick: ['x'] }), ctx()).prompt;
  assert.match(all, /all enabled sources of the brand \(no --source flag\)/);
  assert.match(all, /target 100 new posts per brand.*--max-posts 100/);
  const some = buildRunPrompt(spec({ mode: 'research', brand_pick: ['x'], src_off: ['x:b'], plats_off: ['etsy'], max: '40' }), ctx()).prompt;
  assert.match(some, /sources a \(--source a\)/);
  assert.match(some, /--platforms google,instagram,pinterest,facebook,houzz/);
  assert.match(some, /--max-posts 40/);
  assert.match(buildRunPrompt(spec({ mode: 'research', plats_off: ['google', 'instagram', 'pinterest', 'facebook', 'etsy', 'houzz'] }), ctx()).error, /at least one platform/);
  assert.match(buildRunPrompt(spec({ mode: 'research' }), ctx([brand('z', { sources: [], sources_info: [] })])).error, /No sources yet/);
  const done = buildRunPrompt(spec({ mode: 'research', brand_pick: ['x'] }), ctx([brand('x')], { registry: { x: { a: 'complete', b: 'complete' } } })).prompt;
  assert.match(done, /external sources for: x/);
  assert.match(done, /EXTRA STEP 1\.4b/);
});

test('the Run page holds no prompt: no prompt controls, no run text, no prompt endpoint', () => {
  const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
  for (const gone of ['id="prText"', 'id="prHow"', 'id="prCopy"', 'data-page="prompt"', 'page-prompt', 'buildPrompt', 'ONE background sub-agent', 'scheduled-prompt', '/api/prompts', 'prompt-counts']) assert.ok(!html.includes(gone), gone);
  assert.ok(html.includes('data-page="run"') && html.includes('id="prRunNow"') && html.includes('id="prResume"') && html.includes('id="prStop"'));
  assert.match(html, /postJson\("\/api\/agent-run", runSpec\(\)\)/);
  assert.ok(!/copy-id/.test(html), 'no Copy buttons for post ids');
  const server = fs.readFileSync(path.join(root, 'src', 'server.mjs'), 'utf8');
  assert.match(server, /built = runPromptFor\(b\)/);
  assert.doesNotMatch(server, /prompt: b\.prompt/);
});
