// The Videos background worker. ONE job: move videos through their life (queued -> running -> done | failed) against a Reelfast client:
// poll progress, start queued items up to the concurrency, download finished mp4s, auto-retry failed / stalled ones (heal). No HTTP code here.
// Called by: src/video-routes.mjs (the routes start/stop it and read its state). Data: scripts/videos.mjs. Client: scripts/reelfast.mjs.
import { readIndex, saveIndex, saveItem, videoFile } from "../scripts/videos.mjs";
import { threadsOf, settings } from "../scripts/lib.mjs";
import { setPref } from "../scripts/video-prefs.mjs";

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
  { cls: "any", error: "Any Reelfast error (Muse busy, video timeout, product page unreadable, other)", action: "Skip the product (7 days), make the next one (keeps the batch count)" },
  { cls: "muse_stuck", error: "Same Muse account stuck on 2 jobs (within 60 min)", action: "Stop, pause replacements, ask to reset the account in Reelfast (Muse accounts)" },
  { cls: "streak", error: "\"Pause after\" failures in a row (different products)", action: "Pause replacements for the brand; resumes when a job passes Script, or on Resume" },
  { cls: "stalled", error: "No progress for \"Stuck after\" minutes", action: "Wait: Reelfast fails the stuck step itself (never 2 jobs at once)" },
];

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
// Batches (state.batches {id: {brand, collection, target, created, replaced, closed?, note?}}): every create/auto call is one batch; the worker keeps
// done + running + queued = target by queueing the next product when one fails. Fail streak + pause per brand (state.streak / state.paused).
const mutate = (fn) => { const idx = readIndex(); const r = fn(idx.state, idx); saveIndex(idx); return r; };
export function pausedBrands() { return readIndex().state.paused || {}; }
export const resumeBrand = (brand) => mutate((st) => { if (brand) { delete (st.paused ||= {})[brand]; delete (st.streak ||= {})[brand]; } else { st.paused = {}; st.streak = {}; } });
export function batchStats() {
  const idx = readIndex(), out = [];
  for (const [id, b] of Object.entries(idx.state.batches || {})) {
    const its = idx.items.filter((x) => x.batch === id && !x.dropped), n = (s) => its.filter((x) => x.status === s).length;
    out.push({ id, brand: b.brand, collection: b.collection || "", target: b.target, done: n("done"), running: n("running"), queued: n("queued"), failed: n("failed"), replaced: b.replaced || 0, closed: b.closed || "", note: b.note || "", paused: !!(idx.state.paused || {})[b.brand] });
  }
  return out;
}
function clearStuck(why) { const idx = readIndex(); if (Object.keys(idx.state.stuck_accounts || {}).length) { idx.state.stuck_accounts = {}; saveIndex(idx); return why; } return ""; }

// pick(batch) -> a new queued item saved in the store (the next product of the batch's brand / collection, auto style/voice/notes) or null when none is left;
// given by src/video-routes.mjs (it owns the picker).
export function createVideoWorker({ rf, pollMs = 30000, stallMs = null, pauseMs = 60000, newJobPauseMs = Math.min(15000, pauseMs), pick = null, threads = () => threadsOf(settings()) }) {
  let timer = null, ticking = false, lastError = "";
  const pending = (idx = readIndex()) => idx.items.some((it) => !it.dropped && (active(it) || it.status === "queued"));
  // Retries of the same product (setting max_retries, default 0 = none: a failed product is skipped and the next one made; kept for a manual setting).
  const maxRetries = () => { const n = Number(readIndex().settings.max_retries); return Number.isFinite(n) ? Math.max(0, n) : 0; };
  // Pause replacements for a brand after N failures in a row (setting pause_after, default 3, 0 = never).
  const pauseAfter = () => { const n = Number(readIndex().settings.pause_after); return Number.isFinite(n) ? Math.max(0, n) : 3; }; // no upper limit: the user sets it on the Videos page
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
  // ESCALATION POLICY (one place, see POLICY). Default: no retry, any failure gives the product up (skip mark) and topUp() queues the next product,
  // so the batch still yields its count. With max_retries > 0: muse_busy retries as a NEW job (a Reelfast retry reuses the stuck account), others as a Reelfast retry.
  //   muse_stuck -> tick() stops early and pauses the brand's replacements (another product would hit the same account).
  //   streak     -> pause_after failures in a row pause the brand's replacements; a job passing Script or Resume clears it.
  //   stalled    -> tick() waits while Reelfast says running (no 2nd live job); its own step timeout makes it "failed".
  function decide(it, cls) {
    const used = (it.retries || 0) + (it.recreates || 0), left = used < maxRetries();
    if (cls === "bad_page" || !left) return ["give_up", REASON[cls]];
    return cls === "muse_busy" ? ["recreate", "Muse account busy"] : ["retry", REASON[cls]];
  }

  // One escalation step, logged on the item (events + history).
  async function heal(it, cls, account = "") {
    const [action, why] = decide(it, cls);
    it.last_account = account || it.last_account || "";
    const attempt = 1 + (it.retries || 0) + (it.recreates || 0) + 1;
    if (action === "give_up") return giveUp(it, why);
    if (action === "retry") {
      it.retries = (it.retries || 0) + 1;
      try { await rf.retryVideo(it.rf_id); it.note = `Attempt ${attempt} · retry ${it.rf_id} after ${why}`; log(it, it.note); }
      catch (e) { log(it, `retry refused (${e.message})`); return giveUp(it, why); }
    } else return recreate(it, why, attempt);
    return running(it);
  }
  // Give the product up: failed + skip mark (the picker leaves it out for SKIP_DAYS) + fail streak; topUp() makes the replacement.
  async function giveUp(it, why) {
    it.status = "failed"; it.note = ""; it.heal_at = 0;
    it.error = (it.error ? it.error + " " : "") + `(gave up: ${why})`; log(it, "gave up: " + why + (it.batch ? ", the next product replaces it" : ""));
    if (it.brand && it.brand !== "adhoc") { try { setPref(it.brand, it.product_url, { skip: { reason: why, at: new Date().toISOString(), item: it.id } }); } catch { /* the skip mark is a convenience */ } }
    const k = pauseAfter();
    mutate((st) => {
      const s = ((st.streak ||= {})[it.brand] ||= { n: 0, urls: [] });
      if (!s.urls.includes(it.product_url)) { s.n++; s.urls = [...s.urls, it.product_url].slice(-20); }
      s.last_error = it.error.slice(0, 300); s.at = new Date().toISOString();
      if (k && s.n >= k && !(st.paused ||= {})[it.brand]) { st.paused[it.brand] = { reason: `Reelfast keeps failing: ${s.n} in a row`, last_error: s.last_error, at: s.at }; log(it, `replacements paused for ${it.brand}: ${s.n} failures in a row`); }
    });
    return false;
  }
  // Keep every open batch at its count: done + running + queued = target. A missing video = the next product (pick); none left or the brand paused = wait.
  async function topUp() {
    if (!pick) return;
    const idx = readIndex(), batches = idx.state.batches || {}, paused = idx.state.paused || {};
    for (const [id, b] of Object.entries(batches)) {
      if (b.closed) { if (Date.now() - Date.parse(b.closed) > 86400000) mutate((st) => { delete st.batches[id]; }); continue; }
      const cur = readIndex().items.filter((x) => x.batch === id && !x.dropped), have = cur.filter((x) => ["done", "running", "queued"].includes(x.status)).length;
      if (cur.filter((x) => x.status === "done").length >= b.target) { mutate((st) => { st.batches[id].closed = new Date().toISOString(); }); continue; }
      if (paused[b.brand]) continue;
      for (let need = b.target - have; need > 0; need--) {
        let nx = null; try { nx = await pick({ id, ...b }); } catch (e) { mutate((st) => { st.batches[id].note = "Replacement failed: " + e.message; }); break; }
        if (!nx) { mutate((st) => { st.batches[id].note = "No other product left to pick"; st.batches[id].closed = new Date().toISOString(); }); break; }
        const old = readIndex().items.find((x) => x.batch === id && !x.dropped && x.status === "failed" && !x.replaced_by);
        if (old) { old.replaced_by = nx.id; (old.history ||= []).push({ at: new Date().toISOString(), rf_id: old.rf_id, text: `replaced by ${nx.id} for ${nx.product_title || nx.product_url}` }); log(old, `replaced by ${nx.id} (${nx.product_title || nx.product_url})`); saveItem(old); nx.replaces = old.id; }
        nx.batch = id; saveItem(nx); mutate((st) => { st.batches[id].replaced = (st.batches[id].replaced || 0) + 1; st.batches[id].note = ""; });
      }
    }
  }
  async function recreate(it, why, attempt) {
    try {
      const r = await rf.createVideo({ url: it.product_url, style: it.style, notes: it.notes });
      const old = it.rf_id; it.recreates = (it.recreates || 0) + 1;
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
      const claimed = new Set([...idx.items.flatMap((x) => [x.rf_id, ...(x.replaced || [])]), ...(idx.state.dropped || []).map((d) => d.rf_id)].filter(Boolean)); // a replaced (old) job of the same link is never matched again
      let recent = null;
      for (const it of idx.items.filter((x) => active(x) && !x.dropped)) {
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
        if (POST_SCRIPT.test(row.stage || "") && !POST_SCRIPT.test(it.last_stage || "") && it.last_stage !== undefined) { const c = clearStuck("x"); const p = mutate((st) => { const had = Object.keys(st.paused || {}).length; st.paused = {}; st.streak = {}; return had; }); if (c || p) log(it, `${row.rf_id} passed Script: ${[c && "stuck Muse accounts cleared", p && "replacements resumed"].filter(Boolean).join(", ")}`); }
        it.last_stage = row.stage || "";
        if (row.task_error && !(it.events || []).some((e) => e.text === "Reelfast: " + row.task_error)) log(it, "Reelfast: " + row.task_error);
        Object.assign(it, { progress: row.progress, eta_min: row.eta_min, stage: it.note ? it.note + (row.stage ? " · " + row.stage : "") : row.stage, duration_s: row.duration_s || it.duration_s, product_title: it.product_title || (row.title !== "404 Not Found" ? row.title : "") });
        if (row.status === "done") { mutate((st) => { if (st.streak) delete st.streak[it.brand]; }); it.status = "done"; it.note = ""; it.progress = 100; it.eta_min = null; it.finished = row.finished || new Date().toISOString(); saveItem(it); await download(it).catch((e) => { it.error = "Download: " + e.message; }); }
        else if (row.status === "failed" && !oldFailure) { // short pause (longer before a same-account retry), then one escalation step
          it.eta_min = null; it.error = row.error || "Reelfast stopped this video.";
          const cls = classify(row), acc = museAccount(row);
          if (!it.heal_at && cls === "muse_busy" && acc) {
            const prev = stuckAccounts()[acc], other = prev && prev.rf_ids.some((x) => x !== row.rf_id);
            const v = markStuck(acc, row.rf_id);
            if (other) { // the same account already failed on another job within 60 min: retrying or a new job only burns time
              it.status = "failed"; it.note = ""; it.heal_at = 0; it.stuck_account = acc;
              it.error = `Muse account ${acc} is stuck on Reelfast. Reset or disable it in Reelfast (Muse accounts), then press Retry.`;
              log(it, `stopped early: Muse account ${acc} stuck on ${v.rf_ids.join(", ")}; replacements paused`); saveItem(it);
              mutate((st) => { (st.paused ||= {})[it.brand] = { reason: `Muse account ${acc} stuck`, last_error: it.error, at: new Date().toISOString() }; });
              continue;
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
      const revived = idx.items.filter((x) => !x.dropped && x.status === "failed" && x.rf_id);
      if (revived.length) {
        recent ||= (await rf.listVideos()).rows;
        for (const it of revived) {
          const row = recent.find((r) => r.rf_id === it.rf_id);
          if (row?.status === "running") { running(it); it.progress = row.progress; it.stage = row.stage; log(it, `${it.rf_id} runs again in Reelfast: following it`); saveItem(it); }
        }
      }
      await topUp();
      const after = readIndex();
      let free = threads() - after.items.filter((x) => active(x) && !x.dropped).length;
      for (const it of after.items.slice().reverse().filter((x) => x.status === "queued" && !x.dropped)) { if (free-- <= 0) break; await startOne(it); }
      lastError = "";
    } catch (e) { lastError = e.message; } finally { ticking = false; }
    if (!pending()) stop();
  }
  const start = () => { if (!timer) { timer = setInterval(() => { tick(); }, pollMs); timer.unref?.(); } };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
  // After a restart the unfinished videos are picked up again.
  const resume = () => { start(); setTimeout(() => tick(), 2000).unref?.(); }; // always one pass: it also picks up failed videos that run again in Reelfast, then stops if nothing is pending
  return { tick, start, stop, resume, pending, download, heal, startOne, topUp, polling: () => !!timer, error: () => lastError };
}
