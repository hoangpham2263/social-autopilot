// The Videos page (Reelfast product videos, by script: scripts/reelfast.mjs). NOT a Run: no run lock, no agent, nothing in the post catalog, the register or Metricool.
//   GET  /api/videos/list | status     items (newest first), queue size, running count, concurrency, styles, brands
//   GET  /api/videos/products?brand=   the brand's products (the page searches them)
//   POST /api/videos/create {brand, items:[{url,title}] | url, style, notes}   queued; at most `concurrency` run at once
//   POST /api/videos/retry|delete|download {id}      retry on Reelfast / delete the LOCAL copy and row / fetch the mp4 now
//   POST /api/videos/settings {concurrency}
//   GET  /api/videos/file?id=[&dl=1]   the local mp4 (Range supported) for the player / download
// A poller (every 30 s, only while something runs or waits) updates progress, downloads finished videos and starts queued ones.
import { createReadStream, statSync, readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { workspace } from "../scripts/lib.mjs";
const RF_BASE = "http://192.168.9.137:8792", RF_PASSWORD = "24682468";
import { reelfast as shared } from "../scripts/reelfast.mjs";
import { STYLE_LABELS, readIndex, saveIndex, saveItem, removeItem, newItem, videoFile, hasFile, brandProducts } from "../scripts/videos.mjs";

export function createVideoRoutes({ root, discovered, rf = shared(), pollMs = 30000 }) {
  let timer = null, ticking = false, lastError = "";
  const active = (it) => it.status === "running";
  const pending = (idx = readIndex()) => idx.items.some((it) => active(it) || it.status === "queued");
  const find = (id) => readIndex().items.find((x) => x.id === id);
  const clampN = (n) => Math.min(24, Math.max(1, Math.round(Number(n)) || 3));

  // Reelfast connection: workspace/secrets/reelfast.json {base,password}; the password is never returned.
  const rfFile = () => join(workspace, "secrets", "reelfast.json");
  const rfRead = () => { try { return JSON.parse(readFileSync(rfFile(), "utf8")) || {}; } catch { return {}; } };
  const rfSettings = () => { const c = rfRead(); return { base: String(c.base || RF_BASE).replace(/\/+$/, ""), has_password: !existsSync(rfFile()) || !!c.password }; };
  function saveRfSettings(b) {
    const cur = rfRead(), next = { ...cur, base: cur.base || RF_BASE, password: cur.password || RF_PASSWORD };
    if (b.reelfast_base !== undefined && String(b.reelfast_base).trim() !== "") {
      const u = String(b.reelfast_base).trim();
      if (!/^https?:\/\/[^\s/]+[^\s]*$/i.test(u)) throw new Error("The Reelfast address must start with http:// or https://.");
      next.base = u.replace(/\/+$/, "");
    }
    if (b.reelfast_password !== undefined && String(b.reelfast_password) !== "") {
      const p = String(b.reelfast_password);
      if (p.length > 200) throw new Error("The password is too long (200 characters at most).");
      next.password = p;
    }
    mkdirSync(dirname(rfFile()), { recursive: true });
    const tmp = rfFile() + ".tmp"; writeFileSync(tmp, JSON.stringify(next, null, 2)); renameSync(tmp, rfFile());
    rf.reset?.(); // next call logs in again with the new settings
  }

  async function startOne(it) {
    try {
      const r = await rf.createVideo({ url: it.product_url, style: it.style, notes: it.notes });
      it.status = "running"; it.rf_id = r.rfId || ""; it.created = new Date().toISOString(); it.error = "";
      if (r.video) { it.progress = r.video.progress; it.stage = r.video.stage; it.eta_min = r.video.eta_min; }
    } catch (e) { it.status = "failed"; it.error = e.message; }
    saveItem(it);
  }
  async function download(it) {
    if (!it.rf_id) throw new Error("This video has no Reelfast id yet.");
    const r = await rf.downloadVideo(it.rf_id, videoFile(it));
    it.file = "video.mp4"; saveItem(it); return r;
  }
  // Self-healing: a video that FAILS is retried (Reelfast retryLinkTaskAction), one that STALLS (no progress change for STALL_MS) is retried or re-created.
  // At most max_retries automatic attempts per video (setting, default 2, 0 = off); then it stays failed for the user. Every attempt is logged in it.events.
  const STALL_MS = Number(process.env.SA_VIDEO_STALL_MIN || 12) * 60000;
  const maxRetries = () => { const n = Number(readIndex().settings.max_retries); return Number.isFinite(n) ? Math.max(0, Math.min(5, n)) : 2; };
  const log = (it, text) => { it.events = [...(it.events || []).slice(-19), { at: new Date().toISOString(), text }]; };
  async function heal(it, why) {
    const n = (it.retries || 0) + 1;
    if (n > maxRetries()) { it.status = "failed"; it.note = ""; if (maxRetries()) it.error = (it.error ? it.error + " " : "") + `(gave up after ${n - 1} automatic retries)`; log(it, "gave up: " + why); return false; }
    it.retries = n; it.note = `Retry ${n}/${maxRetries()} (${why})`;
    try { await rf.retryVideo(it.rf_id); log(it, `retry ${n}: ${why}`); }
    catch (e) { // not retryable (e.g. still "running" but stalled): make a fresh job for the same product
      try { const r = await rf.createVideo({ url: it.product_url, style: it.style, notes: it.notes }); (it.replaced ||= []).push(it.rf_id); it.rf_id = r.rfId || ""; log(it, `re-created as ${it.rf_id || "new job"} (${why})`); }
      catch (e2) { it.status = "failed"; it.error = "Retry failed: " + e2.message; log(it, "retry failed: " + e2.message); return false; }
    }
    it.status = "running"; it.error = ""; it.progress_at = Date.now(); it.last_progress = -1; it.finished = ""; return true;
  }
  // One pass: refresh running items, download finished ones, start queued ones up to the concurrency.
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      const idx = readIndex();
      const claimed = new Set(idx.items.map((x) => x.rf_id).filter(Boolean));
      let recent = null;
      for (const it of idx.items.filter(active)) {
        let row = null;
        if (it.rf_id) row = await rf.getVideo(it.rf_id);
        else { // created, row not seen yet: match by link among rows nobody claimed
          recent ||= (await rf.listVideos()).rows;
          row = recent.find((r) => !claimed.has(r.rf_id) && r.url === it.product_url) || null;
          if (row) { it.rf_id = row.rf_id; claimed.add(row.rf_id); }
        }
        if (!row) continue;
        if (row.progress !== it.last_progress) { it.last_progress = row.progress; it.progress_at = Date.now(); } else it.progress_at ||= Date.now();
        Object.assign(it, { progress: row.progress, eta_min: row.eta_min, stage: it.note ? it.note + (row.stage ? " · " + row.stage : "") : row.stage, duration_s: row.duration_s || it.duration_s, product_title: it.product_title || (row.title !== "404 Not Found" ? row.title : "") });
        if (row.status === "done") { it.status = "done"; it.note = ""; it.progress = 100; it.eta_min = null; it.finished = row.finished || new Date().toISOString(); saveItem(it); await download(it).catch((e) => { it.error = "Download: " + e.message; }); }
        else if (row.status === "failed") { it.status = "failed"; it.eta_min = null; it.error = row.error || "Reelfast stopped this video."; it.finished = row.finished || ""; await heal(it, "failed at " + (row.progress ?? "?") + "%"); }
        else if (it.status === "running" && Date.now() - (it.progress_at || Date.now()) > STALL_MS) await heal(it, "no progress for " + Math.round((Date.now() - it.progress_at) / 60000) + " min");
        saveItem(it);
      }
      const after = readIndex();
      let free = after.settings.concurrency - after.items.filter(active).length;
      for (const it of after.items.slice().reverse().filter((x) => x.status === "queued")) { if (free-- <= 0) break; await startOne(it); }
      lastError = "";
    } catch (e) { lastError = e.message; } finally { ticking = false; }
    if (!pending()) stop();
  }
  const start = () => { if (!timer) { timer = setInterval(() => { tick(); }, pollMs); timer.unref?.(); } };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
  const view = () => {
    const idx = readIndex(); const brands = discovered().brands; const names = Object.fromEntries(brands.map((b) => [b.id, b.brand || b.id]));
    return { items: idx.items.map((it) => ({ ...it, brand_name: names[it.brand] || (it.brand === "adhoc" ? "Ad hoc" : it.brand), local: hasFile(it) })), running: idx.items.filter(active).length, queued: idx.items.filter((x) => x.status === "queued").length, concurrency: idx.settings.concurrency, styles: STYLE_LABELS, brands: brands.map((b) => ({ id: b.id, name: b.brand || b.id })), polling: !!timer, error: lastError };
  };
  if (pending()) { start(); setTimeout(() => tick(), 2000).unref?.(); } // after a restart the unfinished videos are picked up again

  function serve(req, res, it) {
    const f = videoFile(it); let size;
    try { size = statSync(f).size; } catch { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"error":"The video is not downloaded yet."}'); }
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""); let s = 0, e = size - 1, code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { s = +m[1]; if (m[2]) e = Math.min(+m[2], size - 1); } else s = Math.max(0, size - +m[2]);
      if (s > e || s >= size) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
      code = 206;
    }
    const h = { "content-type": "video/mp4", "accept-ranges": "bytes", "content-length": e - s + 1, "cache-control": "private, max-age=60", "content-disposition": /[?&]dl=1/.test(req.url) ? `attachment; filename="${it.rf_id || it.id}.mp4"` : "inline" };
    if (code === 206) h["content-range"] = `bytes ${s}-${e}/${size}`;
    res.writeHead(code, h); if (req.method === "HEAD") return res.end();
    createReadStream(f, { start: s, end: e }).pipe(res);
  }

  return {
    tick, stop, view,
    async handle(path, req, res, { api, body, send, get }) {
      const m = req.method;
      if ((path === "/api/videos/list" || path === "/api/videos/status") && m === "GET") return api(res, () => view()), true;
      if (path === "/api/videos/products" && m === "GET") return api(res, () => ({ products: brandProducts(root, get("brand")) })), true;
      if (path === "/api/videos/file" && (m === "GET" || m === "HEAD")) { const it = find(get("id")); if (!it) send(res, 404, { error: "Unknown video." }); else serve(req, res, it); return true; }
      if (path === "/api/videos/create" && m === "POST") return api(res, async () => {
        const b = await body(req); const style = String(b.style || "");
        if (!STYLE_LABELS.some(([v]) => v === style)) throw new Error("Unknown style.");
        const list = (Array.isArray(b.items) && b.items.length ? b.items : b.url ? [{ url: b.url, title: b.title }] : []).slice(0, 50);
        const seen = new Set(); const made = [];
        for (const x of list) {
          const url = String(x.url || "").trim();
          if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error(`"${url.slice(0, 60)}" is not a product link (https://...).`);
          if (seen.has(url)) continue; seen.add(url);
          made.push(newItem({ brand: b.brand, product_url: url, product_title: String(x.title || ""), style, notes: String(b.notes || "").slice(0, 500) }));
        }
        if (!made.length) throw new Error("Choose a product or paste a link.");
        for (const it of made.reverse()) saveItem(it); // newest first in the list, the first chosen is created first
        start(); await tick();
        return { ok: true, count: made.length, ...view() };
      }), true;
      if (path === "/api/videos/retry" && m === "POST") return api(res, async () => {
        const it = find(String((await body(req)).id || "")); if (!it) throw new Error("Unknown video.");
        if (it.status !== "failed") throw new Error("Only a failed video can be retried.");
        if (it.rf_id) { await rf.retryVideo(it.rf_id); it.status = "running"; it.progress = 0; } else it.status = "queued"; // never reached Reelfast: queue again
        it.error = ""; saveItem(it);
        start(); setTimeout(() => tick(), 1500).unref?.();
        return { ok: true, ...view() };
      }), true;
      if (path === "/api/videos/delete" && m === "POST") return api(res, async () => { if (!removeItem(String((await body(req)).id || ""))) throw new Error("Unknown video."); return { ok: true, ...view() }; }), true;
      if (path === "/api/videos/download" && m === "POST") return api(res, async () => {
        const it = find(String((await body(req)).id || "")); if (!it) throw new Error("Unknown video.");
        if (it.status !== "done") throw new Error("The video is not finished yet.");
        await download(it); return { ok: true, ...view() };
      }), true;
      if (path === "/api/videos/settings" && m === "GET") return api(res, () => ({ concurrency: readIndex().settings.concurrency, reelfast: rfSettings() })), true;
      if (path === "/api/videos/settings" && m === "POST") return api(res, async () => {
        const b = await body(req);
        if (b.reelfast_base !== undefined || b.reelfast_password !== undefined) saveRfSettings(b);
        if (b.concurrency !== undefined) { const idx = readIndex(); idx.settings.concurrency = clampN(b.concurrency); saveIndex(idx); start(); setTimeout(() => tick(), 500).unref?.(); }
        return { ok: true, ...view(), reelfast: rfSettings() };
      }), true;
      if (path === "/api/videos/reelfast-test" && m === "POST") return api(res, async () => await rf.testLogin()), true;
      return false;
    },
  };
}
