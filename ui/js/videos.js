// The Videos page (Reelfast product videos) and its header chip. Everything goes through /api/videos/* (src/video-routes.mjs).
// Not a Run: no run lock. window.createVideosPage({ esc, getJson, postJson, icon, toast, ask, openPreviewPanel, previewOpen, store, az, go, openPost }) -> { load, leave }.
// Header = Posts-style toolbar: Brand select + Show tabs (Create videos | Running | To review | Approved | Failed) + count text; the tab state lives here.
// The review tiles live in ui/js/videos-review.js (loaded before this file).
window.createVideosPage = function (ctx) {
  const { esc, getJson, postJson, store, az } = ctx;
  const icon = ctx.icon || (() => "");
  const $ = (s, el = document) => el.querySelector(s);
  const arr = (x) => (Array.isArray(x) ? x : []);
  let data = { items: [], brands: [], styles: [], concurrency: 3, running: 0, queued: 0 };
  let timer = null, busy = false, pageOn = false;
  const say = (t) => { const e = $("#vdMsg"); if (e) e.textContent = t || ""; };
  
  // Header chip: "Videos · N running", on every page, only while something runs or waits.
  function chip() {
    const c = $("#videoChip"); if (!c) return;
    const n = data.running + data.queued;
    c.hidden = !n;
    $(".run-chip-t", c).textContent = `Videos · ${data.running} running${data.queued ? ` · ${data.queued} waiting` : ""}`;
  }
  const apply = (r) => { if (r && !r.error) { data = { ...data, ...r }; chip(); if (pageOn) render(); } return r; };
  // ---- header: brand + tabs ----
  const TABS = [["create", "Create videos", "Make new videos"], ["running", "Running", "Waiting and running"], ["review", "To review", "Done, no post yet"], ["approved", "Approved", "Done, with a post on the Posts page"], ["failed", "Failed", "Failed videos"]];
  const stateOf = (it) => (it.status === "queued" || it.status === "running" ? "running" : it.status === "failed" ? "failed" : it.post ? "approved" : "review");
  let tab = store.get("vdTab"), headBrand = store.get("vdBrand");
  const items = () => arr(data.items);
  const inState = (id, st) => items().filter((it) => (!id || it.brand === id) && stateOf(it) === st).length;
  function head() {
    const brands = az(data.brands, (x) => x.name), bs = $("#vdBrand");
    if (!brands.some((b) => b.id === headBrand)) headBrand = "";
    if (!TABS.some(([k]) => k === tab)) tab = inState(headBrand, "review") || inState("", "review") ? "review" : "create";
    const n = (id) => (tab === "create" ? items().filter((it) => !id || it.brand === id).length : inState(id, tab));
    const bsig = brands.map((b) => `${b.id}:${n(b.id)}`).join("|") + `|${n("")}|${tab === "create"}`;
    if (bs.dataset.sig !== bsig) { bs.dataset.sig = bsig; bs.innerHTML = `<option value="">All (${n("")})</option>` + brands.map((b) => `<option value="${esc(b.id)}">${esc(b.name)} (${n(b.id)})</option>`).join(""); }
    bs.value = headBrand;
    const cnt = (k) => (k === "create" ? "" : ` (${inState(headBrand, k)})`);
    const seg = $("#vdState"), sig = TABS.map(([k]) => `${k}:${cnt(k)}:${k === tab}`).join("|");
    if (seg.dataset.sig !== sig) { seg.dataset.sig = sig; seg.innerHTML = TABS.map(([k, t, tp]) => `<button type="button" data-state="${k}" aria-pressed="${k === tab}" title="${esc(tp)}">${esc(t + cnt(k))}</button>`).join(""); }
    const run = data.running + data.queued;
    $("#vdTotal").textContent = run ? `${data.running} running${data.queued ? ` · ${data.queued} waiting` : ""}` : "";
    $("#vdCreatePane").hidden = tab !== "create"; $("#vdReview").hidden = tab === "create"; $("#vdFindBox").hidden = tab === "create";
    const none = !headBrand; $("#vdHint").hidden = !none; $("#vdForm").disabled = none; $("#vdForm").hidden = none; $("#vdRight").hidden = none; $("#vdCreatePane").classList.toggle("no-brand", none);
  }
  function setTab(t) { tab = t; store.set("vdTab", t); head(); if (t === "create") enterCreate(); else review.render(); }
  // the Voice select starts at the brand's default (Brand Edit > Voice); a change is for this run only
  async function voiceDefault() { const id = headBrand, r = await getJson(`/api/videos/notes?brand=${encodeURIComponent(id)}`).catch(() => null); if (id === headBrand && r && r.notes) { $("#vdVoice").value = r.notes.voice || "both"; planSoon(); } }
  function enterCreate() { if (headBrand && forBrand !== headBrand) { forBrand = headBrand; voiceDefault(); scanStatus(true); } }
  async function refresh() { try { apply(await getJson("/api/videos/status")); } catch {} }
  // 20 s on any page for the chip, 8 s while the page is open.
  function schedule() { clearTimeout(timer); timer = setTimeout(async () => { await refresh(); schedule(); }, pageOn ? 8000 : 20000); }

  function fillForm() {
    const s = $("#vdStyle"), sc = s.value || store.get("vdStyle");
    s.innerHTML = arr(data.styles).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(""); s.value = [...s.options].some((o) => o.value === sc) ? sc : "";
    if (document.activeElement !== $("#vdMax")) $("#vdMax").value = data.concurrency;
  }
  // Auto flow: the brand's website is scanned (all products, by collection); the tool picks the products with the fewest videos.
  let scanTimer = null, planTimer = null, planSeq = 0, forBrand = "";
  const brand = () => headBrand, count = () => Math.max(0, Math.floor(Number($("#vdCount").value)) || 0);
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
    else if (r.scan) { scanSay(`Scanned ${dateText(r.scan.updated)} · ${r.scan.products} products · ${r.scan.collections} collections${r.scan.notes_ready ? " · notes ready" : ""}`); }
    if (r.scan) { await loadCollections(); await loadProducts(); return planNow(); }
    if (auto && !st.error) return startScan();
    prods = null; listSay("This brand has not been scanned yet. Press Scan products.");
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
  // ---- right column: every scanned product of the brand, the next picks highlighted ----
  let prods = null, picks = [], shownProds = [];
  const listSay = (t) => { $("#vdProds").innerHTML = `<div class="meta vd-pempty">${esc(t)}</div>`; $("#vdProdT").textContent = "Products"; };
  async function loadProducts() {
    const id = brand(); if (!id) return;
    const r = await getJson(`/api/videos/product-list?brand=${encodeURIComponent(id)}`).catch(() => null);
    if (id !== brand() || !r) return;
    if (r.error) { prods = null; return listSay(r.error); }
    prods = r; drawProducts();
  }
  function drawProducts() {
    const box = $("#vdProds"); if (!prods) return;
    const col = $("#vdCollection").value || "all", q = $("#vdProdFind").value.trim().toLowerCase(), cname = new Map(arr(prods.collections).map((c) => [c.handle, c.title]));
    const next = new Map(); picks.forEach((p, i) => { const k = next.get(p.url) || { first: i, n: 0, notes: p.notes || "", style: p.style || "" }; k.n++; next.set(p.url, k); });
    const list = arr(prods.products).filter((p) => (col === "all" || p.collections.includes(col)) && (!q || p.title.toLowerCase().includes(q)));
    list.sort((a, b) => (next.has(b.url) - next.has(a.url)) || (next.has(a.url) ? next.get(a.url).first - next.get(b.url).first : 0));
    shownProds = list; $("#vdProdT").textContent = `Products (${list.length})`;
    box.innerHTML = list.map((p) => { const nx = next.get(p.url), cs = p.collections.map((h) => cname.get(h)).filter(Boolean), tag = nx ? `<span class="status-text" data-state="info">Next${nx.n > 1 ? ` ×${nx.n}` : ""}${nx.style ? ` · ${esc(styleName(nx.style))}` : ""}</span>` : p.busy ? `<span class="status-text" data-state="waiting">Making now</span>` : !p.available ? `<span class="status-text">Unavailable</span>` : ""; return `<div class="vd-prod${nx ? " is-next" : ""}${p.available ? "" : " is-off"}" data-i="${list.indexOf(p)}"${nx && nx.notes ? ` title="${esc("Notes that will be sent: " + nx.notes)}"` : ""}><div class="vd-prod-t"><span title="${esc(p.title)}">${esc(p.title)}</span><span class="meta">${esc(cs[0] || "Uncollected")}${cs.length > 1 ? ` +${cs.length - 1}` : ""}</span></div><div class="vd-prod-n"><div class="meta">${p.videos} video${p.videos === 1 ? "" : "s"} so far</div>${tag}</div></div>`; }).join("") || `<div class="meta vd-pempty">No products match.</div>`;
  }
  // Click a product: the shared preview panel with its image, collections, link, videos so far, the style + voice it gets and the exact notes (read-only).
  function openProduct(i) {
    const pick = (p) => picks.find((x) => x.url === p.url), chosen = () => $("#vdStyle").value;
    const styleOf = (p) => (chosen() ? chosen() : pick(p)?.style || "");
    const handle = ctx.openPreviewPanel({
      title: (p) => esc(p.title), items: shownProds, index: i,
      renderMedia: (p) => (p.image ? `<img class="vd-pimg" src="${esc(p.image)}" alt="${esc(p.title)}">` : `<div class="meta">No image in the scan.</div>`),
      renderDetails: (p) => {
        const st = styleOf(p), voice = $("#vdVoice").selectedOptions[0]?.textContent || "", cs = arr(p.collections).map((h) => (arr(prods?.collections).find((c) => c.handle === h) || {}).title).filter(Boolean);
        const q = new URLSearchParams({ brand: brand(), url: p.url, voice: $("#vdVoice").value, style: st });
        getJson(`/api/videos/preview?${q}`).then((r) => { const t = document.querySelector(`.preview-panel #vdPvNotes[data-url="${CSS.escape(p.url)}"]`); if (t && r && !r.error) { t.value = r.notes; $("#vdPvCount").textContent = `${r.notes.length} characters`; } }).catch(() => {});
        return `<div class="vd-det"><div class="meta">${esc(cs.join(", ") || "Uncollected")} · ${p.videos} video${p.videos === 1 ? "" : "s"} so far${p.available ? "" : " · unavailable"}</div>
          <div class="meta"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a></div>
          <div class="meta">Style: <b>${esc(st ? styleName(st) : "Auto (varied): one of the styles, assigned when queued")}</b> · Voice: <b>${esc(voice)}</b></div>
          <label class="label" for="vdPvNotes">Notes that will be sent <span class="meta" id="vdPvCount"></span></label>
          <textarea class="textarea vd-pvnotes" id="vdPvNotes" data-url="${esc(p.url)}" rows="14" readonly></textarea></div>`;
      },
      actions: "",
    });
    return handle;
  }
  $("#vdProds").addEventListener("click", (e) => { const r = e.target.closest(".vd-prod"); if (r && r.dataset.i !== "") openProduct(Number(r.dataset.i)); });
  const planSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(planNow, 400); };
  async function planNow() {
    const id = brand(), n = count(), seq = ++planSeq; if (!id) return;
    $("#vdCreateT").textContent = n > 1 ? `Create ${n} videos` : "Create video";
    if (!n) { picks = []; $("#vdNextT").textContent = ""; drawProducts(); return; }
    const r = await getJson(`/api/videos/plan?brand=${encodeURIComponent(id)}&collection=${encodeURIComponent($("#vdCollection").value || "all")}&count=${n}&voice=${encodeURIComponent($("#vdVoice").value)}&style=${encodeURIComponent($("#vdStyle").value)}`).catch(() => null);
    if (seq !== planSeq || !r) return;
    if (r.error) { picks = []; $("#vdNextT").textContent = ""; return drawProducts(); }
    picks = arr(r.picks); const nn = picks.length;
    $("#vdNextT").textContent = nn ? `Next up: ${nn} video${nn > 1 ? "s" : ""}, fewest videos first${r.library_ok === false ? " · library not reachable" : ""}` : "";
    drawProducts();
  }

  async function create(path, payload, ok) {
    if (busy) return;
    busy = true; $("#vdCreate").disabled = true; say("Creating…");
    const r = await postJson(path, payload).catch(() => ({ error: "Lost connection to the app." }));
    busy = false; $("#vdCreate").disabled = false; say("");
    if (r.error) return ctx.toast(r.error, "error");
    ok?.(); apply(r); planNow(); loadCollections(); loadProducts();
    ctx.toast(`${r.count} video${r.count > 1 ? "s" : ""} started (about 12 minutes each).`, "ok");
  }
  const createAuto = () => { const n = count(); if (!n) return ctx.toast("Enter how many videos (1 or more).", "error"); create("/api/videos/auto", { brand: brand(), collection: $("#vdCollection").value || "all", count: n, style: $("#vdStyle").value, voice: $("#vdVoice").value }); };

  const styleName = (v) => (arr(data.styles).find(([k]) => k === v) || ["", v || "Auto"])[1];
  // The review area (tiles, filters, keyboard, large preview) is ui/js/videos-review.js.
  const review = window.createVideosReview({ esc, icon, ask: ctx.ask, toast: ctx.toast, postJson, view: () => ({ state: tab, brand: headBrand }), stateOf, active: () => tab !== "create", openPreviewPanel: ctx.openPreviewPanel, previewOpen: ctx.previewOpen, openPost: ctx.openPost, getData: () => data, styleName, apply: (r) => apply(r) });
  function render() {
    head();
    if (tab !== "create") review.render();
    say(data.error ? data.error : "");
    paintLimits();
  }
  function paintLimits() { // never overwrites a field while it is being edited
    if (document.activeElement !== $("#vdMax")) $("#vdMax").value = data.concurrency;
    if (document.activeElement !== $("#vdRetries") && data.max_retries !== undefined) $("#vdRetries").value = data.max_retries;
    if (document.activeElement !== $("#vdStall") && data.stall_min !== undefined) $("#vdStall").value = data.stall_min;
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
  $("#vdBrand").addEventListener("change", () => { headBrand = $("#vdBrand").value; store.set("vdBrand", headBrand); forBrand = ""; $("#vdCollection").innerHTML = ""; prods = null; picks = []; $("#vdProds").innerHTML = ""; $("#vdNextT").textContent = ""; scanSay(""); head(); if (tab === "create") enterCreate(); else review.render(); });
  $("#vdState").addEventListener("click", (e) => { const b = e.target.closest("button[data-state]"); if (b && b.dataset.state !== tab) setTab(b.dataset.state); });
  $("#vdFind").addEventListener("input", () => review.render());
  $("#vdCollection").addEventListener("change", () => { store.set("vdCollection:" + brand(), $("#vdCollection").value); drawProducts(); planSoon(); });
  $("#vdProdFind").addEventListener("input", drawProducts);
  $("#vdCount").addEventListener("input", planSoon); $("#vdVoice").addEventListener("change", planSoon); $("#vdStyle").addEventListener("change", planSoon);
  $("#vdScan").addEventListener("click", startScan);
  $("#vdStyle").addEventListener("change", () => store.set("vdStyle", $("#vdStyle").value));
  $("#vdCreate").addEventListener("click", createAuto);
  const saveSetting = (key, el) => el.addEventListener("change", async () => { const r = await postJson("/api/videos/settings", { [key]: Number(el.value) }).catch(() => ({ error: "Lost connection to the app." })); if (r.error) ctx.toast(r.error, "error"); else apply(r); });
  saveSetting("concurrency", $("#vdMax")); saveSetting("max_retries", $("#vdRetries")); saveSetting("stall_min", $("#vdStall"));
  { const c = $("#videoChip"); if (c) c.addEventListener("click", () => { tab = "running"; store.set("vdTab", tab); ctx.go(); if (pageOn) render(); }); }

  refresh().then(schedule);
  return {
    // Settings page > Videos card (At once, Auto retries, Stuck after, Reelfast connection)
    async loadSettings() { await refresh(); paintLimits(); loadConn(); },
    async load() { pageOn = true; await refresh(); fillForm(); render(); schedule(); if (tab === "create") enterCreate(); },
    leave() { pageOn = false; },
  };
};
