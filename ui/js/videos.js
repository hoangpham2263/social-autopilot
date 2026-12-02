// The Videos page (Reelfast product videos) and its header chip. Everything goes through /api/videos/* (src/video-routes.mjs).
// Not a Run: no run lock. window.createVideosPage({ esc, getJson, postJson, icon, toast, store, az, go }) -> { load }.
window.createVideosPage = function (ctx) {
  const { esc, getJson, postJson, store, az } = ctx;
  const icon = ctx.icon || (() => "");
  const $ = (s, el = document) => el.querySelector(s);
  const arr = (x) => (Array.isArray(x) ? x : []);
  let data = { items: [], brands: [], styles: [], concurrency: 3, running: 0, queued: 0 };
  let timer = null, playing = "", busy = false, pageOn = false;
  const STATUS = { queued: ["waiting", "dot-amber", "Waiting"], running: ["waiting", "dot-amber", "Running"], done: ["ok", "dot-green", "Done"], failed: ["error", "dot-red", "Failed"] };
  const POST_STATUS = { needs_caption: "needs caption", ready: "to review", approved: "approved", scheduled: "scheduled", published: "posted", check_failed: "failed checks", rejected: "dropped" };
  const say = (t) => { const e = $("#vdMsg"); if (e) e.textContent = t || ""; };
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };

  // Header chip: "Videos · N running", on every page, only while something runs or waits.
  function chip() {
    const c = $("#videoChip"); if (!c) return;
    const n = data.running + data.queued;
    c.hidden = !n;
    $(".run-chip-t", c).textContent = `Videos · ${data.running} running${data.queued ? ` · ${data.queued} waiting` : ""}`;
  }
  const apply = (r) => { if (r && !r.error) { data = { ...data, ...r }; chip(); if (pageOn) render(); } return r; };
  async function refresh() { try { apply(await getJson("/api/videos/status")); } catch {} }
  // 20 s on any page for the chip, 8 s while the page is open.
  function schedule() { clearTimeout(timer); timer = setTimeout(async () => { await refresh(); schedule(); }, pageOn ? 8000 : 20000); }

  function fillForm() {
    const b = $("#vdBrand"), cur = b.value || store.get("vdBrand");
    b.innerHTML = `` + az(data.brands, (x) => x.name).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
    b.value = [...b.options].some((o) => o.value === cur) ? cur : (data.brands[0]?.id || "");
    const s = $("#vdStyle"), sc = s.value || store.get("vdStyle");
    s.innerHTML = arr(data.styles).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(""); s.value = [...s.options].some((o) => o.value === sc) ? sc : "";
    if (document.activeElement !== $("#vdMax")) $("#vdMax").value = data.concurrency;
  }
  // Auto flow: the brand's website is scanned (all products, by collection); the tool picks the products with the fewest videos.
  let scanTimer = null, planTimer = null, planSeq = 0, forBrand = "";
  const brand = () => $("#vdBrand").value, count = () => Math.max(0, Math.floor(Number($("#vdCount").value)) || 0);
  const scanSay = (t) => { const e = $("#vdScanMsg"); if (e) e.textContent = t || ""; };
  const dateText = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }); };
  async function scanStatus(auto) {
    const id = brand(); if (!id) return;
    const r = await getJson(`/api/videos/scan-status?brand=${encodeURIComponent(id)}`).catch(() => null);
    if (id !== brand() || !r || r.error) return;
    const st = r.state || {};
    $("#vdScan").disabled = !!st.running;
    if (st.running) {
      scanSay(st.phase === "collections" ? `Scanning collections ${st.done}/${st.total} · ${st.products} products` : "Scanning products…");
      clearTimeout(scanTimer); scanTimer = setTimeout(() => scanStatus(false), 1500); return;
    }
    if (st.error) scanSay("Scan failed: " + st.error);
    else if (r.scan) { scanSay(`Scanned ${dateText(r.scan.updated)} · ${r.scan.products} products · ${r.scan.collections} collections`); }
    if (r.scan) { await loadCollections(); return planNow(); }
    if (auto && !st.error) return startScan();
    $("#vdNext").innerHTML = `<div class="meta">This brand has not been scanned yet.</div>`;
  }
  async function startScan() {
    const id = brand(); if (!id) return;
    scanSay("Scanning products…"); $("#vdScan").disabled = true;
    const r = await postJson("/api/videos/scan", { brand: id }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) { scanSay(r.error); $("#vdScan").disabled = false; return; }
    clearTimeout(scanTimer); scanTimer = setTimeout(() => scanStatus(false), 1000);
  }
  async function loadCollections() {
    const id = brand(), sel = $("#vdCollection"), cur = sel.value || store.get("vdCollection:" + id) || "all";
    const r = await getJson(`/api/videos/collections?brand=${encodeURIComponent(id)}`).catch(() => null);
    if (id !== brand() || !r || r.error) return;
    sel.innerHTML = arr(r.collections).map((c) => `<option value="${esc(c.handle)}">${esc(c.title)} (${c.products} products · ${c.without_video} without video)</option>`).join("");
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "all";
  }
  const planSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(planNow, 400); };
  async function planNow() {
    const id = brand(), n = count(), seq = ++planSeq; if (!id) return;
    $("#vdCreateT").textContent = n > 1 ? `Create ${n} videos` : "Create video";
    if (!n) { $("#vdNext").innerHTML = ""; return; }
    const r = await getJson(`/api/videos/plan?brand=${encodeURIComponent(id)}&collection=${encodeURIComponent($("#vdCollection").value || "all")}&count=${n}`).catch(() => null);
    if (seq !== planSeq || !r) return;
    if (r.error) { $("#vdNext").innerHTML = `<div class="meta">${esc(r.error)}</div>`; return; }
    const list = arr(r.picks), show = list.slice(0, 40);
    $("#vdNextT").textContent = list.length ? `Next up · ${list.length} video${list.length > 1 ? "s" : ""} (fewest videos first)${r.library_ok === false ? " · Reelfast library not reachable, counts are from this app only" : ""}` : "Next up";
    $("#vdNext").innerHTML = show.map((p) => `<div class="vd-pick"><span class="vd-pick-t" title="${esc(p.url)}">${esc(p.title)}</span><span class="meta">${p.videos} video${p.videos === 1 ? "" : "s"} so far</span></div>`).join("")
      + (list.length > show.length ? `<div class="meta">…and ${list.length - show.length} more.</div>` : "") || `<div class="meta">Nothing to pick: every product is waiting, running or unavailable.</div>`;
  }
  const links = () => $("#vdLinks").value.split(/s+/).map((x) => x.trim()).filter(Boolean);

  async function create(path, payload, ok) {
    if (busy) return;
    busy = true; $("#vdCreate").disabled = true; $("#vdLinksGo").disabled = true; say("Creating…");
    const r = await postJson(path, payload).catch(() => ({ error: "Lost connection to the app." }));
    busy = false; $("#vdCreate").disabled = false; $("#vdLinksGo").disabled = false; say("");
    if (r.error) return ctx.toast(r.error, "error");
    ok?.(); apply(r); planNow(); loadCollections();
    ctx.toast(`${r.count} video${r.count > 1 ? "s" : ""} started (about 12 minutes each).`, "ok");
  }
  const createAuto = () => { const n = count(); if (!n) return ctx.toast("Enter how many videos (1 or more).", "error"); create("/api/videos/auto", { brand: brand(), collection: $("#vdCollection").value || "all", count: n, style: $("#vdStyle").value, notes: $("#vdNotes").value.trim() }); };
  const createLinks = () => { const items = links().map((url) => ({ url, title: "" })); if (!items.length) return ctx.toast("Paste at least one product link.", "error"); create("/api/videos/create", { brand: brand(), items, style: $("#vdStyle").value, notes: $("#vdNotes").value.trim() }, () => { $("#vdLinks").value = ""; }); };

  const styleName = (v) => (arr(data.styles).find(([k]) => k === v) || ["", v || "Auto"])[1];
  function row(it) {
    const [cls, dot, label] = STATUS[it.status] || ["", "dot-amber", it.status];
    const pct = Math.max(0, Math.min(100, Math.round(it.progress || 0)));
    const eta = it.status === "running" ? (it.eta_min != null ? ` · about ${it.eta_min} min left` : "") : "";
    const bar = it.status === "queued" ? "" : `<div class="progress ${it.status === "done" ? "done" : it.status === "failed" ? "fail" : "warn"}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>`;
    // The same five buttons on every row, always in the same order: not applicable ones are disabled (with the reason in the tooltip) so the rows line up.
    const done = it.status === "done", local = done && it.local, id = esc(it.id);
    const btn = (kind, ic, label, on, why, extra = "") => `<button class="btn" type="button" data-vd="${kind}" data-id="${id}"${on ? "" : " disabled"} title="${esc(on ? extra : why)}">${icon(ic, "ico")}${label}</button>`;
    const acts = [
      btn("play", "play", playing === it.id ? "Hide" : "Play", local, "Available when the video is done and downloaded"),
      local ? `<a class="btn" href="/api/videos/file?id=${encodeURIComponent(it.id)}&dl=1" download="${esc(it.rf_id || "video")}.mp4">${icon("download", "ico")}Download</a>` : btn("fetch", "download", "Download", done, "Available when the video is done", "Download the finished video to this computer"),
      btn("topost", "fileText", "Create post", local && !it.post, it.post ? "Already created: " + (it.post_id || it.post) : "Available when the video is done and downloaded", "Create ONE post for this video on the Posts page (caption, approve, Metricool Reel)"),
      btn("retry", "refresh", "Retry", it.status === "failed", "Only for a failed video"),
      btn("del", "trash2", "Delete local", true, "", "Removes this row and the local copy; Reelfast keeps its own"),
    ];
    const title = it.product_title || it.product_url.replace(/^https?:\/\/(www\.)?/, "");
    return `<div class="vd-row" data-st="${esc(it.status)}" data-id="${esc(it.id)}">
      <div class="vd-main"><div class="vd-title" title="${esc(it.product_url)}">${esc(title)}</div>
        <div class="meta"${it.events?.length ? ` title="${esc(it.events.map((e) => (e.at || "").slice(11, 16) + " " + e.text).join("\n"))}"` : ""}>${esc(it.rf_id || "not started")}${it.retries ? ` (retried ${it.retries}x)` : ""}${it.post ? ` · <a href="#" data-vd="gopost" data-id="${esc(it.post.id)}" title="Open on the Posts page">Post: ${esc(it.post.post || it.post.id)} (${esc(POST_STATUS[it.post.status] || it.post.status)})</a>` : ""} · ${esc(it.brand_name || it.brand)} · ${esc(styleName(it.style))} · ${esc(when(it.created))}${it.duration_s && it.status === "done" ? " · " + Math.round(it.duration_s) + " s" : ""}</div></div>
      <div class="vd-prog" title="${esc(label + (it.status === "running" ? ` ${pct}%${it.stage ? " · " + it.stage : ""}${eta}` : ""))}">${bar}<div class="meta"><span class="dot ${dot}"></span> ${esc(label)}${it.status === "running" ? ` ${pct}%` : ""}</div>${it.error ? `<div>${errText(it.error)}</div>` : ""}</div>
      <div class="vd-acts">${acts.join("")}</div>
      ${playing === it.id ? `<video class="vd-video" controls autoplay playsinline preload="metadata" src="/api/videos/file?id=${encodeURIComponent(it.id)}"></video>` : ""}
    </div>`;
  }
  const errText = (t) => `<span class="bad-text" title="${esc(t)}">${esc(String(t).split(/\r?\n/)[0].slice(0, 160))}</span>`;

  // Find by RF code (the id Reelfast and the data folder use), product, brand or style; filter by status.
  const matches = (it) => {
    const f = $("#vdFilter").value, q = $("#vdFind").value.trim().toLowerCase();
    if (f === "running" && !(it.status === "running" || it.status === "queued")) return false;
    if (f && f !== "running" && it.status !== f) return false;
    if (!q) return true;
    return [it.rf_id, it.id, it.product_title, it.product_url, it.brand_name, it.brand, styleName(it.style), it.status, it.note].filter(Boolean).join(" ").toLowerCase().includes(q);
  };
  function render() {
    const all = arr(data.items), items = all.filter(matches);
    $("#vdCount").textContent = all.length ? (items.length === all.length ? `${all.length} videos` : `${items.length} of ${all.length}`) : "";
    $("#vdList").innerHTML = items.length ? items.map(row).join("") : `<div class="hp-empty"><span class="chip">${icon("clapperboard", "ico")}</span><div>No videos yet.</div><div>Choose a brand and how many videos, then press Create: each video takes about 12 minutes.</div></div>`;
    say(data.error ? data.error : "");
    if (document.activeElement !== $("#vdMax")) $("#vdMax").value = data.concurrency;
    if (document.activeElement !== $("#vdRetries") && data.max_retries !== undefined) $("#vdRetries").value = data.max_retries;
    if (document.activeElement !== $("#vdStall") && data.stall_min !== undefined) $("#vdStall").value = data.stall_min;
  }

  async function act(btn) {
    const id = btn.dataset.id, kind = btn.dataset.vd;
    if (kind === "gopost") return ctx.openPost?.(id);
    if (kind === "play") { playing = playing === id ? "" : id; return render(); }
    if (kind === "del" && !confirm("Delete this video from this computer? Reelfast keeps its own copy.")) return;
    btn.disabled = true;
    const path = { retry: "/api/videos/retry", del: "/api/videos/delete", fetch: "/api/videos/download", topost: "/api/videos/to-post" }[kind];
    const r = await postJson(path, { id }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) { btn.disabled = false; return ctx.toast(r.error, "error"); }
    if (kind === "del" && playing === id) playing = "";
    apply(r);
    if (kind === "topost") ctx.toast(r.created === false ? `Already a post: ${r.id}` : `Post ${r.id} created: add the caption and approve it on the Posts page.`, "ok");
  }

  // Reelfast connection: Save and Test login are separate; an empty password means "keep current".
  const rfSay = (t, bad) => { const e = $("#vdRfMsg"); e.textContent = t || ""; e.classList.toggle("bad-text", !!bad); };
  const rfBusy = (on) => { $("#vdRfSave").disabled = on; $("#vdRfTest").disabled = on; };
  async function loadConn() {
    const r = await getJson("/api/videos/settings").catch(() => null); if (!r?.reelfast) return;
    if (document.activeElement !== $("#vdRfBase")) $("#vdRfBase").value = r.reelfast.base || "";
    $("#vdRfPass").placeholder = r.reelfast.has_password ? "•••••••• (set; leave empty to keep)" : "Not set";
  }
  async function saveConn() {
    rfBusy(true); rfSay("Saving…");
    const body = { reelfast_base: $("#vdRfBase").value.trim() }, pw = $("#vdRfPass").value;
    if (pw) body.reelfast_password = pw;
    const r = await postJson("/api/videos/settings", body).catch(() => ({ error: "Lost connection to the app." }));
    rfBusy(false);
    if (r.error) return rfSay(r.error, true);
    $("#vdRfPass").value = ""; rfSay("Saved. The next video logs in again."); loadConn();
  }
  async function testConn() {
    rfBusy(true); rfSay("Testing…");
    const r = await postJson("/api/videos/reelfast-test", {}).catch(() => ({ ok: false, error: "Lost connection to the app." }));
    rfBusy(false); r.ok ? rfSay("Login OK.") : rfSay(r.error || "Login failed.", true);
  }
  $("#vdRfSave").addEventListener("click", saveConn);
  $("#vdRfTest").addEventListener("click", testConn);
  // wiring
  $("#vdFind").addEventListener("input", render);
  $("#vdFilter").addEventListener("change", () => { store.set("vdFilter", $("#vdFilter").value); render(); });
  $("#vdList").addEventListener("click", (e) => { const b = e.target.closest("[data-vd]"); if (b) { e.preventDefault(); act(b); } });
  $("#vdBrand").addEventListener("change", () => { store.set("vdBrand", brand()); forBrand = brand(); $("#vdCollection").innerHTML = ""; $("#vdNext").innerHTML = ""; scanSay(""); scanStatus(true); });
  $("#vdCollection").addEventListener("change", () => { store.set("vdCollection:" + brand(), $("#vdCollection").value); planSoon(); });
  $("#vdCount").addEventListener("input", planSoon);
  $("#vdScan").addEventListener("click", startScan);
  $("#vdLinksGo").addEventListener("click", createLinks);
  $("#vdStyle").addEventListener("change", () => store.set("vdStyle", $("#vdStyle").value));
  $("#vdCreate").addEventListener("click", createAuto);
  const saveSetting = (key, el) => el.addEventListener("change", async () => { const r = await postJson("/api/videos/settings", { [key]: Number(el.value) }).catch(() => ({ error: "Lost connection to the app." })); if (r.error) ctx.toast(r.error, "error"); else apply(r); });
  saveSetting("concurrency", $("#vdMax")); saveSetting("max_retries", $("#vdRetries")); saveSetting("stall_min", $("#vdStall"));
  { const c = $("#videoChip"); if (c) c.addEventListener("click", () => ctx.go()); }

  refresh().then(schedule);
  return {
    async load() { pageOn = true; await refresh(); fillForm(); loadConn(); render(); schedule(); if (brand() && forBrand !== brand()) { forBrand = brand(); scanStatus(true); } },
    leave() { pageOn = false; },
  };
};
