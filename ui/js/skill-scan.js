// "Scan latest": the Skill block of a brand (Overview card and the brand's page), View, the readable diff, Accept / Discard, Add brand.
// Buttons only: no prompt text. Everything goes through /api/skill/* (src/skill-routes.mjs). Created by the page: window.createSkillScan({ esc, getJson, postJson, icon }).
window.createSkillScan = function (ctx) {
  const { esc, getJson, postJson } = ctx;
  const icon = ctx.icon || (() => "");
  const arr = (x) => (Array.isArray(x) ? x : []);
  let status = { brands: {}, busy: false, current: null };
  let timer = null, lastSig = "";
  const listeners = new Set();
  const PARTS = [["all", "All"], ["products", "Products"], ["store", "Store info"], ["voice", "Brand voice"]];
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
    const inner = `<div class="skill-box" data-skill="${esc(id)}">${boxInner(id, b)}</div>`;
    return wrap ? inner : `<dt>Skill</dt><dd>${inner}</dd>`;
  }
  function boxInner(id, b) {
    if (!b) return `<span class="muted">No skill status yet</span>`;
    const [state, dot, text] = STATE[b.status] || STATE.ready;
    const label = b.status === "outdated" ? b.label : text;
    const cur = status.current && status.current.id === id ? status.current : null;
    const other = status.busy && !cur;
    const draft = b.draft;
    const last = b.last_scan ? `last scan ${ago(b.last_scan)}${b.parts?.length ? ` · ${b.parts.map((p) => PART_TEXT[p] || p).join(", ")}` : ""}` : (b.last_scan_guess && b.days != null ? `skill edited ${b.days} day${b.days === 1 ? "" : "s"} ago, never scanned` : "never scanned");
    return `<div class="skill-line"><span class="status-text" data-state="${state}"><span class="dot ${dot}" aria-hidden="true"></span>${esc(label)}</span><span class="meta">${esc(last)}</span></div>
      ${b.website ? `<div class="skill-site meta">${esc(b.website)}${arr(b.networks).length ? ` · ${esc(arr(b.networks).join(", "))}` : ""}</div>` : `<div class="skill-site"><input class="skill-site-in" type="url" data-sk-site placeholder="Website, https://example.com" aria-label="Website" title="Metricool has no website for this brand: type it once"><button class="btn" type="button" data-sk-save-site>Save</button></div>`}
      ${b.problems?.length ? `<ul class="missing flush skill-problems">${b.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${b.last_error ? `<div class="skill-err bad-text">Last scan failed: ${esc(b.last_error)}</div>` : ""}
      ${draft ? `<div class="skill-draft meta">Draft from ${esc(ago(draft.created))}: ${draft.files.map((f) => `${esc(f.file)} <span class="add-text">+${f.added}</span> <span class="del-text">−${f.removed}</span>`).join(" · ")}</div>` : ""}
      <div class="skill-acts">
        <select class="skill-parts" data-sk-parts aria-label="What to scan" title="What Scan latest fetches (read only): the product list, the store info, or the brand voice"${cur || other ? " disabled" : ""}>${PARTS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("")}</select>
        <button class="btn" type="button" data-sk-scan title="Fetches the newest information from the brand's own website. Products update at once; text changes wait for Accept"${cur || other ? " disabled" : ""}>${icon("refresh", "ico")}<span>Scan latest</span></button>
        <button class="btn" type="button" data-sk-view title="Read-only view of the brief and the rules">View</button>
        ${draft ? `<button class="btn" type="button" data-sk-diff>Changes</button><button class="btn primary" type="button" data-sk-accept${cur ? " disabled" : ""}>Accept</button><button class="btn" type="button" data-sk-discard${cur ? " disabled" : ""}>Discard</button>` : ""}
      </div>
      <div class="skill-progress meta" role="status"${cur ? "" : " hidden"}>${cur ? esc(phaseText(cur)) : ""}</div>
      <div class="skill-panel" data-sk-panel hidden></div>`;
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
  const renderView = (v) => `<div class="skill-view"><div class="skill-view-head"><strong>${esc(v.id)}</strong><span class="meta">read only</span><button class="btn" type="button" data-sk-close>Close</button></div>
    <details open><summary>Brief (brief.md)</summary><div class="md">${md(v.brief)}</div></details>
    <details><summary>Rules${v.rules.length ? ` (${v.rules.length})` : ""}</summary>${v.rules.map((r) => `<div class="md"><div class="meta">${esc(r.name)}</div>${/\.json$/i.test(r.name) ? `<pre>${esc(r.text)}</pre>` : md(r.text) || '<p class="muted">(empty)</p>'}</div>`).join("") || '<p class="muted">No rules files.</p>'}</details>
    <details><summary>Context (context.md)</summary><div class="md">${md(v.context)}</div></details></div>`;
  const renderDiff = (d) => !d ? `<div class="meta">No draft.</div>` : `<div class="skill-view"><div class="skill-view-head"><strong>Changes waiting for Accept</strong><span class="meta">${esc(arr(d.parts).map((p) => PART_TEXT[p] || p).join(", "))}</span><button class="btn" type="button" data-sk-close>Close</button></div>
    ${arr(d.diff?.notes).length ? `<ul class="missing flush">${d.diff.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    ${arr(d.applied?.products ? [d.applied.products] : []).map((p) => `<div class="meta">Products already updated: ${p.products} products, ${p.collections} collections (was ${p.before}).</div>`).join("")}
    ${arr(d.diff?.files).map((f) => `<details open><summary>${esc(f.file)} <span class="add-text">+${f.added}</span> <span class="del-text">−${f.removed}</span> <span class="meta">${esc(f.status)}</span></summary>
      <pre class="skill-diff">${arr(f.hunks).map((h) => h.lines.map((x) => `<span class="ln ${x.t === "+" ? "add" : x.t === "-" ? "del" : "ctx"}">${x.t === " " ? "  " : x.t + " "}${esc(x.s)}</span>`).join("")).join('<span class="ln gap">…</span>')}</pre></details>`).join("")}</div>`;

  // ----- wiring -----
  function bind(root) {
    for (const box of root.querySelectorAll("[data-skill]")) {
      const id = box.dataset.skill, panel = () => box.querySelector("[data-sk-panel]"), msg = (t) => { const p = box.querySelector(".skill-progress"); if (p) { p.hidden = !t; p.textContent = t || ""; } };
      const on = (sel, f) => { const el = box.querySelector(sel); if (el) el.onclick = f; };
      const openPanel = (html) => { const p = panel(); p.innerHTML = html; p.hidden = false; const c = p.querySelector("[data-sk-close]"); if (c) c.onclick = () => { p.hidden = true; }; };
      on("[data-sk-save-site]", async () => { const v = box.querySelector("[data-sk-site]").value; const r = await postJson("/api/skill/website", { brand: id, website: v }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); lastSig = ""; await load(); });
      on("[data-sk-scan]", async () => {
        if (!status.brands?.[id]?.website) { const i = box.querySelector("[data-sk-site]"); msg("Type the website first (once), then Scan latest."); if (i) i.focus(); return; }
        const v = box.querySelector("[data-sk-parts]").value, parts = v === "all" ? ["products", "store", "voice"] : [v];
        msg("Starting…");
        const r = await postJson("/api/skill/scan", { brand: id, parts }).catch((e) => ({ error: e.message }));
        if (r.error) { msg(r.error); return; }
        await load(); poll();
      });
      on("[data-sk-view]", async () => { const v = await getJson(`/api/skill/view?brand=${encodeURIComponent(id)}`).catch((e) => ({ error: e.message })); openPanel(v.error ? `<div class="bad-text">${esc(v.error)}</div>` : renderView(v)); });
      on("[data-sk-diff]", async () => { const r = await getJson(`/api/skill/draft?brand=${encodeURIComponent(id)}`).catch((e) => ({ error: e.message })); openPanel(r.error ? `<div class="bad-text">${esc(r.error)}</div>` : renderDiff(r.draft)); });
      on("[data-sk-accept]", async () => { msg("Applying…"); const r = await postJson("/api/skill/accept", { brand: id }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); });
      on("[data-sk-discard]", async () => { const r = await postJson("/api/skill/discard", { brand: id }).catch((e) => ({ error: e.message })); if (r.error) { msg(r.error); return; } await load(); });
    }
    if (status.busy) poll();
  }
  // Re-draws every block on the page from the latest status (panels that are open stay open).
  function refreshBlocks(root = document) {
    for (const box of root.querySelectorAll("[data-skill]")) {
      const open = box.querySelector("[data-sk-panel]:not([hidden])"), keep = open ? open.innerHTML : null, sel = box.querySelector("[data-sk-parts]")?.value;
      box.innerHTML = boxInner(box.dataset.skill, status.brands?.[box.dataset.skill]);
      if (keep) { const p = box.querySelector("[data-sk-panel]"); p.innerHTML = keep; p.hidden = false; const c = p.querySelector("[data-sk-close]"); if (c) c.onclick = () => { p.hidden = true; }; }
      const s = box.querySelector("[data-sk-parts]"); if (s && sel) s.value = sel;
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
      const r = await postJson("/api/skill/scan", { brand: id, parts: ["products", "store", "voice"] }).catch((e) => ({ error: e.message }));
      if (r.error) return r;
      for (let i = 0; i < 600; i++) { await new Promise((x) => setTimeout(x, 2000)); const s = await load(); if (!s.busy) break; }
    }
    return { ok: true, scanned: ids.length };
  }
  return { scanAll, load, block, bind, poll, onChange, refreshBlocks, addBrandPanel, get status() { return status; } };
};
