// Shared by the skill scripts (check-skill, check-post, manifest, mark-published, product-source, sync-product-links, new-brand).
// The skills live in the tool: <skillsRoot>/_core (the shared CORE) and <skillsRoot>/brands/<id>/ (brand.json, brief.md, rules/, sources/, assets/).
// skillsRoot = the tool's skills/ folder (fixed; env SA_SKILLS_ROOT is test-only). Posts are NOT here: workspace/posts/<id>/.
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

// Splits `--brand` off argv. Returns { id, dir (skills/brands/<id>), posts (workspace/posts/<id>), args (the rest) }. Error: prints ERROR + the brand list, exit 1.
export function resolveBrand(argv = process.argv.slice(2), { mustExist = true } = {}) {
  const args = [...argv];
  let id = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--brand') { id = args[i + 1] ?? ''; args.splice(i, 2); break; }
    if (args[i].startsWith('--brand=')) { id = args[i].slice(8); args.splice(i, 1); break; }
  }
  const brands = listBrands();
  const list = brands.length ? brands.join(', ') : '(no brand in skills/brands/ yet)';
  const die = (m) => { console.error(`ERROR ${m}\n  Available brands: ${list}\n  Use: --brand <id>`); process.exit(1); };
  if (id === null) {
    if (brands.length === 1) id = brands[0];
    else die(brands.length ? 'There are several brands: pass --brand <id>.' : 'There is no brand yet.');
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) die(`Brand id "${id}" is invalid (lowercase letters, digits, hyphens).`);
  const dir = brandDir(id);
  if (mustExist && !fs.existsSync(dir)) die(`No brand "${id}" in skills/brands/.`);
  return { id, dir, posts: postsDir(id), args };
}
