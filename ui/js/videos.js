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
  // a poll that carries items is data even when it also says Reelfast is unreachable (shown as the page message): the list must not freeze
  const apply = (r) => { if (r && (!r.error || Array.isArray(r.items))) { data = { ...data, ...r }; chip(); if (pageOn) render(); } return r; };
  // ---- header: brand + tabs ----
  const TABS = [["create", "Create videos", "Make new videos"], ["running", "Running", "Waiting and running"], ["review", "To review", "Done, no post yet"], ["approved", "Approved", "Done, with a post on the Posts page"], ["failed", "Failed", "Failed videos"], ["dropped", "Dropped", "Dropped, waiting to be restored or deleted"]];
  const stateOf = (it) => (it.dropped ? "dropped" : it.status === "queued" || it.status === "running" ? "running" : it.status === "failed" ? "failed" : it.post ? "approved" : "review");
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
    $("#vdCreatePane").hidden = tab !== "create"; $("#vdReview").hidden = tab === "create"; $("#vdFindBox").hidden = tab === "create"; $("#vdSortBox").hidden = tab === "create" || tab === "running" || tab === "dropped";
    const none = !headBrand; $("#vdHint").hidden = !none; $("#vdForm").disabled = none; $("#vdForm").hidden = none; $("#vdRight").hidden = none; $("#vdCreatePane").classList.toggle("no-brand", none);
  }
  let sortDir = store.get("vdSort") === "old" ? "old" : "new"; $("#vdSort").value = sortDir;
  $("#vdSort").addEventListener("change", () => { sortDir = $("#vdSort").value === "old" ? "old" : "new"; store.set("vdSort", sortDir); review.render(); });
  function setTab(t) { tab = t; store.set("vdTab", t); head(); if (t === "create") enterCreate(); else review.render(); }
  // the Voice select starts at the brand's default (Brand Edit > Voice); a change is for this run only
  // The style picker: which styles may be used (saved per brand on the server). All ticked by default; the last tick cannot be removed.
  let styleList = [], allowed = [], stylesFixed = false;
  async function loadStyles() {
    const id = headBrand, r = await getJson(`/api/videos/style-pref?brand=${encodeURIComponent(id)}`).catch(() => null);
    if (id !== headBrand || !r || r.error) return; styleList = arr(r.styles); allowed = arr(r.allowed); stylesFixed = !!r.fixed; drawStyles();
  }
  function drawStyles() {
    $("#vdStyles").hidden = stylesFixed; // fixed for every project: nothing of the picker is shown (the core card names the styles)
    $("#vdStylesSum").textContent = `Styles (${allowed.length} of ${styleList.length}${stylesFixed ? ", fixed" : ""})`;
    $("#vdStFixed").textContent = stylesFixed ? `Fixed for every project: ${styleList.filter((s) => allowed.includes(s.id)).map((s) => s.label).join(", ")} (change in config/video-auto-rules.json)` : "";
    $("#vdStAll").disabled = $("#vdStNone").disabled = stylesFixed;
    $("#vdStylesBox").innerHTML = styleList.map((s) => `<label class="vd-style-row"><input type="checkbox" value="${esc(s.id)}"${allowed.includes(s.id) ? " checked" : ""}${stylesFixed || (allowed.length === 1 && allowed.includes(s.id)) ? " disabled" : ""}><span><b>${esc(s.label)}</b>: <span class="meta">${esc(s.vi || s.en)}</span></span></label>`).join("");
  }
  async function saveStyles(list) {
    if (!list.length) return; const id = headBrand; allowed = list; drawStyles();
    const r = await postJson("/api/videos/style-pref", { brand: id, allowed: list }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) return ctx.toast(r.error, "error");
    planSoon(); // the Next tags and the notes follow the ticks
  }
  $("#vdStylesBox").addEventListener("change", (e) => { const c = e.target.closest("input[type=checkbox]"); if (!c || stylesFixed) return; const on = new Set(allowed); c.checked ? on.add(c.value) : on.delete(c.value); saveStyles(styleList.map((s) => s.id).filter((x) => on.has(x))); });
  $("#vdStAll").addEventListener("click", () => saveStyles(styleList.map((s) => s.id)));
  $("#vdStNone").addEventListener("click", () => saveStyles(allowed.slice(0, 1))); // none is not allowed: one stays
  // The notes core of the brand, shown once (read-only): the same composer with [product] placeholders.
  { const d = $("#vdCoreBox"); d.open = store.get("vdCore") !== "0"; d.addEventListener("toggle", () => store.set("vdCore", d.open ? "1" : "0")); } // open by default, remembered
  async function loadCore() {
    const id = headBrand, r = await getJson(`/api/videos/core?brand=${encodeURIComponent(id)}`).catch(() => null); if (id !== headBrand || !r || r.error) return;
    const name = ($("#vdBrand").selectedOptions[0]?.textContent || id).replace(/\s*\(\d+\)$/, "");
    if (r.mode === "reelfast_default") { // this brand keeps Reelfast's own output
      $("#vdCoreSum").textContent = "Notes core"; $("#vdCoreStyles").textContent = `${name}: Reelfast defaults, no notes sent (like RF-0087)`;
      $("#vdCoreParts").innerHTML = r.brand ? window.vdNotesRows(esc, [{ label: "Brand notes", text: r.brand }]) : ""; $("#vdCoreMeta").textContent = ""; return;
    }
    $("#vdCoreSum").textContent = `Notes core (shared by every product of ${name})`;
    $("#vdCoreStyles").textContent = `Styles${r.fixed ? " (fixed for every project)" : ""}: ${arr(r.tones).map((t) => t.label).join(", ")}`;
    const rows = arr(r.parts).concat(arr(r.tones).map((t) => ({ label: `Style tone: ${t.label}`, text: t.text })), [{ label: "Brand notes", text: r.brand || "none" }]);
    $("#vdCoreParts").innerHTML = window.vdNotesRows(esc, rows);
    $("#vdCoreMeta").textContent = `${r.chars} characters of core. Per product only the name, type, collection and style change.`;
  }
  function enterCreate() { if (headBrand && forBrand !== headBrand) { forBrand = headBrand; loadStyles(); loadCore(); scanStatus(true); } }
  async function refresh() { try { apply(await getJson("/api/videos/status")); } catch {} }
  // 20 s on any page for the chip, 8 s while the page is open.
  function schedule() { clearTimeout(timer); timer = setTimeout(async () => { await refresh(); schedule(); }, pageOn ? 8000 : 20000); }

  function fillForm() {
  }
  // Auto flow: the brand's website is scanned (all products, by collection); the tool picks the products with the fewest videos.
  let scanTimer = null, planTimer = null, planSeq = 0, forBrand = "";
  const brand = () => headBrand, count = () => Math.max(0, Math.floor(Number($("#vdCount").value)) || 0);
  const scanSay = (t, tip) => { const e = $("#vdScanMsg"); if (e) { e.textContent = t || ""; e.title = tip || ""; } };
  const dateText = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }); };
  const timeText = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
  // which standard the notes were built with (the template / rules file time) and when they were built
  const stdText = (i, short) => (!i || !i.std_at ? "" : short ? ` (standard updated ${dateText(i.std_at)} ${timeText(i.std_at)})` : `Notes built ${dateText(i.at)} ${timeText(i.at)} with the standard updated ${dateText(i.std_at)} ${timeText(i.std_at)} (config/video-notes-standard.json + video-auto-rules.json). Scan products rebuilds them.`);
  async function scanStatus(auto) {
    const id = brand(); if (!id) return;
    const r = await getJson(`/api/videos/scan-status?brand=${encodeURIComponent(id)}`).catch(() => null);
    if (id !== brand() || !r || r.error) return;
    const st = r.state || {};
    $("#vdScan").disabled = !!st.running;
    if (st.running) {
      scanSay(st.phase === "notes" ? "Building notes with the current standard…" : st.phase === "collections" ? `Scanning collections ${st.done}/${st.total} · ${st.products} products` : "Scanning products…");
      clearTimeout(scanTimer); scanTimer = setTimeout(() => scanStatus(false), 1500); return;
    }
    if (st.error) scanSay("Scan failed: " + st.error);
    else if (r.scan) { scanSay(`Scanned ${dateText(r.scan.updated)} · ${r.scan.products} products · ${r.scan.collections} collections${r.scan.notes_ready ? ` · notes ready${stdText(r.scan.notes_info, true)}` : ""}`, r.scan.notes_ready ? stdText(r.scan.notes_info) : ""); }
    if (r.scan) { await loadCollections(); return planNow(); }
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
  let prods = null, picks = [], shownProds = [], listSeq = 0, searchTimer = null;
  const listSay = (t) => { $("#vdProds").innerHTML = `<div class="meta vd-pempty">${esc(t)}</div>`; $("#vdProdT").textContent = "Products"; };
  // The list is paged (50 rows, more when the box is scrolled near its end); search / collection / How many reset it.
  const PAGE = 50; let moreObs = null, loadingMore = false;
  const pageUrl = (id, offset) => `/api/videos/product-list?brand=${encodeURIComponent(id)}&collection=${encodeURIComponent($("#vdCollection").value || "all")}&q=${encodeURIComponent($("#vdProdFind").value.trim())}&next=${count()}&offset=${offset}&limit=${PAGE}`;
  async function loadProducts() {
    const id = brand(); if (!id) return; const seq = ++listSeq;
    const r = await getJson(pageUrl(id, 0)).catch(() => null);
    if (id !== brand() || !r || seq !== listSeq) return;
    if (r.error) { prods = null; return listSay(r.error); }
    prods = { collections: r.collections, prefs: r.prefs || {}, total: r.total, products: arr(r.products) }; drawProducts();
  }
  async function loadMore() {
    const id = brand(); if (!prods || loadingMore || prods.products.length >= prods.total) return false; loadingMore = true; const seq = listSeq;
    const r = await getJson(pageUrl(id, prods.products.length)).catch(() => null);
    loadingMore = false; if (!r || r.error || seq !== listSeq || id !== brand() || !prods) return false;
    prods.products.push(...arr(r.products)); appendRows(); return true; // the SAME array grows, so an open preview can go on to the new rows
  }
  const VOICE_NAMES = { both: "Talking", voiceover: "Voiceover", none: "No voice" };
  const voiceName = (v) => VOICE_NAMES[v] || v;
  // a product with its own choice (set in its preview) shows it in the list, with a pencil
  const prefTag = (p) => { const f = prods?.prefs?.[p.url]; return f && (f.style || f.voice) ? `<span class="status-text" title="Your own choice for this product">${[f.style && esc(styleName(f.style)), f.voice && esc(voiceName(f.voice))].filter(Boolean).join(" · ")} ✎</span>` : ""; };
  const nextMap = () => { const next = new Map(); picks.forEach((p, i) => { const k = next.get(p.url) || { first: i, n: 0, notes: p.notes || "", rfAuto: !!p.rf_auto, style: p.style || "", voice: p.voice || "", own: p.own || {} }; k.n++; next.set(p.url, k); }); return next; };
  function rowHtml(p, i, next, cname) {
    const nx = next.get(p.url), cs = p.collections.map((h) => cname.get(h)).filter(Boolean);
    const tag = nx ? `<span class="status-text" data-state="info">Next${nx.n > 1 ? ` ×${nx.n}` : ""}${nx.rfAuto ? " · Reelfast auto" : nx.style ? ` · ${esc(styleName(nx.style))}` : ""}${nx.own.style || nx.own.voice ? " ✎" : ""}</span>` : p.busy ? `<span class="status-text" data-state="waiting">Making now</span>` : !p.available ? `<span class="status-text">Unavailable</span>` : p.skipped ? `<span class="status-text" data-state="waiting" title="Given up ${esc((p.skipped.at || "").slice(0, 10))}: not picked for 7 days. Clear it in the preview">Skipped: ${esc(p.skipped.reason || "failed")}</span>` : prefTag(p);
    return `<div class="vd-prod${nx ? " is-next" : ""}${p.available ? "" : " is-off"}" data-i="${i}"${nx && nx.notes ? ` title="${esc("Notes that will be sent: " + nx.notes)}"` : ""}><div class="vd-prod-t"><span title="${esc(p.title)}">${esc(p.title)}</span><span class="meta">${esc(cs[0] || "Uncollected")}${cs.length > 1 ? ` +${cs.length - 1}` : ""}</span></div><div class="vd-prod-n"><div class="meta">${p.videos} video${p.videos === 1 ? "" : "s"} so far</div>${tag}</div></div>`;
  }
  const moreRow = () => (prods && prods.products.length < prods.total ? `<div class="meta vd-pempty vd-pmore" id="vdProdMore">Loading…</div>` : "");
  function watchMore() { // a sentinel at the end of the loaded rows: when it scrolls into view the next page is fetched
    if (moreObs) moreObs.disconnect(); const el = $("#vdProdMore"); if (!el || !("IntersectionObserver" in window)) return;
    moreObs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); }, { root: $("#vdProds"), rootMargin: "200px" }); moreObs.observe(el);
  }
  function drawProducts() { // full re-draw of the LOADED rows only
    const box = $("#vdProds"); if (!prods) return;
    const next = nextMap(), cname = new Map(arr(prods.collections).map((c) => [c.handle, c.title]));
    shownProds = prods.products; $("#vdProdT").textContent = `Products (${prods.total})`;
    box.innerHTML = prods.products.map((p, i) => rowHtml(p, i, next, cname)).join("") + moreRow() || `<div class="meta vd-pempty">No products match.</div>`;
    watchMore();
  }
  function appendRows() { // only the new page is added to the DOM
    const box = $("#vdProds"), from = box.querySelectorAll(".vd-prod").length, next = nextMap(), cname = new Map(arr(prods.collections).map((c) => [c.handle, c.title]));
    $("#vdProdMore")?.remove(); box.insertAdjacentHTML("beforeend", prods.products.slice(from).map((p, k) => rowHtml(p, from + k, next, cname)).join("") + moreRow()); watchMore();
  }
  // Click a product: the shared preview panel. Left the image, right Product / Plan (Style + Voice of THIS product, Auto = suggested) / the notes sent, part by part.
  let pvCur = null, pvLast = null, pvHandle = null;
  function openProduct(i) {
    pvHandle = ctx.openPreviewPanel({
      title: (p) => esc(p.title), items: shownProds, index: i,
      renderMedia: (p) => `<div class="vd-pgal">${p.image ? `<img class="vd-pimg" id="vdPvImg" src="${esc(p.image)}" alt="${esc(p.title)}">` : `<div class="meta">No image in the scan.</div>`}<div class="vd-pthumbs" id="vdPvThumbs"></div></div>`,
      renderDetails: (p) => {
        pvCur = p; pvLast = null; setTimeout(() => pvLoad(p), 0); if (prods && shownProds.indexOf(p) >= shownProds.length - 3) loadMore().then((added) => { if (added) pvHandle?.redraw(); });
        const cs = arr(p.collections).map((h) => (arr(prods?.collections).find((c) => c.handle === h) || {}).title).filter(Boolean);
        return `<div class="vd-pv">
          <section class="vd-pv-s"><h4 class="vd-pv-h">Product</h4><div class="vd-pv-t">${esc(p.title)}</div><div class="vd-pv-m"><a href="${esc(p.url)}" target="_blank" rel="noopener">Open on the shop</a> · ${esc(cs.join(", ") || "Uncollected")}${p.available ? "" : " · unavailable"}</div></section>
          <section class="vd-pv-s"><h4 class="vd-pv-h">Plan</h4>
            <div class="vd-pv-grid"><label class="vd-pv-f"><span>Style</span><select class="select" id="vdPvStyle"></select></label><label class="vd-pv-f"><span>Voice</span><select class="select" id="vdPvVoice"></select></label></div>
            <div class="vd-pv-m" id="vdPvPlan"></div><div class="vd-pv-m" id="vdPvForced"></div><div class="vd-pv-acts"><button class="btn primary" type="button" data-vdmk="1">Make a video for this product</button><button class="btn" type="button" id="vdPvReset" hidden>Reset to auto</button></div></section>
          <section class="vd-pv-s"><h4 class="vd-pv-h">Notes sent to Reelfast <span class="vd-pv-m" id="vdPvCount"></span><button class="btn vd-copy" type="button" id="vdPvCopy" data-copy="">Copy</button></h4><div id="vdPvParts" class="vd-pv-parts"></div></section></div>`;
      },
      actions: "",
    });
  }
  async function pvLoad(p) {
    const own = { ...(prods?.prefs?.[p.url] || {}) }, pick = picks.find((x) => x.url === p.url), idx = picks.findIndex((x) => x.url === p.url);
    const fs_ = formStyleVal(), fv = formVoiceVal();
    const q = new URLSearchParams({ brand: brand(), url: p.url, style: fs_ || own.style || pick?.style || "", voice: fv || own.voice || "" });
    const r = await getJson(`/api/videos/preview?${q}`).catch(() => null);
    if (!r || r.error || pvCur !== p || !$("#vdPvParts")) return;
    pvLast = { ...r, voice_in: fv || own.voice || "", style_eff: r.style };
    const sSel = $("#vdPvStyle"), vSel = $("#vdPvVoice"), sug = (x) => (x ? styleName(x) : "rotation");
    sSel.innerHTML = `<option value="">Auto (suggested: ${esc(r.suggested_style ? sug(r.suggested_style) : pick?.style ? sug(pick.style) : "varied")})</option>` + arr(data.styles).filter(([v]) => v).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
    vSel.innerHTML = `<option value="">Auto (suggested: ${esc(voiceName(r.suggested_voice))})</option>` + Object.entries(VOICE_NAMES).map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
    sSel.value = fs_ || own.style || ""; vSel.value = fv || own.voice || ""; sSel.disabled = !!fs_; vSel.disabled = !!fv;
    $("#vdPvForced").textContent = own.style && allowed.length && !allowed.includes(own.style) ? "This style is not ticked in the Styles picker; your choice for this product still applies." : "";
    $("#vdPvPlan").textContent = `${p.videos} video${p.videos === 1 ? "" : "s"} so far${idx >= 0 ? ` · Next in queue #${idx + 1}` : ""}`;
    const sk = own.skip || p.skipped; if (sk) $("#vdPvPlan").insertAdjacentHTML("beforeend", ` · Skipped: ${esc(sk.reason || "failed")} (${esc((sk.at || "").slice(0, 10))}) <button class="btn" type="button" data-vdunskip="1" title="Let the picker choose this product again">Clear skip</button>`);
    $("#vdPvReset").hidden = !(own.style || own.voice);
    $("#vdPvCount").textContent = `${r.notes.length} characters`;
    $("#vdPvParts").innerHTML = window.vdNotesRows(esc, r.parts); $("#vdPvCopy").dataset.copy = r.notes;
    const th = $("#vdPvThumbs"); th.innerHTML = arr(r.images).length > 1 ? r.images.map((u) => `<button type="button" class="vd-pth" data-src="${esc(u)}"><img src="${esc(u)}" alt=""></button>`).join("") : "";
  }
  // Style and Voice are automatic (scan rules + the product's own choice in its preview): the form has no such fields any more
  const formStyleVal = () => "", formVoiceVal = () => "";
  async function pvSave(patch) {
    const p = pvCur; if (!p) return;
    const r = await postJson("/api/videos/product-pref", { brand: brand(), url: p.url, ...patch }).catch(() => ({ error: "Lost connection to the app." }));
    if (r.error) return ctx.toast(r.error, "error");
    prods.prefs = prods.prefs || {}; if (r.pref && Object.keys(r.pref).length) prods.prefs[p.url] = r.pref; else delete prods.prefs[p.url]; p.skipped = r.pref?.skip || null;
    await pvLoad(p); drawProducts(); planSoon();
  }
  document.addEventListener("change", (e) => { if (e.target.id === "vdPvStyle") pvSave({ style: e.target.value }); else if (e.target.id === "vdPvVoice") pvSave({ voice: e.target.value }); });
  document.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest("#vdPvReset")) return pvSave({ reset: true });
    if (t.closest("[data-vdunskip]")) return pvSave({ skip: null });
    const rs = t.closest("[data-vdresume]"); if (rs) { postJson("/api/videos/resume", { brand: rs.dataset.vdresume }).then((r) => { if (r.error) ctx.toast(r.error, "error"); else apply(r); }).catch(() => {}); return; }
    const th = t.closest(".vd-pth"); if (th) { const im = $("#vdPvImg"); if (im) im.src = th.dataset.src; return; }
    if (t.closest("[data-vdmk]") && pvCur && pvLast) create("/api/videos/create", { brand: brand(), items: [{ url: pvCur.url, title: pvCur.title, style: pvLast.style, voice: pvLast.voice_in }] });
  });
  $("#vdProds").addEventListener("click", (e) => { const r = e.target.closest(".vd-prod"); if (r && r.dataset.i !== "") openProduct(Number(r.dataset.i)); });
  const planSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(planNow, 400); };
  async function planNow() {
    const id = brand(), n = count(), seq = ++planSeq; if (!id) return;
    $("#vdCreateT").textContent = n > 1 ? `Create ${n} videos` : "Create video";
    if (!n) { picks = []; $("#vdNextT").textContent = ""; loadProducts(); return; }
    const r = await getJson(`/api/videos/plan?brand=${encodeURIComponent(id)}&collection=${encodeURIComponent($("#vdCollection").value || "all")}&count=${n}`).catch(() => null);
    if (seq !== planSeq || !r) return;
    if (r.error) { picks = []; $("#vdNextT").textContent = ""; return loadProducts(); }
    picks = arr(r.picks); const nn = picks.length;
    $("#vdNextT").textContent = nn ? `Next up: ${nn} video${nn > 1 ? "s" : ""}, fewest videos first${r.library_ok === false ? " · library not reachable" : ""}` : "";
    loadProducts();
  }

  async function create(path, payload, ok) {
    if (busy) return;
    busy = true; $("#vdCreate").disabled = true; say("Creating…");
    const r = await postJson(path, payload).catch(() => ({ error: "Lost connection to the app." }));
    busy = false; $("#vdCreate").disabled = false; say("");
    if (r.error) return ctx.toast(r.error, "error");
    ok?.(); apply(r); planNow(); loadCollections();
    ctx.toast(`${r.count} video${r.count > 1 ? "s" : ""} started (about 12 minutes each).`, "ok");
  }
  const createAuto = () => { const n = count(); if (!n) return ctx.toast("Enter how many videos (1 or more).", "error"); create("/api/videos/auto", { brand: brand(), collection: $("#vdCollection").value || "all", count: n }); };

  const styleName = (v) => (arr(data.styles).find(([k]) => k === v) || ["", v || "Auto"])[1];
  // The review area (tiles, filters, keyboard, large preview) is ui/js/videos-review.js.
  const review = window.createVideosReview({ esc, icon, ask: ctx.ask, toast: ctx.toast, postJson, view: () => ({ state: tab, brand: headBrand, sort: sortDir }), stateOf, active: () => tab !== "create", openPreviewPanel: ctx.openPreviewPanel, previewOpen: ctx.previewOpen, openPost: ctx.openPost, getData: () => data, styleName, apply: (r) => apply(r) });
  function render() {
    head();
    if (tab !== "create") review.render();
    say(data.error ? data.error : "");
    paintLimits(); paintStuck();
  }
  // Stuck Muse account warning (src/video-worker.mjs stuckAccounts): shown on every tab until the mark clears.
  function paintStuck() {
    const el = $("#vdStuck"); if (!el) return; const st = arr(data.stuck);
    const hm = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    const paused = arr(data.paused).map((p) => `${esc(p.reason || "Replacements paused")} for ${esc(p.brand)}${p.last_error ? `, last error: ${esc(String(p.last_error).slice(0, 160))}` : ""}; replacements paused. <button class="btn" type="button" data-vdresume="${esc(p.brand)}">Resume</button>`);
    const html = [...paused, ...st.map((s) => `Muse account ${esc(s.account)} stuck since ${esc(hm(s.since))} (${esc(arr(s.rf_ids).join(", "))}): reset it in <a href="${esc(data.accounts_url || "#")}" target="_blank" rel="noopener">Reelfast (Muse accounts)</a>, then Retry.`)].join("<br>");
    if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
    el.hidden = !html;
    const bt = $("#vdBatch"); if (bt) { const open = arr(data.batches).filter((b) => !b.closed || b.done < b.target); const t = open.map((b) => `Batch ${b.brand}: ${b.done}/${b.target} done${b.running ? ` · ${b.running} running` : ""}${b.queued ? ` · ${b.queued} queued` : ""}${b.replaced ? ` · ${b.replaced} replaced` : ""}${b.note ? ` · ${b.note}` : ""}`).join("  |  "); bt.textContent = t; bt.hidden = !t || !(tab === "create" || tab === "running"); }
  }
  function paintLimits() { // never overwrites a field while it is being edited
    if (document.activeElement !== $("#vdPauseAfter") && data.pause_after !== undefined) $("#vdPauseAfter").value = data.pause_after;
    if (document.activeElement !== $("#vdStall") && data.stall_min !== undefined) $("#vdStall").value = data.stall_min;
    paintPolicy(data.policy);
  }
  // The read-only standard "What happens on each error" (POLICY from src/video-worker.mjs).
  function paintPolicy(policy) { const pol = $("#vdPolicy"); if (pol && Array.isArray(policy) && !pol.dataset.done) { pol.dataset.done = "1"; pol.querySelector("tbody").innerHTML = policy.map((p) => `<tr><td>${esc(p.error)}</td><td>${esc(p.action)}</td></tr>`).join(""); } }

  // Reelfast connection: Save and Test login are separate; an empty password means "keep current".
  const rfSay = (t, bad) => { const e = $("#vdRfMsg"); e.textContent = t || ""; e.classList.toggle("bad-text", !!bad); };
  const rfBusy = (on) => { $("#vdRfSave").disabled = on; $("#vdRfTest").disabled = on; };
  async function loadConn() {
    const r = await getJson("/api/videos/settings").catch(() => null); paintPolicy(r?.policy); if (!r?.reelfast) return;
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
  $("#vdCollection").addEventListener("change", () => { store.set("vdCollection:" + brand(), $("#vdCollection").value); loadProducts(); planSoon(); });
  $("#vdProdFind").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadProducts, 250); });
  $("#vdCount").addEventListener("input", planSoon);
  $("#vdScan").addEventListener("click", startScan);
  $("#vdCreate").addEventListener("click", createAuto);
  const saveSetting = (key, el) => el.addEventListener("change", async () => { const r = await postJson("/api/videos/settings", { [key]: Number(el.value) }).catch(() => ({ error: "Lost connection to the app." })); if (r.error) ctx.toast(r.error, "error"); else apply(r); });
  saveSetting("pause_after", $("#vdPauseAfter")); saveSetting("stall_min", $("#vdStall"));
  { const c = $("#videoChip"); if (c) c.addEventListener("click", () => { tab = "running"; store.set("vdTab", tab); ctx.go(); if (pageOn) render(); }); }

  refresh().then(schedule);
  return {
    // Settings page > Videos card (Threads, Auto retries, Stuck after, Reelfast connection)
    async loadSettings() { await refresh(); paintLimits(); loadConn(); },
    async load() { pageOn = true; await refresh(); fillForm(); render(); schedule(); if (tab === "create") enterCreate(); },
    leave() { pageOn = false; },
  };
};
