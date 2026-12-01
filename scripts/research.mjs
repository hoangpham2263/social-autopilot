// Mode "Research only" (run on its own, e.g. weekly). ONE path: Claude opens the page or search URL with Playwright MCP in the
// user's signed-in Chrome, scrolls with normal Playwright MCP actions and decides when to stop; to read the data it runs the
// extract script of scripts/collect.mjs (platform adapters in scripts/platforms/; `next` prints the commands, the scroll wait,
// the target and the stop rules); Claude judges the images and fixes an adapter's SELECTORS when the extract misses posts
// (docs/research.md); this script opens the run, says what to collect next and
// where to stop, ingests what the agent saved into the brand's STORE (workspace/store/<brand>/, scripts/store.mjs) and
// reports. Order (user, 10/11/2026): (1) the brand's reference pages (brand.json research.sources[]: new posts not in
// the library yet); (2) when they are done and the run's target is not reached, DISCOVERY by the brand's keywords /
// hashtags (research.discovery), round-robin across its platforms, until the target is met or every query is done.
// Discovery follows ONLY the brand's skill config (research.discovery.enabled; its keywords, hashtags, platforms, max_per_platform): enabled runs
// after the picked sources, disabled does not run (the Run tab has no Discovery choice; --platforms / --keywords / --hashtags stay as CLI overrides). A run otherwise
// collects the sources the user picked (--source a,b; none given = every enabled source of the brand). There are no default links:
// the brand's sources are the user's own list (workspace/brands/<id>.json, Overview > Edit).
// The crawl is always SMART, decided per source from the crawl registry (store.mjs registryOf: status none|partial|complete):
// none -> crawl to the END of the page; partial -> continue (skip known posts, to the end), the resume cursor saved by the last
// session; complete -> only check the top and stop at the first known posts. --full / --backfill stay as internal CLI options.
// Only posts whose PRODUCT is a type the brand sells (research.discovery.product_fit) are stored; off-brand posts are
// logged (store rejected.json) with the reason. No ideas or drafts in this mode.
//   node scripts/research.mjs browser --brand <id> --state ok|fail [--note ..]   step 1.0: the agent's Playwright MCP check
//   node scripts/research.mjs start  --brand <id> [--source a,b|none] [--since YYYY-MM-DD] [--max-posts N] [--full | --backfill (internal)]
//        [--platforms a,b|none] [--keywords "k1,k2"] [--hashtags "t1,t2"]
//        --max-posts N = the brand's TARGET of new posts in this run: reference pages first (shared evenly by them), the
//        rest from discovery. --platforms: discovery platforms (default: every platform the skill enables; none = no
//        discovery); --keywords / --hashtags override the skill's lists for this run.
//   node scripts/research.mjs next   --brand <id>   what to collect next: a reference page (with its stop rule and share),
//        then a discovery query (platform, keyword/hashtag, search URL, folder, share), or done (target met / all done)
//   node scripts/research.mjs ingest --brand <id> --query <qid>   <run>/discovery/<qid>/raw.json { query, platform, posts[],
//        rejected[] } -> store (product_fit required; dedupe across platforms by link/post id, dHash, caption)
//   node scripts/research.mjs result --brand <id> --query <qid> --state done|limit|empty|blocked|partial [--note ..]
//        (blocked: the platform's other queries are skipped this run)
//        --max-posts N = at most N new posts for the BRAND in this run, shared evenly by its sources: each source gets
//        ceil(left / sources not yet ingested); a source that runs dry leaves its share to the next ones.
//        open (or reopen) today's crawl; writes <source>/known.json (posts already in the store) and each source's stop rule.
//        Default (smart, per source from the registry): complete -> only new posts on top (stop after 3 known in a row); none/partial ->
//        crawl to the end of the page, skipping known posts. --backfill: the OLDER posts not crawled yet (the
//        first crawl was cut by --max-posts/--since or stopped early): scroll fast past known posts without opening them,
//        collect once past the source's oldest_seen, until the end of the page / --since / --max-posts. A source whose
//        progress says reached_end is skipped by --backfill (nothing older left).
//   node scripts/research.mjs ingest --brand <id> [--source <sid>] [--date d] [--csv file]
//        <source>/raw.json + downloaded images -> store (U+034F/zero-width cleaned, duplicates across crawls dropped)
//   node scripts/research.mjs result --brand <id> --source <sid> --state end|known|since|limit|blocked|partial [--note ..]
//        how the crawl of a source ended (blocked needs --note; partial: --note optional)
//   node scripts/research.mjs report --brand <id> [--date d]   per source: new on top, backfilled older, reached_end,
//        whether older posts remain; sources done, sources blocked
//   node scripts/research.mjs clean  --in <file> [--out <file>]   strip U+034F / zero-width / NBSP from CSV or text
// The dated folder workspace/runs/<brand>/<date>/ stays as the crawl's log (run.json, known.json, raw.json, raw/,
// ingest.json). No run or post limits unless the user asks (--since / --max-posts); behaviour safety stays: Claude waits
// between scrolls (settings research.scroll_wait_seconds per platform) and stops at any login wall / checkpoint / captcha.
import fs from 'node:fs';
import path from 'node:path';
import { cleanScripts } from './collect-transfer.mjs';
import { main, out, isMain, parseArgs, need, settings, loadBrand, workspace, runDir, today, stamp, readJson, writeJson, withLock, cleanText, parseCsv, toCsv, latestRun, brandSources, inside, brandDiscovery, DISCOVERY_PLATFORMS, RETIRED_PLATFORMS } from './lib.mjs';
import { assertGate, unavailableLines, recordCheck, saveCheck, parseResult } from './chrome-check.mjs';
import { adapterStatus } from './platforms/index.mjs';
import { scrollWait, scrollHint, BROWSER_RULES } from './collect-pagemode.mjs';
import { addPosts, knownPosts, recordProgress, readProgress, readStore, counts, storeDir, logRejected, platformOf, registryOf, addPending, removePending, readPending } from './store.mjs';


const logFile = () => path.join(workspace, 'research-log.json');
const readLog = () => { const l = readJson(logFile(), {}); return { runs: l.runs || [], collected: l.collected || {} }; };
export const STATES = { end: 'scrolled to the end of the page', known: 'stopped at a post already in the store', since: 'reached the --since date', limit: 'reached the source share of --max-posts', blocked: 'blocked (checkpoint/captcha/login)', partial: 'stopped midway', skipped: 'not opened: --max-posts share used up (quota)' };

export const crawlMode = (mode = {}) => (mode.backfill ? 'backfill' : mode.full ? 'full' : 'new');
// The smart crawl of one source, decided from its registry status (never from a user selector):
//   complete -> top check ('top': stop at 3 known in a row); partial -> 'resume' (to the end, known posts skipped, from the saved cursor);
//   none -> 'full' (to the end of the page).
export const smartCrawl = (reg = {}) => (reg.status === 'complete' ? { crawl: 'top', mode: {} } : reg.status === 'partial' ? { crawl: 'resume', mode: { full: true } } : { crawl: 'full', mode: { full: true } });
// The mode the cursor and the stop rules use for one source of an open run: an explicit --full / --backfill of the run wins, else the source's own smart mode.
export const srcMode = (run, src) => ({ ...(run?.mode || {}), ...(run?.mode?.full || run?.mode?.backfill ? {} : (src?.mode || {})) });
// The label stored with the items: a resumed crawl brings the OLDER posts, so it counts as 'backfill' for the bounds of the source.
export const itemCrawlMode = (run, src) => (!run?.mode?.full && !run?.mode?.backfill && src?.crawl === 'resume' ? 'backfill' : crawlMode(srcMode(run, src)));
const seenText = (p) => (p ? [p.date || 'date unknown', p.post_id ? `id ${p.post_id}` : '', p.post_url || ''].filter(Boolean).join(', ') : 'unknown');

// Where the crawling agent stops on a source (docs/research.md, "Khi nào dừng").
// share: this source's part of the brand's --max-posts (start: the even split; ingest gives the exact remainder).
export function stopRule(mode, known, share = 0, crawl = '') {
  const rules = [];
  if (crawl === 'resume' && known.count) rules.push(`resume: this source is only partly collected (${known.count} posts in the Library, oldest ${seenText(known.oldest_seen)}): scroll on to the END of the page, skipping known posts without opening them (not a stop point), collect every post that is not in known.json; when the session time budget ends first, record result --state partial (the tool saves the resume cursor, the next run continues from it)`);
  else if (mode.backfill && known.count) rules.push(`backfill: scroll FAST past the posts already in known.json (do not open or download, only match link/id), start collecting once past the oldest post in the store (oldest_seen: ${seenText(known.oldest_seen)}); from there take every post not in the store, scroll to the end of the page`);
  else if (mode.full || !known.count) rules.push(known.count ? 'scroll to the end of the page (--full: do not stop at posts already in the store; those are still dropped on ingest)' : 'the store has no post of this source yet: scroll to the end of the page');
  else rules.push(`stop at 3 consecutive posts already in known.json (a pinned post at the top may be old: skip it, keep going); newest post in the store: ${known.newest_posted_date || 'date unknown'}`);
  if (mode.since) rules.push(`stop at posts published before ${mode.since}`);
  if (mode.max_posts) rules.push(`stop after ${share || mode.max_posts} new posts (this source share of at most ${mode.max_posts} new posts for the whole brand)`);
  return rules.join('; ');
}

// The brand's date is in its timezone (cadence.timezone), never UTC.
// Why --backfill skips a source ('' = crawl it): the page was already scrolled to the end once, or the oldest post
// in the store is already older than --since.
export function backfillSkip(mode, known, progress = {}) {
  if (!mode.backfill) return '';
  if (progress.reached_end) return 'already scrolled to the end of the page before (reached_end): no older posts';
  if (mode.since && known.oldest_seen?.date && known.oldest_seen.date < mode.since) return `the oldest post in the store (${known.oldest_seen.date}) is already before --since ${mode.since}`;
  return '';
}

// ----- discovery (research.discovery of the skill): queries, search URLs, what to do next -----
// Hashtag pages exist on these platforms; elsewhere only keywords are searched.
export const HASHTAG_PLATFORMS = ['instagram', 'facebook', 'pinterest'];
const enc = encodeURIComponent;
// The search (or hashtag) page the agent opens for a query.
export function searchUrl(platform, kind, term) {
  const t = String(term || '').trim(), tag = t.replace(/^#/, '');
  const U = {
    instagram: kind === 'hashtag' ? `https://www.instagram.com/explore/tags/${enc(tag.toLowerCase())}/` : `https://www.instagram.com/explore/search/keyword/?q=${enc(t)}`,
    pinterest: `https://www.pinterest.com/search/pins/?q=${enc(kind === 'hashtag' ? '#' + tag : t)}`,
    facebook: kind === 'hashtag' ? `https://www.facebook.com/hashtag/${enc(tag.toLowerCase())}` : `https://www.facebook.com/search/posts/?q=${enc(t)}`,
    etsy: `https://www.etsy.com/search?q=${enc(t)}`,
    houzz: `https://www.houzz.com/photos/query/${enc(t.toLowerCase().replace(/\s+/g, '-'))}`,
    google: `https://www.google.com/search?q=${enc(tag)}&udm=2&hl=en&gl=us`, // Google Images, US market; keywords only (no hashtag pages)
  };
  return U[platform] || '';
}
const slug = (x) => String(x).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'q';
// Every query of the run: per platform, keywords and hashtags interleaved (k1, h1, k2, h2, ...); hashtags only where the
// platform has hashtag pages. id = <platform>-<k|h>-<slug>.
export function discoveryQueries(platforms, keywords, hashtags) {
  const list = [];
  for (const p of platforms) {
    const ks = keywords.map((k) => ({ kind: 'keyword', term: k })), hs = HASHTAG_PLATFORMS.includes(p) ? hashtags.map((h) => ({ kind: 'hashtag', term: h.replace(/^#/, '') })) : [];
    const mixed = []; for (let i = 0; i < Math.max(ks.length, hs.length); i++) { if (ks[i]) mixed.push(ks[i]); if (hs[i]) mixed.push(hs[i]); }
    const ids = new Set();
    for (const q of mixed) {
      let id = `${p}-${q.kind === 'hashtag' ? 'h' : 'k'}-${slug(q.term)}`;
      for (let n = 2; ids.has(id); n++) id = `${p}-${q.kind === 'hashtag' ? 'h' : 'k'}-${slug(q.term)}-${n}`;
      ids.add(id);
      list.push({ id, platform: p, kind: q.kind, term: q.term, found_by: `${q.kind}:${q.term}`, url: searchUrl(p, q.kind, q.term), state: 'pending', kept: 0, rejected_off_brand: 0, duplicates: 0, note: '' });
    }
  }
  return list;
}
const listArg = (v) => (v === undefined || v === true ? null : String(v).split(',').map((x) => x.trim()).filter(Boolean));
// New posts of the run so far: reference pages + discovery.
// Posts this run added, MINUS the ones the filter step (store.mjs verdict) rejected afterwards: the run target is about posts KEPT in the
// Library, so after a filter pass `next` hands out more sources/queries until the kept count reaches the target (user rule 2026-11-21).
export const brandTotal = (run) => {
  const added = (run.sources || []).reduce((a, x) => a + (x.new || 0), 0) + (run.discovery?.queries || []).reduce((a, q) => a + (q.kept || 0), 0);
  let filtered = 0;
  try { filtered = readStore(run.brand).items.filter((i) => i.run === run.date && i.rejected_by === 'filter').length; } catch { /* no store yet */ }
  return Math.max(0, added - filtered);
};
// Per platform: kept, queries done/pending, blocked, capped (kept >= max_per_platform).
export function platformStats(d) {
  const per = {};
  for (const p of d?.platforms || []) per[p.id] = { id: p.id, notes: p.notes || '', queries: 0, done: 0, pending: 0, kept: 0, rejected_off_brand: 0, unjudged: 0, duplicates: 0, blocked: false, capped: false };
  for (const q of d?.queries || []) {
    const s = (per[q.platform] ||= { id: q.platform, notes: '', queries: 0, done: 0, pending: 0, kept: 0, rejected_off_brand: 0, unjudged: 0, duplicates: 0, blocked: false, capped: false });
    s.queries++; s.kept += q.kept || 0; s.rejected_off_brand += q.rejected_off_brand || 0; s.unjudged += q.unjudged || 0; s.duplicates += q.duplicates || 0;
    if (q.state === 'pending') s.pending++; else s.done++;
    if (q.state === 'blocked') s.blocked = true;
  }
  for (const s of Object.values(per)) s.capped = false; /* no per-platform cap: every fitting post is kept */
  return per;
}
// What the agent collects next: (1) a reference page without a result (its share of the target); (2) once every
// reference page is done and the target is not met: the next discovery query, round-robin across the platforms (the
// platform with the fewest queries done; not blocked, not capped); (3) done.
// The collector command of a step and the status of the platform's adapter (scripts/platforms/index.mjs).
export function collectInfo(brand, kind, id, platform, share = 0, url = '') {
  const a = adapterStatus(platform);
  const [lo, hi] = scrollWait(platform);
  const f = `--brand ${brand} --for-${kind} ${id}`;
  return { open: url, scroll: scrollHint(platform, lo, hi), scroll_wait_seconds: [lo, hi],
    script: `node scripts/collect.mjs script ${f}`, script_run: 'Once per session run install.js (node scripts/collect.mjs install; browser_run_code_unsafe + filename); then open the page (after install) and run the small file: it scrolls the page BY ITSELF (polite waits) and returns ONE result per round. That command WRITES the extract script to research.script_dir (~/.playwright-mcp/social-autopilot, the app must be running) and prints its path; run it with browser_run_code_unsafe using the filename parameter (never paste or copy it): the Node side of the script posts the result to the app and returns {saved:true,total,tag,bytes}; if it returns saved:false use the b64 it returns', from_page: `node scripts/collect.mjs from-page ${f}` /* no --b64: only when the script returned saved:false with a b64 */, target: share || 0,
    stop_rules: 'stop when: the script says crawl.stop end | known | blocked; NEVER stop for time (no per-source time budget by default; only an explicit research.source_minutes > 0 does, then result --state partial, resumable); a 429 / rate-limit page is NOT the end of a source: wait (back off 30-120 s, doubling) and retry the same page in this run, record blocked only after repeated failures; the target is reached; every post is already known (top check). A new or partial source is NOT stopped at known posts: it goes to the end of the page. crawl.stop time = only this round is over: run the same file again. Fallback: ' + FALLBACK,
    adapter: { platform, ...a } };
}
const doText = (brand, kind, id, extra, states) => `ONE path: once per session run install.js (node scripts/collect.mjs install); open the "open" URL with Playwright MCP (browser_navigate, after install); run the script command (it writes the file under research.script_dir and prints its path; the app must be running); run that file with ONE browser_run_code_unsafe call using the filename parameter, never paste or copy it. The script SCROLLS BY ITSELF (polite waits on the Node side, scrollBy, no bringToFront, no waitForFunction: it works in a background tab; crawl.stop "hidden" = Chrome loaded nothing more while the tab was in the background: result --state partial --note 'hidden tab', resumable) until it meets 3 known posts in a row (top check, only for a complete source), reaches the end of the page, uses its round time (about 24 s) or detects a block (login wall / captcha), then returns ONE result (its Node side posts it to the app and returns {saved:true,total,tag,bytes,crawl:{stop,...}}). Then run from_page with no --b64 (only if the script returned saved:false with a b64, pass it AS IS, never retype; it checks total + checksum + tag, skips known posts, downloads images, adds to raw.json, says stop or run again). crawl.stop "time" means only the ROUND is over: run the SAME file again (the page keeps its state; no new script command) and from_page again; stop on crawl.stop end | known | blocked or when from_page says stop${extra}; then node scripts/research.mjs ingest --brand ${brand} --${kind} ${id} and result --${kind} ${id} --state <${states}>. When the extract misses posts that are on the page, inspect the DOM, fix the adapter's SELECTORS (docs/research.md "Adapter") and run again. The per-source time budget is per SESSION and resumable: over it, record --state partial (the tool saves the resume cursor; the next run continues). ${BATCH_RULE} ${FALLBACK} ${BROWSER_RULES}`;
// Per-source time cap: next stamps issued_at the first time it issues a source/query; every later call prints elapsed and, over the limit, stop "time".
// 0 / unset = NO per-source time budget (a run never stops for time); a positive value is an explicit user opt-in.
export const sourceMinutes = (cfg = settings().research?.source_minutes) => (Number(cfg) > 0 ? Number(cfg) : 0);
export const TIME_NEXT = "over the session time budget of this source: record research.mjs result --state partial --note 'time limit' (nothing is lost: the registry saves a resume cursor and the next run continues from it), keep what you already have, and go to the next source";
export function timeInfo(issuedAt, now = Date.now(), limit = sourceMinutes()) {
  const t0 = Date.parse(issuedAt || '');
  if (!Number.isFinite(t0)) return {};
  const sec = Math.max(0, Math.round((now - t0) / 1000)), over = limit > 0 && sec >= limit * 60;
  return { ...(limit > 0 ? { time_limit_minutes: limit } : {}), started: issuedAt, elapsed: `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, '0')}s`, ...(over ? { stop: 'time', time_over: true, next: TIME_NEXT } : {}) };
}
const FALLBACK = "If the extract script errors, or still returns 0 posts / total_on_page 0 after two EXTRA extracts (scroll once more between them) on a page that visibly has posts, STOP using the script for that source: read the page yourself (Playwright MCP snapshot, a small browser_evaluate, or a screenshot), write the posts you see in the same small JSON the script returns ({platform, url, tiles:[{id, url, image_urls, caption, author, date_text}]}, no checksum) and pass it to collect.mjs from-page --json '<that>' (the tool downloads the images, skips known posts, writes raw.json; verified:false is expected); then the same loop (look at images, fit, counters, stop rules, time cap)." + " Facebook: open the page, scroll once with the scrollBy snippet BEFORE the first extract (the feed only renders after a real scroll); an empty first extract on a page that was NOT scrolled is expected, not a script failure, and does not count toward the two empty extracts of the fallback.";
// One rule text for every place that tells the agent how to judge (next, collect.mjs from-page / fit / pending, RUNBOOK, docs/research.md).
export const BATCH_RULE = "Judge in SMALL batches from ONE contact sheet: from-page downloads at most research.batch_size (default 16) new posts per call and writes ONE contact sheet (numbered tiles, about 256 px; review[].tile = the tile number); Read that sheet ONCE and decide product_fit for the whole batch; open a single review[].image only when one tile is unclear. Never Read every full-size image. A post you did not look at gets NO decision (leave it out of decisions.json): it stays pending and is never written as fit:false (fit refuses reasons like 'unreviewed' / 'not inspected' / 'budget'). Fit is per brand: judge against THIS brand's product_fit.types and brief.md only; never copy another brand's decisions, even for the same query and the same images (fit refuses reasons that cite another brand or run). Then fit, then from-page --next for the next batch (the rest waits in backlog.json, nothing is lost). Budget tight: finish the current batch (fit) -> ingest -> result -> store.mjs classify/verdict of the kept posts BEFORE starting a new query, and say in the report what is left (queued, pending_fit, unclassified).";
export const REFERENCE_RULE = `Every reference source gets its turn before discovery (${'`next`'} will not move to discovery while one has no result). Never skip a source to save output: skipping is allowed only with result --state blocked|partial|known|end and a reason. Login wall (Facebook or any site): result --state blocked --note "login wall", go on, and re-check that source ONCE at the end of this brand's run (Chrome may have been signed in meanwhile).`;
export function nextTask(run) {
  const target = run.mode?.max_posts || 0, total = brandTotal(run), left = target ? Math.max(0, target - total) : 0;
  const waiting = (run.sources || []).filter((x) => !x.result);
  // Platforms already behind a login wall / checkpoint in THIS run (a source or a query of it came back blocked): their other
  // sources and queries are skipped at once (no page opened again) and the run goes on with the other platforms until the target.
  const platOf = (x) => x.platform || platformOf({ source_url: x.url }) || '';
  const walled = new Set([...(run.sources || []).filter((x) => x.result?.state === 'blocked').map(platOf), ...((run.discovery?.queries || []).filter((q) => q.state === 'blocked').map((q) => q.platform))].filter(Boolean));
  if (waiting.length) {
    const src = waiting[0];
    if (target && !left) return { step: 'reference', source: src.id, share: 0, skip: true, total, target, do: `target reached: node scripts/research.mjs result --brand ${run.brand} --source ${src.id} --state skipped` };
    if (walled.has(platOf(src))) return { step: 'reference', source: src.id, share: 0, skip: true, total, target, do: `${platOf(src)} is behind a login wall in this run: do NOT open it again; run node scripts/research.mjs result --brand ${run.brand} --source ${src.id} --state blocked --note "login wall (${platOf(src)}, same run)" and then next (the other sources and platforms go on until the target).` };
    return { step: 'reference', source: src.id, name: src.name, platform: src.platform || platformOf({ source_url: src.url }) || '', url: src.url, what_to_take: src.what_to_take || '', dir: src.dir, raw_file: src.raw_file, downloads: src.downloads, known_file: src.known_file, crawl: src.crawl || '', registry: src.registry_before || null, stop_rule: src.stop_rule, share: target ? Math.ceil(left / waiting.length) : 0, total, target,
      found_by: 'reference page', ...collectInfo(run.brand, 'source', src.id, src.platform || platformOf({ source_url: src.url }) || '', target ? Math.ceil(left / waiting.length) : 0, src.url),
      ...timeInfo(src.issued_at, undefined, undefined), rule: REFERENCE_RULE, do: doText(run.brand, 'source', src.id, '', 'end|known|since|limit|blocked|partial') };
  }
  if (target && !left) return { step: 'done', reason: `target reached (${total}/${target})`, total, target };
  const d = run.discovery;
  if (!d?.queries?.length) return { step: 'done', reason: 'reference pages done; no discovery in this run', total, target };
  const per = platformStats(d);
  const cands = (d.platforms || []).map((p) => per[p.id]).filter((s) => s && s.pending && !s.blocked && !s.capped && !walled.has(s.id));
  if (!cands.length) return { step: 'done', reason: d.queries.some((q) => q.state === 'pending') ? 'every platform with queries left is blocked' : 'every discovery query is done', total, target };
  const pick = cands.reduce((a, b) => (b.done < a.done ? b : a));
  const q = d.queries.find((x) => x.platform === pick.id && x.state === 'pending');
  const share = target ? left : 0; // no per-platform cap: only what is left of the run target (0 = open)
  return { step: 'discovery', query: q.id, platform: q.platform, kind: q.kind, term: q.term, found_by: q.found_by, url: q.url, dir: q.dir, raw_file: q.raw_file, downloads: q.downloads, share, platform_notes: pick.notes, product_fit: d.product_fit, total, target, ...collectInfo(run.brand, 'query', q.id, q.platform, share, q.url),
    ...timeInfo(q.issued_at), do: doText(run.brand, 'query', q.id, `; LOOK at the batch's contact sheet and keep only posts whose product is one of THIS brand's product_fit.types (collect.mjs fit; from-page downloads one batch of research.batch_size posts per call, the rest waits for from-page --next${share ? `; target ${share} kept posts` : ''})`, 'done|limit|empty|blocked|partial') };
}

function start(args, s) {
  const brand = loadBrand(need(args, 'brand'));
  // Chrome check gate: only when research.chrome_check_required is true (default false = start behaves as before).
  const gate = assertGate(Date.now(), s.research?.chrome_check_required === true);
  const unav = gate.unavailable || {};
  const date = today(brand.timezone);
  const dir = runDir(brand.id, date);
  const runFile = path.join(dir, 'run.json');
  cleanScripts(); // extract scripts of earlier runs (research.script_dir)
  const only = args.source && args.source !== true ? String(args.source).split(',').map((x) => x.trim()).filter(Boolean) : [];
  const noRef = only.length === 1 && only[0] === 'none';
  const all = brandSources(brand.social);
  // Discovery follows the skill config: research.discovery.enabled (platforms, keywords, hashtags, max_per_platform); explicit CLI overrides only refine it.
  const askedPlatforms = listArg(args.platforms);
  const disc = brandDiscovery(brand.social);
  const discOn = disc.enabled;

  const unknownPlatforms = (askedPlatforms || []).filter((p) => p !== 'none' && !DISCOVERY_PLATFORMS.includes(p) && !RETIRED_PLATFORMS.includes(p));
  const retiredNotes = [...new Set([...(disc.retired || []), ...(askedPlatforms || []).filter((p) => RETIRED_PLATFORMS.includes(p))])].map((p) => `${p}: not supported, skipped`);
  if (unknownPlatforms.length) throw new Error(`--platforms: unknown ${unknownPlatforms.join(', ')} (only ${DISCOVERY_PLATFORMS.join(', ')}, or none).`);
  const skillPlatforms = disc.platforms.map((p) => p.id);
  const platformsAll = askedPlatforms ? (askedPlatforms.includes('none') ? [] : askedPlatforms.filter((p) => skillPlatforms.includes(p))) : skillPlatforms;
  const platforms = platformsAll.filter((p) => !unav[p]);
  const platformsIgnored = (askedPlatforms || []).filter((p) => p !== 'none' && !skillPlatforms.includes(p) && !RETIRED_PLATFORMS.includes(p));
  const keywords = listArg(args.keywords) || disc.keywords, hashtags = (listArg(args.hashtags) || disc.hashtags).map((h) => h.replace(/^#/, ''));
  const queries = discoveryQueries(platforms, keywords, hashtags);
  if (!all.length && !queries.length) throw new Error(`${brand.id}: No sources yet: add page links in the brand's Edit page (Overview), tick the ones to crawl, or enable research.discovery in the brand's skill.`);
  const bad = only.filter((id) => id !== 'none' && !all.some((x) => x.id === id));
  if (bad.length) throw new Error(`Source is not in ${brand.id}'s source list or is switched off: ${bad.join(', ')} (Overview > Edit).`);
  const srcPlatform = (x) => x.platform || platformOf({ source_url: x.url }) || '';
  const sources = noRef ? [] : all.filter((x) => (!only.length || only.includes(x.id)) && !unav[srcPlatform(x)]);
  const chromeSkipped = unavailableLines(Object.fromEntries(Object.entries(unav).filter(([id]) => platformsAll.includes(id) || all.some((x) => srcPlatform(x) === id))));
  if (args.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(args.since))) throw new Error('--since must be YYYY-MM-DD.');
  if (args['max-posts'] !== undefined && !(Number.isInteger(Number(args['max-posts'])) && Number(args['max-posts']) > 0)) throw new Error('--max-posts must be a positive integer.');
  if (args.full && args.backfill) throw new Error('--full and --backfill cannot be used together.');
  const mode = { since: args.since ? String(args.since) : '', max_posts: args['max-posts'] ? Number(args['max-posts']) : 100, full: !!args.full, backfill: !!args.backfill };
  const before = readJson(runFile, null);
  const progress = readProgress(brand.id).sources || {};
  const skipped = [];
  const crawl = sources.map((x) => ({ x, known: knownPosts(brand.id, x.id), reg: registryOf(brand.id, x.id) })).filter(({ x, known }) => {
    const why = backfillSkip(mode, known, progress[x.id]);
    if (why) skipped.push({ id: x.id, name: x.name, reason: why, oldest_seen: known.oldest_seen });
    return !why;
  });
  // Reopened the same day: the earlier crawl's raw.json / raw/ / ingest.json of each source move to
  // <source>/archive/<time>/, so a new crawl never re-ingests old posts (they would count as fake duplicates).
  const archived = [];
  // The previous run.json of the day is kept too (runs/<brand>/<date>/archive/<time>/run.json).
  if (before) {
    const to = path.join(dir, 'archive', stamp().replace(/[:.]/g, '-'));
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(runFile, path.join(to, 'run.json'));
    archived.push({ run: true, to });
  }
  // Discovery folders of the earlier run of the day move to archive/ too.
  if (before && fs.existsSync(path.join(dir, 'discovery'))) {
    const to = path.join(dir, 'archive', stamp().replace(/[:.]/g, '-'), 'discovery');
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(path.join(dir, 'discovery'), to);
    archived.push({ discovery: true, to });
  }
  if (before) for (const { x } of crawl) {
    const sdir = path.join(dir, x.id);
    const moving = ['raw.json', 'raw', 'ingest.json'].filter((f) => fs.existsSync(path.join(sdir, f)));
    if (!moving.length) continue;
    const to = path.join(sdir, 'archive', stamp().replace(/[:.]/g, '-'));
    fs.mkdirSync(to, { recursive: true });
    for (const f of moving) fs.renameSync(path.join(sdir, f), path.join(to, f));
    archived.push({ source: x.id, to });
  }
  const run = {
    ...(before || {}), brand: brand.id, date, started: before?.started || stamp(), restarted: before ? stamp() : undefined, status: crawl.length ? 'open' : 'done', mode, crawl_mode: mode.full || mode.backfill ? crawlMode(mode) : 'smart', discovery_on: discOn,
    fb_account: brand.social.research?.fb_account || '', delay_seconds: s.research.delay_seconds, store: storeDir(brand.id), skipped,
    sources: crawl.map(({ x, known, reg }) => {
      const sdir = path.join(dir, x.id);
      const sm = mode.full || mode.backfill ? { crawl: crawlMode(mode), mode: {} } : smartCrawl(reg);
      fs.mkdirSync(path.join(sdir, 'raw'), { recursive: true });
      const knownFile = path.join(sdir, 'known.json');
      // known.json: this source's links (stop rule) + every link and Facebook id of the brand's store (skip before downloading).
      writeJson(knownFile, { brand: brand.id, source: x.id, written: stamp(), ...known });
      return { ...x, dir: sdir, raw_file: path.join(sdir, 'raw.json'), downloads: path.join(sdir, 'raw'), known_file: knownFile, known_count: known.count,
        crawl: sm.crawl, mode: sm.mode, registry_before: { status: reg.status, posts_total: reg.posts_total, last_run: reg.last_run, resume: reg.resume },
        reached_end_before: reg.status === 'complete', newest_seen: known.newest_seen, oldest_seen: known.oldest_seen,
        stop_rule: stopRule({ ...mode, ...sm.mode }, known, mode.max_posts ? Math.ceil(mode.max_posts / crawl.length) : 0, sm.crawl), result: null, new: 0, new_on_top: 0, backfilled: 0, duplicates: 0 }; // each start is a new crawl of the source
    }),
  };
  delete run.budget;
  if (chromeSkipped.length) run.chrome_skipped = chromeSkipped;
  // Discovery queue of this run (each start is a new queue). Folders are made by next.
  run.discovery = queries.length ? {
    platforms: disc.platforms.filter((p) => platforms.includes(p.id)), keywords, hashtags, max_per_platform: disc.max_per_platform, product_fit: disc.product_fit, target: mode.max_posts,
    ...(platformsIgnored.length ? { platforms_ignored: platformsIgnored } : {}),
    queries: queries.map((q) => ({ ...q, dir: path.join(dir, 'discovery', q.id), raw_file: path.join(dir, 'discovery', q.id, 'raw.json'), downloads: path.join(dir, 'discovery', q.id, 'raw') })),
  } : null;
  if (!crawl.length && queries.length) run.status = 'open';
  writeJson(runFile, run);
  const log = readLog();
  log.runs.push({ brand: brand.id, date, started: stamp(), mode });
  writeJson(logFile(), log);
  const next = !crawl.length && !queries.length ? 'No source left to backfill (see run.skipped). Run research.mjs report.'
    : `Loop: node scripts/research.mjs next --brand ${brand.id} → collect exactly that source/query with Playwright MCP (docs/research.md) → ingest → result, until next says "done" (RUNBOOK 1.2). All enabled sources first (${crawl.length}: ${crawl.map(({ x, reg }) => `${x.id} ${reg.status}`).join(', ') || 'none'}), then ${queries.length} discovery queries over ${platforms.length} platforms${discOn ? '' : ' (Discovery is off in the skill)'}.${mode.backfill ? ' Backfill: scroll fast past known posts, start collecting after oldest_seen.' : ''}`;
  out({ reused: !!before, archived, dir, run: { ...run, discovery: run.discovery ? { ...run.discovery, queries: run.discovery.queries.length } : null }, discovery: run.discovery ? { on: true, platforms, keywords, hashtags, queries: queries.length, max_per_platform: disc.max_per_platform, ...(platformsIgnored.length ? { platforms_ignored: platformsIgnored } : {}) } : null, ...(retiredNotes.length || chromeSkipped.length ? { notes: [...retiredNotes, ...chromeSkipped] } : {}), next });
}

// The source page's profile picture: raw.json as an object may carry { page: { name, avatar: "raw/avatar.jpg" } } (or
// page_avatar at the top). ingest copies a valid image to store/<brand>/sources/<source>/avatar.<ext> (Library previews).
function readPageAvatar(sourceDir) {
  const raw = readJson(path.join(sourceDir, 'raw.json'), null);
  const f = raw && !Array.isArray(raw) ? raw.page?.avatar || raw.page_avatar : '';
  return f ? path.resolve(sourceDir, String(f)) : '';
}

// <source>/raw.json: [{ post_url, caption, images: ["raw/1.jpg", ...] (or image: "raw/1.jpg"), posted_date?: YYYY-MM-DD,
// main_product?, price_seen?, store? }] or the neon-competitors CSV (store,page_url,main_product,image_file,content,
// price_seen,post_url) with --csv.
function readRaw(args, sourceDir) {
  if (args.csv) {
    const file = path.resolve(String(args.csv));
    const [head, ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
    const col = (r, name) => r[head.indexOf(name)] ?? '';
    return rows.map((r) => ({ store: col(r, 'store'), post_url: col(r, 'post_url'), caption: col(r, 'content'), image: col(r, 'image_file') && path.resolve(path.dirname(file), col(r, 'image_file')), main_product: col(r, 'main_product'), price_seen: col(r, 'price_seen'), posted_date: col(r, 'posted_date') }));
  }
  const file = path.join(sourceDir, 'raw.json');
  if (!fs.existsSync(file)) return null;
  const raw = readJson(file);
  return Array.isArray(raw) ? raw : raw.posts || [];
}

// A post image must be a real JPEG/PNG/WebP file (extension and file signature) inside the crawl's source folder
// (where the agent saves downloads, <source>/raw/); anything else is dropped with the reason.
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
export function imageProblem(file, sourceDir) {
  if (!file) return 'no image file';
  if (!inside(sourceDir, file)) return 'the image must be inside this run source folder (<source>/raw/)';
  if (!IMAGE_EXT.test(file)) return 'not a jpg/jpeg/png/webp image';
  let st; try { st = fs.statSync(file); } catch { return 'no image file'; }
  if (!st.isFile()) return 'not a file';
  const head = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, head, 0, 12, 0); } finally { fs.closeSync(fd); }
  const isPng = head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const isWebp = head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP';
  return isPng || isJpg || isWebp ? '' : 'file content is not a jpg/png/webp image';
}

export function openRun(args, brand) {
  const date = args.date ? String(args.date) : latestRun(brand.id);
  const dir = runDir(brand.id, date || today(brand.timezone));
  const runFile = path.join(dir, 'run.json');
  if (!date || !fs.existsSync(runFile)) throw new Error('No research run yet: run research.mjs start first.');
  return { date, dir, runFile, run: readJson(runFile) };
}

// Images of a raw post list: real files inside the folder; posts without a usable image are dropped with the reason.
function checkImages(list, base) {
  const dropped = [], posts = [];
  for (const [pos, p] of list.entries()) {
    const files = [].concat(p.images || p.image || []).filter(Boolean).map((f) => path.resolve(base, String(f)));
    const checked = files.map((f) => ({ f, bad: imageProblem(f, base) }));
    const good = checked.filter((x) => !x.bad).map((x) => x.f);
    if (!good.length) { dropped.push({ post_url: p.post_url || '', image: [].concat(p.images || p.image || []).join(', '), reason: checked[0]?.bad || 'no image file' }); continue; }
    posts.push({ ...p, images: good, page_pos: p.page_pos ?? pos + 1 });
  }
  return { dropped, posts };
}
// Posts read but not yet judged by collect.mjs fit (same arithmetic as collect.mjs counters): ingest and result done refuse while > 0.
export function pendingFitOf(dir, rawFile = '') {
  const raw = readJson(rawFile || path.join(dir, 'raw.json'), null);
  if (!raw || Array.isArray(raw) || raw.tool !== 'collect') return 0;
  // pending = downloaded posts (in raw.posts) with no fit decision; tiles dropped by from-page never count
  return (raw.posts || []).filter((p) => !(p.product_fit && String(p.product_fit.type || '').trim())).length;
}
const FIT_FIRST = 'run collect.mjs fit on review[] first (posts are read but not judged yet), or ingest: it keeps the posts without a decision PENDING for the next run (never rejected)';
const hasFit = (p) => !!(p.product_fit && String(p.product_fit.type || '').trim());
const hasNoDecision = (p) => !hasFit(p) && !(p.product_fit && p.product_fit.fit === false);
// Posts the agent did not decide (no look, no fit): never rejected, never stored. They move from raw.posts to raw.parked and to
// the brand's pending.json (store/<brand>/pending.json, absolute image paths in this run folder) so a later run judges them
// (collect.mjs pending / fit --pending, or the same query/source crawled again). Returns how many were parked.
function parkUndecided(brandId, rawPath, base, extra) {
  const raw = readJson(rawPath, null);
  if (!raw || Array.isArray(raw)) return 0;
  const und = (raw.posts || []).filter(hasNoDecision);
  if (!und.length) return 0;
  addPending(brandId, und.map((p) => ({ post_url: String(p.post_url || ''), alt_urls: p.alt_urls || [], collector_id: p.collector_id || '', platform: p.platform || extra.platform || '', found_by: p.found_by || extra.found_by || '',
    source: extra.source, ...(extra.query ? { query: extra.query } : {}), source_url: extra.source_url || '', run: extra.run, author: p.author || '', caption: p.caption || '', posted_date: p.posted_date || '',
    images: [].concat(p.images || p.image || []).filter(Boolean).map((f) => path.resolve(base, String(f))), why: 'no fit decision (not looked at)' })));
  writeJson(rawPath, { ...raw, posts: (raw.posts || []).filter((p) => !hasNoDecision(p)), parked: [...(raw.parked || []), ...und.map((p) => ({ post_url: p.post_url, collector_id: p.collector_id || '', images: p.images || [] }))] });
  return und.length;
}
// raw.json rejected[]: posts the agent SAW but did not take because the product is off-brand (never downloaded).
const seenRejected = (raw, extra = {}) => (raw && !Array.isArray(raw) && Array.isArray(raw.rejected) ? raw.rejected : []).filter((x) => x && typeof x === 'object')
  .map((x) => ({ post_url: String(x.post_url || ''), author: cleanText(x.author || '').text, reason: `off-brand: ${cleanText(String(x.reason || 'not a product the brand sells')).text.replace(/^off-brand:\s*/, '').slice(0, 200)}`, ...extra }));

// One discovery query: <run>/discovery/<qid>/raw.json -> store. Every post needs product_fit.type (one of the brand's
// product types); cap = what is left of the platform's max_per_platform and of the run's target.
function ingestQuery(args, brand, { dir, runFile, run }) {
  const qid = String(args.query);
  const d = run.discovery, q = d?.queries?.find((x) => x.id === qid);
  if (!q) throw new Error(`Query "${qid}" is not in this run (research.mjs next gives the next query).`);
  const rawPath = path.join(q.dir, 'raw.json');
  if (!fs.existsSync(rawPath)) return out({ dir, query: qid, added: 0, note: 'no raw.json yet' });
  const parked = parkUndecided(brand.id, rawPath, q.dir, { source: `discovery-${q.platform}`, query: q.id, platform: q.platform, found_by: q.found_by, source_url: q.url, run: run.date });
  const raw = readJson(rawPath);
  const list = (Array.isArray(raw) ? raw : raw.posts || []).map((p) => ({ ...p, platform: q.platform, found_by: q.found_by }));
  const logPath = path.join(q.dir, 'ingest.json');
  const before = new Set((readJson(logPath, { ingests: [] }).ingests || []).flatMap((e) => e.post_urls || []));
  const fresh = list.filter((p) => !p.post_url || !before.has(String(p.post_url)));
  const { dropped, posts } = checkImages(fresh, q.dir);
  const per = platformStats(d)[q.platform] || { kept: 0 };
  const target = run.mode?.max_posts || 0, left = target ? Math.max(0, target - brandTotal(run)) : Infinity;
  // every fitting post of this round is kept (no per-platform / per-query cap; the target only stops the NEXT round)
  const cap = 0;
  const src = { id: `discovery-${q.platform}`, url: q.url, name: q.platform, platform: q.platform, found_by: q.found_by, query: q.id };
  const r = addPosts(brand.id, src, posts, { run: run.date, limit: cap, productFit: d.product_fit, requireFit: true });
  const seen = before.size ? [] : seenRejected(raw, { platform: q.platform, found_by: q.found_by });
  logRejected(brand.id, seen, { source: src.id, run: run.date, query: q.id });
  removePending(brand.id, [...posts.map((p) => p.post_url), ...seen.map((x) => x.post_url)].filter((u) => !(r.unjudged || []).some((x) => x.post_url === u)));
  q.parked = (q.parked || 0) + parked; q.queued = (readJson(path.join(q.dir, 'backlog.json'), { posts: [] }).posts || []).length;
  q.kept = (q.kept || 0) + r.added.length; q.rejected_off_brand = (q.rejected_off_brand || 0) + r.rejected.length + seen.length; q.duplicates = (q.duplicates || 0) + r.duplicates.length; q.unjudged = (q.unjudged || 0) + (r.unjudged || []).length; q.ingested = stamp();
  const unj = new Set((r.unjudged || []).map((x) => x.post_url));
  const entry = { at: stamp(), raw_posts: list.length, already_ingested: list.length - fresh.length, post_urls: fresh.map((p) => String(p.post_url || '')).filter((u) => u && !unj.has(u)), added: r.added, duplicates: r.duplicates, unjudged: (r.unjudged || []).length, rejected_off_brand: [...r.rejected, ...seen], dropped: [...dropped, ...r.dropped] };
  writeJson(logPath, { query: q.id, ingests: [...(readJson(logPath, { ingests: [] }).ingests || []), entry] });
  writeJson(runFile, run);
  out({ dir, query: q.id, platform: q.platform, found_by: q.found_by, added: r.added.length, ids: r.added, duplicates: r.duplicates.length, duplicate_list: r.duplicates, rejected_off_brand: entry.rejected_off_brand.length, rejected_list: entry.rejected_off_brand, unjudged: (r.unjudged || []).length, ...((r.unjudged || []).length ? { unjudged_list: r.unjudged } : {}), dropped: entry.dropped, pending_fit_parked: parked, queued_not_read: q.queued,
    platform_kept: per.kept + r.added.length, max_per_platform: d.max_per_platform, brand_total: brandTotal(run), target, next: `node scripts/research.mjs result --brand ${brand.id} --query ${q.id} --state <done|limit|empty|blocked|partial>, then research.mjs next` });
}

function ingest(args) {
  const brand = loadBrand(need(args, 'brand'));
  const opened = openRun(args, brand);
  if (args.query && args.query !== true) return ingestQuery(args, brand, opened);
  const { dir, runFile, run } = opened;
  const productFit = brandDiscovery(brand.social).product_fit;
  if (args.source && !run.sources.some((x) => x.id === args.source)) throw new Error(`Source "${args.source}" is not in this run (only sources enabled in brand.json of ${brand.id}).`);
  if (args.csv && !args.source) throw new Error('--csv needs --source.');
  const mode = run.mode || {};
  // with a target the posts need a fit decision: the ones without one are parked (pending for the next run), never stored or rejected
  const parkedBy = {};
  if (mode.max_posts && !args.csv) for (const src of run.sources.filter((x) => !args.source || x.id === args.source)) parkedBy[src.id] = parkUndecided(brand.id, src.raw_file || path.join(src.dir, 'raw.json'), src.dir, { source: src.id, platform: src.platform || '', found_by: 'reference page', source_url: src.url, run: run.date });
  const log = readLog();
  log.collected[run.date] ||= {};
  const day = log.collected[run.date];
  const report = [];
  for (const src of run.sources.filter((x) => !args.source || x.id === args.source)) {
    const raw = readRaw(args, src.dir);
    if (!raw) { report.push({ source: src.id, added: 0, note: 'no raw.json yet' }); continue; }
    const base = args.csv ? path.dirname(path.resolve(String(args.csv))) : src.dir;
    const avatar = args.csv ? '' : readPageAvatar(src.dir);
    if (avatar && !imageProblem(avatar, src.dir)) {
      const to = path.join(storeDir(brand.id), 'sources', src.id, `avatar${path.extname(avatar).toLowerCase().replace('.jpeg', '.jpg')}`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      for (const ext of ['.jpg', '.png', '.webp']) if (path.join(path.dirname(to), `avatar${ext}`) !== to) fs.rmSync(path.join(path.dirname(to), `avatar${ext}`), { force: true });
      fs.copyFileSync(avatar, to);
    }
    // Posts this source folder already ingested (an earlier ingest of the same raw.json) are skipped, not counted
    // as duplicates.
    const logPath = path.join(src.dir, 'ingest.json');
    const before = new Set((readJson(logPath, { ingests: [] }).ingests || []).flatMap((e) => e.post_urls || []));
    const fresh = args.csv ? raw : raw.filter((p) => !p.post_url || !before.has(String(p.post_url)));
    const already = raw.length - fresh.length;
    const { dropped, posts: checkedPosts } = checkImages(fresh, base);
    const posts = checkedPosts.map((p) => ({ ...p, found_by: 'reference page' }));
    const rawObj = args.csv ? null : readJson(path.join(src.dir, 'raw.json'), null);
    const seen = already ? [] : seenRejected(rawObj, { platform: src.platform || '', found_by: 'reference page' });
    logRejected(brand.id, seen, { source: src.id, run: run.date });
    // Brand-level cap shared fairly: what is left for the brand, split over this source and the sources not ingested yet.
    const itemMode = itemCrawlMode(run, src);
    const brandNew = run.sources.reduce((a, x) => a + (x.new || 0), 0);
    const waiting = run.sources.filter((x) => x === src || !x.ingested).length || 1;
    const left = mode.max_posts ? Math.min(Math.max(0, mode.max_posts - brandNew), Math.ceil(Math.max(0, mode.max_posts - brandNew) / waiting)) : 0;
    // Posts that PASSED fit are good posts: all of them are ingested (beyond the share too) and count toward the brand target, so the next shares shrink.
    const keptFit = posts.filter((p) => p.product_fit && String(p.product_fit.type || '').trim()).length;
    const r = addPosts(brand.id, { ...src, found_by: 'reference page' }, posts, { run: run.date, since: mode.since || '', limit: left > 0 ? Math.max(left, keptFit) : 0, crawlMode: itemMode, productFit });
    removePending(brand.id, [...posts.map((p) => p.post_url), ...seen.map((x) => x.post_url)]);
    src.parked = (src.parked || 0) + (parkedBy[src.id] || 0);
    // truthful counts: kept = fit posts that really passed the store checks (type must be a valid brand type); a repeat ingest keeps the first ingest's numbers
    const prevIngests = readJson(logPath, { ingests: [] }).ingests || [];
    const keptNow = Math.max(0, keptFit - r.rejected.length - (r.unjudged || []).length);
    const keptReport = fresh.length ? keptNow : prevIngests.reduce((a, e) => a + (e.kept || 0), 0);
    src.rejected_off_brand = (src.rejected_off_brand || 0) + r.rejected.length + seen.length;
    src.unjudged = (src.unjudged || 0) + (r.unjudged || []).length;
    src.new = (src.new || 0) + r.added.length;
    src.ingested = true;
    if (itemMode === 'backfill') src.backfilled = (src.backfilled || 0) + r.added.length; else src.new_on_top = (src.new_on_top || 0) + r.added.length;
    src.duplicates = (src.duplicates || 0) + r.duplicates.length;
    day[`${brand.id}/${src.id}`] = (day[`${brand.id}/${src.id}`] || 0) + r.added.length;
    const unj = new Set((r.unjudged || []).map((x) => x.post_url));
    const entry = { at: stamp(), raw_posts: raw.length, already_ingested: already, kept: keptNow, unjudged: (r.unjudged || []).length, post_urls: fresh.map((p) => String(p.post_url || '')).filter((u) => u && !unj.has(u)), added: r.added, duplicates: r.duplicates, dropped: [...dropped, ...r.dropped], hidden_chars_removed: r.hidden, images_without_phash: r.unhashed };
    writeJson(logPath, { source: src.id, ingests: [...(readJson(logPath, { ingests: [] }).ingests || []), entry] });
    report.push({ source: src.id, ...(mode.max_posts ? { kept: keptReport, summary: `kept ${keptReport} · added ${r.added.length} · duplicates ${r.duplicates.length} · rejected_off_brand ${r.rejected.length + seen.length} · unjudged ${(r.unjudged || []).length}${already ? ` · already ingested ${already}` : ''}` } : {}), added: r.added.length, unjudged: (r.unjudged || []).length, rejected_off_brand: r.rejected.length + seen.length, ...(r.rejected.length + seen.length ? { rejected_list: [...r.rejected, ...seen] } : {}), ...(already ? { already_ingested: already } : {}), new_this_crawl: src.new, ids: r.added, duplicates: r.duplicates.length, duplicate_list: r.duplicates, note: `${r.duplicates.length} duplicate posts skipped`, hidden_chars_removed: r.hidden, dropped: entry.dropped, ...(r.unhashed ? { images_without_phash: r.unhashed } : {}),
      // --max-posts: what is left for the brand and the next source's share (a dry source leaves its share to the others).
      ...(mode.max_posts ? (() => { const used = run.sources.reduce((a, x) => a + (x.new || 0), 0), rest = run.sources.filter((x) => !x.ingested).length; return { brand_posts_left: Math.max(0, mode.max_posts - used), next_source_share: rest ? Math.ceil(Math.max(0, mode.max_posts - used) / rest) : 0 }; })() : {}) });
  }
  writeJson(logFile(), log);
  Object.assign(run, { ingested: stamp() });
  writeJson(runFile, run);
  out({ dir, store: storeDir(brand.id), sources: report, next: 'research.mjs result --brand <id> --source <sid> --state <end|known|since|limit|blocked|partial> for each finished source; finally research.mjs report.' });
}

export const QUERY_STATES = { done: 'went through all matching results', limit: 'reached the query share', empty: 'no matching posts', blocked: 'blocked (login/captcha/checkpoint)', partial: 'stopped midway', skipped: 'skipped' };
// The run is done when every reference page has a result and no discovery query is pending.
const runDone = (run) => (run.sources || []).every((x) => x.result) && !(run.discovery?.queries || []).some((q) => q.state === 'pending');
const runStatus = (run) => (runDone(run) ? ((run.sources || []).some((x) => x.result?.state === 'blocked') || (run.discovery?.queries || []).some((q) => q.state === 'blocked') ? 'done-with-blocked' : 'done') : run.status);
function queryResult(args, brand, runFile, run) {
  const q = run.discovery?.queries?.find((x) => x.id === String(args.query));
  if (!q) throw new Error(`Query "${args.query}" is not in this run.`);
  const state = need(args, 'state');
  if (!QUERY_STATES[state]) throw new Error(`--state (query) must be one of: ${Object.keys(QUERY_STATES).join(', ')}.`);
  const note = args.note && args.note !== true ? cleanText(args.note).text : '';
  if (state === 'blocked' && !note) throw new Error(`--state ${state} needs --note "<reason>".`);
  if (!['blocked', 'skipped', 'partial', 'empty'].includes(state) && pendingFitOf(q.dir) > 0) throw new Error(FIT_FIRST);
  Object.assign(q, { state, label: QUERY_STATES[state], note, at: stamp() });
  // A login wall / captcha on a platform: its other queries are skipped this run (other platforms go on).
  const skipped = [];
  if (state === 'blocked') for (const x of run.discovery.queries) if (x.platform === q.platform && x.state === 'pending') { Object.assign(x, { state: 'skipped', label: QUERY_STATES.skipped, note: `${q.platform} blocked`, at: stamp() }); skipped.push(x.id); }
  run.status = runStatus(run);
  writeJson(runFile, run);
  out({ query: q.id, platform: q.platform, state, label: q.label, note, kept: q.kept || 0, skipped, run_status: run.status, next: state === 'blocked' ? `${q.platform} is blocked: do not reopen it in this run; research.mjs next (other platforms continue).` : 'node scripts/research.mjs next' });
}

function result(args) {
  const brand = loadBrand(need(args, 'brand'));
  const { runFile, run } = openRun(args, brand);
  if (args.query && args.query !== true) return queryResult(args, brand, runFile, run);
  const sid = need(args, 'source');
  const src = run.sources.find((x) => x.id === sid);
  if (!src) throw new Error(`Source "${sid}" is not in this run.`);
  const state = need(args, 'state');
  if (!STATES[state]) throw new Error(`--state must be one of: ${Object.keys(STATES).join(', ')}.`);
  const note = args.note && args.note !== true ? cleanText(args.note).text : '';
  if (state === 'blocked' && !note) throw new Error(`--state ${state} needs --note "<reason>".`);
  if (run.mode?.max_posts && !['blocked', 'skipped', 'partial'].includes(state) && pendingFitOf(src.dir, src.raw_file) > 0) throw new Error(FIT_FIRST);
  if (state === 'known' && run.mode?.backfill) throw new Error('A --backfill run does not stop at known posts: use end (end of the page), since, limit, partial or blocked.');
  src.result = { state, label: STATES[state], note, ...(/time limit/i.test(note) ? { time_limited: true } : {}), reached_end: state === 'end', new: src.new || 0, new_on_top: src.new_on_top || 0, backfilled: src.backfilled || 0, at: stamp() };
  const progress = recordProgress(brand.id, sid, src.result, { date: run.date, mode: itemCrawlMode(run, src) });
  const registry = registryOf(brand.id, sid);
  run.status = runStatus(run);
  writeJson(runFile, run);
  out({ source: sid, result: src.result, registry: { status: registry.status, posts_total: registry.posts_total, new_last_run: registry.new_last_run, last_run: registry.last_run, resume: registry.resume, reached_end_text: registry.reached_end_text }, progress, run_status: run.status, next: state === 'blocked' ? 'Source blocked (login wall / captcha): go on with the other sources (research.mjs next); re-check THIS source once at the end of the brand run (the user Chrome may have been signed in meanwhile). Do not skip other sources: skipped is only for a reached target/quota.' : 'node scripts/research.mjs next' });
}

// What to collect next (nextTask), with the query's folders made.
function next(args) {
  const brand = loadBrand(need(args, 'brand'));
  const { runFile, run } = openRun(args, brand);
  let task = nextTask(run);
  // first issue of a source / query: stamp the moment (it stays in the run file)
  const item = task.step === 'reference' && !task.skip ? run.sources.find((x) => x.id === task.source) : task.step === 'discovery' ? run.discovery.queries.find((x) => x.id === task.query) : null;
  if (item && !item.issued_at) { item.issued_at = new Date().toISOString(); writeJson(runFile, run); task = nextTask(run); }
  if (task.step === 'discovery') fs.mkdirSync(task.downloads, { recursive: true });
  if (task.step === 'done' && runDone(run)) { run.status = runStatus(run); writeJson(runFile, run); }
  const pend = readPending(brand.id).length;
  const unclassified = readStore(brand.id).items.filter((i) => i.run === run.date && i.status === 'new' && !i.filter).length;
  const before = [
    ...(pend ? [`${pend} posts of earlier runs wait for a fit decision (store/${brand.id}/pending.json): judge them batch by batch with node scripts/collect.mjs pending --brand ${brand.id} (ONE contact sheet) + collect.mjs fit --brand ${brand.id} --pending --file <decisions.json>; they are this brand's own posts, judge them against THIS brand's products`] : []),
    ...(unclassified && task.step !== 'done' ? [`${unclassified} kept posts of this run are not classified yet: when your output/context budget is tight, run node scripts/store.mjs classify --brand ${brand.id} + verdict FIRST (one contact sheet), then this step`] : []),
  ];
  out({ brand: brand.id, ...task, pending_fit_earlier: pend, unclassified_this_run: unclassified, ...(before.length ? { before } : {}), batch_rule: BATCH_RULE, ...(task.step === 'done' ? { do: `node scripts/store.mjs classify --brand ${brand.id} (1.3), then research.mjs report` } : {}) });
}
// Step 1.0 (the agent's own check: Playwright MCP connected to the user's Chrome) shown in Run progress.
function chromeRecord(args) {
  const state = need(args, 'state');
  if (!['ok', 'fail'].includes(state)) throw new Error('--state ok|fail');
  const note = args.note && args.note !== true ? cleanText(args.note).text : '';
  if (state === 'fail' && !note) throw new Error('--state fail needs --note "<reason>".');
  const text = args['result-file'] && args['result-file'] !== true ? fs.readFileSync(path.resolve(String(args['result-file'])), 'utf8').replace(/^﻿/, '') : args.result && args.result !== true ? String(args.result) : '';
  const rec = saveCheck(recordCheck({ state, note, result: text ? parseResult(text) : null }));
  out({ chrome_check: rec.state, hidden: rec.hidden, tabs: rec.tabs, platforms: rec.platforms, note: rec.note });
}
function browser(args) {
  const state = need(args, 'state');
  if (!['ok', 'fail'].includes(state)) throw new Error('--state ok|fail');
  const note = args.note && args.note !== true ? cleanText(args.note).text : '';
  if (state === 'fail' && !note) throw new Error('--state fail needs --note "<reason>".');
  out({ brand: args.brand && args.brand !== true ? String(args.brand) : '', browser: state, note, next: state === 'ok' ? 'node scripts/research.mjs start --brand <id> (+ OPTIONS)' : 'STOP: do not open a run; still write the run log (runlog --reason) and report.' });
}

// kept / filtered / unfiltered of some store items; low_keep when at least LOW_KEEP.min were judged and fewer than
// LOW_KEEP.rate of them kept (a source that mostly brings off-topic posts: check its what_to_take or replace it).
export const LOW_KEEP = { min: 5, rate: 0.3 };
export function filterCounts(items) {
  const kept = items.filter((i) => i.filter?.fit === true).length, filtered = items.filter((i) => i.filter?.fit === false).length;
  const judged = kept + filtered;
  return { kept, filtered, unfiltered: items.filter((i) => i.status === 'new' && !i.filter).length, keep_rate: judged ? Math.round((kept / judged) * 100) / 100 : null, low_keep: judged >= LOW_KEEP.min && kept / judged < LOW_KEEP.rate };
}

// The end-of-crawl report: new posts per source, sources done, blocked, not finished; store totals.
// kept = what ingest really ADDED to the Library (new_total), not the per-task fit count.
// One summary line per brand for the final message: target N · kept Y · rejected Z · duplicates D · Library available A
// Library available = store counts().new, the same figure as the app Library / Overview (never used + used, cooling included); ready now = cooldown over.
const sidList = (xs) => xs.map((x) => x.id).join(',');
export const reportLine = (r) => `target ${r.target || 0} · kept ${r.new_total ?? r.kept_total ?? 0} · rejected ${r.rejected_off_brand_total ?? 0}${r.unjudged_total ? ` · unjudged ${r.unjudged_total}` : ''}${r.left?.pending_fit ? ` · pending fit ${r.left.pending_fit}` : ''}${r.left?.queued ? ` · queued (read, not downloaded) ${r.left.queued}` : ''}${r.left?.unclassified ? ` · not classified ${r.left.unclassified}` : ''} · duplicates ${r.duplicates_total ?? 0} · Library available ${r.store?.new ?? 0} (ready now ${r.store?.ready ?? 0}, cooling ${r.store?.cooling ?? 0})${(r.time_limited || []).length ? ` · time-limited ${sidList(r.time_limited)}` : ''}${(r.skipped_sources || []).length ? ` · skipped ${sidList(r.skipped_sources)}` : ''}`;
export function researchReport(brandId, date) {
  const r = researchReportBase(brandId, date);
  // Not finished while the kept count is under the target and work is left: the agent must go back to 1.2, never stop for low yield.
  let cont = null;
  try {
    const day = date || latestRun(brandId);
    const run = day ? readJson(path.join(runDir(brandId, day), 'run.json'), null) : null;
    if (run && run.mode?.max_posts) {
      const nx = nextTask(run), kept = brandTotal(run);
      if (nx.step !== 'done') cont = { kept, target: run.mode.max_posts, next: nx.step, do: `NOT DONE: kept ${kept}/${run.mode.max_posts} and sources/queries are left. Go back to step 1.2 (node scripts/research.mjs next --brand ${brandId}) and keep collecting, then filter again; stop only when next says done (target reached, everything done, or blocked).` };
    }
  } catch { /* report stays as it was */ }
  // what is left (always in the report): pending fit (brand pending.json), queued backlog of this run, kept posts not classified
  try {
    const day = date || latestRun(brandId);
    const run = day ? readJson(path.join(runDir(brandId, day), 'run.json'), null) : null;
    const dirs = run ? [...(run.sources || []).map((x) => x.dir), ...(run.discovery?.queries || []).map((q) => q.dir)].filter(Boolean) : [];
    const queued = dirs.reduce((a, d) => a + ((readJson(path.join(d, 'backlog.json'), { posts: [] }).posts || []).length), 0);
    const unclassified = run ? readStore(brandId).items.filter((i) => i.run === run.date && i.status === 'new' && !i.filter).length : 0;
    r.left = { pending_fit: readPending(brandId).length, queued, unclassified,
      text: 'pending_fit = read but not judged (kept for the next run, never rejected; collect.mjs pending); queued = read from the page, not downloaded (the next crawl of that query/source reads them again); unclassified = kept posts the filter step (store.mjs classify/verdict) has not seen' };
  } catch { /* report stays as it was */ }
  return { ...r, ...(cont ? { continue: cont } : {}), summary_line: reportLine(r) + (cont ? ` · NOT DONE (${cont.kept}/${cont.target} kept, work left)` : '') };
}
function researchReportBase(brandId, date) {
  const day = date || latestRun(brandId);
  const run = day ? readJson(path.join(runDir(brandId, day), 'run.json'), null) : null;
  const store = readStore(brandId);
  const progress = readProgress(brandId).sources || {};
  if (!run) return { brand: brandId, date: null, store: counts(store.items), sources: [], skipped: [], done: [], blocked: [], pending: [] };
  const left = (p) => (p?.status === 'complete' || (!p?.status && p?.reached_end) ? 'collected to the end of the page' : 'not at the end of the page yet: the next run continues from the resume cursor (registry partial)');
  // Batch filter (store.mjs classify / verdict) of the posts this crawl added: kept (fit) / filtered (dropped).
  const mine = (id) => store.items.filter((i) => i.source_id === id && i.run === run.date);
  const sources = run.sources.map((x) => ({
    ...filterCounts(mine(x.id)),
    id: x.id, name: x.name, url: x.url, crawl_mode: itemCrawlMode(run, run.sources.find((s) => s.id === x.id)), crawl: run.sources.find((s) => s.id === x.id)?.crawl || '', registry: (() => { const r = registryOf(brandId, x.id); return { status: r.status, posts_total: r.posts_total, new_last_run: r.new_last_run, last_run: r.last_run, resume: r.resume, reached_end_text: r.reached_end_text }; })(), new: x.new || 0, new_on_top: x.new_on_top || 0, backfilled: x.backfilled || 0,
    state: x.result?.state || 'pending', label: x.result?.label || 'not finished', note: x.result?.note || '',
    duplicates: x.duplicates || 0, duplicates_text: `${x.duplicates || 0} duplicate posts skipped`, reached_end: registryOf(brandId, x.id).status === 'complete', reached_end_text: registryOf(brandId, x.id).status === 'complete' ? 'yes' : 'no',
    older_posts: left(progress[x.id]), oldest_seen: progress[x.id]?.oldest_seen || null, store_items: store.items.filter((i) => i.source_id === x.id).length,
  }));
  for (const x of sources) { x.rejected_off_brand = run.sources.find((s) => s.id === x.id)?.rejected_off_brand || 0; x.unjudged = run.sources.find((s) => s.id === x.id)?.unjudged || 0; }
  // Discovery: per platform and per query, kept / rejected off-brand / duplicates (+ kept / filtered by the filter step).
  const d = run.discovery;
  const discovery = d ? {
    target: d.target || 0, max_per_platform: d.max_per_platform, keywords: d.keywords, hashtags: d.hashtags,
    platforms: Object.values(platformStats(d)).map((p) => { const fc = filterCounts(store.items.filter((i) => i.run === run.date && i.source_id === `discovery-${p.id}`)); return { ...p, kept_filter: fc.kept, filtered: fc.filtered, unfiltered: fc.unfiltered, low_keep: fc.low_keep }; }),
    queries: d.queries.map((q) => ({ id: q.id, platform: q.platform, found_by: q.found_by, url: q.url, state: q.state, note: q.note || '', kept: q.kept || 0, rejected_off_brand: q.rejected_off_brand || 0, unjudged: q.unjudged || 0, duplicates: q.duplicates || 0 })),
  } : null;
  const discKept = d ? d.queries.reduce((a, q) => a + (q.kept || 0), 0) : 0;
  return {
    brand: brandId, date: day, ...(run.chrome_skipped?.length ? { chrome_skipped: run.chrome_skipped } : {}), status: run.status, mode: run.mode || {}, crawl_mode: crawlMode(run.mode), skipped: run.skipped || [], discovery,
    target: run.mode?.max_posts || 0, discovery_kept_total: discKept,
    unjudged_total: sources.reduce((a, x) => a + x.unjudged, 0) + (d ? d.queries.reduce((a, q) => a + (q.unjudged || 0), 0) : 0),
    rejected_off_brand_total: sources.reduce((a, x) => a + x.rejected_off_brand, 0) + (d ? d.queries.reduce((a, q) => a + (q.rejected_off_brand || 0), 0) : 0),
    new_on_top_total: sources.reduce((a, x) => a + x.new_on_top, 0), backfilled_total: sources.reduce((a, x) => a + x.backfilled, 0), new_total: sources.reduce((a, x) => a + x.new, 0) + discKept, kept_total: sources.reduce((a, x) => a + x.kept, 0) + (discovery ? discovery.platforms.reduce((a, p) => a + p.kept_filter, 0) : 0), filtered_total: sources.reduce((a, x) => a + x.filtered, 0) + (discovery ? discovery.platforms.reduce((a, p) => a + p.filtered, 0) : 0), low_keep: sources.filter((x) => x.low_keep).map((x) => x.id), duplicates_total: sources.reduce((a, x) => a + x.duplicates, 0), store: counts(store.items), sources,
    time_limited: sources.filter((x) => run.sources.find((s) => s.id === x.id)?.result?.time_limited).map((x) => ({ id: x.id, note: x.note })),
    skipped_sources: sources.filter((x) => ['skipped', 'blocked'].includes(x.state)).map((x) => ({ id: x.id, state: x.state, note: x.note })),
    done: sources.filter((x) => !['pending', 'blocked', 'partial'].includes(x.state)).map((x) => x.id),
    blocked: sources.filter((x) => x.state === 'blocked').map((x) => `${x.id}: ${x.note}`),
    pending: [...sources.filter((x) => ['pending', 'partial'].includes(x.state)).map((x) => x.id), ...(d ? d.queries.filter((q) => q.state === 'pending').map((q) => q.id) : [])],
  };
}

function clean(args) {
  const file = path.resolve(need(args, 'in'));
  const text = fs.readFileSync(file, 'utf8');
  const target = args.out ? path.resolve(String(args.out)) : path.join(workspace, 'temp', path.basename(file).replace(/(\.\w+)?$/, '.clean$1'));
  if (target === file && !args['in-place']) throw new Error('--out equals --in; add --in-place to overwrite.');
  let removed = 0, nbsp = 0, cells = 0, rows = 0, written;
  if (/\.csv$/i.test(file)) {
    const table = parseCsv(text).map((r) => r.map((c) => { const x = cleanText(c); removed += x.removed; nbsp += x.nbsp; if (x.removed || x.nbsp || x.text !== c) cells++; return x.text; }));
    rows = table.length - 1;
    written = toCsv(table);
  } else {
    const x = cleanText(text); removed = x.removed; nbsp = x.nbsp; written = x.text + '\n';
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, written, 'utf8');
  out({ in: file, out: target, rows, hidden_chars_removed: removed, nbsp_replaced: nbsp, cells_changed: cells });
}

if (isMain(import.meta.url)) main(() => {
  const args = parseArgs();
  const s = settings();
  const cmd = args._[0];
  if (cmd === 'start') return withLock(logFile(), () => start(args, s));
  if (cmd === 'ingest') return withLock(logFile(), () => ingest(args));
  if (cmd === 'result') return withLock(logFile(), () => result(args));
  if (cmd === 'next') return withLock(logFile(), () => next(args));
  if (cmd === 'browser') return browser(args);
  if (cmd === 'chrome-record') return chromeRecord(args);
  if (cmd === 'report') { const b = loadBrand(need(args, 'brand')); return out(researchReport(b.id, args.date ? String(args.date) : '')); }
  if (cmd === 'clean') return clean(args);
  throw new Error('Commands: browser | chrome-record | start | next | ingest | result | report | clean');
});
