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
- Retries: network/5xx/timeouts retried by the client (3 tries, short backoff); `failed` jobs are retried with `retryVideo` at most once automatically, then left for the user.
- Health check = login OK + list page 1 OK + free accounts > 0; show it before a batch.
- Action ids change when Reelfast is rebuilt: they are discovered at runtime from the JS chunks (fallback: known ids). A 500 on create means re-discover once.
- Titles from Reelfast can be "404 Not Found": keep our own product title.
- Never call the first form on the home page (it is the logout form).
