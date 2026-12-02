// scripts/reelfast-cli.mjs with a fake client: list --find / --status, watch --retry (one tick), watch downloads a finished video and exits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SA_WORKSPACE = mkdtempSync(join(tmpdir(), 'sa-cli-'));
const { run } = await import('../scripts/reelfast-cli.mjs');

const mk = (rf_id, status, extra = {}) => ({ rf_id, status, progress: 50, eta_min: null, stage: '', title: 'T ' + rf_id, url: 'https://x.test/' + rf_id, error: '', video_file: '', ...extra });
const fake = (rows) => { const calls = []; return { calls, async listVideos() { return { rows }; }, async getVideo(id) { return rows.find((r) => r.rf_id === id) || null; }, async retryVideo(id) { calls.push('retry ' + id); return { ok: true, task: 'video' }; }, async downloadVideo(id, out) { calls.push('dl ' + id); return { ok: true, file: out, bytes: 3 }; } }; };
const exec = async (argv, rf) => { const lines = []; const code = await run(argv, { rf, print: (l) => lines.push(l), sleep: async () => {}, now: () => 0 }); return { code, lines }; };

test('list --find and --status filter the rows, --json is one object', async () => {
  const rf = fake([mk('RF-1', 'failed', { title: 'Red Sweater' }), mk('RF-2', 'done', { title: 'Blue Mug' }), mk('RF-3', 'failed', { title: 'Blue Sweater' })]);
  const r = await exec(['list', '--status', 'failed', '--find', 'blue', '--json'], rf);
  assert.equal(r.code, 0); const j = JSON.parse(r.lines[0]); assert.equal(j.count, 1); assert.equal(j.rows[0].rf_id, 'RF-3');
});

test('watch downloads finished videos once and ends when nothing runs', async () => {
  const rows = [mk('RF-1', 'running'), mk('RF-2', 'running')];
  const rf = fake(rows);
  let tick = 0; const orig = rf.listVideos; rf.listVideos = async () => { tick++; if (tick === 2) { rows[0].status = 'done'; rows[1].status = 'done'; } return orig(); };
  const r = await exec(['watch', '--retry', '--json'], rf);
  assert.equal(r.code, 0); assert.equal(r.lines.length, 2); assert.deepEqual(rf.calls, ['dl RF-1', 'dl RF-2']);
});

test('watch --retry retries a failed job once per tick up to --max-retries', async () => {
  const rows = [mk('RF-1', 'running'), mk('RF-2', 'running')];
  const rf = fake(rows);
  let tick = 0; const orig = rf.listVideos; rf.listVideos = async () => { tick++; if (tick === 2) rows[0].status = 'failed'; if (tick === 3) { rows[0].status = 'done'; rows[1].status = 'done'; } return orig(); };
  const r = await exec(['watch', '--retry', '--max-retries', '1'], rf);
  assert.equal(r.code, 0); assert.ok(rf.calls.includes('retry RF-1')); assert.match(r.lines[1], /retried=1/);
  const none = fake([mk('RF-9', 'running')]); none.listVideos = async () => ({ rows: [mk('RF-9', 'failed')] });
  const r2 = await exec(['watch', 'RF-9'], none); assert.equal(r2.code, 1); assert.deepEqual(none.calls, []); // no --retry: reported, not retried
});
