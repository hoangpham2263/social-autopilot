// The "Scan latest" routes (per-brand skill scan). The page only sends buttons: { brand, parts }. The writing prompt is built here (scripts/skill-draft.mjs buildPrompt).
//   GET  /api/skill/status              chip + last scan + draft summary per brand, and what is running now
//   POST /api/skill/scan {brand, parts} crawl (plain HTTP, polite, capped) -> Products applied -> the agent writes a DRAFT -> check-skill -> diff
//   GET  /api/skill/draft?brand=        the waiting draft with its readable diff
//   POST /api/skill/accept|discard {brand}
//   GET  /api/skill/view?brand=         read-only brief.md, context.md and rules
//   POST /api/skill/add-brand {name, site}   new brand from the CORE templates, then the first scan
// One run at a time: a scan refuses while a run is active, and while a scan is crawling or waiting for its agent the Run page's buttons refuse (busy()).
// SA_SKILL_SCAN_DRY=1 (tests / screenshots): a stand-in agent writes sample files, no real agent run starts.
import { mapMetricoolBrands, setWebsite, PARTS, crawlPhase, buildPrompt, fakeAgent, finalize, draftInfo, acceptDraft, discardDraft, skillStatus, viewBrand, createBrand, readState } from "../scripts/skill-draft.mjs";

export function createSkillRoutes({ agentRun, discovered, clearCache, getSettings = () => ({}) }) {
  let crawling = null; // { id, phase, parts, at }
  let pending = null;  // { id, ts, parts, run_id }: waiting for the agent run to end
  const busy = () => !!(crawling || pending);
  const dry = () => process.env.SA_SKILL_SCAN_DRY === "1";
  const known = (id) => discovered().brands.find((b) => b.id === id);

  async function background(id, parts) {
    try {
      const r = await crawlPhase({ id, parts, delayMs: Number(process.env.SA_SKILL_SCAN_DELAY_MS) || undefined, maxPages: Number(process.env.SA_SKILL_SCAN_MAX_PAGES) || undefined, step: (phase, detail) => { if (crawling) { crawling.phase = phase; crawling.detail = detail || crawling.detail || ""; } } });
      if (!r.needs_agent) { clearCache(); return; }
      if (dry()) {
        if (crawling) crawling.phase = "writing";
        buildPrompt({ id, ts: r.ts, parts }); // makes the working copy and prompt.txt like a real run
        const fa = fakeAgent({ id, ts: r.ts, tamper: process.env.SA_SKILL_SCAN_TAMPER === "1" });
        finalize({ id, ts: r.ts, agentOk: true, agentText: fa.text });
      } else {
        const prompt = buildPrompt({ id, ts: r.ts, parts });
        const st = agentRun.start({ mode: "skill", prompt, brands: [id] });
        if (!st.ok) throw new Error(st.error || "The agent could not start.");
        pending = { id, ts: r.ts, parts, run_id: st.run_id };
      }
    } catch (e) {
      try { const { writeJson } = await import("../scripts/lib.mjs"); const { draftsDir } = await import("../scripts/skill-draft.mjs"); const { join } = await import("node:path"); writeJson(join(draftsDir(id), "state.json"), { ...readState(id), running: null, last_error: String(e.message).slice(0, 500) }); } catch {}
    } finally { crawling = null; clearCache(); }
  }

  function startScan(id, parts) {
    if (!known(id)) throw Object.assign(new Error(`Unknown brand "${id}".`), { code: 400 });
    if (busy()) throw Object.assign(new Error("A skill scan is already running: wait for it."), { code: 409 });
    if (agentRun.status().active) throw Object.assign(new Error("A run is active: wait for it or press Stop."), { code: 409 });
    parts = (Array.isArray(parts) && parts.length ? parts : PARTS).map(String).filter((p) => PARTS.includes(p));
    if (!parts.length) throw Object.assign(new Error("Choose at least one part to scan."), { code: 400 });
    crawling = { id, phase: "crawling", parts, at: new Date().toISOString() };
    background(id, parts);
    return { ok: true, brand: id, parts };
  }

  return {
    busy, crawling: () => crawling,
    // The agent run of a scan ended (success or not): validate, protect, diff.
    onRunEnd(st) {
      if (!pending || st.run_id !== pending.run_id) return;
      const p = pending; pending = null;
      try { finalize({ id: p.id, ts: p.ts, agentOk: st.status === "done", agentText: st.status === "done" ? st.report || "" : st.error || `The agent run ${st.status}.` }); } catch (e) { /* state keeps the error */ }
      clearCache();
    },
    async handle(path, req, res, { api, body, send, get }) {
      const m = req.method;
      if (path === "/api/skill/status" && m === "GET") return api(res, () => {
        const brands = {}; for (const b of discovered().brands) brands[b.id] = skillStatus(b);
        const cur = crawling || (pending ? { id: pending.id, phase: "writing", parts: pending.parts } : null);
        return { busy: busy(), current: cur, dry: dry(), parts: PARTS, outdated_days: Number(getSettings().skills?.outdated_days) > 0 ? Number(getSettings().skills.outdated_days) : 30, brands };
      }), true;
      if (path === "/api/skill/scan" && m === "POST") { const b = await body(req).catch(() => ({})); try { send(res, 200, startScan(String(b.brand || ""), b.parts)); } catch (e) { send(res, e.code || 400, { error: e.message }); } return true; }
      if (path === "/api/skill/draft" && m === "GET") return api(res, () => ({ draft: draftInfo(get("brand")) })), true;
      if (path === "/api/skill/accept" && m === "POST") return api(res, async () => { const r = acceptDraft(String((await body(req)).brand || "")); clearCache(); return { ok: true, ...r }; }), true;
      if (path === "/api/skill/discard" && m === "POST") return api(res, async () => { const r = discardDraft(String((await body(req)).brand || "")); clearCache(); return { ok: true, ...r }; }), true;
      if (path === "/api/skill/view" && m === "GET") return api(res, () => viewBrand(get("brand"))), true;
      if (path === "/api/skill/map-brands" && m === "POST") return api(res, async () => { const r = mapMetricoolBrands(); clearCache(); return { ok: true, ...r }; }), true;
      if (path === "/api/skill/website" && m === "POST") return api(res, async () => { const b = await body(req); const r = setWebsite(String(b.brand || ""), String(b.website || "")); clearCache(); return { ok: true, ...r }; }), true;
      if (path === "/api/skill/add-brand" && m === "POST") {
        const b = await body(req).catch(() => ({}));
        try {
          if (busy() || agentRun.status().active) throw Object.assign(new Error("A run or scan is active: wait for it."), { code: 409 });
          const r = createBrand({ name: b.name, site: String(b.site || "").trim() }); clearCache();
          send(res, 200, { ok: true, ...r, scan: r.site ? startScan(r.id, PARTS) : null });
        } catch (e) { send(res, e.code || 400, { error: e.message }); }
        return true;
      }
      return false;
    },
  };
}
