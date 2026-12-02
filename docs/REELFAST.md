# Reelfast video client — automation standard

Script: `scripts/reelfast.mjs` (HTTP + session cookie; a headless Chrome is used only to log in). Data: `workspace/videos/`. Secrets (gitignored): `workspace/secrets/reelfast.json` (base, password), `reelfast-session.json` (cookie `dossier_session`, ~1 year).

## Measured behaviour (2026-12-02, LAN)
- List page 1: median 75 ms (min 47, p95 102). `getVideo` by RF id: ~70 ms. Create: ~320 ms including finding the new RF id.
- 12 parallel "all rows" lists: ~2 s each (the server serialises them): never poll in parallel, never poll with `all`.
- Expired/bad cookie: `307` redirect to `/login` → log in again, retry once.
- Home page shows free Muse accounts ("Muse: N/M"): N = capacity now (24 accounts, ~24 parallel videos). A video takes ~12 minutes; output MP4 720x1280, 25–30 s.

## Standard
- Poll every 30 s, one `listVideos({page:1})` per tick for all running jobs (rows carry status/progress/ETA); fall back to `getVideo` only for an id missing from page 1. Stop polling when nothing runs.
- Concurrency default 3 (setting on the Videos page); never above the free accounts shown on the home page.
- Retries: network/5xx/timeouts retried by the client (3 tries, short backoff); `failed` jobs are retried with `retryVideo` (Reelfast "Chạy lại") by the standard below (Auto retries default 1, New jobs default 2).
- Muse busy (RF-0088, 2026-12-02): a task carries `error` ("Muse vẫn đang tạo lượt trước...") while the job still says `running`; Reelfast fails it ~10 min later (UI: "LỖI — dừng ở N%"). The parser keeps that text as `task_error` (logged once on the item), and on `failed` with `failedTask: null` uses the task in error as `failed_task`. A failure older than the last retry (`finished_ms < retried_at`) is not retried again. Stall clock `progress_at` is persisted on the item and reset only when the % or the stage changes.

### Failure classes → action: the standard (`POLICY` + `decide()` in `src/video-worker.mjs`, shown read-only in Settings > Videos)
Reelfast "Chạy lại" (`retryLinkTaskAction`) re-runs the failed task on the SAME Muse account; a new job (`startLinkVideoAction`) is said to go to the free account unused the longest (/settings), BUT RF-0088/89/90 (2026-12-02) all died in Script on the same account: the Script step can land on the same stuck account, so a new job is not a guaranteed escape. Reelfast has no user action to pick, avoid or reset an account for a job (page actions: start, retry, logout; /settings: check/login/save/delete account, not used by SA).

| Class | Evidence (error text) | Action |
|---|---|---|
| A `muse_busy` | `Muse "acc": Muse vẫn đang tạo lượt trước, quá thời gian chờ...` (RF-0072/81/83/88; RF-0088 failed 4x on the same account via retry) | new job now (15 s pause); a retry would reuse the stuck account |
| A2 `muse_stuck` | `muse_busy` naming an account that already failed `muse_busy` on ANOTHER job within 60 min (any item) | stop at once, error "Muse account <acc> is stuck on Reelfast. Reset or disable it in Reelfast (Muse accounts), then press Retry."; Videos page banner links to Reelfast /settings |
| B `video_timeout` | `Quá thời gian chờ Muse tạo video: không thấy video mới...` (Video stage, RF-0076/79/82) | retry once (keeps finished scenes, 60 s pause), then new job; same account again → new job |
| C `bad_page` | `Không đọc được trang sản phẩm...` / failed task `photos` (RF-0006) | one new job (15 s), then give up: bad link |
| D stalled | no % / stage change for `stall_min` while Reelfast says running | log only, never a 2nd live job (Reelfast has no cancel); its own step timeout turns it into A/B |
| E `unknown` | anything else | retry once (60 s), then new job |

Stuck marks live in `workspace/videos/index.json` `state.stuck_accounts` {acc: {count, since, last_at, rf_ids}}; cleared when any job reaches Scenes/Video after the mark, or after 60 min. Queued items still start meanwhile. The manual Retry is a fresh attempt (counters reset), the stuck check still applies.

Caps: `max_retries` ("Auto retries", default 1), then `max_recreates` ("New jobs", default 2, 0 = never), both in Settings > Videos; then the item stays failed with the reason. Pause before a step: 60 s before a same-account retry, 15 s before a new job (another account: nothing to wait for); the item keeps its slot meanwhile. A new job keeps the SA item id; `rf_id` changes, the old id goes to `replaced` + `history` ("replaced by RF-xxxx after Muse account stuck"); download / auto-post follow the new `rf_id`. Note: `Attempt N · new job RF-xxxx after ...`.
- Health check = login OK + list page 1 OK + free accounts > 0; show it before a batch.
- Action ids change when Reelfast is rebuilt: they are discovered at runtime from the JS chunks (fallback: known ids). A 500 on create means re-discover once.
- Titles from Reelfast can be "404 Not Found": keep our own product title.
- Never call the first form on the home page (it is the logout form).

## Code map
| File | One job | Called by |
|---|---|---|
| `scripts/reelfast.mjs` | Reelfast client: login, action discovery, list / get / create / retry / download, capacity | worker, routes, CLI |
| `scripts/videos.mjs` | Store: `workspace/videos` items + index, settings, paths, Reelfast connection file | worker, routes |
| `scripts/video-products.mjs` | Product scan: ALL products of a brand's website by collection (Shopify /collections + /products.json, sitemap fallback, polite crawler) -> `workspace/videos/<brand>/products.json`; scan state | routes, CLI |
| `scripts/video-plan.mjs` | Pure: videos per product (library + store, failed ignored), pick the fewest-videos products first, collection stats | routes, CLI |
| `src/video-worker.mjs` | Background worker: poll, start queued, download, auto-retry + stall healing, event log (no HTTP) | routes |
| `src/video-routes.mjs` | HTTP routes, request validation, settings routes, mp4 serving (Range) | `src/server.mjs` |
| `scripts/video-post.mjs` | Videos -> Posts hand-off: ONE post (draft kind `video`) per video, `post_id` in the video meta; no hosting, no network | routes |
| `scripts/reelfast-cli.mjs` | Command line over the client (no UI, no server) | user / AI / scripts |
| `ui/js/videos.js` | The Videos page: header tabs, Create tab (auto flow, settings, connection, links), polling, header chip | browser |
| `ui/js/videos-review.js` | Review area, built like Posts: sticky filter bar with counts (All / Running / To review / Approved / Failed) + search, 9:16 tile grid updated in place by id, keyboard, large preview | browser |

## Auto flow (Videos page)
1. Pick a brand: its website is scanned once (automatically if never scanned; "Scan products" refreshes). Every product gets its collection(s); products without one go to "Uncollected".
2. Pick Collection (All or one; each shows products and how many have no video), How many (no upper limit), Style, Notes. The tool picks the products: nothing is ticked by hand.
3. Videos so far per product = Reelfast library rows (done/running/queued, failed NOT counted) + app items the library does not show yet, one RF id counted once. Product identity = lower-case host (no www) + path, no query/hash/slash/collection prefix.
4. Pick order: fewest videos first (0, then 1, ...), ties by collection order then scan order; products waiting/running in the app and unavailable ones are skipped; a count above the product total goes round again (each pick counts +1).
5. "Next up" previews the picks (GET /api/videos/plan); Create posts /api/videos/auto into the same queue (concurrency, auto retry, poller unchanged). "Add specific links" (POST /api/videos/create) stays for edge cases.
CLI: `scan --brand B`, `plan --brand B [--collection C] --count N [--json]`, `auto --brand B [--collection C] --count N [--style S] [--notes T] [--go]` (dry run unless --go; --go creates straight on Reelfast, not in the app queue).

## Videos -> Posts hand-off
The video library stays separate; a video enters the posting flow only through ONE explicit step.
1. Videos page, tile "Approve" (done + downloaded, brand video; key A) or `POST /api/videos/to-post {id, caption?}`. Idempotent: a second call returns the same post.
2. It creates a normal draft `workspace/drafts/<brand>/<brand>-<date>-NN` with `kind: "video"`, `source: {kind:"reelfast", rf_id, video_dir}`, a copy of `video.mp4`, the brand's enabled channels that take a video (not Pinterest), `facebook_post_type: REEL`. Status `needs_caption` (no caption) or `ready` (caption passes the brand checks). The video meta gets `post_id`.
3. Posts page: tile with a Video badge + RF code and a playable preview; the same Approve / Drop / filters / Overview counts. Caption: written in the caption file of the first posted language (the request); other languages and edits go the usual way. Redo (image) is off for videos.
4. Approve (finalize -> writeback) writes the register entry (`video: video.mp4`, `facebook_post_type: REEL`, no image), then host-image.mjs hosts the mp4 as `video_url` (same repo/rules as images, only after approval; raw links serve mp4 as octet-stream, accepted when there is no Pages base).
5. Publish approved: metricool-mcp/csv plan it as a Reel (facebook + instagram REEL; YouTube needs a first caption line as title; Pinterest skips itself; never mixed with images), same time slots, queue/status/progress.
The tile then shows the chip "Post: POST-xx · status" (links to Posts) and moves to the Approved filter. Tests: `tests/video-post.test.mjs` (mocked hosting, dry planning only).

## CLI (no UI, no tokens)
`node scripts/reelfast-cli.mjs <command> [--json]`. Exit 0 ok, 1 error. `--json` = one JSON object per line.
- `health`: login + list page 1 latency + free Muse accounts + discovered action ids.
- `list [--status failed|running|done] [--find text]`, `get RF-id`
- `create --url U [--style S] [--notes N]`, `retry RF-id`, `download RF-id [--out file]`
- `watch [RF-id...] [--every 30] [--retry] [--max-retries 1] [--stall-min 12] [--dir D]`: polls page 1 (watches the RF ids given, else everything running), retries failed/stalled with `--retry`, downloads finished videos into the folder (default `workspace/reelfast-cli`), one line per tick, exits when nothing runs (exit 1 if something failed).

## Videos page: review like Posts
Header = the Posts toolbar: Brand select (counts, All = every brand) + Show tabs `Create videos | Running | To review | Approved | Failed` (counts) + a running/waiting text; search shows on review tabs only. Tab and brand are stored (default To review if any, else Create). The sidebar chip opens Running.
Create tab: two columns (one column under 900px). Left: Collection, Collection | How many, Create / Scan. The Videos limits (At once, Auto retries, Stuck after) and the Reelfast connection live in the app Settings page, card Videos. Right: every scanned product of the chosen brand (`GET /api/videos/product-list`), filtered by the Collection select and a search box, scrolling inside its own box, with video counts and the next picks marked `Next`. With Brand = All the tab only says to choose a brand. Review tabs: tile grid (tinted by status), key hints.
Keys (focus not in an input): arrows move, A approve, D drop, Space play/pause, Enter open large, Esc close (the panel also takes A/D/Space and Prev/Next). The 8 s refresh patches tiles in place (keyed by id; media and text parts replaced only when their HTML changed), so scroll, focus and a playing video stay.

## Default video notes
Notes are built PER VIDEO when it is queued (`scripts/video-notes.mjs`, used by both /api/videos/auto and /create): scanned product (title, type, collections) + the brand's default notes + the notes of that product's collections. The Create tab has no link box any more (`POST /api/videos/create` with items/url stays for API use; a link in the scan is composed the same, else the site's /products/<handle>.js is read once). Capped at 1000 characters. Source of the defaults: the brand override `workspace/brands/<id>.json` key `video_notes` `{ default, collections: { <handle>: note } }` (`scripts/lib.mjs`), edited in Brand Edit > Default video notes / Collection notes (`ui/js/video-notes.js`).

## Standard notes and voice
Reelfast has no voice or wardrobe field, only Notes steers Muse, so every video gets a short standard brief from ONE editable template, `config/video-notes-standard.json` (voice, goal, product facts, fidelity, wardrobe, avoid, scene, style tone; its `_about` lists the evidence). `scripts/video-notes.mjs` fills it per product, then adds brand default + collection notes + the Extra notes field. About 900 characters, hard cap 1000: the template's `trim_first` sections go first, brand/collection/extra are never cut. The Create tab Voice select (Voiceover + talking / Voiceover only / None) starts at the brand default (Brand Edit > Voice, optional own voice text) and is sent as `voice`; the product list shows the notes each next-up video will get (row tooltip). Speech sync is not guaranteed by Muse (weak audio/video sync); the voice text asks for voiceover over slow footage. Failures so far were Muse timeouts, not moderation.

## Styles and the product preview
Style "Auto (varied)" is resolved per video, server-side (`assignStyles` in `scripts/video-plan.mjs`): the 7 styles ordered by how often the brand used them (least first), handed out round and round, so a batch never repeats a style back to back. `/api/videos/plan` returns each next-up product's style and composed notes; `/api/videos/auto` queues exactly those styles. A chosen style applies to all. In the Create tab the right list shows "Next · <style>", and clicking a product opens the shared preview panel (image, collections, link, videos so far, style, voice, the exact read-only notes with character count, Prev/Next, Esc) from `GET /api/videos/preview`.

## Prepared with the scan
The notes of every scanned product are prepared ahead (`scripts/video-prepared.mjs` -> `workspace/videos/<brand>/prepared.json`, default Voice, no style) and the scan status line says "notes ready". The click preview reads them when the Voice is the brand default and no style is asked. A fingerprint of the scan, the template file and the brand's video notes marks them stale; they are rebuilt on the next read (about 1 s for 7000 products, no shop scan). Styles are never stored: the Auto rotation is recomputed from the current videos each time (so create/delete is always followed). Product image comes from the scan.

## Automatic style and voice, per product
Style and Voice are chosen by the scan so you only pick Brand, Collection (optional) and How many. Rules: `config/video-auto-rules.json` (keyword hits per style in title/type/collection + least-used rotation, never the same style twice in a row; Voice by style; edit freely, prepared data is rebuilt when it changes). The suggestion (`ranks`) is stored with the prepared notes. Order of precedence: Create form Style/Voice (if not Auto, applies to all) > the product's own choice (`workspace/videos/<brand>/product-prefs.json`, kept across rescans; set in the product preview, "Reset to auto" clears it) > scan suggestion + rotation. Voice: form > own > brand (Brand Edit > Voice, default Auto) > by style. Rows show "Next · style · voice" with a pencil for own choices. The product preview (click a row): image (+ thumbnails if the scan has several), Product, Plan (Style/Voice selects "Auto (suggested: ...)", "Make a video for this product", Reset), and the notes sent split into labelled parts with Copy and a character count. `POST /api/videos/product-pref {brand,url,style?,voice?,reset?}`; `/create` items accept `style` and `voice` per item.

## Product list is paged
`GET /api/videos/product-list?brand&collection&q&offset&limit[&next]` returns one page (default 50, max 500) plus `total`; order = next-up picks (`next` = How many), then fewest videos, then scan order. The Create tab loads page 1, then the next page when a sentinel row at the end of the box scrolls into view (IntersectionObserver); search (250 ms debounce), collection and How many reset the list. The open preview's Prev/Next keeps going into rows loaded on demand. Measured with 7355 products: first row 5.4 s / 44135 DOM nodes before, 1.5 s / 306 nodes after.

## Scan products = update
"Scan products" re-reads the shop and, as its last step, force-rebuilds everything prepared per product with the CURRENT standard (`config/video-notes-standard.json`, `config/video-auto-rules.json`, brand + collection notes), ignoring the fingerprint cache (`rebuild()` in `scripts/video-prepared.mjs`). The scan line shows "Scanning products… / Building notes with the current standard… / … · notes ready (standard updated <date time>)"; its tooltip says when the notes were built and with which standard. The fingerprint rebuild stays only as the fallback for paths that do not scan. Per-product choices (`product-prefs.json`) are never touched.
