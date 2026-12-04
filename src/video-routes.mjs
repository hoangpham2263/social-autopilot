// The Videos page HTTP layer. ONE job: routing + request validation + settings routes + serving the mp4 (Range). The work itself is src/video-worker.mjs,
// the data is scripts/videos.mjs, the Reelfast client is scripts/reelfast.mjs. NOT a Run: no run lock, no agent, nothing in the post catalog, the register or Metricool.
//   GET  /api/videos/list | status     items (newest first), queue size, running count, concurrency, styles, brands
//   GET  /api/videos/products?brand=   the brand's products (the page searches them)
//   POST /api/videos/scan {brand}  GET /api/videos/scan-status?brand=   read all products of the brand's website, by collection (background)
//   GET  /api/videos/product-list?brand&collection&q&offset&limit[&next]   one page (default 50) of the scanned products + total; next-up first, then fewest videos (the Create tab list)
//   GET  /api/videos/core?brand=   the notes CORE shared by every product of the brand (placeholders for the product), the style tones of the allowed styles
//   GET|POST /api/videos/style-pref   the styles the user ticked for a brand (GET ?brand= also returns each style's label + English + Vietnamese description); the plan / auto / suggestion use only these
//   GET  /api/videos/preview?brand&url[&style&voice&notes]   one product's detail + the exact notes it would get (the product-list click preview)
//   GET  /api/videos/notes?brand=   the brand's default video notes {default, collections} (saved in Brand Edit, the override file)
//   GET  /api/videos/collections?brand=   collections with product counts and how many have no video   GET /api/videos/plan?brand&collection&count[&voice&notes]   the next picks with their counts and the composed notes each gets
//   POST /api/videos/auto {brand, collection?, count, style, voice?}   each video gets product + brand + collection notes (scripts/video-notes.mjs)   the tool picks the products with the fewest videos and queues them (same queue as create)
//   POST /api/videos/create {brand, items:[{url,title}] | url, style, notes}   queued; at most `Threads` (Settings) run at once
//   POST /api/videos/retry|delete|download {id}      retry on Reelfast / delete the LOCAL copy and row / fetch the mp4 now
//   POST /api/videos/resume {brand?}   resume paused replacements (failures in a row / stuck Muse account)
//   POST /api/videos/to-post {id, caption?}   hand-off: ONE post (Posts page, needs caption/ready) for a done + downloaded video; a second call returns the same post
//   POST /api/videos/settings {max_retries, pause_after, stall_min, reelfast_*}  (videos at once = the app-wide Threads setting, Settings > Tool settings)
//   GET  /api/videos/file?id=[&dl=1]   the local mp4 (Range supported) for the player / download
// Called by: src/server.mjs. The worker (poll every 30 s while something runs or waits) is created here.
import { createReadStream, statSync } from "node:fs";
import { reelfast as shared } from "../scripts/reelfast.mjs";
import { createVideoWorker, POLICY, stuckAccounts, batchStats, pausedBrands, resumeBrand } from "./video-worker.mjs";
import { videoToPost, postOf } from "../scripts/video-post.mjs";
import { readBrandOverride, threadsOf, settings } from "../scripts/lib.mjs";
import { composeNotes, composeParts, composeCore, resolveVoice, rules, isReelfastDefault } from "../scripts/video-notes.mjs";
import { readPrefs, setPref, skippedUrls, readAllowedStyles, setAllowedStyles, fixedStyles } from "../scripts/video-prefs.mjs";
import { prepared, preparedInfo } from "../scripts/video-prepared.mjs";
import { readScan, startScan, scanState } from "../scripts/video-products.mjs";
import { countsByProduct, busyKeys, pickProducts, collectionStats, assignStyles, styleRanking, STYLE_IDS } from "../scripts/video-plan.mjs";
import { STYLE_LABELS, brandSite, readIndex, saveIndex, saveItem, removeItem, softDrop, restoreItems, newItem, videoFile, hasFile, brandProducts, rfSettings, saveRfSettings } from "../scripts/videos.mjs";

const arr = (x) => (Array.isArray(x) ? x : []);
export function createVideoRoutes({ root, discovered, rf = shared(), pollMs = 30000, scanOpts = {} }) {
  const worker = createVideoWorker({ rf, pollMs, pick: (b) => pickFor(b) });
  const { tick, start, stop, download } = worker;
  const active = (it) => it.status === "running";
  const find = (id) => readIndex().items.find((x) => x.id === id);

  // the notes of every product are prepared with the scan (scripts/video-prepared.mjs): rebuilt here when the scan, the template or the brand notes changed
  // What the next videos get: per pick the style (form choice > the product's own choice > scan suggestion + rotation) and the voice (form > own > brand > by style).
  function planFor(brand, c, collection, count, formStyle, formVoice) {
    const ps = picksOf(c, collection, count), bn = readBrandOverride(brand).video_notes, prefs = readPrefs(brand), ranks = prepared(brand, c.scan, bn).ranks;
    const rfAuto = isReelfastDefault(bn); // Reelfast defaults: style "" (Reelfast Auto) for every video, no core notes
    const fixed = ps.map(({ product: p }) => formStyle || prefs[p.url]?.style || ""), styles = rfAuto ? ps.map(() => "") : assignStyles(ps.length, readIndex().items, brand, ps.map(({ product: p }) => ranks[p.key] || []), fixed, readAllowedStyles(brand, STYLE_IDS));
    return ps.map(({ product: p, videos }, i) => {
      const pf = prefs[p.url] || {}, voiceIn = formVoice && formVoice !== "auto" ? formVoice : pf.voice || "";
      return { url: p.url, title: p.title, image: p.image, videos, rf_auto: rfAuto, style: styles[i], voice: resolveVoice({ voice: voiceIn, brandNotes: bn, style: styles[i] }), voice_in: voiceIn, own: { style: !formStyle && !!pf.style, voice: !(formVoice && formVoice !== "auto") && !!pf.voice },
        notes: composeNotes({ product: p, collections: c.scan.collections, brandNotes: bn, voice: voiceIn, style: styles[i] }) };
    });
  }
  const scanInfo = (brand) => { const sc = readScan(brand); let ready = false; if (sc && brand !== "adhoc") { try { prepared(brand, sc, readBrandOverride(brand).video_notes); ready = true; } catch { /* shown as not ready */ } } return { scan: sc ? { updated: sc.updated, products: sc.products.length, collections: sc.collections.length, notes_ready: ready, notes_info: ready ? preparedInfo(brand) : null } : null, state: scanState(brand) }; };
  const checkStyle = (style) => { if (!STYLE_LABELS.some(([v]) => v === style)) throw new Error("Unknown style."); };
  // notes per video: product + brand default + collection notes (scripts/video-notes.mjs)
  // A product of a link: the scan first (same url or same /products/<handle>), else the site's own /products/<handle>.js once (cached), else none.
  const fetched = new Map();
  const handleOf = (u) => /\/products\/([^/?#]+)/.exec(String(u))?.[1]?.toLowerCase() || "";
  async function productFor(brand, url, scan) {
    const h = handleOf(url), hit = (scan?.products || []).find((p) => p.url === url || (h && p.handle === h));
    if (hit) return { product: hit, from: "scan" };
    if (!h) return { product: null, from: "none" };
    if (!fetched.has(url)) fetched.set(url, (async () => { try { const r = await fetch(new URL(url).origin + "/products/" + h + ".js", { signal: AbortSignal.timeout(8000) }); if (!r.ok) return null; const j = await r.json(); return j?.title ? { title: j.title, type: j.type || "", collections: [] } : null; } catch { return null; } })());
    const p = await fetched.get(url); if (!p) fetched.delete(url);
    return p ? { product: p, from: "site" } : { product: null, from: "none" };
  }
  const buildItem = async (brand, x, style, voice, scan, brandNotes) => {
    const { product } = await productFor(brand, x.url, scan);
    const rfAuto = isReelfastDefault(brandNotes);
    const args = { product, collections: scan?.collections || [], brandNotes, voice: rfAuto ? "" : x.voice || voice, style: rfAuto ? "" : x.style || style };
    const it = newItem({ brand, product_url: x.url, product_title: String(x.title || product?.title || ""), style: rfAuto ? "" : x.style || style, notes: composeNotes(args) });
    // kept on the item so the review preview can show how the video was made (same parts as the product preview)
    const titles = new Map(args.collections.map((c) => [c.handle, c.title]));
    Object.assign(it, { voice: resolveVoice({ voice: args.voice, brandNotes, style: args.style }), notes_parts: composeParts(args).map(({ label, text }) => ({ label, text })), collection_titles: (product?.collections || []).filter((h) => h !== "uncollected").map((h) => titles.get(h) || h) });
    if (x.collection) it.collection = x.collection; // the batch's collection filter: a replacement is picked from the same one
    return it;
  };
  const queue = async (brand, list, style, voice) => {
    const scan = readScan(brand), brandNotes = brand === "adhoc" ? null : readBrandOverride(brand).video_notes, made = [];
    for (const x of list) made.push(await buildItem(brand, x, style, voice, scan, brandNotes));
    // one batch per call: the worker keeps done + running + queued at this count (a failed product is replaced by the next one)
    const bid = "b-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), col = list[0]?.collection || "";
    { const idx = readIndex(); (idx.state.batches ||= {})[bid] = { brand, collection: col, target: made.length, created: new Date().toISOString(), replaced: 0 }; saveIndex(idx); }
    for (const it of made) it.batch = bid;
    for (const it of made.reverse()) saveItem(it); // newest first in the list, the first chosen is created first
    start(); await tick();
    return { ok: true, count: made.length, ...actionView() };
  };
  // The next product of a batch: same brand + collection, fewest videos, not busy, not skipped (auto style/voice/notes). null = nothing left (or no scan).
  async function pickFor(batch) {
    if (!batch.brand || batch.brand === "adhoc" || !readScan(batch.brand)) return null;
    lib.at = 0; const c = await context(batch.brand), p = planFor(batch.brand, c, batch.collection || "", 1, "", "")[0]; if (!p) return null;
    const it = await buildItem(batch.brand, { url: p.url, title: p.title, style: p.style, voice: p.voice_in, collection: batch.collection || "" }, "", "", c.scan, readBrandOverride(batch.brand).video_notes);
    saveItem(it); return it;
  }
  const siteOf = (brand) => brandSite(root, brand, discovered().brands.find((b) => b.id === brand)?.website || "");
  const brandId = (v) => { const b = String(v || ""); if (!/^[a-z0-9-]+$/i.test(b)) throw new Error("Choose a brand."); return b; };
  // Library rows are read at most every 20 s (one listing = a few Reelfast pages); if Reelfast is unreachable, the store alone is counted.
  let lib = { at: 0, rows: [], ok: true };
  const library = async () => {
    if (Date.now() - lib.at > 20000) { try { lib = { at: Date.now(), rows: (await rf.listVideos({ all: true })).rows, ok: true }; } catch { lib = { at: Date.now(), rows: lib.rows, ok: false }; } }
    return lib;
  };
  async function context(brand) {
    const scan = readScan(brand); if (!scan) throw new Error("This brand has not been scanned yet: press Scan products.");
    const items = readIndex().items.filter((x) => !x.dropped), l = await library();
    return { scan, counts: countsByProduct({ rows: l.rows, items }), busy: busyKeys(items), skip: skippedUrls(brand), library_ok: l.ok };
  }
  const picksOf = (c, collection, count) => pickProducts({ scan: c.scan, counts: c.counts, busy: c.busy, skip: c.skip, collection, count });

  const view = () => {
    const idx = readIndex(); const brands = discovered().brands; const names = Object.fromEntries(brands.map((b) => [b.id, b.brand || b.id]));
    return { items: idx.items.map((it) => ({ ...it, brand_name: names[it.brand] || (it.brand === "adhoc" ? "Ad hoc" : it.brand), local: hasFile(it), post: postOf(it) })), running: idx.items.filter((x) => active(x) && !x.dropped).length, queued: idx.items.filter((x) => x.status === "queued" && !x.dropped).length, concurrency: threadsOf(settings()), max_retries: idx.settings.max_retries ?? 0, pause_after: idx.settings.pause_after ?? 3, stall_min: idx.settings.stall_min ?? 12, policy: POLICY, batches: batchStats().filter((b) => !b.closed || Date.now() - Date.parse(b.closed) < 3600000), paused: Object.entries(pausedBrands()).map(([brand, v]) => ({ brand, ...v })), stuck: Object.entries(stuckAccounts()).map(([account, v]) => ({ account, since: new Date(v.since).toISOString(), rf_ids: v.rf_ids })), accounts_url: rfSettings().base + "/settings", styles: STYLE_LABELS, brands: brands.map((b) => ({ id: b.id, name: b.brand || b.id })), polling: worker.polling(), error: worker.error() };
  };
  // Answer of an ACTION (drop, retry, create, ...): the same data, but WITHOUT the worker's polling error (Reelfast unreachable): the page treats any `error` in an action answer as "the action failed" and would ignore the result (a drop then seemed to do nothing).
  const actionView = () => ({ ...view(), error: "" });
  worker.resume();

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
      if (path === "/api/videos/scan" && m === "POST") return api(res, async () => { const brand = brandId((await body(req)).brand); startScan(brand, { site: siteOf(brand), ...scanOpts }); return { ok: true, ...scanInfo(brand) }; }), true;
      if (path === "/api/videos/scan-status" && m === "GET") return api(res, () => scanInfo(brandId(get("brand")))), true;
      if (path === "/api/videos/notes" && m === "GET") return api(res, () => ({ notes: readBrandOverride(brandId(get("brand"))).video_notes })), true;
      if (path === "/api/videos/collections" && m === "GET") return api(res, async () => { const c = await context(brandId(get("brand"))); return { collections: collectionStats(c), library_ok: c.library_ok }; }), true;
      if (path === "/api/videos/product-list" && m === "GET") return api(res, async () => {
        // paged: ?brand&collection&q&offset&limit[&next=<how many>]. Order: the next-up picks first (as the plan picks them), then fewest videos, then scan order.
        const brand = brandId(get("brand")), c = await context(brand), col = get("collection") || "all", q = String(get("q") || "").trim().toLowerCase();
        const offset = Math.max(0, Math.floor(Number(get("offset"))) || 0), limit = Math.min(500, Math.max(1, Math.floor(Number(get("limit"))) || 50));
        const nextUrls = new Map(); if (Number(get("next")) >= 1) for (const { product: p } of picksOf(c, col, Number(get("next")))) if (!nextUrls.has(p.url)) nextUrls.set(p.url, nextUrls.size);
        const rows = c.scan.products.map((p, k) => ({ p, k, v: c.counts.get(p.key) || 0 })).filter(({ p }) => (col === "all" || p.collections.includes(col)) && (!q || p.title.toLowerCase().includes(q)));
        rows.sort((a, b) => (nextUrls.has(b.p.url) - nextUrls.has(a.p.url)) || (nextUrls.has(a.p.url) ? nextUrls.get(a.p.url) - nextUrls.get(b.p.url) : a.v - b.v || a.k - b.k));
        return { total: rows.length, offset, prefs: readPrefs(brand), collections: c.scan.collections.map((x) => ({ handle: x.handle, title: x.title })),
          products: rows.slice(offset, offset + limit).map(({ p, v }) => ({ url: p.url, title: p.title, image: p.image, collections: p.collections, available: p.available !== false, busy: c.busy.has(p.key), skipped: c.skip.has(p.url) ? readPrefs(brand)[p.url].skip : null, videos: v })), library_ok: c.library_ok };
      }), true;
      if (path === "/api/videos/preview" && m === "GET") return api(res, async () => {
        const brand = brandId(get("brand")), c = await context(brand), url = String(get("url") || ""), p = c.scan.products.find((x) => x.url === url); if (!p) throw new Error("Unknown product.");
        const titles = new Map(c.scan.collections.map((x) => [x.handle, x.title])), bn = readBrandOverride(brand).video_notes, rank = prepared(brand, c.scan, bn).ranks[p.key] || [], pf = readPrefs(brand)[url] || {};
        // style = what the page asks for (form / own choice / the pick's style); empty = the scan's suggestion, else none
        const asked = get("style") || "", sugStyle = (rank.find(([s]) => readAllowedStyles(brand, STYLE_IDS).includes(s)) || [])[0] || "", style = isReelfastDefault(bn) ? "" : asked || sugStyle, voiceIn = get("voice") || "";
        const parts = composeParts({ product: p, collections: c.scan.collections, brandNotes: bn, voice: voiceIn, style });
        return { url: p.url, title: p.title, type: p.type || "", image: p.image || "", images: arr(p.images).length ? p.images : p.image ? [p.image] : [], collections: p.collections.filter((h) => h !== "uncollected").map((h) => titles.get(h) || h), videos: c.counts.get(p.key) || 0,
          style, suggested_style: sugStyle, voice: resolveVoice({ voice: voiceIn, brandNotes: bn, style }), suggested_voice: resolveVoice({ brandNotes: bn, style }), own: pf, parts, notes: parts.map((x) => x.text).join(" ") };
      }), true;
      if (path === "/api/videos/core" && m === "GET") return api(res, () => { const brand = brandId(get("brand")), al = readAllowedStyles(brand, STYLE_IDS); if (isReelfastDefault(readBrandOverride(brand).video_notes)) return { mode: "reelfast_default", parts: [], tones: [], brand: readBrandOverride(brand).video_notes.default || "", chars: 0 }; const core = composeCore({ brandNotes: readBrandOverride(brand).video_notes, styles: al }); return { ...core, fixed: fixedStyles(STYLE_IDS).length > 0, tones: al.map((s) => ({ style: s, label: rules().styles_info?.[s]?.label || s, text: core.tones[s] || "" })) }; }), true;
      if (path === "/api/videos/style-pref" && m === "GET") return api(res, () => { const brand = brandId(get("brand")); return { styles: STYLE_IDS.map((id) => ({ id, ...(rules().styles_info?.[id] || { label: id, en: "", vi: "" }) })), allowed: readAllowedStyles(brand, STYLE_IDS), fixed: fixedStyles(STYLE_IDS).length > 0 }; }), true;
      if (path === "/api/videos/style-pref" && m === "POST") return api(res, async () => { const b = await body(req); return { allowed: setAllowedStyles(brandId(b.brand), b.allowed, STYLE_IDS) }; }), true;
      if (path === "/api/videos/product-pref" && m === "POST") return api(res, async () => { const b = await body(req), brand = brandId(b.brand); if (b.style) checkStyle(String(b.style)); const patch = {}; for (const k of ["style", "voice", "reset"]) if (k in b) patch[k] = b[k]; if ("skip" in b && !b.skip) patch.skip = null; /* the user can only clear a skip mark */ return { pref: setPref(brand, String(b.url || ""), patch) }; }), true;
      if (path === "/api/videos/plan" && m === "GET") return api(res, async () => { const brand = brandId(get("brand")), c = await context(brand); return { picks: planFor(brand, c, get("collection"), get("count") || 1, get("style") || "", get("voice") || ""), library_ok: c.library_ok }; }), true;
      if (path === "/api/videos/auto" && m === "POST") return api(res, async () => {
        const b = await body(req), brand = brandId(b.brand), style = String(b.style || ""); checkStyle(style);
        const count = Math.floor(Number(b.count)); if (!(count >= 1)) throw new Error("How many videos? Enter 1 or more.");
        lib.at = 0; const picks = planFor(brand, await context(brand), String(b.collection || ""), count, style, String(b.voice || ""));
        if (!picks.length) throw new Error("No product to make a video for (all are waiting, running or unavailable).");
        return await queue(brand, picks.map((p) => ({ url: p.url, title: p.title, style: p.style, voice: p.voice_in, collection: String(b.collection || "") })), style, b.voice);
      }), true;
      if (path === "/api/videos/file" && (m === "GET" || m === "HEAD")) { const it = find(get("id")); if (!it) send(res, 404, { error: "Unknown video." }); else serve(req, res, it); return true; }
      if (path === "/api/videos/create" && m === "POST") return api(res, async () => {
        const b = await body(req); const style = String(b.style || "");
        if (!STYLE_LABELS.some(([v]) => v === style)) throw new Error("Unknown style.");
        const list = (Array.isArray(b.items) && b.items.length ? b.items : b.url ? [{ url: b.url, title: b.title }] : []);
        const seen = new Set(); const made = [];
        for (const x of list) {
          const url = String(x.url || "").trim();
          if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error(`"${url.slice(0, 60)}" is not a product link (https://...).`);
          if (seen.has(url)) continue; seen.add(url);
          made.push({ url, title: x.title, style: x.style ? String(x.style) : "", voice: x.voice ? String(x.voice) : "" });
        }
        if (!made.length) throw new Error("Choose a product or paste a link.");
        return await queue(b.brand || "adhoc", made, style, b.voice);
      }), true;
      if (path === "/api/videos/retry" && m === "POST") return api(res, async () => {
        const it = find(String((await body(req)).id || "")); if (!it) throw new Error("Unknown video.");
        if (it.status !== "failed") throw new Error("Only a failed video can be retried.");
        if (it.rf_id) { await rf.retryVideo(it.rf_id); it.status = "running"; it.progress = 0; } else it.status = "queued"; // never reached Reelfast: queue again
        // a fresh attempt: counters reset; the stuck-account check still applies to the next failure
        Object.assign(it, { error: "", retries: 0, recreates: 0, heal_at: 0, retried_at: Date.now(), progress_at: Date.now(), last_progress: -1, note: "" }); saveItem(it);
        start(); setTimeout(() => tick(), 1500).unref?.();
        return { ok: true, ...actionView() };
      }), true;
      // Resume replacements after a pause (failures in a row / stuck Muse account); brand empty = all brands.
      if (path === "/api/videos/resume" && m === "POST") return api(res, async () => { const b = await body(req); resumeBrand(b.brand ? brandId(b.brand) : ""); start(); setTimeout(() => tick(), 500).unref?.(); return { ok: true, ...actionView() }; }), true;
      if (path === "/api/videos/delete" && m === "POST") return api(res, async () => { const b = await body(req), ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).filter(Boolean); let n = 0; for (const id of ids) if (removeItem(id)) n++; if (!n) throw new Error("Unknown video."); return { ok: true, deleted: n, ...actionView() }; }), true; // permanent (one or many)
      if (path === "/api/videos/drop" && m === "POST") return api(res, async () => { if (!softDrop(String((await body(req)).id || ""))) throw new Error("Unknown video."); return { ok: true, ...actionView() }; }), true; // soft: leaves the review tabs, nothing is deleted
      if (path === "/api/videos/restore" && m === "POST") return api(res, async () => { const b = await body(req), n = restoreItems((Array.isArray(b.ids) ? b.ids : []).map(String)); return { ok: true, restored: n, ...actionView() }; }), true;
      // Hand-off: a finished, downloaded video becomes ONE post in the normal Posts flow (draft kind "video"; Approve, hosting and Metricool as for any post). Idempotent. Nothing is hosted or sent here.
      if (path === "/api/videos/to-post" && m === "POST") return api(res, async () => { const b = await body(req); const r = videoToPost({ id: String(b.id || ""), caption: String(b.caption || "").slice(0, 5000) }); return { ...r, ...actionView() }; }), true;
      if (path === "/api/videos/download" && m === "POST") return api(res, async () => {
        const it = find(String((await body(req)).id || "")); if (!it) throw new Error("Unknown video.");
        if (it.status !== "done") throw new Error("The video is not finished yet.");
        await download(it); return { ok: true, ...actionView() };
      }), true;
      if (path === "/api/videos/settings" && m === "GET") return api(res, () => ({ concurrency: threadsOf(settings()), max_retries: readIndex().settings.max_retries ?? 0, pause_after: readIndex().settings.pause_after ?? 3, stall_min: readIndex().settings.stall_min ?? 12, policy: POLICY, reelfast: rfSettings() })), true;
      if (path === "/api/videos/settings" && m === "POST") return api(res, async () => {
        const b = await body(req);
        if (b.reelfast_base !== undefined || b.reelfast_password !== undefined) { saveRfSettings(b); rf.reset?.(); } // next Reelfast call logs in again with the new settings
        for (const [k, min] of [["max_retries", 0], ["pause_after", 0], ["stall_min", 0]]) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isFinite(n) || n < min) throw new Error(k === "max_retries" ? "Auto retries must be 0 or more." : k === "pause_after" ? "Pause after must be 0 or more (0 = never)." : "Stuck after (minutes) must be 0 or more (0 = never)."); const idx = readIndex(); idx.settings[k] = Math.round(n); saveIndex(idx); }
        return { ok: true, ...actionView(), reelfast: rfSettings() };
      }), true;
      if (path === "/api/videos/reelfast-test" && m === "POST") return api(res, async () => await rf.testLogin()), true;
      return false;
    },
  };
}
