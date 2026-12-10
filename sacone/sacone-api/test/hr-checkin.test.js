/**
 * Check-in methods: the live manager code, fingerprint (phone) and fingerprint attendance machines
 * (ZKTeco / eSSL ADMS push), over HTTP on a throwaway database.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-hr-checkin-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'hr-checkin-owner@example.invalid';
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

const { istDate } = await import('../src/core/ist.js');
const { resetCheckinThrottle } = await import('../src/services/checkin.js');
const raw = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'text/plain' }, body });
  return { status: res.status, text: await res.text() };
};
const employee = async (email, fullName, extra = {}) => {
  const user = await must('POST', '/api/users', { token: t.owner, body: { email, password: PASS, fullName, roleId: t.roles.staff_app } });
  const emp = await must('POST', '/api/hr/employees', { token: t.owner, body: { userId: user.id, ...extra } });
  return { emp, token: await login(email) };
};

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

test('managers read the live check-in code; staff cannot', async () => {
  const c = await must('GET', '/api/hr/checkin-code', { token: t.manager });
  assert.match(c.code, /^\d{6}$/);
  assert.equal(c.periodSeconds, 120);
  assert.ok(Date.parse(c.changesAt) > Date.now());
  const { token } = await employee('plain@example.invalid', 'Plain Staff');
  assert.equal((await call('GET', '/api/hr/checkin-code', { token })).status, 403);
  // method 'app' (default): checks in as before, from the app or the ERP
  const rec = await must('POST', '/api/me/attendance/check-in', { token, body: {} });
  assert.equal(rec.inVerified, 'app');
});

test('"manager code" employees need the current code to check in, not to check out', async () => {
  resetCheckinThrottle();
  const { emp, token } = await employee('coder@example.invalid', 'Code Driver', { checkinMethod: 'code' });
  assert.equal(emp.checkinMethod, 'code');
  const none = await call('POST', '/api/me/attendance/check-in', { token, body: {} });
  assert.equal(none.error?.code, 'CODE_REQUIRED');
  const bad = await call('POST', '/api/me/attendance/check-in', { token, body: { code: '000000' === (await must('GET', '/api/hr/checkin-code', { token: t.manager })).code ? '111111' : '000000' } });
  assert.equal(bad.error?.code, 'BAD_CODE');
  const viaErp = await call('POST', '/api/me/attendance/check-in', { token, body: { source: 'erp', code: '123456' } });
  assert.equal(viaErp.error?.code, 'STAFF_APP_ONLY');
  const { code } = await must('GET', '/api/hr/checkin-code', { token: t.manager });
  const rec = await must('POST', '/api/me/attendance/check-in', { token, body: { code } });
  assert.equal(rec.inVerified, 'code');
  const out = await must('POST', '/api/me/attendance/check-out', { token, body: {} });
  assert.ok(out.checkOut);
  const profile = await must('GET', '/api/me/profile', { token });
  assert.equal(profile.employee.checkinMethod, 'code');
});

test('wrong codes lock check-in for a while', async () => {
  resetCheckinThrottle();
  const { token } = await employee('guesser@example.invalid', 'Guess Driver', { checkinMethod: 'code' });
  const { code } = await must('GET', '/api/hr/checkin-code', { token: t.manager });
  const wrongCode = code === '999999' ? '999998' : '999999';
  for (let i = 0; i < 5; i += 1) assert.equal((await call('POST', '/api/me/attendance/check-in', { token, body: { code: wrongCode } })).error?.code, 'BAD_CODE');
  assert.equal((await call('POST', '/api/me/attendance/check-in', { token, body: { code } })).error?.code, 'CODE_LOCKED');
});

test('"fingerprint + code" needs both; fingerprint is asked at check-out too', async () => {
  resetCheckinThrottle();
  const { token } = await employee('both@example.invalid', 'Both Staff', { checkinMethod: 'biometric_code' });
  const { code } = await must('GET', '/api/hr/checkin-code', { token: t.manager });
  assert.equal((await call('POST', '/api/me/attendance/check-in', { token, body: { code } })).error?.code, 'BIOMETRIC_REQUIRED');
  const rec = await must('POST', '/api/me/attendance/check-in', { token, body: { code, biometric: true } });
  assert.equal(rec.inVerified, 'biometric+code');
  assert.equal((await call('POST', '/api/me/attendance/check-out', { token, body: {} })).error?.code, 'BIOMETRIC_REQUIRED');
  assert.equal((await must('POST', '/api/me/attendance/check-out', { token, body: { biometric: true } })).outVerified, 'biometric');
});

test('attendance machine: only added machines are heard; punches become attendance', async () => {
  const noId = await call('POST', '/api/hr/employees', { token: t.owner, body: { noLogin: true, fullName: 'No Id', checkinMethod: 'machine' } });
  assert.equal(noId.status, 400, 'machine-only needs a machine user ID');
  const { emp, token } = await employee('punch@example.invalid', 'Punch Helper', { checkinMethod: 'machine', machineUserId: '7' });
  assert.equal(emp.machineUserId, '7');
  assert.equal((await call('POST', '/api/me/attendance/check-in', { token, body: {} })).error?.code, 'MACHINE_ONLY');
  const dup = await call('POST', '/api/hr/employees', { token: t.owner, body: { noLogin: true, fullName: 'Dup Id', machineUserId: '7' } });
  assert.equal(dup.status, 409);

  // not added yet: refused (the machine keeps its punches), and listed as waiting
  assert.equal((await raw('GET', '/iclock/cdata?SN=ZK0001TEST&options=all')).status, 403);
  let list = await must('GET', '/api/hr/attendance-devices', { token: t.owner });
  assert.ok(list.waiting.some((w) => w.serialNumber === 'ZK0001TEST'));
  list = await must('POST', '/api/hr/attendance-devices', { token: t.owner, body: { serialNumber: 'zk0001test', name: 'Gate' } });
  assert.equal(list.devices[0].serialNumber, 'ZK0001TEST');
  assert.equal(list.waiting.length, 0);
  assert.equal((await call('POST', '/api/hr/attendance-devices', { token: t.manager, body: { serialNumber: 'OTHER1234' } })).status, 403, 'managers cannot add machines');

  const hello = await raw('GET', '/iclock/cdata.aspx?SN=ZK0001TEST&options=all&pushver=2.4.1');
  assert.equal(hello.status, 200);
  assert.match(hello.text, /^GET OPTION FROM: ZK0001TEST/);
  assert.equal((await raw('GET', '/iclock/getrequest?SN=ZK0001TEST')).text, 'OK');

  const day = istDate(new Date(Date.now() - 86400000));
  const lines = [`7\t${day} 09:02:11\t0\t1\t0\t0`, `7\t${day} 13:00:00\t1\t1\t0\t0`, `7\t${day} 18:31:00\t1\t1\t0\t0`, `99\t${day} 09:40:00\t0\t1\t0\t0`, 'garbage line'].join('\n');
  const sent = await raw('POST', '/iclock/cdata?SN=ZK0001TEST&table=ATTLOG&Stamp=1', lines);
  assert.equal(sent.text, 'OK: 4');
  assert.equal((await raw('POST', '/iclock/cdata?SN=ZK0001TEST&table=ATTLOG&Stamp=2', lines)).text, 'OK: 4', 'sent again: no duplicates');
  assert.equal((await raw('POST', '/iclock/cdata?SN=ZK0001TEST&table=OPERLOG', 'OPLOG 1')).text, 'OK');

  const reg = await must('GET', `/api/attendance/register?date=${day}`, { token: t.owner });
  const row = reg.rows.find((r) => r.userId === emp.userId).record;
  assert.equal(row.inTime, '09:02');
  assert.equal(row.outTime, '18:31');
  assert.equal(row.source, 'machine');
  assert.equal(row.inVerified, 'machine');
  assert.equal(row.late, false);
  assert.equal(row.minutes, 569);

  list = await must('GET', '/api/hr/attendance-devices', { token: t.owner });
  assert.equal(list.devices[0].punches, 4);
  assert.deepEqual(list.unmatched.map((u) => u.machineUserId), ['99']);
  // user 99 is given to an employee later: their punches are picked up
  const late = await must('POST', '/api/hr/employees', { token: t.owner, body: { noLogin: true, fullName: 'Late Joiner', machineUserId: '99' } });
  const reg2 = await must('GET', `/api/attendance/register?date=${day}`, { token: t.owner });
  const r2 = reg2.rows.find((r) => r.userId === late.userId)?.record;
  assert.equal(r2?.inTime, '09:40');
  assert.equal(r2?.outTime, null);
  assert.equal((await must('GET', '/api/hr/attendance-devices', { token: t.owner })).unmatched.length, 0);

  // switched off: heard no more
  await must('POST', `/api/hr/attendance-devices/${list.devices[0].id}/active`, { token: t.owner, body: { active: false } });
  assert.equal((await raw('GET', '/iclock/getrequest?SN=ZK0001TEST')).status, 403);
});

test('the check-in code secret is not in the settings list', async () => {
  const all = await must('GET', '/api/settings', { token: t.owner });
  const keys = (Array.isArray(all) ? all : all.settings || []).map((s) => s.key);
  assert.ok(!keys.some((k) => k.endsWith('_secret')));
});

test('Staff app updates: public version + APK routes, ERP status for HR only', async () => {
  const pub = await fetch(`${base}/api/app/staff`).then((r) => r.json());
  assert.equal(pub.success, true);
  assert.ok('latest' in pub.data, 'says which version (none on a fresh server)');
  assert.equal((await fetch(`${base}/api/app/sacone-staff.apk`)).status, 404, 'no APK yet');
  const st = await must('GET', '/api/hr/staff-app', { token: t.manager });
  assert.equal(st.latest, null);
  assert.ok(Array.isArray(st.server.addresses));
  const { token } = await employee('nostatus@example.invalid', 'No Status');
  assert.equal((await call('GET', '/api/hr/staff-app', { token })).status, 403);
  assert.equal((await call('POST', '/api/hr/staff-app/check', { token })).status, 403);
  const { pickNewest } = await import('../src/services/app-updates.js');
  const releases = [
    { tag_name: 'sac-pos-v1.1.27-b6500', published_at: '2026-12-10', assets: [{ name: 'sac-pos.apk' }, { name: 'sac-pos.json' }] },
    { tag_name: 'sacone-staff-v1.0.0-b4', published_at: '2026-12-09', assets: [{ name: 'sacone-staff.apk' }] },
    { tag_name: 'sacone-staff-v1.1.0-b5', published_at: '2026-12-10', assets: [{ name: 'sacone-staff.apk' }, { name: 'sacone-staff.json' }] },
  ];
  assert.equal(pickNewest(releases).release.tag_name, 'sac-pos-v1.1.27-b6500');
  assert.equal(pickNewest(releases, 'sacone-staff').release.tag_name, 'sacone-staff-v1.1.0-b5');
});
