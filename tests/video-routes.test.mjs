// src/video-routes.mjs with a fake Reelfast client and a temporary workspace: queue + concurrency, progress, finish + local copy, retry, delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-vid-'));
const { createVideoRoutes } = await import('../src/video-routes.mjs');
const { readIndex, videoFile } = await import('../scripts/videos.mjs');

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
