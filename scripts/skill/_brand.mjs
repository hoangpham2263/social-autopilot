// Shared by the skill scripts (check-skill, check-post, manifest, mark-published, product-source, sync-product-links, new-brand).
// The skills live in the tool: <skillsRoot>/_core (the shared CORE) and <skillsRoot>/brands/<id>/ (brand.json, brief.md, rules/, context.md, sources/, assets/).
// skillsRoot = the tool's setting (default "skills", relative to the tool folder; env SA_SKILLS_ROOT overrides it). Posts are NOT here: workspace/posts/<id>/.
// `--brand <id>` (or `--brand=<id>`); omitted with exactly one brand = that brand, else an error (Vietnamese, as before).
import fs from 'node:fs';
import path from 'node:path';
import { settings, workspace, toolRoot } from '../lib.mjs';

export { toolRoot };
export const skillsRoot = () => settings().skillsRoot;
export const coreDir = () => path.join(skillsRoot(), '_core');
export const brandsRoot = () => path.join(skillsRoot(), 'brands');
export const brandDir = (id) => path.join(brandsRoot(), id);
export const postsDir = (id) => path.join(workspace, 'posts', id); // the tool's own register of posts (catalog.json + <POST-xx>/)
export const listBrands = () => fs.existsSync(brandsRoot())
  ? fs.readdirSync(brandsRoot(), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort() : [];

// Splits `--brand` off argv. Returns { id, dir (skills/brands/<id>), posts (workspace/posts/<id>), args (the rest) }. Error: prints LỖI + the brand list, exit 1.
export function resolveBrand(argv = process.argv.slice(2), { mustExist = true } = {}) {
  const args = [...argv];
  let id = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--brand') { id = args[i + 1] ?? ''; args.splice(i, 2); break; }
    if (args[i].startsWith('--brand=')) { id = args[i].slice(8); args.splice(i, 1); break; }
  }
  const brands = listBrands();
  const list = brands.length ? brands.join(', ') : '(chưa có thương hiệu nào trong skills/brands/)';
  const die = (m) => { console.error(`LỖI ${m}\n  Thương hiệu có sẵn: ${list}\n  Dùng: --brand <id>`); process.exit(1); };
  if (id === null) {
    if (brands.length === 1) id = brands[0];
    else die(brands.length ? 'Có nhiều thương hiệu, cần chỉ rõ --brand <id>.' : 'Chưa có thương hiệu nào.');
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) die(`Mã thương hiệu "${id}" không hợp lệ (chữ thường, số, gạch nối).`);
  const dir = brandDir(id);
  if (mustExist && !fs.existsSync(dir)) die(`Không có thương hiệu "${id}" trong skills/brands/.`);
  return { id, dir, posts: postsDir(id), args };
}
