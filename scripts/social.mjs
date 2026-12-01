// A brand's brand.json, read only (the UI's Brand panel uses the same function), with what the skill's own
// scripts/check-skill.mjs --tool-ready says is still missing (shared layout: S/scripts/check-skill.mjs --brand <id>). Skills are READ-ONLY for social-autopilot (user,
// 10/11/2026): the tool never writes into a skill folder, so "set" is refused; edit the skill itself.
// Per-brand changes the app allows (posts per day, paused, added/disabled sources) are saved IN THE TOOL,
// workspace/brands/<id>.json (lib.mjs brandSocial merges them over brand.json); the skill is not changed.
//   node scripts/social.mjs show --brand <id>
//   node scripts/social.mjs override --brand <id> --json '{"posts_per_day":2,"paused":false,"sources_add":[],"sources_disabled":[]}'
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { registryAll } from './store.mjs';
import { main, out, isMain, parseArgs, need, discoverBrands, skillRootOf, skillScript, skillScriptArgs, readJson, secretProblems, brandSocial, readBrandOverride, saveBrandOverride, brandOverrideFile } from './lib.mjs';

// Secret detection lives in lib.mjs (shared with metricool-brands.json): only real secret keys (token, secret, password,
// api_key, access_key, x-mc-auth, bearer, ...) and token-looking values; "author" or "session" alone are fine.
export { secretProblems };

function brandDir(id) {
  const { brands, root } = discoverBrands();
  const b = brands.find((x) => x.id === id);
  if (!b) throw new Error(`No brand "${id}" in ${root}.`);
  return b.dir;
}

// The skill's own check (legacy: the brand skill's own script; shared layout: the shared script at the skill root with --brand <id>): errors (LỖI), tool-ready missing items, warnings.
export function checkSkill(dir) {
  const run = (args) => spawnSync(process.execPath, [skillScript(dir, 'check-skill.mjs'), ...skillScriptArgs(dir, args)], { cwd: skillRootOf(dir), encoding: 'utf8', windowsHide: true });
  const plain = run([]);
  const ready = run(['--tool-ready']);
  const lines = (r, re) => String(r.stdout).split(/\r?\n/).filter((l) => re.test(l));
  return {
    ok: plain.status === 0,
    errors: lines(plain, /^(?:LỖI|ERROR) /).map((l) => l.replace(/^(?:LỖI|ERROR) /, '').trim()),
    warnings: lines(plain, /^(?:CẢNH BÁO|WARNING) /).map((l) => l.replace(/^(?:CẢNH BÁO|WARNING) /, '').trim()),
    tool_ready: ready.status === 0,
    missing: lines(ready, /^\s+- /).map((l) => l.replace(/^\s+- /, '').trim()),
  };
}

export function readSocial(id) {
  const dir = brandDir(id);
  const file = path.join(dir, 'brand.json');
  // social = what the tool uses (skill + override); skill_social = the skill file as it is; override = the tool's part.
  const social = brandSocial(dir, id);
  // registry = the crawl registry of every source of the brand (store.mjs registryOf: status none|partial|complete, posts_total, new_last_run, last_run, resume).
  return { id, dir, file, social, skill_social: readJson(file), override: readBrandOverride(id), override_file: brandOverrideFile(id), registry: registryAll(id, (social.research?.sources || []).map((x) => x?.id).filter(Boolean)), check: checkSkill(dir) };
}

// The app's Brand Edit panel: saved in the tool (workspace/brands/<id>.json), never in the skill.
export function saveOverride(id, input) {
  brandDir(id);
  return { saved: true, ...saveBrandOverride(id, input) };
}

// Skills are read-only for the tool: saving is refused (kept as a function so the app answers with a clear message).
export function saveSocial(id) {
  brandDir(id);
  throw new Error('Skill is read-only: social-autopilot never writes to the skill folder. Edit brand.json in the brand folder (then run the skill scripts/check-skill.mjs --tool-ready, the shared one: with --brand <id>).');
}

if (isMain(import.meta.url)) main(() => {
  const args = parseArgs();
  const cmd = args._[0];
  if (cmd === 'show') return out(readSocial(need(args, 'brand')));
  if (cmd === 'set') return saveSocial(need(args, 'brand'));
  if (cmd === 'override') return out(saveOverride(need(args, 'brand'), JSON.parse(need(args, 'json'))));
  throw new Error('Commands: show | override (skill is read-only: no set)');
});
