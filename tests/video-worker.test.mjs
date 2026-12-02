// src/video-worker.mjs with a fake Reelfast client and a temporary workspace: finished -> download, failed -> auto retry up to max_retries, stalled -> heal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-vw-'));
const { createVideoWorker } = await import('../src/video-worker.mjs');
const { readIndex, saveIndex, saveItem, newItem, videoFile } = await import('../scripts/videos.mjs');

const rows = new Map(); let n = 200, retries = [], created = 0;
const fake = {
  async createVideo({ url }) { created++; const rf_id = `RF-${++n}`; rows.set(rf_id, { rf_id, url, status: 'running', progress: 10, eta_min: 9, stage: 'Script', title: 'T', video_file: '', duration_s: 0 }); return { ok: true, rfId: rf_id, video: rows.get(rf_id) }; },
  async getVideo(id) { return rows.get(id) || null; },
  async listVideos() { return { rows: [...rows.values()] }; },
  async downloadVideo(id, out) { writeFileSync(out, 'mp4'); return { ok: true, file: out }; },
  async retryVideo(id) { if (rows.get(id).status !== 'failed') throw new Error('has not failed'); retries.push(id); rows.get(id).status = 'running'; return { ok: true }; },
};
const worker = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000 });
const add = async (u) => { const it = newItem({ brand: 'b1', product_url: u, style: '' }); saveItem(it); await worker.startOne(it); return readIndex().items.find((x) => x.id === it.id); };
const get = (id) => readIndex().items.find((x) => x.id === id);

test('a finished video is downloaded', async () => {
  const it = await add('https://x.test/a'); assert.equal(it.status, 'running');
  Object.assign(rows.get(it.rf_id), { status: 'done', video_file: '/m.mp4', duration_s: 20 });
  await worker.tick();
  const d = get(it.id); assert.equal(d.status, 'done'); assert.ok(existsSync(videoFile(d)));
  assert.equal(worker.pending(), false);
});

test('a failed video is retried automatically, up to max_retries, then left failed', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; saveIndex(i); }
  const it = await add('https://x.test/b');
  rows.get(it.rf_id).status = 'failed'; rows.get(it.rf_id).error = 'boom';
  await worker.tick();
  let a = get(it.id); assert.equal(a.status, 'running'); assert.equal(a.retries, 1); assert.match(a.note, /Retry 1\/1/); assert.deepEqual(retries, [it.rf_id]);
  rows.get(it.rf_id).status = 'failed'; await worker.tick();
  a = get(it.id); assert.equal(a.status, 'failed'); assert.match(a.error, /gave up after 1/);
});

test('a stalled video is healed (retry fails while running -> re-created)', async () => {
  { const i = readIndex(); i.settings.max_retries = 2; saveIndex(i); }
  const it = await add('https://x.test/c'); const old = it.rf_id, before = created;
  const x = get(it.id); x.last_progress = rows.get(old).progress; x.progress_at = Date.now() - 5 * 60000; saveItem(x); // no change for 5 min > stallMs 1 min
  await worker.tick();
  const h = get(it.id); assert.equal(h.status, 'running'); assert.equal(h.retries, 1); assert.equal(created, before + 1); assert.deepEqual(h.replaced, [old]); assert.notEqual(h.rf_id, old);
  assert.match(h.events.at(-1).text, /re-created/);
});
