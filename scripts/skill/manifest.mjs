// Writes the SHA-256 of every source document of a brand (sources/ and assets/) into sources/manifest.json (paths relative to the brand folder).
// node scripts/skill/manifest.mjs --brand <id> [--check]
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { resolveBrand } from './_brand.mjs';
const brand = resolveBrand().dir;
const out = path.join(brand, 'sources', 'manifest.json');
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : []);
const skip = (f) => f === out || /(^|[\/])(\.gitkeep|Thumbs\.db|\.DS_Store)$/.test(f) || /[\/]sources[\/]inputs[\/]/.test(f);
const files = [...walk(path.join(brand, 'sources')), ...walk(path.join(brand, 'assets'))].filter((f) => !skip(f)).map((f) => {
  const b = fs.readFileSync(f);
  return { path: path.relative(brand, f).split(path.sep).join('/'), sha256: crypto.createHash('sha256').update(b).digest('hex').toUpperCase(), bytes: b.length };
}).sort((a, b) => a.path.localeCompare(b.path));
const prev = fs.existsSync(out) ? (JSON.parse(fs.readFileSync(out, 'utf8')).files || []) : [];
if (process.argv.includes('--check')) {
  const now = new Map(files.map((f) => [f.path, f.sha256]));
  const bad = prev.filter((f) => now.get(f.path) !== f.sha256);
  bad.forEach((f) => console.log(now.has(f.path) ? 'CHANGED' : 'MISSING', f.path));
  files.filter((f) => !prev.some((o) => o.path === f.path)).forEach((f) => console.log('NEW', f.path));
  process.exit(bad.length ? 1 : 0);
}
const added = new Map(prev.map((f) => [f.path, f.added]));
const today = new Date().toISOString().slice(0, 10);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ note: 'Tài liệu gốc (sources/, assets/), chỉ đọc. Không sửa file nguồn; bản mới lưu file/thư mục mới. Đường dẫn tính từ thư mục thương hiệu.', files: files.map((f) => ({ ...f, added: added.get(f.path) ?? today })) }, null, 2) + '\n');
console.log(files.length, 'files');
