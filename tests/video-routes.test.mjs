// src/video-routes.mjs with a fake Reelfast client and a temporary workspace: queue + concurrency, progress, finish + local copy, retry, delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-vid-'));
const { createVideoRoutes } = await import('../src/video-routes.mjs');
const { readIndex, saveIndex, videoFile } = await import('../scripts/videos.mjs');

let n = 100; const rows = new Map();
const fake = {
  async createVideo({ url }) { const rf_id = `RF-${++n}`; rows.set(rf_id, { rf_id, url, status: 'running', progress: 10, eta_min: 9, stage: 'Script', title: 'T', host: 'x.test', video_file: '', duration_s: 0 }); return { ok: true, rfId: rf_id, video: rows.get(rf_id) }; },
  async getVideo(id) { return rows.get(id) || null; },
  async listVideos() { return { rows: [...rows.values()] }; },
  async downloadVideo(id, out) { writeFileSync(out, 'mp4'); return { ok: true, file: out }; },
  async retryVideo(id) { rows.get(id).status = 'running'; return { ok: true }; },
};
const routes = createVideoRoutes({ root: process.cwd(), discovered: () => ({ brands: [{ id: 'b1', brand: 'Brand 1' }] }), rf: fake, pollMs: 1e9 });
const call = async (method, path, data) => {
  let out, pend;
  const api = (res, fn) => { pend = Promise.resolve().then(fn).then((v) => { out = v; }); };
  const body = async () => data || {};
  const handled = await routes.handle(path, { method, url: path, headers: {} }, {}, { api, body, send: (r, s, d) => { out = { status: s, ...d }; }, get: (k) => new URL('http://x' + path).searchParams.get(k) || '' });
  assert.ok(handled !== false, path); await pend; return out;
};

test('create queues, starts up to the concurrency, the rest wait', async () => {
  await call('POST', '/api/videos/settings', { concurrency: 2 });
  const r = await call('POST', '/api/videos/create', { brand: 'b1', style: 'gift', items: [{ url: 'https://x.test/a' }, { url: 'https://x.test/b' }, { url: 'https://x.test/c' }] });
  assert.equal(r.count, 3); assert.equal(r.running, 2); assert.equal(r.queued, 1);
  assert.ok(existsSync(join(process.env.SA_WORKSPACE, 'videos', 'b1', 'RF-101', 'meta.json')));
  assert.ok(!existsSync(join(process.env.SA_WORKSPACE, 'posts')));
});

test('a finished video is downloaded and a queued one starts', async () => {
  rows.get('RF-101').status = 'done'; rows.get('RF-101').video_file = '/media/1.mp4'; rows.get('RF-101').duration_s = 28;
  await routes.tick();
  const it = readIndex().items.find((x) => x.rf_id === 'RF-101');
  assert.equal(it.status, 'done'); assert.ok(existsSync(videoFile(it)));
  assert.equal(readIndex().items.filter((x) => x.status === 'running').length, 2); // RF-102 + the third one started
  assert.equal(readIndex().items.filter((x) => x.status === 'queued').length, 0);
});

test('a failed video can be retried, and delete removes the local copy', async () => {
  { const idx = readIndex(); idx.settings.max_retries = 0; saveIndex(idx); } // automatic retry off: the item stays failed for the manual retry
  rows.get('RF-102').status = 'failed'; rows.get('RF-102').error = 'boom';
  await routes.tick();
  const f = readIndex().items.find((x) => x.rf_id === 'RF-102'); assert.equal(f.status, 'failed'); assert.equal(f.error, 'boom');
  const r = await call('POST', '/api/videos/retry', { id: f.id }); assert.equal(r.items.find((x) => x.id === f.id).status, 'running');
  const d = readIndex().items.find((x) => x.rf_id === 'RF-101');
  await call('POST', '/api/videos/delete', { id: d.id });
  assert.ok(!existsSync(videoFile(d))); assert.ok(!readIndex().items.some((x) => x.id === d.id));
  await assert.rejects(() => call('POST', '/api/videos/create', { style: 'nope', url: 'https://x.test/z' }), /Unknown style/);
  routes.stop();
});

test('a failed video is retried automatically, up to max_retries, then left failed', async () => {
  const idx = readIndex(); idx.settings.max_retries = 1; saveIndex(idx);
  const it = readIndex().items.find((x) => x.rf_id === 'RF-102'); assert.ok(it);
  rows.get('RF-102').status = 'failed'; rows.get('RF-102').error = 'boom';
  const cur = readIndex(); const x = cur.items.find((y) => y.rf_id === 'RF-102'); x.status = 'running'; x.retries = 0; saveIndex(cur);
  await routes.tick();
  let a = readIndex().items.find((y) => y.rf_id === 'RF-102'); assert.equal(a.status, 'running'); assert.equal(a.retries, 1); assert.match(a.note, /Retry 1 of 1|Retry 1[/]1/);
  rows.get('RF-102').status = 'failed'; await routes.tick();
  a = readIndex().items.find((y) => y.rf_id === 'RF-102'); assert.equal(a.status, 'failed'); assert.match(a.error, /gave up after 1/);
  routes.stop();
});

test('Reelfast connection: save, never echo the password, reset the session, test login', async () => {
  const { createReelfast } = await import('../scripts/reelfast.mjs');
  const { readFileSync, mkdirSync } = await import('node:fs');
  const f = join(process.env.SA_WORKSPACE, 'secrets', 'reelfast.json');
  let resets = 0, ok = true; fake.reset = () => { resets++; }; fake.testLogin = async () => ok ? { ok: true } : { ok: false, error: 'Wrong password: Reelfast did not accept it.' };
  let g = await call('GET', '/api/videos/settings');
  assert.equal(g.reelfast.base, 'http://192.168.9.137:8792'); assert.equal(g.reelfast.has_password, true);
  let r = await call('POST', '/api/videos/settings', { reelfast_base: 'http://10.0.0.5:9000/', reelfast_password: 'S3cret!pw' });
  assert.equal(r.reelfast.base, 'http://10.0.0.5:9000'); assert.ok(!JSON.stringify(r).includes('S3cret!pw'));
  assert.ok(!JSON.stringify(await call('GET', '/api/videos/settings')).includes('S3cret!pw'));
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { base: 'http://10.0.0.5:9000', password: 'S3cret!pw' }); assert.equal(resets, 1);
  r = await call('POST', '/api/videos/settings', { reelfast_base: 'http://10.0.0.6:9000', reelfast_password: '' }); // empty = keep
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).password, 'S3cret!pw');
  await assert.rejects(() => call('POST', '/api/videos/settings', { reelfast_base: 'ftp://x' }), /http/);
  await assert.rejects(() => call('POST', '/api/videos/settings', { reelfast_password: 'x'.repeat(201) }), /too long/);
  assert.deepEqual(await call('POST', '/api/videos/reelfast-test', {}), { ok: true });
  ok = false; assert.match((await call('POST', '/api/videos/reelfast-test', {})).error, /Wrong password/);
  // the real client: reset() drops the cached session file; testLogin reports a wrong password without the secret
  const sess = join(process.env.SA_WORKSPACE, 'secrets', 'sess-test.json'); writeFileSync(sess, '{"cookie":"a=b"}');
  const c = createReelfast({ config: { base: 'http://x.test', password: 'pw' }, sessionFile: sess, loginImpl: async (cfg) => { if (cfg.password !== 'pw') throw 0; throw Object.assign(new Error('Reelfast login failed: the password was not accepted.'), { name: 'ReelfastError' }); } });
  c.reset(); assert.ok(!existsSync(sess));
  const t = await c.testLogin(); assert.equal(t.ok, false); assert.ok(!JSON.stringify(t).includes('"pw"'));
});
