/**
 * Staff (App only) logins and no-login employees, over HTTP on a throwaway database:
 * the app-only role signs in to the Staff app but never the ERP or Owner; a no-login employee
 * cannot sign in at all, is hidden from Users, and can be given an app login later.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-hr-app-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'hr-app-owner@example.invalid';
const SETUP = 'setup-pass-for-tests';
process.env.DEFAULT_ADMIN_EMAIL = OWNER;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP;
const PASS = 'test-pass-1234';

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
  const json = await res.json().catch(() => null);
  return { status: res.status, data: json?.data, error: json?.error };
};
const must = async (method, url, opts) => {
  const r = await call(method, url, opts);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${r.error?.message}`);
  return r.data;
};
const login = async (email, password = PASS) => (await must('POST', '/api/auth/login', { body: { email, password } })).token;

const call2 = async (method, url, { token, body, app } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(app ? { 'x-sacone-app': app } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, data: json?.data, error: json?.error };
};
const userCount = () => getCoreDatabase().prepare('SELECT COUNT(*) AS n FROM users').get().n;
const t = {};

before(async () => {
  await runDatabaseSetup();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const first = await login(OWNER, SETUP);
  await must('PUT', '/api/auth/me/password', { token: first, body: { currentPassword: SETUP, newPassword: PASS } });
  t.owner = await login(OWNER);
  const roles = await must('GET', '/api/roles', { token: t.owner });
  t.roles = Object.fromEntries(roles.map((r) => [r.slug, r.id]));
  await must('POST', '/api/users', { token: t.owner, body: { email: 'mgr@example.invalid', password: PASS, fullName: 'Manager One', roleId: t.roles.manager } });
  t.manager = await login('mgr@example.invalid');
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Staff (App only) is a built-in role with only self-service rights', () => {
  assert.ok(t.roles.staff_app, 'role exists in the firm');
  const keys = getCoreDatabase().prepare(`SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = ? ORDER BY 1`).all(t.roles.staff_app).map((r) => r.permission_key);
  assert.deepEqual(keys, ['attendance.self.create', 'attendance.self.view', 'hr.self.create', 'hr.self.view']);
});

test('an app-only login signs in to the Staff app but not the ERP or Owner', async () => {
  const user = await must('POST', '/api/users', { token: t.owner, body: { email: 'driver@example.invalid', password: PASS, fullName: 'Ravi Driver', roleId: t.roles.staff_app } });
  await must('POST', '/api/hr/employees', { token: t.owner, body: { userId: user.id, designation: 'DRIVER', salary: 15000 } });
  for (const app of ['erp', 'owner']) {
    const r = await call2('POST', '/api/auth/login', { app, body: { email: 'driver@example.invalid', password: PASS } });
    assert.equal(r.status, 403, app);
    assert.equal(r.error?.code, 'STAFF_APP_ONLY');
  }
  const wrong = await call2('POST', '/api/auth/login', { app: 'erp', body: { email: 'driver@example.invalid', password: 'wrong-password-1' } });
  assert.equal(wrong.status, 401, 'a wrong password says nothing about the role');
  const token = await login('driver@example.invalid');
  const me = await must('GET', '/api/me/profile', { token });
  assert.equal(me.employee?.designation ?? me.designation, 'DRIVER');
  await must('POST', '/api/me/attendance/check-in', { token, body: {} });
  for (const url of ['/api/hr/employees', '/api/products', '/api/customers', '/api/attendance/register']) {
    assert.equal((await call('GET', url, { token })).status, 403, url);
  }
});

test('a no-login employee: added by HR, hidden from Users, cannot sign in, can get an app login later', async () => {
  const before = userCount();
  const emp = await must('POST', '/api/hr/employees', { token: t.manager, body: { noLogin: true, fullName: 'shyam helper', designation: 'HELPER', payType: 'daily', salary: 600 } });
  assert.equal(emp.hasLogin, false);
  assert.equal(emp.email, null);
  assert.equal(emp.fullName, 'SHYAM HELPER');
  assert.equal(userCount(), before + 1);
  const placeholder = getCoreDatabase().prepare('SELECT email FROM users WHERE id = ?').get(emp.userId).email;
  assert.match(placeholder, /@nologin\.sacone\.invalid$/);

  const users = await must('GET', '/api/users', { token: t.owner });
  assert.ok(!users.some((u) => u.id === emp.userId), 'not in Users');
  const linkable = await must('GET', '/api/hr/employees/linkable-users', { token: t.owner });
  assert.ok(!linkable.some((u) => u.id === emp.userId), 'not offered for linking');
  const r = await call('POST', '/api/auth/login', { body: { email: placeholder, password: PASS } });
  assert.equal(r.status, 401);

  // a rejected form (duplicate code) creates no login
  const dup = await call('POST', '/api/hr/employees', { token: t.manager, body: { noLogin: true, fullName: 'Another', code: emp.code } });
  assert.equal(dup.status, 409);
  assert.equal(userCount(), before + 1);

  // rename while still without a login
  const renamed = await must('PUT', `/api/hr/employees/${emp.id}`, { token: t.manager, body: { fullName: 'Shyam Lal' } });
  assert.equal(renamed.fullName, 'SHYAM LAL');

  // later: give them the phone app
  const bad = await call('POST', `/api/hr/employees/${emp.id}/app-login`, { token: t.manager, body: { email: 'shyam@firm.staff', password: 'short' } });
  assert.equal(bad.status, 400);
  const given = await must('POST', `/api/hr/employees/${emp.id}/app-login`, { token: t.manager, body: { email: 'shyam@firm.staff', password: PASS } });
  assert.equal(given.hasLogin, true);
  assert.equal(given.email, 'shyam@firm.staff');
  assert.equal(given.roleName, 'Staff (App only)');
  assert.equal((await call2('POST', '/api/auth/login', { app: 'erp', body: { email: 'shyam@firm.staff', password: PASS } })).status, 403);
  const token = await login('shyam@firm.staff');
  assert.equal((await must('GET', '/api/me/profile', { token })).employee?.code ?? emp.code, emp.code);
  const again = await call('POST', `/api/hr/employees/${emp.id}/app-login`, { token: t.manager, body: { email: 'x@firm.staff', password: PASS } });
  assert.equal(again.status, 409, 'only for employees without a login');
});
