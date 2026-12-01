// "Scan latest": the Skill block of a brand (Overview card and the brand's page), View, the readable diff, Accept / Discard, Add brand.
// Buttons only: no prompt text. Everything goes through /api/skill/* (src/skill-routes.mjs). Created by the page: window.createSkillScan({ esc, getJson, postJson, icon, openView, closeView }).
window.createSkillScan = function (ctx) {
  const { esc, getJson, postJson } = ctx;
  const openView = (o) => ctx.openView(o), closeView = () => ctx.closeView(); // the shared large overlay of the page
  const icon = ctx.icon || (() => "");
  const arr = (x) => (Array.isArray(x) ? x : []);
  let status = { brands: {}, busy: false, current: null };
  let timer = null, lastSig = "";
  const listeners = new Set();
  const ALL_PARTS = ["products", "store", "voice"]; // Scan latest always scans everything
  const PART_TEXT = { products: "Products", store: "Store info", voice: "Brand voice" };
  const STATE = { ready: ["ok", "dot-green", "Ready"], outdated: ["waiting", "dot-amber", ""], missing: ["error", "dot-red", "Missing"], draft: ["waiting", "dot-amber", "Draft waiting"] };

  const ago = (iso) => {
    if (!iso) return "never scanned";
    const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (m < 2) return "just now";
    if (m < 90) return m + " min ago";
    const h = Math.round(m / 60); if (h < 36) return h + " h ago";
    return Math.round(h / 24) + " days ago";
  };
  const phaseText = (c) => (c?.phase === "writing" ? "Writing the draft (the agent reads the pages and updates the files)…" : c?.phase === "products" ? "Products refreshed, next step…" : "Crawling the website (a few pages, one at a time)…");

  async function load() {
    const r = await getJson("/api/skill/status").catch(() => null);
    if (r && !r.error) { const sig = JSON.stringify(r); if (sig === lastSig) return status; lastSig = sig; status = r; }
    listeners.forEach((f) => { try { f(status); } catch {} });
    return status;
  }
  // Polls every 2 s while a scan runs (crawling or waiting for the agent), then once more, then stops.
  function poll() {
    if (timer) return;
    const tick = async () => { timer = null; const s = await load(); if (s.busy) timer = setTimeout(tick, 2000); };
    timer = setTimeout(tick, 1500);
  }
  const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

  // The block as HTML. s = the skill (brand) object of /api/brands; used inside a <dl> as dt/dd on the card, or alone on the brand page (wrap = true).
  function block(id, { wrap = false } = {}) {
    const b = status.brands?.[id];
    // Brand page (wrap): the box alone. Overview card: the box sits after the rows, anchored to the card bottom.
    return `<div class="skill-box${wrap ? "" : " skill-foot"}" data-skill="${esc(id)}"${wrap ? " data-page" : ""}>${boxInner(id, b, wrap)}</div>`;
  }
  function boxInner(id, b, page = false) {
    if (!b) return `<span class="muted">No skill status yet</span>`;
    const [state, dot, text] = STATE[b.status] || STATE.ready;
    const label = b.status === "outdated" ? b.label : text;
    const cur = status.current && status.current.id === id ? status.current : null;
    const other = status.busy && !cur;
    const draft = b.draft;
    const last = b.last_scan ? `scanned ${ago(b.last_scan)}` : "never scanned";
    const dis = cur || other ? " disabled" : "";
    // One row: chip, last scan, Scan latest, View (icon); Changes / Accept / Discard only while a draft waits.
    return `<div class="skill-line">${page ? "" : `<span class="skill-lab">Skill</span>`}<span class="status-text" data-state="${state}"><span class="dot ${dot}" aria-hidden="true"></span>${esc(label)}</span><span class="meta">${esc(last)}</span>
      <span class="skill-acts">
        <button class="btn" type="button" data-variant="soft" data-sk-scan title="Scans everything (products, store info, brand voice) from the brand's own website. Products update at once; text changes wait for Accept"${dis}>${icon("refresh", "ico")}<span>Scan latest</span></button>
        ${draft ? `<button class="btn" type="button" data-variant="outline" data-sk-diff>Changes</button><button class="btn primary" type="button" data-sk-accept${cur ? " disabled" : ""}>Accept</button><button class="btn" type="button" data-variant="outline" data-sk-discard${cur ? " disabled" : ""}>Discard</button>` : ""}
        <button class="btn" type="button" data-variant="ghost" data-size="icon" data-sk-view title="View the brief and the rules (read only)" aria-label="View the brief and the rules">${icon("eye", "ico")}</button>
        ${page ? "" : `<button class="btn" type="button" data-edit="${esc(id)}">Edit</button>`}
      </span></div>
      ${b.website ? (page ? `<div class="skill-site meta">${esc(b.website)}</div>` : "") : `<div class="skill-site"><input class="skill-site-in" type="url" data-sk-site placeholder="Website, https://example.com" aria-label="Website" title="Metricool has no website for this brand: type it once"><button class="btn" type="button" data-sk-save-site>Save</button></div>`}
      ${page && b.problems?.length ? `<ul class="missing flush skill-problems">${b.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${b.last_error ? `<div class="skill-err bad-text">Last scan failed: ${esc(b.last_error)}</div>` : ""}
      ${draft ? `<div class="skill-draft meta">Draft from ${esc(ago(draft.created))}: ${draft.files.map((f) => `${esc(f.file)} <span class="add-text">+${f.added}</span> <span class="del-text">−${f.removed}</span>`).join(" · ")}</div>` : ""}
      <div class="skill-progress meta" role="status"${cur ? "" : " hidden"}>${cur ? esc(phaseText(cur)) : ""}</div>`;
  }

  // ----- rendering of View and diff -----
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  function md(text) {
    const out = []; let list = false;
    for (const raw of String(text || "").split(/\r?\n/)) {
      const l = raw.trimEnd(), li = /^\s*[-*]\s+(.*)$/.exec(l), h = /^(#{1,4})\s+(.*)$/.exec(l);
      if (li) { if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
      if (list) { out.push("</ul>"); list = false; }
      if (h) out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`);
      else if (/^<!--/.test(l)) continue;
      else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
    }
    if (list) out.push("</ul>");
    return out.join("");
  }
  const viewBody = (v) => `<details open><summary>Brief (brief.md)</summary><div class="md">${md(v.brief)}</div></details>
    <details><summary>Rules${v.rules.length ? ` (${v.rules.length})` : ""}</summary>${v.rules.map((r) => `<div class="md"><div class="meta">${esc(r.name)}</div>${/.json$/i.test(r.name) ? `<pre>${esc(r.text)}</pre>` : md(r.text) || '<p class="muted">(empty)</p>'}</div>`).join("") || '<p class="muted">No rules files.</p>'}</details>
    <details><summary>Context (context.md)</summary><div class="md">${md(v.context)}</div></details>`;
  const openSkillView = (v) => openView({ title: `Skill · ${esc(v.id)} <span class="meta">read only</span>`, details: viewBody(v) });

  // Diff of one file: side by side (before | after, a line pair per row) or unified; both line-number gutters; hunks split by a "…" row.
  const lineNo = (n) => `<span class="df-n">${n == null ? "" : n}</span>`;
  const cell = (x, cls) => `<span class="df-t ${cls}">${x ? esc(x.s) || " " : ""}</span>`;
  function sideRows(lines) { // runs of - and + are paired line by line
    const rows = []; let del = [], add = [];
    const flush = () => { for (let i = 0; i < Math.max(del.length, add.length); i++) rows.push(`<div class="df-row">${lineNo(del[i]?.a)}${cell(del[i], del[i] ? "del" : "none")}${lineNo(add[i]?.b)}${cell(add[i], add[i] ? "add" : "none")}</div>`); del = []; add = []; };
    for (const x of lines) { if (x.t === "-") del.push(x); else if (x.t === "+") add.push(x); else { flush(); rows.push(`<div class="df-row">${lineNo(x.a)}${cell(x, "")}${lineNo(x.b)}${cell(x, "")}</div>`); } }
    flush(); return rows.join("");
  }
  const uniRows = (lines) => lines.map((x) => `<div class="df-row uni">${lineNo(x.a)}${lineNo(x.b)}${cell(x, x.t === "+" ? "add" : x.t === "-" ? "del" : "")}</div>`).join("");
  const diffFile = (f, uni) => `<section class="df"><div class="df-head"><strong>${esc(f.file)}</strong> <span class="add-text">+${f.added}</span> <span class="del-text">−${f.removed}</span> <span class="meta">${esc(f.status)}</span></div>
    <div class="df-body">${arr(f.hunks).map((h) => (uni ? uniRows(h.lines) : sideRows(h.lines))).join('<div class="df-gap">…</div>') || '<div class="df-gap">No line changes.</div>'}</div></section>`;
  function openDiff(id, d) {
    if (!d) { openView({ title: "Changes", details: `<div class="meta">No draft.</div>` }); return; }
    let uni = window.innerWidth < 1024, busy = false;
    const draw = (msg = "") => {
      const notes = arr(d.diff?.notes).length ? `<ul class="missing flush">${d.diff.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
      const applied = arr(d.applied?.products ? [d.applied.products] : []).map((p) => `<div class="meta">Products already updated: ${p.products} products, ${p.collections} collections (was ${p.before}).</div>`).join("");
      openView({
        title: `Changes waiting for Accept · ${esc(id)} <span class="meta">${esc(arr(d.parts).map((p) => PART_TEXT[p] || p).join(", "))}</span>`,
        extra: `<nav class="segmented" aria-label="Diff layout"><button type="button" data-df="side" aria-pressed="${!uni}">Side by side</button><button type="button" data-df="uni" aria-pressed="${uni}">Unified</button></nav>`,
        details: `${notes}${applied}${arr(d.diff?.files).map((f) => diffFile(f, uni)).join("") || '<div class="meta">No file changes.</div>'}`,
        actions: `<button class="btn primary" type="button" data-df-accept${busy ? " disabled" : ""}>Accept</button><button class="btn" type="button" data-df-discard${busy ? " disabled" : ""}>Discard</button><span class="meta" role="status">${esc(msg)}</span>`,
      });
      const root = document.querySelector(".preview-panel");
      for (const b of root.querySelectorAll("[data-df]")) b.onclick = () => { uni = b.dataset.df === "uni"; draw(); };
      const act = (sel, path, text) => { root.querySelector(sel).onclick = async () => { busy = true; draw(text); const r = await postJson(path, { brand: id }).catch((e) => ({ error: e.message })); busy = false; if (r.error) { draw(r.error); return; } closeView(); await load(); }; };
      act("[data-df-accept]", "/api/skill/accept", "Applying…");
      act("[data-df-discard]", "/api/skill/discard", "Discarding…");
    };
    draw();
  }

  // ----- wiring -----
  function bind(root) {
    for (const box of root.querySelectorAll("[data-skill]")) {
      const id = box.dataset.skill, msg = (t) => { const p = box.querySelector(".skill-progress"); if (p) { p.hidden = !t; p.textContent = t || ""; } };
      const on = (sel, f) => { const el = box.querySelector(sel); if (el) el.onclick = f; };
      on("[data-sk-save-site]", async () => { const v = box.querySelector("[data-sk-site]").value; const r = await postJson("/api/skill/website", { brand: id, website: v }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); lastSig = ""; await load(); });
      on("[data-sk-scan]", async () => {
        if (!status.brands?.[id]?.website) { const i = box.querySelector("[data-sk-site]"); msg("Type the website first (once), then Scan latest."); if (i) i.focus(); return; }
        msg("Starting…");
        const r = await postJson("/api/skill/scan", { brand: id, parts: ALL_PARTS }).catch((e) => ({ error: e.message }));
        if (r.error) { msg(r.error); return; }
        await load(); poll();
      });
      on("[data-sk-view]", async () => { const v = await getJson(`/api/skill/view?brand=${encodeURIComponent(id)}`).catch((e) => ({ error: e.message })); if (v.error) msg(v.error); else openSkillView(v); });
      on("[data-sk-diff]", async () => { const r = await getJson(`/api/skill/draft?brand=${encodeURIComponent(id)}`).catch((e) => ({ error: e.message })); if (r.error) msg(r.error); else openDiff(id, r.draft); });
      on("[data-sk-accept]", async () => { msg("Applying…"); const r = await postJson("/api/skill/accept", { brand: id }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); });
      on("[data-sk-discard]", async () => { const r = await postJson("/api/skill/discard", { brand: id }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); });
    }
    if (status.busy) poll();
  }
  // Re-draws every block on the page from the latest status.
  function refreshBlocks(root = document) {
    for (const box of root.querySelectorAll("[data-skill]")) {
      box.innerHTML = boxInner(box.dataset.skill, status.brands?.[box.dataset.skill], box.hasAttribute("data-page"));
    }
    bind(root);
  }
  onChange(() => refreshBlocks());

  // Add brand: name + website, copies the CORE templates and starts the first scan.
  function addBrandPanel(el, done = () => {}) {
    el.innerHTML = `<div class="fields"><div class="field"><label for="abName">Brand name</label><input id="abName" type="text" maxlength="80" autocomplete="off"></div><div class="field"><label for="abSite">Website</label><input id="abSite" type="url" placeholder="https://example.com" autocomplete="off"></div>
      <div class="field auto"><span class="label">&nbsp;</span><button class="btn primary" type="button" data-ab-go>Create and scan</button></div></div><div class="meta" data-ab-msg></div>`;
    el.querySelector("[data-ab-go]").onclick = async () => {
      const m = el.querySelector("[data-ab-msg]");
      m.textContent = "Creating…";
      const r = await postJson("/api/skill/add-brand", { name: el.querySelector("#abName").value, site: el.querySelector("#abSite").value }).catch((e) => ({ error: e.message }));
      if (r.error) { m.innerHTML = `<span class="bad-text">${esc(r.error)}</span>`; return; }
      m.textContent = r.scan ? `Created ${r.id}. The first scan is running…` : `Created ${r.id}. Add its website to brief.md, then Scan latest.`;
      await load(); poll(); done(r);
    };
  }
  // Scan every brand that is Outdated, one after the other (the server allows one run at a time).
  async function scanAll(onStep = () => {}) {
    const ids = Object.values(status.brands || {}).filter((b) => b.status === "outdated" && b.website).map((b) => b.id);
    for (const id of ids) {
      onStep(id);
      const r = await postJson("/api/skill/scan", { brand: id, parts: ALL_PARTS }).catch((e) => ({ error: e.message }));
      if (r.error) return r;
      for (let i = 0; i < 600; i++) { await new Promise((x) => setTimeout(x, 2000)); const s = await load(); if (!s.busy) break; }
    }
    return { ok: true, scanned: ids.length };
  }
  return { scanAll, load, block, bind, poll, onChange, refreshBlocks, addBrandPanel, get status() { return status; } };
};
