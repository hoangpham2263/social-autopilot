// Videos -> Posts hand-off (scripts/video-post.mjs) with a throw-away brand and workspace: nothing is hosted, sent or posted.
// to-post: fields, idempotent, needs_caption/ready; Approve (finalize/writeback) writes a register entry with the video + REEL; the payload
// for it (metricool-mcp.mjs payload, a dry print) is a Reel with the hosted video_url. Hosting itself: tests/host-image.test.mjs (mp4).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.SA_SKILL_SCRIPTS = path.join(tool, 'tests', 'fixtures', 'skill-scripts');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'social-autopilot-vpost-'));
const skills = path.join(tmp, 'skills'), ws = path.join(tmp, 'workspace'), brandDir = path.join(skills, 'brands', 'testbrand');
process.env.SA_SKILLS_ROOT = skills; process.env.SA_WORKSPACE = ws;
const write = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); };
write(path.join(skills, '_core', 'SKILL.md'), '# test\n');
write(path.join(brandDir, 'brief.md'), '# Test\n\n## 1. Nhận diện\n- Tên thương hiệu (*): TestBrand\n');
write(path.join(brandDir, 'brand.json'), JSON.stringify({ version: 1, brand: 'TestBrand', enabled: true,
  channels: [{ network: 'facebook', lang: ['en'], enabled: true }, { network: 'instagram', lang: ['en'], enabled: true }, { network: 'pinterest', lang: ['en'], enabled: true, board_id: '1' }],
  language_policy: { mode: 'single', review_langs: [] }, cadence: { timezone: 'America/Los_Angeles', posts_per_week: 3, slots: [] }, metricool: { brand_name: 'Test Brand', blog_id: '1111' } }));
write(path.join(ws, 'metricool-brands.json'), JSON.stringify({ version: 1, brands: [{ name: 'Test Brand', blog_id: '1111', timezone: 'Indian/Christmas', networks: ['facebook', 'instagram'], skill_id: 'testbrand' }] }));

const { videoToPost, postOf } = await import('../scripts/video-post.mjs');
const { saveItem, newItem, readIndex, videoFile } = await import('../scripts/videos.mjs');
const { finalize } = await import('../scripts/finalize.mjs');
const { findDraft } = await import('../scripts/lib.mjs');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64, 7)]);
let seq = 100;
function video(over = {}) {
  const it = { ...newItem({ brand: 'testbrand', product_url: 'https://shop.test/p/1', product_title: 'Pink sign' }), rf_id: `RF-${++seq}`, status: 'done', ...over };
  saveItem(it); fs.mkdirSync(path.dirname(videoFile(it)), { recursive: true }); fs.writeFileSync(videoFile(it), MP4); return it;
}
const row = (it) => readIndex().items.find((x) => x.id === it.id);

test('refuses: unknown, not done, not downloaded, ad hoc', () => {
  assert.throws(() => videoToPost({ id: 'nope' }), /Unknown video/);
  const a = video({ status: 'running' }); assert.throws(() => videoToPost({ id: a.id }), /not finished/);
  const b = video(); fs.rmSync(videoFile(b)); assert.throws(() => videoToPost({ id: b.id }), /Download/);
  const c = video({ brand: 'adhoc' }); assert.throws(() => videoToPost({ id: c.id }), /ad hoc/i);
});

test('to-post without a caption: needs_caption draft, one-to-one, idempotent, library untouched', () => {
  const it = video();
  const r = videoToPost({ id: it.id });
  assert.equal(r.created, true); assert.equal(r.status, 'needs_caption');
  const { draft, status, dir } = findDraft(r.id);
  assert.equal(status.status, 'needs_caption');
  assert.equal(draft.kind, 'video'); assert.equal(draft.facebook_post_type, 'REEL'); assert.equal(draft.source.kind, 'reelfast'); assert.equal(draft.source.rf_id, it.rf_id);
  assert.deepEqual(draft.networks.map((n) => n.network), ['facebook', 'instagram']); // Pinterest needs images: not offered
  assert.ok(fs.readFileSync(path.join(dir, 'video.mp4')).equals(MP4));
  assert.equal(row(it).post_id, r.id);
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(videoFile(it)), 'meta.json'), 'utf8')).post_id, r.id);
  const again = videoToPost({ id: it.id, caption: 'other' });
  assert.equal(again.created, false); assert.equal(again.id, r.id);
  assert.deepEqual(postOf(row(it)), { id: r.id, status: 'needs_caption', post: '' });
  assert.ok(fs.existsSync(videoFile(it)), 'the video stays in the library');
});

test('to-post with a good caption is ready; Approve writes the register entry with the video + REEL; planning gives a Reel', () => {
  const it = video();
  const r = videoToPost({ id: it.id, caption: 'A pink sign for your wall.\n\n#TestBrand' });
  assert.equal(r.status, 'ready', JSON.stringify(r.problems));
  const f = finalize(r.id);
  assert.equal(f.status, 'approved'); assert.match(f.brand_post.id, /^POST-\d+$/);
  const file = path.join(ws, 'posts', 'testbrand', 'catalog.json');
  const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
  const p = cat.posts.find((x) => x.id === f.brand_post.id);
  assert.equal(p.video, 'video.mp4'); assert.equal(p.facebook_post_type, 'REEL'); assert.equal(p.status, 'approved'); assert.equal(p.image, undefined);
  assert.match(p.source, /^social-autopilot /); assert.equal(p.video_source.rf_id, it.rf_id);
  assert.ok(fs.existsSync(path.join(ws, 'posts', 'testbrand', p.folder, 'video.mp4')));
  assert.equal(postOf(row(it)).post, p.id);
  // Hosting is mocked: the host step would write video_url; planning (payload, a dry print) then builds a Reel for facebook + instagram.
  p.video_url = 'https://raw.githubusercontent.com/example/sources/main/testbrand/2026/12/post.mp4';
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 30);
  p.schedule = { facebook: { date_time: `${d.toISOString().slice(0, 10)}T10:00`, timezone: 'America/Los_Angeles' } };
  fs.writeFileSync(file, JSON.stringify(cat, null, 2));
  const out = spawnSync(process.execPath, [path.join(tool, 'scripts', 'metricool-mcp.mjs'), 'payload', '--brand', 'testbrand', '--posts', p.id], { env: process.env, encoding: 'utf8' });
  const info = JSON.parse(JSON.parse(out.stdout).items[0].args.info);
  assert.deepEqual(info.media, [p.video_url]);
  assert.deepEqual(info.providers, [{ network: 'facebook' }, { network: 'instagram' }]);
  assert.equal(info.facebookData.type, 'REEL'); assert.equal(info.instagramData.type, 'REEL');
  assert.match(info.publicationDate.dateTime, /T10:00/);
});

test('a wrong caption stays needs_caption with the problem', () => {
  const r = videoToPost({ id: video().id, caption: '**bold** text' });
  assert.equal(r.status, 'needs_caption'); assert.ok(r.problems.some((x) => /Markdown/.test(x)));
});
