// scripts/reelfast.mjs with a mocked fetch: action discovery, request encoding, library parsing (saved /videos page), create diff, retry, re-login.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReelfast, parseLibrary } from '../scripts/reelfast.mjs';

const FIXTURE = readFileSync(new URL('./fixtures/reelfast-videos.html', import.meta.url), 'utf8');
const tmp = () => mkdtempSync(join(tmpdir(), 'rf-'));
const job = (n, o = {}) => ({ id: n, code: `RF-${String(n).padStart(4, '0')}`, dossierId: n, title: `P${n}`, host: 'shop.test', url: `https://shop.test/products/p${n}`, status: 'running', createdAt: '2026-12-02 09:00:00', finishedAt: null, videoFile: '', seconds: 28, summary: { tasks: [], failedTask: '' }, error: '', ...o });
const page = (jobs) => {
  const payload = JSON.stringify({ jobs, counts: { all: jobs.length }, totalFiltered: jobs.length, page: 1, pageSize: 20, totalPages: 1 });
  const rows = jobs.map((j) => `<tr><td>${j.code}</td><td><div role="progressbar" aria-valuenow="${j.progress ?? 10}"></div><span>10<!-- -->% · <span>còn ~<!-- -->7<!-- --> phút</span></span></td></tr>`).join('');
  return `<html><script>self.__next_f.push([1,${JSON.stringify(payload)}])</script><table>${rows}</table></html>`;
};
const res = (body, status = 200, headers = {}) => new Response(body, { status, headers });
const START = 'aaaa1111aaaa1111aaaa1111aaaa1111', RETRY = 'bbbb2222bbbb2222bbbb2222bbbb2222';

function mock({ jobs = () => [], onPost } = {}) {
  const calls = [];
  const m = { calls };
  m.fetchImpl = async (url, o = {}) => {
    const u = new URL(url); calls.push({ method: o.method || 'GET', path: u.pathname + u.search, headers: o.headers || {}, body: o.body });
    if (o.method === 'POST') return onPost ? onPost(o) : res('0:{}');
    if (u.pathname === '/') return res('<script src="/_next/static/chunks/a.js"></script><select id="intake-style"><option value="" selected="">Auto</option><option value="ugc">UGC (x)</option></select>');
    if (u.pathname === '/_next/static/chunks/a.js') return res(`x.createServerReference)("${START}",r.callServer,void 0,r.findSourceMapURL,"startLinkVideoAction");y.createServerReference)("${RETRY}",t.callServer,void 0,t.findSourceMapURL,"retryLinkTaskAction")`);
    if (u.pathname === '/videos') return res(page(jobs()));
    return res('no', 404);
  };
  return m;
}
const make = (m, extra = {}) => createReelfast({ fetchImpl: (...a) => m.fetchImpl(...a), config: { base: 'http://rf.test', password: 'x' }, sessionFile: join(tmp(), 's.json'), loginImpl: async () => 'dossier_session=abc', retryDelayMs: 1, ...extra });

test('parseLibrary reads the saved /videos page', () => {
  const r = parseLibrary(FIXTURE);
  assert.equal(r.rows.length, 20); assert.equal(r.totalPages, 4); assert.equal(r.counts.all, 75);
  const run = r.rows.find((x) => x.rf_id === 'RF-0075');
  assert.equal(run.status, 'running'); assert.ok(run.progress > 0 && run.progress < 100); assert.ok(run.eta_min > 0); assert.equal(run.host, 'grenheim.com');
  const done = r.rows.find((x) => x.rf_id === 'RF-0074');
  assert.equal(done.status, 'done'); assert.equal(done.progress, 100); assert.match(done.video_file, /^\/media\/74\/.+\.mp4$/); assert.equal(done.duration_s, 28);
  const bad = r.rows.find((x) => x.status === 'failed'); assert.ok(bad.failed_task && bad.error);
});

test('discoverActions reads the ids from the chunks, falls back to the known ones', async () => {
  const a = await make(mock()).discoverActions();
  assert.equal(a.startLinkVideoAction, START); assert.equal(a.retryLinkTaskAction, RETRY); assert.equal(a.source, 'page');
  const m = mock(); const f = m.fetchImpl; m.fetchImpl = async (u, o) => (String(u).endsWith('a.js') ? res('nothing') : f(u, o));
  const b = await make(m).discoverActions();
  assert.equal(b.source, 'known'); assert.match(b.startLinkVideoAction, /^40a54e1f/);
});

test('createVideo sends the Next action multipart and finds the new RF id by diff', async () => {
  let created = false;
  const m = mock({ jobs: () => (created ? [job(5, { url: 'https://shop.test/products/new' }), job(4)] : [job(4)]), onPost: () => { created = true; return res('0:{}'); } });
  const rf = make(m);
  const r = await rf.createVideo({ url: 'https://shop.test/products/new', style: 'gift', notes: 'hi', waitMs: 3000 });
  assert.deepEqual([r.ok, r.rfId], [true, 'RF-0005']);
  const p = m.calls.find((c) => c.method === 'POST');
  assert.equal(p.headers['next-action'], START); assert.equal(p.headers.accept, 'text/x-component'); assert.ok(p.headers.cookie.includes('dossier_session=abc'));
  assert.equal(p.body.get('_1_url'), 'https://shop.test/products/new'); assert.equal(p.body.get('_1_style'), 'gift'); assert.equal(p.body.get('_1_notes'), 'hi'); assert.equal(p.body.get('0'), '["$K1"]');
  await assert.rejects(() => rf.createVideo({ url: 'nope' }), /product link/);
});

test('createVideo reports a refused request (500) without repeating the create', async () => {
  const m = mock({ jobs: () => [job(1)], onPost: () => res('digest', 500) });
  await assert.rejects(() => make(m).createVideo({ url: 'https://shop.test/x' }), /HTTP 500/);
  assert.equal(m.calls.filter((c) => c.method === 'POST').length, 1);
});

test('retryVideo posts jobId and the failed task, and refuses a video that has not failed', async () => {
  const jobs = [job(7, { status: 'failed', summary: { tasks: [], failedTask: 'video' } }), job(8)];
  const m = mock({ jobs: () => jobs }); const rf = make(m);
  const r = await rf.retryVideo('RF-0007'); assert.equal(r.task, 'video');
  const p = m.calls.find((c) => c.method === 'POST');
  assert.equal(p.headers['next-action'], RETRY); assert.equal(p.body.get('_1_jobId'), '7'); assert.equal(p.body.get('_1_task'), 'video');
  await assert.rejects(() => rf.retryVideo('RF-0008'), /not failed/);
});

test('a redirect to /login triggers one re-login, then the request is repeated', async () => {
  let n = 0, logins = 0;
  const m = { fetchImpl: async () => (n++ === 0 ? res('', 307, { location: '/login' }) : res(page([job(1)]))) };
  const rf = make(m, { loginImpl: async () => { logins++; return 'dossier_session=new'; } });
  const r = await rf.listVideos();
  assert.equal(r.rows.length, 1); assert.equal(logins, 2); // first: no cookie yet, second: after the redirect
});

test('5xx is retried, and a persistent one gives a clear error', async () => {
  let n = 0;
  const rf = make({ fetchImpl: async () => (n++ < 2 ? res('x', 503) : res(page([job(1)]))) });
  assert.equal((await rf.listVideos()).rows.length, 1);
  await assert.rejects(() => make({ fetchImpl: async () => res('x', 503) }).listVideos(), /answered 503/);
});

test('downloadVideo writes the file behind videoFile', async () => {
  const m = mock({ jobs: () => [job(9, { status: 'done', videoFile: '/media/9/a.mp4' })] });
  const f = m.fetchImpl; m.fetchImpl = async (u, o) => (new URL(u).pathname === '/media/9/a.mp4' ? res(new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112])) : f(u, o));
  const out = join(tmp(), 'sub', 'v.mp4'); const r = await make(m).downloadVideo('RF-0009', out);
  assert.equal(r.bytes, 8); assert.ok(existsSync(out)); assert.ok(!existsSync(out + '.part'));
});

test('parseLibrary: Muse-busy task error (RF-0088 shape) is a warning while running, and the failed task + error when failed', () => {
  const busy = 'Muse "a@b": Muse vẫn đang tạo lượt trước, quá thời gian chờ lượt trước xong.';
  const tasks = (planState) => [{ key: 'photos', name: 'Photos', state: 'done', error: null }, { key: 'look', name: 'Analysis', listLabel: 'Analysis', state: 'pending', error: busy }, { key: 'plan', name: 'Script', listLabel: 'Script', state: planState, error: null }];
  const run = parseLibrary(page([job(88, { summary: { tasks: tasks('live'), failedTask: null, overallError: null }, error: null, startedMs: 5, finishedMs: null })])).rows[0];
  assert.equal(run.status, 'running'); assert.equal(run.stage, 'Script'); assert.equal(run.failed_task, ''); assert.match(run.task_error, /^Analysis: Muse/); assert.equal(run.started_ms, 5);
  const fail = parseLibrary(page([job(88, { status: 'failed', summary: { tasks: tasks('pending'), failedTask: null, overallError: null }, error: null, finishedMs: 9 })])).rows[0];
  assert.equal(fail.status, 'failed'); assert.equal(fail.failed_task, 'look'); assert.equal(fail.error, busy); assert.equal(fail.task_error, ''); assert.equal(fail.eta_min, null); assert.equal(fail.finished_ms, 9);
});
