// Creates a brand in skills/brands/<slug>/ from the CORE templates (brand.json disabled, brief.md, rules/manual.md, context.md, sources/, assets/).
// node scripts/skill/new-brand.mjs "<Brand name>" [--site https://example.com]
// The app's "Add brand" button does the same and then starts the first Scan latest. Existing folders are never overwritten.
import { createBrand } from '../skill-draft.mjs';

const args = process.argv.slice(2);
const siteAt = args.indexOf('--site');
const site = siteAt >= 0 ? args.splice(siteAt, 2)[1] : '';
const name = args[0];
if (!name) { console.error('LỖI Cần: node scripts/skill/new-brand.mjs "<Tên thương hiệu>" [--site https://...]'); process.exit(1); }
try { const r = createBrand({ name, site }); console.log(`Đã tạo thương hiệu ${r.id}: ${r.dir}\nTiếp theo: Scan latest trong app (hoặc điền brief.md), rồi node scripts/skill/check-skill.mjs --brand ${r.id}`); }
catch (e) { console.error('LỖI', e.message); process.exit(1); }
