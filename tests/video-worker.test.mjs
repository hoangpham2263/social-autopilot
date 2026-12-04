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
  { const i = readIndex(); i.settings.max_retries = 1; saveIndex(i); }
  const it = await add('https://x.test/b');
  rows.get(it.rf_id).status = 'failed'; rows.get(it.rf_id).error = 'boom';
  await worker.tick();
  let a = get(it.id); assert.equal(a.status, 'running'); assert.equal(a.retries, 1); assert.match(a.note, /^Attempt 2 · retry/); assert.deepEqual(retries, [it.rf_id]);
  rows.get(it.rf_id).status = 'failed'; await worker.tick();
  a = get(it.id); assert.equal(a.status, 'failed'); assert.match(a.error, /gave up/);
});

test('a stalled video (Reelfast still running) never gets a second live job: logged, no retry, no re-create', async () => {
  { const i = readIndex(); i.settings.max_retries = 2; saveIndex(i); }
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

// a worker with the pick hook (src/video-routes.mjs gives the real picker): the next product comes from a fake pool
let picked = [], pool = [];
const rw = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 0, pick: async (batch) => {
  const url = pool.shift(); if (!url) return null; picked.push(batch.id);
  const it = newItem({ brand: batch.brand, product_url: url, product_title: 'P ' + url }); saveItem(it); return it;
} });
const { readPrefs, skippedUrls } = await import('../scripts/video-prefs.mjs');
const { pickProducts } = await import('../scripts/video-plan.mjs');
const { batchStats, resumeBrand } = await import('../src/video-worker.mjs');
// a batch of N running items (one create/auto call), defaults: no retry, pause after 3
let bn = 0;
const batchOf = async (urls, brand = 'b1', settings = {}) => {
  const id = 'b-t' + ++bn;
  { const i = readIndex(); Object.assign(i.settings, { max_retries: 0, pause_after: 3 }, settings); i.state.batches = { ...(i.state.batches || {}), [id]: { brand, collection: '', target: urls.length, created: new Date().toISOString(), replaced: 0 } }; saveIndex(i); }
  const its = []; for (const u of urls) { const it = Object.assign(newItem({ brand, product_url: u }), { batch: id }); saveItem(it); await rw.startOne(it); its.push(get(it.id)); }
  return { id, its };
};
const statOf = (id) => batchStats().find((x) => x.id === id);
const counted = (st) => st.done + st.running + st.queued;

test('any failure: no retry, the product is skipped and the next product keeps the batch count', async () => {
  { const i = readIndex(); i.state = {}; saveIndex(i); }
  const { id, its: [a1, a2] } = await batchOf(['https://x.test/p1', 'https://x.test/p2']); retries = []; pool = ['https://x.test/p3'];
  fail(a1.rf_id, busy('one@x')); await rw.tick();
  const a = get(a1.id); assert.equal(a.status, 'failed'); assert.deepEqual(retries, []); assert.ok(!a.recreates);
  const nx = readIndex().items.find((x) => x.replaces === a1.id); assert.ok(nx); assert.equal(nx.batch, id); assert.equal(nx.product_url, 'https://x.test/p3'); assert.equal(a.replaced_by, nx.id);
  assert.match(a.history.at(-1).text, new RegExp(`replaced by ${nx.id} for P https://x.test/p3`));
  assert.ok(readPrefs('b1')['https://x.test/p1'].skip); assert.ok(skippedUrls('b1').has('https://x.test/p1'));
  const st = statOf(id); assert.equal(counted(st), 2); assert.equal(st.replaced, 1); assert.equal(st.failed, 1);
  await rw.tick(); assert.equal(statOf(id).replaced, 1); // count is kept, nothing more queued
  void a2;
});

test('bad product page and timeouts are replaced the same way (no retry)', async () => {
  { const i = readIndex(); i.state = {}; saveIndex(i); }
  const { id, its: [g] } = await batchOf(['https://x.test/g1']); retries = []; pool = ['https://x.test/g2'];
  fail(g.rf_id, 'Không đọc được trang sản phẩm (trang chặn bot hoặc link sai).', { failed_task: 'photos' }); await rw.tick();
  assert.equal(get(g.id).status, 'failed'); assert.deepEqual(retries, []); assert.equal(statOf(id).replaced, 1);
  assert.equal(readPrefs('b1')['https://x.test/g1'].skip.reason, 'product page unreadable');
});

test('N failures in a row pause the brand; a job passing Script resumes and the batch is topped up', async () => {
  { const i = readIndex(); i.state = {}; saveIndex(i); }
  const { id, its: [s1, s2, s3] } = await batchOf(['https://x.test/r1', 'https://x.test/r2', 'https://x.test/r3'], 'b1', { pause_after: 2 }); pool = ['https://x.test/r4', 'https://x.test/r5'];
  fail(s1.rf_id, 'weird 1'); fail(s2.rf_id, 'weird 2'); await rw.tick();
  let st = statOf(id); assert.ok(st.paused); assert.equal(st.replaced, 0); assert.equal(counted(st), 1);
  assert.match(readIndex().state.paused.b1.reason, /2 in a row/);
  rows.get(s3.rf_id).stage = 'Scenes · 1/5'; await rw.tick(); // s3 passes Script: resumed, 2 replacements
  st = statOf(id); assert.ok(!st.paused); assert.equal(st.replaced, 2); assert.equal(counted(st), 3);
});

test('stuck Muse account early stop pauses replacements (no skip mark); Resume tops the batch up', async () => {
  { const i = readIndex(); i.state = {}; saveIndex(i); }
  const { id, its: [k1, k2] } = await batchOf(['https://x.test/k1', 'https://x.test/k2'], 'b1', { pause_after: 0 }); pool = ['https://x.test/k3', 'https://x.test/k4'];
  fail(k1.rf_id, busy('dead@x')); await rw.tick(); // 1st job on dead@x: normal skip + replacement
  assert.equal(statOf(id).replaced, 1);
  fail(k2.rf_id, busy('dead@x')); await rw.tick(); // 2nd job on the same account: early stop, paused
  const b = get(k2.id); assert.match(b.error, /is stuck on Reelfast/); assert.ok(!readPrefs('b1')['https://x.test/k2']?.skip);
  let st = statOf(id); assert.ok(st.paused); assert.equal(st.replaced, 1); assert.equal(counted(st), 1);
  resumeBrand('b1'); await rw.tick();
  st = statOf(id); assert.ok(!st.paused); assert.equal(st.replaced, 2); assert.equal(counted(st), 2);
});

test('no product left: the batch is closed with a note', async () => {
  { const i = readIndex(); i.state = {}; saveIndex(i); }
  const { id, its: [n1] } = await batchOf(['https://x.test/n1']); pool = [];
  fail(n1.rf_id, 'weird'); await rw.tick();
  const st = statOf(id); assert.ok(st.closed); assert.match(st.note, /No other product left/);
});

test('the picker leaves skipped products out', () => {
  const scan = { collections: [], products: [{ key: 'a', url: 'https://x.test/a1', collections: [] }, { key: 'b', url: 'https://x.test/b1', collections: [] }] };
  const out = pickProducts({ scan, counts: new Map([['b', 5]]), skip: new Set(['https://x.test/a1']), count: 1 });
  assert.equal(out[0].product.url, 'https://x.test/b1');
});

test('a failure waits before the next step (60 s before a retry, 15 s before a new job), the item keeps its slot', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; saveIndex(i); }
  const w = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 60000 });
  const it = await add('https://x.test/h'); retries = [];
  fail(it.rf_id, 'weird error'); await w.tick();
  let a = get(it.id); assert.equal(a.status, 'running'); assert.ok(a.heal_at > Date.now() + 50000); assert.deepEqual(retries, []);
  a.heal_at = Date.now() - 1; saveItem(a); await w.tick();
  assert.deepEqual(retries, [it.rf_id]); assert.equal(get(it.id).heal_at, 0);
});

test('a new job (muse_busy) waits only 15 s', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; saveIndex(i); }
  const w = createVideoWorker({ rf: fake, pollMs: 1e9, stallMs: 60000, pauseMs: 60000 });
  const it = await add('https://x.test/i'); const before = created;
  fail(it.rf_id, busy('q@x')); await w.tick();
  const a = get(it.id); assert.ok(a.heal_at > Date.now() + 10000 && a.heal_at <= Date.now() + 15000); assert.equal(created, before); assert.match(a.events.at(-1).text, /new job in 15 s/);
});

test('cross-job early stop: the same Muse account stuck on a 2nd job stops at once (no retry, no new job); a job passing Script clears the mark', async () => {
  { const i = readIndex(); i.settings.max_retries = 1; i.state = {}; saveIndex(i); }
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
  { const i = readIndex(); i.settings.max_retries = 1; i.state = { stuck_accounts: { 'old@x': { count: 1, since: Date.now() - STUCK_MS - 1, last_at: Date.now() - STUCK_MS - 1, rf_ids: ['RF-1'] } } }; saveIndex(i); }
  const it = await add('https://x.test/s4'); const before = created;
  fail(it.rf_id, busy('old@x')); await worker.tick();
  const a = get(it.id); assert.equal(a.status, 'running'); assert.equal(created, before + 1);
});

test('a dropped item is not resurrected by an in-flight tick', async () => {
  const { removeItem } = await import('../scripts/videos.mjs');
  const it = await add('https://s.test/products/drop-me');
  const real = fake.getVideo; let release; const gate = new Promise((r) => { release = r; });
  fake.getVideo = async (id) => { await gate; return real(id); };
  const ticking = worker.tick(); // the pass holds the item and waits on Reelfast
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(removeItem(it.id), true); // the user drops it meanwhile
  release(); await ticking; fake.getVideo = real;
  assert.equal(get(it.id), undefined, 'still gone after the pass finished');
  await worker.tick(); assert.equal(get(it.id), undefined, 'and after the next pass');
  const { saveItem: save, readIndex: read } = await import('../scripts/videos.mjs');
  save(it); assert.equal(read().items.some((x) => x.id === it.id), false, 'saveItem refuses a dropped id');
});

test('soft drop: the worker ignores the dropped item and a stale save never un-drops it; restore brings it back; bulk delete removes for good', async () => {
  const { softDrop, restoreItems, removeItem, saveItem: save } = await import('../scripts/videos.mjs');
  const a = await add('https://s.test/products/soft-a'), b = await add('https://s.test/products/soft-b');
  const stale = { ...a };                       // a worker pass holding the old copy
  assert.equal(softDrop(a.id), true);
  save({ ...stale, progress: 55 });             // its late save must not clear the flag
  assert.equal(get(a.id).dropped, true, 'still dropped after a stale save');
  await worker.tick(); assert.equal(get(a.id).dropped, true, 'and after a worker pass'); assert.notEqual(get(a.id).status, 'failed');
  assert.equal(restoreItems([a.id]), 1); assert.equal(get(a.id).dropped, undefined, 'restored');
  softDrop(a.id); softDrop(b.id);
  assert.equal(removeItem(a.id) && removeItem(b.id), true); assert.equal(get(a.id), undefined); assert.equal(get(b.id), undefined, 'bulk delete');
});
