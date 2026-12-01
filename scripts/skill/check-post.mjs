// Read-only final delivery check of posts in the tool's register (workspace/posts/<brand>/catalog.json). Publishes, approves, rewrites nothing.
// node scripts/skill/check-post.mjs --brand <id> <POST-ID|folder-name|--all>
// The rules are the tool's own (scripts/posts.mjs checkPost): captions of the posted languages, website footer + fixed hashtag from brief.md,
// no AI label / hidden characters / Markdown, images PNG/JPEG without metadata (clean-image --check), https media links.
import path from 'node:path';
import { resolveBrand } from './_brand.mjs';
import { loadBrand } from '../lib.mjs';
import { checkPost, readPosts } from '../posts.mjs';

const { id, args } = resolveBrand();
const selector = args[0];
const posts = readPosts(id).posts || [];
const pick = selector === '--all' ? posts : posts.filter((p) => p.id === selector || path.basename(p.folder || '') === selector);
if (!selector || !pick.length) { console.error('ERROR Usage: a post id (POST-xx), a folder name, or --all.'); process.exit(1); }
const brand = loadBrand(id, { allowDisabled: true });
const results = pick.flatMap((p) => checkPost(brand, p).results);
const errors = results.reduce((n, r) => n + r.errors.length, 0);
console.log(JSON.stringify({ checked: results.length, errors, results, note: 'File/format/metadata checks only; facts, translation, visual fidelity and natural wording still need manual review.' }, null, 2));
process.exit(errors ? 1 : 0);
