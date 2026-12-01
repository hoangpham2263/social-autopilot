// Kiểm tra skill theo chuẩn Agent Skills và khuôn dự án. Không sửa file; chỉ tạo lại thư mục chuẩn còn thiếu (git không lưu thư mục rỗng).
// Chạy (từ thư mục tool): node scripts/skill/check-skill.mjs --brand <id> [--tool-ready]
// --brand <id>: thương hiệu trong brands/<id> (bỏ trống chỉ được khi brands/ có đúng một thương hiệu; không thì báo lỗi kèm danh sách).
// Phần lõi (SKILL.md, references/, templates/) kiểm ở gốc skill; mọi thứ của thương hiệu ở brands/<id>/ (brief.md, brand.json, rules/, sources/, assets/; xem _core/README.md).
// --tool-ready: in thêm danh sách brands/<id>/brand.json + project.md còn thiếu cho tool social-autopilot (thiếu thì exit 1).
import fs from 'node:fs';
import path from 'node:path';
import { coreDir, resolveBrand, toolRoot } from './_brand.mjs';
const root = coreDir();

const brand = resolveBrand();
const bdir = brand.dir;
const errors = [], warnings = [];
const read = p => fs.readFileSync(path.join(root, p), 'utf8');         // lõi dùng chung (gốc skill)
const exists = p => fs.existsSync(path.join(root, p));
const bread = p => fs.readFileSync(path.join(bdir, p), 'utf8');        // riêng thương hiệu (brands/<id>)
const bexists = p => fs.existsSync(path.join(bdir, p));

// 1. Frontmatter (agentskills.io/specification + Claude best practices)
const skill = read('SKILL.md');
const fm = skill.match(/^---\r?\n([\s\S]*?)\r?\n---/);
if (!fm) errors.push('SKILL.md is missing the --- ... --- frontmatter');
const field = k => (fm?.[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1]?.trim() ?? '';
const name = field('name'), description = field('description');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) errors.push(`name "${name}": 1-64 characters, lowercase letters/digits/hyphens, no leading, trailing or double hyphen`);
if (name !== 'brand-content-skills') errors.push(`name "${name}" must be brand-content-skills`);
if (/anthropic|claude/.test(name)) errors.push('name must not contain "anthropic" or "claude"');
if (!description || description.length > 1024) errors.push(`description must be 1-1024 characters (now ${description.length})`);
if (/[<>]/.test(description)) errors.push('description must not contain XML tags or < > characters');
if (!/\bUse when\b/i.test(description)) warnings.push('description should include a "Use when ..." sentence saying when to use the skill');
if (/^(I |You )/.test(description)) warnings.push('description should be in the third person, no "I"/"You"');

// 2. Độ dài và đường dẫn
const lines = skill.split('\n').length;
if (lines >= 500) errors.push(`SKILL.md has ${lines} lines, must be under 500`);
if (/[A-Za-z]:\\|[A-Za-z]:[a-z]/.test(skill.replace(/`[^`]*`/g, ''))) warnings.push('SKILL.md has a Windows-style path; use relative paths with /');
for (const ref of new Set(skill.match(/(?:references|scripts\/skill|templates)\/[\w.-]+\.(?:md|mjs|json|html)/g) || [])) {
  if (ref.startsWith('scripts/') ? !fs.existsSync(path.join(toolRoot, ref)) : !exists(ref)) errors.push(`SKILL.md mentions ${ref} but the file does not exist`);
}
for (const f of fs.readdirSync(path.join(root, 'references')).filter(f => f.endsWith('.md'))) {
  const n = read(`references/${f}`).split('\n').length;
  if (n > 100 && !/mục lục|contents/i.test(read(`references/${f}`).slice(0, 600))) warnings.push(`references/${f} ${n} lines: add a table of contents at the top`);
}
// Luật ảnh chung: sản phẩm hợp bối cảnh, cỡ theo bối cảnh, cỡ thật và chữ trên sản phẩm.
if (exists('references/image-guide.md')) {
  const guide = read('references/image-guide.md');
  for (const h of ['## Sản phẩm hợp bối cảnh', '## Kích thước thật và chữ trên sản phẩm', '## Tỉ lệ trong khung hình', '## Ảnh như đời thật', '## Bài học']) if (!guide.includes(h)) errors.push(`references/image-guide.md is missing the section "${h.slice(3)}" (fix the core at the skill root, references/image-guide.md)`);
  for (const k of ['Cỡ theo bối cảnh', 'placeholder', 'bên thứ ba']) if (!guide.includes(k)) errors.push(`references/image-guide.md is missing the rule "${k}" (fix the core at the skill root, references/image-guide.md)`);
}

// 3. Hồ sơ dự án đủ mục theo khuôn
const heads = t => (t.match(/^## .+$/gm) || []).map(h => h.replace(/\s*\(.*\)\s*$/, ''));
const want = heads(read('templates/brief.md')), have = bexists('brief.md') ? heads(bread('brief.md')) : [];
if (JSON.stringify(want) !== JSON.stringify(have)) errors.push(`brief.md must have exactly the sections of templates/brief.md, in order:\n    need: ${want.join(' | ')}\n    have: ${have.join(' | ')}`);
const empty = bexists('brief.md') ? bread('brief.md').split('\n').filter(l => /\(\*\):\s*$/.test(l)) : [];
empty.forEach(l => warnings.push('Required field is empty: ' + l.replace(/^- /, '').replace(/\s*\(\*\):\s*$/, '')));

// 4. Thư mục chuẩn
for (const d of ['sources/brand', 'sources/policies', 'sources/website', 'assets/logo', 'assets/social', 'assets/photos']) {
  if (!bexists(d)) fs.mkdirSync(path.join(bdir, d), { recursive: true });
}
if (!bexists('sources/manifest.json')) errors.push(`Missing file skills/brands/${brand.id}/sources/manifest.json`);

// 5. Khai báo social (brand.json, khuôn templates/social.json, dùng bởi tool social-autopilot)
// Khuôn sai = LỖI. Thiếu dữ kiện cho tool = "thiếu" (in khi --tool-ready; thành LỖI khi enabled: true).
const toolReady = process.argv.includes('--tool-ready');
const missing = [];
if (!bexists('brand.json')) { warnings.push('Missing brand.json (copy from templates/social.json, enabled: false)'); missing.push('brand.json'); }
else {
  let s = null;
  try { s = JSON.parse(bread('brand.json')); } catch (e) { errors.push('brand.json is not valid JSON: ' + e.message); }
  if (s) {
    const bad = m => errors.push('social.json: ' + m);
    const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
    const isUrl = v => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } };
    const NETWORKS = ['facebook', 'instagram', 'tiktok', 'pinterest', 'youtube', 'linkedin', 'x', 'threads', 'bluesky', 'twitch', 'gbp'];
    const LANGS = ['vn', 'en'], DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], MODES = ['one-post-bilingual', 'separate-posts', 'single'];
    const profile = bexists('brief.md') ? bread('brief.md') : '';
    const brandName = profile.match(/^- Tên thương hiệu \(\*\):\s*(.+)$/m)?.[1].trim();
    const filled = label => (profile.match(new RegExp(`^- ${label}[^:\\n]*:[ \\t]*(.*)$`, 'm'))?.[1] || '').trim().replace(/^\(.*\)$/, ''); // "(gợi ý)" của khuôn = trống

    // Khuôn
    if (s.version !== 1) bad('version must be 1');
    if (typeof s.brand !== 'string' || !s.brand || (brandName && s.brand !== brandName)) bad(`brand "${s.brand}" must match the brand name in project.md ("${brandName}")`);
    if (typeof s.enabled !== 'boolean') bad('enabled must be true/false');
    const r = s.research, sources = Array.isArray(r?.sources) ? r.sources : [];
    if (!isObj(r)) bad('research must be an object');
    else {
      if (!Array.isArray(r.sources)) bad('research.sources must be an array');
      const ids = new Set();
      sources.forEach((x, k) => {
        if (!isObj(x)) return bad(`research.sources[${k}] must be an object`);
        if (!/^[a-z0-9][a-z0-9-]*$/.test(x.id || '') || ids.has(x.id)) bad(`research.sources[${k}].id must be lowercase letters/digits/hyphens, no duplicates`);
        ids.add(x.id);
        if (typeof x.name !== 'string' || !x.name) bad(`research.sources[${k}].name is required`);
        if (typeof x.platform !== 'string' || !x.platform) bad(`research.sources[${k}].platform is required`);
        if (!isUrl(x.url)) bad(`research.sources[${k}].url is invalid`);
        if (typeof x.enabled !== 'boolean') bad(`research.sources[${k}].enabled must be true/false`);
      });
      // research.discovery (tìm thêm bài theo từ khoá/hashtag trên nhiều nền tảng; chỉ bài có sản phẩm đúng loại thương hiệu bán).
      const d = r.discovery;
      if (d !== undefined) {
        const PLATFORMS = ['google', 'instagram', 'pinterest', 'facebook', 'etsy', 'houzz']; // google = Google Images keyword search (no login) // tiktok, youtube, reddit are retired (the tool ignores them); a list without them is the norm
        const strList = (v, at, re) => { if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || !x.trim() || (re && !re.test(x)))) return bad(`research.discovery.${at} must be an array of strings${re ? ' (' + re.source + ')' : ''}`); const low = v.map(x => x.trim().toLowerCase()); if (new Set(low).size !== low.length) bad(`research.discovery.${at} has duplicate items`); };
        if (!isObj(d)) bad('research.discovery (optional) must be an object');
        else {
          if (typeof d.enabled !== 'boolean') bad('research.discovery.enabled must be true/false');
          if (!Array.isArray(d.platforms)) bad('research.discovery.platforms must be an array of { id, enabled, notes }');
          else {
            const seen = new Set();
            d.platforms.forEach((p, k) => {
              if (!isObj(p) || !PLATFORMS.includes(p.id) || seen.has(p.id)) return bad(`research.discovery.platforms[${k}].id must be one of: ${PLATFORMS.join(', ')} (no duplicates)`);
              seen.add(p.id);
              if (typeof p.enabled !== 'boolean') bad(`research.discovery.platforms[${k}].enabled must be true/false`);
              if (p.notes !== undefined && typeof p.notes !== 'string') bad(`research.discovery.platforms[${k}].notes must be a string`);
            });
          }
          strList(d.keywords, 'keywords');
          strList(d.hashtags, 'hashtags', /^[A-Za-z0-9_]+$/);
          const pf = d.product_fit;
          if (!isObj(pf)) bad('research.discovery.product_fit must be an object { types, must_have, must_not }');
          else for (const k of ['types', 'must_have', 'must_not']) strList(pf[k], `product_fit.${k}`);
          if (d.max_per_platform !== undefined && !(Number.isInteger(d.max_per_platform) && d.max_per_platform >= 1)) bad('research.discovery.max_per_platform (optional, not recommended: the tool no longer applies it) must be an integer >= 1');
        }
      }
    }
    const channels = Array.isArray(s.channels) ? s.channels : [];
    if (!Array.isArray(s.channels)) bad('channels must be an array');
    channels.forEach((c, k) => {
      if (!isObj(c) || !NETWORKS.includes(c.network)) return bad(`channels[${k}].network must be one of: ${NETWORKS.join(', ')}`);
      if (!Array.isArray(c.lang) || !c.lang.length || c.lang.some(l => !LANGS.includes(l))) bad(`channels[${k}].lang must be a subset of [vn, en]`);
      if (typeof c.enabled !== 'boolean') bad(`channels[${k}].enabled must be true/false`);
      if (c.url && !isUrl(c.url)) bad(`channels[${k}].url is invalid`);
    });
    if (!isObj(s.language_policy) || !MODES.includes(s.language_policy.mode)) bad(`language_policy.mode must be one of: ${MODES.join(', ')}`);
    // review_langs (tuỳ chọn): ngôn ngữ chỉ để người duyệt đọc, không bao giờ đăng.
    const review = s.language_policy?.review_langs;
    if (review !== undefined && (!Array.isArray(review) || review.some(l => !LANGS.includes(l)) || new Set(review).size !== review.length)) bad('language_policy.review_langs (optional) must be a subset of [vn, en] without duplicates');
    else if (Array.isArray(review)) { const posted = new Set(channels.filter(c => c?.enabled).flatMap(c => c.lang || [])); review.filter(l => posted.has(l)).forEach(l => bad(`language_policy.review_langs: "${l}" is the posting language of a channel (if it is for reading only, remove it from channels[].lang)`)); }
    const pi = s.product_images;
    if (!isObj(pi) || !Array.isArray(pi.sources)) bad('product_images.sources must be an array');
    else {
      pi.sources.forEach((x, k) => { if (!isObj(x) || typeof x.path !== 'string' || !x.path) bad(`product_images.sources[${k}].path is required`); });
      // Cảnh dựng bằng AI bật mặc định cho mọi thương hiệu (thiếu/null = true); không bao giờ gắn nhãn AI khi đăng.
      if (pi.ai_scenes_allowed !== undefined && pi.ai_scenes_allowed !== null && typeof pi.ai_scenes_allowed !== 'boolean') bad('product_images.ai_scenes_allowed (optional) must be true/false; missing = true');
      const wm = pi.watermark, POS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
      if (wm !== undefined) {
        if (!isObj(wm) || typeof wm.enabled !== 'boolean') bad('product_images.watermark (optional) must be an object with enabled: true/false');
        else {
          if (wm.position !== undefined && !POS.includes(wm.position)) bad(`product_images.watermark.position must be one of: ${POS.join(', ')}`);
          if (wm.opacity !== undefined && !(typeof wm.opacity === 'number' && wm.opacity > 0 && wm.opacity <= 1)) bad('product_images.watermark.opacity must be a number in (0, 1]');
          if (wm.file !== undefined && typeof wm.file !== 'string') bad('product_images.watermark.file must be a string');
          if (wm.enabled && (!wm.file || !bexists(wm.file))) bad('product_images.watermark.enabled: true needs a real logo file (e.g. assets/logo/watermark.png)');
        }
      }
      const rr = pi.reference_redraw;
      if (rr !== undefined) {
        if (!isObj(rr) || typeof rr.enabled !== 'boolean') bad('product_images.reference_redraw (optional) must be an object with enabled: true/false');
        else {
          for (const k of ['require_logo_removal', 'only_if_brand_can_produce']) if (rr[k] !== undefined && typeof rr[k] !== 'boolean') bad(`product_images.reference_redraw.${k} must be true/false`);
          if (rr.enabled && rr.require_logo_removal !== true) bad('product_images.reference_redraw.enabled: true requires require_logo_removal to be true');
        }
      }
    }
    const sections = s.caption_rules?.project_md_sections;
    const heads = (profile.match(/^## .+$/gm) || []).map(h => h.slice(3).trim());
    if (!Array.isArray(sections) || !sections.length) bad('caption_rules.project_md_sections must be an array of project.md section names');
    else sections.filter(x => !heads.includes(x)).forEach(x => bad(`caption_rules.project_md_sections: project.md has no section "${x}"`));
    if (!isObj(s.cadence)) bad('cadence must be an object');
    else {
      // Đăng mỗi ngày: posts_per_day (số nguyên >= 1). posts_per_week chỉ còn cho skill cũ (tool lấy ceil(posts_per_week / 7)).
      if (s.cadence.posts_per_day !== undefined && !(Number.isInteger(s.cadence.posts_per_day) && s.cadence.posts_per_day >= 1)) bad('cadence.posts_per_day must be an integer >= 1');
      if (s.cadence.posts_per_week !== undefined && !(typeof s.cadence.posts_per_week === 'number' && s.cadence.posts_per_week >= 0)) bad('cadence.posts_per_week (legacy) must be a number >= 0');
      if (typeof s.cadence.timezone !== 'string') bad('cadence.timezone must be an IANA string, e.g. America/New_York');
      else if (s.cadence.timezone) { try { new Intl.DateTimeFormat('en-US', { timeZone: s.cadence.timezone }); } catch { bad(`cadence.timezone "${s.cadence.timezone}" is invalid`); } }
      // product_images.custom_text (bool), size_source (chuỗi): kích thước thật và chữ hợp cảnh (image-guide.md).
      if (s.product_images?.custom_text !== undefined && typeof s.product_images.custom_text !== 'boolean') bad('product_images.custom_text (legacy) must be true/false');
      if (s.product_images?.sign_text_mode !== undefined && !['', 'scene', 'placeholder', 'none'].includes(s.product_images.sign_text_mode)) bad('product_images.sign_text_mode (optional) must be "scene", "placeholder" or "none"');
      if (s.product_images?.size_source !== undefined && typeof s.product_images.size_source !== 'string') bad('product_images.size_source must be a string');
      // slots: không còn dùng (social-autopilot chọn giờ tự động: giờ tốt nhất của Metricool, không có thì bảng nghiên cứu).
      if (s.cadence.slots !== undefined && (!Array.isArray(s.cadence.slots) || s.cadence.slots.some(t => !isObj(t) || !DAYS.includes(t.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time || '')))) bad('cadence.slots (optional): array of {day: mon..sun, time: HH:MM}');
    }
    // Không còn bước duyệt (social-autopilot, 09/11/2026): khối approval cũ, nếu còn, bị bỏ qua.
    if (s.metricool !== undefined && !isObj(s.metricool)) bad('metricool (optional) must be an object');
    // Không chứa bí mật: tên trường giống token/mật khẩu, hoặc giá trị giống token.
    const walk = (v, at) => {
      if (Array.isArray(v)) return v.forEach((x, k) => walk(x, `${at}[${k}]`));
      if (isObj(v)) return Object.entries(v).forEach(([k, x]) => {
        const words = k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (words.some(w => ['token', 'tokens', 'secret', 'secrets', 'password', 'passwords', 'passwd', 'pwd', 'bearer', 'cookie', 'cookies', 'credential', 'credentials', 'authorization'].includes(w)) || /(apikey|accesskey|secretkey|privatekey|clientsecret|accesstoken|refreshtoken|xmcauth|authtoken|sessiontoken|sessionid|sessioncookie)/.test(words.join(''))) bad(`field "${at}${k}" looks like a token/password; do not store secrets in the skill`);
        walk(x, `${at}${k}.`);
      });
      if (typeof v === 'string' && !/\s/.test(v) && !isUrl(v) && (/^(EAA|sk-|ghp_|gho_|xox[bp]-|ya29\.)/.test(v) || (v.length >= 40 && /^[A-Za-z0-9_\-.=+]+$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v)))) bad(`giá trị ở "${at.replace(/\.$/, '')}" giống token; không lưu bí mật trong skill`);
    };
    walk(s, '');

    // Đủ cho tool
    const need = (ok, m) => { if (!ok) missing.push(m); };
    const disc = isObj(r?.discovery) ? r.discovery : null;
    const discOn = !!disc && disc.enabled === true && Array.isArray(disc.platforms) && disc.platforms.some(p => p?.enabled === true) && ((disc.keywords || []).length + (disc.hashtags || []).length) > 0;
    // research.sources may be EMPTY (the user keeps the source list in the tool: Overview > Edit); research.discovery.enabled decides alone whether discovery runs: neither is an error, a warning or a tool-ready item.
    void discOn;
    // Mọi bài tham khảo (trang tham khảo lẫn tìm thêm) chỉ giữ khi sản phẩm đúng loại thương hiệu bán.
    need(Array.isArray(disc?.product_fit?.types) && disc.product_fit.types.length > 0 && Array.isArray(disc.product_fit.must_not) && disc.product_fit.must_not.length > 0, 'research.discovery.product_fit: types (product types the brand sells, project.md section 5) and must_not (what not to take)');
    need(channels.some(c => c?.enabled === true && isUrl(c.url) && Array.isArray(c.lang) && c.lang.length), 'channels: at least 1 channel with enabled: true, a url and a lang');
    need(MODES.includes(s.language_policy?.mode), 'language_policy.mode');
    const inSkill = p => /^(sources|assets|rules)\//.test(p);
    const hasFiles = p => bexists(p) && fs.statSync(path.join(bdir, p)).isDirectory() && fs.readdirSync(path.join(bdir, p)).length > 0;
    need(Array.isArray(pi?.sources) && pi.sources.some(x => x?.path && (!inSkill(x.path) || hasFiles(x.path))), 'product_images.sources: at least 1 real product image source (a folder in the skill with files, or a place outside the skill/URL)');
    for (const [label, name] of [['Tính cách', 'Giọng viết: Tính cách (mục 3)'], ['Hashtag cố định', 'Hashtag cố định (mục 8)'], ['Hướng CTA ưu tiên', 'Hướng CTA ưu tiên (mục 8)'], ['Website', 'Website (mục 1)']]) need(!!filled(label), 'project.md ' + ({ 'Giọng viết: Tính cách (mục 3)': 'Brand voice: Personality (section 3)', 'Hashtag cố định (mục 8)': 'Fixed hashtags (section 8)', 'Hướng CTA ưu tiên (mục 8)': 'Preferred CTA direction (section 8)', 'Website (mục 1)': 'Website (section 1)' }[name] || name));
    need(s.cadence?.posts_per_day >= 1 || s.cadence?.posts_per_week > 0, 'cadence.posts_per_day >= 1');
    need(!!s.cadence?.timezone, 'cadence.timezone');
    // Ảnh: cỡ thật, cỡ theo bối cảnh, sản phẩm hợp bối cảnh, chữ hợp cảnh (references/image-guide.md).
    need(typeof pi?.size_source === 'string' && !!pi.size_source.trim(), 'product_images.size_source (where the real product size comes from)');
    const sec10 = (profile.match(/^## 10\.[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m) || [])[1] || '';
    const line10 = re => { const ls = sec10.split(/\r?\n/), k = ls.findIndex(l => re.test(l)); if (k < 0) return ''; const rest = ls[k].replace(/^-[^:(]*(?:\([^)]*\))?[ \t]*:/, '').trim().replace(/^\(.*\)$/, ''); return rest || (ls.slice(k + 1).find(l => l.trim())?.trim().startsWith('|') ? 'table' : ''); };
    need(/\d\s*cm\b/.test(line10(/^- Kích thước/)), 'project.md section 10: the "Kích thước" line has cm measurements (real size; small/medium homes, medium/large venues)');
    need(!!line10(/^- [^:\n]*↔/), 'project.md section 10: the "Loại sản phẩm ↔ bối cảnh" line (each type only where it is really used)');
    // Chữ trên sản phẩm + bối cảnh: social-autopilot bật mặc định khi có khối "### Sign wording rules" có bảng; cờ scene/placeholder (hoặc custom_text cũ) thì khối là bắt buộc.
    const signBlock = (sec10.match(/^###\s+Sign wording rules[^\n]*\n([\s\S]*?)(?=^#{2,3}\s|(?![\s\S]))/im) || [])[1] || '';
    const signTable = signBlock.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).filter(l => /^\|/.test(l)).length >= 3;
    if (pi?.custom_text === true || ['scene', 'placeholder'].includes(pi?.sign_text_mode)) need(signTable, 'project.md section 10: a "### Sign wording rules" block with a table (scene_type | sign wording | allowed | forbidden, hoặc product (handle) | design | placeholder | scene)');
    if (s.enabled === true) missing.forEach(m => errors.push('social.json enabled: true but missing ' + m));
  }
}
if (toolReady) {
  console.log(missing.length ? `NOT READY FOR social-autopilot, ${missing.length} missing:\n  - ` + missing.join('\n  - ') : 'READY FOR social-autopilot');
}

errors.forEach(e => console.log('ERROR', e));
warnings.forEach(w => console.log('WARNING', w));
console.log(errors.length ? `FAILED: ${errors.length} errors, ${warnings.length} warnings` : `PASSED (${warnings.length} warnings)`);
process.exit(errors.length || (toolReady && missing.length) ? 1 : 0);
