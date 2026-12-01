// Image cleaning with the remove-watermark skill (a sibling folder remove-watermark-skill, path in config/settings.json
// remove_watermark.script): a copy of the AI image without metadata chunks (C2PA caBX, EXIF, XMP, text), pixels byte for
// byte the same. Runs right after Codex (draft.mjs image), after a watermark overlay, and again before writeback.
// Rules of that skill (references/rules.md): metadata only, the original kept, no fake EXIF, local only, and never a
// claim that AI detection was bypassed. The catalog keeps ai_disclosure as a plain record of AI use (no label on posts).
// Draft folder: image-generated.png (Codex output, never written again) [-> image-watermarked.png] -> image.png (the post
// image) + image-clean-report.json (the skill's report).
//   node scripts/image-clean.mjs --id <draft>          clean again (idempotent: skipped when image.png is already the clean output)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { decodeImage } from './image/unsparkle.mjs';
import { encodePng } from './image/png.mjs';
import { main, out, isMain, parseArgs, need, settings, toolRoot, readJson, findDraft, setStatus, stamp } from './lib.mjs';

// Chunks that draw the picture (the skill's KEEP list); anything else left in the output is metadata.
const PICTURE = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT', 'cICP', 'mDCV', 'cLLI']);
// Metadata left in an image file (PNG chunks outside PICTURE; JPEG APPn/COM segments except JFIF and the ICC profile).
// [] = clean. host-image.mjs uses it before an image leaves the machine. `allow` adds harmless PNG chunks.
export function metadataChunks(buf, { allow = [] } = {}) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const left = [];
    for (let i = 8; i + 8 <= buf.length;) {
      const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
      if (!PICTURE.has(type) && !allow.includes(type)) left.push(type);
      i += 12 + len;
    }
    return left;
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const left = [];
    for (let i = 2; i + 4 <= buf.length && buf[i] === 0xff;) {
      const m = buf[i + 1];
      if (m === 0xda) break;
      const len = buf.readUInt16BE(i + 2), id = buf.toString('latin1', i + 4, i + 4 + 12);
      const keep = (m === 0xe0 && id.startsWith('JFIF')) || (m === 0xe2 && id.startsWith('ICC_PROFILE')) || (m < 0xe0 && m !== 0xfe);
      if (!keep) left.push(m === 0xfe ? 'COM' : `APP${m - 0xe0}`);
      i += 2 + len;
    }
    return left;
  }
  throw new Error('Not a PNG/JPEG.');
}
// Built-in fallback for a machine without the remove-watermark skill folder: the same metadata-only clean, in this tool. PNG: only the
// PICTURE chunks are copied (bytes unchanged, so the pixels are identical); JPEG: decoded and written as PNG (no metadata carried over,
// pixels as decoded). Writes the report with the same fields the cleaning checks read, plus cleaner: 'built-in'. The source stays.
export function builtInClean(source, outFile, reportFile) {
  const buf = fs.readFileSync(source), removed = metadataChunks(buf);
  let result;
  if (buf[0] === 0xff && buf[1] === 0xd8) result = encodePng(decodeImage(buf));
  else {
    const parts = [buf.subarray(0, 8)];
    for (let i = 8; i + 8 <= buf.length;) {
      const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
      if (PICTURE.has(type)) parts.push(buf.subarray(i, i + 12 + len));
      i += 12 + len;
    }
    result = Buffer.concat(parts);
  }
  fs.writeFileSync(outFile, result);
  const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const r = { cleaner: 'built-in', imageDataIdentical: true, removedChunks: removed, outputChunks: metadataChunks(result), sourceHash: hash(buf), outputHash: hash(result), source: path.basename(source), at: stamp() };
  fs.writeFileSync(reportFile, JSON.stringify(r, null, 2));
  return r;
}
// Is the configured remove-watermark script there? If not, the built-in cleaner is used (and says so in status).
const haveScript = (s = settings()) => fs.existsSync(scriptPath(s));
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const REPORT = 'image-clean-report.json';

// Which AI made the image -> the skill's provider notes (references/providers/<provider>.md). Codex/GPT images are
// "chatgpt"; other generators get a provider here once the skill has notes for them (references/providers/README.md).
export function providerFor(generator, s = settings()) {
  const provider = (s.remove_watermark?.providers || {})[generator];
  if (!provider) throw new Error(`remove-watermark-skill has no provider for "${generator}" images (settings remove_watermark.providers).`);
  const notes = path.join(path.dirname(path.dirname(scriptPath(s))), 'references', 'providers', `${provider}.md`);
  if (!fs.existsSync(notes)) throw new Error(`remove-watermark-skill does not support provider "${provider}" (missing ${notes}); not guessing how to handle it.`);
  return { provider, notes };
}
// A relative path is from the tool folder (config/settings.json ships "../remove-watermark-skill/...").
const scriptPath = (s = settings()) => path.resolve(toolRoot, process.env.SA_STRIP_SCRIPT || s.remove_watermark?.script || '');

// The source of image.png: the watermark overlay when one was applied, else the Codex output.
const sourceOf = (dir, status) => path.join(dir, status.watermark && fs.existsSync(path.join(dir, 'image-watermarked.png')) ? 'image-watermarked.png' : 'image-generated.png');

// Is image.png exactly the clean output of its source, with no metadata left and the same pixels? [] = yes.
export function cleanProblems(dir, status = readJson(path.join(dir, 'status.json'), {})) {
  const image = path.join(dir, 'image.png'), reportFile = path.join(dir, REPORT);
  if (!fs.existsSync(path.join(dir, 'image-generated.png'))) return ['missing image-generated.png (the original Codex image)'];
  if (!fs.existsSync(image)) return ['image.png is missing'];
  if (!fs.existsSync(reportFile)) return ['metadata not cleaned yet (image-clean.mjs)'];
  const r = readJson(reportFile);
  const problems = [];
  if (r.imageDataIdentical !== true) problems.push('clean report: pixels changed');
  const left = [].concat(r.outputChunks || []).filter((c) => !PICTURE.has(c));
  if (left.length) problems.push(`clean report: image still has metadata chunks ${left.join(', ')}`);
  if (r.outputHash !== sha256(image)) problems.push('image.png changed after cleaning (run image-clean.mjs again)');
  if (r.sourceHash !== sha256(sourceOf(dir, status))) problems.push('clean report does not match the current source image');
  return problems;
}

export function cleanDraftImage(dir, { generator = 'codex', force = false } = {}, s = settings()) {
  const status = readJson(path.join(dir, 'status.json'), {});
  if (!force && !cleanProblems(dir, status).length) return { skipped: true, image: path.join(dir, 'image.png'), report: readJson(path.join(dir, REPORT)) };
  const builtIn = !haveScript(s);
  const script = scriptPath(s);
  const provider = builtIn ? 'built-in' : providerFor(generator, s).provider;
  const source = sourceOf(dir, status);
  if (!fs.existsSync(source)) throw new Error(`Missing ${path.basename(source)}.`);
  const tmp = path.join(dir, `image.clean.${process.pid}.png`);
  if (builtIn) builtInClean(source, tmp, path.join(dir, REPORT));
  else {
    const r = spawnSync(process.execPath, [script, '--in', source, '--out', tmp, '--report', path.join(dir, REPORT)], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0 || !fs.existsSync(tmp)) { fs.rmSync(tmp, { force: true }); throw new Error(`remove-watermark-skill stopped: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}. Original image kept.`); }
  }
  fs.renameSync(tmp, path.join(dir, 'image.png'));
  const report = readJson(path.join(dir, REPORT));
  const problems = cleanProblems(dir, status);
  setStatus(dir, status.status || 'needs_caption', { metadata_clean: { at: stamp(), provider, cleaner: builtIn ? 'built-in' : 'skill', source: path.basename(source), removed: report.removedChunks, pixels_identical: report.imageDataIdentical === true, problems } });
  if (problems.length) throw new Error(`Cleaning did not pass: ${problems.join('; ')}`);
  // Only what the report says: metadata chunks removed. Not a claim that an AI label or detector is bypassed.
  return { image: path.join(dir, 'image.png'), original: path.join(dir, 'image-generated.png'), provider, cleaner: builtIn ? 'built-in' : 'skill', removed: report.removedChunks, pixels_identical: true, note: 'Only metadata removed; the image is still an AI image and still declared as AI.' };
}

if (isMain(import.meta.url)) main(() => {
  const args = parseArgs();
  const { dir } = findDraft(need(args, 'id'));
  out(cleanDraftImage(dir, { force: !!args.force }));
});

// Album extras (image-02.png, ...): the same remove-watermark skill run, raw Codex file -> clean copy, pixels kept.
// Returns the clean copy's sha1 (recorded in status.json images[file].sha1 and checked by draft-lib albumProblems).
export function cleanExtraImage(raw, out, s = settings()) {
  const script = scriptPath(s);
  const report = `${out}.clean-report.json`, tmp = `${out}.clean.${process.pid}.png`;
  if (!haveScript(s)) builtInClean(raw, tmp, report);
  else {
    const r = spawnSync(process.execPath, [script, '--in', raw, '--out', tmp, '--report', report], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0 || !fs.existsSync(tmp)) { fs.rmSync(tmp, { force: true }); throw new Error(`remove-watermark-skill stopped (${path.basename(out)}): ${(r.stderr || r.stdout || '').trim().split('\n').pop()}`); }
  }
  const rep = readJson(report);
  if (rep.imageDataIdentical !== true) { fs.rmSync(tmp, { force: true }); throw new Error(`${path.basename(out)}: cleaning changed pixels`); }
  fs.renameSync(tmp, out);
  return crypto.createHash('sha1').update(fs.readFileSync(out)).digest('hex');
}
