// The Videos background worker. ONE job: move videos through their life (queued -> running -> done | failed) against a Reelfast client:
// poll progress, start queued items up to the concurrency, download finished mp4s, auto-retry failed / stalled ones (heal). No HTTP code here.
// Called by: src/video-routes.mjs (the routes start/stop it and read its state). Data: scripts/videos.mjs. Client: scripts/reelfast.mjs.
import { readIndex, saveItem, videoFile } from "../scripts/videos.mjs";

const active = (it) => it.status === "running";
export const log = (it, text) => { it.events = [...(it.events || []).slice(-19), { at: new Date().toISOString(), text }]; };

export function createVideoWorker({ rf, pollMs = 30000, stallMs = null }) {
  let timer = null, ticking = false, lastError = "";
  const pending = (idx = readIndex()) => idx.items.some((it) => active(it) || it.status === "queued");
  // At most max_retries automatic attempts per video (setting, default 2, 0 = off); then it stays failed for the user.
  const maxRetries = () => { const n = Number(readIndex().settings.max_retries); return Number.isFinite(n) ? Math.max(0, n) : 2; }; // no upper limit: the user sets it on the Videos page
  // Stuck after N minutes without a progress change (Videos page; 0 = never). A fixed stallMs (tests) wins.
  const stallLimit = () => { if (stallMs != null) return stallMs; const m = Number(readIndex().settings.stall_min); return (Number.isFinite(m) ? m : Number(process.env.SA_VIDEO_STALL_MIN || 12)) * 60000; };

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
  // Self-healing: a video that FAILS is retried (Reelfast retryLinkTaskAction), one that STALLS (no progress change for stallMs) is retried or re-created. Every attempt is logged in it.events.
  async function heal(it, why) {
    const n = (it.retries || 0) + 1;
    if (n > maxRetries()) { it.status = "failed"; it.note = ""; if (maxRetries()) it.error = (it.error ? it.error + " " : "") + `(gave up after ${n - 1} automatic retries)`; log(it, "gave up: " + why); return false; }
    it.retries = n; it.note = `Retry ${n}/${maxRetries()} (${why})`;
    try { await rf.retryVideo(it.rf_id); log(it, `retry ${n}: ${why}`); }
    catch (e) { // not retryable (e.g. still "running" but stalled): make a fresh job for the same product
      try { const r = await rf.createVideo({ url: it.product_url, style: it.style, notes: it.notes }); (it.replaced ||= []).push(it.rf_id); it.rf_id = r.rfId || ""; log(it, `re-created as ${it.rf_id || "new job"} (${why})`); }
      catch (e2) { it.status = "failed"; it.error = "Retry failed: " + e2.message; log(it, "retry failed: " + e2.message); return false; }
    }
    it.status = "running"; it.error = ""; it.progress_at = it.retried_at = Date.now(); it.last_progress = -1; it.last_stage = ""; it.finished = ""; return true;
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
        // The failure we already retried (Reelfast has not restarted the job yet): not a new failure, do not burn another retry. Stall healing still applies.
        const oldFailure = row.status === "failed" && it.retried_at && row.finished_ms && row.finished_ms < it.retried_at;
        // Stall clock (persisted in the item): reset only when the % or the Reelfast stage really changes (not on ETA text, not on an SA restart).
        if (row.progress !== it.last_progress || (row.stage || "") !== (it.last_stage ?? row.stage ?? "")) { it.last_progress = row.progress; it.progress_at = Date.now(); } else it.progress_at ||= Date.now();
        it.last_stage = row.stage || "";
        if (row.task_error && !(it.events || []).some((e) => e.text === "Reelfast: " + row.task_error)) log(it, "Reelfast: " + row.task_error);
        Object.assign(it, { progress: row.progress, eta_min: row.eta_min, stage: it.note ? it.note + (row.stage ? " · " + row.stage : "") : row.stage, duration_s: row.duration_s || it.duration_s, product_title: it.product_title || (row.title !== "404 Not Found" ? row.title : "") });
        if (row.status === "done") { it.status = "done"; it.note = ""; it.progress = 100; it.eta_min = null; it.finished = row.finished || new Date().toISOString(); saveItem(it); await download(it).catch((e) => { it.error = "Download: " + e.message; }); }
        else if (row.status === "failed" && !oldFailure) { it.status = "failed"; it.eta_min = null; it.error = row.error || "Reelfast stopped this video."; it.finished = row.finished || ""; await heal(it, "failed at " + (row.progress ?? "?") + "%"); }
        else if (it.status === "running" && stallLimit() > 0 && Date.now() - (it.progress_at || Date.now()) > stallLimit()) await heal(it, "no progress for " + Math.round((Date.now() - it.progress_at) / 60000) + " min");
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
  // After a restart the unfinished videos are picked up again.
  const resume = () => { if (pending()) { start(); setTimeout(() => tick(), 2000).unref?.(); } };
  return { tick, start, stop, resume, pending, download, heal, startOne, polling: () => !!timer, error: () => lastError };
}
