// Step 0: discover the brands of the skills (<skillsRoot>/brands/<id>/: brand.json + brief.md; skillsRoot = the tool's skills/ folder, setting skillsRoot; env SA_SKILLS_ROOT overrides it).
// A brand is in the run (usable) only when brand.json has "enabled": true and `scripts/skill/check-skill.mjs --brand <id> --tool-ready` passes; problems lists what is missing.
// node scripts/brands.mjs [--run research|create|publish]
//   --run (Setup, step 1 of every prompt): this run shows in the app's Run page (Run progress); it takes over the
//   pending run the app's Run button made, or starts one (scripts/progress.mjs).
import { main, out, parseArgs, discoverBrands } from './lib.mjs';
import { beginRun, MODES } from './progress.mjs';

main(() => {
  const args = parseArgs();
  const { root, brands, skipped } = discoverBrands();
  const usable = brands.filter((b) => b.usable).map((b) => b.id);
  if (args.run !== undefined) {
    if (!MODES.includes(String(args.run))) throw new Error('--run must be research, create or publish.');
    beginRun(String(args.run), { brands: usable });
  }
  out({
    skillsRoot: root,
    usable,
    brands: brands.map(({ id, dir, skillRoot, brand, enabled, ready, usable, channels, languages, language_mode, review_languages, sources, ai_scenes_allowed, problems }) => ({ id, dir, skillRoot, brand, enabled, ready, usable, channels, languages, language_mode, review_languages, sources, ai_scenes_allowed, problems })),
    skipped,
  });
});
