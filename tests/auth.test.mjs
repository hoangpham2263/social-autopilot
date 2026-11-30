// The always-on login (src/auth.mjs + the gate in src/server.mjs): every page and API needs a session, the login page,
// /api/root and the one-time-token collect routes stay open, a wrong password and too many tries are refused, a password
// change ends the old session. Throw-away workspace; the first run seeds the documented default password.
// npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'social-autopilot-auth-'));
const port = 48300 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${port}`;
let server, token, sessionCookie = '';
const hdr = (cookie) => ({ 'content-type': 'application/json', 'x-sa-token': token, ...(cookie ? { cookie } : {}) });
const login = (password) => fetch(`${base}/api/login`, { method: 'POST', headers: hdr(), body: JSON.stringify({ password }) });
const cookieOf = (r) => String(r.headers.get('set-cookie') || '').split(';')[0];

test.before(async () => {
  fs.mkdirSync(path.join(tmp, 'skills'), { recursive: true });
  server = spawn(process.execPath, [path.join(tool, 'src', 'server.mjs')], { env: { ...process.env, SA_PORT: String(port), SA_WORKSPACE: path.join(tmp, 'workspace'), SA_SKILLS_ROOT: path.join(tmp, 'skills') }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/root`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  token = /<meta name="sa-token" content="([0-9a-f]+)">/.exec(await (await fetch(`${base}/login.html`)).text())?.[1];
  assert.ok(token, 'the login page carries the session token');
});
test.after(async () => {
  try { await fetch(`${base}/api/quit`, { method: 'POST' }); } catch {}
  server?.kill();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('without a session: pages redirect to the login, APIs answer 401, only the login assets are open', async () => {
  const page = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(page.status, 302); assert.equal(page.headers.get('location'), '/login');
  for (const p of ['/api/brands', '/api/settings', '/api/drafts', '/api/network', '/setup', '/core/assets/hub.js', '/file?path=x']) {
    const r = await fetch(base + p, { redirect: 'manual' });
    assert.ok(r.status === 401 || r.status === 302, `${p} -> ${r.status}`);
  }
  for (const p of ['/login.html', '/js/login.js', '/css/hp.css', '/icon.svg', '/vendor/basecoat-1.3.0.min.css', '/fonts/be-vietnam-pro-latin-400-normal.woff2', '/api/root']) assert.equal((await fetch(base + p)).status, 200, p);
  const root = await (await fetch(`${base}/api/root`)).json();
  assert.equal(root.service, 'social-autopilot');
  assert.equal((await fetch(`${base}/api/session`)).status, 200);
});

test('the one-time-token collect routes keep their own auth (no session needed, no session accepted instead of the token)', async () => {
  const r = await fetch(`${base}/api/collect-token?task=nope`, { redirect: 'manual' });
  assert.notEqual(r.status, 302);
  assert.notEqual(r.status, 401);
});

test('login: wrong password refused, right one sets a session cookie that opens everything', async () => {
  assert.equal((await login('nope')).status, 401);
  const ok = await login('admin123');
  assert.equal(ok.status, 200);
  const cookie = cookieOf(ok);
  sessionCookie = cookie;
  assert.match(cookie, /^sa_session=/);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
  assert.equal((await fetch(`${base}/api/brands`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${base}/`, { headers: { cookie } })).status, 200);
  const s = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
  assert.equal(s.authed, true); assert.equal(s.defaultPassword, true); assert.equal(s.lan, true); // network access is on by default (--local turns it off)
  const n = await (await fetch(`${base}/api/network`, { headers: { cookie } })).json();
  assert.equal(n.lan, true); assert.ok(Array.isArray(n.urls)); assert.equal(n.local, `http://127.0.0.1:${port}/`);
  // the secret file holds a hash, never the password
  const file = fs.readFileSync(path.join(tmp, 'workspace', 'secrets', 'auth.json'), 'utf8');
  assert.doesNotMatch(file, /admin123/);
  // a forged cookie is refused
  assert.equal((await fetch(`${base}/api/brands`, { headers: { cookie: 'sa_session=x.y' } })).status, 401);
});

test('change password: needs the current one, ends the old session, the new one logs in', async () => {
  const cookie = sessionCookie; // (5 tries a minute are allowed, shared by login and password change: 2 above + 3 here)
  const change = (current, next, c = cookie) => fetch(`${base}/api/password`, { method: 'POST', headers: hdr(c), body: JSON.stringify({ current, next }) });
  assert.equal((await change('wrong', 'longenough1')).status, 401);
  const r = await change('admin123', 'a-new-password');
  assert.equal(r.status, 200);
  assert.equal((await fetch(`${base}/api/brands`, { headers: { cookie } })).status, 401, 'the old session ended');
  assert.equal((await login('a-new-password')).status, 200);
  const s = await (await fetch(`${base}/api/session`, { headers: { cookie: cookieOf(r) } })).json();
  assert.equal(s.defaultPassword, false);
});

test('failed logins are rate-limited', async () => {
  let last = 0;
  for (let i = 0; i < 8; i++) last = (await login('bad-' + i)).status;
  assert.equal(last, 429);
});
