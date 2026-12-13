/**
 * SACONE Owner open access (`npm run owner-key -- open`): the Owner app's own books open with no
 * sign-in, and nothing else in the API does. Runs on a throwaway SQLite database.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-owner-open-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.OWNER_BOOKS_PATH = path.join(dir, 'owner-books.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
process.env.DEFAULT_ADMIN_EMAIL = 'owner-open-test@example.invalid';
process.env.DEFAULT_ADMIN_PASSWORD = 'setup-pass-for-owner-open-tests';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { closeDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');
const { setOwnerOpenAccess } = await import('../src/services/owner-key.js');
const { closeOwnerBooks } = await import('../src/owner-books/db.js');

let server;
let base;
const get = async (url, app) => {
  const res = await fetch(base + url, { headers: app ? { 'x-sacone-app': app } : {} });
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
  closeOwnerBooks();
  closeDatabase();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
});

test('closed: the owner books need the owner sign-in', async () => {
  setOwnerOpenAccess(false);
  assert.equal((await get('/api/auth/owner-open')).body.data.open, false);
  assert.equal((await get('/api/owner-books/tax-pref', 'owner')).status, 401);
});

test('open: the Owner app opens its books with no sign-in, and nothing else opens', async () => {
  setOwnerOpenAccess(true);
  assert.equal((await get('/api/auth/owner-open')).body.data.open, true);
  assert.equal((await get('/api/owner-books/tax-pref', 'owner')).status, 200);
  assert.equal((await get('/api/owner-books/categories', 'owner')).status, 200);
  // only from the Owner app (its X-Sacone-App header)
  assert.equal((await get('/api/owner-books/tax-pref')).status, 401);
  assert.equal((await get('/api/owner-books/tax-pref', 'erp')).status, 401);
  // the ERP stays signed-in only
  for (const url of ['/api/auth/me', '/api/users', '/api/pos/sales', '/api/firms']) {
    assert.equal((await get(url, 'owner')).status, 401, url);
  }
  setOwnerOpenAccess(false);
  assert.equal((await get('/api/owner-books/tax-pref', 'owner')).status, 401);
});
