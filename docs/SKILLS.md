# Skills inside the tool

The brand skills live in this repo (`skills/`). The tool reads nothing from an outside folder. The standard brand folder is defined once, in `skills/_core/README.md` (what each file is, who writes which section of `brief.md`, what Scan latest writes and never touches). One shared CORE (templates, writing standards, post and image rules, process), one folder per brand holding only that brand's INFO and STYLE, and a per-brand **Scan latest** button that refreshes the brand from its own website.

## Layout

```
skills/                              tracked in git: small text files and small logos only
  _core/                             the shared CORE, read-only for every scan
    SKILL.md  README.md  standard/  references/  templates/ (brief.md, brand.json)
  brands/<id>/
    brand.json                       social declaration (channels, languages, cadence, discovery, product_images, ...)
    brief.md                         brand info + STYLE (13 sections, form: _core/templates/brief.md)
    rules/
      manual.md                      hand-written rules: NEVER overwritten by any scan
      website-products.json          product selection rules (allow_types, deny_*, price_in_caption)
    sources/                         brand/ policies/ website/ website-products.json manifest.json (refreshed by Scan; brand/style-samples.txt is hand-pasted)
    assets/                          logos, covers, real photos, watermark
scripts/skill/                       the skill scripts (below)
workspace/skills-drafts/<id>/<ts>/   scan drafts (git-ignored with workspace/)
workspace/skills-history/<id>/<ts>/  versions an Accept or a Products apply replaced
```

`skills/` (a fixed folder in the tool, not a setting; env `SA_SKILLS_ROOT` is test-only) holds `_core/` and `brands/`. A brand is `skills/brands/<id>/` with `brand.json` and `brief.md`; discovery looks only there. `skills/.gitignore` keeps `brands/*/local/` and `brands/*/sources/inputs/` (per-job reference images, tens of MB) out of git.

Not in the skill: posts, published posts, covers, the post catalog, runs, drafts, the research store, status or progress notes (there is no per-brand `context.md` any more). They are tool data under `workspace/` (posts: `workspace/posts/<brand>/catalog.json` + `<POST-xx>/`).

## Contract (what the old TOOL-CONTRACT said, adapted)

- **Paths** inside `brand.json` (`product_images.sources[].path`, `product_images.watermark.file`) and `catalog` fields resolve against the brand folder `skills/brands/<id>/` (e.g. `assets/photos/`, `assets/logo/watermark.png`, `sources/inputs/`). A path that is not under `sources/`, `assets/`, `rules/` (a URL, an absolute path, `local/...`) is outside the skill.
- **Scripts** run from the tool folder, one brand per call, always with `--brand <id>` (it may be omitted only when exactly one brand exists): `node scripts/skill/check-skill.mjs --brand <id> [--tool-ready]`, `check-post.mjs --brand <id> <POST-ID|folder|--all>`, `mark-published.mjs --brand <id> <POST-ID> <yyyy-mm-dd> [url]`, `manifest.mjs --brand <id> [--check]`, `product-source.mjs --brand <id> [--limit N]`, `sync-product-links.mjs --brand <id> [--dry]`, `new-brand.mjs "<Name>" [--site <url>]`. `clean-image.mjs` takes no `--brand`.
- **`scripts/skill/_brand.mjs`** exports `skillsRoot()`, `coreDir()`, `brandsRoot()`, `brandDir(id)`, `postsDir(id)`, `listBrands()`, `resolveBrand()` -> `{ id, dir: skills/brands/<id>, posts: workspace/posts/<id>, args }`.
- **check-post** runs the tool's own delivery check (`scripts/posts.mjs checkPost(brand, post)`) on the register post; there is no `checkPost(B, post)` over skill files any more.
- **Tool side**: a Metricool brand is mapped by `skill_id` to `skills/brands/<skill_id>` (made from Metricool, never picked by hand); `brand.dir` = the brand folder, `brand.skillRoot` = `skills/_core`. A normal run (Research, Create, Publish) only reads the skill. The only writers are Scan latest (after Accept; Products at once) and Add brand.
- **Ready** = `brand.json` `enabled: true` and `check-skill --tool-ready` passes. `SA_SKILL_SCRIPTS` replaces `scripts/skill/` in tests.

## Scan latest

A button on each brand (Overview card and the brand page): `Scan latest`, a selector next to it (default **All**: Products, Store info, Brand voice), `View`, and `Accept` / `Discard` / `Changes` when a draft waits. A chip shows **Ready**, **Outdated since N days** (older than `skills.outdated_days`, default 30), **Missing** (not tool-ready: the problems are listed) or **Draft waiting**, plus the time of the last scan. Add brand (Overview) takes a name and a website, copies the CORE templates into `skills/brands/<id>/` (brand disabled) and starts the first scan. There is no prompt text anywhere in the UI.

What a scan does (`POST /api/skill/scan {brand, parts}`; one at a time; refused while any run is active, and the Run page's buttons refuse while a scan runs):

1. **Crawl** (`scripts/skill-scan.mjs`): plain HTTP GETs of the brand's own site (the Website in `brief.md` section 1). No login, no cookies, no JavaScript. `robots.txt` is read first and its Disallow rules are obeyed; one request at a time with a pause (800 ms, longer when robots.txt has a Crawl-delay or the site answers 429; Retry-After is honoured, three 429s in a row end the crawl); a page cap (30, plus a few sitemap/JSON reads); other origins are never requested. It is a STYLE scan, not a full crawl: the sitemap (robots.txt Sitemap lines + /sitemap.xml, indexes and .xml.gz followed) only picks samples: 2 About/story pages, 1-2 FAQ/policy pages, the 6 newest blog articles (`crawl/blog/`), up to 12 product descriptions from /products.json (`product-details.json`), then the brand's public social profiles (`crawl/social-posts.json`: each ok or "not readable" + reason; robots.txt obeyed, no login). The agent additionally reads Metricool posts (read only) when the brand has a blogId. Hand-pasted captions: `sources/brand/style-samples.txt`. The agent prompt is `prompts/skill-scan.md`. Snapshots go to `workspace/skills-drafts/<id>/<ts>/crawl/` (`facts.json`, `pages/*.html|txt`, `products.json`, `social-posts.json`, `crawl.json`).
   - **Products**: Shopify `/products.json` and `/collections.json` (public feed), else the sitemap's product URLs. Fields: handle, title, type, url, price from/to, available, image, tags.
   - **Store info**: home + about / shipping / returns / policies / contact / FAQ pages (found from the home links and the usual policy paths); title, description, contact email/phone, social links.
   - **Brand voice**: the home/about wording and the brand's own recent posts in the tool register (captions, hashtag counts; read only, no social network is opened).
2. **Products** are data only: validated (at least one product; a list that loses more than half of the previous one is refused) and applied at once to `sources/website-products.json`; the old copy goes to `workspace/skills-history/<id>/<ts>/`.
3. **Text** (Store info, Brand voice): the app's agent runner (the Run page's agent: Claude Code or Antigravity) runs in mode `skill` with a prompt the server builds (`buildPrompt`): read the CORE and the snapshots, write ONLY into the draft working copy (`workspace/skills-drafts/<id>/<ts>/files/`: `brief.md`, `brand.json`, optionally `sources/policies|brand/*.txt`). No browser, no Metricool tool.
4. **Protection** (`finalize`): whatever the agent wrote, the server puts back brief.md sections 10 and 11 and every `<!-- manual:start --> ... <!-- manual:end -->` block from the active version; takes from `brand.json` only the generated fields (`_generated` in brand.json, default `research.discovery.keywords`, `hashtags`, `product_fit`); ignores any other file (`rules/**`, `_core/**`, ...). Notes list what was restored or ignored.
5. **Validate**: `check-skill` on a staged copy (CORE + active brand with the draft's files). A draft that adds errors, or makes a tool-ready brand not ready, is **failed** and never offered.
6. **Draft + diff**: the draft waits (`state.json`, `draft.json`, `diff.json`) with a readable line diff. Nothing in `skills/` changes until **Accept**. Accept refuses when a file changed after the scan, writes the files, keeps the replaced versions in `skills-history`, re-runs `check-skill` and rolls back if it fails. **Discard** drops the draft.

Generated vs manual: generated = `brief.md` sections 1-9, 12, 13 (all brand info and the style in section 3), `sources/website-products.json`, `sources/policies|brand/*.txt` (not `style-samples.txt`, which is pasted by hand) and the generated `brand.json` fields. Manual (a scan never touches them) = `rules/**`, `brief.md` sections 10-11 and manual blocks, the rest of `brand.json` (enabled, channels, cadence, metricool, product_images, caption_rules), `assets/`, `sources/inputs/`, `_core/**`.

Dry run: with `SA_SKILL_SCAN_DRY=1` on the server a stand-in agent writes a sample change and no agent starts (tests, screenshots). A real run is the same flow with the agent runner.

## Migration (one-off)

`node scripts/migrate-skills.mjs [--from <brand-content-skills>] [--to <skills>] [--brands a,b] [--dry-run | --apply] [--workspace-config [--workspace <dir>]] [--workspace-only] [--force]`

Idempotent; dry run unless `--apply`; never deletes anything and never writes into the source. Existing files at the target are kept (`--force` overwrites the copies). Copies the CORE (paths rewritten: `project/project.md` -> `brief.md`, `project/social.json` -> `brand.json`, `project/sources/assets/` -> `assets/`, `project/sources/` -> `sources/`, `scripts/x.mjs` -> `scripts/skill/x.mjs`), and per brand `brief.md`, `brand.json`, `rules/website-products.json`, `rules/manual.md` (empty with a header: nothing was separable, the hand-tuned rules are in `brief.md` sections 8, 10, 11), `sources/**` (without `manifest.json`, which is regenerated), `assets/**`, `products.json` -> `sources/website-products.json`, and `sources/inputs/` only when `brand.json` lists it in `product_images.sources` (it stays git-ignored). Not copied: `posts/`, `published/`, `covers/`, `local/`, `catalog.json`, `scripts/`, `TOOL-CONTRACT.md`.

`--workspace-config` also cleans (with a `.bak-skills` copy) `workspace/settings.json` (drops `skillsRoot` and `brandsRoot`) and `workspace/metricool-brands.json` (drops `skill_path`, keeps `skill_id`); idempotent. `--workspace-only` does just that step (no source folder needed). Without `--apply` it only prints the plan. The app ignores those keys when they are still there. The app never calls this script.

## Brands come from Metricool

Metricool is the default source of brands. After "Sync Metricool" (Overview `ovSync`, `scripts/metricool-mcp.mjs sync-brands`, which also runs `mapMetricoolBrands()`), and once automatically when the Overview opens with a brand that has no skill, EVERY Metricool brand still in the account gets a folder `skills/brands/<id>/` made from the CORE templates with `enabled: false`:

- **id** = slug of the Metricool brand name (`Fortera Apparel` -> `fortera-apparel`; if taken, `<slug>-<blog_id>`). It is stable: an existing `skill_id`, or an existing folder whose `brand.json` `metricool.blog_id` matches, keeps its id (Dreamy Vows, Grenheim, Signlurex keep theirs).
- **Mapping both ways**: `brand.json` `metricool: { blog_id, user_id, name, networks }` (only missing keys are added; networks are read-only from Metricool) and `workspace/metricool-brands.json` `skill_id` (the folder id in `skills/brands/`). Brands removed from Metricool are marked `removed` as before and get no folder.
- **Never enabled by the mapping**: a new folder stays `enabled: false` (Missing chip) until its first scan is accepted and the person switches it on; the mapping never posts, scans or enables anything (Fortera gets only a disabled skeleton).
- **Website**: taken from the Metricool brand data when `getBrandSettings` returns `domain` / `website` / `url` / `siteUrl` / `websiteUrl` (stored in `metricool-brands.json` and in `brand.json` `website`). If Metricool has none, the brand card shows a one-time **Website** field (one text box + Save, validated as an http(s) URL, a bare domain gets https://); it is stored in `brand.json` `website` and the empty Website line of `brief.md`, and never asked again. Scan latest without a website focuses that field instead of failing (the API answers `NO_WEBSITE`).
- **Scan latest** is one click: website, crawl (Products, Store info, Brand voice), draft, validate, diff, Accept. **Scan all outdated** (Overview) scans every Outdated brand with a website one after the other, respecting the one-run-at-a-time lock.
- **Add brand** from a URL stays as a secondary path for a site that is not in Metricool.
