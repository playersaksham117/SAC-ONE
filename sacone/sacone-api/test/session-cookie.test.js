/**
 * Web sessions in an httpOnly cookie on a throwaway SQLite database: the cookie is set at sign-in,
 * honoured only with X-Sacone-App (CSRF guard), kept apart per app, cleared at sign-out, and works
 * for the live-update stream. Bearer tokens keep working for SAC-POS and scripts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-cookie-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
// Throwaway admin for the scratch database only.
const EMAIL = 'cookie-test@example.invalid';
const SETUP_PASSWORD = 'setup-pass-for-cookie-tests';
const PASSWORD = 'a-new-strong-cookie-pass';
process.env.DEFAULT_ADMIN_EMAIL = EMAIL;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP_PASSWORD;

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { closeDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');

let server;
let base;
const ORIGIN = 'http://localhost:3000';

const call = async (method, url, { token, cookie, app, body, origin } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookie) headers.cookie = cookie;
  if (app) headers['x-sacone-app'] = app;
  if (origin) headers.origin = origin;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
};

/** name=value of a Set-Cookie line, plus the line itself. */
const sessionCookie = (res, name) => {
  const line = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  return line ? { line, pair: line.split(';')[0] } : null;
};

before(async () => {
  await runDatabaseSetup();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  // Leave the setup password behind once (Bearer, like a script would).
  const first = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: SETUP_PASSWORD } });
  const changed = await call('PUT', '/api/auth/me/password', {
    token: first.body.data.token,
    body: { currentPassword: SETUP_PASSWORD, newPassword: PASSWORD },
  });
  assert.equal(changed.status, 200);
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

const erpLogin = () => call('POST', '/api/auth/login', { app: 'erp', origin: ORIGIN, body: { email: EMAIL, password: PASSWORD } });

test('an ERP sign-in sets an httpOnly SameSite=Lax cookie and keeps the token out of the body', async () => {
  const login = await erpLogin();
  assert.equal(login.status, 200);
  assert.equal(login.body.data.token, undefined);
  assert.ok(login.body.data.user);
  const c = sessionCookie(login, 'sacone_erp_session');
  assert.ok(c, 'cookie set');
  assert.match(c.line, /HttpOnly/i);
  assert.match(c.line, /SameSite=Lax/i);
  assert.match(c.line, /Path=\/api/);
  assert.doesNotMatch(c.line, /Secure/); // plain http here
  assert.equal(login.headers.get('access-control-allow-credentials'), 'true');

  const me = await call('GET', '/api/auth/me', { cookie: c.pair, app: 'erp' });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.email, EMAIL);
});

test('the cookie is marked Secure behind the HTTPS gateway', async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sacone-app': 'erp', 'x-forwarded-proto': 'https' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert.equal(res.status, 200);
  assert.match(sessionCookie(res, 'sacone_erp_session').line, /;\s*Secure/);
});

test('the cookie alone (no X-Sacone-App header) is not a session — cross-site forms get nothing', async () => {
  const c = sessionCookie(await erpLogin(), 'sacone_erp_session');
  const me = await call('GET', '/api/auth/me', { cookie: c.pair });
  assert.equal(me.status, 401);
  const post = await call('POST', '/api/auth/logout', { cookie: c.pair });
  assert.equal(post.status, 401);
  // …and the session is still alive for the real app
  assert.equal((await call('GET', '/api/auth/me', { cookie: c.pair, app: 'erp' })).status, 200);
});

test('a sign-in without X-Sacone-App sets no cookie (no login CSRF)', async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(login.status, 200);
  assert.equal(login.headers.getSetCookie().length, 0);
});

test('ERP and Owner cookies are separate: one app header never reads the other app\'s cookie', async () => {
  const c = sessionCookie(await erpLogin(), 'sacone_erp_session');
  const asOwner = await call('GET', '/api/auth/me', { cookie: c.pair, app: 'owner' });
  assert.equal(asOwner.status, 401);
  // an unknown app name is ignored too
  assert.equal((await call('GET', '/api/auth/me', { cookie: c.pair, app: 'evil' })).status, 401);
});

test('a disallowed origin fails the CORS preflight for the X-Sacone-App header', async () => {
  const res = await fetch(`${base}/api/auth/logout`, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://attacker.example',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'x-sacone-app,content-type',
    },
  });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('sign-out clears the cookie and ends the session', async () => {
  const c = sessionCookie(await erpLogin(), 'sacone_erp_session');
  const out = await call('POST', '/api/auth/logout', { cookie: c.pair, app: 'erp' });
  assert.equal(out.status, 200);
  const cleared = sessionCookie(out, 'sacone_erp_session');
  assert.ok(cleared);
  assert.match(cleared.line, /Max-Age=0/);
  assert.match(cleared.line, /HttpOnly/i);
  assert.equal((await call('GET', '/api/auth/me', { cookie: c.pair, app: 'erp' })).status, 401);
});

test('state-changing requests work with the cookie and the app header', async () => {
  const c = sessionCookie(await erpLogin(), 'sacone_erp_session');
  const firms = await call('GET', '/api/auth/firms', { cookie: c.pair, app: 'erp' });
  assert.equal(firms.status, 200);
  const firmId = firms.body.data[0]?.id;
  assert.ok(firmId);
  const picked = await call('POST', '/api/auth/select-firm', { cookie: c.pair, app: 'erp', body: { firmId } });
  assert.equal(picked.status, 200);
  assert.equal(picked.body.data.firm?.id, firmId);
  // the same request from a cross-site form (cookie, no header) is refused
  const forged = await call('POST', '/api/auth/select-firm', { cookie: c.pair, body: { firmId } });
  assert.equal(forged.status, 401);
});

test('the live-update stream (SSE) accepts the cookie session', async () => {
  const c = sessionCookie(await erpLogin(), 'sacone_erp_session');
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/events`, {
    headers: { cookie: c.pair, 'x-sacone-app': 'erp', accept: 'text/event-stream' },
    signal: ctrl.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  while (!text.includes('event: ready')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += value;
  }
  ctrl.abort();
  assert.match(text, /event: ready/);

  const noHeader = await fetch(`${base}/api/events`, { headers: { cookie: c.pair } });
  assert.equal(noHeader.status, 401);
});

test('Bearer tokens still work for SAC-POS and scripts', async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  const { token } = login.body.data;
  assert.ok(token);
  assert.equal((await call('GET', '/api/auth/me', { token })).status, 200);
  // a Bearer token wins over a stale cookie
  assert.equal((await call('GET', '/api/auth/me', { token, cookie: 'sacone_erp_session=stale', app: 'erp' })).status, 200);
  const out = await call('POST', '/api/auth/logout', { token });
  assert.equal(out.status, 200);
  assert.equal(out.headers.getSetCookie().length, 0);
});
