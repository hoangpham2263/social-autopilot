// The review area of the Videos page: built like the Posts page (sticky filter bar with counts, tile grid, large preview, keyboard).
// window.createVideosReview({ esc, icon, ask, toast, postJson, store, openPreviewPanel, previewOpen, openPost, getData, styleName, apply }) -> { render }.
// Tiles are updated IN PLACE (keyed by video id, each tile in two parts that are patched only when their HTML changed), so the 8 s refresh
// never resets the scroll, the focus or a playing video.
window.createVideosReview = function (ctx) {
  const { esc, icon, ask, toast, postJson, store } = ctx;
  const $ = (s, el = document) => el.querySelector(s);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const STATUS = { queued: ["waiting", "Waiting"], running: ["waiting", "Running"], done: ["ok", "Done"], failed: ["error", "Failed"] };
  const POST_STATUS = { needs_caption: "needs caption", ready: "to review", approved: "approved", scheduled: "scheduled", published: "posted", check_failed: "failed checks", rejected: "dropped" };
  const FILTERS = [["", "All", "Every video"], ["running", "Running", "Waiting and running"], ["review", "To review", "Done, no post yet"], ["approved", "Approved", "Done, with a post on the Posts page"], ["failed", "Failed", "Failed videos"]];
  const stateOf = (it) => (it.status === "queued" || it.status === "running" ? "running" : it.status === "failed" ? "failed" : it.post ? "approved" : "review");
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const withCount = (t, n) => `${t} (${n})`;
  const SHOW = 48;
  let filter = store.get("vdState") || "", sel = "", shown = SHOW, largeId = "", large = null, lastKey = "";
  const cache = new Map(); // id -> { el, media, body }
  const list = () => $("#vdList");
  const byId = (id) => arr(ctx.getData().items).find((x) => x.id === id);

  // ---- one tile ----
  const tip = (it) => [it.stage && `Stage: ${it.stage}`, it.eta_min != null && it.status === "running" && `About ${it.eta_min} min left`, it.retries && `Retried ${it.retries}x`, ...arr(it.events).map((e) => `${(e.at || "").slice(11, 16)} ${e.text}`), it.error].filter(Boolean).join("\n");
  const mediaOf = (it) => {
    const pct = Math.max(0, Math.min(100, Math.round(it.progress || 0))), local = it.status === "done" && it.local;
    const zoom = local ? `<button class="btn vd-zoom" type="button" data-vd="zoom" data-id="${esc(it.id)}" title="Open large (Enter)" aria-label="Open large">${icon("maximize", "ico")}</button>` : "";
    if (local) return `<video class="vd-vid" preload="metadata" muted playsinline src="/api/videos/file?id=${encodeURIComponent(it.id)}#t=0.1"></video><span class="vd-play" aria-hidden="true">${icon("play", "ico")}</span>${zoom}`;
    const text = it.status === "queued" ? "Waiting" : it.status === "running" ? `Running ${pct}%` : it.status === "failed" ? "Failed" : "Not downloaded yet";
    const err = it.status === "failed" && it.error ? `<span class="vd-err">${esc(String(it.error).split(/\r?\n/)[0].slice(0, 120))}</span>` : "";
    const bar = it.status === "running" ? `<div class="progress warn" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>` : "";
    return `<div class="vd-ph" title="${esc(tip(it))}"><span>${esc(text)}</span>${err}</div>${bar}`;
  };
  const bodyOf = (it) => {
    const [st, label] = STATUS[it.status] || ["", it.status], id = esc(it.id), local = it.status === "done" && it.local;
    const title = it.product_title || String(it.product_url || "").replace(/^https?:\/\/(www\.)?/, "");
    const btn = (kind, text, on, why, extra = "") => `<button class="btn" type="button" data-vd="${kind}" data-id="${id}"${on ? "" : " disabled"} title="${esc(on ? extra : why)}">${text}</button>`;
    const acts = [
      btn("approve", "Approve", local && !it.post, it.post ? "Already approved: " + (it.post.post || it.post.id) : it.status !== "done" ? "Available when the video is done" : "Download the video first", "Create the post on the Posts page (A)"),
      btn("drop", "Drop", true, "", "Delete the local copy and hide it (D). Reelfast keeps its own"),
      local ? `<a class="btn" data-vd="download" data-id="${id}" href="/api/videos/file?id=${encodeURIComponent(it.id)}&dl=1" download="${esc(it.rf_id || "video")}.mp4" title="Save the video">Download</a>` : btn("fetch", "Download", it.status === "done", "Available when the video is done", "Download the finished video to this computer"),
      btn("retry", "Retry", it.status === "failed", "Only for a failed video", "Retry this video on Reelfast"),
    ].join("");
    const post = it.post ? `<div class="vd-post"><a class="status-text" data-state="info" href="#" data-vd="gopost" data-id="${esc(it.post.id)}" title="Open on the Posts page">Post: ${esc(it.post.post || it.post.id)} · ${esc(POST_STATUS[it.post.status] || it.post.status)}</a></div>` : "";
    const dur = it.duration_s && it.status === "done" ? ` · ${Math.round(it.duration_s)} s` : "";
    return `<div class="tile-title"><span class="t" title="${esc(title + "\n" + (it.product_url || ""))}">${esc(title)}</span><span class="status-text" data-state="${st}"${it.error ? ` title="${esc(it.error)}"` : ""}>${label}</span></div>
      <div class="tile-sub"><span class="ts-l" title="${esc(tip(it))}">${esc(it.rf_id || "not started")} · ${esc(it.brand_name || it.brand)}</span></div>
      <div class="tile-sub"><span class="ts-l">${esc(ctx.styleName(it.style))}${esc(dur)}</span><span class="ts-r">${esc(when(it.created))}</span></div>
      ${post}<div class="tile-foot vd-acts">${acts}</div>`;
  };
  const parts = (it) => ({ media: mediaOf(it), body: bodyOf(it) });
  function make(it) {
    const el = document.createElement("div");
    el.className = "media-tile vd-tile"; el.dataset.id = it.id; el.tabIndex = 0;
    el.innerHTML = `<div class="vd-media"></div><div class="vd-body"></div>`;
    return { el, media: null, body: null };
  }
  function patch(rec, it) {
    const p = parts(it);
    rec.el.dataset.st = it.status; rec.el.classList.toggle("is-sel", it.id === sel);
    if (rec.media !== p.media) { $(".vd-media", rec.el).innerHTML = p.media; rec.media = p.media; }
    if (rec.body !== p.body) {
      const a = document.activeElement, key = a && a !== rec.el && rec.el.contains(a) ? a.dataset.vd : "";
      $(".vd-body", rec.el).innerHTML = p.body; rec.body = p.body;
      if (key) ($(`[data-vd="${key}"]:not(:disabled)`, rec.el) || rec.el).focus({ preventScroll: true });
    }
  }

  // ---- list ----
  const visible = () => {
    const q = $("#vdFind").value.trim().toLowerCase();
    return arr(ctx.getData().items).filter((it) => (!filter || stateOf(it) === filter) && (!q || [it.rf_id, it.id, it.product_title, it.product_url, it.brand_name, it.brand, ctx.styleName(it.style), it.status].filter(Boolean).join(" ").toLowerCase().includes(q)))
      .sort((a, b) => String(b.created || "").localeCompare(String(a.created || "")));
  };
  function render() {
    const all = arr(ctx.getData().items), box = list(), q = $("#vdFind").value.trim();
    const counts = { "": all.length }; for (const it of all) counts[stateOf(it)] = (counts[stateOf(it)] || 0) + 1;
    const seg = $("#vdState"), sig = FILTERS.map(([k, t]) => `${k}:${counts[k] || 0}:${k === filter}`).join("|");
    if (seg.dataset.sig !== sig) {
      seg.dataset.sig = sig;
      seg.innerHTML = FILTERS.map(([k, t, tp]) => `<button type="button" data-state="${k}" aria-pressed="${k === filter}" title="${esc(tp)}">${esc(withCount(t, counts[k] || 0))}</button>`).join("");
    }
    const items = visible(), key = `${filter}|${q}`;
    if (key !== lastKey) { lastKey = key; shown = SHOW; }
    $("#vdTotal").textContent = all.length ? (items.length === all.length ? `${all.length} videos` : `${items.length} of ${all.length}`) : "";
    const hadFocus = box.contains(document.activeElement), shownItems = items.slice(0, shown), ids = new Set(shownItems.map((x) => x.id));
    // the selected tile left (approved / dropped): the next one in the old position takes over
    if (sel && !ids.has(sel)) { const old = [...box.querySelectorAll(".vd-tile")].map((c) => c.dataset.id), i = old.indexOf(sel); sel = old.slice(i + 1).find((x) => ids.has(x)) || old.slice(0, Math.max(0, i)).reverse().find((x) => ids.has(x)) || ""; if (hadFocus) setTimeout(() => select(sel, true), 0); }
    for (const [id, rec] of cache) if (!ids.has(id)) { rec.el.remove(); cache.delete(id); }
    for (const e of box.querySelectorAll(":scope > .hp-empty, :scope > .vd-more")) e.remove();
    let grid = $(".tiles", box);
    if (!shownItems.length) {
      if (grid) grid.remove();
      box.insertAdjacentHTML("beforeend", `<div class="hp-empty"><span class="chip">${icon("clapperboard", "ico")}</span><div>${all.length ? "No videos match." : "No videos yet."}</div>${all.length ? "" : "<div>Choose a brand and how many videos, then press Create: each video takes about 12 minutes.</div>"}</div>`);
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
    if (!pageOn() || e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".shade")) return;
    const t = e.target, open = ctx.previewOpen();
    if (t.closest?.("input, textarea, select, [contenteditable]")) return;
    if (!open && !(t === document.body || list().contains(t))) return;
    const k = e.key, onCtl = !!t.closest?.("button, a, summary, video");
    const id = open ? largeId : sel;
    if (!open && (k === "ArrowLeft" || k === "ArrowRight")) { e.preventDefault(); return move(k === "ArrowRight" ? 1 : -1); }
    if (!open && (k === "ArrowUp" || k === "ArrowDown")) { e.preventDefault(); return moveRow(k === "ArrowDown" ? 1 : -1); }
    if (!open && k === "Enter" && !onCtl) { if (sel) { e.preventDefault(); openLarge(sel); } return; }
    if ((k === "a" || k === "A") && id) { e.preventDefault(); return act("approve", id); }
    if ((k === "d" || k === "D") && id) { e.preventDefault(); return act("drop", id); }
    if (k === " " && !onCtl && id) { e.preventDefault(); return open ? togglePlay($(".preview-panel video")) : togglePlay($(`.vd-tile[data-id="${CSS.escape(id)}"] video`)); }
  });

  // ---- playing: one video at a time; a click on the picture plays it inline with native controls ----
  function togglePlay(v) {
    if (!v) return;
    if (v.paused) { v.controls = true; v.muted = false; v.play().catch(() => {}); } else v.pause();
  }
  list().addEventListener("play", (e) => { for (const v of list().querySelectorAll("video")) if (v !== e.target) v.pause(); const c = e.target.closest(".vd-tile"); if (c) { c.classList.add("is-playing"); select(c.dataset.id); } }, true);
  list().addEventListener("pause", (e) => { e.target.closest(".vd-tile")?.classList.remove("is-playing"); }, true);

  // ---- actions ----
  async function act(kind, id) {
    const it = byId(id); if (!it) return;
    if (kind === "gopost") return ctx.openPost?.(id);
    if (kind === "zoom") return openLarge(id);
    const local = it.status === "done" && it.local;
    if (kind === "approve") { if (!local || it.post) return toast(it.post ? "Already approved." : it.status !== "done" ? "The video is not done yet." : "Download the video first.", "error"); }
    if (kind === "retry" && it.status !== "failed") return;
    if (kind === "fetch" && it.status !== "done") return;
    if (kind === "download") return;
    if (kind === "drop" && !(await ask(it.status === "done" || it.status === "failed" ? "Drop this video? The local copy is deleted (Reelfast keeps its own)." : "Drop this video? Its row and local files are removed.", { ok: "Drop", danger: true }))) return;
    const card = list().querySelector(`.vd-tile[data-id="${CSS.escape(id)}"]`);
    for (const b of card ? card.querySelectorAll("button[data-vd]") : []) b.disabled = true;
    if (large) for (const b of document.querySelectorAll(".preview-panel [data-vd]")) b.disabled = true;
    const path = { retry: "/api/videos/retry", drop: "/api/videos/delete", fetch: "/api/videos/download", approve: "/api/videos/to-post" }[kind];
    const r = await postJson(path, { id }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) { const rec = cache.get(id); if (rec) rec.body = null; render(); refreshLarge(); return toast(r.error, "error"); }
    if (kind === "approve") toast(r.created === false ? `Already a post: ${r.id}` : `Post ${r.id} created: write the caption and approve it on the Posts page.`, "ok");
    ctx.apply(r);
    if (kind === "drop" && large) large.close(); else refreshLarge();
  }

  // ---- large preview (the shared panel, like Posts) ----
  let largeParts = null;
  // After an action only the details and buttons of the open panel are redrawn: the playing video is left alone.
  function refreshLarge() { if (!large || !largeParts) return; const p = $(".preview-panel"); if (!p) return; const b = $(".pp-details-body", p), a = $(".pp-actions", p); if (b) b.innerHTML = largeParts.details(largeId); if (a) a.innerHTML = largeParts.actions(largeId); }
  function openLarge(id) {
    const ids = visible().filter((x) => x.status === "done" && x.local || x.id === id).map((x) => x.id), i = Math.max(0, ids.indexOf(id));
    const get = (x) => byId(x) || {};
    const o = {
      title: (x) => { const it = get(x); return `${esc(it.rf_id || "Video")} · ${esc(it.product_title || "")}`; },
      items: ids, index: i,
      renderMedia: (x) => { largeId = x; select(x); const it = get(x); return it.local ? `<video class="vd-big" controls autoplay playsinline src="/api/videos/file?id=${encodeURIComponent(x)}"></video>` : `<div class="meta">${it.id ? "This video is not downloaded." : "This video was dropped."}</div>`; },
      renderDetails: (x) => { const it = get(x), [st, label] = STATUS[it.status] || ["", ""]; return `<div class="vd-det"><div><span class="status-text" data-state="${st}">${label}</span></div><div class="meta">${esc(it.brand_name || it.brand || "")} · ${esc(ctx.styleName(it.style))} · ${esc(when(it.created))}${it.duration_s ? " · " + Math.round(it.duration_s) + " s" : ""}</div>${it.post ? `<div class="meta">Post: ${esc(it.post.post || it.post.id)} · ${esc(POST_STATUS[it.post.status] || it.post.status)}</div>` : ""}<div class="meta">${esc(it.product_url || "")}</div></div>`; },
      actions: (x) => { const it = get(x), local = it.status === "done" && it.local, b = (k, t, on) => `<button class="btn" type="button" data-vd="${k}" data-vdp="${x}"${on ? "" : " disabled"}>${t}</button>`; return b("approve", "Approve (A)", local && !it.post) + b("drop", "Drop (D)", !!it.id) + (local ? `<a class="btn" href="/api/videos/file?id=${encodeURIComponent(x)}&dl=1" download="${esc(it.rf_id || "video")}.mp4">Download</a>` : ""); },
      onClose: () => { large = null; largeParts = null; const c = list().querySelector(`.vd-tile[data-id="${CSS.escape(sel)}"]`); if (c) c.focus({ preventScroll: true }); },
    };
    largeParts = { details: o.renderDetails, actions: o.actions };
    large = ctx.openPreviewPanel(o);
  }
  document.addEventListener("click", (e) => { const b = e.target.closest(".preview-panel [data-vdp]"); if (b && !b.disabled) { e.preventDefault(); act(b.dataset.vd, b.dataset.vdp); } });

  // ---- wiring ----
  list().addEventListener("click", (e) => {
    const card = e.target.closest(".vd-tile"); if (!card) { if (e.target.closest("[data-vd=more]")) { shown += SHOW; render(); } return; }
    const b = e.target.closest("[data-vd]");
    if (b) { if (b.dataset.vd === "download") { select(card.dataset.id); return; } e.preventDefault(); select(card.dataset.id); act(b.dataset.vd, b.dataset.id || card.dataset.id); return; }
    select(card.dataset.id, !e.target.closest("video"));
    const v = e.target.closest(".vd-media") && $("video", card);
    if (v && !(v.controls && e.target === v)) togglePlay(v); // with the native controls on, the video handles its own clicks
  });
  $("#vdState").addEventListener("click", (e) => { const b = e.target.closest("button[data-state]"); if (b) { filter = b.dataset.state; store.set("vdState", filter); render(); } });
  $("#vdFind").addEventListener("input", render);
  return { render };
};
