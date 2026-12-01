// Metricool MCP route (Starter plan has no REST API): this script never talks to Metricool. It prepares the exact
// arguments the AGENT passes to its Metricool MCP tool createScheduledPost (any agent: Claude, ChatGPT, Codex), records what Metricool
// answered into the tool's post register (workspace/posts/<brand>/catalog.json, scripts/posts.mjs), and lists sent posts so the agent can reconcile them with getScheduledPosts.
//   node scripts/metricool-mcp.mjs payload --brand <id> [--posts POST-01,POST-02] [--lang en]
//          [--date YYYY-MM-DD --time HH:MM] [--allow-today] [--limit N] [--window morning|midday|afternoon|evening] [--start today|tomorrow]
//        --limit N: at most N approved posts of the brand (oldest approved first); --window: only times in that window of
//        the day (best first; no data = its midpoint hour); --start today: the next best time from now (15 min safety margin).
//        Times are computed when payload runs: run it right before sending; an item past its send_before is not sent,
//        run payload again (it moves to the next slot).
//   node scripts/metricool-mcp.mjs record --brand <id> --post POST-xx --id <id> --uuid <uuid> --planner-url <url>
//          --publication <YYYY-MM-DDTHH:MM[:SS]> --tz <timezone> [--networks facebook]
//        A post holds ONE live Metricool id: a different id is refused while it has a scheduled/published one (no double
//        send); only posts.mjs unsend (the id goes to metricool_history) frees it for a fresh send.
//   node scripts/metricool-mcp.mjs status --brand <id>
// payload: one item per approved post with media_url/video_url and no metricool.<network>.id yet. Posting times come from
// the shared planner of metricool-csv.mjs (catalog schedule, --date/--time, cadence.slots or automatic times), planned in
// the audience timezone (cadence.timezone). publicationDate carries that timezone, so Metricool converts it itself (no
// manual conversion as in the CSV route). Always a REAL scheduled post (draft:false, autoPublish at the brand's slot time;
// user, 09/11/2026: the tool never makes Metricool drafts). A post recorded earlier as a Metricool draft (legacy) is
// sent again as a scheduled post. A post whose delivery check (posts.mjs checkPost) fails is blocked, the others go.
// The output is plain JSON for any agent's Metricool tool (Claude connector, ChatGPT connector, Codex MCP server).
// Text = posted languages only (never language_policy.review_langs), never any AI label. Media must be public https links
// (MCP copies them to static.metricool.com). A brand gets posts only when it is linked to a usable skill; a brand gone from
// the account (removed in workspace/metricool-brands.json) is never a target.
//   node scripts/metricool-mcp.mjs sync-brands --from <file with the getBrandSettings JSON>   (first step of every run)
//   node scripts/metricool-mcp.mjs sync-times  --brand <id> --from <file with the getBestTimeToPostByNetwork JSON> [--network facebook]
//        (before scheduling: the posting times come from Metricool's best times; no hand-set times)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main, out, fail, isMain, parseArgs, need, settings, readJson, writeJson, withLock, today, stamp, aiLabelHits, hasHidden, metricoolBrands, removedBlog, syncMetricoolBrands, listDrafts } from './lib.mjs';
import { postsCatalogFile, readPosts, checkPost as checkRegisterPost } from './posts.mjs';
import { POST_NETWORKS, evalNetwork, channelConfig, canonNetwork, specOf } from './networks.mjs';
import { timesFile, planPosts, findBrand, sentNetworks, toolMade, wallIn, zonedToInstant, nowIn, validDate, validTime, TEXT_LIMITS, NETWORKS, WEBP_URL } from './metricool-csv.mjs';

// Networks whose createScheduledPost shape is known (facebookData / instagramData / linkedinData). Others: use the CSV route.
export const MCP_NETWORKS = POST_NETWORKS; // the capability table: scripts/networks.mjs
const normTime = (t) => (/^\d{2}:\d{2}$/.test(t) ? `${t}:00` : t);

// "+07:00" style offset of tz at wall clock date + time.
export function offsetOf(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number), [h, mi, se] = normTime(time).split(':').map(Number);
  const min = Math.round((Date.UTC(y, mo - 1, d, h, mi, se) - zonedToInstant(date, normTime(time), tz).getTime()) / 60000);
  const a = Math.abs(min);
  return `${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
export const isoWithOffset = (date, time, tz) => `${date}T${normTime(time)}${offsetOf(date, time, tz)}`;

// The brand's Metricool blogId, refusing a blog gone from the account and any blog that belongs to another brand.
export function targetBlog(brand) {
  const blog = brand.blog_id;
  if (!blog) throw new Error(`${brand.id}: no Metricool blogId yet (brand.json metricool.blog_id or config/metricool-brands.json).`);
  const gone = removedBlog(blog);
  if (gone) throw new Error(`blogId ${blog} ("${gone.name}") is no longer in the Metricool account: nothing is sent to it.`);
  let owners = [];
  try { owners = (metricoolBrands().brands || []).filter((b) => String(b.blog_id) === blog); } catch {}
  const other = owners.find((b) => b.skill_id !== brand.id);
  if (other) throw new Error(`blogId ${blog} belongs to the Metricool brand "${other.name}" (skill_id ${other.skill_id ?? 'null'}), not ${brand.id}.`);
  return blog;
}

function payloadItems(args, { now = new Date(), root = settings().skillsRoot } = {}) {
  const brand = findBrand(need(args, 'brand'), root);
  if (!brand.enabled) throw new Error(`brand.json enabled: false (${brand.id}): nothing is sent to Metricool.`);
  if (args.draft || args.schedule) throw new Error('--draft/--schedule were removed: the tool always schedules real posts at the brand\'s slot time.');
  const blogId = targetBlog(brand);
  const draft = false;
  const plan = planPosts(args, { now, root, brand });
  const tz = brand.audience_timezone;
  // Enabled channels of a network the tool cannot send yet are left out (with a warning); the others still go.
  const netKeys = [...new Set(plan.networkKeys.map(canonNetwork))].filter((n) => MCP_NETWORKS.includes(n));
  const notYet = [...new Set(plan.networkKeys.map(canonNetwork))].filter((n) => !MCP_NETWORKS.includes(n));
  if (!netKeys.length) throw new Error(`The MCP route does not support the network ${notYet.join(', ')} (only ${MCP_NETWORKS.join(', ')}); use metricool-csv.mjs.`);
  if (plan.mode === 'separate-posts') throw new Error('language_policy.mode separate-posts is not supported through MCP (one id per post); use metricool-csv.mjs.');
  const problems = [], items = [], warnings = notYet.map((n) => `skipped ${n}: not supported yet by the tool`);
  const cur = nowIn(tz, now);
  for (const it of plan.items) {
    const p = it.post, { date, time } = it.when;
    if (!validDate(date) || !validTime(time)) { problems.push(`${p.id}: time "${date} ${time}" is invalid.`); continue; }
    if (date < cur.date || (date === cur.date && (!(args['allow-today'] || args.start === 'today') || time <= cur.time))) { problems.push(`${p.id}: ${date} ${time} ${tz} is in the past or today (today ${cur.date} ${cur.time}); only tomorrow onwards (--allow-today for a time later than now).`); continue; }
    // The register's delivery check must pass (posts.mjs checkPost).
    const cp = checkPost(brand, p.id);
    if (cp?.errors) { problems.push(`${p.id}: post check reported ${cp.errors} errors (${cp.results[0].errors.join('; ')}).`); continue; }
    const text = it.texts[0].text;
    if (!text.trim()) { problems.push(`${p.id}: caption is empty.`); continue; }
    const ai = aiLabelHits(text);
    if (ai.length) { problems.push(`${p.id}: caption has an AI label (${ai.join(', ')}); never label posts as AI when posting.`); continue; }
    if (hasHidden(text)) { problems.push(`${p.id}: caption has hidden characters.`); continue; }
    const badMedia = it.media.filter((m) => { try { return new URL(m).protocol !== 'https:' || WEBP_URL.test(m); } catch { return true; } });
    if (badMedia.length) { problems.push(`${p.id}: media must be non-WebP https links: ${badMedia.join(', ')}.`); continue; }
    // One post, one time, but each network only gets the post when the post fits it (media type, text limit, required settings);
    // a network that does not fit is skipped with a warning and the others are still sent.
    const nets = [], datas = {}, skips = [];
    for (const n of netKeys) {
      const ch = plan.channels.find((c) => canonNetwork(c.network) === n);
      const r = evalNetwork(n, { text, media: it.media, video: it.video, lang: it.texts[0].lang, config: channelConfig(ch), facebookType: it.facebook_post_type });
      if (r.ok) { nets.push(n); datas[n] = r.data; } else skips.push(`${p.id}: ${r.reason}`);
    }
    if (!nets.length) { problems.push(`${p.id}: no network can take this post (${skips.map((x) => x.slice(p.id.length + 2)).join('; ')}).`); continue; }
    warnings.push(...skips);
    const info = {
      autoPublish: true,
      descendants: [],
      draft,
      firstCommentText: '',
      hasNotReadNotes: false,
      media: it.media,
      mediaAltText: it.media.map((_, k) => it.alt[k] || ''),
      providers: nets.map((n) => ({ network: specOf(n).metricool })),
      publicationDate: { dateTime: `${date}T${time}`, timezone: tz },
      shortener: false,
      smartLinkData: { ids: [] },
      text,
    };
    for (const n of nets) info[specOf(n).data] = datas[n];
    const pre = `node scripts/metricool-mcp.mjs precheck --brand ${brand.id} --post ${p.id}`;
    const rec = ['node scripts/metricool-mcp.mjs record', `--brand ${brand.id}`, `--post ${p.id}`, '--id "<id>"', '--uuid "<uuid>"', '--planner-url "<plannerUrl>"', '--publication "<publicationDate.dateTime>"', '--tz "<publicationDate.timezone>"', `--time-source "${it.when.source || ''}"`, ...(nets.length === netKeys.length ? [] : [`--networks ${nets.join(',')}`])].join(' '); // only the networks actually sent are recorded
    items.push({
      post: p.id, lang: it.texts[0].lang, networks: nets, skipped_networks: skips, draft, time_source: it.when.source, planned: it.planned,
      tool: 'createScheduledPost',
      args: { blogId, date: isoWithOffset(date, time, tz), info: JSON.stringify(info) },
      // Send before this moment (the slot itself); later, run payload again for the next slot.
      send_before: isoWithOffset(date, time, tz),
      precheck: pre,
      record: rec,
    });
  }
  // Never twice: no item for a post that is not approved or already has a live (scheduled/published) Metricool id.
  const regs = Object.fromEntries((readPosts(brand.id).posts || []).map((p) => [p.id, p]));
  const twice = items.filter((i) => { const p = regs[i.post]; return !p || p.status !== 'approved' || sentNetworks(p).length; });
  if (twice.length) throw new Error(`Refused: ${twice.map((i) => i.post).join(', ')} already on Metricool or not approved; a post is never sent twice.`);
  // A post that fails a check is blocked (listed with the reason); the others still go. Only when nothing is left is it an error.
  if (problems.length && !items.length) throw Object.assign(new Error(`Cannot build the payload: ${problems.join(' ')}`), { problems });
  return { brand, blogId, draft, plan, items, blocked: problems, warnings };
}

function runPayload(args) {
  const x = payloadItems(args);
  out({
    brand: x.brand.id, blog_id: x.blogId, metricool_brand: x.brand.brand_name, audience_timezone: x.brand.audience_timezone, draft: x.draft,
    languages: x.plan.langs, networks: x.plan.networkKeys, items: x.items, blocked: x.blocked, skipped: x.plan.skipped, warnings: [...x.plan.warnings, ...x.warnings],
    next: x.items.length
      ? 'Gửi ngay (giờ tính lúc chạy payload). Với từng item: nếu bây giờ đã quá send_before thì KHÔNG gửi item đó, chạy lại payload (giờ chuyển sang slot kế); còn lại gọi tool MCP Metricool createScheduledPost với đúng args (blogId, date, info; không sửa info), rồi chạy lệnh record với id, uuid, plannerUrl, publicationDate.dateTime, publicationDate.timezone Metricool trả về. Không bao giờ dùng blogId khác args.blogId.'
      : 'No post to send.',
  });
}


// ----- record -----
const isUrl = (v) => { try { return new URL(v).protocol === 'https:'; } catch { return false; } };
// Delivery check of a register post (posts.mjs checkPost; the skill is never run on the tool's posts).
const checkPost = (brand, postId) => checkRegisterPost(brand, postId);

// Run IMMEDIATELY before createScheduledPost of a post: publish.json can be stale (an earlier attempt may have sent the post already).
// ok:true = the post is approved and has no live Metricool id: send it. Otherwise it throws: do NOT send (a post is never sent twice).
export function precheck(args) {
  const brand = findBrand(need(args, 'brand'), settings().skillsRoot);
  const postId = need(args, 'post');
  const entry = (readJson(postsCatalogFile(brand.id), { posts: [] }).posts || []).find((p) => p.id === postId);
  if (!entry) throw new Error(`DO NOT SEND: ${postId} is not in the catalog of ${brand.id}.`);
  if (entry.status !== 'approved') throw new Error(`DO NOT SEND: ${postId} is "${entry.status}", only approved posts are sent (publish.json is stale: re-run the payload step).`);
  const mc = entry.metricool && typeof entry.metricool === 'object' && !Array.isArray(entry.metricool) ? entry.metricool : {};
  const live = Object.entries(mc).filter(([, r]) => r && r.id && r.draft !== true);
  if (live.length) throw new Error(`DO NOT SEND: ${postId} is already on Metricool (${live.map(([n, r]) => `${n} id ${r.id}`).join(', ')}); publish.json is stale. A post is never sent twice.`);
  // Sending lock: precheck marks the post as being sent; a second precheck within 15 minutes is refused (the first send may have
  // reached Metricool without its record). record clears the lock. After 15 minutes a failed send can be retried.
  const catalogFile = postsCatalogFile(brand.id);
  const lockMs = 15 * 60 * 1000;
  withLock(catalogFile, () => {
    const cat = readJson(catalogFile, { posts: [] });
    const e = (cat.posts || []).find((p) => p.id === postId);
    const at = e?.metricool_sending?.at ? Date.parse(e.metricool_sending.at) : 0;
    if (at && Date.now() - at < lockMs) throw new Error(`DO NOT SEND: ${postId} was already prechecked for sending at ${e.metricool_sending.at} (less than 15 minutes ago); it may already be on Metricool. Check getScheduledPosts for its text before anything else.`);
    e.metricool_sending = { at: new Date().toISOString() };
    writeJson(catalogFile, cat);
  });
  return { ok: true, post: postId, note: 'approved and not on Metricool yet: send it now (once), then run its record command.' };
}

// After sending: find duplicates in a saved getScheduledPosts answer (same text + same publication time): keep the EARLIEST created, list the rest.
//   node scripts/metricool-mcp.mjs dupes --file <getScheduledPosts json file>
export function dupes(args) {
  const raw = fs.readFileSync(need(args, 'file'), 'utf8');
  const j = JSON.parse(raw.slice(raw.search(/[\[{]/)));
  const arr = Array.isArray(j) ? j : j.data || Object.values(j).find(Array.isArray) || [];
  const groups = new Map();
  for (const p of arr) {
    const key = String(p.text || '').replace(/\s+/g, ' ').trim() + '|' + (p.publicationDate?.dateTime || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id: p.id, uuid: p.uuid, created: p.creationDate?.dateTime || '', when: p.publicationDate?.dateTime || '', text: String(p.text || '').slice(0, 50) });
  }
  const dup = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => String(a.created).localeCompare(String(b.created)));
    dup.push({ keep: g[0], delete: g.slice(1) });
  }
  return { ok: true, posts: arr.length, duplicate_groups: dup.length, to_delete: dup.reduce((n, d) => n + d.delete.length, 0), groups: dup, note: dup.length ? 'Duplicates on Metricool: report their ids to the user, never send anything else; the user (or the Delete button in Metricool) removes them.' : 'No duplicates.' };
}

export function record(args, { root = settings().skillsRoot, now = new Date() } = {}) {
  const brand = findBrand(need(args, 'brand'), root);
  const blogId = targetBlog(brand);
  const postId = need(args, 'post');
  const id = need(args, 'id').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`--id "${id}" is invalid (the id Metricool returned, e.g. 421362711).`);
  const uuid = args.uuid && args.uuid !== true ? String(args.uuid).trim() : '';
  const planner = args['planner-url'] && args['planner-url'] !== true ? String(args['planner-url']).trim() : '';
  if (planner && !isUrl(planner)) throw new Error(`--planner-url "${planner}" must be an https link.`);
  const tz = need(args, 'tz').trim();
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new Error(`--tz "${tz}" is not a valid time zone.`); }
  const pub = need(args, 'publication').trim();
  const w = wallIn(pub, tz, tz);
  if (!w) throw new Error(`--publication "${pub}" must be YYYY-MM-DDTHH:MM[:SS].`);
  const publication = `${w.date}T${w.time}`;
  if (args.draft) throw new Error('--draft was removed: the tool always records real scheduled posts.');
  const draft = false;
  // Which source chose the time ("Metricool best time" / "research default" / "catalog schedule"), shown in the app and the log.
  const timeSource = args['time-source'] && args['time-source'] !== true ? String(args['time-source']).trim().slice(0, 60) : '';
  const channels = (brand.social.channels || []).filter((c) => c.enabled).map((c) => canonNetwork(c.network)).filter((n) => MCP_NETWORKS.includes(n));
  const networks = args.networks && args.networks !== true ? String(args.networks).split(',').map((s) => canonNetwork(s)).filter(Boolean) : [...new Set(channels)];
  const bad = networks.filter((n) => !MCP_NETWORKS.includes(n));
  if (!networks.length || bad.length) throw new Error(`--networks: only ${MCP_NETWORKS.join(', ')} (${bad.join(', ') || 'empty'}).`);
  const catalogFile = postsCatalogFile(brand.id);
  const result = withLock(catalogFile, () => {
    const catalog = readJson(catalogFile, { posts: [] });
    const entry = (catalog.posts || []).find((p) => p.id === postId);
    if (!entry) throw new Error(`The post catalog of ${brand.id} (workspace/posts/${brand.id}/catalog.json) does not have ${postId}.`);
    if (!toolMade(entry)) throw new Error(`${postId} is a skill-owned post (not made by the tool): the tool writes nothing for it.`);
    if (!['approved', 'scheduled'].includes(entry.status)) throw new Error(`${postId}: status "${entry.status}", only approved/scheduled posts can be recorded.`);
    if ((entry.metricool_history || []).some((x) => String(x.id) === id)) throw new Error(`${postId}: Metricool id ${id} was unsent (metricool_history); it is never recorded again. Send the post fresh (payload).`);
    const mc = entry.metricool && typeof entry.metricool === 'object' && !Array.isArray(entry.metricool) ? entry.metricool : {};
    if (entry.status === 'published') throw new Error(`${postId}: already published; nothing is recorded again.`);
    // One live Metricool id per post (any network): a second, different id means the post would be on Metricool twice.
    // A legacy Metricool draft of this post is replaced by the scheduled post (the draft stays in Metricool; delete it there).
    const live = Object.entries(mc).filter(([, r]) => r && r.id && r.draft !== true && String(r.id) !== id);
    if (live.length) throw new Error(`${postId}: already on Metricool (${live.map(([n, r]) => `${n} id ${r.id}`).join(', ')}), not ${id}: a post is never sent twice. If it was pulled back in Metricool, run posts.mjs unsend first.`);
    delete entry.metricool_sending;
    const sentAt = stamp();
    for (const n of networks) {
      const old = mc[n] || {};
      const same = old.id && String(old.id) === id;
      mc[n] = { blog_id: blogId, id, uuid: (same && old.uuid) || uuid || '', planner_url: planner || (same ? old.planner_url : '') || '', publication, timezone: tz, draft, ...(timeSource ? { time_source: timeSource } : {}), ...(old.draft === true && !same ? { replaced_draft: String(old.id) } : {}), sent_at: old.id && String(old.id) === id && old.sent_at ? old.sent_at : sentAt, ...(old.id && String(old.id) === id ? { updated_at: sentAt } : {}) };
    }
    entry.metricool = mc;
    if (!draft) {
      const sched = entry.schedule && typeof entry.schedule === 'object' && !entry.schedule.date ? entry.schedule : {};
      for (const n of networks) sched[n] = { date_time: publication, timezone: tz };
      entry.schedule = sched;
      entry.status = 'scheduled';
    }
    catalog.updated = today(brand.audience_timezone, now);
    writeJson(catalogFile, catalog);
    return { status: entry.status, metricool: entry.metricool, schedule: entry.schedule };
  });
  return { brand: brand.id, post: postId, ...result, check_post: checkPost(brand, postId) };
}

// ----- best times (getBestTimeToPostByNetwork) -----
// Any JSON shape Metricool returns: a list (or { data | items | bestTimes | result: [...] }) of entries with a day
// (0-6 Sunday first, 1-7 Monday first when 7 appears, or a name) and an hour (0-23, or "HH:MM"), and a score
// (value / score / engagement / count). A matrix { monday: { "9": 12, ... } } works too.
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const dayOf = (v, mondayFirst) => {
  if (typeof v === 'string' && !/^\d+$/.test(v)) { const k = v.trim().slice(0, 3).toLowerCase(); return DAY_NAMES.includes(k) ? k : ''; }
  const n = Number(v);
  if (!Number.isInteger(n)) return '';
  return mondayFirst ? DAY_NAMES[n % 7] : DAY_NAMES[n] || '';
};
const hourOf = (v) => { const m = String(v ?? '').match(/^(\d{1,2})(?::(\d{2}))?/); if (!m) return ''; const h = Number(m[1]); return h < 24 ? `${String(h).padStart(2, '0')}:${m[2] || '00'}` : ''; };
export function parseBestTimes(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const list = Array.isArray(data) ? data : [data?.data, data?.items, data?.bestTimes, data?.result, data?.data?.items].find(Array.isArray);
  const slots = [];
  if (list) {
    const mondayFirst = list.some((e) => Number(e?.day ?? e?.dayOfWeek ?? e?.weekday) === 7);
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      // Metricool's own shape: { dayOfWeek: 1 (Mon) .. 7 (Sun), bestTimesByHour: [{ hourOfDay, value }] }.
      if (Array.isArray(e.bestTimesByHour)) {
        const day = dayOf(e.dayOfWeek ?? e.day, true);
        for (const h of e.bestTimesByHour) { const time = hourOf(h?.hourOfDay ?? h?.hour); if (day && time) slots.push({ day, time, score: Number(h?.value ?? h?.score ?? 0) || 0 }); }
        continue;
      }
      const day = dayOf(e.day ?? e.dayOfWeek ?? e.weekday ?? e.dayName, mondayFirst), time = hourOf(e.hour ?? e.time ?? e.hourOfDay);
      const score = Number(e.value ?? e.score ?? e.engagement ?? e.count ?? e.interactions ?? 0) || 0;
      if (day && time) slots.push({ day, time, score });
    }
  } else if (data && typeof data === 'object') {
    for (const [d, hours] of Object.entries(data.data && typeof data.data === 'object' ? data.data : data)) {
      const day = dayOf(d, false);
      if (!day || !hours || typeof hours !== 'object') continue;
      for (const [h, v] of Object.entries(hours)) { const time = hourOf(h); if (time) slots.push({ day, time, score: Number(v) || 0 }); }
    }
  }
  return slots.sort((a, b) => b.score - a.score);
}
export function syncTimes(args) {
  const brand = findBrand(need(args, 'brand'));
  const slots = parseBestTimes(fs.readFileSync(need(args, 'from'), 'utf8'));
  if (!slots.length) throw new Error('No best times found in the getBestTimeToPostByNetwork answer.');
  let cfg = null;
  try { cfg = (metricoolBrands().brands || []).find((b) => b.skill_id === brand.id) || null; } catch {}
  const doc = { brand: brand.id, network: args.network && args.network !== true ? String(args.network) : 'facebook', timezone: cfg?.timezone || brand.timezone || '', updated_at: new Date().toISOString(), slots };
  writeJson(timesFile(brand.id), doc);
  return { brand: brand.id, file: timesFile(brand.id), timezone: doc.timezone, slots: slots.length, best: slots.slice(0, 5) };
}

// ----- status -----
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function status(args, { root = settings().skillsRoot } = {}) {
  const brand = findBrand(need(args, 'brand'), root);
  const catalog = readPosts(brand.id);
  const posts = [];
  const dates = [];
  let tz = '';
  for (const p of (catalog.posts || []).filter(toolMade)) { // only the tool's posts
    const nets = sentNetworks(p);
    if (!nets.length) continue;
    const networks = Object.fromEntries(nets.map((n) => [n, p.metricool[n]]));
    for (const r of Object.values(networks)) { if (r.publication) dates.push(String(r.publication).slice(0, 10)); tz = tz || r.timezone || ''; }
    const first = networks[nets[0]];
    const local = first.publication ? wallIn(first.publication, first.timezone, brand.audience_timezone) : null;
    posts.push({ post: p.id, catalog_status: p.status, published: p.status === 'published', networks, audience_time: local ? { ...local, timezone: brand.audience_timezone } : null });
  }
  dates.sort();
  // Posts a person sent back to review (finalize.mjs unapprove): their old Metricool ids are history, never matched again.
  const ignore = []; try { for (const p of catalog.posts || []) for (const h of p.metricool_history || []) if (h?.id) ignore.push(String(h.id)); } catch {}
  try { for (const d of listDrafts(brand.id)) for (const h of d.status?.reverted || []) for (const v of Object.values(h.metricool || {})) if (v?.id) ignore.push(String(v.id)); } catch {}
  const open = posts.filter((p) => !p.published);
  const query = open.length ? { tool: 'getScheduledPosts', brandId: brand.blog_id, fromDate: isoWithOffset(addDays(dates[0], -1), '00:00:00', tz || brand.timezone), toDate: isoWithOffset(addDays(dates.at(-1), 1), '23:59:59', tz || brand.timezone), timezone: tz || brand.timezone } : null;
  return {
    brand: brand.id, blog_id: brand.blog_id, posts, query, ignore_ids: [...new Set(ignore)],
    next: open.length
      ? 'Gọi getScheduledPosts với query, khớp theo id. PENDING: không làm gì. Bài còn metricool.<network>.draft true (nháp cũ): payload sẽ gửi lại thành bài hẹn giờ thật. ERROR: báo lỗi cho người dùng (id, plannerUrl, lý do). PUBLISHED: chạy node scripts/posts.mjs mark-published --brand <id> --post <POST> --date <yyyy-mm-dd theo audience_time> [--url <link bài>] --lang <ngôn ngữ đăng> (sổ bài của tool; không bao giờ ghi vào skill). Nháp cũ đã được người hẹn giờ trong Metricool (draft false, có giờ): chạy record lại với cùng --id. Bài có id trong ignore_ids (đã đưa về To review hoặc đã rút khỏi Metricool: posts.mjs unsend): bỏ qua, không record/mark-published.'
      : 'No post is waiting on Metricool.',
  };
}

if (isMain(import.meta.url)) main(async () => {
  const args = parseArgs();
  const cmd = args._[0];
  try {
    if (cmd === 'payload') runPayload(args);
    else if (cmd === 'record') out(record(args));
    else if (cmd === 'precheck') out(precheck(args));
    else if (cmd === 'dupes') out(dupes(args));
    else if (cmd === 'status') out(status(args));
    else if (cmd === 'sync-times') out(syncTimes(args));
    else if (cmd === 'sync-brands') {
      const file = need(args, 'from');
      const r = syncMetricoolBrands(fs.readFileSync(file, 'utf8'));
      try { const { mapMetricoolBrands } = await import('./skill-draft.mjs'); r.skills = mapMetricoolBrands(); } catch (e) { r.skills_error = e.message; } // every brand gets a skill folder (disabled until its first scan is accepted)
      out({ brands: r.brands.map(({ name, blog_id, skill_id, removed }) => ({ name, blog_id, skill_id, ...(removed ? { removed } : {}) })), added: r.added, removed: r.removed, skills: r.skills, updated_at: r.updated_at });
    }
    else fail('Usage: payload --brand <id> [--posts POST-01,...] | record --brand <id> --post POST-xx --id <id> --uuid <uuid> --planner-url <url> --publication <dateTime> --tz <tz> | status --brand <id> | sync-brands --from <file> | sync-times --brand <id> --from <file> [--network facebook]');
  } catch (e) { fail(e.message, e.problems ? { problems: e.problems } : {}); }
});
