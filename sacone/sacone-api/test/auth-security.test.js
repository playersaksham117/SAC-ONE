/**
 * Sign-in security on a throwaway SQLite database: hashed session tokens, the forced change of the
 * setup password, and the lockout after repeated wrong passwords.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-auth-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
// Throwaway admin for the scratch database only.
const EMAIL = 'auth-test@example.invalid';
const SETUP_PASSWORD = 'setup-pass-for-tests';
process.env.DEFAULT_ADMIN_EMAIL = EMAIL;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP_PASSWORD;

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { getCoreDatabase, closeDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');

let server;
let base;
const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

before(async () => {
  await runDatabaseSetup();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the setup password signs in but must be changed before anything else', async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: SETUP_PASSWORD } });
  assert.equal(login.status, 200);
  const { token, mustChangePassword } = login.body.data;
  assert.equal(mustChangePassword, true);

  // the database never holds the token itself
  const rows = getCoreDatabase().prepare('SELECT token FROM sessions').all().map((r) => r.token);
  assert.ok(!rows.includes(token));
  assert.ok(rows.every((t) => t.startsWith('sha256:')));

  assert.equal((await call('GET', '/api/auth/me', { token })).status, 200);
  const blocked = await call('GET', '/api/products', { token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error?.code ?? blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');

  const same = await call('PUT', '/api/auth/me/password', { token, body: { currentPassword: SETUP_PASSWORD, newPassword: SETUP_PASSWORD } });
  assert.equal(same.status, 400);
  const changed = await call('PUT', '/api/auth/me/password', { token, body: { currentPassword: SETUP_PASSWORD, newPassword: 'a-new-strong-pass' } });
  assert.equal(changed.status, 200);
  const me = await call('GET', '/api/auth/me', { token });
  assert.equal(me.body.data.mustChangePassword, false);
});

test('five wrong passwords lock the account for a while', async () => {
  for (let i = 0; i < 5; i += 1) {
    const r = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: `wrong-${i}` } });
    assert.equal(r.status, 401);
  }
  const locked = await call('POST', '/api/auth/login', { body: { email: EMAIL, password: 'a-new-strong-pass' } });
  assert.equal(locked.status, 429);
});

test('a session stored before hashing still works and is hashed on use', async () => {
  const db = getCoreDatabase();
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL);
  const legacy = 'legacy-token-' + Date.now();
  db.prepare(`INSERT INTO sessions (id, user_id, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run('legacy-1', user.id, legacy, new Date(Date.now() + 3600_000).toISOString(), new Date().toISOString());
  const me = await call('GET', '/api/auth/me', { token: legacy });
  assert.equal(me.status, 200);
  const stored = db.prepare("SELECT token FROM sessions WHERE id = 'legacy-1'").get().token;
  assert.ok(stored.startsWith('sha256:'));
  assert.equal((await call('GET', '/api/auth/me', { token: legacy })).status, 200);
});

test('health check reveals only up / down', async () => {
  const r = await call('GET', '/health');
  assert.deepEqual(Object.keys(r.body).sort(), ['database', 'service', 'status', 'timestamp']);
});
