// Shared helpers for the social-autopilot CLI scripts: settings, paths, JSON output, brand discovery, text cleaning,
// CSV. Every script prints ONE JSON object on stdout ({ ok: true, ... } or { ok: false, error }) and exits 1 on error.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trackCli } from './progress.mjs';
import { validClaudeModel, validCodexValue, CLAUDE_EFFORTS, AGY_EFFORTS, AGENT_BACKENDS, AGENT_PICK, agentFor, validAgyValue } from './agent-models.mjs';
import { POST_NETWORKS, DEFAULT_NETWORKS, canonNetwork, normalizeChannelSettings, missingConfig } from './networks.mjs';
import { validateBrowserSettings } from '../core/setup/own-browser.mjs';

export const toolRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// SA_WORKSPACE lets tests run against a throw-away workspace; normal runs use <tool>/workspace.
export const workspace = path.resolve(process.env.SA_WORKSPACE || path.join(toolRoot, 'workspace'));
// Dates are local, never UTC: a brand's date is in its timezone (brand.json cadence.timezone), tool-level dates (logs,
// research-log totals) and every fallback in the default timezone of the tool: America/New_York (US market, user
// 09/11/2026). new Date().toISOString() is never used for a date.
export const TOOL_TZ = 'America/New_York';
export const DEFAULT_TZ = TOOL_TZ;
export const validTimeZone = (tz) => { if (typeof tz !== 'string' || !tz.trim()) return false; try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
export function today(tz = TOOL_TZ, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: validTimeZone(tz) ? tz : TOOL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const stamp = () => new Date().toISOString();

// ----- output -----
// Each call is also logged to workspace/logs/<date>.log (command + ok/error), so a scheduled run leaves a trail.
function log(line) {
  try {
    fs.mkdirSync(path.join(workspace, 'logs'), { recursive: true });
    fs.appendFileSync(path.join(workspace, 'logs', `${today()}.log`), `[${stamp()}] ${path.basename(process.argv[1] || '')} ${process.argv.slice(2).join(' ')} -> ${line}\n`);
  } catch {}
}
// Each result also moves the run progress of the app's Run page (progress.mjs: script + command -> step).
const progressOf = (ok, data) => { try { trackCli(process.argv[1], parseArgs(), ok, data); } catch {} };
// A closed pipe (| head) must not crash the script.
process.stdout.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); throw e; });
// A stored quota error (an old per-item error, a draft status, a pipeline file) is never echoed in full: a command's JSON is what the agent reads, and a long HTTP 429 / quota text in it
// looks like a fresh quota stop to people and tools. It is cut to a short label with the reset time.
const QUOTA_ECHO = /(?:HTTP\/?[\d.]*\s*429|\b429\s+Too Many Requests|\bRESOURCE_EXHAUSTED\b)[\s\S]{0,600}/i;
export function shortQuota(text) {
  const m = QUOTA_ECHO.exec(String(text)); if (!m) return text;
  const r = /reset(?:s)?\s+after\s*((?:\d+\s*h)?\s*(?:\d+\s*m)?)/i.exec(m[0]);
  return String(text).slice(0, m.index).trim() + ` [CAUSE:QUOTA${r && r[1].trim() ? ' reset after ' + r[1].trim() : ''}]`;
}
export function scrubQuota(v) { if (typeof v === 'string') return shortQuota(v); if (Array.isArray(v)) return v.map(scrubQuota); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubQuota(x)])); return v; }
export function out(data) { log('ok'); progressOf(true, data); process.stdout.write(JSON.stringify(scrubQuota({ ok: true, ...data }), null, 2) + '\n'); }
export function fail(error, extra = {}) { log('error: ' + error); progressOf(false, { error, ...extra }); process.stdout.write(JSON.stringify(scrubQuota({ ok: false, error, ...extra }), null, 2) + '\n'); process.exit(1); }
// True when the file is the script being run (not imported by another script).
export const isMain = (url) => process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url);
export function main(fn) {
  Promise.resolve().then(fn).catch((e) => fail(e?.message || String(e)));
}

// ----- args: <command> --key value --flag -----
export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.includes('=')) { const k = a.slice(2, a.indexOf('=')); args[k] = a.slice(a.indexOf('=') + 1); continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true; else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}
export const need = (args, key) => { if (!args[key] || args[key] === true) throw new Error(`Missing --${key}.`); return String(args[key]); };

// ----- json files -----
// A read snapshot (used by the app's server for ONE synchronous read-only request): the text of each file is read from disk once
// and parsed from memory on every later readJson of that file, so a report that visits the same catalog / settings file
// dozens of times costs one disk read each. It lives only for the duration of the callback (never across an await).
let snapshot = null;
export const withReadSnapshot = (fn) => {
  if (snapshot) return fn();
  snapshot = new Map();
  try { return fn(); } finally { snapshot = null; }
};
const readText = (file) => {
  if (snapshot?.has(file)) return snapshot.get(file);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) throw e; }
  snapshot?.set(file, text);
  return text;
};
export const readJson = (file, fallback) => {
  const text = readText(file);
  if (text === null) { if (fallback !== undefined) return fallback; throw new Error(`No file ${file}`); }
  return JSON.parse(text.replace(/^﻿/, ''));
};
// Atomic write (temp file + rename), so a reader never sees half a file. Windows may refuse the rename for a moment
// while another process reads the file; it is retried.
export const writeJson = (file, data) => writeText(file, JSON.stringify(data, null, 2) + '\n');
export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      sleep(50);
    }
  }
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// A scheduled agent and a manual chat run can overlap: every read-modify-write of a shared file
// (status.json, ideas.json, research-log.json, the brand's catalog.json and brand.json) runs inside this lock, a
// <file>.lock folder (mkdir is atomic). A lock older than 2 minutes is a crashed run's and is taken over.
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function withLock(file, fn, { timeoutMs = 20000, staleMs = 120000 } = {}) {
  const lock = `${file}.lock`, ownerFile = path.join(lock, 'owner.json');
  const start = Date.now();
  for (;;) {
    try { fs.mkdirSync(lock); try { fs.writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, run: process.env.SA_RUN_ID || '' })); } catch {} break; } catch (e) {
      if (e.code === 'ENOENT') { fs.mkdirSync(path.dirname(lock), { recursive: true }); continue; }
      if (e.code !== 'EEXIST') throw e;
      let owner = null; try { owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8')); } catch {}
      // The holder is gone (its process died): take the lock over at once; else a lock older than staleMs is a crashed run's.
      if (owner?.pid && !pidAlive(owner.pid)) { fs.rmSync(lock, { recursive: true, force: true }); continue; }
      try { if (Date.now() - fs.statSync(lock).mtimeMs > staleMs) { fs.rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() - start > timeoutMs) throw new Error(`Busy: ${path.basename(file)} is being written by ${owner?.run ? `run ${owner.run}` : 'another process'}${owner?.pid ? ` (pid ${owner.pid})` : ''}. Try again later.`);
      sleep(100);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
export const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
export const inside = (base, target) => {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// ----- settings: config/settings.json (defaults, in git) + workspace/settings.json (this machine) -----
const merge = (a, b) => {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b === undefined ? a : b;
  const o = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) o[k] = merge(a?.[k], v);
  return o;
};
export function settings() {
  // SA_SETTINGS = the snapshot of settings the app's runner took when THIS run started: another window's later change never alters a live run.
  const s = merge(readJson(path.join(toolRoot, 'config', 'settings.json')), readJson(process.env.SA_SETTINGS || path.join(workspace, 'settings.json'), {}));
  // The skills live in the tool: skills/ next to the scripts, a fixed folder (not a setting; a leftover skillsRoot key in a settings file is ignored).
  // SA_SKILLS_ROOT is TEST-ONLY (the tests point the tool at a temp skills/ folder); nothing in the app or the docs sets it.
  s.skillsRoot = process.env.SA_SKILLS_ROOT ? path.resolve(process.env.SA_SKILLS_ROOT) : path.join(toolRoot, 'skills');
  return s;
}

// THE Threads setting (Settings > Tool settings): how many things SA runs at the same time everywhere (AI text / image runs, caption workers, Codex
// images, Videos in progress, host checks). Google Flow and browser-driven engines stay one at a time (their callers never use it).
// Chain: settings.threads -> legacy Videos "At once" (workspace/videos/index.json settings.concurrency) -> 3.
export const DEFAULT_THREADS = 3;
const legacyVideoThreads = () => { try { const n = Number(readJson(path.join(workspace, 'videos', 'index.json'), {}).settings?.concurrency); return Number.isInteger(n) && n >= 1 ? n : 0; } catch { return 0; } };
// One-time migration (app start): no stored Threads yet -> keep the legacy Videos "At once" value (e.g. 5) as THE Threads value.
export function migrateThreads() { try { if (rawSettings().threads === undefined) { const n = legacyVideoThreads(); if (n) saveSettings({ threads: n }); } } catch {} }
export const threadsOf = (s) => { const n = Number(s?.threads); return Number.isInteger(n) && n >= 1 ? n : legacyVideoThreads() || DEFAULT_THREADS; };

// Image engine for new draft images: codex (Codex CLI, default) or flow (the agent drives Google Flow through the Playwright MCP).
export const IMAGE_ENGINES = ['codex', 'flow', 'antigravity']; // antigravity = the agent makes the images itself (never Flow); needs agent.create = antigravity
export const imageEngine = (s = settings()) => (IMAGE_ENGINES.includes(s?.image_engine) ? s.image_engine : 'codex');

// The settings as stored (defaults + this machine's workspace/settings.json), without resolving paths.
export function rawSettings() {
  const r = merge(readJson(path.join(toolRoot, 'config', 'settings.json')), readJson(path.join(workspace, 'settings.json'), {}));
  delete r.skillsRoot; // no longer a setting (the skills are skills/ in the tool); an old key in a settings file is ignored
  return r;
}

// Saves this machine's settings to workspace/settings.json (config/settings.json stays the default in git). Only the
// known keys, checked; nothing that looks like a secret.
const RESEARCH_DROPPED = ['max_sources_per_run', 'max_posts_per_source', 'max_posts_per_day_all_brands', 'max_per_day'];
// Every key not sent keeps this machine's current value (defaults + workspace/settings.json, merged deeply); nothing is
// reset to config/settings.json and no key is dropped. Values are checked strictly: a wrong type is refused, never coerced.
export function saveSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('settings must be an object.');
  const file = path.join(workspace, 'settings.json');
  return withLock(file, () => {
    const cur = rawSettings();
    const int = (v, name, min = 0) => { const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v; if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min}.`); return n; };
    const str = (v, name) => { if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} must not be empty.`); if (/token|secret|password/i.test(v)) throw new Error(`${name} must not contain a token/password.`); return v.trim(); };
    const bool = (v, name) => { if (v === true || v === 'true') return true; if (v === false || v === 'false') return false; throw new Error(`${name} must be true or false (got ${JSON.stringify(v)}).`); };
    const obj = (v, name) => { if (v === undefined) return {}; if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${name} must be an object.`); return v; };
    const pl = obj(input.planning, 'planning');
    const r = obj(input.research, 'research'), mc = obj(input.metricool, 'metricool'), cx = obj(input.codex, 'codex'), ff = obj(input.ffmpeg, 'ffmpeg'), rw = obj(input.remove_watermark, 'remove_watermark'), ih = obj(input.imageHost, 'imageHost');
    const cr = cur.research || {};
    const delay = [].concat(r.delay_seconds ?? cr.delay_seconds).map((x, i) => int(x, `research.delay_seconds[${i}]`));
    if (delay.length !== 2 || delay[0] > delay[1]) throw new Error('research.delay_seconds must be [min, max] with min <= max.');
    // Metricool: always real scheduling (no draft mode any more); an old metricool.default_mode is dropped.
    void mc;
    const changes = {
      ...(input.threads !== undefined ? { threads: int(input.threads, 'threads', 1) } : {}),
      image_engine: (() => { const v = input.image_engine ?? cur.image_engine ?? 'codex'; if (!IMAGE_ENGINES.includes(v)) throw new Error('image_engine must be codex, flow or antigravity.'); return v; })(),
      // Plan ahead (days): Create & publish makes enough posts to cover this many days at posts_per_day.
      planning: { ahead_days: int(pl.ahead_days ?? cur.planning?.ahead_days ?? 7, 'planning.ahead_days', 1) },
      // Research: only the human-like pause between page actions; there are no run or post limits.
      research: { ...Object.fromEntries(Object.entries(cr).filter(([k]) => !RESEARCH_DROPPED.includes(k))), delay_seconds: delay, source_minutes: int(r.source_minutes ?? cr.source_minutes ?? 0, 'research.source_minutes', 0),
        ...(r.chrome_path !== undefined ? { chrome_path: String(r.chrome_path).trim().slice(0, 300) } : {}), ...(r.chrome_user_data_dir !== undefined ? { chrome_user_data_dir: String(r.chrome_user_data_dir).trim().slice(0, 300) } : {}), ...(r.chrome_profile !== undefined ? { chrome_profile: String(r.chrome_profile).trim().slice(0, 60) } : {}), ...(r.chrome_check_required !== undefined ? { chrome_check_required: bool(r.chrome_check_required, 'research.chrome_check_required') } : {}), ...(r.chrome_check_minutes !== undefined ? { chrome_check_minutes: int(r.chrome_check_minutes, 'research.chrome_check_minutes', 0) } : {}) },
      metricool: Object.fromEntries(Object.entries(cur.metricool || {}).filter(([k]) => k !== 'default_mode')),
      codex: { command: str(cx.command ?? cur.codex?.command, 'codex.command'), timeout_minutes: int(cx.timeout_minutes ?? cur.codex?.timeout_minutes, 'codex.timeout_minutes', 1), retry_wait_seconds: int(cx.retry_wait_seconds ?? cur.codex?.retry_wait_seconds ?? 60, 'codex.retry_wait_seconds', 0) },
      ffmpeg: { command: str(ff.command ?? cur.ffmpeg?.command, 'ffmpeg.command') },
      remove_watermark: { script: str(rw.script ?? cur.remove_watermark?.script, 'remove_watermark.script') },
    };
    // Providers: a map sent is the whole map (so one can be removed); not sent = kept.
    if (rw.providers !== undefined) changes.remove_watermark.providers = Object.fromEntries(Object.entries(obj(rw.providers, 'remove_watermark.providers')).map(([k, v]) => [str(k, 'provider'), str(v, 'provider')]));
    // Image host (host-image.mjs): the kind stays as configured; path, link base, branch, remote, verify and the
    // after-write-back switch editable; anything not sent stays as it is on this machine.
    const ch = cur.imageHost || {};
    if (ch.type) {
      const rawBase = str(ih.rawBase ?? ch.rawBase, 'imageHost.rawBase');
      if (!/^https:\/\//.test(rawBase)) throw new Error('imageHost.rawBase must be an https link.');
      const host = { path: str(ih.path ?? ch.path, 'imageHost.path'), rawBase, auto_after_writeback: bool(ih.auto_after_writeback ?? ch.auto_after_writeback ?? true, 'imageHost.auto_after_writeback') };
      for (const k of ['branch', 'remote']) if (ih[k] !== undefined || ch[k] !== undefined) host[k] = str(ih[k] ?? ch[k], `imageHost.${k}`);
      // remote_url: git URL of the public image repo, cloned into path when missing (empty = no auto-clone).
      if (ih.remote_url !== undefined || ch.remote_url !== undefined) { const u = String(ih.remote_url ?? ch.remote_url ?? '').trim(); host.remote_url = u ? str(u, 'imageHost.remote_url') : ''; }
      const v = obj(ih.verify, 'imageHost.verify'), cv = ch.verify || {};
      if (Object.keys(v).length || Object.keys(cv).length) host.verify = { ...cv, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, int(x, `imageHost.verify.${k}`, k === 'attempts' ? 1 : 0)])) };
      changes.imageHost = host;
    }
    const next = merge(cur, changes);
    delete next.skillsRoot;
    // Images per post (Settings > Tool settings): [min, max], 1..4, a random count in that range for every post (default [1, 4]).
    if (input.posts?.images_per_post !== undefined) {
      const ipp = input.posts.images_per_post.map(Number);
      if (ipp.length !== 2 || !ipp.every((x) => Number.isInteger(x) && x >= 1 && x <= 4) || ipp[0] > ipp[1]) throw new Error('posts.images_per_post must be [min, max] with 1 <= min <= max <= 4.');
      next.posts = { ...(cur.posts || {}), images_per_post: ipp };
    }
    // Album type of a post with 2+ images: random (default) | angle | scene.
    if (input.posts?.album_mode !== undefined) {
      if (!['random', 'angle', 'scene'].includes(input.posts.album_mode)) throw new Error('posts.album_mode must be random, angle or scene.');
      next.posts = { ...(next.posts || cur.posts || {}), album_mode: input.posts.album_mode };
    }
    // Claude/Codex model + effort of every agent run (Settings > Claude / Codex): alias or model id, effort '' (CLI default) or a level.
    if (input.agent !== undefined) {
      const a = obj(input.agent, 'agent');
      next.agent = { ...(cur.agent || {}) };
      if (a.claude_model !== undefined) { if (!validClaudeModel(a.claude_model)) throw new Error('agent.claude_model is invalid (pick from the list or type a model id made of letters, digits, . _ - [ ]).'); next.agent.claude_model = a.claude_model; }
      if (a.claude_effort !== undefined) { if (!['', ...CLAUDE_EFFORTS].includes(a.claude_effort)) throw new Error('agent.claude_effort is invalid.'); next.agent.claude_effort = a.claude_effort; }
      if (a.codex_model !== undefined) { if (!validCodexValue(a.codex_model)) throw new Error('agent.codex_model is invalid.'); next.agent.codex_model = a.codex_model; }
      if (a.codex_effort !== undefined) { if (!validCodexValue(a.codex_effort)) throw new Error('agent.codex_effort is invalid.'); next.agent.codex_effort = a.codex_effort; }
      // Antigravity (agy): backend of the Run button (claude | antigravity), its model id ('' = agy default) and effort.
      // Per-task agent (Run tab, Agent). The old single agent.backend is turned into research/create here and dropped.
      for (const k of ['research', 'create']) if (a[k] !== undefined) { if (!AGENT_PICK.includes(a[k])) throw new Error('agent.' + k + ' must be claude or antigravity.'); next.agent[k] = a[k]; }
      // The old single choice, still accepted: it sets research and create (unless they are sent too), it is never stored.
      if (a.backend !== undefined) { if (!AGENT_BACKENDS.includes(a.backend)) throw new Error('agent.backend must be claude or antigravity.'); if (a.research === undefined) next.agent.research = a.backend; if (a.create === undefined) next.agent.create = a.backend; }
      if (a.agy_model !== undefined) { if (!validAgyValue(a.agy_model)) throw new Error('agent.agy_model is invalid.'); next.agent.agy_model = a.agy_model; }
      if (a.agy_effort === 'max') a.agy_effort = ''; // not supported by agy: stored as unset
      if (a.agy_effort !== undefined) { if (!['', ...AGY_EFFORTS].includes(a.agy_effort)) throw new Error('agent.agy_effort is invalid.'); next.agent.agy_effort = a.agy_effort; }
    }
    // Any save: a legacy agent.backend left in the file becomes research/create (only the ones not set yet) and is dropped.
    if (next.agent && next.agent.backend !== undefined) { next.agent = { ...next.agent }; const b = AGENT_PICK.includes(next.agent.backend) ? next.agent.backend : 'claude'; next.agent.research ??= b; next.agent.create ??= b; delete next.agent.backend; }
    { const create = agentFor({ agent: next.agent || cur.agent }, 'create');

      if (changes.image_engine === 'antigravity' && create !== 'antigravity') throw new Error('Images = Antigravity needs Agent = Antigravity. (Flow works with both Claude and Antigravity.)');
    }
    // No approval step any more (user, 09/11/2026): older settings files lose their approval block on save.
    delete next.approval;
    next.research = changes.research;
    next.metricool = changes.metricool;
    // Own browser (core/setup/own-browser.mjs): mode own (only), headless, profile_dir (workspace/browser-profile by default).
    const bro = validateBrowserSettings(input.browser, cur.browser || {});
    if (bro) next.browser = bro;
    if (changes.remove_watermark.providers) next.remove_watermark.providers = changes.remove_watermark.providers;
    writeJson(file, next);
    return next;
  });
}

// ----- Metricool brands: workspace/metricool-brands.json (this machine and this Metricool account; never in git) -----
// Refreshed at the start of every Create & publish run from the agent's Metricool getBrandSettings (metricool-mcp.mjs
// sync-brands), so the tool works with any account. Each brand: name, blog_id, timezone, networks, skill_id
// (the id of its folder skills/brands/<id>, set by mapMetricoolBrands), removed (gone from the account). Every brand is included: it gets posts
// only when it is linked to a usable skill.
// config/metricool-brands.example.json shows the shape. No file yet = no brands ("Run once to load Metricool brands").
export const metricoolFile = () => path.join(workspace, 'metricool-brands.json');
export const metricoolBrands = () => readJson(metricoolFile(), { version: 1, account: {}, brands: [], never_synced: true });
// A Metricool blog that is gone from the account (removed by sync-brands): never a target.
export function removedBlog(blogId) {
  let list = [];
  try { list = metricoolBrands().brands || []; } catch {}
  return list.find((b) => String(b.blog_id) === String(blogId) && b.removed === true) || null;
}
export function saveMetricoolBrands(input) {
  const list = Array.isArray(input?.brands) ? input.brands : null;
  if (!list) throw new Error('The brands list is missing.');
  const secrets = secretProblems(input);
  if (secrets.length) throw new Error(`Tokens/passwords are not stored: ${secrets.join('; ')}.`);
  let current = {};
  try { current = metricoolBrands(); } catch {}
  if (input.account !== undefined && (!input.account || typeof input.account !== 'object' || Array.isArray(input.account))) throw new Error('account must be an object.');
  const account = { ...(current.account || {}), ...(input.account || {}) };
  if (account.brand_limit !== undefined && account.brand_limit !== null && account.brand_limit !== '') {
    const n = typeof account.brand_limit === 'string' && /^\d+$/.test(account.brand_limit.trim()) ? Number(account.brand_limit) : account.brand_limit;
    if (!Number.isInteger(n) || n < 1) throw new Error('account.brand_limit must be an integer >= 1.');
    account.brand_limit = n;
  }
  if (account.brand_limit && list.filter((b) => !b?.removed).length > account.brand_limit) throw new Error(`The Metricool plan only has ${account.brand_limit} brands (account.brand_limit), the list has ${list.length}.`);
  const names = new Set(), skills = new Set();
  const brands = list.map((b, i) => {
    if (!b || typeof b !== 'object') throw new Error(`Brand #${i + 1} is invalid.`);
    const name = String(b.name || '').trim();
    if (!name) throw new Error(`Brand #${i + 1} has no name.`);
    const key = name.normalize('NFC').toLowerCase();
    if (names.has(key)) throw new Error(`Brand name "${name}" is duplicated.`);
    names.add(key);
    const timezone = String(b.timezone || '').trim();
    if (!validTimeZone(timezone)) throw new Error(`Brand "${name}": timezone "${timezone}" is not a valid IANA timezone (e.g. America/New_York).`);
    const skill_id = b.skill_id ? String(b.skill_id).trim() : null;
    if (skill_id) { if (skills.has(skill_id)) throw new Error(`skill_id "${skill_id}" is assigned to more than one brand.`); skills.add(skill_id); }
    const accounts = {}; if (b.accounts && typeof b.accounts === 'object') for (const [k, v] of Object.entries(b.accounts)) if (typeof v === 'string' && v.trim()) accounts[String(k).toLowerCase()] = v.trim().slice(0, 120);
    return { name, blog_id: String(b.blog_id || '').trim(), timezone, networks: [].concat(b.networks || []).map(String).filter(Boolean), ...(Object.keys(accounts).length ? { accounts } : {}), skill_id, ...(normalizeWebsite(b.website) ? { website: normalizeWebsite(b.website) } : {}),
      ...(b.removed === true ? { removed: true } : {}), last_checked: String(b.last_checked || '').trim() };
  });
  const next = { version: 1, account, brands, ...(input.updated_at || current.updated_at ? { updated_at: String(input.updated_at || current.updated_at) } : {}) };
  const file = path.join(workspace, 'metricool-brands.json');
  withLock(file, () => writeJson(file, next));
  return next;
}
// sync-brands: the agent's Metricool getBrandSettings answer (any JSON shape it returns: an array, or { data | brands |
// items: [...] }) rewrites workspace/metricool-brands.json. Kept per blog_id: skill_id. A brand gone from the account stays listed with removed: true (and is never sent to); new brands come in
// unlinked. Only names/ids/timezones/networks are read; nothing that looks like a token is stored.
const NET_KEYS = ['facebook', 'instagram', 'twitter', 'linkedin', 'tiktok', 'youtube', 'pinterest', 'threads', 'bluesky', 'gmb'];
// A website from Metricool or typed by the person: http(s) URL (a bare domain gets https://); '' when it is not one.
export function normalizeWebsite(v) {
  let s = String(v ?? '').trim();
  if (!s || /\s/.test(s)) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.origin + '/' : ''; } catch { return ''; }
}
// Metricool's network names -> this tool's (check-skill NETWORKS): twitter = x, gmb = gbp
const METRICOOL_NET = { twitter: 'x', gmb: 'gbp' };
export const toolNetwork = (n) => METRICOOL_NET[String(n).toLowerCase()] || String(n).toLowerCase();
// The public page of a connected account, when the account value says enough (page id, handle, organisation urn, channel id).
export function channelUrl(network, account) {
  const a = String(account || '').trim().replace(/^@/, ''); if (!a) return '';
  const org = /^urn:li:organization:(\d+)$/.exec(a);
  switch (network) {
    case 'facebook': return 'https://www.facebook.com/' + a;
    case 'instagram': return 'https://www.instagram.com/' + a + '/';
    case 'pinterest': return 'https://www.pinterest.com/' + a + '/';
    case 'tiktok': return 'https://www.tiktok.com/@' + a;
    case 'x': return 'https://x.com/' + a;
    case 'threads': return 'https://www.threads.net/@' + a;
    case 'youtube': return /^UC[\w-]{20,}$/.test(a) ? 'https://www.youtube.com/channel/' + a : 'https://www.youtube.com/@' + a;
    case 'linkedin': return org ? 'https://www.linkedin.com/company/' + org[1] : '';
    default: return '';
  }
}
export function parseBrandSettings(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const list = Array.isArray(data) ? data : [data?.data, data?.brands, data?.items, data?.result, data?.data?.brands].find(Array.isArray) || (data && (data.id || data.blogId) ? [data] : []);
  return list.filter((b) => b && typeof b === 'object').map((b) => {
    // getBrandSettings answers { networksData: { facebookData: <page id>, instagramData: <handle>, ... } }: a filled value = connected.
    const fromData = b.networksData && typeof b.networksData === 'object' ? Object.entries(b.networksData).filter(([, v]) => v).map(([k]) => k.replace(/Data$/, '')) : [];
    const nets = fromData.length ? fromData : Array.isArray(b.networks) ? b.networks.map((n) => (typeof n === 'string' ? n : n?.network || n?.name)).filter(Boolean)
      : NET_KEYS.filter((k) => { const v = b[k] ?? b[`${k}Connected`] ?? b[`${k}Account`]; return v && v !== 'false' && !(typeof v === 'object' && !Object.keys(v).length); });
    const accounts = {};
    if (b.networksData && typeof b.networksData === 'object') for (const [k, v] of Object.entries(b.networksData)) if (v && typeof v !== 'object') accounts[METRICOOL_NET[k.replace(/Data$/, '').toLowerCase()] || k.replace(/Data$/, '').toLowerCase()] = String(v).trim().slice(0, 120);
    return {
      accounts,
      blog_id: String(b.blogId ?? b.blog_id ?? b.id ?? '').trim(),
      name: String(b.label ?? b.title ?? b.name ?? b.brandName ?? '').trim(),
      timezone: String(b.timezone ?? b.timeZone ?? '').trim(),
      networks: [...new Set(nets.map((n) => toolNetwork(n)))],
      user_id: String(b.userId ?? b.ownerUserId ?? b.user_id ?? '').trim(),
      website: normalizeWebsite(b.domain ?? b.website ?? b.url ?? b.siteUrl ?? b.websiteUrl ?? ''),
    };
  }).filter((b) => b.blog_id && b.name);
}
export function syncMetricoolBrands(raw, now = new Date()) {
  const found = parseBrandSettings(raw);
  if (!found.length) throw new Error('No Metricool brands found in the getBrandSettings answer.');
  const cur = metricoolBrands();
  const old = new Map((cur.brands || []).map((b) => [String(b.blog_id), b]));
  const brands = found.map((f) => {
    const o = old.get(f.blog_id) || {};
    const timezone = validTimeZone(f.timezone) ? f.timezone : validTimeZone(o.timezone) ? o.timezone : DEFAULT_TZ;
    return { name: f.name, blog_id: f.blog_id, timezone, networks: f.networks.length ? f.networks : (o.networks || []), ...(Object.keys(f.accounts || {}).length ? { accounts: f.accounts } : o.accounts ? { accounts: o.accounts } : {}), skill_id: o.skill_id || null,
      ...(f.website || o.website ? { website: f.website || o.website } : {}), last_checked: today(TOOL_TZ, now) };
  });
  const removed = (cur.brands || []).filter((b) => !found.some((f) => f.blog_id === String(b.blog_id))).map((b) => ({ ...b, removed: true, skill_id: b.skill_id || null }));
  const user = found.find((f) => f.user_id)?.user_id;
  const account = { ...(cur.account || {}), ...(user ? { user_id: user } : {}), synced_at: now.toISOString() };
  // Names must stay unique: a removed brand that shares a name with a current one gets a suffix.
  for (const r of removed) if (brands.some((b) => b.name.toLowerCase() === r.name.toLowerCase())) r.name = `${r.name} (removed ${r.blog_id})`;
  const saved = saveMetricoolBrands({ version: 1, account, brands: [...brands, ...removed], updated_at: now.toISOString() });
  return { ...saved, added: brands.filter((b) => !old.has(b.blog_id)).map((b) => b.name), removed: removed.map((b) => b.name) };
}

// The skills live INSIDE the tool (skills/, a fixed folder in the tool; env SA_SKILLS_ROOT is test-only):
//   <skillsRoot>/_core/            the shared CORE (SKILL.md, README.md, standard/, references/, templates/, agents/), read-only for the scan
//   <skillsRoot>/brands/<id>/      one brand ("dir"): brand.json, brief.md, rules/ (manual.md = hand-written, never overwritten), sources/, assets/
//   scripts/skill/                 the shared scripts (check-skill, check-post, clean-image, manifest, ...), called with --brand <id>
// Posts, published, covers and the register are NOT here: they are the tool's runtime data under workspace/.
export const BRAND_FILES = ['brief.md', 'brand.json'];
const dirsOf = (p, test = () => true) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && test(path.join(p, e.name))).map((e) => path.join(p, e.name)); } catch { return []; } };
export const coreDirOf = (s = settings()) => path.join(s.skillsRoot, '_core');
export const brandsDirOf = (s = settings()) => path.join(s.skillsRoot, 'brands');
export const skillRootOf = (_dir) => coreDirOf(); // where SKILL.md, references/ and templates/ are (one CORE for every brand)
export const isSkillDir = (dir) => BRAND_FILES.every((f) => fs.existsSync(path.join(dir, f))) && fs.existsSync(path.join(skillRootOf(dir), 'SKILL.md'));
export const skillIdOf = (dir) => path.basename(path.resolve(dir));
// The scripts of the skill: the tool's own scripts/skill/ (env SA_SKILL_SCRIPTS replaces that folder in tests). They always take --brand <id>
// (check-skill, check-post, mark-published, manifest, product-source, sync-product-links); clean-image takes no --brand.
export const skillScriptsDir = () => process.env.SA_SKILL_SCRIPTS ? path.resolve(process.env.SA_SKILL_SCRIPTS) : path.join(toolRoot, 'scripts', 'skill');
export const skillScript = (_dir, name) => path.join(skillScriptsDir(), name);
export const skillScriptArgs = (dir, args = []) => [...args, '--brand', skillIdOf(dir)];
// Brand folders (<skillsRoot>/brands/*) that have brand.json.
export const brandDirsIn = (brandsDir) => dirsOf(brandsDir, (d) => fs.existsSync(path.join(d, 'brand.json')));

const samePath = (x, y) => path.resolve(x).toLowerCase() === path.resolve(y).toLowerCase();
// The brand folder of a Metricool brand: its skill_id (a key of metricool-brands.json) names skills/brands/<skill_id>. Nothing else points a brand at a folder.
export const brandDirOfMetricool = (m, s = settings()) => (m?.skill_id ? path.join(brandsDirOf(s), m.skill_id) : '');

// Every brand of the Metricool account with its skill (status, missing items, timezone check). The skill is found by its skill_id (skills/brands/<skill_id>).
export function brandOverview(found = discoverBrands()) {
  const cfg = metricoolBrands();
  const brands = (cfg.brands || []).map((m) => {
    const dir = brandDirOfMetricool(m);
    const skill = dir ? found.brands.find((b) => samePath(b.dir, dir)) : null;
    // tz_mismatch (informational): cadence.timezone (audience, where times are planned) differs from the Metricool brand;
    // metricool-csv.mjs converts every posting time, so it is not an error. tz_conflict: the skill's metricool.timezone
    // disagrees with the Metricool brand's timezone (a wrong setting: times would be converted to the wrong zone).
    const tz_mismatch = !!(skill && m.timezone && skill.timezone && skill.timezone !== m.timezone);
    // The Metricool timezone comes only from the synced list; a copy in brand.json is not compared any more.
    const tz_conflict = false;
    return { ...m, skill: skill ? { id: skill.id, brand: skill.brand, enabled: skill.enabled, ready: skill.ready, usable: skill.usable, problems: skill.problems, timezone: skill.timezone, metricool_timezone: skill.metricool_timezone || '' } : null, skill_missing: !!(m.skill_id && !skill), tz_mismatch, tz_conflict };
  });
  return { account: cfg.account || {}, updated_at: cfg.updated_at || null, never_synced: !cfg.updated_at, brands };
}

// ----- text cleaning -----
// Facebook pads captions with U+034F (combining grapheme joiner) and zero-width characters; the brand's check-post
// also rejects bidi marks, U+FEFF, U+FFFD and U+00A0.
const HIDDEN = /[͏​-‏‪-‮⁠-⁤⁦-⁩﻿­]/g;
export function cleanText(text) {
  const before = String(text ?? '');
  const hidden = (before.match(HIDDEN) || []).length;
  const nbsp = (before.match(/ /g) || []).length;
  let t = before.replace(HIDDEN, '').replace(/ /g, ' ').replace(/\r\n?/g, '\n').normalize('NFC');
  t = t.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: t, removed: hidden, nbsp };
}
export const hasHidden = (t) => /[͏​-‏‪-‮⁠-⁤⁦-⁩﻿� ­]/.test(t);

// ----- CSV (RFC 4180) -----
export function parseCsv(text) {
  const rows = []; let row = [], field = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}
const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// Written with a BOM so Excel opens Vietnamese correctly (as the neon-competitors prototype).
export const toCsv = (rows) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';

// ----- brand skill folders -----
export function projectSection(md, n) {
  const m = md.match(new RegExp(`^## ${n}\\.[^\\n]*\\n([\\s\\S]*?)(?=^## \\d+\\.|$(?![\\s\\S]))`, 'm'));
  return m ? m[1].trim() : '';
}
// The value only: a trailing note in parentheses or an HTML comment is cut ("#DreamyVows (người dùng chốt ...)" -> "#DreamyVows").
export const projectField = (md, label) => (md.match(new RegExp(`^- ${label}(?: \\(\\*\\))?:\\s*(.+)$`, 'm'))?.[1] || '')
  .replace(/\s*<!--.*?-->/g, '').replace(/\s+\([^()]*\)\s*$/, '').trim();

// Languages that are POSTED: every lang of the enabled channels (brand.json channels[]).
export function brandLanguages(social) {
  const langs = new Set();
  for (const c of social.channels || []) if (c.enabled) for (const l of [].concat(c.lang || [])) langs.add(l);
  return [...langs];
}
export const postedLangs = brandLanguages;
// Reviewer-only languages (brand.json language_policy.review_langs, e.g. ["vn"]): a content-<lang>.txt is written and
// checked for the approver to read, but it is NEVER posted: not in the post text, the preview's posted text, the
// catalog's posted captions or the Metricool CSV. A posted language is never also a review language.
export function reviewLanguages(social) {
  const posted = new Set(brandLanguages(social));
  return [...new Set([].concat(social?.language_policy?.review_langs || []).map((l) => String(l).trim()).filter((l) => /^[a-z]{2}$/.test(l) && !posted.has(l)))];
}
export const reviewLangs = reviewLanguages;

// ----- AI labels: never on a post (user rule). Captions and CSV Text are refused when they carry one. -----
// "AI" in upper case is a label; lower-case "ai" in Vietnamese means "who", so Vietnamese patterns need upper-case AI
// (or "trí tuệ nhân tạo"). Text is compared without diacritics.
const AI_TAGS = /^(ai|a\.i|ai\w*(generated|art|artwork|artist|image|images|photo|photos|photography|created|made|design|assisted|edit|edited|render|rendered|illustration|picture)|(made|created|generated|designed|drawn|edited|done|tao|lam|ve)(with|by|bang|boi|voi)ai|generativeai|midjourney|dalle\d*|stablediffusion|anhai|hinhai|tranhai)$/;
export function aiLabelHits(text) {
  const raw = String(text || '').normalize('NFC');
  const marked = raw.replace(/(?<![\p{L}\p{N}_])A\.?I\.?(?![\p{L}\p{N}_])/gu, '§AI§');
  const s = marked.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const hits = [];
  for (const m of s.matchAll(/#([\p{L}\p{N}_.]+)/gu)) if (AI_TAGS.test(m[1].replace(/§/g, '').replace(/\.$/, ''))) hits.push(`#${m[1].replace(/§/g, '')}`);
  const EAI = '(?:§ai§|\\bai\\b|artificial intelligence)', VAI = '(?:§ai§|tri tue nhan tao)';
  const patterns = [
    new RegExp(`\\b(?:made|created|generated|produced|designed|rendered|edited|enhanced|crafted|built|drawn|illustrated|powered|imagined|done)\\s+(?:with|by|using|via|through)\\s+(?:an?\\s+|the\\s+help\\s+of\\s+|the\\s+)?${EAI}`),
    new RegExp(`${EAI}[\\s-]*(?:generated|created|made|art|artwork|image|images|photo|photos|render|rendered|assisted|edited|enhanced|illustration|picture)\\b`),
    new RegExp(`\\bgenerative\\s+${EAI}`),
    new RegExp(`\\b(?:tao|lam|ve|sinh|dung|thiet ke|chinh sua|che|xu ly|minh hoa)(?:\\s+ra)?\\s+(?:bang|boi|voi|tu|nho|qua)\\s+(?:cong nghe\\s+|cong cu\\s+)?${VAI}`),
    new RegExp(`\\bminh\\s+hoa[^\\n]{0,60}${VAI}`),
    new RegExp(`\\b(?:anh|hinh|hinh anh|tranh|buc anh)\\s+${VAI}`),
    new RegExp(`${VAI}\\s+(?:tao|ve|sinh|lam|thiet ke)\\b`),
    new RegExp(`\\b(?:do|boi)\\s+${VAI}\\s`),
  ];
  for (const re of patterns) { const m = s.match(re); if (m) hits.push(m[0].replace(/§ai§/g, 'AI').trim()); }
  return [...new Set(hits)];
}

// ----- secrets: keys and values that look like a token/password (brand.json, metricool-brands.json) -----
// Only real secret keys (token, secret, password, api key, access key, x-mc-auth, bearer, cookie, credentials,
// authorization); "author", "session_note", "auth_owner" are fine.
const SECRET_WORDS = new Set(['token', 'tokens', 'secret', 'secrets', 'password', 'passwords', 'passwd', 'pwd', 'bearer', 'cookie', 'cookies', 'credential', 'credentials', 'authorization']);
const SECRET_JOINED = /(apikey|accesskey|secretkey|privatekey|clientsecret|accesstoken|refreshtoken|xmcauth|authtoken|sessiontoken|sessionid|sessioncookie)/;
export function secretKey(k) {
  const words = String(k).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((w) => SECRET_WORDS.has(w)) || SECRET_JOINED.test(words.join(''));
}
export const looksLikeToken = (v) => typeof v === 'string' && (/^\s*bearer\s+\S{10,}/i.test(v) || (!/\s/.test(v) && !/^https?:\/\//.test(v)
  && (/^(EAA|sk-|ghp_|gho_|github_pat_|xox[bp]-|ya29\.|AKIA)/.test(v) || (v.length >= 40 && /^[A-Za-z0-9_\-.=+]+$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v)))));
export function secretProblems(value, at = '') {
  const found = [];
  if (Array.isArray(value)) value.forEach((x, i) => found.push(...secretProblems(x, `${at}[${i}]`)));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) {
    if (secretKey(k)) found.push(`field "${at}${k}" looks like a token/password`);
    found.push(...secretProblems(v, `${at}${k}.`));
  } else if (looksLikeToken(value)) found.push(`value at "${at.replace(/\.$/, '')}" looks like a token`);
  return found;
}

// The brand's avatar for previews and Overview, always a file inside the skill folder: the Facebook page avatar
// (assets/social/facebook/avatar.*), else a logo listed in sources/manifest.json, else an icon or
// logo in assets/logo/ (*-icon first). '' when there is none (the app shows the first letter).
const AVATAR_EXT = /\.(png|jpe?g|webp|svg)$/i;
export function brandAvatar(dir) {
  const base = path.join(dir, 'sources');
  const ok = (f) => f && AVATAR_EXT.test(f) && inside(dir, f) && fs.existsSync(f) && fs.statSync(f).isFile();
  const fb = path.join(dir, 'assets', 'social', 'facebook');
  for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'svg']) if (ok(path.join(fb, `avatar.${ext}`))) return path.join(fb, `avatar.${ext}`);
  try {
    const m = readJson(path.join(base, 'manifest.json'));
    const list = (Array.isArray(m) ? m : m.files || m.entries || m.assets || []).map((e) => (typeof e === 'string' ? e : e?.path || e?.file || '')).filter((p) => /logo/i.test(p));
    for (const p of list.sort((a, b) => /icon/i.test(b) - /icon/i.test(a))) { const f = path.resolve(base, p); if (ok(f)) return f; const g = path.resolve(dir, p); if (ok(g)) return g; }
  } catch {}
  const logo = path.join(dir, 'assets', 'logo');
  try {
    const files = fs.readdirSync(logo).filter((n) => AVATAR_EXT.test(n)).sort((a, b) => /icon/i.test(b) - /icon/i.test(a) || /\.svg$/i.test(b) - /\.svg$/i.test(a));
    if (files.length && ok(path.join(logo, files[0]))) return path.join(logo, files[0]);
  } catch {}
  return '';
}
// The page name a post shows: the enabled Facebook channel's DISPLAY name (channel.name / page_name, when the skill sets one),
// else the brand name. Never the channel's `account`: that is the username (e.g. "dreamyvows.neon"), not the page name.
export const pageName = (social) => {
  const fb = (social?.channels || []).find((c) => c?.enabled && c.network === 'facebook');
  return String(fb?.name || fb?.page_name || fb?.display_name || social?.brand || '');
};

// ----- per-brand overrides kept IN THE TOOL (skills are read-only) -----
// workspace/brands/<id>.json { posts_per_day, paused, sources_add[], sources_disabled[] } is merged over the skill's
// brand.json wherever the tool reads cadence, sources or enabled (brandSocial). The app's Brand Edit panel
// saves here; the skill folder is never changed.
export const brandOverrideFile = (id) => path.join(workspace, 'brands', `${id}.json`);
const SRC_ID = /^[a-z0-9][a-z0-9-]*$/;
export function normalizeOverride(input = {}) {
  const o = input && typeof input === 'object' ? input : {};
  const ppd = o.posts_per_day === null || o.posts_per_day === undefined || o.posts_per_day === '' ? null : Number(o.posts_per_day);
  if (ppd !== null && !(Number.isInteger(ppd) && ppd >= 1 && ppd <= 20)) throw new Error('posts_per_day must be a whole number from 1 to 20.');
  const add = [];
  for (const x of Array.isArray(o.sources_add) ? o.sources_add : []) {
    let u; try { u = new URL(String(x?.url || '')); } catch { throw new Error(`Source URL "${x?.url || ''}" is not a link.`); }
    if (!/^https?:$/.test(u.protocol)) throw new Error(`Source URL "${x.url}" must start with http(s)://`);
    const id = String(x.id || '');
    if (!SRC_ID.test(id)) throw new Error(`Source id "${id}" must be lower-case letters, digits and dashes.`);
    if (add.some((a) => a.id === id)) continue;
    add.push({ id, name: String(x.name || id).slice(0, 120), platform: String(x.platform || (/facebook.com/.test(u.host) ? 'facebook' : '')), url: u.href, enabled: true, what_to_take: String(x.what_to_take || ''), notes: String(x.notes || '') });
  }
  const disabled = [...new Set((Array.isArray(o.sources_disabled) ? o.sources_disabled : []).map(String).filter((s) => SRC_ID.test(s)))];
  // Album size per post (posts.images_per_post [min, max], 1-4); missing = the tool default (settings posts.images_per_post).
  const ipp = o.posts?.images_per_post;
  const album = Array.isArray(ipp) && ipp.length === 2 && ipp.every((x) => Number.isInteger(x) && x >= 1 && x <= 4) && ipp[0] <= ipp[1] ? { posts: { images_per_post: ipp } } : {};
  // Networks this brand posts to (subset of POST_NETWORKS); null = the skill's own channels.
  const chans = Array.isArray(o.channels) ? [...new Set(o.channels.map((c) => canonNetwork(c)).filter((c) => POST_NETWORKS.includes(c)))] : null;
  const cs = normalizeChannelSettings(o.channel_settings);
  return { posts_per_day: ppd, paused: o.paused === true, video_notes: normalizeVideoNotes(o.video_notes), channels: chans && chans.length ? chans : null, ...(Object.keys(cs).length ? { channel_settings: cs } : {}), sources_add: add, sources_disabled: disabled, ...album, suggested: normalizeSuggested(o.suggested), dismissed_suggestions: normalizeDismissed(o.dismissed_suggestions) };
}
// Default notes of the Videos Create tab: { mode: core|reelfast_default (reelfast_default = send only the brand / collection notes and Reelfast's own Auto style), default, collections: { <collection handle>: note }, voice: auto|both|voiceover|none, voice_clause }, notes trimmed to 500 characters, empty ones dropped.
function normalizeVideoNotes(v) {
  const t = (x) => String(x ?? '').trim().slice(0, 500), cols = {};
  for (const [h, n] of Object.entries(v && typeof v.collections === 'object' && v.collections ? v.collections : {})) if (t(h) && t(n)) cols[t(h).slice(0, 120)] = t(n);
  return { mode: v?.mode === 'reelfast_default' ? 'reelfast_default' : 'core', default: t(v?.default), collections: cols, voice: ['auto', 'both', 'voiceover', 'none'].includes(v?.voice) ? v.voice : 'auto', voice_clause: String(v?.voice_clause ?? '').trim().slice(0, 500) };
}
export { POST_NETWORKS }; // the networks the Metricool MCP route can send: the capability table scripts/networks.mjs
export function readBrandOverride(id) {
  try { return normalizeOverride(readJson(brandOverrideFile(id), {})); } catch { return normalizeOverride({}); }
}
// The brand Edit save never carries the suggestions: they are kept as they are on disk (only the suggest/accept/dismiss functions below change them).
export function saveBrandOverride(id, input) {
  if (!SRC_ID.test(String(id || ''))) throw new Error(`Bad brand id "${id}".`);
  const checked = normalizeOverride(input);
  const file = brandOverrideFile(id);
  let ov = checked;
  withLock(file, () => {
    const cur = readBrandOverride(id);
    ov = { ...checked, suggested: input && 'suggested' in input ? checked.suggested : cur.suggested, dismissed_suggestions: input && 'dismissed_suggestions' in input ? checked.dismissed_suggestions : cur.dismissed_suggestions };
    writeJson(file, { ...ov, updated: stamp() });
  });
  return { id, file, override: ov };
}

// ----- suggested sources: new pages the agent found OUTSIDE the user's list (Research with nothing left to crawl) -----
// workspace/brands/<id>.json suggested[] { id, name, platform, url, reason, found_at } and dismissed_suggestions[] (ids and url keys, never suggested again).
// Written only by suggestSource / acceptSuggestions / dismissSuggestions (sources.mjs suggest|accept|dismiss, POST /api/sources/accept|dismiss), under the same file lock.
export const SUGGEST_PLATFORMS = ['instagram', 'pinterest', 'facebook', 'etsy', 'houzz'];
export const MAX_SUGGEST_PER_RUN = 5; // per brand per run (counted per calendar day: a run is one day's research)
// Same page, same key: host without www, path without a trailing slash, query without tracking parameters, no hash.
export function urlKey(raw) {
  let u; try { u = new URL(String(raw || '')); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  const q = [...u.searchParams.entries()].filter(([k]) => !/^(utm_|fbclid|igshid|mibextid|ref$|rdid)/i.test(k)).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => `${k}=${v}`).join('&');
  return u.hostname.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/+$/, '').toLowerCase() + (q ? `?${q}` : '');
}
function normalizeSuggested(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const key = urlKey(x?.url), id = String(x?.id || '');
    if (!key || !SRC_ID.test(id) || out.some((y) => y.id === id || urlKey(y.url) === key)) continue;
    out.push({ id, name: String(x.name || id).slice(0, 120), platform: SUGGEST_PLATFORMS.includes(String(x.platform)) ? String(x.platform) : '', url: new URL(x.url).href, reason: String(x.reason || '').slice(0, 300), found_at: String(x.found_at || '') });
  }
  return out;
}
function normalizeDismissed(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((v) => String(v || '').trim()).filter(Boolean))].slice(-500);
}
const sugSlug = (key) => ('sug-' + key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).slice(0, 48).replace(/-$/, '');
export function listSuggested(id) {
  const ov = readBrandOverride(id);
  return { suggested: ov.suggested, dismissed: ov.dismissed_suggestions.length };
}
// knownUrls / knownIds: every source the brand already has (skill + added in the tool, enabled or not), so a suggestion never repeats one.
export function suggestSource(id, input = {}, { knownUrls = [], knownIds = [], now = new Date() } = {}) {
  if (!SRC_ID.test(String(id || ''))) throw new Error(`Bad brand id "${id}".`);
  let u; try { u = new URL(String(input.url || '')); } catch { throw new Error(`Suggested URL "${input.url || ''}" is not a link.`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error(`Suggested URL "${input.url}" must start with http(s)://`);
  const platform = String(input.platform || '').toLowerCase();
  if (!SUGGEST_PLATFORMS.includes(platform)) throw new Error(`Suggested platform "${input.platform || ''}" must be one of ${SUGGEST_PLATFORMS.join(', ')}.`);
  const name = String(input.name || '').trim().slice(0, 120);
  if (!name) throw new Error('Suggested page needs a name.');
  const reason = String(input.reason || '').trim().slice(0, 300);
  if (!reason) throw new Error('Suggested page needs a short reason.');
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|igshid|mibextid|ref$|rdid)/i.test(k)) u.searchParams.delete(k);
  const key = urlKey(u.href), file = brandOverrideFile(id), day = now.toISOString().slice(0, 10);
  return withLock(file, () => {
    const cur = readBrandOverride(id);
    const skip = (why) => ({ added: false, reason: why, url: u.href });
    if (cur.dismissed_suggestions.includes(key)) return skip('dismissed');
    if (cur.suggested.some((x) => urlKey(x.url) === key)) return skip('already suggested');
    if ([...knownUrls, ...cur.sources_add.map((x) => x.url)].some((x) => urlKey(x) === key)) return skip('already a source');
    if (cur.suggested.filter((x) => String(x.found_at).startsWith(day)).length >= MAX_SUGGEST_PER_RUN) return skip(`limit: ${MAX_SUGGEST_PER_RUN} suggestions per brand per run`);
    const taken = new Set([...knownIds, ...cur.sources_add.map((x) => x.id), ...cur.suggested.map((x) => x.id)]);
    let sid = sugSlug(key); const base = sid;
    for (let n = 2; taken.has(sid) || cur.dismissed_suggestions.includes(sid); n++) sid = `${base.slice(0, 44)}-${n}`;
    const item = { id: sid, name, platform, url: u.href, reason, found_at: now.toISOString() };
    writeJson(file, { ...cur, suggested: [...cur.suggested, item], updated: stamp() });
    return { added: true, suggestion: item, pending: cur.suggested.length + 1 };
  });
}
// Accept = move the suggestions into sources_add as ordinary user sources (enabled, crawled by the next run). Unknown ids are ignored.
export function acceptSuggestions(id, ids = []) {
  if (!SRC_ID.test(String(id || ''))) throw new Error(`Bad brand id "${id}".`);
  const want = new Set((Array.isArray(ids) ? ids : []).map(String));
  const file = brandOverrideFile(id);
  return withLock(file, () => {
    const cur = readBrandOverride(id);
    const take = cur.suggested.filter((x) => want.has(x.id));
    if (!take.length) return { accepted: [], pending: cur.suggested.length };
    const add = [...cur.sources_add];
    const accepted = [];
    for (const x of take) {
      if (add.some((a) => urlKey(a.url) === urlKey(x.url))) continue;
      const item = { id: x.id, name: x.name, platform: x.platform, url: x.url, enabled: true, what_to_take: '', notes: x.reason ? `suggested: ${x.reason}` : '' };
      add.push(item); accepted.push(item);
    }
    const next = normalizeOverride({ ...cur, sources_add: add, suggested: cur.suggested.filter((x) => !want.has(x.id)) });
    writeJson(file, { ...next, updated: stamp() });
    return { accepted: accepted.map((x) => ({ id: x.id, name: x.name, platform: x.platform, url: x.url })), pending: next.suggested.length };
  });
}
// Dismiss = drop the suggestion and remember its id and URL: it is never suggested again.
export function dismissSuggestions(id, ids = []) {
  if (!SRC_ID.test(String(id || ''))) throw new Error(`Bad brand id "${id}".`);
  const want = new Set((Array.isArray(ids) ? ids : []).map(String));
  const file = brandOverrideFile(id);
  return withLock(file, () => {
    const cur = readBrandOverride(id);
    const gone = cur.suggested.filter((x) => want.has(x.id));
    if (!gone.length) return { dismissed: [], pending: cur.suggested.length };
    const next = normalizeOverride({ ...cur, suggested: cur.suggested.filter((x) => !want.has(x.id)), dismissed_suggestions: [...cur.dismissed_suggestions, ...gone.flatMap((x) => [x.id, urlKey(x.url)])] });
    writeJson(file, { ...next, updated: stamp() });
    return { dismissed: gone.map((x) => x.id), pending: next.suggested.length };
  });
}
// The skill's brand.json with the tool's override on top (a copy; the skill file is never written).
export function applyBrandOverride(social, ov) {
  const s = JSON.parse(JSON.stringify(social || {}));
  if (!ov) return s;
  if (ov.posts_per_day) s.cadence = { ...(s.cadence || {}), posts_per_day: ov.posts_per_day };
  if (ov.paused) { s.enabled = false; s.paused_in_tool = true; }
  if (ov.channels) {
    const cur = Array.isArray(s.channels) ? s.channels : [];
    const base = cur.find((x) => x && x.enabled) || cur[0] || {};
    const kept = cur.map((x) => ({ ...x, enabled: ov.channels.includes(canonNetwork(x.network)) }));
    for (const n of ov.channels) if (!kept.some((x) => canonNetwork(x.network) === n)) kept.push({ network: n, account: '', url: '', lang: base.lang || ['en'], enabled: true });
    s.channels = kept;
  }
  // Per-network settings (Pinterest board, YouTube made-for-kids...) ride on the channel as .settings.
  for (const [n, v] of Object.entries(ov.channel_settings || {})) {
    const ch = (s.channels || []).find((x) => canonNetwork(x.network) === n);
    if (ch) ch.settings = { ...(ch.settings || {}), ...v };
  }
  const off = new Set(ov.sources_disabled || []);
  if (off.size || (ov.sources_add || []).length) {
    s.research = { ...(s.research || {}) };
    const own = (Array.isArray(s.research.sources) ? s.research.sources : []).map((x) => (x && off.has(x.id) ? { ...x, enabled: false } : x));
    for (const a of ov.sources_add || []) if (!own.some((x) => x?.id === a.id)) own.push({ ...a, enabled: !off.has(a.id), added_in_tool: true });
    s.research.sources = own;
  }
  return s;
}
export const skillSocial = (dir) => readJson(path.join(dir, 'brand.json'));
// Default channels = every sendable network the brand has connected in Metricool; ticks in Edit brand (override.channels) narrow it down.
export function brandSocial(dir, id = skillIdOf(dir)) {
  const ov = readBrandOverride(id), s = applyBrandOverride(skillSocial(dir), ov);
  if (ov.channels) return s;
  let nets = [];
  try { nets = ((metricoolBrands().brands || []).find((b) => b.skill_id === id)?.networks || []).map((n) => String(n).toLowerCase()).filter((n) => DEFAULT_NETWORKS.includes(n)); } catch {} // only Facebook + Instagram are on by default; other networks are ticked by the person
  return nets.length ? applyBrandOverride(s, { channels: nets }) : s;
}

// One brand = one brand folder (<skillsRoot>/brands/<id>) with brief.md and brand.json, and SKILL.md in the CORE (<skillsRoot>/_core).
// Readiness is the skill's own check (scripts/check-skill.mjs --tool-ready, exit 0 = ready); the tool does not
// re-implement it. Usable (in the run) = enabled: true and ready.
export function inspectBrand(dir) {
  const id = skillIdOf(dir), skillRoot = skillRootOf(dir);
  const result = { id, dir, skillRoot, enabled: false, ready: false, usable: false, problems: [] };
  const missing = [...(fs.existsSync(path.join(skillRoot, 'SKILL.md')) ? [] : ['SKILL.md']), ...BRAND_FILES.filter((f) => !fs.existsSync(path.join(dir, f)))];
  if (missing.length) { result.skip = `missing ${missing.join(', ')}`; return result; }
  let social;
  try { social = brandSocial(dir, id); } catch (e) { result.problems.push(`brand.json could not be read: ${e.message}`); return result; }
  result.brand = social.brand || '';
  result.enabled = social.enabled === true;
  result.paused = social.paused_in_tool === true;
  result.channels = (social.channels || []).filter((c) => c.enabled).map((c) => canonNetwork(c.network));
  // Required per-network settings still missing (Pinterest board, YouTube audience): the post skips that network until set.
  result.channel_missing = Object.fromEntries((social.channels || []).filter((c) => c.enabled).map((c) => [canonNetwork(c.network), missingConfig(c.network, c)]).filter(([, m]) => m.length));
  result.languages = brandLanguages(social);
  result.language_mode = social.language_policy?.mode || '';
  result.timezone = social.cadence?.timezone || '';
  result.posts_per_week = Number.isInteger(social.cadence?.posts_per_week) ? social.cadence.posts_per_week : null;
  result.posts_per_day = Number.isInteger(social.cadence?.posts_per_day) && social.cadence.posts_per_day > 0 ? social.cadence.posts_per_day : Number.isInteger(social.cadence?.posts_per_week) && social.cadence.posts_per_week > 0 ? Math.ceil(social.cadence.posts_per_week / 7) : 1;
  result.avatar = !!brandAvatar(dir);
  result.page_name = pageName(social);
  result.metricool_timezone = typeof social.metricool?.timezone === 'string' ? social.metricool.timezone.trim() : '';
  result.review_languages = reviewLanguages(social);
  result.sources = brandSources(social).map((x) => x.id);
  result.discovery_platforms = brandDiscovery(social).platforms.map((x) => x.id); // research.discovery: enabled platforms
  result.discovery_enabled = brandDiscovery(social).enabled && result.discovery_platforms.length > 0 && brandDiscovery(social).keywords.length + brandDiscovery(social).hashtags.length > 0; // runs automatically after the picked sources
  result.sources_info = brandSources(social).map((x) => ({ id: x.id, name: x.name, platform: x.platform, url: x.url }));
  result.ai_scenes_allowed = social.product_images?.ai_scenes_allowed !== false; // on unless explicitly false
  result.reference_redraw = social.product_images?.reference_redraw?.enabled === true; // scene-swap allowed (opt-in)
  const checker = skillScript(dir, 'check-skill.mjs');
  if (!fs.existsSync(checker)) result.problems.push('missing scripts/skill/check-skill.mjs');
  else {
    // The skill check is a child process (~170 ms per brand, paid by EVERY script call): its answer is kept for 60 s per brand, and dropped at once when a file it reads changes.
    const ck = readyCache(dir, [checker, path.join(dir, 'brief.md'), path.join(dir, 'brand.json'), path.join(skillRoot, 'SKILL.md'), path.join(dir, 'rules', 'manual.md')]);
    let ready, lines;
    if (ck.hit) ({ ready, lines } = ck.hit);
    else {
      const r = spawnSync(process.execPath, [checker, ...skillScriptArgs(dir, ['--tool-ready'])], { cwd: skillRoot, encoding: 'utf8', windowsHide: true });
      ready = r.status === 0; lines = String(r.stdout).split(/\r?\n/).filter((l) => /^\s+- |^(?:LỖI|ERROR) /.test(l)).map((l) => l.replace(/^\s+- /, 'missing: ').trim());
      ck.save({ ready, lines });
    }
    result.ready = ready;
    if (!result.ready) result.problems.push(...lines);
  }
  result.usable = result.enabled && result.ready;
  return result;
}

// Skill-check answers kept on disk (workspace/tmp/skill-ready.json), key = brand folder; valid 60 s and while the signature (mtime + size of the files given) is unchanged.
const READY_TTL = 60000;
function readyCache(dir, files) {
  if (process.env.SA_NO_READY_CACHE) return { hit: null, save() {} };
  const file = path.join(workspace, 'tmp', 'skill-ready.json');
  const sig = files.map((f) => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return '-'; } }).join('|');
  const all = readJson(file, {});
  const e = all[dir];
  const hit = e && e.sig === sig && Date.now() - e.at < READY_TTL ? e : null;
  return { hit, save(v) { try { all[dir] = { ...v, sig, at: Date.now() }; for (const key of Object.keys(all)) if (Date.now() - all[key].at > 600000) delete all[key]; fs.mkdirSync(path.dirname(file), { recursive: true }); writeJson(file, all); } catch {} } };
}
export function discoverBrands(s = settings()) {
  const root = s.skillsRoot;
  const dirs = brandDirsIn(brandsDirOf(s));
  if (!fs.existsSync(root)) return { root, brands: [], skipped: [{ dir: root, reason: 'skillsRoot does not exist' }] };
  const brands = [], skipped = [];
  for (const dir of dirs) {
    const b = inspectBrand(dir);
    if (b.skip) skipped.push({ dir: b.dir, reason: b.skip }); else brands.push(b);
  }
  return { root, brands, skipped };
}

// The brand by id, with its brand.json and brief.md; only usable (enabled, valid) brands unless allowDisabled.
export function loadBrand(id, { allowDisabled = false } = {}) {
  const { brands, root } = discoverBrands();
  const b = brands.find((x) => x.id === id);
  if (!b) throw new Error(`No brand "${id}" in ${root}.`);
  if (!allowDisabled && !b.usable) throw new Error(`Brand "${id}" is not usable: ${b.enabled ? b.problems.join('; ') : b.paused ? 'paused in the tool (Brand Edit)' : 'brand.json enabled: false'}.`);
  return { ...b, social: brandSocial(b.dir, b.id), project: fs.readFileSync(path.join(b.dir, 'brief.md'), 'utf8') };
}

// ----- runs, ideas, drafts -----
export const runDir = (brand, date) => path.join(workspace, 'runs', brand, date);

// The brand's crawl inputs: the sources the USER keeps in the tool (workspace/brands/<id>.json sources_add[], ticked ones), merged by
// applyBrandOverride with research.sources[] of brand.json, which now ships EMPTY (no sample links anywhere).
// Enabled ones only: (id, name, platform, url, what_to_take, notes).
export function brandSources(social) {
  return (Array.isArray(social.research?.sources) ? social.research.sources : [])
    .filter((x) => x && x.url && x.enabled === true && /^[a-z0-9][a-z0-9-]*$/.test(x.id || ''))
    .map((x) => ({ id: x.id, name: x.name || x.id, platform: x.platform || '', url: x.url, what_to_take: x.what_to_take || '', notes: x.notes || '' }));
}

// research.discovery of the brand's brand.json (skill standard): search more reference posts by keywords/hashtags on
// several platforms, keeping only posts whose product is a type the brand sells (product_fit). Enabled platforms only.
export const DISCOVERY_PLATFORMS = ['google', 'instagram', 'pinterest', 'facebook', 'etsy', 'houzz'];
// Not supported by the tool any more: a skill (or --platforms) that still names one is skipped with a one-line note, never an error.
export const RETIRED_PLATFORMS = ['tiktok', 'youtube', 'reddit'];
// force: use the skill's platforms/keywords/hashtags even when research.discovery.enabled is not true (not used by the app any more).
export function brandDiscovery(social, { force = false } = {}) {
  const d = social?.research?.discovery;
  const strs = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))] : []);
  const pf = d?.product_fit || {};
  const product_fit = { types: strs(pf.types), must_have: strs(pf.must_have), must_not: strs(pf.must_not) };
  if (!d || typeof d !== 'object' || (d.enabled !== true && !force)) return { enabled: false, platforms: [], keywords: [], hashtags: [], product_fit, max_per_platform: 0 };
  const platforms = (Array.isArray(d.platforms) ? d.platforms : []).filter((p) => p && p.enabled === true && DISCOVERY_PLATFORMS.includes(p.id)).map((p) => ({ id: p.id, notes: typeof p.notes === 'string' ? p.notes : '' }));
  const retired = (Array.isArray(d.platforms) ? d.platforms : []).filter((p) => p && p.enabled === true && RETIRED_PLATFORMS.includes(p.id)).map((p) => p.id);
  return { enabled: true, platforms, ...(retired.length ? { retired } : {}), keywords: strs(d.keywords), hashtags: strs(d.hashtags).map((h) => h.replace(/^#/, '')), product_fit, max_per_platform: Number.isInteger(d.max_per_platform) && d.max_per_platform > 0 ? d.max_per_platform : 0 /* 0 = no cap; kept only for old configs, never enforced */ };
}

export function latestRun(brand) {
  const dir = path.join(workspace, 'runs', brand);
  if (!fs.existsSync(dir)) return '';
  return fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
}
export const draftsRoot = path.join(workspace, 'drafts');
export function findDraft(id) {
  if (!/^[a-z0-9-]+$/.test(id || '')) throw new Error('Invalid draft id.');
  const brand = id.replace(/-\d{8}-\d{2}$/, '');
  const dir = path.join(draftsRoot, brand, id);
  if (!fs.existsSync(path.join(dir, 'draft.json'))) throw new Error(`No draft ${id}.`);
  return { dir, draft: readJson(path.join(dir, 'draft.json')), status: readJson(path.join(dir, 'status.json'), { status: 'preparing' }) };
}
export function setStatus(dir, status, extra = {}) {
  const file = path.join(dir, 'status.json');
  return withLock(file, () => {
    // tool_status = the last status the tool itself set (kept for the log).
    const next = { ...readJson(file, {}), ...extra, status, tool_status: status, updated: stamp() };
    writeJson(file, next);
    return next;
  });
}
export function listDrafts(brand) {
  const brands = brand ? [brand] : (fs.existsSync(draftsRoot) ? fs.readdirSync(draftsRoot) : []);
  const list = [];
  for (const b of brands) {
    const dir = path.join(draftsRoot, b);
    if (!fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir).sort()) {
      const d = path.join(dir, id);
      if (!fs.existsSync(path.join(d, 'draft.json'))) continue;
      list.push({ id, dir: d, draft: readJson(path.join(d, 'draft.json')), status: readJson(path.join(d, 'status.json'), { status: 'preparing' }) });
    }
  }
  return list;
}

// Longest run of shared words between two texts (copy check against a competitor caption).
export function sharedWords(a, b, n = 6) {
  const words = (t) => String(t || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const wb = words(b);
  const grams = new Set();
  for (let i = 0; i + n <= wb.length; i++) grams.add(wb.slice(i, i + n).join(' '));
  const wa = words(a), hits = [];
  for (let i = 0; i + n <= wa.length; i++) { const g = wa.slice(i, i + n).join(' '); if (grams.has(g)) hits.push(g); }
  return hits;
}
