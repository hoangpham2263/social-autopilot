// Metricool CSV: export approved posts of a brand into Metricool's bulk-import CSV (the real 99-column template in
// docs/metricool-csv-template.csv), and validate such a file before a person imports it. Nothing is sent anywhere:
// this only reads the brand folder and writes the --out file (never inside the skills folders).
//   node scripts/metricool-csv.mjs export --brand <id> [--posts POST-01,POST-02] [--lang en]
//          [--date YYYY-MM-DD --time HH:MM] [--allow-today] [--check-urls] --out <file.csv>
//   node scripts/metricool-csv.mjs validate <file.csv> [--brand <id>] [--allow-today] [--check-urls]
// Why validate is strict (docs/metricool.md sections 5, 6): when ANY row has an error, Metricool imports ALL rows as
// drafts and a row with an invalid date "will be scheduled today at current time". So every problem is an error.
//
// Brand fields read from <skill>/brand.json:
//   metricool.brand_name  exact Metricool brand label (e.g. "Dreamy Vows"); fallback: brief.md "Tên thương hiệu" (warned)
//   metricool.timezone    the Metricool brand's timezone (Metricool reads CSV Date/Time in it); fallback: the brand's
//                         timezone in config/metricool-brands.json (skill_id), else cadence.timezone (warned, no conversion)
//   cadence.timezone      the AUDIENCE timezone: every posting time (cadence.slots, automatic times, catalog schedule,
//                         --date/--time) is planned in it and converted to the Metricool timezone when Date/Time are written
//   posting times         Metricool's best times (workspace/metricool-times/<brand>.json, metricool-mcp.mjs sync-times),
//                         else the automatic times below; a skill's cadence.slots is ignored (times are automatic)
//   channels[] enabled    -> network columns; language_policy.mode + channels[].lang -> Text
// Catalog post fields: status "approved"; media_url (string or array, max 10) or video_url (+ video_thumbnail_url);
//   media_alt / image_alt (string or array) for alt text; schedule { date: YYYY-MM-DD, time: HH:MM[:SS] };
//   facebook_post_type (default POST, REEL for a video).
import { canonNetwork } from './networks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { main, out, fail, isMain, parseArgs, need, settings, toolRoot, readJson, projectField, cleanText, hasHidden, parseCsv, inside, aiLabelHits, reviewLanguages, metricoolBrands, brandDirsIn, workspace, brandSocial } from './lib.mjs';
import { readPosts, postFolder } from './posts.mjs';

// WebP in any form Metricool refuses ("Unsupported .webp format"): the extension anywhere in the URL, or a CDN format
// parameter (format=webp, fm=webp, f=webp, output=webp, ...). With --check-urls a content-type image/webp is refused too.
export const WEBP_URL = /\.webp|[?&;](?:format|fm|f|output|ext|type|mime|auto)=(?:image(?:%2F|\/))?webp(?:[&#;]|$)/i;

export const TEMPLATE = path.join(toolRoot, 'docs', 'metricool-csv-template.csv');
export const templateHeader = () => parseCsv(fs.readFileSync(TEMPLATE, 'utf8'))[0];

// Network column <- brand.json channels[].network.
export const NETWORKS = {
  facebook: 'Facebook', twitter: 'Twitter/X', x: 'Twitter/X', linkedin: 'LinkedIn', gbp: 'GBP', gmb: 'GBP',
  instagram: 'Instagram', pinterest: 'Pinterest', tiktok: 'TikTok', youtube: 'Youtube', threads: 'Threads', bluesky: 'Bluesky',
};
export const NETWORK_COLUMNS = ['Facebook', 'Twitter/X', 'LinkedIn', 'GBP', 'Instagram', 'Pinterest', 'TikTok', 'Youtube', 'Threads', 'Bluesky'];
// Text length limits per network (characters, counted as code points). Sources: each network's published post limits;
// Twitter/X counts links and some characters double, so 280 here is a lower bound check. Pinterest = pin description.
export const TEXT_LIMITS = {
  Facebook: 63206, 'Twitter/X': 280, LinkedIn: 3000, GBP: 1500, Instagram: 2200, Pinterest: 500, TikTok: 2200, Youtube: 5000, Threads: 500, Bluesky: 300,
};
// Max media per post where it is below Metricool's 10 columns.
export const MEDIA_LIMITS = { 'Twitter/X': 4, Bluesky: 4, LinkedIn: 9 };
// Networks that cannot post text only / need a video.
const NEEDS_MEDIA = ['Instagram', 'Pinterest', 'TikTok', 'Youtube'];
const NEEDS_VIDEO = ['TikTok', 'Youtube'];
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|avi)(\?|#|$)/i;
const MAX_MEDIA = 10;
// User rule: never add an AI label when posting. Export always writes "false" (as the template's example row) in
// these columns and never adds AI disclosure text to Text; validate fails when any of them is not false/empty.
export const AI_LABEL_COLUMNS = ['Pinterest AI generated content', 'Pinterest AI generated person', 'Youtube AI generated content', 'TikTok Ai generated content'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const pics = (n) => `Picture Url ${n}`;
const alts = (n) => `Alt text picture ${n}`;

// ----- time in a timezone -----
export function nowIn(tz, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}
// Offset (ms) of tz at an instant: the wall clock in tz read as UTC, minus the instant.
function tzOffset(tz, instant) {
  const w = nowIn(tz, instant);
  const [y, mo, d] = w.date.split('-').map(Number), [h, mi, se] = w.time.split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, se) - Math.floor(instant.getTime() / 1000) * 1000;
}
// The instant of a wall-clock date + time in tz, DST-safe (as Temporal "compatible"): a time that happens twice when the
// clocks go back takes the first (earlier) one; a time skipped when the clocks go forward moves forward by the gap.
export function zonedToInstant(date, time, tz) {
  const t = normTime(time);
  const [y, mo, d] = date.split('-').map(Number), [h, mi, se] = t.split(':').map(Number);
  const local = Date.UTC(y, mo - 1, d, h, mi, se);
  const before = tzOffset(tz, new Date(local - 14 * 36e5)), after = tzOffset(tz, new Date(local + 14 * 36e5));
  const fits = (x) => { const w = nowIn(tz, new Date(x)); return w.date === date && w.time === t; };
  const ok = [local - before, local - after].filter(fits);
  return new Date(ok.length ? Math.min(...ok) : local - before);
}
// Wall-clock date + time in fromTz -> the same instant's wall clock in toTz (the date rolls over as needed).
export function convertZoned(date, time, fromTz, toTz) {
  const t = normTime(time);
  if (!fromTz || !toTz || fromTz === toTz) return { date, time: t };
  return nowIn(toTz, zonedToInstant(date, t, fromTz));
}
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
// "2026-11-10 10:00 America/Los_Angeles = 01:00 next day (2026-11-11) Indian/Christmas in Metricool"
export function describeTimes(planned, metricool) {
  const hm = (t) => String(t).slice(0, 5);
  if (planned.timezone === metricool.timezone) return `${planned.date} ${hm(planned.time)} ${planned.timezone} (same Metricool time zone, no conversion)`;
  const dd = dayDiff(planned.date, metricool.date);
  const rel = dd === 0 ? 'same day' : dd === 1 ? 'next day' : dd === -1 ? 'previous day' : `${dd > 0 ? '+' : ''}${dd} days`;
  return `${planned.date} ${hm(planned.time)} ${planned.timezone} = ${hm(metricool.time)} ${rel} (${metricool.date}) ${metricool.timezone} in Metricool`;
}
const validTz = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
export function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
export const validTime = (s) => /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s || '');
function normTime(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '') ? `${s}:00` : String(s || ''); }
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (date) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

// ----- brands (read directly; no check-skill spawn, nothing written) -----
// The brand folders of the skills: <root>/brands/*.
function brandDirs(root) {
  return brandDirsIn(path.join(root, 'brands')).filter((d) => fs.existsSync(path.join(d, 'brand.json')));
}
export function brandInfo(dir) {
  const social = brandSocial(dir);
  const projectFile = path.join(dir, 'brief.md');
  const project = fs.existsSync(projectFile) ? fs.readFileSync(projectFile, 'utf8') : '';
  const mc = social.metricool && typeof social.metricool === 'object' ? social.metricool : {};
  const configured = typeof mc.brand_name === 'string' && mc.brand_name.trim() !== '';
  const display = projectField(project, 'Tên thương hiệu') || social.brand || '';
  const id = path.basename(dir);
  const name = configured ? mc.brand_name.trim() : display;
  const cadenceTz = social.cadence?.timezone || '';
  // Metricool brand timezone: ONLY the synced workspace/metricool-brands.json (by skill_id, then name). brand.json
  // metricool.timezone is a fallback for a brand that is not in that list yet; it is never compared or warned about.
  let cfg = null;
  try { const list = metricoolBrands().brands || []; cfg = list.find((b) => b.skill_id === id) || list.find((b) => name && b.name === name) || null; } catch {}
  const ownTz = typeof mc.timezone === 'string' ? mc.timezone.trim() : '';
  const cfgTz = cfg && typeof cfg.timezone === 'string' ? cfg.timezone.trim() : '';
  const tz = cfgTz || ownTz || cadenceTz;
  return {
    id, dir, social, enabled: social.enabled === true,
    brand_name: name,
    brand_name_source: configured ? 'brand.json metricool.brand_name' : 'brief.md "Tên thương hiệu" (no metricool.brand_name yet)',
    brand_name_configured: configured,
    // timezone = the Metricool brand's timezone: CSV Date/Time are written in it.
    timezone: tz,
    timezone_source: cfgTz ? `metricool-brands.json (brand "${cfg.name}")` : ownTz ? 'brand.json metricool.timezone' : 'brand.json cadence.timezone (no metricool.timezone yet)',
    timezone_configured: !!(ownTz || cfgTz),
    config_timezone: cfgTz, config_brand: cfg?.name || '',
    // Metricool blogId: brand.json metricool.blog_id, else the config brand matched above; config_skill_id tells whose it is.
    blog_id: String(mc.blog_id || cfg?.blog_id || '').trim(), config_blog_id: String(cfg?.blog_id || ''), config_skill_id: cfg ? cfg.skill_id ?? null : undefined,
    // audience_timezone = where posting times are planned (cadence.timezone); converted to timezone on export.
    cadence_timezone: cadenceTz,
    audience_timezone: cadenceTz && validTz(cadenceTz) ? cadenceTz : tz,
  };
}
export function allBrands(root = settings().skillsRoot) { return brandDirs(root).map(brandInfo); }
export function findBrand(id, root = settings().skillsRoot) {
  const dir = brandDirs(root).find((d) => [path.basename(d), path.basename(d).replace(/-skills$/, '')].includes(id));
  if (!dir) throw new Error(`No brand "${id}" in ${root}.`);
  return brandInfo(dir);
}

// ----- CSV writing: UTF-8 without BOM (as the template), LF, booleans bare, other values quoted -----
const BOOL = (v) => v === 'true' || v === 'false';
const cell = (v) => { const s = String(v ?? ''); if (s === '' || BOOL(s)) return s; return `"${s.replace(/"/g, '""')}"`; };
export const toMetricoolCsv = (header, rows) => [header.map(cell).join(','), ...rows.map((r) => header.map((h) => cell(r[h])).join(','))].join('\n') + '\n';

// ----- URL check (HEAD, then a 1-byte GET when HEAD is refused) -----
export async function checkUrl(url, { timeoutMs = 15000 } = {}) {
  const once = async (method) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { method, redirect: 'follow', signal: ctl.signal, headers: method === 'GET' ? { range: 'bytes=0-0' } : {} });
      try { await r.body?.cancel(); } catch {}
      return { status: r.status, type: (r.headers.get('content-type') || '').toLowerCase() };
    } finally { clearTimeout(t); }
  };
  try {
    let r = await once('HEAD');
    if (r.status === 405 || r.status === 403 || r.status === 501) r = await once('GET');
    const okStatus = r.status === 200 || r.status === 206;
    const okType = /^(image|video)\//.test(r.type);
    const webp = /^image\/webp\b/.test(r.type);
    return { ok: okStatus && okType && !webp, status: r.status, content_type: r.type, error: !okStatus ? `HTTP ${r.status}` : !okType ? `content-type "${r.type || '(empty)'}" is not image/* or video/*` : webp ? 'the server returns a WebP image (content-type image/webp): Metricool reports "Unsupported .webp format"; use PNG/JPG on the image repo' : '' };
  } catch (e) { return { ok: false, status: 0, content_type: '', error: e.name === 'AbortError' ? 'timed out' : e.message }; }
}

// ----- validation of rows (objects keyed by header) -----
// ctx: { brands: [{brand_name, timezone, audience_timezone, brand_name_configured}], brand (expected brand info or null),
// allowToday, now }. Date/Time are read in the brand's Metricool timezone; the past/today rules are applied to the same
// instant in the audience timezone (where times are planned). times[] shows both for every row of a known brand.
export function validateRows(rows, ctx) {
  const errors = [], warnings = [], times = [];
  const err = (row, field, error) => errors.push({ row, field, error });
  const known = ctx.brands.filter((b) => b.brand_name_configured);
  if (!ctx.brand && !known.length) warnings.push('No brand has brand.json metricool.brand_name yet: the Brand name cannot be checked against the Metricool label.');
  const seen = new Map(), zones = new Map();
  rows.forEach((r, i) => {
    const n = i + 2; // line number of the row's first line counted as CSV records (header = 1)
    // Brand name
    const name = r['Brand name'] ?? '';
    let tz = '', aud = '';
    if (!name.trim()) err(n, 'Brand name', 'empty (Metricool cannot tell which brand the post belongs to)');
    else if (name !== name.trim()) err(n, 'Brand name', `has extra spaces: "${name}"`);
    else if (ctx.brand) {
      if (name !== ctx.brand.brand_name) err(n, 'Brand name', `"${name}" differs from the Metricool brand name of ${ctx.brand.id}: "${ctx.brand.brand_name}" (${ctx.brand.brand_name_source})`);
      tz = ctx.brand.timezone; aud = ctx.brand.audience_timezone || tz;
    } else {
      const b = known.find((x) => x.brand_name === name);
      if (b) { tz = b.timezone; aud = b.audience_timezone || tz; }
      else if (known.length) err(n, 'Brand name', `"${name}" matches no metricool.brand_name (${known.map((x) => `"${x.brand_name}"`).join(', ')}); case and spaces matter`);
    }
    if (tz && !validTz(tz)) { err(n, 'Brand name', `the brand timezone "${tz}" is invalid`); tz = ''; }
    if (!aud || !validTz(aud)) aud = tz;
    if (tz) zones.set(name, tz);
    if (!tz) tz = aud = 'Pacific/Kiritimati'; // unknown brand timezone: compare with the earliest "today" on Earth (UTC+14)
    // Date / Time
    const date = r.Date ?? '', time = r.Time ?? '';
    const dateOk = validDate(date), timeOk = validTime(time);
    if (!dateOk) err(n, 'Date', `"${date}" is not a valid YYYY-MM-DD date (Metricool would use "today, current time")`);
    if (!timeOk) err(n, 'Time', `"${time}" is not a valid HH:MM:SS time`);
    if (dateOk) {
      // The row's instant on the audience's wall clock (the CSV values themselves when the zones are equal).
      const conv = timeOk && aud !== tz;
      const local = conv ? convertZoned(date, time, tz, aud) : { date, time };
      if (timeOk && zones.has(name)) times.push({ row: n, metricool: { date, time, timezone: tz }, planned: { ...local, timezone: aud }, note: describeTimes({ ...local, timezone: aud }, { date, time, timezone: tz }) });
      const at = conv ? `${aud} (Metricool ${tz}: ${date} ${time})` : aud;
      const now = nowIn(aud, ctx.now);
      if (local.date < now.date) err(n, 'Date', `${local.date} is in the past (today in ${at} is ${now.date})`);
      else if (local.date === now.date) {
        if (!ctx.allowToday) err(n, 'Date', `${local.date} is today in ${at}; only tomorrow onwards is accepted (use --allow-today if you really want it)`);
        else if (timeOk && local.time <= now.time) err(n, 'Time', `${local.time} today has passed in ${at} (now ${now.time})`);
      }
    }
    // Draft
    if (!BOOL(r.Draft ?? '')) err(n, 'Draft', `"${r.Draft ?? ''}" must be true or false (lowercase)`);
    // Networks
    const on = [];
    for (const col of NETWORK_COLUMNS) {
      const v = r[col] ?? '';
      if (v === 'true') on.push(col);
      else if (v !== '' && v !== 'false') err(n, col, `"${v}" must be true, false or empty (lowercase)`);
    }
    if (!on.length) err(n, 'networks', 'no network is true (Facebook, Instagram, ...)');
    for (const col of AI_LABEL_COLUMNS) {
      const v = r[col] ?? '';
      if (v !== '' && v !== 'false') err(n, col, `"${v}": never label posts as AI when posting (user rule); must be false or empty`);
    }
    // Media
    const media = [];
    let gap = 0;
    for (let k = 1; k <= MAX_MEDIA; k++) {
      const url = r[pics(k)] ?? '', alt = r[alts(k)] ?? '';
      if (!url) { if (alt) err(n, alts(k), `has alt text but ${pics(k)} is empty`); if (!gap) gap = k; continue; }
      if (gap) err(n, pics(k), `${pics(gap)} is empty but ${pics(k)} has a link (images must be consecutive from 1)`);
      media.push(url);
      if (/\s/.test(url)) err(n, pics(k), 'link contains spaces');
      let u = null; try { u = new URL(url); } catch {}
      if (!u || u.protocol !== 'https:') err(n, pics(k), `"${url}" must be an https link`);
      if (WEBP_URL.test(url)) err(n, pics(k), `link is WebP (".webp" or format=webp): Metricool reports "Unsupported .webp format" (judged by the URL text, even if the CDN returns JPEG); use PNG/JPG on the image repo`);
    }
    const thumb = r['Video Thumbnail Url'] ?? '';
    if (thumb) {
      let u = null; try { u = new URL(thumb); } catch {}
      if (!u || u.protocol !== 'https:') err(n, 'Video Thumbnail Url', `"${thumb}" must be an https link`);
      if (WEBP_URL.test(thumb)) err(n, 'Video Thumbnail Url', 'link is WebP (".webp" or format=webp; Metricool rejects it)');
    }
    const videos = media.filter((m) => VIDEO_EXT.test(m));
    if (videos.length && media.length > videos.length) err(n, 'Picture Url', 'video and images mixed in one post');
    if (videos.length > 1) err(n, 'Picture Url', 'more than 1 video in one post');
    for (const col of on) {
      if (NEEDS_MEDIA.includes(col) && !media.length) err(n, col, `${col} needs at least 1 image/video`);
      if (NEEDS_VIDEO.includes(col) && !videos.length) err(n, col, `${col} needs a video`);
      if (MEDIA_LIMITS[col] && media.length > MEDIA_LIMITS[col]) err(n, col, `${col} accepts at most ${MEDIA_LIMITS[col]} images, the post has ${media.length}`);
    }
    // Text
    const text = r.Text ?? '';
    if (!text.trim()) err(n, 'Text', 'empty');
    else {
      const len = Array.from(text).length;
      for (const col of on) if (len > TEXT_LIMITS[col]) err(n, 'Text', `${len} characters, over the ${col} limit (${TEXT_LIMITS[col]})`);
      if (hasHidden(text)) err(n, 'Text', 'has hidden characters (zero-width, NBSP, BOM, ...)');
      const ai = aiLabelHits(text);
      if (ai.length) err(n, 'Text', `has an AI label (${ai.map((x) => `"${x}"`).join(', ')}): never label posts as AI when posting (user rule)`);
    }
    // Same brand + time + network twice
    for (const col of on) {
      const key = `${name}|${date}|${time}|${col}`;
      if (seen.has(key)) warnings.push(`Row ${n} has the same brand, time and network ${col} as row ${seen.get(key)}.`);
      else seen.set(key, n);
    }
    r._media = media;
  });
  if (new Set(zones.values()).size > 1) warnings.push(`The file mixes brands with different time zones (${[...zones].map(([b, z]) => `${b}: ${z}`).join(', ')}); not verified whether Metricool uses the target brand time zone or the open calendar (docs/metricool.md section 6). Split the file by time zone.`);
  return { errors, warnings, times };
}

async function checkMedia(rows, errors) {
  const cache = new Map();
  const results = [];
  for (const [i, r] of rows.entries()) {
    const urls = [...(r._media || []), ...(r['Video Thumbnail Url'] ? [r['Video Thumbnail Url']] : [])];
    for (const url of urls) {
      if (!/^https:\/\//.test(url)) continue;
      if (!cache.has(url)) cache.set(url, await checkUrl(url));
      const c = cache.get(url);
      results.push({ row: i + 2, url, status: c.status, content_type: c.content_type, ok: c.ok });
      if (!c.ok) errors.push({ row: i + 2, field: 'Picture Url', error: `${url}: ${c.error}` });
    }
  }
  return results;
}

// ----- posting times -----
// Every brand posts every day: cadence.posts_per_day posts a day (default 1; an older skill with only posts_per_week gets
// ceil(posts_per_week / 7)). Each day's times, best first:
//   1. Metricool's best times for the brand (getBestTimeToPostByNetwork, saved by metricool-mcp.mjs sync-times):
//      workspace/metricool-times/<brand>.json = { brand, network, timezone, updated_at, slots: [{ day, time, score }] };
//   2. otherwise the research default table config/best-times.json (per network and weekday, ranked hours, audience time).
// Never arbitrary fixed times. A day with several posts gets them at least 3 hours apart; a date+time already used by
// another post of the brand is never reused; posts already scheduled on a day count toward that day's posts.
// Backup hours: when a day's primary times cannot hold posts_per_day 3 hours apart, the day's backup hours are tried
// (Metricool's next-highest scored slots first, then the research table's "backup" list), then its "acceptable" hours
// (the rest of the overall engagement curve, acceptable_curve), still 3 hours apart; then backup and acceptable hours
// 2 hours apart; only then does the post move to the next day. Every list is used best first. Never random times.
export const timesFile = (brand) => path.join(workspace, 'metricool-times', `${brand}.json`);
export const bestTimes = (brand) => { const t = readJson(timesFile(brand), null); return t && Array.isArray(t.slots) && t.slots.length ? t : null; };
export const researchTimes = () => readJson(path.join(toolRoot, 'config', 'best-times.json'), { networks: {} });
export const postsPerDay = (cadence = {}) => (Number.isInteger(cadence.posts_per_day) && cadence.posts_per_day > 0 ? cadence.posts_per_day
  : Number.isInteger(cadence.posts_per_week) && cadence.posts_per_week > 0 ? Math.ceil(cadence.posts_per_week / 7) : 1);
// Metricool needs at least this many scored slots before its data is trusted over the research table.
const MIN_METRICOOL_SLOTS = 5;
// Metricool's top slots of a day are its primary times; its lower-scored slots of that day are backups.
const METRICOOL_PRIMARY = 4;
const minutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const hhmmss = (t) => (/^\d{2}:\d{2}$/.test(t) ? `${t}:00` : t);

// The ranked times of one weekday: Metricool's (score order) when it has data for the brand, else the research table.
// backup: [{ time, source }] ranked, never one of the primary times.
export function dayTimes(day, { best, research, network }) {
  const net = research.networks?.[String(network || '').toLowerCase()] || research.networks?.facebook;
  const researchBackup = (net?.backup?.[day] || []).map(hhmmss);
  // Third tier: the remaining hours of the overall engagement curve (07:00-22:00) in curve order, never a primary or backup hour.
  const acceptableOf = (primary, backup) => (net?.acceptable_curve || []).map(hhmmss).filter((t) => !primary.includes(t) && !backup.some((x) => x.time === t)).map((time) => ({ time, source: 'research acceptable' }));
  const backups = (primary, first = []) => [...new Set([...first, ...researchBackup.map((t) => `r${t}`)])]
    .map((k) => (k[0] === 'r' ? { time: k.slice(1), source: 'research backup' } : { time: k.slice(1), source: 'Metricool backup' }))
    .filter((x, i, all) => !primary.includes(x.time) && all.findIndex((y) => y.time === x.time) === i);
  if (best && best.slots.length >= MIN_METRICOOL_SLOTS) {
    const list = [...new Set(best.slots.filter((x) => x.day === day).sort((x, y) => (y.score || 0) - (x.score || 0)).map((x) => hhmmss(x.time)))];
    if (list.length) {
      const times = list.slice(0, METRICOOL_PRIMARY);
      const backup = backups(times, list.slice(METRICOOL_PRIMARY).map((t) => `m${t}`));
      return { times, tz: best.timezone || '', source: 'Metricool best time', backup, acceptable: acceptableOf(times, backup) };
    }
  }
  const times = (net?.days?.[day] || []).map(hhmmss);
  const backup = backups(times);
  return { times, tz: net?.timezone || '', source: 'research default', backup, acceptable: acceptableOf(times, backup) };
}

// Time windows a run may ask for (--window), in the timezone of the times (Metricool's brand timezone / the table's).
// --start today: the next best slot after now plus this safety margin (user, 10/11/2026: no 1-hour rule).
export const START_TODAY_LEAD_MINUTES = 15;
export const WINDOWS = { morning: [8, 11], midday: [11, 14], afternoon: [14, 17], evening: [18, 21] };
// Next free posting time (date, time in the audience timezone, and which source chose it). window: only times inside
// [from, to) hours, best first; a day without data in the window takes the window's midpoint hour (rounded).
// leadMinutes: today's times must be at least this far ahead (--start today: START_TODAY_LEAD_MINUTES).
export function timePicker({ brandId, network, perDay, audienceTz, taken, allowToday, now, window = '', leadMinutes = 0, best = bestTimes(brandId), research = researchTimes() }) {
  const n = Math.max(1, perDay || 1);
  const win = window ? WINDOWS[window] : null;
  if (window && !win) throw new Error(`--window must be one of ${Object.keys(WINDOWS).join(', ')}.`);
  const byDate = {};
  for (const k of taken) (byDate[k.slice(0, 10)] ||= []).push(k.slice(11));
  // The timezone the times are in: Metricool's (brand timezone) or the research table's.
  const net = research.networks?.[String(network || '').toLowerCase()] || research.networks?.facebook;
  const srcTz = best && best.slots.length >= MIN_METRICOOL_SLOTS ? best.timezone : net?.timezone;
  const tz = srcTz && validTz(srcTz) ? srcTz : audienceTz;
  const inWin = (t) => { const h = minutes(t) / 60; return h >= win[0] && h < win[1]; };
  return () => {
    for (let d = allowToday ? 0 : 1; d < 400; d++) {
      const date = addDays(nowIn(tz, now).date, d);
      const cur = nowIn(tz, now);
      let { times, source, backup = [], acceptable = [] } = dayTimes(weekday(date), { best, research, network });
      const tag = win ? ' in window' : '';
      if (win) {
        times = times.filter(inWin); backup = backup.filter((x) => inWin(x.time)); acceptable = acceptable.filter((x) => inWin(x.time));
        if (!times.length && !backup.length && !acceptable.length) times = [`${String(Math.round((win[0] + win[1]) / 2)).padStart(2, '0')}:00:00`];
      }
      // Strict order, each list best first: primary, backup, acceptable hours 3 h apart; then backup and acceptable
      // hours 2 h apart; only then the next day.
      const primary = times.map((time) => ({ time, source }));
      // One post a day: ONLY the primary best times (Metricool's top slots / the research primary hours); backup and
      // acceptable hours are only for days that need more than one post (user, 10/11/2026). --start today: the next
      // primary slot at least leadMinutes away, else tomorrow's primary.
      // Today with --start today (leadMinutes): only primary slots too, whatever posts_per_day; later posts go to tomorrow.
      const tiers = (n === 1 || (d === 0 && leadMinutes > 0)) && primary.length ? [[primary, 180]] : [[primary, 180], [backup, 180], [acceptable, 180], [backup, 120], [acceptable, 120]];
      for (const [list, gap] of tiers) for (const x of list) {
        const t = x.time;
        if (d === 0 && minutes(t) < minutes(cur.time) + leadMinutes + (leadMinutes ? 0 : 1)) continue;
        const local = tz === audienceTz ? { date, time: t } : convertZoned(date, t, tz, audienceTz);
        const used = byDate[local.date] || [];
        if (used.length >= n) break;
        if (used.includes(local.time) || used.some((u) => Math.abs(minutes(u) - minutes(local.time)) < gap)) continue;
        (byDate[local.date] ||= []).push(local.time);
        taken.add(`${local.date} ${local.time}`);
        return { ...local, source: `${x.source}${tag}` };
      }
    }
    return null;
  };
}

// ----- shared planning (CSV export and Metricool MCP payload) -----
const list = (v) => (v === undefined || v === null || v === '' ? [] : [].concat(v)).map((x) => String(x).trim()).filter(Boolean);

function captionText(brand, post, langs, mode, separator) {
  const texts = [];
  for (const lang of langs) {
    const fileName = post.captions?.[lang];
    if (!fileName) throw new Error(`${post.id}: the catalog has no caption "${lang}".`);
    const st = post.caption_status?.[lang];
    if (st && st !== 'approved') throw new Error(`${post.id}: caption "${lang}" is not "approved" yet (caption_status ${st}).`);
    const file = path.join(postFolder(brand.id, post), fileName);
    if (!fs.existsSync(file)) throw new Error(`${post.id}: file ${file} does not exist.`);
    texts.push(cleanText(fs.readFileSync(file, 'utf8')).text);
  }
  return mode === 'one-post-bilingual' ? texts.join(separator) : texts[0];
}

// Networks of a post already scheduled on Metricool through MCP (catalog metricool.<network>.id, written by
// metricool-mcp.mjs record). A legacy Metricool draft (draft: true) does not count: it is sent again as a scheduled post.
// A post the tool made (writeback.mjs writes source "social-autopilot <draft id>"). Every other catalog entry belongs
// to the skill (made by hand in the skill): never planned, exported, scheduled or published by the tool.
export const toolMade = (p) => /^social-autopilot(\s|$)/.test(String(p?.source || ''));

export function sentNetworks(post) {
  const mc = post?.metricool;
  if (!mc || typeof mc !== 'object' || Array.isArray(mc)) return [];
  return Object.entries(mc).filter(([, r]) => r && typeof r === 'object' && r.id !== undefined && r.id !== null && String(r.id) !== '' && r.draft !== true).map(([n]) => n);
}

// Wall-clock date_time ("YYYY-MM-DDTHH:MM[:SS]", optional Z/offset) read in tz -> { date, time } in toTz.
export function wallIn(dateTime, tz, toTz) {
  const s = String(dateTime || '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m || !validDate(m[1])) return null;
  if (m[3]) { const d = new Date(s.replace(' ', 'T')); return Number.isNaN(d.getTime()) ? null : nowIn(toTz, d); }
  return tz && validTz(tz) ? convertZoned(m[1], m[2], tz, toTz) : { date: m[1], time: normTime(m[2]) };
}
// A post's own posting time in the audience timezone: legacy flat schedule { date, time } (audience time), or the
// standard's schedule.<network> { date_time, timezone } of the first enabled network that has one.
export function catalogSchedule(post, networkKeys, audienceTz) {
  const s = post?.schedule;
  if (!s || typeof s !== 'object') return null;
  if (s.date) return { date: String(s.date), time: normTime(s.time) };
  for (const n of networkKeys) {
    const r = s[n];
    if (r && typeof r === 'object' && r.date_time) { const w = wallIn(r.date_time, r.timezone || audienceTz, audienceTz); if (w) return w; }
  }
  return null;
}
// Time already taken by a post sent to Metricool (its publication in the record's timezone), in the audience timezone.
function sentTime(post, audienceTz) {
  for (const n of sentNetworks(post)) {
    const r = post.metricool[n];
    if (r.publication) { const w = wallIn(r.publication, r.timezone || audienceTz, audienceTz); if (w) return w; }
  }
  return null;
}

// Plans the approved posts of a brand: networks and posted languages from enabled channels (never review_langs), caption
// text, media, alt text and a posting time in the audience timezone (catalog schedule, --date/--time, cadence.slots or the
// automatic table). Posts already sent through MCP (metricool.<network>.id) are skipped and keep their time taken.
// Shared by metricool-csv.mjs export and metricool-mcp.mjs payload; nothing is written.
// The Metricool brand with this blogId must be the one mapped to this skill folder (its skill_id) -> else nothing is sent.
export function assertLinked(brand) {
  let list = [];
  try { list = metricoolBrands().brands || []; } catch {}
  const byBlog = brand.blog_id && list.find((b) => String(b.blog_id) === String(brand.blog_id));
  if (byBlog?.removed) throw new Error(`Metricool brand "${byBlog.name}" is no longer in the account: nothing is sent to it.`);
  if (byBlog && (byBlog.skill_id !== brand.id)) throw new Error(`Metricool brand "${byBlog.name}" is not linked to the skill ${brand.id} (the Metricool brand has a different skill_id): nothing is sent to Metricool.`);
}
// Approved posts of a brand that Publish approved can still send (not on Metricool yet, with media), oldest approved first.
// Same selection as planPosts without --posts; pipeline.mjs publish --limit N counts the stock with it across brands.
export function publishStock(brandId, { root = settings().skillsRoot } = {}) {
  const brand = findBrand(brandId, root);
  const keys = [...new Set((brand.social.channels || []).filter((c) => c.enabled).map((c) => String(c.network).toLowerCase()))];
  const when = (p) => String(p.approval?.date || p.approved || p.created || p.id);
  return (readPosts(brand.id).posts || [])
    .filter((p) => p.status === 'approved' && !keys.some((n) => sentNetworks(p).includes(n)) && (list(p.media_url).length || list(p.video_url).length))
    .sort((a, b) => when(a).localeCompare(when(b)))
    .map((p) => ({ brand: brand.id, id: p.id, when: when(p) }));
}

export function planPosts(args, { now = new Date(), root = settings().skillsRoot, brand = null } = {}) {
  brand = brand || findBrand(need(args, 'brand'), root);
  assertLinked(brand);
  const social = brand.social;
  const warnings = [], skipped = [];
  if (!brand.audience_timezone || !validTz(brand.audience_timezone)) throw new Error(`cadence.timezone "${brand.cadence_timezone}" is invalid.`);

  // Networks and languages from enabled channels.
  const channels = (social.channels || []).filter((c) => c.enabled);
  const unknown = channels.filter((c) => !NETWORKS[String(c.network).toLowerCase()]).map((c) => c.network);
  if (unknown.length) throw new Error(`Networks with no column in the Metricool template: ${unknown.join(', ')}.`);
  const networkKeys = [...new Set(channels.map((c) => canonNetwork(c.network)))];
  const networks = [...new Set(networkKeys.map((k) => NETWORKS[k]))];
  if (!networks.length) throw new Error(`${brand.id}: brand.json has no enabled channel.`);
  // Reviewer-only languages (language_policy.review_langs) are never posted: they are for the approver to read.
  const reviewOnly = reviewLanguages(social);
  const chanLangs = [...new Set(channels.flatMap((c) => [].concat(c.lang || [])))].filter((l) => !reviewOnly.includes(l));
  let mode = social.language_policy?.mode || 'single';
  let langs = chanLangs;
  if (args.lang && args.lang !== true) {
    langs = String(args.lang).split(',').map((s) => s.trim()).filter(Boolean); mode = langs.length > 1 ? 'one-post-bilingual' : 'single';
    const bad = langs.filter((l) => reviewOnly.includes(l));
    if (bad.length) throw new Error(`--lang ${bad.join(',')}: review-only language (language_policy.review_langs), never posted.`);
  }
  if (!langs.length) throw new Error(`${brand.id}: the channel declares no lang.`);
  if (mode === 'single') langs = langs.slice(0, 1);
  const separator = typeof social.metricool?.bilingual_separator === 'string' ? social.metricool.bilingual_separator : '\n\n';

  // Posts.
  // The tool's own register (workspace/posts/<brand>/catalog.json); skill catalogs are never read for posting.
  const all = readPosts(brand.id).posts || [];
  const isSent = (p) => networkKeys.some((n) => sentNetworks(p).includes(n));
  const sentReason = (p) => `already sent to Metricool (metricool.${sentNetworks(p).join('/')}.id)`;
  const wanted = args.posts && args.posts !== true ? String(args.posts).split(',').map((s) => s.trim()).filter(Boolean) : null;
  const problems = [];
  let posts;
  if (wanted) {
    posts = [];
    for (const id of wanted) {
      const p = all.find((x) => x.id === id);
      if (!p) problems.push(`${id}: not in the tool post catalog.`);
      else if (isSent(p)) skipped.push({ post: id, reason: sentReason(p) });
      else if (p.status !== 'approved') problems.push(`${id}: status "${p.status}", only approved posts are exported.`);
      else if (!list(p.media_url).length && !list(p.video_url).length) problems.push(`${id}: no media_url/video_url yet (run host-image.mjs publish).`);
      else posts.push(p);
    }
  } else {
    posts = all.filter((p) => p.status === 'approved');
    for (const p of posts.filter(isSent)) skipped.push({ post: p.id, reason: sentReason(p) });
    posts = posts.filter((p) => !isSent(p));
    for (const p of posts.filter((x) => !list(x.media_url).length && !list(x.video_url).length)) warnings.push(`${p.id}: skipped, no media_url/video_url yet.`);
    posts = posts.filter((p) => list(p.media_url).length || list(p.video_url).length);
    // --limit N (Publish approved): at most N posts of the brand this run, oldest approved first.
    const limit = Number(args.limit);
    if (args.limit !== undefined && args.limit !== true && !(Number.isInteger(limit) && limit > 0)) throw new Error('--limit must be a positive whole number.');
    if (limit > 0 && posts.length > limit) {
      const when = (p) => String(p.approval?.date || p.approved || p.created || p.id);
      const keep = new Set(posts.slice().sort((a, b) => when(a).localeCompare(when(b))).slice(0, limit).map((p) => p.id));
      for (const p of posts.filter((x) => !keep.has(x.id))) skipped.push({ post: p.id, reason: `over --limit ${limit} (next run)` });
      posts = posts.filter((p) => keep.has(p.id));
    }
  }
  for (const s of skipped) warnings.push(`${s.post}: skipped, ${s.reason}.`);
  if (problems.length) throw Object.assign(new Error(`Cannot export: ${problems.join(' ')}`), { problems });

  // Times: catalog schedule, --date/--time, else next cadence slot. Times of other posts (scheduled or sent) stay taken.
  const taken = new Set();
  for (const p of all) {
    const t = catalogSchedule(p, networkKeys, brand.audience_timezone) || sentTime(p, brand.audience_timezone);
    if (t && validDate(t.date) && validTime(t.time)) taken.add(`${t.date} ${t.time}`);
  }
  // Posting times: Metricool's best times, else the research table; posts_per_day a day. cadence.slots is ignored.
  // --window morning|midday|afternoon|evening and --start today|tomorrow (today: the next best time at least
  // START_TODAY_LEAD_MINUTES ahead, a small safety margin so the slot is not past when createScheduledPost is called).
  const start = args.start && args.start !== true ? String(args.start) : 'tomorrow';
  if (!['today', 'tomorrow'].includes(start)) throw new Error('--start must be today or tomorrow.');
  const nextSlot = timePicker({ brandId: brand.id, network: networks[0], perDay: postsPerDay(social.cadence), audienceTz: brand.audience_timezone, taken, allowToday: !!args['allow-today'] || start === 'today', leadMinutes: start === 'today' ? START_TODAY_LEAD_MINUTES : 0, window: args.window && args.window !== true ? String(args.window) : '', now });
  const override = args.date && args.date !== true ? { date: String(args.date), time: normTime(args.time === true ? '' : args.time || '') } : null;

  const items = [];
  for (const p of posts) {
    const own = catalogSchedule(p, networkKeys, brand.audience_timezone);
    let when = own ? { ...own, source: 'catalog schedule' } : null;
    if (!when && override) when = { ...override, source: '--date/--time' };
    if (!when) { const s = nextSlot(); if (s) when = s; }
    if (!when) { problems.push(`${p.id}: no posting time found (catalog schedule, best times, --date/--time).`); continue; }
    const planned = { date: when.date, time: when.time, timezone: brand.audience_timezone };
    const images = list(p.media_url), video = list(p.video_url);
    if (images.length && video.length) { problems.push(`${p.id}: has both media_url and video_url; Metricool does not mix images with video.`); continue; }
    const media = video.length ? video : images;
    if (media.length > MAX_MEDIA) { problems.push(`${p.id}: ${media.length} images, Metricool accepts at most ${MAX_MEDIA}.`); continue; }
    const alt = list(p.media_alt ?? p.image_alt);
    if (!alt.length) warnings.push(`${p.id}: no alt text yet (catalog media_alt).`);
    const texts = mode === 'separate-posts' ? langs.map((l) => ({ lang: l, text: captionText(brand, p, [l], 'single', separator) })) : [{ lang: langs.join('+'), text: captionText(brand, p, langs, mode, separator) }];
    items.push({ post: p, when, planned, media, video: video.length > 0, alt, texts, facebook_post_type: p.facebook_post_type || (video.length ? 'REEL' : 'POST') });
  }
  if (problems.length) throw Object.assign(new Error(`Cannot export: ${problems.join(' ')}`), { problems });
  return { brand, social, channels, networkKeys, networks, langs, mode, items, warnings, skipped };
}

export function buildExport(args, { now = new Date(), root = settings().skillsRoot } = {}) {
  if (args.draft) throw new Error('--draft was removed: the tool always schedules real posts.');
  const brand = findBrand(need(args, 'brand'), root);
  assertLinked(brand);
  const header = templateHeader();
  const warnings = [];
  if (!brand.enabled) warnings.push(`brand.json enabled: false (${brand.id}). The file is exported only, nothing is sent.`);
  if (!brand.brand_name) throw new Error(`No Metricool brand name: add brand.json metricool.brand_name for ${brand.id}.`);
  if (!brand.brand_name_configured) warnings.push(`Brand name "${brand.brand_name}" is taken from brief.md; the Metricool label may differ (e.g. "Dreamy Vows"). Add brand.json metricool.brand_name.`);
  if (!brand.timezone || !validTz(brand.timezone)) throw new Error(`Time zone "${brand.timezone}" is invalid (${brand.timezone_source}).`);
  if (!brand.audience_timezone || !validTz(brand.audience_timezone)) throw new Error(`cadence.timezone "${brand.cadence_timezone}" is invalid.`);
  if (!brand.timezone_configured) warnings.push(`The brand time zone in Metricool is unknown (add brand.json metricool.timezone or the brand in config/metricool-brands.json): assuming ${brand.timezone} (cadence.timezone), times are NOT converted. Metricool reads Date/Time in the brand time zone set in Metricool.`);
  const notes = [];
  if (brand.audience_timezone !== brand.timezone) notes.push(`Post times are converted automatically to the Metricool time zone: scheduled in ${brand.audience_timezone} (cadence.timezone, the audience), Date/Time written in ${brand.timezone} (${brand.timezone_source}). Simpler (optional): set the brand time zone in Metricool to ${brand.audience_timezone}.`);

  const plan = planPosts(args, { now, root, brand });
  warnings.push(...plan.warnings);
  if (!plan.items.length) throw new Error(`${brand.id}: no approved post with a media_url${plan.skipped.length ? ' that is not on Metricool yet' : ''}.`);
  const { networks } = plan;
  const rows = [], map = [];
  for (const it of plan.items) {
    const { when, planned, media, alt } = it;
    // when is planned in the audience timezone; Metricool reads Date/Time in the brand's Metricool timezone.
    const mcWhen = { ...(validDate(when.date) && validTime(when.time) ? convertZoned(when.date, when.time, brand.audience_timezone, brand.timezone) : { date: when.date, time: when.time }), timezone: brand.timezone };
    for (const t of it.texts) {
      const r = Object.fromEntries(header.map((h) => [h, '']));
      r.Text = t.text; r.Date = mcWhen.date; r.Time = mcWhen.time; r.Draft = 'false';
      for (const col of networks) r[col] = 'true';
      for (const col of AI_LABEL_COLUMNS) r[col] = 'false';
      media.forEach((m, k) => { r[pics(k + 1)] = m; if (alt[k]) r[alts(k + 1)] = alt[k]; });
      if (it.video && it.post.video_thumbnail_url) r['Video Thumbnail Url'] = String(it.post.video_thumbnail_url);
      if (networks.includes('Facebook')) r['Facebook Post Type'] = it.facebook_post_type;
      if (networks.includes('Instagram')) r['Instagram Post Type'] = it.video ? 'REEL' : 'POST';
      r['Brand name'] = brand.brand_name;
      rows.push(r);
      map.push({ post: it.post.id, lang: t.lang, date: mcWhen.date, time: mcWhen.time, time_source: when.source, planned, metricool: mcWhen, time_note: describeTimes(planned, mcWhen), media: media.length });
    }
  }
  warnings.push('CSV route: Metricool does NOT copy external images to its own server (saveExternalMediaFiles false): the image files on the image repo must stay until the post is published. Do not remove files (host-image.mjs remove) before the post time.');
  return { brand, header, rows, map, networks, langs: plan.langs, mode: plan.mode, warnings, notes };
}

// ----- export -----
async function runExport(args) {
  const outFile = path.resolve(need(args, 'out'));
  const root = settings().skillsRoot;
  if (outFile === path.resolve(root) || inside(root, outFile)) throw new Error(`--out must not be inside the brand folder (${root}).`);
  const now = new Date();
  const x = buildExport(args, { now, root });
  const v = validateRows(x.rows, { brands: allBrands(root), brand: x.brand, allowToday: !!args['allow-today'], now });
  const checks = args['check-urls'] ? await checkMedia(x.rows, v.errors) : undefined;
  const warnings = [...x.warnings, ...v.warnings];
  if (v.errors.length) return fail(`Invalid file, ${outFile} NOT written: ${v.errors.length} errors.`, { errors: v.errors, posts: x.map, warnings, url_checks: checks });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, toMetricoolCsv(x.header, x.rows), 'utf8');
  out({
    file: outFile, brand: x.brand.id, brand_name: x.brand.brand_name, brand_name_source: x.brand.brand_name_source,
    timezone: x.brand.timezone, timezone_source: x.brand.timezone_source, audience_timezone: x.brand.audience_timezone, notes: x.notes, draft: false, networks: x.networks,
    languages: x.langs, language_mode: x.mode, rows: x.rows.length, posts: x.map, columns: x.header.length,
    url_checks: checks, warnings,
    next: 'Check with: node scripts/metricool-csv.mjs validate <file> --check-urls. The tool does not import; the user imports in Metricool (Calendar > ⋮ > Import CSV) and must NOT press Import if the preview still shows error rows.',
  });
}

export async function validateFile(file, { brandId = '', allowToday = false, checkUrls = false, now = new Date(), root = settings().skillsRoot } = {}) {
  if (!fs.existsSync(file)) throw new Error(`File ${file} does not exist`);
  const raw = fs.readFileSync(file, 'utf8');
  const warnings = [], errors = [];
  if (raw.charCodeAt(0) === 0xfeff) warnings.push('The file has a BOM; the Metricool template has none.');
  if (raw.includes('�')) errors.push({ row: 0, field: 'file', error: 'contains U+FFFD: the file is not valid UTF-8' });
  const records = parseCsv(raw);
  const header = templateHeader();
  const got = records[0] || [];
  if (got.length !== header.length || got.some((h, i) => h !== header[i])) {
    const i = header.findIndex((h, k) => got[k] !== h);
    errors.push({ row: 1, field: 'header', error: `Header differs from the template (${got.length}/${header.length} columns); first difference at column ${i + 1}: "${got[i] ?? ''}" instead of "${header[i] ?? ''}"` });
    return { file, rows: Math.max(0, records.length - 1), errors, warnings };
  }
  const rows = [];
  records.slice(1).forEach((rec, i) => {
    if (rec.length !== header.length) errors.push({ row: i + 2, field: 'row', error: `${rec.length} columns, expected ${header.length}` });
    rows.push(Object.fromEntries(header.map((h, k) => [h, rec[k] ?? ''])));
  });
  if (!rows.length) errors.push({ row: 0, field: 'file', error: 'no post rows' });
  const brands = allBrands(root);
  const brand = brandId ? findBrand(brandId, root) : null;
  const v = validateRows(rows, { brands, brand, allowToday, now });
  errors.push(...v.errors); warnings.push(...v.warnings);
  const checks = checkUrls ? await checkMedia(rows, errors) : undefined;
  errors.sort((a, b) => a.row - b.row);
  return { file, rows: rows.length, brands: [...new Set(rows.map((r) => r['Brand name']))], times: v.times, errors, warnings, url_checks: checks };
}

async function runValidate(args) {
  const file = args._[1] || (args.file !== true && args.file);
  if (!file) throw new Error('Missing file path: validate <file.csv>');
  const r = await validateFile(path.resolve(String(file)), { brandId: args.brand && args.brand !== true ? String(args.brand) : '', allowToday: !!args['allow-today'], checkUrls: !!args['check-urls'] });
  if (r.errors.length) return fail(`${r.errors.length} errors in ${r.file}. Metricool would import ALL rows as drafts and wrong dates as "today, current time": fix everything before importing.`, r);
  out({ ...r, valid: true });
}

if (isMain(import.meta.url)) main(async () => {
  const args = parseArgs();
  const cmd = args._[0];
  if (cmd === 'export') {
    try { await runExport(args); } catch (e) { fail(e.message, e.problems ? { problems: e.problems } : {}); }
  } else if (cmd === 'validate') await runValidate(args);
  else fail('Usage: export --brand <id> [--posts POST-01,POST-02] [--lang en] [--date YYYY-MM-DD --time HH:MM] --out <file> | validate <file> [--brand <id>] [--allow-today] [--check-urls]');
});
