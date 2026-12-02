// src/video-worker.mjs with a fake Reelfast client and a temporary workspace: finished -> download, failed -> auto retry up to max_retries, stalled -> heal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-vw-'));
const { createVideoWorker, classify, museAccount } = await import('../src/video-worker.mjs');
const { readIndex, saveIndex, saveItem, newItem, videoFile } = await import('../scripts/videos.mjs');

const rows = new Map(); let n = 200, retries = [], created = 0;
const fake = {
  async createVideo({ url }) { created++; const rf_id = `RF-${++n}`; rows.set(rf_id, { rf_id, url, status: 'running', progress: 10, eta_min: 9, stage: 'Script', title: 'T', video_file: '', duration_s: 0 }); return { ok: true, rfId: rf_id, video: rows.get(rf_id) }; },
  async getVideo(id) { return rows.get(id) || null; },
  async listVideos() { return { rows: [...rows.values()] }; },
  async downloadVideo(id, out) { writeFileSync(out, 'mp4'); return { ok: true, file: out }; },
  async retryVideo(id) { if (rows.get(id).status !== 'failed') throw new Error('has not failed'); retries.push(id); rows.get(id).status = 'running'; return { ok: true }; },
};
const worker = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 0 });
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
  { const i = readIndex(); i.settings.max_retries = 1; i.settings.max_recreates = 0; saveIndex(i); }
  const it = await add('https://x.test/b');
  rows.get(it.rf_id).status = 'failed'; rows.get(it.rf_id).error = 'boom';
  await worker.tick();
  let a = get(it.id); assert.equal(a.status, 'running'); assert.equal(a.retries, 1); assert.match(a.note, /^Attempt 2 · retry/); assert.deepEqual(retries, [it.rf_id]);
  rows.get(it.rf_id).status = 'failed'; await worker.tick();
  a = get(it.id); assert.equal(a.status, 'failed'); assert.match(a.error, /gave up/);
});

test('a stalled video (Reelfast still running) never gets a second live job: logged, no retry, no re-create', async () => {
  { const i = readIndex(); i.settings.max_retries = 2; i.settings.max_recreates = 2; saveIndex(i); }
  const it = await add('https://x.test/c'); const old = it.rf_id, before = created;
  const x = get(it.id); x.last_progress = rows.get(old).progress; x.last_stage = rows.get(old).stage; x.progress_at = Date.now() - 5 * 60000; saveItem(x); // no change for 5 min > stallMs 1 min
  await worker.tick(); await worker.tick();
  const h = get(it.id); assert.equal(h.status, 'running'); assert.equal(h.rf_id, old); assert.equal(created, before); assert.ok(!h.retries);
  assert.equal(h.events.filter((e) => /^no progress for/.test(e.text)).length, 1);
});

test('the already-retried failure (Reelfast not restarted yet) does not burn another retry', async () => {
  { const i = readIndex(); i.settings.max_retries = 2; saveIndex(i); }
  const it = await add('https://x.test/d'); const r = rows.get(it.rf_id);
  Object.assign(r, { status: 'failed', finished_ms: Date.now() - 1000 }); retries = [];
  await worker.tick(); assert.deepEqual(retries, [it.rf_id]);
  r.status = 'failed'; await worker.tick(); // same old failure still shown
  let a = get(it.id); assert.equal(a.retries, 1); assert.equal(a.status, 'running'); assert.deepEqual(retries, [it.rf_id]);
  r.finished_ms = Date.now() + 1000; await worker.tick(); // a new failure after the retry
  a = get(it.id); assert.equal(a.retries, 2); assert.deepEqual(retries, [it.rf_id, it.rf_id]);
});

test('stall clock is persisted: unchanged % and stage keep progress_at, a stage change resets it; task errors are logged once', async () => {
  const it = await add('https://x.test/e'); const r = rows.get(it.rf_id);
  await worker.tick(); const t0 = get(it.id).progress_at; assert.ok(t0);
  Object.assign(r, { eta_min: 3, task_error: 'Analysis: Muse busy' }); await worker.tick(); await worker.tick();
  let a = get(it.id); assert.equal(a.progress_at, t0); assert.equal(a.events.filter((e) => e.text === 'Reelfast: Analysis: Muse busy').length, 1);
  const x = get(it.id); x.progress_at = 1; saveItem(x); r.stage = 'Scenes'; r.task_error = ''; await worker.tick();
  a = get(it.id); assert.ok(a.progress_at > 1); assert.equal(a.last_stage, 'Scenes'); assert.equal(a.status, 'running');
});

const busy = (acc) => `Muse "${acc}": Muse vẫn đang tạo lượt trước, quá thời gian chờ lượt trước xong.`;
const fail = (id, error, o = {}) => Object.assign(rows.get(id), { status: 'failed', error, finished_ms: Date.now() + 1000, ...o });
const liveJobs = (url) => [...rows.values()].filter((r) => r.url === url && r.status === 'running').length;

test('classify + museAccount read the Reelfast error texts', () => {
  assert.equal(classify({ error: busy('a@x') }), 'muse_busy'); assert.equal(museAccount({ error: busy('a@x') }), 'a@x');
  assert.equal(classify({ error: 'Muse "b": Quá thời gian chờ Muse tạo video: không thấy video mới trong 10 phút' }), 'video_timeout');
  assert.equal(classify({ error: 'Không đọc được trang sản phẩm (trang chặn bot hoặc link sai).', failed_task: 'photos' }), 'bad_page');
  assert.equal(classify({ error: 'weird' }), 'unknown');
});

test('muse_busy -> new job immediately (no Reelfast retry: it reuses the stuck account), SA id kept, history; the new-job cap gives up', async () => {
  { const i = readIndex(); i.settings.max_retries = 5; i.settings.max_recreates = 1; saveIndex(i); }
  const url = 'https://x.test/f'; const it = await add(url); const first = it.rf_id; retries = [];
  fail(first, busy('stuck@x')); await worker.tick();
  let a = get(it.id); assert.deepEqual(retries, []); assert.notEqual(a.rf_id, first); assert.equal(a.id, it.id); assert.equal(a.recreates, 1); assert.deepEqual(a.replaced, [first]);
  assert.match(a.history.at(-1).text, new RegExp(`replaced by ${a.rf_id} after Muse account stuck`)); assert.match(a.note, /^Attempt 2 · new job RF-\d+ after Muse account stuck/);
  assert.equal(liveJobs(url), 1);
  const second = a.rf_id; fail(second, busy('other@x')); await worker.tick(); // stuck again, new-job cap (1) reached
  a = get(it.id); assert.equal(a.status, 'failed'); assert.match(a.error, /gave up: Muse account stuck/); assert.equal(a.rf_id, second); assert.equal(liveJobs(url), 0); assert.deepEqual(retries, []);
});

test('video_timeout: retry once (keeps scenes), then a new job', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; i.settings.max_recreates = 2; saveIndex(i); }
  const url = 'https://x.test/t'; const it = await add(url); const first = it.rf_id; retries = [];
  const vt = (acc) => `Muse "${acc}": Quá thời gian chờ Muse tạo video: không thấy video mới`;
  fail(first, vt('a@x')); await worker.tick();
  let a = get(it.id); assert.deepEqual(retries, [first]); assert.equal(a.rf_id, first);
  fail(first, vt('b@x')); await worker.tick(); // retries used (even on another account) -> new job
  a = get(it.id); assert.notEqual(a.rf_id, first); assert.equal(a.recreates, 1); assert.equal(liveJobs(url), 1);
});

test('bad product page: one re-create, then give up as a bad link', async () => {
  { const i = readIndex(); i.settings.max_retries = 2; i.settings.max_recreates = 2; saveIndex(i); }
  const it = await add('https://x.test/g'); const bad = 'Không đọc được trang sản phẩm (trang chặn bot hoặc link sai).'; retries = [];
  fail(it.rf_id, bad, { failed_task: 'photos' }); await worker.tick();
  let a = get(it.id); assert.equal(a.recreates, 1); assert.deepEqual(retries, []);
  fail(a.rf_id, bad, { failed_task: 'photos' }); await worker.tick();
  a = get(it.id); assert.equal(a.status, 'failed'); assert.match(a.error, /bad link/); assert.equal(a.recreates, 1);
});

test('a failure waits before the next step (60 s before a retry, 15 s before a new job), the item keeps its slot', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; i.settings.max_recreates = 2; saveIndex(i); }
  const w = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 60000 });
  const it = await add('https://x.test/h'); retries = [];
  fail(it.rf_id, 'weird error'); await w.tick();
  let a = get(it.id); assert.equal(a.status, 'running'); assert.ok(a.heal_at > Date.now() + 50000); assert.deepEqual(retries, []);
  a.heal_at = Date.now() - 1; saveItem(a); await w.tick();
  assert.deepEqual(retries, [it.rf_id]); assert.equal(get(it.id).heal_at, 0);
});

test('a new job (muse_busy) waits only 15 s', async () => {
  const w = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 60000 });
  const it = await add('https://x.test/i'); const before = created;
  fail(it.rf_id, busy('q@x')); await w.tick();
  const a = get(it.id); assert.ok(a.heal_at > Date.now() + 10000 && a.heal_at <= Date.now() + 15000); assert.equal(created, before); assert.match(a.events.at(-1).text, /new job in 15 s/);
});

test('cross-job early stop: the same Muse account stuck on a 2nd job stops at once (no retry, no new job); a job passing Script clears the mark', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; i.settings.max_recreates = 2; i.state = {}; saveIndex(i); }
  const { stuckAccounts } = await import('../src/video-worker.mjs');
  const a1 = await add('https://x.test/s1'); retries = [];
  fail(a1.rf_id, busy('bad@x')); await worker.tick(); // first job: marked, new job made
  let a = get(a1.id); assert.equal(a.recreates, 1); assert.deepEqual(stuckAccounts()['bad@x'].rf_ids, [a1.rf_id]);
  const before = created; fail(a.rf_id, busy('bad@x')); await worker.tick(); // the new job dies on the same account
  a = get(a1.id); assert.equal(a.status, 'failed'); assert.equal(created, before); assert.deepEqual(retries, []);
  assert.match(a.error, /^Muse account bad@x is stuck on Reelfast\. Reset or disable it/); assert.match(a.events.at(-1).text, /stopped early/);
  const b1 = await add('https://x.test/s2'); const b0 = created; fail(b1.rf_id, busy('bad@x')); await worker.tick(); // another item, same account: early stop too
  assert.equal(get(b1.id).status, 'failed'); assert.equal(created, b0);
  const c1 = await add('https://x.test/s3'); await worker.tick(); rows.get(c1.rf_id).stage = 'Scenes · 1/5'; await worker.tick(); // a job passes Script
  assert.deepEqual(stuckAccounts(), {}); assert.match(get(c1.id).events.at(-1).text, /passed Script: stuck Muse accounts cleared/);
});

test('a stuck mark older than 60 min is ignored (normal policy again)', async () => {
  const { STUCK_MS } = await import('../src/video-worker.mjs');
  { const i = readIndex(); i.state = { stuck_accounts: { 'old@x': { count: 1, since: Date.now() - STUCK_MS - 1, last_at: Date.now() - STUCK_MS - 1, rf_ids: ['RF-1'] } } }; saveIndex(i); }
  const it = await add('https://x.test/s4'); const before = created;
  fail(it.rf_id, busy('old@x')); await worker.tick();
  const a = get(it.id); assert.equal(a.status, 'running'); assert.equal(created, before + 1);
});
