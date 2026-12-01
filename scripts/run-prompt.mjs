// The task text of an app run (Run page buttons), built HERE from the options the page sends; the page holds no prompt text.
// Template = docs/scheduled-prompt.md (scripts/prompts.mjs, "<mode> · Claude Code"); this fills {{IMAGES}}, {{EXTERNAL}}, {{SKILLS}}, {{TOOL}}, {{BRAND}}, {{OPTIONS}}.
// Pure: every input comes in through `spec` (what the person chose) and `ctx` (brands, registry, settings, browser state).
//   buildRunPrompt(spec, ctx) -> { prompt } | { error }
// spec: { mode: research|create|publish, brand_pick: [ids] ([] = all usable brands], agent: claude|antigravity, image_engine: codex|flow|antigravity,
//         src_off: ["brand:source"], sug_on: ["brand:id"], plats_off: [platform], max, count, item: {brand,id}|null, swap, images: [min,max], albums_off: [kind],
//         window, start }
// ctx:  { templates: promptList(), brands: [{id,name,usable,skill_line,sources,sources_info,suggested,discovery_enabled}], registry: {brand:{source:status}},
//         defaults: {images_per_post, album_mode, image_engine}, browser: {profile_dir, headless, flow_account}, toolRoot }
import { ALL_BRANDS, FLOW_IMAGES_TEXT, AGY_IMAGES_TEXT, EXTERNAL_TEXT, promptList, skillLine } from './prompts.mjs';
import { settings, imageEngine, metricoolBrands, readBrandOverride } from './lib.mjs';
import { registryAll } from './store.mjs';
import { browserInfo } from '../core/setup/own-browser.mjs';

export const PLATS = ['google', 'instagram', 'pinterest', 'facebook', 'etsy', 'houzz'];
const ALBS = ['angle', 'scene'];
const MODE_NAME = { research: 'Research only', create: 'Create & publish', publish: 'Publish approved' };
const WINDOW_TEXT = { morning: 'morning 8–11', midday: 'midday 11–14', afternoon: 'afternoon 14–17', evening: 'evening 18–21' };
const SWAP_LINE = (id) => `scene-swap from ${id}: take the product/sign exactly from the reference photo and remove every foreign logo, shop name, watermark, phone number and price; LOOK at the reference: no human face -> keep-scene (keep its scene, put NEW text on the product in the same language/script as the original); a face -> new-scene (new real-life scene, every person removed, the product text kept) (ideas file: "scene_swap": true, "brand_can_produce": true, "ref_has_face", "ref_mode", keep-scene: "ref_text" + new "sign_text")`;
const arr = (v) => (Array.isArray(v) ? v : []);
const byName = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
const az = (list, name) => arr(list).slice().sort((a, b) => byName(name(a), name(b)));

export function buildRunPrompt(spec = {}, ctx = {}) {
  const key = MODE_NAME[spec.mode] ? spec.mode : '';
  if (!key) return { error: 'Unknown run mode.' };
  const research = key === 'research', pub = key === 'publish';
  const brandPick = arr(spec.brand_pick).map(String);
  const brandIn = (x) => (brandPick.length ? brandPick.includes(x.id) : x.usable);
  const brands = arr(ctx.brands);
  const srcOff = new Set(arr(spec.src_off).map(String)), sugOn = new Set(arr(spec.sug_on).map(String)), platOff = new Set(arr(spec.plats_off).filter((p) => PLATS.includes(p)));
  const agy = spec.agent === 'antigravity';
  const engine = ['flow', 'codex', 'antigravity'].includes(spec.image_engine) ? spec.image_engine : ctx.defaults?.image_engine === 'flow' ? 'flow' : 'codex';

  // ----- the sources chosen for a Research run -----
  const srcPlat = (b, s) => { const info = arr(b.sources_info).find((x) => x.id === s); if (info?.platform) return String(info.platform).toLowerCase(); const u = String(info?.url || ''); return PLATS.find((p) => u.includes(p)) || ''; };
  const srcOn = (b, s) => !(platOff.has(srcPlat(b, s)) || srcOff.has(`${b.id}:${s}`));
  const srcDone = (b, s) => ctx.registry?.[b.id]?.[s] === 'complete';
  const sugList = (b) => arr(b.suggested).filter((x) => !arr(b.sources).includes(x.id));
  const sugPlat = (b, id) => { const x = sugList(b).find((y) => y.id === id); return String(x?.platform || '').toLowerCase() || PLATS.find((p) => String(x?.url || '').includes(p)) || ''; };
  const srcBrands = () => az(brands.filter(brandIn).filter((x) => arr(x.sources).length || arr(x.suggested).length), (x) => x.name || x.id);
  function srcScope() {
    const per = {}, ext = []; let eff = 0, any = 0, all = true;
    for (const b of srcBrands()) {
      let rows = 0;
      for (const s of arr(b.sources)) {
        any++; const done = srcDone(b, s), isOn = done ? !platOff.has(srcPlat(b, s)) : srcOn(b, s);
        if (!done) rows++;
        if (isOn) { eff++; (per[b.id] ||= []).push(s); } else all = false;
      }
      for (const x of sugList(b)) {
        any++; rows++; const isOn = sugOn.has(`${b.id}:${x.id}`) && !platOff.has(sugPlat(b, x.id));
        if (isOn) { eff++; (per[b.id] ||= []).push(x.id); }
      }
      if (arr(b.sources).length && !rows) ext.push(b);
    }
    return { eff, any, per, ext, all };
  }
  const discoveryOnly = (sc) => az(brands.filter(brandIn).filter((b) => b.discovery_enabled && !(sc.per[b.id] || []).length), (x) => x.name || x.id);
  // Research with nothing to run: no run is made.
  function researchBlock() {
    if (!research) return '';
    const scope = brands.filter(brandIn);
    if (!scope.some((x) => arr(x.sources).length || arr(x.suggested).length || x.discovery_enabled)) return "No sources yet: add page links in the brand's Edit page (Overview)";
    if (!PLATS.some((p) => !platOff.has(p))) return 'Tick at least one platform';
    { const sc = srcScope(); if (sc.any && !sc.eff && !discoveryOnly(sc).length) return "Tick at least one source (or enable discovery in the brand's skill)"; }
    return '';
  }

  // ----- images per post / album kinds of a Create run -----
  const defIpp = () => { const r = ctx.defaults?.images_per_post; return Array.isArray(r) && r.length === 2 && r.every((x) => Number.isInteger(x) && x >= 1 && x <= 4) && r[0] <= r[1] ? r : [1, 4]; };
  const clampImg = (v, d) => { const n = Math.round(Number(v)); return v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(n) ? d : Math.min(4, Math.max(1, n)); };
  const imgPairVal = () => { const d = defIpp(); const a = clampImg(arr(spec.images)[0], d[0]); let b = clampImg(arr(spec.images)[1], d[1]); if (a > b) b = a; return [a, b]; };
  const imgFlag = () => { const [a, b] = imgPairVal(), d = defIpp(); if (a === d[0] && b === d[1]) return ''; return a === b ? String(a) : `${a}-${b}`; };
  const defAlbOff = () => { const m = ctx.defaults?.album_mode; return new Set(m === 'angle' ? ['scene'] : m === 'scene' ? ['angle'] : []); };
  const albFlag = () => {
    let off = new Set(arr(spec.albums_off).filter((v) => ALBS.includes(v)));
    if (off.size >= ALBS.length) off = defAlbOff();
    const on = ALBS.filter((x) => !off.has(x)), d = ALBS.filter((x) => !defAlbOff().has(x));
    return on.join() === d.join() || on.length !== 1 ? '' : on[0];
  };

  // ----- OPTIONS: this run's options as short lines (only those set) -----
  function options() {
    const lines = [], brand = brandPick.length === 1 ? brandPick[0] : '';
    if (research) {
      const max = parseInt(spec.max, 10) || 100;
      const sc = srcScope();
      const pl = PLATS.filter((p) => !platOff.has(p)), plSome = pl.length < PLATS.length;
      if (sc.all) lines.push('all enabled sources of the brand (no --source flag): each one is crawled smartly from its registry (new or partial: to the end of the page, resumable; complete: top check only)');
      else {
        for (const [bid, list] of Object.entries(sc.per)) lines.push(`${brand ? '' : `${bid}: `}sources ${list.join(', ')} (--source ${list.join(',')})`);
        for (const b of discoveryOnly(sc)) lines.push(`${brand ? '' : `${b.id}: `}no source this run: automatic keyword research (discovery) on Google + the ticked platforms the skill enables (--source none)`);
        if (!brand) lines.push('only the brands listed above (brands with no source ticked and discovery off are skipped)');
        lines.push('each ticked source is crawled smartly from its registry (new or partial: to the end of the page, resumable; complete: top check only)');
      }
      if (sc.ext.length) lines.push(`external sources for: ${sc.ext.map((b) => b.id).join(', ')} (every source of the brand is fully crawled and no suggestion is pending: after the top check, run EXTRA STEP 1.4b, which only suggests new pages, nothing is crawled from them)`);
      if (plSome) lines.push(`platforms ${pl.join(', ')} only (--platforms ${pl.join(',')}): sources of other platforms are not crawled, discovery and the external search are restricted to these platforms`);
      lines.push("discovery follows the brand's skill config (research.discovery: runs after the sources only if enabled there)");
      if (max > 0) lines.push(`target ${max} new posts per brand: sources first, then discovery if the skill enables it (--max-posts ${max})`);
    } else {
      const count = parseInt(spec.count, 10), win = pub && WINDOW_TEXT[spec.window] ? spec.window : '', start = pub && spec.start === 'today' ? 'today' : '';
      const item = !pub && spec.item && spec.item.id ? spec.item : null;
      if (item) lines.push(`from library item ${item.id} (--items ${item.id})`);
      else if (count > 0) lines.push(pub ? `send exactly min(${count}, approved posts not on Metricool yet) posts IN TOTAL over all brands in scope, oldest approved first (--limit ${count}); fewer available than ${count}: send those and say "Out of stock: only X approved posts left (you chose ${count})"; the report says "requested ${count}, done M"` : `${count} posts per brand (pipeline.mjs create --count ${count}); the report says "requested ${count}, done M"; fewer possible than ${count}: make those and say "Out of stock: only X usable posts left (you chose ${count})"`);
      if (item && spec.swap === true) lines.push(SWAP_LINE(item.id));
      if (!pub) lines.push(`images by ${engine === 'flow' ? 'Google Flow' : engine === 'antigravity' ? 'Antigravity image generation (not through Flow)' : 'Codex'} (pipeline.mjs create --image-engine ${engine}; this run only)`);
      const imf = pub ? '' : imgFlag(), alf = pub ? '' : albFlag();
      if (imf) lines.push(/^\d$/.test(imf) ? `exactly ${imf} image${imf === '1' ? '' : 's'} (pipeline.mjs create --images ${imf}; this run only)` : `${imf.replace('-', ' to ')} images per post (--images ${imf}; this run only)`);
      else if (!pub) lines.push(`images per post: random ${defIpp().join(' to ')}`);
      if (!pub && imgPairVal()[1] > 1) lines.push(alf ? `album types: ${alf === 'angle' ? 'angle only' : 'scene only'} (--album ${alf}; this run only)` : 'album types: random between angle and scene');
      if (win) lines.push(`time window ${WINDOW_TEXT[win]} (--window ${win})`);
      if (start) lines.push('start today at the next best time, 15 min safety margin (--start today)');
    }
    const bi = ctx.browser || {};
    if (research || (!pub && engine === 'flow')) lines.push(`browser: the tool's OWN already logged-in browser, no Connect step, nothing to wait for: the Playwright MCP of THIS session must be started with --browser chrome --user-data-dir ${bi.profile_dir || '<tool>/workspace/browser-profile'}${bi.headless === false ? '' : ' --headless'} ${bi.flow_account ? ` For Google Flow use ONLY the already logged-in Google account ${bi.flow_account} (docs/flow-images.md "Google account"); ` : ''}(a login wall or checkpoint: stop and report, the person re-opens Browser > Open browser to log in)`);
    return lines.length ? lines.join('; ') : 'defaults';
  }

  const block = researchBlock();
  if (block) return { error: block };
  const tpl = arr(ctx.templates).find((p) => p.mode === MODE_NAME[key] && p.agent === 'Claude Code');
  if (!tpl) return { error: 'No run text for this mode in docs/scheduled-prompt.md.' };
  const skills = az(brands.filter(brandIn), (x) => x.id).map((x) => x.skill_line || `SKILL: ${x.id} → ${x.dir} (read skills/_core/SKILL.md + brief.md + brand.json + rules/)`).join('\n') || 'SKILL: (no linked, usable brand)';
  const images = engine === 'flow' ? FLOW_IMAGES_TEXT + (agy ? '\n  REGISTER: Flow is driven by Antigravity: add --engine antigravity-flow to every register-image command.' : '') : engine === 'antigravity' ? AGY_IMAGES_TEXT : '';
  const prompt = tpl.text.replace(/\n?\{\{IMAGES\}\}/g, () => (images ? '\n' + images : '')).replace(/\n?\{\{EXTERNAL\}\}/g, () => (research && srcScope().ext.length ? '\n' + EXTERNAL_TEXT : '')).replace(/\{\{SKILLS\}\}/g, () => skills).replace(/\{\{TOOL\}\}/g, ctx.toolRoot || 'the social-autopilot folder').replace(/\{\{BRAND\}\}/g, brandPick.join(', ') || ALL_BRANDS).replace(/\{\{OPTIONS\}\}/g, options());
  return { prompt, brands: brands.filter(brandIn).map((x) => x.id) };
}

// The brands of the Run page (sources, suggestions, discovery) plus the skill line each run text carries. `found` = discoverBrands().brands.
export const runBrands = (found) => found.map((b) => ({ id: b.id, name: b.brand, usable: b.usable, dir: b.dir, skill_root: b.skillRoot || b.dir, skill_line: skillLine(b), metricool_timezone: (() => { try { return (metricoolBrands().brands || []).find((x) => x.skill_id === b.id)?.timezone || ''; } catch { return ''; } })(), sources: b.sources || [], sources_info: b.sources_info || [], suggested: readBrandOverride(b.id).suggested, discovery_platforms: b.discovery_platforms || [], discovery_enabled: !!b.discovery_enabled, posts_per_week: b.posts_per_week ?? null, reference_redraw: !!b.reference_redraw }));

// The run text of the options the Run page sends, from the live workspace (brands, crawl registry, settings, browser). Used by the server for POST /api/agent-run.
export function runPromptFor(spec, { brands: found, toolRoot, workspace }) {
  const brands = runBrands(found), s = settings();
  const registry = Object.fromEntries(brands.map((b) => [b.id, Object.fromEntries(Object.entries(registryAll(b.id, b.sources || [])).filter(([id]) => (b.sources || []).includes(id)).map(([id, r]) => [id, r.status]))]));
  return buildRunPrompt(spec, { templates: promptList(), brands, registry, defaults: { image_engine: imageEngine(s), images_per_post: s.posts?.images_per_post, album_mode: s.posts?.album_mode || 'random' }, browser: browserInfo({ settings: s, toolRoot, workspace, runActive: false }), toolRoot });
}
