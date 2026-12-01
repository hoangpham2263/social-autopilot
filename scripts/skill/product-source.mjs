// Nguồn bổ sung "website-products": chọn sản phẩm trên website CỦA CHÍNH thương hiệu chưa có bài, làm ứng viên tham khảo (reference candidates) cho bước viết bài.
// node scripts/product-source.mjs --brand <id> [--limit N=10] [--type "Coffee Table"] [--out <file.json>] [--offline] [--used-only]
// Đọc: skills/brands/<id>/sources/website-products.json (do sync-product-links.mjs / nút Scan latest tạo), sổ bài của tool workspace/posts/<id>/ (catalog.json + caption), rules/website-products.json (luật chọn riêng thương hiệu).
// Chỉ gọi <site>/products/<handle>.js cho đúng các sản phẩm được chọn (ảnh, thẻ, biến thể, mô tả của chính website). Không ghi vào posts/catalog/published; mặc định ghi workspace/website-products/<id>/candidates-<ngày>.json (local, không lên GitHub).
// Ứng viên là ảnh sản phẩm thật và dữ kiện của chính thương hiệu: dùng làm ảnh tham chiếu sản phẩm; KHÔNG phải bài đối thủ, không chép nguyên văn mô tả vào caption.
import fs from 'node:fs';
import path from 'node:path';
import { resolveBrand } from './_brand.mjs';
import { workspace } from '../lib.mjs';

const { id, dir, posts: postsRoot, args } = resolveBrand();
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const limit = Math.max(1, parseInt(opt('--limit', '10'), 10) || 10);
const onlyType = opt('--type', null);
const offline = args.includes('--offline');
const usedOnly = args.includes('--used-only');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const feed = readJson(path.join(dir, 'sources', 'website-products.json'), null);
if (!feed?.products?.length) { console.error(`ERROR missing skills/brands/${id}/sources/website-products.json. Run: node scripts/skill/sync-product-links.mjs --brand ${id} (or the Scan latest > Products button)`); process.exit(1); }
const site = feed.site.replace(/\/?$/, '/');
const cfg = { allow_types: [], allow_handles: [], deny_types: ['Digital', 'Gift Card'], deny_title: '\\b(gift ?card|test|sample|tip|shipping|insurance|sticker|swatch)\\b', price_in_caption: false, min_title_distance: 0.7, ...readJson(path.join(dir, 'rules', 'website-products.json'), {}) };
const deny = new RegExp(cfg.deny_title, 'i');
const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2);
const sim = (a, b) => { const A = new Set(norm(a)), B = new Set(norm(b)); const i = [...A].filter(x => B.has(x)).length; return i / (A.size + B.size - i || 1); };

// Đã dùng: product_url trong sổ bài của tool + link /products/<handle> trong caption của các bài.
const used = new Set();
const catalog = readJson(path.join(postsRoot, 'catalog.json'), { posts: [] });
for (const p of catalog.posts || []) { const h = p.product_url?.match(/\/products\/([^/?#]+)/)?.[1]; if (h) used.add(h); }
if (fs.existsSync(postsRoot)) for (const d of fs.readdirSync(postsRoot, { withFileTypes: true })) if (d.isDirectory()) for (const f of ['content-en.txt', 'content-vn.txt']) {
  try { for (const m of fs.readFileSync(path.join(postsRoot, d.name, f), 'utf8').matchAll(/\/products\/([a-z0-9-]+)/g)) used.add(m[1]); } catch { /* chưa có file */ }
}
const byHandle = new Map(feed.products.map(p => [p.handle, p]));
const typeUsed = {};
for (const h of used) { const t = byHandle.get(h)?.type; if (t) typeUsed[t] = (typeUsed[t] || 0) + 1; }
if (usedOnly) { console.log(`${id}: ${used.size} products already have posts`, JSON.stringify(typeUsed)); process.exit(0); }

const allow = new Set(cfg.allow_types.map(t => t.toLowerCase()));
const skipped = { used: 0, type: 0, deny: 0, duplicate: 0 };
const usedTitles = [...used].map(h => byHandle.get(h)?.title).filter(Boolean);
const pool = new Map(); // type -> [products]
const picked = [];
for (const p of feed.products) {
  if (used.has(p.handle)) { skipped.used++; continue; }
  const t = p.type || '';
  if (onlyType ? t.toLowerCase() !== onlyType.toLowerCase() : (allow.size ? !allow.has(t.toLowerCase()) : false) || cfg.deny_types.map(x => x.toLowerCase()).includes(t.toLowerCase())) { skipped.type++; continue; }
  if (cfg.allow_handles.length && !cfg.allow_handles.includes(p.handle)) { skipped.type++; continue; }
  if (deny.test(p.title)) { skipped.deny++; continue; }
  if (!pool.has(t)) pool.set(t, []);
  pool.get(t).push(p);
}
// Xoay vòng theo loại, loại ít được dùng trước; trong loại bỏ tên gần trùng với bài đã có hoặc ứng viên đã chọn.
const types = [...pool.keys()].sort((a, b) => (typeUsed[a] || 0) - (typeUsed[b] || 0) || pool.get(b).length - pool.get(a).length);
const cursor = Object.fromEntries(types.map(t => [t, 0]));
const near = title => [...usedTitles, ...picked.map(x => x.title)].some(o => sim(title, o) >= cfg.min_title_distance);
let progress = true;
while (picked.length < limit && progress) {
  progress = false;
  for (const t of types) {
    if (picked.length >= limit) break;
    const list = pool.get(t);
    while (cursor[t] < list.length) {
      const p = list[cursor[t]++];
      if (near(p.title)) { skipped.duplicate++; continue; }
      picked.push(p); progress = true; break;
    }
  }
}

const strip = h => (h || '').replace(/<\/(p|li|h\d|div)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
const candidates = [];
for (const p of picked) {
  const c = {
    candidate_id: `web-${p.handle.slice(0, 48)}`,
    source_id: 'website-products', kind: 'own-site', own_product: true,
    title: p.title, type: p.type, handle: p.handle, product_url: `${site}products/${p.handle}`, link_source: 'product',
    images: [], facts: {}, notes: [],
  };
  if (!offline) {
    try {
      const res = await fetch(`${site}products/${p.handle}.js`, { headers: { 'user-agent': 'brand-content-skills product source' } });
      if (res.status === 404) { c.notes.push('product page is gone (404): candidate dropped'); c.skip = true; }
      else if (!res.ok) c.notes.push(`could not read the details (HTTP ${res.status}); only name and type available`);
      else {
        const j = await res.json();
        const imgs = (j.images || []).map(u => (u.startsWith('//') ? 'https:' + u : u));
        c.images = imgs.slice(0, 6);
        c.tags = j.tags || [];
        c.facts = {
          available: j.available !== false, options: (j.options || []).map(o => ({ name: o.name, values: o.values })),
          variant_count: (j.variants || []).length, description_text: strip(j.description).slice(0, 1800),
        };
        if (cfg.price_in_caption) c.facts.price_from_usd = Math.min(...(j.variants || []).map(v => v.price / 100));
        else c.notes.push('feed price is not used in captions (price_in_caption=false)');
        if (j.available === false) { c.skip = true; c.notes.push('out of stock/not for sale: candidate dropped'); }
        if (!c.images.length) c.notes.push('feed has no images');
      }
    } catch (e) { c.notes.push(`network error: ${e.message}`); }
  } else c.notes.push('--offline: images/facts not fetched; run again without --offline before writing the post');
  c.rules = [
    'Nguồn của chính thương hiệu, không phải bài đối thủ; ảnh sản phẩm trên website là ảnh tham chiếu sản phẩm đúng dáng/vân/màu.',
    'Không chép nguyên văn mô tả trang; viết lại theo giọng bài, dữ kiện (vật liệu, kích thước, màu) chỉ lấy từ facts/mô tả trang này hoặc brief.md.',
    'Bài PHẢI đặt catalog product_url = product_url ở đây, link_source "product", dòng 🌐 Website dùng đúng link này.',
    'Ảnh bài vẫn theo references/image-guide.md (cảnh hợp loại đồ, đúng cỡ) và quy tắc riêng sản phẩm trong brief.md mục 10.',
  ];
  candidates.push(c);
}
const ok = candidates.filter(c => !c.skip);
const out = {
  brand: id, generated: new Date().toISOString().slice(0, 10), source: { id: 'website-products', kind: 'own-site', site },
  requested: limit, count: ok.length, skipped, used_products: used.size, candidates: ok,
};
const file = opt('--out', null) ? path.resolve(opt('--out')) : path.join(workspace, 'website-products', id, `candidates-${out.generated}.json`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
console.log(`${id}: ${ok.length}/${limit} website-products candidates (already have posts: ${used.size}; dropped: ${JSON.stringify(skipped)}) -> ${file}`);
for (const c of ok) console.log(`- ${c.type || '?'} | ${c.title} | images ${c.images.length} | ${c.product_url}`);
