// Marks a register post as published (status "published" + published.<network>). The tool's own register: workspace/posts/<brand>/catalog.json.
// node scripts/skill/mark-published.mjs --brand <id> <POST-ID> <yyyy-mm-dd> [url] [--lang vn,en]
import { resolveBrand } from './_brand.mjs';
import { markPublished } from '../posts.mjs';

const { id, args } = resolveBrand();
const langAt = args.indexOf('--lang');
const lang = langAt >= 0 ? args.splice(langAt, 2)[1] : '';
const [post, date, url = ''] = args;
if (!post || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) { console.error('ERROR Usage: <POST-ID> <yyyy-mm-dd> [url] [--lang vn,en]'); process.exit(1); }
const r = markPublished({ brand: id, post, date, url, lang });
console.log(`${post} published ${date}`, JSON.stringify(r.published));
