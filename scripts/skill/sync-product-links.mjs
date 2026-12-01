// Refreshes the brand's product list from the PUBLIC product feed of its own website (Shopify /products.json; else the sitemap). No login, no secrets, read only.
// node scripts/skill/sync-product-links.mjs --brand <id> [--dry]
// Writes skills/brands/<id>/sources/website-products.json: { updated, site, source, products: [{ handle, title, type, url, price_from, price_to, available, image, tags }], collections }.
// The previous file is kept in workspace/skills-history/<id>/<ts>/. Same data as the "Scan latest > Products" button (scripts/skill-scan.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { resolveBrand } from './_brand.mjs';
import { workspace } from '../lib.mjs';
import { scanSite } from '../skill-scan.mjs';

const { id, dir, args } = resolveBrand();
const dry = args.includes('--dry');
const profile = fs.readFileSync(path.join(dir, 'brief.md'), 'utf8');
const site = profile.match(/^- Website(?:[ \t]*\([^)\n]*\))*[ \t]*:[ \t]*(https:\/\/\S+)/m)?.[1];
if (!site) { console.error('ERROR brief.md has no https Website.'); process.exit(1); }
const r = await scanSite({ site, parts: ['products'] });
if (!r.feed?.products?.length) { console.error(`ERROR no products could be fetched from ${r.site}; the old file is kept.`); process.exit(1); }
console.log(`${r.site}: ${r.feed.products.length} products, ${r.feed.collections.length} collections (${r.feed.source})${dry ? ' (--dry, nothing written)' : ''}`);
if (!dry) {
  const file = path.join(dir, 'sources', 'website-products.json');
  if (fs.existsSync(file)) {
    const keep = path.join(workspace, 'skills-history', id, new Date().toISOString().replace(/[:.]/g, '-'), 'sources');
    fs.mkdirSync(keep, { recursive: true }); fs.copyFileSync(file, path.join(keep, 'website-products.json'));
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(r.feed, null, 2) + '\n');
}
