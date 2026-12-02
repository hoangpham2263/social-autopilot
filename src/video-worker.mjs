// The Videos background worker. ONE job: move videos through their life (queued -> running -> done | failed) against a Reelfast client:
// poll progress, start queued items up to the concurrency, download finished mp4s, auto-retry failed / stalled ones (heal). No HTTP code here.
// Called by: src/video-routes.mjs (the routes start/stop it and read its state). Data: scripts/videos.mjs. Client: scripts/reelfast.mjs.
import { readIndex, saveIndex, saveItem, videoFile } from "../scripts/videos.mjs";

const active = (it) => it.status === "running";
export const log = (it, text) => { it.events = [...(it.events || []).slice(-19), { at: new Date().toISOString(), text }]; };

// Failure class of a Reelfast row, from its error text / failed task (texts seen 2026-12-02, RF-0002..RF-0088).
export function classify(row) {
  const e = String(row?.error || "");
  if (row?.failed_task === "photos" || /Không đọc được trang sản phẩm/i.test(e)) return "bad_page";
  if (/vẫn đang tạo lượt trước/i.test(e)) return "muse_busy";
  if (/không thấy video mới|chờ Muse tạo video/i.test(e)) return "video_timeout";
  return "unknown";
}
export const museAccount = (row) => String(row?.error || "").match(/Muse\s*:?\s*"([^"]+)"/)?.[1] || "";
const REASON = { bad_page: "product page unreadable", muse_busy: "Muse busy", video_timeout: "Muse video timeout", stalled: "no progress", unknown: "Reelfast error" };
// THE STANDARD per failure class (shown read-only in Settings > Videos, same table in docs/REELFAST.md). decide() below implements it.
export const POLICY = [
  { cls: "muse_stuck", error: "Same Muse account stuck on 2 jobs (within 60 min)", action: "Stop, ask to reset the account in Reelfast (Muse accounts), then Retry" },
  { cls: "muse_busy", error: "Muse account stuck (\"vẫn đang tạo lượt trước\")", action: "New job now (Reelfast's retry reuses the same stuck account)" },
  { cls: "video_timeout", error: "Muse video timeout (\"không thấy video mới\")", action: "Retry once (keeps finished scenes), then new job" },
  { cls: "bad_page", error: "Product page unreadable (Photos)", action: "One new job, then stop: bad link" },
  { cls: "unknown", error: "Any other Reelfast error", action: "Retry once, then new job" },
  { cls: "stalled", error: "No progress for \"Stuck after\" minutes", action: "Wait: Reelfast fails the stuck step itself (never 2 jobs at once)" },
];

// pauseMs: wait before a Reelfast retry (same account, give it a moment); newJobPauseMs: wait before a new job (another account, nothing to wait for).
// Stuck Muse accounts, across jobs and items (index.json state.stuck_accounts {acc: {count, since, last_at, rf_ids}}). A new job does NOT
// avoid the account for the Script step (RF-0088/89/90 all died on the same account), so a 2nd job failing on a marked account stops early.
export const STUCK_MS = 60 * 60000;
const POST_SCRIPT = /^(Scenes|Video)/;
export function stuckAccounts(now = Date.now()) {
  const idx = readIndex(), all = idx.state.stuck_accounts || {}, live = Object.fromEntries(Object.entries(all).filter(([, v]) => now - (v.last_at || 0) < STUCK_MS));
  if (Object.keys(live).length !== Object.keys(all).length) { idx.state.stuck_accounts = live; saveIndex(idx); }
  return live;
}
function markStuck(acc, rfId) {
  const idx = readIndex(), m = (idx.state.stuck_accounts ||= {}), now = Date.now(), v = m[acc] && now - m[acc].last_at < STUCK_MS ? m[acc] : { count: 0, since: now, rf_ids: [] };
  if (!v.rf_ids.includes(rfId)) { v.count++; v.rf_ids = [...v.rf_ids, rfId].slice(-10); }
  v.last_at = now; m[acc] = v; saveIndex(idx); return v;
}
function clearStuck(why) { const idx = readIndex(); if (Object.keys(idx.state.stuck_accounts || {}).length) { idx.state.stuck_accounts = {}; saveIndex(idx); return why; } return ""; }

export function createVideoWorker({ rf, pollMs = 30000, stallMs = null, pauseMs = 60000, newJobPauseMs = Math.min(15000, pauseMs) }) {
  let timer = null, ticking = false, lastError = "";
  const pending = (idx = readIndex()) => idx.items.some((it) => active(it) || it.status === "queued");
  // At most max_retries automatic attempts per video (setting, default 1, 0 = off); then it stays failed for the user.
  const maxRetries = () => { const n = Number(readIndex().settings.max_retries); return Number.isFinite(n) ? Math.max(0, n) : 1; }; // no upper limit: the user sets it on the Videos page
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
  // Fresh jobs for the same product after Reelfast retries stop helping (setting max_recreates, default 2, 0 = never).
  const maxRecreates = () => { const n = Number(readIndex().settings.max_recreates); return Number.isFinite(n) ? Math.max(0, n) : 2; };

  // ESCALATION POLICY (one place, see POLICY). Input: the failed row's class -> "retry" | "recreate" | "give_up", with a short reason.
  //   muse_busy     -> new job now: Reelfast's retry reuses the SAME stuck account (RF-0088 failed 4x that way); a new job gets the free account unused the longest.
  //   video_timeout -> retry while max_retries allows (keeps finished scenes); the same account timing out again -> new job.
  //   bad_page      -> one new job, then give up: bad link.
  //   unknown       -> retry while max_retries allows, then new job.
  //   stalled       -> handled in tick(): wait while Reelfast says running (no 2nd live job), its own step timeout makes it "failed".
  // New jobs are capped by max_recreates; then the item stays failed with the reason.
  function decide(it, cls, account) {
    const retriesLeft = (it.retries || 0) < maxRetries(), recreatesLeft = (it.recreates || 0) < maxRecreates();
    const sameAccount = !!account && account === it.last_account;
    if (cls === "bad_page") return recreatesLeft && !(it.recreates_bad_page) ? ["recreate", "product page unreadable"] : ["give_up", "product page unreadable (bad link?)"];
    // Muse account stuck: Reelfast's retry always reuses the same account (seen 4x on RF-0088), so go straight to a new job (= another account).
    if (cls === "muse_busy" || (cls === "video_timeout" && sameAccount)) return recreatesLeft ? ["recreate", "Muse account stuck"] : ["give_up", "Muse account stuck"];
    if (retriesLeft) return ["retry", REASON[cls]];
    return recreatesLeft ? ["recreate", REASON[cls] + ", retries used"] : ["give_up", REASON[cls]];
  }

  // One escalation step, logged on the item (events + history); the item keeps its SA id, only rf_id changes on a re-create.
  async function heal(it, cls, account = "") {
    const [action, why] = decide(it, cls, account);
    it.last_account = account || it.last_account || "";
    const attempt = 1 + (it.retries || 0) + (it.recreates || 0) + 1;
    if (action === "give_up") {
      it.status = "failed"; it.note = ""; it.heal_at = 0;
      it.error = (it.error ? it.error + " " : "") + `(gave up: ${why}, after ${attempt - 1} attempts)`; log(it, "gave up: " + why); return false;
    }
    if (action === "retry") {
      it.retries = (it.retries || 0) + 1;
      try { await rf.retryVideo(it.rf_id); it.note = `Attempt ${attempt} · retry ${it.rf_id} after ${why}`; log(it, it.note); }
      catch (e) { log(it, `retry refused (${e.message}): re-creating`); return recreate(it, why, attempt); }
    } else return recreate(it, why, attempt);
    return running(it);
  }
  async function recreate(it, why, attempt) {
    if ((it.recreates || 0) >= maxRecreates()) { it.status = "failed"; it.note = ""; it.error = (it.error ? it.error + " " : "") + `(gave up: ${why})`; log(it, "gave up: " + why); return false; }
    try {
      const r = await rf.createVideo({ url: it.product_url, style: it.style, notes: it.notes });
      const old = it.rf_id; it.recreates = (it.recreates || 0) + 1; if (/unreadable/.test(why)) it.recreates_bad_page = true;
      (it.replaced ||= []).push(old); it.rf_id = r.rfId || ""; it.last_account = "";
      (it.history ||= []).push({ at: new Date().toISOString(), rf_id: old, text: `replaced by ${it.rf_id || "a new job"} after ${why}` });
      it.note = `Attempt ${attempt} · new job ${it.rf_id || "(starting)"} after ${why}`; log(it, it.note);
    } catch (e) { it.status = "failed"; it.note = ""; it.error = "Re-create failed: " + e.message; log(it, it.error); return false; }
    return running(it);
  }
  const running = (it) => { it.status = "running"; it.error = ""; it.heal_at = 0; it.progress_at = it.retried_at = Date.now(); it.last_progress = -1; it.last_stage = ""; it.finished = ""; return true; };
  // One pass: refresh running items, download finished ones, start queued ones up to the concurrency.
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      const idx = readIndex();
      const claimed = new Set(idx.items.flatMap((x) => [x.rf_id, ...(x.replaced || [])]).filter(Boolean)); // a replaced (old) job of the same link is never matched again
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
        // The failure we already retried (Reelfast has not restarted the job yet): not a new failure for 3 min; still shown after that = the retry did not take, escalate again.
        const oldFailure = row.status === "failed" && it.retried_at && row.finished_ms && row.finished_ms < it.retried_at && Date.now() - it.retried_at < 3 * 60000;
        // Stall clock (persisted in the item): reset only when the % or the Reelfast stage really changes (not on ETA text, not on an SA restart).
        if (row.progress !== it.last_progress || (row.stage || "") !== (it.last_stage ?? row.stage ?? "")) { it.last_progress = row.progress; it.progress_at = Date.now(); } else it.progress_at ||= Date.now();
        // a job reaching Scenes/Video after the mark = Muse writes scripts again: the stuck marks are cleared
        if (POST_SCRIPT.test(row.stage || "") && !POST_SCRIPT.test(it.last_stage || "") && it.last_stage !== undefined) { const c = clearStuck("x"); if (c) log(it, `${row.rf_id} passed Script: stuck Muse accounts cleared`); }
        it.last_stage = row.stage || "";
        if (row.task_error && !(it.events || []).some((e) => e.text === "Reelfast: " + row.task_error)) log(it, "Reelfast: " + row.task_error);
        Object.assign(it, { progress: row.progress, eta_min: row.eta_min, stage: it.note ? it.note + (row.stage ? " · " + row.stage : "") : row.stage, duration_s: row.duration_s || it.duration_s, product_title: it.product_title || (row.title !== "404 Not Found" ? row.title : "") });
        if (row.status === "done") { it.status = "done"; it.note = ""; it.progress = 100; it.eta_min = null; it.finished = row.finished || new Date().toISOString(); saveItem(it); await download(it).catch((e) => { it.error = "Download: " + e.message; }); }
        else if (row.status === "failed" && !oldFailure) { // short pause (longer before a same-account retry), then one escalation step
          it.eta_min = null; it.error = row.error || "Reelfast stopped this video.";
          const cls = classify(row), acc = museAccount(row);
          if (!it.heal_at && cls === "muse_busy" && acc) {
            const prev = stuckAccounts()[acc], other = prev && prev.rf_ids.some((x) => x !== row.rf_id);
            const v = markStuck(acc, row.rf_id);
            if (other) { // the same account already failed on another job within 60 min: retrying or a new job only burns time
              it.status = "failed"; it.note = ""; it.heal_at = 0; it.stuck_account = acc;
              it.error = `Muse account ${acc} is stuck on Reelfast. Reset or disable it in Reelfast (Muse accounts), then press Retry.`;
              log(it, `stopped early: Muse account ${acc} stuck on ${v.rf_ids.join(", ")}`); saveItem(it); continue;
            }
          }
          if (!it.heal_at) {
            const [act] = decide(it, classify(row), museAccount(row)), wait = act === "retry" ? pauseMs : act === "recreate" ? newJobPauseMs : 0;
            it.heal_at = Date.now() + wait; log(it, `failed at ${row.progress ?? "?"}% (${REASON[classify(row)]}): ${act === "give_up" ? "stopping" : (act === "retry" ? "retry" : "new job") + " in " + Math.round(wait / 1000) + " s"}`);
          }
          if (Date.now() >= it.heal_at) await heal(it, classify(row), museAccount(row));
        }
        else if (it.status === "running" && row.status !== "failed" && stallLimit() > 0 && Date.now() - (it.progress_at || Date.now()) > stallLimit()) {
          // stalled while Reelfast says running: no second live job (Reelfast has no cancel); its own step timeouts turn it into "failed", handled above
          const msg = `no progress for ${Math.round((Date.now() - it.progress_at) / 60000)} min, waiting for Reelfast to stop it`;
          if (!(it.events || []).some((e) => e.text.startsWith("no progress for") && Date.now() - Date.parse(e.at) < stallLimit())) log(it, msg);
        }
        saveItem(it);
      }
      // A failed video whose Reelfast job runs again (someone pressed "Chạy lại" in Reelfast, or an older SA gave up) is followed again; no attempt is counted.
      const revived = idx.items.filter((x) => x.status === "failed" && x.rf_id);
      if (revived.length) {
        recent ||= (await rf.listVideos()).rows;
        for (const it of revived) {
          const row = recent.find((r) => r.rf_id === it.rf_id);
          if (row?.status === "running") { running(it); it.progress = row.progress; it.stage = row.stage; log(it, `${it.rf_id} runs again in Reelfast: following it`); saveItem(it); }
        }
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
  const resume = () => { start(); setTimeout(() => tick(), 2000).unref?.(); }; // always one pass: it also picks up failed videos that run again in Reelfast, then stops if nothing is pending
  return { tick, start, stop, resume, pending, download, heal, startOne, polling: () => !!timer, error: () => lastError };
}
