// The capability table (scripts/networks.mjs): offline, nothing is sent anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { POST_NETWORKS, ALL_NETWORKS, evalNetwork, canonNetwork, normalizeChannelSettings, networkTable, missingConfig, DEFAULT_NETWORKS } from '../scripts/networks.mjs';

const img = { text: 'Hello', media: ['https://x.test/a.png'], video: false, config: {} };

test('table: supported networks and aliases; the rest stay listed as not supported yet', () => {
  assert.deepEqual(POST_NETWORKS, ['facebook', 'instagram', 'linkedin', 'pinterest', 'youtube']);
  assert.deepEqual(ALL_NETWORKS.filter((n) => !POST_NETWORKS.includes(n)).sort(), ['bluesky', 'gbp', 'threads', 'tiktok', 'x']);
  assert.equal(canonNetwork('twitter'), 'x');
  assert.equal(canonNetwork('GMB'), 'gbp');
  assert.deepEqual(DEFAULT_NETWORKS, ['facebook', 'instagram']);
  const t = networkTable();
  assert.equal(t.linkedin.supported, true);
  assert.equal(t.tiktok.supported, false);
  assert.equal(evalNetwork('tiktok', img).ok, false);
});

test('each supported network: data content and required fields', () => {
  assert.deepEqual(evalNetwork('facebook', img).data, { type: 'POST' });
  assert.equal(evalNetwork('instagram', { ...img, media: [] }).ok, false);
  assert.deepEqual(evalNetwork('instagram', img).data, { type: 'POST', isAiGenerated: false });
  assert.deepEqual(evalNetwork('linkedin', img).data, { type: 'post', previewIncluded: true });
  assert.match(evalNetwork('linkedin', { ...img, text: 'x'.repeat(3001) }).reason, /over the limit 3000/);
  assert.equal(evalNetwork('linkedin', { ...img, text: 'x'.repeat(3000) }).ok, true);
  assert.match(evalNetwork('pinterest', img).reason, /no Pinterest board/);
  assert.equal(evalNetwork('pinterest', { ...img, config: { board_id: '1' } }).data.boardId, '1');
  assert.match(evalNetwork('pinterest', { ...img, video: true, media: ['v.mp4'], config: { board_id: '1' } }).reason, /needs an image/);
  assert.match(evalNetwork('youtube', img).reason, /needs a video/);
  const yt = { text: 'Title line\nmore', media: ['v.mp4'], video: true };
  assert.match(evalNetwork('youtube', { ...yt, config: {} }).reason, /Made for kids/);
  assert.deepEqual(evalNetwork('youtube', { ...yt, config: { made_for_kids: 'yes', privacy: 'unlisted' } }).data, { title: 'Title line', type: 'video', privacy: 'unlisted', madeForKids: true, isAiGeneratedContent: false });
});

test('settings are whitelisted per network; missing required ones are reported', () => {
  assert.deepEqual(normalizeChannelSettings({ pinterest: { board_id: ' 99 ', junk: 'x' }, youtube: { made_for_kids: 'maybe', privacy: 'private' }, tiktok: { privacy: 'SELF_ONLY' } }), { pinterest: { board_id: '99' }, youtube: { privacy: 'private' } });
  assert.deepEqual(missingConfig('pinterest', { network: 'pinterest' }), ['Board id or exact board name']);
  assert.deepEqual(missingConfig('pinterest', { network: 'pinterest', settings: { board_id: '1' } }), []);
});

test('UI: Post to lists every supported network; "Not supported yet" only for the rest', () => {
  const html = fs.readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
  assert.match(html, /const SENDABLE = Object\.keys\(NT\)\.filter\(\(k\) => NT\[k\]\.supported\)/);
  assert.match(html, /chanList\.filter\(\(n\) => !SENDABLE\.includes\(n\)\)/);
  assert.match(html, /id="ovPub"/);
});
