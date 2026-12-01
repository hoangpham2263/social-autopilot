// The ONE capability table of the networks Metricool createScheduledPost can send to. Used by the MCP payload builder
// (metricool-mcp.mjs), the brand override/UI (lib.mjs, ui), the register checks (posts.mjs) and queue/progress.
// Dependency free (lib.mjs imports it). Keys = this tool's names (check-skill NETWORKS): twitter is "x", gmb is "gbp".
//
//   supported  false = in the table but not sendable yet (UI shows "Not supported yet"); to add a network: set supported true (or add a row)
//   metricool  name in providers[].network
//   data       key of the per-network data object in `info`
//   media      what the network needs: 'none' (text only ok), 'any' (image or video), 'image', 'video'
//   limit      text limit (characters) or null = never blocked by the tool (X: depends on the plan, Metricool answers the error)
//   max_media  most media items, or null
//   config     optional brand fields (Brand settings > Post to): { key, label, type, required?, options? }
//   hint       short text shown next to the network checkbox

const clip = (s, n) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, n).join('').trim();
const firstLine = (text, n) => clip(String(text || '').split(/\r?\n/).find((l) => l.trim()) || '', n);
const LANG = { vn: 'vi', en: 'en' };

export const NETWORK_SPECS = {
  facebook: { metricool: 'facebook', label: 'Facebook', data: 'facebookData', media: 'none', limit: 63206, max_media: null, config: [], hint: '' },
  instagram: { metricool: 'instagram', label: 'Instagram', data: 'instagramData', media: 'any', limit: 2200, max_media: null, config: [], hint: 'Needs an image or video.' },
  linkedin: { metricool: 'linkedin', label: 'LinkedIn', data: 'linkedinData', media: 'none', limit: 3000, max_media: 9, config: [], hint: '' },
  pinterest: { metricool: 'pinterest', label: 'Pinterest', data: 'pinterestData', media: 'image', limit: 500, max_media: 5,
    config: [{ key: 'board_id', label: 'Board id or exact board name', type: 'text', required: true }, { key: 'link', label: 'Pin link (optional)', type: 'url' }], hint: 'Needs images and a board.' },
  youtube: { metricool: 'youtube', label: 'YouTube', data: 'youtubeData', media: 'video', limit: 5000, max_media: 1,
    config: [{ key: 'made_for_kids', label: 'Made for kids?', type: 'select', required: true, options: [['no', 'No'], ['yes', 'Yes']] }, { key: 'privacy', label: 'Privacy', type: 'select', options: [['public', 'Public'], ['unlisted', 'Unlisted'], ['private', 'Private']] }],
    hint: 'Video posts only; images are skipped.' },
  tiktok: { supported: false, metricool: 'tiktok', label: 'TikTok', data: 'tiktokData', media: 'any', limit: 2200, max_media: null,
    config: [{ key: 'privacy', label: 'Privacy', type: 'select', options: [['PUBLIC_TO_EVERYONE', 'Public'], ['FOLLOWER_OF_CREATOR', 'Followers'], ['MUTUAL_FOLLOW_FRIENDS', 'Friends'], ['SELF_ONLY', 'Only me']] }], hint: 'Needs an image or video.' },
  bluesky: { supported: false, metricool: 'bluesky', label: 'Bluesky', data: 'blueskyData', media: 'none', limit: 300, max_media: 4, config: [], hint: 'Captions over 300 characters are skipped.' },
  threads: { supported: false, metricool: 'threads', label: 'Threads', data: 'threadsData', media: 'none', limit: 500, max_media: null, config: [], hint: 'Captions over 500 characters are skipped.' },
  x: { supported: false, metricool: 'twitter', label: 'X', data: 'twitterData', media: 'none', limit: null, max_media: 4, config: [], hint: 'Long captions depend on your X plan.' },
  gbp: { supported: false, metricool: 'gmb', label: 'Google Business', data: 'gmbData', media: 'none', limit: 1500, max_media: null,
    config: [{ key: 'type', label: 'Post type', type: 'select', options: [['publication', 'Update (text)'], ['photo', 'Photo (media only)']] }], hint: 'Captions over 1500 characters are skipped.' },
};

export const ALL_NETWORKS = Object.keys(NETWORK_SPECS);
export const POST_NETWORKS = ALL_NETWORKS.filter((k) => NETWORK_SPECS[k].supported !== false);
// Networks ticked by default when a brand has no override yet (Sync Metricool never enables anything else).
export const DEFAULT_NETWORKS = ['facebook', 'instagram'];
const ALIAS = { twitter: 'x', gmb: 'gbp' };
export const canonNetwork = (n) => { const k = String(n || '').trim().toLowerCase(); return ALIAS[k] || k; };
export const specOf = (n) => NETWORK_SPECS[canonNetwork(n)] || null;
export const isPostNetwork = (n) => POST_NETWORKS.includes(canonNetwork(n));

// Channel settings the person can set per network (override.channel_settings[network] and/or brand.json channels[] fields).
export function normalizeChannelSettings(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [net, v] of Object.entries(input)) {
    const spec = specOf(net);
    if (!spec || spec.supported === false || !v || typeof v !== 'object') continue;
    const keep = {};
    for (const f of spec.config) {
      const raw = String(v[f.key] ?? '').trim();
      if (!raw) continue;
      if (f.type === 'select') { if (f.options.some(([o]) => o === raw)) keep[f.key] = raw; }
      else if (f.type === 'url') { try { if (new URL(raw).protocol === 'https:') keep[f.key] = raw; } catch {} }
      else keep[f.key] = raw.slice(0, 200);
    }
    if (Object.keys(keep).length) out[canonNetwork(net)] = keep;
  }
  return out;
}
// A channel's effective settings: brand.json fields on the channel, overridden by its `settings` (from the tool's override).
export const channelConfig = (channel) => ({ ...(channel || {}), ...((channel && channel.settings) || {}) });

// Can this post go to this network? ctx: { text, media: [url], video: bool, lang, config, facebookType }.
// -> { ok: true, data } (the per-network object for info) | { ok: false, reason, over?: true } (skip this network for this post).
export function evalNetwork(net, ctx) {
  const key = canonNetwork(net), spec = NETWORK_SPECS[key];
  if (!spec || spec.supported === false) return { ok: false, reason: `unknown or unsupported network ${net}` };
  const { text = '', media = [], video = false, config = {} } = ctx;
  const len = Array.from(text).length;
  const skip = (reason, extra = {}) => ({ ok: false, reason: `skipped ${key}: ${reason}`, ...extra });
  if (spec.media === 'video' && !video) return skip('needs a video');
  if (spec.media === 'image' && (video || !media.length)) return skip('needs an image');
  if (spec.media === 'any' && !media.length) return skip('needs an image or a video');
  if (spec.max_media && media.length > spec.max_media) return skip(`${media.length} media, at most ${spec.max_media}`);
  const gbpPhoto = key === 'gbp' && config.type === 'photo';
  if (!gbpPhoto && spec.limit && len > spec.limit) return skip(`caption has ${len} characters, over the limit ${spec.limit}`, { over: true });
  switch (key) {
    case 'facebook': return { ok: true, data: { type: ctx.facebookType || (video ? 'REEL' : 'POST') } };
    case 'instagram': return { ok: true, data: { type: video ? 'REEL' : 'POST', isAiGenerated: false } };
    case 'linkedin': return { ok: true, data: { type: 'post', previewIncluded: true } }; // publishImagesAsPDF stays unset (false)
    case 'x': return { ok: true, data: { tags: [] } };
    case 'threads': return { ok: true, data: {} };
    case 'bluesky': {
      const langs = [...new Set(String(ctx.lang || 'en').split('+').map((l) => LANG[l] || l).filter(Boolean))];
      return { ok: true, data: { postLanguages: langs.length ? langs : ['en'] } };
    }
    case 'gbp': {
      const type = config.type === 'photo' ? 'photo' : 'publication';
      return { ok: true, data: { type } };
    }
    case 'pinterest': {
      const board = String(config.board_id || '').trim();
      if (!board) return skip('no Pinterest board set (Brand settings > Post to)');
      const d = { boardId: board, pinTitle: firstLine(text, 100) };
      if (!d.pinTitle) delete d.pinTitle;
      if (config.link) d.pinLink = String(config.link);
      return { ok: true, data: d };
    }
    case 'youtube': {
      if (config.made_for_kids !== 'yes' && config.made_for_kids !== 'no' && config.made_for_kids !== true && config.made_for_kids !== false) return skip('set "Made for kids?" in Brand settings > Post to');
      const title = firstLine(text, 100);
      if (!title) return skip('the caption has no first line to use as the video title');
      const kids = config.made_for_kids === 'yes' || config.made_for_kids === true;
      return { ok: true, data: { title, type: 'video', privacy: ['public', 'unlisted', 'private'].includes(config.privacy) ? config.privacy : 'public', madeForKids: kids, isAiGeneratedContent: false } };
    }
    case 'tiktok': {
      const priv = ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'].includes(config.privacy) ? config.privacy : 'PUBLIC_TO_EVERYONE';
      return { ok: true, data: { privacyOption: priv, title: firstLine(text, 90), disableComment: false, disableDuet: false, disableStitch: false, commercialContentThirdParty: false, commercialContentOwnBrand: false, autoAddMusic: false } };
    }
    default: return { ok: false, reason: `unknown network ${net}` };
  }
}

// What the UI needs (no functions): the whole table, supported or not.
export const networkTable = () => Object.fromEntries(Object.entries(NETWORK_SPECS).map(([k, s]) => [k, { label: s.label, supported: s.supported !== false, media: s.media, limit: s.limit, config: s.config, hint: s.hint }]));
// The required settings a channel still lacks (for the "Needs setup" hints): [] when it is ready.
export function missingConfig(net, channel) {
  const spec = specOf(net), cfg = channelConfig(channel);
  return spec ? spec.config.filter((f) => f.required && !String(cfg[f.key] ?? '').trim()).map((f) => f.label) : [];
}
