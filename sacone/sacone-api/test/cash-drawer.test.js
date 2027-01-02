/**
 * Cash drawer on the receipt printer: settings, opening from a terminal for a cash bill (with the
 * counted notes logged), permissions, and failures being logged — with a fake printer.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-cash-drawer-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'drawer-owner@example.invalid';
const SETUP = 'setup-pass-for-tests';
process.env.DEFAULT_ADMIN_EMAIL = OWNER;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP;
const PASS = 'test-pass-1234';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { closeDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');
const { cashDrawerService } = await import('../src/services/cash-drawer.js');
const { drawerKickBytes } = await import('../src/core/raw-printer.js');

let server;
let base;
const t = {};
const sent = [];
let printerUp = true;
cashDrawerService.useSender(async (printer, bytes) => {
  if (!printerUp) throw new Error('The receipt printer did not respond.');
  sent.push({ printer, bytes: [...bytes] });
});

const call = async (method, url, { token, body, device } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(device ? { 'X-API-Key': device.key, 'X-Device-Id': 'test-phone-1' } : {}),
    },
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

before(async () => {
  await runDatabaseSetup();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const first = await login(OWNER, SETUP);
  await must('PUT', '/api/auth/me/password', { token: first, body: { currentPassword: SETUP, newPassword: PASS } });
  const signedIn = await must('POST', '/api/auth/login', { body: { email: OWNER, password: PASS } });
  t.owner = signedIn.token;
  t.ownerId = signedIn.user.id;
  const whs = await must('GET', '/api/warehouses', { token: t.owner });
  const list = whs.items || whs;
  const warehouse = list[0] || await must('POST', '/api/warehouses', { token: t.owner, body: { code: 'MAIN', name: 'Main shop' } });
  const created = await must('POST', '/api/pos-devices', { token: t.owner, body: { name: 'Counter 1', warehouseId: warehouse.id } });
  t.device = { key: created.syncKey };
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ESC/POS pulse bytes for pin 2, pin 5 and both', () => {
  assert.deepEqual(drawerKickBytes('2'), [0x1b, 0x70, 0, 0x19, 0xfa]);
  assert.deepEqual(drawerKickBytes('5'), [0x1b, 0x70, 1, 0x19, 0xfa]);
  assert.equal(drawerKickBytes('both').length, 10);
});

test('no drawer until a printer is chosen; terminals are told', async () => {
  const ping = await must('POST', '/api/v1/sync/ping', { device: t.device, body: {} });
  assert.deepEqual(ping.settings.cashDrawer, { enabled: false, autoOpen: false, countNotes: true });
  const r = await call('POST', '/api/v1/sync/cash-drawer/open', { device: t.device, body: { userId: t.ownerId, reason: 'manual' } });
  assert.equal(r.status, 400);
  assert.equal(r.error.code, 'NO_DRAWER');
});

test('owner sets the printer; a cash bill opens the drawer and logs the counted notes', async () => {
  const cfg = await must('PUT', '/api/pos-devices/cash-drawer', { token: t.owner, body: { printer: 'POS58 Printer', pin: '2', autoOpen: true, countNotes: true } });
  assert.equal(cfg.printer, 'POS58 Printer');
  const ping = await must('POST', '/api/v1/sync/ping', { device: t.device, body: {} });
  assert.deepEqual(ping.settings.cashDrawer, { enabled: true, autoOpen: true, countNotes: true });

  sent.length = 0;
  await must('POST', '/api/v1/sync/cash-drawer/open', {
    device: t.device,
    body: { userId: t.ownerId, reason: 'sale', billRef: 'C1-0001', cashAmount: 650, tendered: 700, change: 50,
      received: { 500: 1, 200: 1, bogus: 9 }, changeNotes: { 50: 1 } },
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].printer, 'POS58 Printer');
  assert.deepEqual(sent[0].bytes, [0x1b, 0x70, 0, 0x19, 0xfa]);

  const log = await must('GET', '/api/pos-devices/cash-drawer/log', { token: t.owner });
  const row = log.rows[0];
  assert.equal(row.billRef, 'C1-0001');
  assert.equal(row.cashAmount, 650);
  assert.deepEqual(row.notesReceived, { 500: 1, 200: 1 });
  assert.deepEqual(row.notesChange, { 50: 1 });
  assert.equal(row.deviceName, 'Counter 1');
  assert.equal(log.totals.cashSales, 650);
  assert.deepEqual(log.totals.notes, { 500: 1, 200: 1, 50: -1 });
});

test('a printer that does not respond: 502, and the failure is logged', async () => {
  printerUp = false;
  const r = await call('POST', '/api/v1/sync/cash-drawer/open', { device: t.device, body: { userId: t.ownerId, reason: 'sale', billRef: 'C1-0002', cashAmount: 100 } });
  printerUp = true;
  assert.equal(r.status, 502);
  assert.equal(r.error.code, 'DRAWER_FAILED');
  const log = await must('GET', '/api/pos-devices/cash-drawer/log', { token: t.owner });
  assert.equal(log.rows[0].ok, false);
  assert.equal(log.totals.failed, 1);
});

test('only signed-in staff who may sell can open it; ERP test button needs devices.edit', async () => {
  const none = await call('POST', '/api/v1/sync/cash-drawer/open', { device: t.device, body: { reason: 'manual' } });
  assert.equal(none.status, 403);
  const ghost = await call('POST', '/api/v1/sync/cash-drawer/open', { device: t.device, body: { userId: 'no-such-user', reason: 'manual' } });
  assert.equal(ghost.status, 403);
  sent.length = 0;
  await must('POST', '/api/pos-devices/cash-drawer/test', { token: t.owner });
  assert.equal(sent.length, 1);
  const log = await must('GET', '/api/pos-devices/cash-drawer/log', { token: t.owner });
  assert.equal(log.rows[0].reason, 'test');
});
