/**
 * Employees, leave, advances and payroll over HTTP on a throwaway database, signed in as the
 * owner, a manager and two employees. Checks the pay maths and that an employee only ever sees
 * their own profile, attendance, leave, advances and payslips.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-hr-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'hr-owner@example.invalid';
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

// The month before this one (IST), with its days.
const now = new Date(Date.now() + 330 * 60000);
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const MONTH = prev.toISOString().slice(0, 7);
const DAYS = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0)).getUTCDate();
const day = (n) => `${MONTH}-${String(n).padStart(2, '0')}`;
const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const workdays = Array.from({ length: DAYS }, (_, i) => day(i + 1)).filter((d) => weekday(d) !== 0);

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
  const role = (slug) => roles.find((r) => r.slug === slug).id;
  t.roles = { manager: role('manager'), staff: role('sales_staff'), viewer: role('viewer') };
  await must('POST', '/api/users', { token: t.owner, body: { email: 'mgr@example.invalid', password: PASS, fullName: 'Manager One', roleId: t.roles.manager } });
  t.userB = await must('POST', '/api/users', { token: t.owner, body: { email: 'bob@example.invalid', password: PASS, fullName: 'Bob Daily', roleId: t.roles.staff } });
  await must('POST', '/api/users', { token: t.owner, body: { email: 'viewer@example.invalid', password: PASS, fullName: 'Vera Viewer', roleId: t.roles.viewer } });
  t.manager = await login('mgr@example.invalid');
  t.viewer = await login('viewer@example.invalid');
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('roles: manager and staff get the new permissions; the viewer does not see pay', async () => {
  const perms = (slug) => getCoreDatabase().prepare(`
    SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
    WHERE r.slug = ? AND r.firm_id IS NOT NULL`).all(slug).map((r) => r.permission_key);
  const mgr = perms('manager');
  for (const k of ['hr.employees.view', 'hr.employees.create', 'hr.payroll.create', 'hr.leave.approve', 'hr.advances.create', 'hr.self.view']) assert.ok(mgr.includes(k), k);
  assert.ok(!mgr.includes('hr.payroll.approve'));
  assert.ok(perms('sales_staff').includes('hr.self.create'));
  const viewer = perms('viewer');
  assert.ok(viewer.includes('hr.self.view'));
  for (const k of ['hr.employees.view', 'hr.payroll.view', 'hr.advances.view']) assert.ok(!viewer.includes(k), k);
  assert.equal((await call('GET', '/api/hr/payroll', { token: t.viewer })).status, 403);
});

test('manager adds employees: one with a new login, one linked to an existing login', async () => {
  const boot = await must('GET', '/api/hr/bootstrap', { token: t.manager });
  assert.ok(boot.leaveTypes.some((l) => l.code === 'LWP' && !l.isPaid));
  assert.ok(boot.roles.some((r) => r.id === t.roles.staff));

  t.empA = await must('POST', '/api/hr/employees', {
    token: t.manager,
    body: {
      fullName: 'Asha Monthly', login: { email: 'asha@example.invalid', password: PASS, roleId: t.roles.staff },
      designation: 'Sales executive', department: 'Sales', joiningDate: day(1), payType: 'monthly', salary: 30000, overtimeRate: 100,
      accountNumber: '123456789012', ifsc: 'SBIN0001234', bankName: 'SBI', phone: '9876543210',
    },
  });
  assert.equal(t.empA.code, 'EMP001');
  assert.equal(t.empA.fullName, 'Asha Monthly');

  const linkable = await must('GET', '/api/hr/employees/linkable-users', { token: t.manager });
  assert.ok(linkable.some((u) => u.id === t.userB.id));
  t.empB = await must('POST', '/api/hr/employees', {
    token: t.manager, body: { userId: t.userB.id, payType: 'daily', salary: 800, joiningDate: day(1) },
  });
  assert.equal(t.empB.code, 'EMP002');
  const dup = await call('POST', '/api/hr/employees', { token: t.manager, body: { userId: t.userB.id } });
  assert.equal(dup.status, 409);

  t.asha = await login('asha@example.invalid');
  t.bob = await login('bob@example.invalid');
  // staff cannot use the manager screens
  assert.equal((await call('GET', '/api/hr/employees', { token: t.asha })).status, 403);
  assert.equal((await call('POST', '/api/hr/employees', { token: t.asha, body: { userId: t.userB.id } })).status, 403);
});

test('check-in from the phone app keeps the GPS position', async () => {
  const rec = await must('POST', '/api/me/attendance/check-in', { token: t.asha, body: { location: { lat: 30.900123456, lng: 75.857, accuracy: 12.4 } } });
  assert.equal(rec.source, 'app');
  assert.deepEqual(rec.inLocation, { lat: 30.900123, lng: 75.857, accuracy: 12 });
  const bad = await call('POST', '/api/me/attendance/check-out', { token: t.asha, body: { location: { lat: 200, lng: 0 } } });
  assert.equal(bad.status, 400);
  const out = await must('POST', '/api/me/attendance/check-out', { token: t.asha, body: {} });
  assert.ok(out.checkOut);
  const mine = await must('GET', '/api/me/attendance', { token: t.asha });
  assert.equal(mine.today.inLocation.lat, 30.900123);
});

test('leave: apply, the manager approves, the register shows paid / unpaid leave', async () => {
  // the manager marks last month: everyone present on working days
  for (const d of workdays) {
    await must('PUT', '/api/attendance/register', {
      token: t.manager,
      body: { date: d, entries: [t.empA.userId, t.empB.userId].map((userId) => ({ userId, status: 'present' })) },
    });
  }
  // Asha worked 3 hours overtime on day 2 (9-hour full day): 08:00–20:00 = 12 h
  const d2 = workdays[1];
  await must('PUT', '/api/attendance/register', { token: t.manager, body: { date: d2, entries: [{ userId: t.empA.userId, status: 'present', inTime: '08:00', outTime: '20:00' }] } });

  const types = (await must('GET', '/api/me/leave', { token: t.asha })).leaveTypes;
  const cl = types.find((x) => x.code === 'CL');
  const lwp = types.find((x) => x.code === 'LWP');
  const paid = await must('POST', '/api/me/leave', { token: t.asha, body: { leaveTypeId: cl.id, fromDate: workdays[4], toDate: workdays[4], reason: 'Family function' } });
  const unpaid = await must('POST', '/api/me/leave', { token: t.asha, body: { leaveTypeId: lwp.id, fromDate: workdays[6], toDate: workdays[6] } });
  assert.equal(paid.status, 'pending');
  assert.equal(paid.days, 1);
  const overlap = await call('POST', '/api/me/leave', { token: t.asha, body: { leaveTypeId: cl.id, fromDate: workdays[4], toDate: workdays[5] } });
  assert.equal(overlap.status, 409);
  // Bob's own request, to check Asha never sees it
  t.bobLeave = await must('POST', '/api/me/leave', { token: t.bob, body: { leaveTypeId: cl.id, fromDate: workdays[8], toDate: workdays[8] } });

  // staff cannot approve leave, not even their own
  assert.equal((await call('POST', `/api/hr/leave/${paid.id}/decide`, { token: t.asha, body: { action: 'approve' } })).status, 403);
  await must('POST', `/api/hr/leave/${paid.id}/decide`, { token: t.manager, body: { action: 'approve' } });
  await must('POST', `/api/hr/leave/${unpaid.id}/decide`, { token: t.manager, body: { action: 'approve', note: 'ok' } });
  await must('POST', `/api/hr/leave/${t.bobLeave.id}/decide`, { token: t.manager, body: { action: 'reject' } });

  const month = await must('GET', `/api/me/attendance?month=${MONTH}`, { token: t.asha });
  const rec = (d) => month.records.find((r) => r.date === d);
  assert.equal(rec(workdays[4]).status, 'leave');
  assert.equal(rec(workdays[4]).paidLeave, true);
  assert.equal(rec(workdays[6]).paidLeave, false);
  assert.equal(month.totals.unpaid_leave, 1);

  const myLeave = await must('GET', '/api/me/leave', { token: t.asha });
  assert.equal(myLeave.requests.length, 2);
  assert.ok(myLeave.requests.every((r) => r.userId === t.empA.userId));
  const all = await must('GET', '/api/hr/leave', { token: t.manager });
  assert.equal(all.length, 3);
});

test('advance: given now, posted to Finance, recovered from pay', async () => {
  const boot = await must('GET', '/api/hr/bootstrap', { token: t.manager });
  const cash = boot.accounts.find((a) => a.accountType === 'cash');
  t.advance = await must('POST', '/api/hr/advances', {
    token: t.manager, body: { userId: t.empA.userId, amount: 3000, installment: 1000, paymentMode: 'cash', paymentAccountId: cash.id, reason: 'Medical' },
  });
  assert.equal(t.advance.balance, 3000);
  const txn = getCoreDatabase().prepare('SELECT * FROM financial_transactions WHERE id = ?').get(t.advance.financialTransactionId);
  assert.equal(txn.status, 'posted');
  assert.equal(txn.category_id, 'fin-cat-exp-advance');
  assert.equal(txn.amount, 3000);
  assert.equal((await call('POST', '/api/hr/advances', { token: t.asha, body: { userId: t.empA.userId, amount: 10 } })).status, 403);
});

test('payroll: prepared from attendance, approved by someone else, paid and posted', async () => {
  const run = await must('POST', '/api/hr/payroll', { token: t.manager, body: { month: MONTH } });
  t.run = run;
  assert.equal(run.status, 'draft');
  assert.equal(run.lines.length, 2);
  const a = run.lines.find((l) => l.userId === t.empA.userId);
  const b = run.lines.find((l) => l.userId === t.empB.userId);
  const sundays = DAYS - workdays.length;

  // Asha: every day paid except one unpaid leave
  assert.equal(a.weekOffDays, sundays);
  assert.equal(a.paidLeaveDays, 1);
  assert.equal(a.unpaidLeaveDays, 1);
  assert.equal(a.paidDays, DAYS - 1);
  assert.equal(a.basePay, Math.round((30000 / DAYS) * (DAYS - 1) * 100) / 100);
  assert.equal(a.overtimeHours, 3);
  assert.equal(a.overtimePay, 300);
  assert.equal(a.advanceRecovery, 1000);
  assert.equal(a.netPay, Math.round((a.basePay + 300 - 1000) * 100) / 100);
  // Bob (daily 800): his leave was rejected, so all working days present; week offs paid by default
  assert.equal(b.paidDays, DAYS);
  assert.equal(b.basePay, 800 * DAYS);

  // a bonus and a deduction on Bob's line
  const edited = await must('PUT', `/api/hr/payroll/${run.id}/lines/${b.id}`, { token: t.manager, body: { bonus: 500, deduction: 200, note: 'Diwali bonus' } });
  const b2 = edited.lines.find((l) => l.id === b.id);
  assert.equal(b2.grossPay, 800 * DAYS + 500);
  assert.equal(b2.netPay, 800 * DAYS + 300);
  const tooMuch = await call('PUT', `/api/hr/payroll/${run.id}/lines/${a.id}`, { token: t.manager, body: { advanceRecovery: 5000 } });
  assert.equal(tooMuch.status, 400);
  // recalculating keeps the bonus
  const again = await must('POST', `/api/hr/payroll/${run.id}/recalculate`, { token: t.manager });
  assert.equal(again.lines.find((l) => l.userId === t.empB.userId).bonus, 500);
  assert.equal((await call('POST', '/api/hr/payroll', { token: t.manager, body: { month: MONTH } })).status, 409);

  // employees see no draft payslips
  assert.deepEqual(await must('GET', '/api/me/payslips', { token: t.asha }), []);

  // the manager cannot approve; the owner can
  assert.equal((await call('POST', `/api/hr/payroll/${run.id}/approve`, { token: t.manager })).status, 403);
  const approved = await must('POST', `/api/hr/payroll/${run.id}/approve`, { token: t.owner });
  assert.equal(approved.status, 'approved');
  assert.equal((await call('PUT', `/api/hr/payroll/${run.id}/lines/${b.id}`, { token: t.owner, body: { bonus: 1 } })).status, 409);
  const adv = await must('GET', '/api/me/advances', { token: t.asha });
  assert.equal(adv.balance, 2000);
  assert.equal(adv.advances[0].recoveries[0].amount, 1000);

  // approved payroll locks that month's leave
  const lockedLeave = await call('POST', `/api/hr/leave/${t.bobLeave.id}/decide`, { token: t.owner, body: { action: 'approve' } });
  assert.equal(lockedLeave.status, 409);

  const paid = await must('POST', `/api/hr/payroll/${run.id}/pay`, { token: t.owner, body: { paymentMode: 'bank' } });
  assert.equal(paid.status, 'paid');
  const txn = getCoreDatabase().prepare('SELECT * FROM financial_transactions WHERE id = ?').get(paid.financialTransactionId);
  assert.equal(txn.category_id, 'fin-cat-exp-salary');
  assert.equal(txn.status, 'posted');
  assert.equal(txn.amount, paid.totalNet);
  assert.equal((await call('POST', `/api/hr/payroll/${run.id}/cancel`, { token: t.owner })).status, 409);
});

test('an employee sees only their own data', async () => {
  const mine = await must('GET', '/api/me/payslips', { token: t.asha });
  assert.equal(mine.length, 1);
  assert.equal(mine[0].userId, t.empA.userId);
  const bobs = await must('GET', '/api/me/payslips', { token: t.bob });
  assert.equal(bobs.length, 1);
  const bobLine = bobs[0].id;

  // Bob's payslip by id: not found for Asha, in JSON and as a document
  assert.equal((await call('GET', `/api/me/payslips/${bobLine}`, { token: t.asha })).status, 404);
  assert.equal((await call('GET', `/api/me/payslips/${bobLine}/document`, { token: t.asha })).status, 404);
  const doc = await must('GET', `/api/me/payslips/${mine[0].id}/document`, { token: t.asha });
  assert.match(doc.html, /PAYSLIP/);
  assert.match(doc.html, /Asha Monthly/);
  assert.doesNotMatch(doc.html, /Bob Daily/);
  assert.match(doc.html, /••••9012/);

  // a user id in the query is ignored: /api/me answers for the signed-in user only
  const profile = await must('GET', `/api/me/profile?userId=${t.empB.userId}`, { token: t.asha });
  assert.equal(profile.employee.userId, t.empA.userId);
  assert.equal(profile.employee.accountNumber, '••••9012');
  const leave = await must('GET', `/api/me/leave?userId=${t.empB.userId}`, { token: t.asha });
  assert.ok(leave.requests.every((r) => r.userId === t.empA.userId));
  const att = await must('GET', `/api/me/attendance?month=${MONTH}&userId=${t.empB.userId}`, { token: t.asha });
  assert.ok(att.records.every((r) => r.userId === t.empA.userId));
  const advB = await must('GET', '/api/me/advances', { token: t.bob });
  assert.equal(advB.advances.length, 0);
  // Asha cannot withdraw Bob's leave
  assert.equal((await call('POST', `/api/me/leave/${t.bobLeave.id}/cancel`, { token: t.asha })).status, 404);

  // and every manager endpoint refuses her
  for (const url of ['/api/hr/employees', `/api/hr/employees/${t.empB.id}`, '/api/hr/leave', '/api/hr/advances', '/api/hr/payroll', `/api/hr/payroll/${t.run.id}`,
    `/api/hr/payroll/${t.run.id}/lines/${bobLine}/payslip`, '/api/attendance/register', '/api/hr/bootstrap']) {
    assert.equal((await call('GET', url, { token: t.asha })).status, 403, url);
  }
});

test('cancelling an approved payroll undoes its advance recovery', async () => {
  // a second month's payroll (this month) recovers the next installment; cancelling it gives it back
  const thisMonth = now.toISOString().slice(0, 7);
  const run = await must('POST', '/api/hr/payroll', { token: t.manager, body: { month: thisMonth } });
  await must('POST', `/api/hr/payroll/${run.id}/approve`, { token: t.owner });
  assert.equal((await must('GET', '/api/me/advances', { token: t.asha })).balance, 1000);
  const cancelled = await must('POST', `/api/hr/payroll/${run.id}/cancel`, { token: t.owner });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await must('GET', '/api/me/advances', { token: t.asha })).balance, 2000);
});
