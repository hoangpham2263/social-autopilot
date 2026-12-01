// A Flow picture that still carries Google's star blocks the draft check (an old remover left it or painted a dark copy at the wrong place).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { markProblems } from '../scripts/draft-lib.mjs';
import { sparkleCover } from '../scripts/image/unsparkle.mjs';
import { encodePng } from '../scripts/image/png.mjs';

const W = 640, H = 640;
function picture(withStar) {
  const data = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; data[i] = 60 + (x * 80) / W; data[i + 1] = 50 + (y * 60) / H; data[i + 2] = 40 + ((x + y) * 40) / (W + H); data[i + 3] = 255; }
  if (withStar) {
    const { cover } = sparkleCover(W, H, W - 101, H - 101);
    for (let p = 0; p < W * H; p++) { const a = 0.32 * cover[p]; if (a) for (let c = 0; c < 3; c++) data[p * 4 + c] = Math.round(data[p * 4 + c] * (1 - a) + 255 * a); }
  }
  return { width: W, height: H, data };
}

test('markProblems: a star left on a Flow image is a problem, a clean one is not, non-Flow files are not read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-mark-'));
  try {
    fs.writeFileSync(path.join(dir, 'image.png'), encodePng(picture(true)));
    fs.writeFileSync(path.join(dir, 'image-02.png'), encodePng(picture(false)));
    const status = { flow_images: { 'image.png': {}, 'image-02.png': {} } };
    const r = markProblems(dir, status);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /^image\.png: Google's star is still on the picture/);
    assert.equal(markProblems(dir, {}).problems.length, 0); // Codex draft: no flow_images, nothing read
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
