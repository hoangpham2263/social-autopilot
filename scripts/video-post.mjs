// Videos -> Posts hand-off. ONE job: turn a finished, downloaded Reelfast video into ONE post in the normal Posts flow
// (a draft with kind "video", status needs_caption or ready; Approve -> register entry with video + facebook_post_type REEL -> host-image
// hosts the mp4 as video_url -> metricool-mcp/csv plan it as a Reel). The video library (workspace/videos) only gets `post_id` in the item's meta.
// Never hosts, never touches Metricool or any network. Called by src/video-routes.mjs (POST /api/videos/to-post).
import fs from 'node:fs';
import path from 'node:path';
import { draftsRoot, workspace, loadBrand, readJson, writeJson, today, stamp, setStatus } from './lib.mjs';
import { checkDraft } from './draft-lib.mjs';
import { specOf, isPostNetwork } from './networks.mjs';
import { readIndex, saveItem, videoFile, hasFile, videoDir } from './videos.mjs';

// The post a video already has: { id, status, post } (post = POST-xx once approved) or null.
export function postOf(it) {
  if (!it?.post_id) return null;
  const dir = path.join(draftsRoot, String(it.brand), String(it.post_id));
  const st = readJson(path.join(dir, 'status.json'), null);
  if (!fs.existsSync(path.join(dir, 'draft.json'))) return null;
  return { id: it.post_id, status: st?.status || 'preparing', post: st?.brand_post?.id || '' };
}

export function videoToPost({ id, caption = '' }) {
  const it = readIndex().items.find((x) => x.id === id);
  if (!it) throw new Error('Unknown video.');
  const have = postOf(it);
  if (have) return { ok: true, created: false, ...have };
  if (it.status !== 'done') throw new Error('The video is not finished yet.');
  if (!hasFile(it)) throw new Error('Download the video to this computer first.');
  if (!it.brand || it.brand === 'adhoc') throw new Error('An ad hoc video has no brand: make the video for a brand to create a post.');
  const brand = loadBrand(it.brand);
  const text = String(caption || '').replace(/\r\n/g, '\n').trim();
  const day = today(brand.timezone).replace(/-/g, '');
  const brandDrafts = path.join(draftsRoot, brand.id);
  fs.mkdirSync(brandDrafts, { recursive: true });
  let n = fs.readdirSync(brandDrafts).filter((d) => d.startsWith(`${brand.id}-${day}-`)).length + 1, draftId, dir;
  do { draftId = `${brand.id}-${day}-${String(n++).padStart(2, '0')}`; dir = path.join(brandDrafts, draftId); } while (fs.existsSync(dir));
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.copyFileSync(videoFile(it), path.join(dir, 'video.mp4'));
    // Every enabled channel that can take a video (Pinterest needs images; YouTube skips itself without a title at plan time).
    const networks = (brand.social.channels || []).filter((x) => x.enabled && isPostNetwork(x.network) && specOf(x.network).media !== 'image').map((x) => ({ network: x.network, account: x.account || '', url: x.url || '', lang: [].concat(x.lang || []) }));
    const langs = brand.languages, review = brand.review_languages || [];
    const draft = {
      id: draftId, kind: 'video', brand: brand.id, brand_name: brand.brand, brand_dir: brand.dir, created: stamp(),
      idea: { run: 'reelfast', id: it.rf_id, product_type: it.product_title || it.rf_id, scene: '', angle: 'Reelfast video' },
      inspiration: { run: 'reelfast', ref: it.rf_id, source: 'reelfast', source_shop: '', source_url: it.product_url || '', post_url: '' },
      source: { kind: 'reelfast', rf_id: it.rf_id, video_dir: path.relative(workspace, videoDir(it.brand, it.rf_id)).split(path.sep).join('/') },
      video: 'video.mp4', image_mode: 'video', facebook_post_type: 'REEL', instagram_post_type: 'REEL',
      networks, languages: langs, review_languages: review, language_mode: brand.social.language_policy?.mode || 'single',
      captions: Object.fromEntries([...langs, ...review].map((l) => [l, `content-${l}.txt`])), custom_text: false,
    };
    writeJson(path.join(dir, 'draft.json'), draft);
    if (text && langs[0]) fs.writeFileSync(path.join(dir, `content-${langs[0]}.txt`), text + '\n');
    // The same automatic checks as any post (captions: footer, hashtag, no Markdown, no AI label). No caption yet = needs_caption, nothing to check.
    const problems = text ? checkDraft(dir, draft, {}).problems : [];
    const ready = !!text && !problems.length;
    setStatus(dir, ready ? 'ready' : 'needs_caption', { problems, error: '' });
    saveItem({ ...it, post_id: draftId }); // one-to-one: the video row shows this post from now on
    return { ok: true, created: true, id: draftId, status: ready ? 'ready' : 'needs_caption', post: '', problems };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
