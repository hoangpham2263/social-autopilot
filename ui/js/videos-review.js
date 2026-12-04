// The review grid of the Videos page: tile grid, large preview, keyboard. The header (brand, tabs, counts) is ui/js/videos.js.
// window.createVideosReview({ esc, icon, ask, toast, postJson, openPreviewPanel, previewOpen, openPost, getData, styleName, apply, view, stateOf, active }) -> { render }.
// view() = { state, brand } (the active review tab and the header brand); active() = a review tab is showing (keys are ignored on the Create tab).
// Tiles are updated IN PLACE (keyed by video id, each tile in two parts that are patched only when their HTML changed), so the 8 s refresh
// never resets the scroll, the focus or a playing video.
window.createVideosReview = function (ctx) {
  const { esc, icon, ask, toast, postJson } = ctx;
  const $ = (s, el = document) => el.querySelector(s);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const STATUS = { queued: ["waiting", "Waiting"], running: ["waiting", "Running"], done: ["ok", "Done"], failed: ["error", "Failed"] };
  const POST_STATUS = { needs_caption: "needs caption", ready: "to review", approved: "approved", scheduled: "scheduled", published: "posted", check_failed: "failed checks", rejected: "dropped" };
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const withCount = (t, n) => `${t} (${n})`;
  const SHOW = 48;
  let sel = "", shown = SHOW, largeId = "", large = null, lastKey = "";
  const chosen = new Set(); // ids ticked in the Dropped tab (bulk delete / restore)
  const cache = new Map(); // id -> { el, media, body }
  const list = () => $("#vdList");
  const byId = (id) => arr(ctx.getData().items).find((x) => x.id === id);

  // ---- one tile ----
  const tip = (it) => [it.stage && `Stage: ${it.stage}`, it.eta_min != null && it.status === "running" && `About ${it.eta_min} min left`, (it.retries || it.recreates) && `Attempts ${1 + (it.retries || 0) + (it.recreates || 0)} (retries ${it.retries || 0}, new jobs ${it.recreates || 0})`, ...arr(it.history).map((h) => `${h.rf_id} ${h.text}`), ...arr(it.events).map((e) => `${(e.at || "").slice(11, 16)} ${e.text}`), it.error].filter(Boolean).join("\n");
  const mediaOf = (it) => {
    const pct = Math.max(0, Math.min(100, Math.round(it.progress || 0))), local = it.status === "done" && it.local;
    if (local) return `<video class="vd-vid" preload="metadata" muted playsinline src="/api/videos/file?id=${encodeURIComponent(it.id)}#t=0.1"></video><span class="vd-play" aria-hidden="true">${icon("play", "ico")}</span>`;
    const text = it.status === "queued" ? "Waiting" : it.status === "running" ? `Running ${pct}%` : it.status === "failed" ? "Failed" : "Not downloaded yet";
    const err = it.status === "failed" && it.error ? `<span class="vd-err">${esc(String(it.error).split(/\r?\n/)[0].slice(0, 120))}</span>` : "";
    const bar = it.status === "running" ? `<div class="progress warn" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>` : "";
    return `<div class="vd-ph" title="${esc(tip(it))}"><span>${esc(text)}</span>${err}</div>${bar}`;
  };
  const bodyOf = (it) => {
    const [st, label] = STATUS[it.status] || ["", it.status], id = esc(it.id), local = it.status === "done" && it.local;
    const title = it.product_title || String(it.product_url || "").replace(/^https?:\/\/(www\.)?/, "");
    const btn = (kind, text, on, why, extra = "") => `<button class="btn" type="button" data-vd="${kind}" data-id="${id}"${on ? "" : " disabled"} title="${esc(on ? extra : why)}">${text}</button>`;
    const acts = it.dropped ? [btn("restore", "Restore", true, "", "Put it back where it was"), btn("purge", "Delete", true, "", "Delete for good (local file removed)")].join("") : [
      btn("approve", "Approve", local && !it.post, it.post ? "Already approved: " + (it.post.post || it.post.id) : it.status !== "done" ? "Available when the video is done" : "Download the video first", "Create the post on the Posts page (A)"),
      btn("drop", "Drop", true, "", "Delete the local copy and hide it (D). Reelfast keeps its own"),
      local ? `<a class="btn" data-vd="download" data-id="${id}" href="/api/videos/file?id=${encodeURIComponent(it.id)}&dl=1" download="${esc(it.rf_id || "video")}.mp4" title="Save the video">Download</a>` : btn("fetch", "Download", it.status === "done", "Available when the video is done", "Download the finished video to this computer"),
      btn("retry", "Retry", it.status === "failed", "Only for a failed video", "Retry this video on Reelfast"),
    ].join("");
    const post = it.post ? `<div class="vd-post"><a class="status-text" data-state="info" href="#" data-vd="gopost" data-id="${esc(it.post.id)}" title="Open on the Posts page">Post: ${esc(it.post.post || it.post.id)} · ${esc(POST_STATUS[it.post.status] || it.post.status)}</a></div>` : "";
    const dur = it.duration_s && it.status === "done" ? ` · ${Math.round(it.duration_s)} s` : "";
    return `<div class="tile-title"><span class="t" title="${esc(title + "\n" + (it.product_url || ""))}">${esc(title)}</span><span class="status-text" data-state="${st}"${it.error ? ` title="${esc(it.error)}"` : ""}>${label}</span></div>
      <div class="tile-sub"><span class="ts-l" title="${esc(tip(it))}">${esc(it.rf_id || "not started")} · ${esc(it.brand_name || it.brand)}</span></div>
      <div class="tile-sub"><span class="ts-l">${esc(ctx.styleName(it.style))}${esc(dur)}</span><span class="ts-r">${esc(when(it.finished || it.created))}</span></div>
      ${post}<div class="tile-foot vd-acts">${acts}</div>`;
  };
  const parts = (it) => ({ media: mediaOf(it), body: bodyOf(it) });
  function make(it) {
    const el = document.createElement("div");
    el.className = "media-tile vd-tile"; el.dataset.id = it.id; el.tabIndex = 0;
    el.innerHTML = `<label class="vd-chk" hidden title="Select (shift-click for a range)"><input type="checkbox" aria-label="Select this video"></label><div class="vd-media"></div><div class="vd-body"></div>`;
    return { el, media: null, body: null };
  }
  function patch(rec, it) {
    const p = parts(it);
    rec.el.dataset.st = it.status; rec.el.classList.toggle("is-sel", it.id === sel);
    { const c = $(".vd-chk", rec.el); c.hidden = !it.dropped; $("input", c).checked = chosen.has(it.id); }
    if (rec.media !== p.media) { $(".vd-media", rec.el).innerHTML = p.media; rec.media = p.media; }
    if (rec.body !== p.body) {
      const a = document.activeElement, key = a && a !== rec.el && rec.el.contains(a) ? a.dataset.vd : "";
      $(".vd-body", rec.el).innerHTML = p.body; rec.body = p.body;
      if (key) ($(`[data-vd="${key}"]:not(:disabled)`, rec.el) || rec.el).focus({ preventScroll: true });
    }
  }

  // ---- list ----
  // Order of the tiles: by COMPLETION (finished time, else created), newest first or oldest first; Running = closest to done first, ties by start time.
  const ts = (it) => Date.parse(String(it.finished || it.downloaded_at || it.created || "").replace(" ", "T")) || 0;
  const order = (state, dir) => (state === "dropped" ? (a, b) => String(b.dropped_at || "").localeCompare(String(a.dropped_at || "")) : state === "running"
    ? (a, b) => (b.progress || 0) - (a.progress || 0) || (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0)
    : (a, b) => (dir === "old" ? ts(a) - ts(b) : ts(b) - ts(a)) || String(a.id).localeCompare(String(b.id)));
  const visible = () => {
    const q = $("#vdFind").value.trim().toLowerCase(), { state, brand } = ctx.view();
    return arr(ctx.getData().items).filter((it) => ctx.stateOf(it) === state && (!brand || it.brand === brand) && (!q || [it.rf_id, it.id, it.product_title, it.product_url, it.brand_name, it.brand, ctx.styleName(it.style), it.status].filter(Boolean).join(" ").toLowerCase().includes(q)))
      .sort(order(state, ctx.view().sort));
  };
  function render() {
    queueMicrotask(syncBar);
    const all = arr(ctx.getData().items), box = list(), q = $("#vdFind").value.trim();
    const items = visible(), { state, brand } = ctx.view(), key = `${state}|${brand}|${q}`;
    if (key !== lastKey) { lastKey = key; shown = SHOW; }
    const hadFocus = box.contains(document.activeElement), shownItems = items.slice(0, shown), ids = new Set(shownItems.map((x) => x.id));
    // the selected tile left (approved / dropped): the next one in the old position takes over
    if (sel && !ids.has(sel)) { const old = [...box.querySelectorAll(".vd-tile")].map((c) => c.dataset.id), i = old.indexOf(sel); sel = old.slice(i + 1).find((x) => ids.has(x)) || old.slice(0, Math.max(0, i)).reverse().find((x) => ids.has(x)) || ""; if (hadFocus) setTimeout(() => select(sel, true), 0); }
    for (const [id, rec] of cache) if (!ids.has(id)) { rec.el.remove(); cache.delete(id); }
    for (const e of box.querySelectorAll(":scope > .hp-empty, :scope > .vd-more")) e.remove();
    let grid = $(".tiles", box);
    if (!shownItems.length) {
      if (grid) grid.remove();
      box.insertAdjacentHTML("beforeend", `<div class="hp-empty"><span class="chip">${icon("clapperboard", "ico")}</span><div>${all.length ? "No videos here." : "No videos yet."}</div></div>`);
      return;
    }
    if (!grid) { grid = document.createElement("div"); grid.className = "tiles"; box.prepend(grid); }
    shownItems.forEach((it, i) => {
      let rec = cache.get(it.id); if (!rec) { rec = make(it); cache.set(it.id, rec); }
      patch(rec, it);
      if (grid.children[i] !== rec.el) grid.insertBefore(rec.el, grid.children[i] || null);
    });
    if (items.length > shown) box.insertAdjacentHTML("beforeend", `<div class="actions vd-more"><button class="btn" type="button" data-vd="more">Show more (${items.length - shown})</button></div>`);
  }

  // ---- selection and keyboard ----
  const cards = () => [...list().querySelectorAll(".vd-tile")];
  function select(id, focus) {
    sel = id || "";
    for (const c of cards()) c.classList.toggle("is-sel", c.dataset.id === sel);
    const c = cards().find((x) => x.dataset.id === sel); if (c && focus) c.focus();
  }
  function move(d) {
    const cs = cards(); if (!cs.length) return;
    const i = cs.findIndex((c) => c.dataset.id === sel), n = i < 0 ? 0 : Math.min(cs.length - 1, Math.max(0, i + d));
    select(cs[n].dataset.id, true);
  }
  // up / down: the tile in the same column of the next row
  function moveRow(d) {
    const cs = cards(), i = cs.findIndex((c) => c.dataset.id === sel); if (i < 0) return move(0);
    const cur = cs[i], x = cur.offsetLeft, rows = [...new Set(cs.map((c) => c.offsetTop))].sort((a, b) => a - b), r = rows.indexOf(cur.offsetTop) + d;
    if (r < 0 || r >= rows.length) return;
    const row = cs.filter((c) => c.offsetTop === rows[r]), best = row.reduce((a, c) => (Math.abs(c.offsetLeft - x) < Math.abs(a.offsetLeft - x) ? c : a));
    select(best.dataset.id, true);
  }
  const pageOn = () => { const p = $("#page-videos"); return p && !p.hidden; };
  document.addEventListener("keydown", (e) => {
    if (!pageOn() || !ctx.active() || e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".shade")) return;
    const t = e.target, open = ctx.previewOpen();
    if (t.closest?.("input, textarea, select, [contenteditable]")) return;
    if (!open && !(t === document.body || list().contains(t))) return;
    const k = e.key, onCtl = !!t.closest?.("button, a, summary, video");
    const id = open ? largeId : sel;
    if (!open && (k === "ArrowLeft" || k === "ArrowRight")) { e.preventDefault(); return move(k === "ArrowRight" ? 1 : -1); }
    if (!open && (k === "ArrowUp" || k === "ArrowDown")) { e.preventDefault(); return moveRow(k === "ArrowDown" ? 1 : -1); }
    if (!open && k === "Enter" && !onCtl) { if (sel) { e.preventDefault(); openLarge(sel); } return; }
    const dropTab = ctx.view().state === "dropped";
    if ((k === "a" || k === "A") && id && !dropTab) { e.preventDefault(); return act("approve", id); }
    if ((k === "d" || k === "D") && id && !dropTab) { e.preventDefault(); return act("drop", id); }
    if (k === " " && !onCtl && open && id) { e.preventDefault(); return togglePlay($(".preview-panel video")); }
  });


  // Space in the open preview plays / pauses its video.
  function togglePlay(v) { if (!v) return; if (v.paused) v.play().catch(() => {}); else v.pause(); }

  // ---- actions ----
  async function act(kind, id) {
    const it = byId(id); if (!it) return;
    if (kind === "gopost") return ctx.openPost?.(id);
    const local = it.status === "done" && it.local;
    if (kind === "approve") { if (!local || it.post) return toast(it.post ? "Already approved." : it.status !== "done" ? "The video is not done yet." : "Download the video first.", "error"); }
    if (kind === "retry" && it.status !== "failed") return;
    if (kind === "fetch" && it.status !== "done") return;
    if (kind === "download") return;
    if (kind === "purge" && !(await ask("Delete this video permanently? The local file is removed (Reelfast keeps its own).", { ok: "Delete", danger: true }))) return;
    // Drop is instant like Approve: no confirm. In the large preview it moves on to the next video of the current order (the previous one if it was the last), closing only when none is left.
    const order = kind === "drop" && large ? largeIds.slice() : [], at = order.indexOf(id), nextId = order[at + 1] || order[at - 1] || "";
    const card = list().querySelector(`.vd-tile[data-id="${CSS.escape(id)}"]`);
    for (const b of card ? card.querySelectorAll("button[data-vd]") : []) b.disabled = true;
    if (large) for (const b of document.querySelectorAll(".preview-panel [data-vd]")) b.disabled = true;
    const path = { retry: "/api/videos/retry", drop: "/api/videos/drop", purge: "/api/videos/delete", restore: "/api/videos/restore", fetch: "/api/videos/download", approve: "/api/videos/to-post" }[kind];
    const r = await postJson(path, kind === "restore" ? { ids: [id] } : { id }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) { const rec = cache.get(id); if (rec) rec.body = null; render(); refreshLarge(); return toast(r.error, "error"); }
    if (kind === "drop") toast(`Dropped ${it.rf_id || "video"}${it.status === "running" || it.status === "queued" ? " (Reelfast keeps running its job)" : ""}`, "ok");
    if (kind === "restore") toast(`Restored ${it.rf_id || "video"}`, "ok");
    if (kind === "purge") toast(`Deleted ${it.rf_id || "video"}`, "ok");
    if (kind === "approve") toast(r.created === false ? `Already a post: ${r.id}` : `Post ${r.id} created: write the caption and approve it on the Posts page.`, "ok");
    ctx.apply(r);
    if ((kind === "drop" || kind === "purge" || kind === "restore") && large) { if (nextId && byId(nextId)) { largeIds.splice(0, largeIds.length, ...largeLive(nextId)); large.go(Math.max(0, largeIds.indexOf(nextId))); } else large.close(); } else refreshLarge();
  }

  // ---- large preview (the shared panel, like Posts) ----
  // Right column = the same sections as the product preview on the Create tab: Video / Plan / Notes sent to Reelfast / Post.
  const VOICE_NAMES = { both: "Talking", voiceover: "Voiceover", none: "No voice" };
  const chip = (t, st = "") => `<span class="status-text"${st ? ` data-state="${st}"` : ""}>${esc(t)}</span>`;
  const row = (l, v) => `<div class="vd-pv-row"><span class="vd-pv-l">${esc(l)}</span><span>${v}</span></div>`;
  const when2 = (iso) => (iso ? esc(when(iso)) : "-");
  function details(it) {
    if (!it.id) return `<div class="meta">This video was dropped.</div>`;
    const [st, label] = STATUS[it.status] || ["", it.status], same = it.batch ? arr(ctx.getData().items).filter((x) => x.batch === it.batch).sort((p, q) => String(p.created).localeCompare(String(q.created))) : [];
    const shop = it.product_url ? `<a href="${esc(it.product_url)}" target="_blank" rel="noopener">${esc(it.product_title || it.product_url)}</a>` : "-";
    const cols = arr(it.collection_titles).length ? esc(it.collection_titles.join(", ")) : it.collection ? esc(it.collection) : "-";
    return `<div class="vd-pv">
      <section class="vd-pv-s"><h4 class="vd-pv-h">Video</h4><div class="vd-pv-parts">
        ${row("Status", chip(label, st))}${row("RF code", esc(it.rf_id || "not started"))}${row("Brand", esc(it.brand_name || it.brand || "-"))}${row("Product", shop)}${row("Collection", cols)}
        ${row("Duration", it.duration_s ? Math.round(it.duration_s) + " s" : "-")}${row("Created", when2(it.created))}${row("Finished", when2(it.finished))}${same.length > 1 ? row("Batch", `${same.indexOf(it) + 1}/${same.length}`) : ""}
      </div></section>
      <section class="vd-pv-s"><h4 class="vd-pv-h">Plan</h4><div class="vd-pv-parts">${row("Style", it.style ? chip(ctx.styleName(it.style)) : "-")}${row("Voice", it.voice ? chip(VOICE_NAMES[it.voice] || it.voice) : "-")}</div></section>
      ${window.vdNotesSection(esc, it.notes_parts, it.notes)}
      <section class="vd-pv-s"><h4 class="vd-pv-h">Post</h4><div class="vd-pv-parts">${it.post ? row("Post", `<a href="#" data-vd="gopost" data-vdp="${esc(it.post.id)}">${esc(it.post.post || it.post.id)}</a> · ${esc(POST_STATUS[it.post.status] || it.post.status)}`) : row("Post", "None yet. Approve (A) creates it on the Posts page.")}</div></section>
    </div>`;
  }
  let largeParts = null;
  // After an action only the details and buttons of the open panel are redrawn: the playing video is left alone.
  function refreshLarge() { if (!large || !largeParts) return; const p = $(".preview-panel"); if (!p) return; const b = $(".pp-details-body", p), a = $(".pp-actions", p); if (b) b.innerHTML = largeParts.details(largeId); if (a) a.innerHTML = largeParts.actions(largeId); }
  let largeIds = [], largeLive = () => [];
  function openLarge(id) {
    const liveIds = (keep) => visible().filter((x) => x.status === "done" && x.local || x.id === keep).map((x) => x.id), ids = liveIds(id), i = Math.max(0, ids.indexOf(id));
    const get = (x) => byId(x) || {};
    largeIds = ids; largeLive = liveIds;
    const o = {
      title: (x) => { const it = get(x); return `${esc(it.rf_id || "Video")} · ${esc(it.product_title || "")}`; },
      items: ids, index: i,
      onNavigate: (j) => { const live = liveIds(largeId), at = live.indexOf(largeId), target = live[at + (j - large.index)]; if (target) { ids.splice(0, ids.length, ...live); large.go(ids.indexOf(target)); } }, // follows the CURRENT order
      renderMedia: (x) => { largeId = x; select(x); const it = get(x); return it.local ? `<video class="vd-big" controls autoplay playsinline src="/api/videos/file?id=${encodeURIComponent(x)}"></video>` : `<div class="meta">${it.id ? "This video is not downloaded." : "This video was dropped."}</div>`; },
      renderDetails: (x) => details(get(x)),
      actions: (x) => { const it = get(x), local = it.status === "done" && it.local, b = (k, t, on) => `<button class="btn" type="button" data-vd="${k}" data-vdp="${x}"${on ? "" : " disabled"}>${t}</button>`; if (it.dropped) return b("restore", "Restore", true) + b("purge", "Delete", true); return b("approve", "Approve (A)", local && !it.post) + b("drop", "Drop (D)", !!it.id) + (local ? `<a class="btn" href="/api/videos/file?id=${encodeURIComponent(x)}&dl=1" download="${esc(it.rf_id || "video")}.mp4">Download</a>` : ""); },
      onClose: () => { large = null; largeParts = null; const c = list().querySelector(`.vd-tile[data-id="${CSS.escape(sel)}"]`); if (c) c.focus({ preventScroll: true }); },
    };
    largeParts = { details: o.renderDetails, actions: o.actions };
    large = ctx.openPreviewPanel(o);
  }
  document.addEventListener("click", (e) => { const b = e.target.closest(".preview-panel [data-vdp]"); if (b && !b.disabled) { e.preventDefault(); act(b.dataset.vd, b.dataset.vdp); } });

  // ---- Dropped tab: tick tiles (shift = range), bulk Restore / Delete ----
  let lastTick = "";
  const visIds = () => visible().map((x) => x.id);
  function choose(id, range, on) {
    const ids = visIds(), a = ids.indexOf(lastTick), b = ids.indexOf(id);
    for (const x of range && a >= 0 && b >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [id]) on ? chosen.add(x) : chosen.delete(x);
    lastTick = id; syncBar();
  }
  function syncBar() {
    const bar = $("#vdDropBar"), dropTab = ctx.view().state === "dropped"; bar.hidden = !dropTab; if (!dropTab) return;
    const ids = new Set(visIds()); for (const x of [...chosen]) if (!ids.has(x)) chosen.delete(x);
    for (const [id, rec] of cache) { const i = $(".vd-chk input", rec.el); if (i) i.checked = chosen.has(id); }
    const n = chosen.size; $("#vdSelCount").textContent = `${n} selected`; $("#vdDeleteSel").textContent = `Delete selected (${n})`; $("#vdDeleteSel").disabled = $("#vdRestoreSel").disabled = !n;
  }
  const bulk = async (path, ids, doneText) => { const r = await postJson(path, { ids }).catch(() => ({ error: "Lost connection to the app." })); if (r.error) return toast(r.error, "error"); chosen.clear(); ctx.apply(r); syncBar(); toast(doneText, "ok"); };
  $("#vdSelAll").addEventListener("click", () => { visIds().forEach((x) => chosen.add(x)); syncBar(); });
  $("#vdSelNone").addEventListener("click", () => { chosen.clear(); syncBar(); });
  $("#vdRestoreSel").addEventListener("click", () => { const ids = [...chosen]; if (ids.length) bulk("/api/videos/restore", ids, `Restored ${ids.length} video${ids.length > 1 ? "s" : ""}`); });
  $("#vdDeleteSel").addEventListener("click", async () => { const ids = [...chosen]; if (!ids.length) return; if (await ask(`Delete ${ids.length} video${ids.length > 1 ? "s" : ""} permanently? Local files are removed (Reelfast keeps its own).`, { ok: "Delete", danger: true })) bulk("/api/videos/delete", ids, `Deleted ${ids.length} video${ids.length > 1 ? "s" : ""}`); });

  // ---- wiring ----
  list().addEventListener("click", (e) => {
    const card = e.target.closest(".vd-tile"); if (!card) { if (e.target.closest("[data-vd=more]")) { shown += SHOW; render(); } return; }
    if (e.target.closest(".vd-chk")) { if (e.target.matches("input")) choose(card.dataset.id, e.shiftKey, e.target.checked); return; }
    const b = e.target.closest("[data-vd]");
    if (b) { if (b.dataset.vd === "download") { select(card.dataset.id); return; } e.preventDefault(); select(card.dataset.id); act(b.dataset.vd, b.dataset.id || card.dataset.id); return; }
    select(card.dataset.id, true);
    const it = byId(card.dataset.id); if (it && it.status === "done" && it.local) openLarge(it.id); // like a post card: the click opens the large preview
  });
  $("#vdFind").addEventListener("input", render);
  return { render };
};
