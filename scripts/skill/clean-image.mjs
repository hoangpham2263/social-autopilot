// Xuất bản sạch metadata cho ảnh PNG/JPEG: bỏ EXIF/GPS, XMP, IPTC, text chunk, C2PA/JUMBF.
// Không đổi pixel, giữ ICC màu. Không bao giờ ghi đè file nguồn.
// Chạy: node scripts/clean-image.mjs <vào> <ra>   |   node scripts/clean-image.mjs --check <file>
import fs from 'node:fs';
import path from 'node:path';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD']);

function pngChunks(buf) {
  const out = [];
  for (let i = 8; i < buf.length;) {
    const len = buf.readUInt32BE(i);
    out.push({ type: buf.toString('latin1', i + 4, i + 8), raw: buf.subarray(i, i + 12 + len) });
    i += 12 + len;
  }
  return out;
}

// Trả về các segment trước SOS (header) và phần dữ liệu ảnh từ SOS trở đi.
function jpegSegments(buf) {
  const segs = [];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('JPEG structure error at byte ' + i);
    const m = buf[i + 1];
    if (m === 0xda) return { segs, tail: buf.subarray(i) };
    const len = buf.readUInt16BE(i + 2);
    segs.push({ marker: m, raw: buf.subarray(i, i + 2 + len), id: buf.toString('latin1', i + 4, i + 4 + 14) });
    i += 2 + len;
  }
  throw new Error('JPEG has no SOS');
}

// APP0 JFIF, APP2 ICC, APP14 Adobe và segment không phải APPn/COM được giữ.
const jpegKeep = s => s.marker === 0xe0 || s.marker === 0xee || (s.marker === 0xe2 && s.id.startsWith('ICC_PROFILE')) || !((s.marker >= 0xe1 && s.marker <= 0xef) || s.marker === 0xfe);

function kind(buf) {
  if (buf.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  throw new Error('Only PNG/JPEG are supported');
}

function report(buf) {
  if (kind(buf) === 'png') return pngChunks(buf).filter(c => !PNG_KEEP.has(c.type)).map(c => 'PNG ' + c.type);
  return jpegSegments(buf).segs.filter(s => !jpegKeep(s)).map(s => 'JPEG APP' + (s.marker - 0xe0) + ' ' + s.id.replace(/\0.*$/s, ''));
}

function clean(buf) {
  if (kind(buf) === 'png') return Buffer.concat([PNG_SIG, ...pngChunks(buf).filter(c => PNG_KEEP.has(c.type)).map(c => c.raw)]);
  const { segs, tail } = jpegSegments(buf);
  return Buffer.concat([buf.subarray(0, 2), ...segs.filter(jpegKeep).map(s => s.raw), tail]);
}

const args = process.argv.slice(2);
if (args[0] === '--check') {
  const left = report(fs.readFileSync(args[1]));
  console.log(left.length ? 'METADATA LEFT: ' + left.join(', ') : 'CLEAN: no metadata left to remove');
  process.exit(left.length ? 1 : 0);
}
const [src, dst] = args;
if (!src || !dst) throw new Error('Usage: <in> <out>');
if (path.resolve(src) === path.resolve(dst)) throw new Error('Never overwrite the source file');
const input = fs.readFileSync(src);
const removed = report(input);
const output = clean(input);
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.writeFileSync(dst, output);
const left = report(output);
console.log(`Removed: ${removed.join(', ') || 'none'} | Output check: ${left.length ? 'LEFT ' + left.join(', ') : 'CLEAN'}`);
process.exit(left.length ? 1 : 0);
