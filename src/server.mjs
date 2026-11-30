// Social Autopilot's window (ui/) served on localhost, on macOS and Windows alike. A thin layer over scripts/: every
// read and write goes through the same functions the agents run (scripts/*.mjs), so the UI has no workflow
// logic of its own. core/launch.ps1 starts this file and finds it by /api/root. ONE fixed port (46283, no fallback;
// SA_PORT overrides, for tests). Default bind 0.0.0.0 (LAN, opened by the machine's IP); --local or SA_LOCAL=1 restricts it to 127.0.0.1 (--lan is still accepted). A login is ALWAYS
// required (src/auth.mjs): every page and API except the login page, /api/root and the one-time-token collect routes.
import { createServer } from "node:http";
import { spawn, execFile } from "node:child_process";
import { existsSync, readdirSync, mkdirSync, openSync, readFileSync, statSync, renameSync, appendFileSync, createReadStream, rmSync, writeFileSync } from "node:fs";
import { join, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { COOKIE, clientIp, createAuth, lanUrls, parseCookies, viaProxy } from "./auth.mjs";
import { createConfigApi } from "../core/setup/config-api.mjs";
import { PWSH, toolEnv, psCommand, findTool, runTool } from "../core/platform.mjs";
import { CODEX_FALLBACK, CLAUDE_GROUPS, parseCodexModels, AGY_FALLBACK, agyGroups, parseAgyModels } from "../scripts/agent-models.mjs";
import { homedir } from "node:os";
import { withReadSnapshot, workspace, discoverBrands, listDrafts, brandAvatar, readJson, rawSettings, saveSettings, settings, imageEngine, brandOverview, metricoolBrands, saveMetricoolBrands, linkMetricool, readBrandOverride, acceptSuggestions, dismissSuggestions } from "../scripts/lib.mjs";
import { summary } from "../scripts/draft-lib.mjs";
import { sendBody, sendStatic, thumbOf, sendThumb, thumbWidth, fingerprint } from "./perf.mjs";
import { previewOf } from "../scripts/preview.mjs";
import { cancel } from "../scripts/finalize.mjs";
import { readSocial, saveSocial, saveOverride } from "../scripts/social.mjs";
import { queueReport, writtenPost } from "../scripts/queue.mjs";
import { runProgress, progressOf, useQueueSource } from "./run-progress.mjs";
import { createCaptionPump } from "./caption-pump.mjs";
import { listItems, setItemStatus, readProgress, storeDir, storeIdeasFile, duplicatesFile, sourceAvatar, registryAll, resetRegistry } from "../scripts/store.mjs";
import { runPromptFor as runPromptForSpec, runBrands as runBrandsOf } from "../scripts/run-prompt.mjs";
import { listSources, defaultSource } from "../scripts/skills.mjs";
import { REGISTRY as PLATFORM_REGISTRY } from "../scripts/platforms/index.mjs";
import { redeem, tokenFor, MAX_BODY } from "../scripts/collect-transfer.mjs";
import { accounts } from "../core/setup/accounts.mjs";
import { listLogs, showLog, addLog, DRIED_UP_RUNS } from "../scripts/runlog.mjs";
import { progressView, newRun } from "../scripts/progress.mjs";
import { researchTimes, dayTimes } from "../scripts/metricool-csv.mjs";
import { findClaude } from "../core/setup/claude-cli.mjs";
import { localChromeProfiles, openExtensionStore, tokenProfiles, saveExtensionToken } from "../core/setup/chrome.mjs";
import { createAgentRunner } from "../core/setup/agent-run.mjs";
import { createSkillRoutes } from "./skill-routes.mjs";
import { setRedo, pendingRedos, clearDoneRedos, redoPrompt, readRedo } from "../scripts/redo.mjs";
import { agentFor } from "../scripts/agent-models.mjs";
import { browserInfo, openLoginBrowser, cachedLoginStatus, profileLocked, profileProblem, browserSettings, PLATFORMS } from "../core/setup/own-browser.mjs";
import { runVisitCheck, visitResults, clearVisitResults, visitActive, visitProgress, mergeLogins, buildSummary, readChecks } from "../core/setup/login-visit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const BASE_PORT = Number(process.env.SA_PORT || 46283);
const PORT = BASE_PORT;
const logs = join(workspace, "logs");
// LAN is ON by default (src/auth.mjs: bind 0.0.0.0); --local / SA_LOCAL=1 keeps it on this computer.
// Every address the app answers on, the primary IP first (private ranges, real adapters first) and the local one last (Settings > Network access, workspace/server-address.json).
const addressUrls = () => { const local = `http://127.0.0.1:${PORT}/`, lan = auth.lan ? lanUrls(PORT) : []; return { primary: lan[0] || "", urls: [...lan, local], local }; };
const auth = createAuth(workspace);
// Run: headless Claude for one mode (core/setup/agent-run.mjs); one run at a time, killed when this server stops.
// When a run ends the result goes to the run log (Log tab) like a prompt run: the agent normally writes it (runlog.mjs add); this only fills in when it did not (failed, stopped, timeout, or forgot).
// Antigravity CLI (agy): PATH first, then its usual install folder.
const findAgy = () => { const p = findTool("agy") || [join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "agy", "bin", "agy.exe"), join(homedir(), ".local", "bin", "agy")].find((x) => existsSync(x)) || ""; return { found: !!p, path: p }; };
const agentRun = createAgentRunner({ toolRoot: root, workspace, unfinished: (st) => { const p = progressOf(st, discovered().brands.filter((b) => b.usable).map((b) => b.id)); return !!(p && p.total && p.done < p.total); }, getSettings: () => settings(), findCli: () => findClaude({ settings: rawSettings() }),
  findAgy,
  // Own browser: a run refuses to start while the login window holds the profile (or when there is no profile yet).
  loginWindowOpen: () => { const d = browserSettings(settings(), root).profileDir; return visitActive() || (existsSync(d) && profileLocked(d)); },
  browserCheck: (dir) => profileProblem({ dir, exists: existsSync(dir), locked: false }),
  onEnd: (st) => {
  if (st.redo) { try { clearDoneRedos(); } catch {} } // Tạo lại: posts whose whole set was made again are cleared, the rest of a set stays pending
  try { skillRoutes.onRunEnd(st); } catch {} // the writing step of a skill scan: validate and make the draft
  if (st.mode === "sync" || st.mode === "skill") return; // a brand-list refresh / skill scan is not a Create/Publish run: no entry in the Log tab
  const lastLog = listLogs({ mode: st.mode, limit: 1 })[0];
  if (lastLog && Date.parse(lastLog.ended) >= Date.parse(st.started)) return;
  const why = { failed: "run failed", stopped: "stopped by the user", timeout: "time limit reached" }[st.status] || "";
  addLog({ mode: st.mode, agent: st.backend === "antigravity" ? "Antigravity (app)" : "Claude Code (app)", brands: st.brands || [], started: st.started, reason: why ? `${why}${st.error ? ": " + st.error : ""}` : "", warning: why ? "" : "The agent did not write a run log; this one was added by the app." });
} });
// Per-brand "Scan latest" (src/skill-routes.mjs): crawl, agent writes a draft, check-skill, diff, Accept / Discard.
const skillRoutes = createSkillRoutes({ agentRun, discovered: () => discovered(), clearCache: () => cache.clear(), getSettings: () => settings() });
// Captions in parallel with the images (src/caption-pump.mjs): light caption workers start as soon as a post's cover image is registered.
const captionPump = createCaptionPump({ agentRun, toolRoot: root, workspace, getSettings: () => settings(), findCli: () => findClaude({ settings: rawSettings() }), findAgy });
setInterval(() => { try { captionPump.tick(); } catch {} }, 3000).unref();
for (const sig of ["exit", "SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { agentRun.shutdown(); captionPump.shutdown(); if (sig !== "exit") process.exit(0); });
let codexModelsCache = null, agyModelsCache = null;
const configApi = createConfigApi({ hubRoot: root, pwsh: PWSH, env: toolEnv });
mkdirSync(logs, { recursive: true });

const logFile = (name) => {
  const file = join(logs, name);
  try { if (statSync(file).size > 1024 * 1024) renameSync(file, file.replace(/\.log$/, ".old.log")); } catch {}
  return file;
};
const logError = (where, text) => {
  try { appendFileSync(logFile("app-errors.log"), `[${new Date().toISOString()}] ${where}\n  ${String(text).trim().replace(/\n/g, "\n  ")}\n\n`); } catch {}
};
process.on("uncaughtException", (e) => { logError("Máy chủ Social Autopilot", e.stack || e); process.exit(1); });
process.on("unhandledRejection", (e) => logError("Máy chủ Social Autopilot", e?.stack || e));

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
const CORE_ASSETS = ["tool.css", "hub.js"];
const version = () => { try { return readFileSync(join(root, "workspace", "version.txt"), "utf8").trim(); } catch { return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version || ""; } };
const q = (p) => p.replace(/'/g, "''");
const pwshOut = (command, timeout) => new Promise((done, fail) => execFile(PWSH, psCommand(command), { cwd: root, env: toolEnv, timeout, windowsHide: true }, (err, out) => (err ? fail(err) : done(String(out).trim()))));

// ----- data for the pages (all from scripts/) -----
// lite = what the Posts list shows (the cards, the Show tabs, the redo bar): the long texts, checks and the other languages are left out
// and `lite: true` says so; the Preview asks /api/draft?id= for the whole post when it opens. id = one post only.
const LITE_DROP = ["captions", "review_captions", "posted_languages", "review_languages", "size_compare", "size_check", "album_scenes", "product_image", "inspiration", "metadata_clean", "watermark", "logo_check"];
const liteDraft = (d) => {
  const o = { ...d, lite: true };
  for (const k of LITE_DROP) delete o[k];
  const p = d.preview || {};
  o.preview = { page_name: p.page_name, page_avatar: p.page_avatar, mode: p.mode, posts: arr(p.posts).slice(0, 1).map((x) => ({ network: x.network, texts: arr(x.texts).slice(0, 1) })), media: arr(p.media).slice(0, 1) };
  if (d.brand_post) { const { metricool_history, ...bp } = d.brand_post; o.brand_post = bp; }
  return o;
};
function draftsData(brand, status, id = "") {
  if (id && !brand) brand = id.replace(/-\d{8}-\d+$/, "");
  return listDrafts(brand || undefined).filter((d) => (!status || d.status.status === status) && (!id || d.id === id)).map((d) => ({
    ...summary(d), image_exists: existsSync(join(d.dir, "image.png")), languages: d.draft.languages, language_mode: d.draft.language_mode,
    inspiration_url: d.draft.inspiration.post_url || d.draft.inspiration.source_url, product_image: d.draft.product_image,
    created: d.draft.created, by: d.status.by || "", image_host: d.status.image_host || null, brand_post: d.status.brand_post ? { ...d.status.brand_post, ...writtenPost(d) } : null, error: d.status.error || "", metadata_clean: d.status.metadata_clean || null, watermark: d.status.watermark || null, preview: previewOf(d), redo: readRedo(d.dir),
  })).sort((a, b) => String(b.created).localeCompare(String(a.created)));
}
const arr = (v) => (Array.isArray(v) ? v : []);
// The research store (kho) of one brand for the Nghiên cứu tab: items (newest first), counts, crawl progress, ideas.
// limit > 0: only the newest `limit` items (+ offset) go to the page, without the fields only the crawler uses; items_total = how many match.
const STORE_DROP = ["caption_norm", "caption_hash", "post_key", "post_ids", "image_phash", "images"];
function storeData(brand, status, source, platform = "", limit = 0, offset = 0) {
  const r = listItems(brand, { status, source, platform });
  const dir = storeDir(brand);
  // Posts not stored because they matched an item (duplicates.json), shown in the item's preview.
  const dups = {};
  for (const x of readJson(duplicatesFile(brand), { duplicates: [] }).duplicates || []) (dups[x.matched] ||= []).push({ at: x.at || "", source: x.source || "", post_url: x.post_url || "", reason: x.reason || x.rule || "", detail: x.detail || "" });
  const newest = r.items.slice().reverse(), items_total = newest.length;
  const items = (limit > 0 ? newest.slice(offset, offset + limit) : newest).map((i) => { const o = { ...i, image_paths: i.images.map((f) => join(dir, f)), duplicates: dups[i.id] || [] }; if (limit > 0) for (const k of STORE_DROP) delete o[k]; return o; });
  const ideas = readJson(storeIdeasFile(brand), { ideas: [] }).ideas;
  // Each reference page's avatar (captured by research ingest), served through /file (workspace images only).
  const avatars = Object.fromEntries(r.sources.map((s) => [s, sourceAvatar(brand, s)]).filter(([, a]) => a));
  // Items per source under the current Show + Platform filters (Library Source dropdown; source_all = its "All").
  const inStatus = listItems(brand, { status }).items;
  const forSource = inStatus.filter((i) => !platform || i.platform === platform);
  const source_counts = Object.fromEntries(r.sources.map((s) => [s, forSource.filter((i) => i.source_id === s).length]));
  // Items per platform under the current Show + Source filters (Library Platform dropdown; platform_all = its "All").
  const forPlatform = inStatus.filter((i) => !source || i.source_id === source);
  const platform_counts = Object.fromEntries(r.platforms.map((p) => [p, forPlatform.filter((i) => i.platform === p).length]));
  return { brand, dir, counts: r.counts, sources: r.sources, source_counts, source_all: forSource.length, platforms: r.platforms, platform_counts, platform_all: forPlatform.length, progress: readProgress(brand).sources || {}, items, items_total, ideas, avatars };
}

// ----- HTTP -----
const send = (res, status, data) => sendBody(res, status, "application/json; charset=utf-8", JSON.stringify(data), { "cache-control": "no-store" }); // gzip when accepted (src/perf.mjs)
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
// A request body: always a JSON object ({} when empty), else a clear message instead of a JavaScript error.
const body = async (req, limit = 2 * 1024 * 1024) => {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error("Request too large."); chunks.push(c); }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("The request is not valid JSON."); }
  if (!isObject(data)) throw new Error("The request must be a JSON object, e.g. {\"id\": \"...\"}.");
  return data;
};
const draftId = (b) => {
  const id = typeof b.id === "string" ? b.id.trim() : "";
  if (!id) throw new Error("Missing draft id (id).");
  return id;
};

// ----- security: only this app's own window may drive it -----
// DNS rebinding: the Host must be this server's own address. CSRF: every non-GET request needs Content-Type
// application/json (so a browser preflights it, and nothing here answers CORS), a same-origin or absent Origin and
// this run's random token (X-SA-Token), which only the pages served here carry (meta sa-token; ui/index.html call(),
// core/assets/hub.js and core/setup/page.js send it).
const TOKEN = randomBytes(24).toString("hex");
const hosts = () => [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
// Pages and writes: in LAN mode the machine's own addresses answer too (the login guards them); the collect routes stay loopback-only.
// The kit's hostAllowed() ignores the port: this server answers only on its own port.
const hostOk = (h) => String(h || "").toLowerCase().endsWith(`:${PORT}`) && auth.hostAllowed(h);
const originOk = (o) => { try { const u = new URL(o); return u.protocol === "http:" && u.port === String(PORT) && auth.hostAllowed(u.host); } catch { return false; } };
const BOOT = `<meta name="sa-token" content="${TOKEN}">`;
const withBoot = (html) => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + BOOT) : BOOT + html);
const sameToken = (v) => { const a = Buffer.from(String(v || "")), b = Buffer.from(TOKEN); return a.length === b.length && timingSafeEqual(a, b); };
function refuse(req, path) {
  if (!hostOk(req.headers.host)) return auth.lan ? "Host not allowed." : "This server only accepts requests to its own 127.0.0.1 or localhost address.";
  if (req.method === "GET" || req.method === "HEAD") return "";
  const origin = req.headers.origin;
  if (origin !== undefined && !originOk(origin)) return "Requests from other pages are blocked.";
  // core/launch.ps1 closes the server with a bare POST /api/quit when the window closes: allowed only from a non-browser
  // client (browsers always send Origin and Sec-Fetch-Site on a POST).
  if (path === "/api/quit" && origin === undefined && !req.headers["sec-fetch-site"]) return "";
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return "Requests must send Content-Type: application/json.";
  if (!sameToken(req.headers["x-sa-token"])) return "Missing or wrong session token (X-SA-Token). Restart the app and try again.";
  return "";
}

// ----- short cache for the slow reads (discovery runs check-skill per brand); any write clears it -----
const CACHE_MS = 20000;
const cache = new Map();
const cached = (key, fn, ttl = CACHE_MS) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  return value;
};
// memo: the heavy reports (queue, posts, library, logs). Served as is for 1.5 s; after that only when the fingerprint of the files they
// read is unchanged (a few dozen stat calls), and never older than 60 s (files nobody fingerprints). Any write through this server clears it.
const memo = (key, fp, fn) => {
  const hit = cache.get("memo:" + key), now = Date.now();
  if (hit && now - hit.at < 1500) return hit.value;
  const f = fp();
  if (hit && hit.fp === f && now - hit.born < 60000) { hit.at = now; return hit.value; }
  const value = withReadSnapshot(fn);
  cache.set("memo:" + key, { at: now, born: now, fp: f, value });
  return value;
};
const wsPath = (...p) => join(workspace, ...p);
const subdirs = (p) => { try { return readdirSync(p); } catch { return []; } };
const dataFp = () => {
  const files = [wsPath("research-log.json"), wsPath("settings.json"), wsPath("metricool-brands.json"), wsPath("logs", "runs"), wsPath("pipeline")];
  const dirs = [wsPath("brands")];
  for (const b of subdirs(wsPath("drafts"))) for (const id of subdirs(wsPath("drafts", b))) files.push(wsPath("drafts", b, id, "status.json"), wsPath("drafts", b, id, "draft.json"));
  for (const b of subdirs(wsPath("posts"))) files.push(wsPath("posts", b, "catalog.json"));
  for (const b of subdirs(wsPath("store"))) dirs.push(wsPath("store", b));
  for (const b of subdirs(wsPath("runs"))) { // research runs: runs/<brand>/<date>/run.json (the newest day is the one the reports read)
    const days = subdirs(wsPath("runs", b)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    files.push(wsPath("runs", b)); if (days.length) files.push(wsPath("runs", b, days.at(-1), "run.json"));
  }
  return fingerprint(files) + fingerprint(dirs, { depth: 1 });
};
const queueData = (brand = "") => memo("queue:" + brand, dataFp, () => queueReport({ brand: brand || undefined }));
useQueueSource(() => queueData());
const discovered = () => cached("discover", () => discoverBrands());
const runPromptFor = (spec) => runPromptForSpec(spec, { brands: discovered().brands, toolRoot: root, workspace }); // the run text of a Run page button, built here from its options
const ICON_PATHS = new Set(["/icon.svg", "/icon.png", "/favicon.ico", "/icon-32.png", "/icon-16.png"]); // the one tool icon: public before login
// A file with ETag / Last-Modified (304 when unchanged) and gzip for text. cache: how long the browser may reuse it without asking.
const sendFile = (res, file, cache = "no-cache") => sendStatic(res.req, res, file, TYPES[extname(file).toLowerCase()] || "application/octet-stream", cache);
const LONG = "public, max-age=2592000"; // fonts and versioned vendor files (basecoat-1.3.0...): never change under the same name
// Only images of this tool's workspace (references, drafts) are served to the window.
const allowedFile = (p) => { const full = resolve(p); return full.startsWith(workspace + sep) && IMAGE_EXT.includes(extname(full).toLowerCase()); };

function restart() {
  const out = openSync(logFile("server.log"), "a");
  spawn(process.execPath, [join(here, "server.mjs"), ...process.argv.slice(2)], { cwd: root, detached: true, windowsHide: true, stdio: ["ignore", out, out], env: { ...process.env, SA_WAIT_PORT: "1" } }).unref();
  setTimeout(() => process.exit(0), 300);
}


// A script of scripts/ in a hidden child process; its one JSON object (or { ok:false, error }).
// early: answer as soon as the script has printed its result (one complete JSON object), without waiting for the process to exit.
// Approve prints right after the push and the short link check, then the same process goes on with the slow GitHub Pages check
// in the background; the page must not wait for that. The process is left to finish (and is still killed at the timeout).
const runScript = (script, args, timeout, { early = false } = {}) => new Promise((done) => {
  let settled = false;
  const finish = (v) => { if (!settled) { settled = true; done(v); } };
  const child = execFile(process.execPath, [join(root, "scripts", script), ...args], { cwd: root, env: process.env, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
    try { finish(JSON.parse(String(stdout))); } catch { finish({ ok: false, error: err?.killed ? "Timed out." : String(stdout || err?.message || "Failed.").trim().slice(0, 500) }); }
  });
  if (early) {
    let buf = "";
    child.stdout?.on("data", (d) => { buf += d; try { finish(JSON.parse(buf)); } catch { /* not complete yet */ } });
  }
});
const findDraftOrThrow = (id) => { if (!listDrafts().some((d) => d.id === id)) throw new Error(`Unknown post ${id}.`); };

// A page's request: a function from scripts/ that may throw; its message goes back as { error }.
// GET requests read inside one read snapshot (scripts/lib.mjs withReadSnapshot): each file is read from disk once per request.
const api = async (res, fn) => { try { send(res, 200, await (res.req?.method === "GET" ? withReadSnapshot(fn) : fn())); } catch (e) { send(res, 400, { error: e.message }); } };

// A page that does not exist (logged-in users): a small branded page with a link home.
const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found - Social Autopilot</title><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="/icon-16.png"><link rel="apple-touch-icon" href="/icon.png"><script src="/js/boot.js"></script><link rel="stylesheet" href="/vendor/basecoat-1.3.0.min.css"><link rel="stylesheet" href="/css/hp.css"></head><body><main class="login-wrap"><div class="login-card"><div class="brand"><strong class="brand-name">Social Autopilot</strong></div><h1>Page not found</h1><p>This address does not exist in the app.</p><a class="btn" data-variant="default" href="/">Back to Social Autopilot</a></div></main></body></html>`;
const notFoundPage = (res) => { res.writeHead(404, { "content-type": TYPES[".html"], "content-length": Buffer.byteLength(NOT_FOUND), "cache-control": "no-store" }); res.end(NOT_FOUND); };
const sendHtml = (res, file) => {
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  const html = withBoot(readFileSync(file, "utf8"));
  sendBody(res, 200, TYPES[".html"], html, { "cache-control": "no-store" }); // the page carries this run's session token: never cached, but gzipped
};

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, x-collect-token", "access-control-allow-private-network": "true", "access-control-max-age": "600", vary: "Origin" };
const reply = (res, status, obj) => { res.writeHead(status, { ...CORS, "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
// One-time token for the extract script's Node side. NO CORS headers (a web page can neither get a token nor read the reply); refused when the
// request carries Sec-Fetch-Site (browser-initiated) or the Host is not the app's loopback address.
function collectToken(req, res, task) {
  const plain = (status, obj) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (!hosts().includes(String(req.headers.host || "").toLowerCase())) return plain(403, { error: "Wrong host." });
  if (req.method !== "GET") return plain(405, { error: "GET only." });
  const r = tokenFor({ headers: req.headers, task });
  return plain(r.status, r.ok ? { token: r.token } : { error: r.error });
}
async function collectResult(req, res, task) {
  if (!hosts().includes(String(req.headers.host || "").toLowerCase())) return reply(res, 403, { error: "Wrong host." });
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  if (req.method !== "POST") return reply(res, 405, { error: "POST only." });
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) { req.destroy(); return reply(res, 413, { error: "Body above 512 KB." }); } chunks.push(c); }
  const r = redeem({ token: String(req.headers["x-collect-token"] || ""), task, body: Buffer.concat(chunks) });
  return reply(res, r.status, r.ok ? { ok: true } : { error: r.error });
}

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const get = (k) => url.searchParams.get(k) || "";
  // The extract script (running on facebook.com etc.) sends its result here: its own auth (one-time token), CORS only for this route.
  if (path === "/api/collect-token") return collectToken(req, res, get("task"));
  if (path === "/api/collect-result") return collectResult(req, res, get("task"));
  const refused = refuse(req, path);
  if (refused) return send(res, 403, { error: refused });
  if (req.method !== "GET" && req.method !== "HEAD") { cache.clear(); res.on("finish", () => cache.clear()); }
  const ip = clientIp(req), loopback = ip === "::1" || ip.startsWith("127."), authed = auth.validCookie(parseCookies(req.headers.cookie)[COOKIE]);
  if (path === "/api/root") return send(res, 200, { service: "social-autopilot", protocol: 1, version: version(), pid: process.pid, lan: auth.lan, ...(loopback && !viaProxy(req) ? { root } : {}) });
  if (path === "/api/session" && req.method === "GET") return send(res, 200, { lan: auth.lan, authed, defaultPassword: authed && auth.usingDefault() });
  const fail = (m, status) => Object.assign(new Error(m), { status });
  const authApi = async (fn) => { try { send(res, 200, await fn()); } catch (e) { send(res, e.status || 400, { error: e.message }); } };
  if (path === "/api/login" && req.method === "POST") return authApi(async () => {
    if (auth.throttled("login", ip)) throw fail("Too many attempts. Wait a minute.", 429);
    const b = await body(req);
    if (!auth.checkPassword(b.password ?? "")) { auth.recordFailure("login", ip); throw fail("Wrong password.", 401); }
    res.setHeader("Set-Cookie", auth.cookieHeader(auth.makeCookie(), 12 * 3600));
    return { ok: true };
  });
  if (path === "/api/password" && req.method === "POST") return authApi(async () => {
    if (!authed) throw fail("Login required", 401);
    if (auth.throttled("password", ip)) throw fail("Too many attempts. Wait a minute.", 429);
    const b = await body(req);
    if (!auth.checkPassword(b.current ?? "")) { auth.recordFailure("password", ip); throw fail("Current password is wrong.", 401); }
    try { auth.setPassword(b.next ?? ""); } catch (e) { throw fail(e.message, 400); }
    res.setHeader("Set-Cookie", auth.cookieHeader(auth.makeCookie(), 12 * 3600)); // the old session ended with the old key
    return { ok: true };
  });
  if (path === "/api/logout" && req.method === "POST") { if (authed) auth.invalidateSessions(); res.setHeader("Set-Cookie", auth.cookieHeader("", 0)); return send(res, 200, { ok: true }); }
  // Everything below needs a session: API calls get 401, pages go to the login page. The launcher's bare POST /api/quit (loopback, no Origin) stays allowed.
  const bareQuit = path === "/api/quit" && req.method === "POST" && loopback && req.headers.origin === undefined && !viaProxy(req);
  const publicStatic = path === "/login" || path === "/login.html" || ICON_PATHS.has(path) || path === "/js/login.js" || path === "/js/boot.js" || path === "/js/pw-toggle.js" || path === "/css/pw-toggle.css" || path === "/css/hp.css" || path.startsWith("/vendor/") || path.startsWith("/fonts/");
  if (!authed && !bareQuit && !publicStatic) {
    if (path.startsWith("/api/") || path === "/avatar" || path === "/file" || path === "/thumb") return send(res, 401, { error: "Login required" });
    res.writeHead(302, { Location: "/login" + (path === "/" || path === "/login.html" ? "" : "?next=" + encodeURIComponent(req.url)), "cache-control": "no-store" }); return res.end();
  }
  // /login is the clean address of the login page (/login.html redirects there); a signed-in user does not need it.
  if (req.method === "GET" && path === "/login.html") { res.writeHead(301, { Location: "/login" + url.search, "cache-control": "no-store" }); return res.end(); }
  if (req.method === "GET" && path === "/login" && authed) { res.writeHead(302, { Location: "/", "cache-control": "no-store" }); return res.end(); }
  if (path === "/api/network" && req.method === "GET") { const a = addressUrls(); return send(res, 200, { lan: auth.lan, host: auth.host, port: PORT, defaultPassword: auth.usingDefault(), primary: a.primary, urls: a.urls.filter((u) => u !== a.local), local: a.local }); }
  if (path === "/api/client-error" && req.method === "POST") {
    const { message = "", stack = "" } = await body(req).catch(() => ({}));
    logError("Giao diện Social Autopilot", [message, stack].filter(Boolean).join("\n").slice(0, 4000));
    return send(res, 200, { ok: true });
  }
  if (path === "/api/brands") return api(res, () => cached("brands", () => { const found = discovered(); return { ...found, metricool: brandOverview(found) }; }));
  if (path === "/api/metricool-brands" && req.method === "GET") return api(res, () => metricoolBrands());
  if (path === "/api/metricool-brands" && req.method === "POST") return api(res, async () => saveMetricoolBrands(await body(req)));
  // Tổng quan, Chọn skill / Đổi skill / Kết nối / Ngắt kết nối: { name, skill_path } links a Metricool brand to a skill
  // folder in place (nothing copied); skill_path null = unlink (the folder and the store stay).
  if (path === "/api/metricool-link" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    try { return linkMetricool(String(b.name ?? ""), b.skill_path ? String(b.skill_path) : null, { confirm: b.confirm === true }); }
    catch (e) { if (e.code === "MISMATCH") return { needs_confirm: true, message: e.message }; throw e; }
  });
  if (path === "/api/brand" && req.method === "GET") return api(res, () => {
    if (!get("id")) throw new Error("Missing brand id (id).");
    return cached(`brand:${get("id")}`, () => readSocial(get("id")));
  });
  if (path === "/api/brand" && req.method === "POST") return api(res, async () => {
    if (!get("id")) throw new Error("Missing brand id (id).");
    const b = await body(req);
    // Brand Edit saves per-brand overrides in the tool (workspace/brands/<id>.json); the skill is never changed.
    if (isObject(b.override)) return saveOverride(get("id"), b.override);
    if (!isObject(b.social)) throw new Error("Missing override or social (override must be a JSON object; brand.json itself is read-only).");
    return saveSocial(get("id"), b.social);
  });
  // Brand Edit, a source's registry row: Recrawl = the source is treated as never crawled (status none), the next run collects it fully again. Nothing is deleted.
  if (path === "/api/source-recrawl" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const brand = String(b.brand ?? ""), source = String(b.source ?? "");
    if (!discovered().brands.some((x) => x.id === brand)) throw new Error(`Unknown brand "${brand}".`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(source)) throw new Error("Invalid source.");
    return { source, registry: resetRegistry(brand, source) };
  });
  // Suggested sources (workspace/brands/<id>.json suggested[]): the Run tab accepts the ticked ones right before Run; the brand Edit page accepts or dismisses.
  // Explicit actions only: building the run text never writes. Accept = the page becomes an ordinary user source; Dismiss = never suggested again.
  if ((path === "/api/sources/accept" || path === "/api/sources/dismiss") && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const brand = String(b.brand ?? "");
    if (!discovered().brands.some((x) => x.id === brand)) throw new Error(`Unknown brand "${brand}".`);
    if (!Array.isArray(b.ids) || b.ids.length > 50 || !b.ids.every((x) => typeof x === "string")) throw new Error("ids must be a list of suggestion ids.");
    return path.endsWith("/accept") ? acceptSuggestions(brand, b.ids) : dismissSuggestions(brand, b.ids);
  });
  if (path === "/api/store" && req.method === "GET") return api(res, () => {
    const brands = discovered().brands;
    const brand = get("brand"), status = get("status"), source = get("source"), platform = get("platform");
    if (brand && !brands.some((b) => b.id === brand)) throw new Error(`Unknown brand "${brand}".`);
    if (source && !/^[a-z0-9][a-z0-9-]*$/.test(source)) throw new Error("Invalid source.");
    if (platform && !/^[a-z]+$/.test(platform)) throw new Error("Invalid platform.");
    const limit = Math.min(2000, Math.max(0, Number(get("limit")) || 0)), offset = Math.max(0, Number(get("offset")) || 0);
    return memo(`store:${brand}:${status}:${source}:${platform}:${limit}:${offset}`, dataFp, () => ({ brands: brands.map((b) => ({ id: b.id, name: b.brand, counts: listItems(b.id).counts })), current: brand ? storeData(brand, status, source, platform, limit, offset) : null }));
  });
  // "Remove" a library item (rejected: never picked for ideas, optional reason) or "Restore": store.mjs remove/restore.
  if (path === "/api/store-item" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const brand = String(b.brand ?? ""), id = String(b.id ?? "");
    if (!discovered().brands.some((x) => x.id === brand)) throw new Error(`Unknown brand "${brand}".`);
    if (!/^S\d{4,}$/.test(id)) throw new Error("Invalid library item id (like S0001).");
    return { item: setItemStatus(brand, id, b.status === "new" ? "new" : "rejected", { note: String(b.note ?? ""), by: String(b.by ?? "").trim() || "user" }) };
  });
  // Run page, the counts on the Mode buttons per brand, each the number of items IN that state now: research = library
  // items not used yet; create = the tool's posts to review (made, waiting for Approve; failed checks included, like the
  // Posts tab); publish = the tool's approved posts not sent to Metricool yet. (Posts still needed for Plan ahead: Overview.)
  if (path === "/api/run-counts" && req.method === "GET") return api(res, () => {
    const q = queueData();
    return { brands: Object.fromEntries(discovered().brands.map((b) => {
      const qb = q.brands.find((x) => x.brand === b.id) || {}, lc = listItems(b.id).counts;
      return [b.id, {
        // Research: Available library items (can still be used, used before included); used / ready (never used or cooldown over)
        // for the tooltip.
        research: lc.new || 0, library: (({ used, ready, cooling, cooldown_days }) => ({ used, ready, cooling, cooldown_days }))(lc),
        create: listDrafts(b.id).filter((d) => !d.status.brand_post && ["ready", "check_failed", "image_failed"].includes(d.status.status)).length,
        // The same posts metricool-mcp.mjs payload sends: the tool's own approved posts with a hosted image, not sent yet
        // on the brand's channels (skill-owned catalog posts never count); a paused brand sends nothing.
        publish: b.enabled ? (qb.unsent_approved || []).length : 0,
        // Already scheduled on Metricool: payload never sends these again (shown under Publish approved).
        on_metricool: (qb.on_metricool || []).length,
        // Available library items per source (Run page Sources list).
        sources: listItems(b.id, { status: "new" }).items.reduce((o, i) => { o[i.source_id] = (o[i.source_id] || 0) + 1; return o; }, {}),
        // Crawl registry of each source the user keeps: status none|partial|complete, posts_total, new_last_run, last_run (store.mjs registryOf).
        registry: Object.fromEntries(Object.entries(registryAll(b.id, b.sources || [])).filter(([id]) => (b.sources || []).includes(id)).map(([id, r]) => [id, { status: r.status, posts_total: r.posts_total, new_last_run: r.new_last_run, last_run: r.last_run, resume: r.resume ? r.resume.date || r.resume.post_id || "saved" : "" }])),
      }];
    })) };
  });
  // Research platforms: the adapter registry (status, short note) + the linked brands whose skill enables each platform (same source as /api/run-options discovery_platforms).
  if (path === "/api/research-platforms" && req.method === "GET") return api(res, () => {
    const brands = discovered().brands.filter((b) => b.usable);
    const short = (n) => { const t = String(n || "").split(/[.;]| \(/)[0].trim(); return t.length > 110 ? `${t.slice(0, 107)}...` : t; };
    return { platforms: Object.entries(PLATFORM_REGISTRY).map(([id, e]) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), status: e.status, checked: e.checked || "", note: short(e.note), enabled_for: brands.filter((b) => (b.discovery_platforms || []).includes(id)).map((b) => b.id) })), brands: brands.map((b) => ({ id: b.id, name: b.brand })) };
  });
  if (path === "/api/run-options" && req.method === "GET") return api(res, () => ({ image_engine: imageEngine(settings()), images_per_post: settings().posts?.images_per_post, album_mode: settings().posts?.album_mode || "random", ahead_days: settings().planning?.ahead_days || 7, brands: runBrandsOf(discovered().brands).map(({ skill_line, dir, skill_root, shared, ...b }) => b) }));
  // Log tab: the agent runs (scripts/runlog.mjs), newest first; one in full.
  // lite=1: the rows only (id, mode, times, headline, result, per brand name + headline); the full run comes from /api/runlog?id=. limit/offset page through the newest first; total = all matching runs.
  if (path === "/api/runlogs" && req.method === "GET") return api(res, () => memo(`runlogs:${get("brand")}:${get("mode")}:${get("limit")}:${get("offset")}:${get("lite")}`, dataFp, () => {
    const all = listLogs({ brand: get("brand"), mode: get("mode") }), offset = Math.max(0, Number(get("offset")) || 0), limit = Number(get("limit")) || 200;
    const page = all.slice(offset, offset + limit);
    const lite = (l) => ({ id: l.id, mode: l.mode, agent: l.agent, started: l.started, ended: l.ended, result: l.result, headline: l.headline, duration_s: l.duration_s, lite: true, brands: arr(l.brands).map((b) => ({ brand: b.brand, name: b.name, headline: b.headline })) });
    return { dried_up_runs: DRIED_UP_RUNS, total: all.length, logs: get("lite") === "1" ? page.map(lite) : page };
  }));
  if (path === "/api/runlog" && req.method === "GET") return api(res, () => showLog(get("id")));
  // Run page, Run: POST starts headless Claude (the run text is built here from the options of the page) (409 when a run is active), POST /stop kills it, GET = live status (no secrets).
  // Sync Metricool: a short Claude run (no browser) that reads the brand list through the Metricool connector and runs metricool-mcp.mjs sync-brands.
  if (path === "/api/metricool-sync" && req.method === "POST") return api(res, async () => {
    const prompt = [
      "TASK: Metricool sync - refresh this tool's list of Metricool brands (names, time zones, connected networks) - agent: Claude Code",
      "TOOL: " + root,
      "STEPS (do them in order; read only):",
      "1. Call the Metricool tool getBrandSettings ONCE and keep its JSON answer.",
      "2. Write that JSON, unchanged, to workspace/tmp/brand-settings-sync.json (Write tool).",
      "3. Run in the TOOL folder: node scripts/metricool-mcp.mjs sync-brands --from workspace/tmp/brand-settings-sync.json and read its JSON line.",
      "4. Answer in Vietnamese in ONE short line: how many brands, which were added or removed, and any brand whose time zone is not America/New_York.",
      "STOP IF: the Metricool tool is missing or asks to sign in again: say so in one line and stop.",
      "NEVER: create, update or delete anything on Metricool, open a browser, touch posts, drafts or skill folders, or run other scripts.",
    ].join("\n");
    const r = agentRun.start({ mode: "sync", prompt, brands: [], model: "haiku" });
    if (!r.ok) throw new Error(r.error);
    return { ok: true, run_id: r.run_id, started: r.started };
  });
  if (path === "/api/agent-run" && req.method === "GET") return api(res, () => { const st = agentRun.status(); return { ...st, progress: progressOf(st, discovered().brands.filter((b) => b.usable).map((b) => b.id)), captions: captionPump.status() }; }); // progress {done,total,label}: facts on disk, one function
  if (await skillRoutes.handle(path, req, res, { api, body, send, get })) return;
  if (path === "/api/agent-run" && req.method === "POST" && skillRoutes.busy()) return send(res, 409, { error: "A skill scan is running: wait for it to finish." });
  if (path === "/api/agent-run" && req.method === "POST") { const b = await body(req).catch(() => ({})); try { if (!agentRun.status().active) rmSync(join(workspace, "pipeline", "publish.json"), { force: true }); } catch {} // a send plan of an earlier run is never reused (it caused duplicate Metricool posts)
    let built = null;
    if (b.resume !== true) { try { built = runPromptFor(b); } catch (e) { built = { error: e.message }; } if (built.error) return send(res, 400, { error: built.error }); } // the run text is built here from the page's options, never sent by the page
    const r = agentRun.start(b.resume === true ? { resume: true } : { mode: b.mode, prompt: built.prompt, brands: built.brands, imageEngine: b.mode === "create" ? b.image_engine : undefined, model: b.model, threads: b.mode === "create" || b.mode === "research" ? b.threads : undefined }); return send(res, r.status, r.ok ? { ok: true, run_id: r.run_id, mode: r.mode, started: r.started, brands: r.brands, resumed: r.resumed } : { error: r.error }); }
  if (path === "/api/run-progress" && req.method === "GET") return api(res, () => runProgress(agentRun.status(), discovered().brands.filter((b) => b.usable).map((b) => b.id)));
  if (path === "/api/agent-run/stop" && req.method === "POST") { const r = agentRun.stop(); return send(res, r.status, r.ok ? { ok: true } : { error: r.error }); }
  // Run page, Run progress (scripts/progress.mjs): the fixed steps of the mode, its current run (workspace/runs/
  // current-<mode>.json) and the last run log of the mode. POST = a new pending run (resets the panel).
  if (path === "/api/progress" && req.method === "GET") return api(res, () => {
    const st = agentRun.status(), view = progressView(get("mode"), Date.now(), st.mode === get("mode") ? st.pipe_id || "" : ""); // this window's own run only
    const last = listLogs({ mode: view.mode, limit: 1 })[0];
    return { ...view, last_log: last ? { id: last.id, ended: last.ended, result: last.result, headline: last.headline } : null };
  });
  if (path === "/api/progress" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const known = new Set(discovered().brands.map((x) => x.id));
    const brands = (Array.isArray(b.brands) ? b.brands : []).map(String).filter((x) => known.has(x));
    const st = agentRun.status(), key = st.active && st.mode === String(b.mode ?? "") ? st.pipe_id || "" : "";
    return { run: newRun(String(b.mode ?? ""), { brands, agent: typeof b.agent === "string" ? b.agent.slice(0, 40) : "", key }) };
  });
  // Posts > Preview > Tạo lại cả bài: one draft's redo request, always the WHOLE image set + one note ({ id, note }); { clear: true } or an empty request = cleared (images/whole of older clients still mean "the whole set").
  if (path === "/api/redo" && req.method === "GET") return api(res, () => { const items = pendingRedos(); return { items: items.map(({ dir, ...x }) => x), posts: items.length, images: items.reduce((a, x) => a + x.images.length, 0), brands: [...new Set(items.map((x) => x.brand))].sort(), engine: imageEngine(settings()), agent: agentFor(settings(), "create") }; });
  if (path === "/api/redo" && req.method === "POST") return api(res, async () => { const b = await body(req); return setRedo(draftId(b), { clear: b.clear === true, images: b.images, whole: b.whole === true, note: b.note }); });
  // "Chạy tạo lại (N bài)": ONE Create-mode run remakes the whole image set of every pending post; the prompt is built here (scripts/redo.mjs redoPrompt).
  if (path === "/api/redo/run" && req.method === "POST") { await body(req).catch(() => ({}));
    try {
      if (agentRun.status().active) return send(res, 409, { error: "A run is active: wait for it or press Stop." });
      const items = pendingRedos(), s = settings(), engine = imageEngine(s), agent = agentFor(s, "create");
      const prompt = redoPrompt({ items, engine, agent, browser: engine === "flow" ? browserInfo({ settings: s, toolRoot: root, workspace, runActive: false }) : {}, brands: discovered().brands });
      const images = items.reduce((a, x) => a + x.images.length, 0);
      const r = agentRun.start({ mode: "create", prompt, brands: [...new Set(items.map((x) => x.brand))].sort(), imageEngine: engine, threads: 1, redo: { items: items.map((x) => ({ id: x.id, images: x.images })), images, posts: items.length } });
      return send(res, r.status, r.ok ? { ok: true, run_id: r.run_id, mode: r.mode, started: r.started, brands: r.brands, images, posts: items.length } : { error: r.error });
    } catch (e) { return send(res, 400, { error: e.message }); } }
  if (path === "/api/drafts") return api(res, () => memo(`drafts:${get("brand")}:${get("status")}:${get("lite")}`, dataFp, () => ({ drafts: draftsData(get("brand"), get("status")).map((d) => (get("lite") === "1" ? liteDraft(d) : d)) })));
  if (path === "/api/draft") return api(res, () => { const d = draftsData("", "", get("id"))[0]; if (!d) throw new Error(`Unknown post ${get("id")}.`); return { draft: d }; });
  if (path === "/api/queue") return api(res, () => queueData(get("brand")));
  // Optional "Bỏ" of a generated post before it is written into the brand (finalize.mjs cancel). Nothing waits for it.
  if (path === "/api/cancel" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    return cancel({ id: draftId(b), note: String(b.note ?? ""), by: String(b.by ?? "").trim() || "user" });
  });
  // Posts -> Preview -> Approve: the post a person approved is saved to the brand and its image hosted (finalize.mjs
  // approve, in a hidden child process); the next Create & publish run schedules it in Metricool.
  if (path === "/api/approve" && req.method === "POST") return api(res, async () => {
    const id = draftId(await body(req));
    findDraftOrThrow(id);
    const r = await runScript("finalize.mjs", ["approve", "--id", id], 15 * 60000, { early: true });
    const x = r.results?.[0];
    if (!r.ok) throw new Error(r.error || "Not approved.");
    if (x && !x.ok) throw new Error(x.error || "Not approved.");
    return { id, brand_post: x?.brand_post || null, image_host: x?.image_host || null };
  });
  // Posts -> Approved / Scheduled -> "Gửi lại ảnh": host-image.mjs publish for one post (storage-only commit to the image repo,
  // idempotent). A failure is kept by the script in the catalog entry (host_error) and comes back here as the error.
  if (path === "/api/host-retry" && req.method === "POST") return api(res, async () => {
    const id = draftId(await body(req));
    const d = listDrafts().find((x) => x.id === id);
    if (!d) throw new Error(`Unknown post ${id}.`);
    const post = d.status?.brand_post?.id;
    if (!post) throw new Error("Post chưa được ghi vào brand.");
    const r = await runScript("host-image.mjs", ["publish", "--brand", d.draft.brand, "--post", post], 10 * 60000);
    if (r.ok === false || r.error) throw new Error(r.error || "Gửi ảnh lỗi.");
    return { id, post, url: r.url || "", pending: !!r.pending };
  });
  // "Kiểm tra ảnh": read-only check of the hosted links of a brand's approved/scheduled posts (host-image.mjs check); broken ones get host_error.
  // Optional posts: [draft ids] limits it (the re-check after a resend). Answers per draft id.
  if (path === "/api/host-check" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const brand = String(b.brand || "");
    if (!/^[\w.-]+$/.test(brand)) throw new Error("Thiếu brand.");
    const ids = Array.isArray(b.posts) ? b.posts.map(String) : [];
    const drafts = listDrafts(brand).filter((d) => d.status?.brand_post?.id);
    const postOfDraft = Object.fromEntries(drafts.map((d) => [d.id, d.status.brand_post.id]));
    const only = ids.map((i) => postOfDraft[i]).filter(Boolean);
    if (ids.length && !only.length) return { brand, checked: 0, ok_count: 0, bad_count: 0, results: [] };
    const r = await runScript("host-image.mjs", ["check", "--brand", brand, ...(only.length ? ["--posts", only.join(",")] : [])], 15 * 60000);
    if (r.ok === false || r.error) throw new Error(r.error || "Kiểm tra ảnh lỗi.");
    const draftOfPost = Object.fromEntries(drafts.map((d) => [d.status.brand_post.id, d.id]));
    return { ...r, results: (r.results || []).map((x) => ({ ...x, id: draftOfPost[x.post] || "" })) };
  });
  // Posts -> Approved / Scheduled -> "Back to review" (finalize.mjs unapprove, hidden child process): the approval is undone, the
  // hosted image removed from the image repo, the post is To review again. Never for a Posted post. A post already
  // scheduled in Metricool needs metricool_deleted: true (the person confirmed they deleted it there).
  if (path === "/api/unapprove" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    const id = draftId(b);
    findDraftOrThrow(id);
    const r = await runScript("finalize.mjs", ["unapprove", "--id", id, ...(b.metricool_deleted === true ? ["--metricool-deleted"] : [])], 10 * 60000);
    if (!r.ok) throw new Error(r.error || "Not moved back.");
    return { id, status: r.status, post: r.post, archive: r.archive };
  });
  // Brand edit page, "Open skill folder": everything beyond the few fields of the app is edited there.
  if (path === "/api/open-skill" && req.method === "POST") return api(res, async () => {
    const id = String((await body(req)).id || "");
    const b = discovered().brands.find((x) => x.id === id);
    if (!b) throw new Error(`Unknown brand "${id}".`);
    spawn(process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open", [b.dir], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    return { ok: true };
  });
  // Settings > Codex / Antigravity: the model lists come from `codex debug models` and `agy models` (each cached 10 min); the built-in lists when a CLI is missing, not signed in or fails.
  const cliList = (cache, file, args, parse) => new Promise((done) => {
    if (cache.v && Date.now() - cache.at < 600000) return done(cache.v);
    if (!file) return done(null);
    runTool(file, args, { env: toolEnv, timeout: 20000, maxBuffer: 32 * 1024 * 1024, cwd: root }, (err, out) => { const v = err ? null : parse(out); if (v) { cache.v = v; cache.at = Date.now(); } done(v); });
  });
  if (path === "/api/agent-models" && req.method === "GET") return api(res, async () => {
    const agyExe = (findAgy().path || "");
    const [codex, agy] = await Promise.all([cliList((codexModelsCache ||= {}), findTool("codex"), ["debug", "models"], parseCodexModels), cliList((agyModelsCache ||= {}), agyExe, ["models"], parseAgyModels)]);
    return { claude: CLAUDE_GROUPS, codex: codex || CODEX_FALLBACK, source: codex ? "codex" : "fallback", agy: agyGroups(agy || AGY_FALLBACK), agy_source: agy ? "agy" : "fallback" };
  });
  // Settings summary "Times": primary and backup hours per day of the research table (config/best-times.json, Facebook).
  if (path === "/api/settings" && req.method === "GET") return api(res, () => {
    const fb = researchTimes().networks?.facebook || {};
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].filter((d) => fb.days?.[d]);
    const table = days.map((d) => { const t = dayTimes(d, { best: null, research: researchTimes(), network: "facebook" }); return { day: d, primary: t.times.map((x) => x.slice(0, 5)), backup: t.backup.map((x) => x.time.slice(0, 5)), acceptable: t.acceptable.map((x) => x.time.slice(0, 5)) }; });
    const sp = (k) => { const n = table.map((r) => r[k].length); return n.length ? [Math.min(...n), Math.max(...n)] : [0, 0]; };
    return { settings: rawSettings(), skillsRootResolved: settings().skillsRoot, times: { primary: sp("primary"), backup: sp("backup"), acceptable: sp("acceptable"), table } };
  });
  if (path === "/api/settings" && req.method === "POST") return api(res, async () => {
    const b = await body(req);
    if (!isObject(b.settings)) throw new Error("Missing settings (settings must be a JSON object).");
    return { settings: saveSettings(b.settings) };
  });
  // Tổng quan, Chọn skill / Đổi skill: the skill folders found in a source folder (default the tool's skills/brands folder).
  // POST (session token), so no other page can list folders on this machine.
  // Own browser (core/setup/own-browser.mjs): status, the visible login window (fixed site URLs only, refused while a headless run holds the profile),
  // and the login state per site from cookie METADATA (names/expiry of allow-listed cookies; never values, never logged). Same guards as every /api route.
  if (path === "/api/chrome-profiles" && req.method === "GET") return api(res, () => { const r = localChromeProfiles({ settings: settings() }), withTok = new Set(tokenProfiles(workspace)); return { ...r, profiles: r.profiles.map((p) => ({ ...p, token_saved: withTok.has(p.folder) })), mode: browserSettings(settings(), root).mode, flow_account: String(settings().browser?.flow_account || "") }; });
  if (path === "/api/chrome-extension-token" && req.method === "POST") return api(res, async () => { const b = await body(req); return saveExtensionToken(workspace, String(b.profile || ""), String(b.token || "")); });
  if (path === "/api/chrome-extension-install" && req.method === "POST") return api(res, async () => { const b = await body(req); return openExtensionStore({ profile: String(b.profile || ""), settings: settings() }); });
  if (path === "/api/browser" && req.method === "GET") return api(res, () => browserInfo({ settings: settings(), toolRoot: root, workspace, runActive: agentRun.browserActive() }));
  // Logins = cookie hint merged with the last "Check by visiting" result (in memory). p = comma list of the sites the person sees (for the summary).
  const loginRows = async (fresh) => mergeLogins(await cachedLoginStatus({ settings: settings(), toolRoot: root, fresh }), visitResults());
  const pickRows = (rows, p) => { const ids = String(p || "").split(",").filter((x) => PLATFORMS.some((y) => y.id === x)); return ids.length ? rows.filter((r) => ids.includes(r.platform)) : rows; };
  const outRow = (l) => ({ platform: l.platform, name: l.name, required: l.required, state: l.state, reason: l.reason, source: l.source, checked_at: l.checked_at || "" });
  if (path === "/api/browser-logins" && req.method === "GET") return api(res, async () => { const rows = await loginRows(get("fresh") === "1"); return { logins: rows.map(outRow), summary: buildSummary(pickRows(rows, get("p")), { source: "cookies" }), visit: visitProgress(), checks: readChecks(workspace) }; });
  if (path === "/api/browser-visit" && req.method === "GET") return api(res, () => visitProgress());
  // Check by visiting: explicit button only. Headless Chrome on the own profile, one login-required page per site, decides from the final URL only.
  if (path === "/api/browser-visit" && req.method === "POST") return api(res, async () => {
    const b = await body(req); const platforms = (Array.isArray(b.platforms) ? b.platforms : []).map(String).filter((x) => PLATFORMS.some((y) => y.id === x));
    const r = await runVisitCheck({ platforms, settings: settings(), toolRoot: root, workspace, runActive: agentRun.browserActive(), loginWindowOpen: false });
    cachedLoginStatus.cache = null; const rows = await loginRows(true);
    return { ok: true, logins: rows.map(outRow), summary: buildSummary(pickRows(rows, platforms.join(",")), { source: "visit" }), visit: visitProgress(), leftover: r.leftover };
  });
  if (path === "/api/open-login-browser" && req.method === "POST") return api(res, async () => { const b = await body(req); const platform = String(b.platform ?? ""); if (platform && !PLATFORMS.some((x) => x.id === platform)) throw new Error("Unknown platform."); if (visitActive()) throw new Error("A login check is running: wait until it ends, then open the login window."); const r = openLoginBrowser({ platform, settings: settings(), toolRoot: root, workspace, runActive: agentRun.browserActive() }); cachedLoginStatus.cache = null; clearVisitResults(); return r; });
  // Settings, Accounts and Requirements (core/setup/accounts.mjs): names only, never a token.
  // Three CLI checks (~0.6 s): kept 30 s (any write through this server drops it).
  if (path === "/api/accounts" && req.method === "GET") return api(res, () => cached("accounts", () => { const p = accounts({ metricool: (() => { try { return metricoolBrands(); } catch { return {}; } })() }); p.catch(() => cache.delete("accounts")); return p; }, 30000));
  if (path === "/api/skills" && req.method === "GET") return api(res, () => ({ default_source: defaultSource() }));
  if (path === "/api/skills/sources" && req.method === "POST") return api(res, async () => listSources(String((await body(req)).from || "").trim() || defaultSource()));
  // A brand's avatar (previews, Overview): only the avatar file inside a linked skill folder (lib.mjs brandAvatar).
  if (path === "/avatar") { const b = discovered().brands.find((x) => x.id === get("brand")); const a = b ? brandAvatar(b.dir) : ""; if (!a) return (res.writeHead(404), res.end()); const t = IMAGE_EXT.includes(extname(a).toLowerCase()) ? await thumbOf(a, 160, join(workspace, "cache", "thumbs")).catch(() => null) : null; return t ? sendThumb(req, res, t) : sendFile(res, a, "private, no-cache"); } // avatars are shown at 20-40 px: a 160 px copy
  if (path === "/file") return allowedFile(get("path")) ? sendFile(res, resolve(get("path")), "private, no-cache") : (res.writeHead(404), res.end());
  // A small cached WebP of a library / post image for cards and lists (the original stays on /file for the lightbox). Same path rule as /file;
  // w = 160..1024 (rounded up to a size we keep). Falls back to the original when the resizer is missing or the image is already small.
  if (path === "/thumb") {
    if (!allowedFile(get("path"))) return (res.writeHead(404), res.end());
    const src = resolve(get("path")), t = await thumbOf(src, thumbWidth(get("w")), join(workspace, "cache", "thumbs")).catch(() => null);
    return t ? sendThumb(req, res, t) : sendFile(res, src, "private, no-cache");
  }
  // Cấu hình, Cập nhật, Tải lại (core/assets/hub.js). The Cấu hình page gets the session token like the main page.
  if (path === "/setup" && req.method === "GET") return sendHtml(res, join(root, "core", "setup", "page.html"));
  if (await configApi(req, res, path)) return;
  if (path === "/api/update-check") {
    let why = "";
    const out = await pwshOut(`. '${q(join(root, "core", "update.ps1"))}' -NoRun; [pscustomobject]@{ current = (Get-InstalledVersion '${q(root)}'); next = (Get-AppUpdate '${q(root)}') } | ConvertTo-Json -Compress`, 60000).catch((e) => { why = String((e && (e.stderr || e.message)) || "").replace(/\s+/g, " ").trim().slice(0, 300); return ""; });
    res.writeHead(out ? 200 : 502, { "content-type": TYPES[".json"] });
    return res.end(out || JSON.stringify({ error: why || "update check failed" }));
  }
  // A restart kills the headless run's process tree: refuse while a run started from this app is active.
  const runBusy = () => !!agentRun.status()?.active;
  if ((path === "/api/update" || path === "/api/reload") && req.method === "POST" && runBusy()) return send(res, 409, { error: "A run is active: stop it or wait for it to finish." });
  if (path === "/api/update" && req.method === "POST") {
    const ok = await pwshOut(`. '${q(join(root, "core", "update.ps1"))}' -NoRun; Update-App '${q(root)}'`, 300000).then(() => true, () => false);
    send(res, ok ? 200 : 500, { ok });
    if (ok) setTimeout(() => { server.close(); restart(); }, 300);
    return;
  }
  if (path === "/api/reload" && req.method === "POST") { send(res, 200, { ok: true }); setTimeout(() => { server.close(); restart(); }, 300); return; }
  // The agents do the work (prompts); the app only shows and manages. Closing the window stops the server.
  if (path === "/api/run") return send(res, 200, { running: false });
  if (path === "/api/quit" && req.method === "POST") { send(res, 200, { ok: true }); setTimeout(() => { server.close(); process.exit(0); }, 200); return; }
  if (path === "/icon.svg" || path === "/icon.png" || path === "/favicon.ico") return sendFile(res, join(root, path.slice(1)), "public, max-age=86400");
  if (path === "/icon-32.png" || path === "/icon-16.png") return sendFile(res, join(root, "ui", path.slice(1)), "public, max-age=86400");
  const asset = /^\/core\/assets\/([\w.-]+)$/.exec(path);
  if (asset) return CORE_ASSETS.includes(asset[1]) ? sendFile(res, join(root, "core", "assets", asset[1])) : (res.writeHead(404), res.end());
  const rel = path === "/" ? "index.html" : path === "/login" ? "login.html" : path.slice(1);
  const file = resolve(root, "ui", rel);
  if (!file.startsWith(resolve(root, "ui") + sep) || !existsSync(file) || !statSync(file).isFile()) return path.startsWith("/api/") ? (res.writeHead(404), res.end()) : notFoundPage(res);
  return extname(file).toLowerCase() === ".html" ? sendHtml(res, file) : sendFile(res, file, path.startsWith("/vendor/") || path.startsWith("/fonts/") ? LONG : "no-cache");
}

const server = createServer((req, res) => handle(req, res).catch((e) => send(res, 500, { error: e.message })));
// ONE fixed port, no fallback: already this tool -> just say so; taken by something else -> a clear message and exit.
function listen(attempt = 0) {
  server.once("error", (e) => {
    // The old server is still closing after an update or a reload.
    if (e.code === "EADDRINUSE" && process.env.SA_WAIT_PORT && attempt < 50) return setTimeout(() => listen(attempt + 1), 200);
    if (e.code === "EADDRINUSE") {
      return fetch(`http://127.0.0.1:${PORT}/api/root`).then((r) => r.json()).then((info) => {
        if (info.service !== "social-autopilot" || info.root !== root) throw new Error("other");
        console.log(`Social Autopilot đang chạy: http://127.0.0.1:${PORT}/`);
        process.exit(0);
      }).catch(() => {
        const msg = `Không mở được Social Autopilot: cổng ${PORT} đang bị chương trình khác dùng. Đóng chương trình đó rồi mở lại (cổng cố định, không tự đổi sang cổng khác).`;
        console.error(msg); logError("Máy chủ Social Autopilot", msg); process.exit(1);
      });
    }
    throw e;
  });
  server.listen(PORT, auth.host, () => {
    const addr = addressUrls();
    try { const f = join(workspace, "server-address.json"), t = `${f}.${process.pid}.tmp`; mkdirSync(workspace, { recursive: true }); writeFileSync(t, JSON.stringify({ root, service: "social-autopilot", port: PORT, urls: addr.urls })); renameSync(t, f); } catch {} // Vaniecom Hub and scripts/collect-transfer.mjs read this
    console.log(`Social Autopilot: ${addr.primary || addr.local}${auth.lan ? "  (network access on, login required; --local turns it off)" : "  (this computer only)"}`);
    if (auth.lan) for (const u of addr.urls) console.log(`  ${u}`);
    setTimeout(() => { try { discovered(); queueData(); } catch {} }, 1000).unref(); // warm the brand check and the queue report, so the first page open does not pay for them
  });
}
listen();
