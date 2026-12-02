// Command-line front end of the Reelfast client (scripts/reelfast.mjs): test and automate Reelfast WITHOUT the app, a server or an AI agent.
// ONE job: parse args, call the client, print short output (--json = one JSON object per line). No request code here. Exit 0 ok, 1 error.
//   health | list [--status S] [--find T] | get RF-id | create --url U [--style S] [--notes N] | retry RF-id | download RF-id [--out F]
//   watch [RF-id...] [--every 30] [--retry] [--max-retries 2] [--stall-min 12] [--dir D]   (see docs/REELFAST.md)
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { reelfast } from "./reelfast.mjs";
import { workspace } from "./lib.mjs";

export function parseArgs(argv) {
  const o = { _: [] }, bool = new Set(["json", "retry"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const k = a.slice(2); o[k] = bool.has(k) ? true : argv[++i]; } else o._.push(a);
  }
  return o;
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (r) => `${r.rf_id} ${r.status} ${r.progress ?? 0}%${r.eta_min != null ? " eta" + r.eta_min + "m" : ""}${r.stage ? " " + r.stage : ""}${r.error ? " !" + r.error.slice(0, 80) : ""}`;

// run(argv, { rf, print, sleep, now }) -> exit code. print(line) is called once per output line.
export async function run(argv, { rf = reelfast(), print = (l) => console.log(l), sleep = sleepMs, now = Date.now } = {}) {
  const o = parseArgs(argv), cmd = o._[0], arg = o._[1];
  const out = (obj, text) => print(o.json ? JSON.stringify(obj) : text);
  try {
    if (cmd === "health") {
      const t0 = Date.now(); const l = await rf.listVideos({ page: 1 }); const ms = Date.now() - t0;
      const cap = await rf.capacity(), ids = await rf.discoverActions();
      const actions = Object.keys(ids).filter((k) => k !== "source");
      const ok = (cap?.free ?? 1) > 0;
      out({ ok, list_ms: ms, rows: l.rows.length, muse_free: cap?.free ?? null, muse_total: cap?.total ?? null, actions, actions_source: ids.source }, `${ok ? "OK" : "WARN"} list ${ms}ms rows ${l.rows.length} muse ${cap ? cap.free + "/" + cap.total : "?"} actions ${ids.source}: ${actions.join(",")}`);
      return ok ? 0 : 1;
    }
    if (cmd === "list") {
      const l = await rf.listVideos({ page: 1, q: o.find || "", status: o.status || "all" });
      const rows = l.rows.filter((r) => (!o.status || r.status === o.status) && (!o.find || `${r.rf_id} ${r.title} ${r.url}`.toLowerCase().includes(o.find.toLowerCase())));
      if (o.json) print(JSON.stringify({ ok: true, count: rows.length, rows: rows.map(({ rf_id, status, progress, eta_min, stage, title, url, error, video_file }) => ({ rf_id, status, progress, eta_min, stage, title, url, error, video_file })) }));
      else { rows.forEach((r) => print(short(r))); print(`${rows.length} rows`); }
      return 0;
    }
    if (cmd === "get") {
      if (!arg) throw new Error("Usage: get RF-id");
      const r = await rf.getVideo(arg); if (!r) throw new Error(`${arg} was not found.`);
      out({ ok: true, video: r }, short(r)); return 0;
    }
    if (cmd === "create") {
      if (!o.url) throw new Error("Usage: create --url U [--style S] [--notes N]");
      const r = await rf.createVideo({ url: o.url, style: o.style || "", notes: o.notes || "" });
      out({ ok: true, rf_id: r.rfId }, `created ${r.rfId || "(row not seen yet)"}`); return 0;
    }
    if (cmd === "retry") {
      if (!arg) throw new Error("Usage: retry RF-id");
      const r = await rf.retryVideo(arg); out({ ok: true, rf_id: arg, task: r.task }, `retried ${arg} (${r.task})`); return 0;
    }
    if (cmd === "download") {
      if (!arg) throw new Error("Usage: download RF-id [--out file]");
      const r = await rf.downloadVideo(arg, resolve(o.out || join(workspace, "reelfast-cli", arg + ".mp4")));
      out({ ok: true, rf_id: arg, file: r.file, bytes: r.bytes }, `saved ${r.file} ${r.bytes}B`); return 0;
    }
    if (cmd === "watch") return await watch(o, { rf, out, sleep, now });
    print(o.json ? JSON.stringify({ ok: false, error: "Unknown command." }) : "Usage: health | list | get | create | retry | download | watch (see docs/REELFAST.md)");
    return 1;
  } catch (e) { print(o.json ? JSON.stringify({ ok: false, error: e.message }) : "error: " + e.message); return 1; }
}

// Polls page 1 of the library for the watched jobs (the RF ids given, else everything running now), retries failed / stalled ones (--retry), downloads finished ones, one line per tick.
async function watch(o, { rf, out, sleep, now }) {
  const every = Number(o.every || 30) * 1000, maxR = Number(o["max-retries"] ?? 2), stallMs = Number(o["stall-min"] || 12) * 60000, dir = resolve(o.dir || join(workspace, "reelfast-cli"));
  const st = new Map(); // rf_id -> { retries, progress, at, over }
  let watched = o._.slice(1), tickNo = 0, first = true;
  for (;;) {
    const rows = (await rf.listVideos({ page: 1 })).rows, by = new Map(rows.map((r) => [r.rf_id, r]));
    if (first) { if (!watched.length) watched = rows.filter((r) => r.status === "running").map((r) => r.rf_id); first = false; }
    const c = { running: 0, done: 0, failed: 0, retried: 0, saved: 0 }, ev = [];
    for (const id of watched) {
      const r = by.get(id) || await rf.getVideo(id); if (!r) continue;
      const s = st.get(id) || st.set(id, { retries: 0, progress: -1, at: now(), over: false }).get(id);
      if (r.progress !== s.progress) { s.progress = r.progress; s.at = now(); }
      if (r.status === "done") {
        if (!s.over) { try { await rf.downloadVideo(id, join(dir, id + ".mp4")); c.saved++; ev.push(`saved ${id}`); } catch (e) { ev.push(`download ${id} failed: ${e.message}`); } s.over = true; }
        c.done++;
      } else if (r.status === "failed" || (r.status === "running" && now() - s.at > stallMs)) {
        const why = r.status === "failed" ? "failed" : "stalled";
        if (o.retry && s.retries < maxR) {
          try { await rf.retryVideo(id); s.retries++; s.at = now(); s.progress = -1; c.retried++; c.running++; ev.push(`retry ${id} ${s.retries}/${maxR} (${why})`); }
          catch (e) { if (why === "failed") { c.failed++; ev.push(`retry ${id} refused: ${e.message}`); } else { c.running++; ev.push(`${id} stalled`); } }
        } else if (why === "failed") { c.failed++; ev.push(`${id} failed${o.retry ? " (gave up)" : ""}: ${r.error || ""}`.trim()); }
        else { c.running++; ev.push(`${id} stalled`); }
      } else c.running++;
    }
    tickNo++;
    out({ tick: tickNo, ...c, events: ev }, `tick ${tickNo} running=${c.running} done=${c.done} failed=${c.failed} retried=${c.retried} saved=${c.saved}${ev.length ? " | " + ev.join("; ") : ""}`);
    if (!c.running) return c.failed ? 1 : 0;
    await sleep(every);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run(process.argv.slice(2));
