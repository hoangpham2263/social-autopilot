// Reelfast (internal product-video app) client, by script: plain HTTP with the session cookie, a headless browser ONLY to log in.
// No Muse API, no UI driving. Facts (verified 2026-12-02):
//   - login: the form on /login (input[type=password], button "VÀO") -> cookie dossier_session (long-lived)
//   - create: Next server action startLinkVideoAction (id changes at every Reelfast build: found at runtime in the /_next/static/chunks/*.js),
//     POST / with Next-Action, multipart parts _1_url, _1_style, _1_notes and 0=["$K1"]. The response does not carry the new job: diff the library.
//   - library: GET /videos?range=all&page=N. The RSC payload holds one JSON object per job (code RF-00NN, status, videoFile, seconds, summary.tasks, ...);
//     the table rows hold the progress bar (aria-valuenow) and the ETA text.
//   - video file: videoFile (e.g. /media/74/xxx.mp4) = a plain GET with the cookie.
// The password lives in workspace/secrets/reelfast.json (gitignored); it is never logged.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, createWriteStream, rmSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { workspace } from "./lib.mjs";

export const KNOWN_IDS = { startLinkVideoAction: "40a54e1fd3f161d0f8d5952d4c2b7fe7867b5f5590", retryLinkTaskAction: "40bc80f16683a05854b5201f83982c867cea5d68ed" };
// Router state tree captured from the browser (Reelfast ignores a stale one; sent for parity with the browser).
const ROUTER_TREE = "%5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%2Cnull%2Cnull%2C49314%5D%7D%2Cnull%2Cnull%2C49234%5D";
export const STYLES_FALLBACK = [["", "Auto (each video a different style)"], ["ugc", "UGC"], ["unbox", "Unbox"], ["lifestyle", "Lifestyle"], ["problem", "Problem, then solution"], ["gift", "Gift moment"], ["detail", "Close-up detail"], ["story", "Short story"]];

const secretsDir = () => join(workspace, "secrets");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class ReelfastError extends Error { constructor(msg, extra = {}) { super(msg); this.name = "ReelfastError"; Object.assign(this, extra); } }

export function createReelfast({ fetchImpl = (...a) => fetch(...a), loginImpl, config, sessionFile, timeoutMs = 30000, retries = 3, retryDelayMs = 800 } = {}) {
  let cfg = config || null, cookie = "", ids = null, idsAt = 0;
  const sess = sessionFile || join(secretsDir(), "reelfast-session.json");
  const readCfg = () => {
    if (cfg) return cfg;
    const f = join(secretsDir(), "reelfast.json");
    if (!existsSync(f)) throw new ReelfastError("Reelfast is not configured: create workspace/secrets/reelfast.json with {\"base\":\"http://host:port\",\"password\":\"...\"}.");
    try { cfg = JSON.parse(readFileSync(f, "utf8")); } catch { throw new ReelfastError("workspace/secrets/reelfast.json is not valid JSON."); }
    if (!cfg.base || !cfg.password) throw new ReelfastError("workspace/secrets/reelfast.json needs base and password.");
    cfg.base = String(cfg.base).replace(/\/+$/, "");
    return cfg;
  };
  const base = () => readCfg().base;
  const loadCookie = () => { if (cookie) return cookie; try { cookie = JSON.parse(readFileSync(sess, "utf8")).cookie || ""; } catch {} return cookie; };
  const saveCookie = (c) => { cookie = c; try { mkdirSync(dirname(sess), { recursive: true }); writeFileSync(sess, JSON.stringify({ cookie: c, at: new Date().toISOString() })); } catch {} };

  // Headless login, once; the cookie header is cached in memory and in workspace/secrets.
  async function login() {
    const c = readCfg();
    if (loginImpl) { saveCookie(await loginImpl(c)); return cookie; }
    let chromium;
    try { ({ chromium } = await import("playwright-core")); } catch { throw new ReelfastError("playwright-core is missing (npm install)."); }
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const ctx = await browser.newContext(); const page = await ctx.newPage();
      await page.goto(`${c.base}/login`, { timeout: 20000 });
      await page.fill("input[type=password]", c.password);
      await page.click("button[type=submit], button:has-text('VÀO')");
      await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => { throw new ReelfastError("Reelfast login failed: the password was not accepted."); });
      const ck = (await ctx.cookies()).filter((x) => x.domain === new URL(c.base).hostname);
      if (!ck.length) throw new ReelfastError("Reelfast login gave no session cookie.");
      saveCookie(ck.map((x) => `${x.name}=${x.value}`).join("; "));
    } finally { await browser.close().catch(() => {}); }
    return cookie;
  }

  const isLoginRedirect = (r) => (r.status >= 300 && r.status < 400 && /\/login/.test(r.headers.get("location") || "")) || r.url?.includes("/login");
  // One request: timeout, session (re-login once on 401 / redirect to /login), 429/5xx retry with backoff.
  async function http(path, { method = "GET", headers = {}, body, raw = false, timeout = timeoutMs } = {}) {
    let relogged = false, lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (!loadCookie()) await login();
      try {
        const r = await fetchImpl(base() + path, { method, headers: { ...headers, cookie: loadCookie() }, body, redirect: "manual", signal: raw ? undefined : AbortSignal.timeout(timeout) });
        if (r.status === 401 || isLoginRedirect(r)) {
          if (relogged) throw new ReelfastError("Reelfast keeps asking for a login: check the password in workspace/secrets/reelfast.json.");
          relogged = true; cookie = ""; await login(); attempt--; continue;
        }
        if (r.status === 429 || r.status >= 500) {
          if (r.status >= 500 && method === "POST") return r; // the caller reads a POST 500 (bad request digest): never repeat a create
          lastErr = new ReelfastError(`Reelfast answered ${r.status}.`, { status: r.status });
          await sleep(retryDelayMs * 2 ** attempt); continue;
        }
        return r;
      } catch (e) {
        if (e instanceof ReelfastError) throw e;
        lastErr = new ReelfastError(`Cannot reach Reelfast (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`);
        if (method === "POST") throw lastErr;
        await sleep(retryDelayMs * 2 ** attempt);
      }
    }
    throw lastErr || new ReelfastError("Reelfast request failed.");
  }
  const text = async (path, o) => { const r = await http(path, o); if (!r.ok) throw new ReelfastError(`Reelfast answered ${r.status} for ${path.split("?")[0]}.`, { status: r.status }); return r.text(); };

  // Server action ids: found in the chunks the page loads; the known ids are the fallback.
  async function discoverActions({ force = false } = {}) {
    if (ids && !force && Date.now() - idsAt < 10 * 60 * 1000) return ids;
    const found = { ...KNOWN_IDS }; let source = "known";
    try {
      const html = await text("/");
      const chunks = [...new Set([...html.matchAll(/\/_next\/static\/chunks\/[^"'\\\s]+\.js/g)].map((m) => m[0]))];
      let hit = 0;
      await Promise.all(chunks.map(async (u) => {
        try {
          const js = await text(u);
          for (const m of js.matchAll(/createServerReference\)?\("([0-9a-f]{20,})"[^)]*?"(\w+Action)"/g)) { found[m[2]] = m[1]; hit++; }
        } catch {}
      }));
      if (hit) source = "page";
    } catch (e) { if (!/Cannot reach|login/.test(e.message)) source = "known"; else throw e; }
    ids = { ...found, source }; idsAt = Date.now();
    return ids;
  }
  const actionFetch = async (name, form) => {
    const post = async (id) => http("/", { method: "POST", headers: { "next-action": id, accept: "text/x-component", "next-router-state-tree": decodeURIComponent(ROUTER_TREE) }, body: form() });
    let r = await post((await discoverActions())[name]);
    if (r.status === 404 || (r.status >= 500 && /not found|Failed to find Server Action/i.test(await r.clone().text().catch(() => "")))) r = await post((await discoverActions({ force: true }))[name]);
    return r;
  };
  const newForm = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(`_1_${k}`, String(v ?? "")); f.append("0", '["$K1"]'); return f; };

  // The intake styles from the page (value, label), Auto first; the fixed list if the page cannot be read.
  async function styles() {
    try {
      const html = await text("/");
      const sel = html.match(/<select[^>]*id="intake-style"[\s\S]*?<\/select>/)?.[0] || "";
      const out = [...sel.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], decodeEntities(m[2])]);
      if (out.length) return out;
    } catch {}
    return STYLES_FALLBACK;
  }

  // ----- the library -----
  const pageUrl = (p, { q = "", status = "all", range = "all" } = {}) => `/videos?range=${range}&status=${status}&sort=desc&page=${p}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  async function listVideos({ page = 1, all = false, q = "", status = "all" } = {}) {
    const first = parseLibrary(await text(pageUrl(page, { q, status })));
    if (!all) return first;
    const rows = [...first.rows];
    for (let p = first.page + 1; p <= first.totalPages; p++) rows.push(...parseLibrary(await text(pageUrl(p, { q, status }))).rows);
    return { ...first, rows, page: 1 };
  }
  async function getVideo(rfId) {
    const { rows } = await listVideos({ q: rfId });
    return rows.find((r) => r.rf_id === rfId) || null;
  }
  // Create one video. The response has no job id: the new RF id is the new row of the library for this product link.
  async function createVideo({ url, style = "", notes = "", waitMs = 25000 }) {
    url = String(url || "").trim();
    if (!/^https?:\/\//i.test(url)) throw new ReelfastError("A product link (https://...) is required.");
    const before = new Set((await listVideos()).rows.map((r) => r.rf_id));
    const r = await actionFetch("startLinkVideoAction", () => newForm({ url, style, notes }));
    if (r.status !== 200) throw new ReelfastError(`Reelfast refused the video (HTTP ${r.status}): check the link and style.`, { status: r.status });
    const t0 = Date.now(); let host = "";
    try { host = new URL(url).hostname; } catch {}
    do {
      const rows = (await listVideos()).rows.filter((x) => !before.has(x.rf_id));
      const mine = rows.find((x) => x.url === url) || rows.find((x) => x.host === host) || (rows.length === 1 ? rows[0] : null);
      if (mine) return { ok: true, rfId: mine.rf_id, video: mine };
      await sleep(1500);
    } while (Date.now() - t0 < waitMs);
    return { ok: true, rfId: "", video: null }; // created, but the row did not show yet: the caller matches it later
  }
  async function retryVideo(rfId) {
    const v = await getVideo(rfId);
    if (!v) throw new ReelfastError(`${rfId} was not found in Reelfast.`);
    if (v.status !== "failed" || !v.failed_task) throw new ReelfastError(`${rfId} has not failed: nothing to retry.`);
    const f = () => { const x = new FormData(); x.append("_1_jobId", String(v.dossier_id)); x.append("_1_task", v.failed_task); x.append("0", '["$K1"]'); return x; };
    const r = await actionFetch("retryLinkTaskAction", f);
    if (r.status !== 200) throw new ReelfastError(`Reelfast refused the retry (HTTP ${r.status}).`, { status: r.status });
    return { ok: true, rfId, task: v.failed_task };
  }
  // The finished video: videoFile is a plain GET with the cookie. Written to outFile.part, then renamed.
  async function downloadVideo(rfId, outFile) {
    const v = await getVideo(rfId);
    if (!v) throw new ReelfastError(`${rfId} was not found in Reelfast.`);
    if (!v.video_file) throw new ReelfastError(`${rfId} has no finished video yet.`);
    const r = await http(v.video_file, { raw: true });
    if (!r.ok || !r.body) throw new ReelfastError(`Reelfast answered ${r.status} for the video file.`, { status: r.status });
    mkdirSync(dirname(outFile), { recursive: true });
    const part = outFile + ".part";
    try { await pipeline(Readable.fromWeb(r.body), createWriteStream(part)); renameSync(part, outFile); } catch (e) { rmSync(part, { force: true }); throw new ReelfastError(`The video download failed (${e.message}).`); }
    return { ok: true, file: outFile, bytes: statSync(outFile).size, video: v };
  }
  // Free Muse accounts from the home page ("Muse: N/M"): N = videos that can start now. null when the page does not show it.
  async function capacity() {
    const m = decodeEntities(await text("/")).replace(/<[^>]+>/g, " ").match(/Muse\s*:?\s*(\d+)\s*\/\s*(\d+)/i);
    return m ? { free: Number(m[1]), total: Number(m[2]) } : null;
  }
  // Forget the cached login (memory + file) so the next call logs in again, e.g. after the password or base URL changed.
  function reset() { cfg = config || null; cookie = ""; ids = null; idsAt = 0; try { rmSync(sess, { force: true }); } catch {} }
  // Log in now with the saved settings: { ok:true } or { ok:false, error } (the password never appears in the message).
  async function testLogin() {
    cookie = "";
    try { await login(); return { ok: true }; }
    catch (e) {
      cookie = "";
      if (!(e instanceof ReelfastError)) return { ok: false, error: "Cannot reach Reelfast at this address." };
      return { ok: false, error: /not accepted/.test(e.message) ? "Wrong password: Reelfast did not accept it." : e.message };
    }
  }
  return { login, reset, testLogin, discoverActions, capacity, styles, listVideos, getVideo, createVideo, retryVideo, downloadVideo, cookieHeader: () => loadCookie() };
}

const decodeEntities = (s) => String(s).replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<!-- -->/g, "");

// The RSC payload: concatenated self.__next_f.push([1,"..."]) strings. Returns the jobs (objects with code RF-...) and the paging block.
export function parseLibrary(html) {
  let payload = "";
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { payload += JSON.parse(m[1]); } catch {} }
  const jobs = new Map();
  for (const m of payload.matchAll(/\{"id":\d+,"code":"RF-\d+"/g)) {
    const o = balanced(payload, m.index);
    if (o && !jobs.has(o.code)) jobs.set(o.code, o);
  }
  const num = (re, d) => Number(payload.match(re)?.[1] ?? d);
  const counts = (() => { try { return JSON.parse(payload.match(/"counts":(\{[^}]*\})/)?.[1] || "{}"); } catch { return {}; } })();
  // progress / ETA from the table rows
  const prog = new Map();
  for (const tr of html.split("<tr").slice(1)) {
    const code = tr.match(/>(RF-\d+)</)?.[1]; if (!code) continue;
    const pct = tr.match(/aria-valuenow="(\d+)"/)?.[1];
    const eta = decodeEntities(tr).match(/còn ~(\d+) phút/)?.[1];
    prog.set(code, { progress: pct == null ? null : Number(pct), eta_min: eta == null ? null : Number(eta) });
  }
  const rows = [...jobs.values()].map((j) => {
    const p = prog.get(j.code) || {};
    const tasks = j.summary?.tasks || [];
    const errTask = tasks.find((t) => t.state === "error") || null;
    const stage = errTask || tasks.find((t) => t.state === "live") || null;
    // A task can carry an error while the job still says "running" (Muse busy: Reelfast waits ~10 min, then fails the next step). Kept as task_error (a warning, not a failure).
    const warnTask = tasks.find((t) => t.error && t.state !== "done" && t.state !== "skipped") || null;
    const failed = j.status === "failed";
    return {
      rf_id: j.code, dossier_id: j.dossierId ?? j.id, title: j.title || "", host: j.host || "", url: j.url || "", status: j.status,
      created: j.createdAt || "", finished: j.finishedAt || "", finished_ms: j.finishedMs || 0, started_ms: j.startedMs || 0, duration_s: j.seconds || 0, video_file: j.videoFile || "",
      progress: p.progress ?? (j.status === "done" ? 100 : 0), eta_min: failed ? null : p.eta_min ?? null, stage: stage ? stage.listLabel || stage.name : "",
      // failed with failedTask null: the task in state "error" (or the one with an error) is the one Reelfast's "Chạy lại" restarts
      failed_task: j.summary?.failedTask || (failed ? (errTask || warnTask)?.key || "" : ""),
      error: j.error || j.summary?.overallError || (failed ? (errTask || warnTask)?.error || "" : ""),
      task_error: !failed && warnTask ? `${warnTask.listLabel || warnTask.name}: ${warnTask.error}` : "",
    };
  });
  return { rows, counts, totalFiltered: num(/"totalFiltered":(\d+)/, rows.length), page: num(/"page":(\d+),"pageSize"/, 1), totalPages: num(/"totalPages":(\d+)/, 1) };
}

// The balanced {...} JSON object that starts at index i (strings and escapes respected).
function balanced(s, i) {
  let depth = 0, inStr = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (inStr) { if (c === "\\") k++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) { try { return JSON.parse(s.slice(i, k + 1)); } catch { return null; } }
  }
  return null;
}

let shared = null;
export const reelfast = () => (shared ||= createReelfast());
