/** Customer / supplier statements carry today's ageing of the open bills (and it goes in the CSV). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-statement-ageing-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'ageing-owner@example.invalid';
const SETUP = 'setup-pass-for-tests';
process.env.DEFAULT_ADMIN_EMAIL = OWNER;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP;
const PASS = 'test-pass-1234';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { closeDatabase, getDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');

let server;
let base;
let token;
const call = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  if (type.includes('csv')) return { status: res.status, text: await res.text() };
  const json = await res.json().catch(() => null);
  return { status: res.status, data: json?.data, error: json?.error };
};
const must = async (method, url, body) => {
  const r = await call(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${r.error?.message}`);
  return r.data;
};
const day = (plus) => new Date(Date.now() + 330 * 60000 + plus * 86400000).toISOString().slice(0, 10);

before(async () => {
  await runDatabaseSetup();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  token = (await must('POST', '/api/auth/login', { email: OWNER, password: SETUP })).token;
  await must('PUT', '/api/auth/me/password', { currentPassword: SETUP, newPassword: PASS });
  token = (await must('POST', '/api/auth/login', { email: OWNER, password: PASS })).token;
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('customer statement: ageing buckets and open invoices as of today', async () => {
  const made = await must('POST', '/api/customers', { name: 'AGEING TEST CUSTOMER', phone: '9876543210', email: 'buyer@example.invalid' });
  const c = made.customer || made;
  assert.ok(c.id, JSON.stringify(made).slice(0, 200));
  const db = getDatabase();
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || await (async () => { const w = await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' }); assert.ok((w.warehouse || w).id, JSON.stringify(w).slice(0, 200)); return (w.warehouse || w).id; })();
  const ins = db.prepare(`INSERT INTO pos_sales (id, invoice_number, warehouse_id, customer_id, status, grand_total, amount_paid, amount_credit, payment_status, due_date, created_at, completed_at)
    VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, 'credit', ?, ?, ?)`);
  ins.run('sa1', 'INV-1', wh, c.id, 1000, 0, 1000, day(10), `${day(-5)}T06:00:00.000Z`, `${day(-5)}T06:00:00.000Z`); // not due
  ins.run('sa2', 'INV-2', wh, c.id, 500, 100, 400, day(-45), `${day(-75)}T06:00:00.000Z`, `${day(-75)}T06:00:00.000Z`); // 45 days late
  ins.run('sa3', 'INV-3', wh, c.id, 300, 0, 300, day(-200), `${day(-230)}T06:00:00.000Z`, `${day(-230)}T06:00:00.000Z`); // 200 days late

  const s = await must('GET', `/api/customers/${c.id}/statement`);
  const a = s.ageing;
  assert.equal(s.customer.email, 'buyer@example.invalid');
  assert.equal(a.total, 1700);
  assert.equal(a.overdueTotal, 700);
  const b = Object.fromEntries(a.buckets.map((x) => [x.key, x]));
  assert.equal(b.current.amount, 1000);
  assert.equal(b['31-60'].amount, 400);
  assert.equal(b['180+'].amount, 300);
  assert.equal(b['180+'].count, 1);
  assert.equal(a.oldestDaysOverdue, 200);
  assert.deepEqual(a.items.map((i) => i.number).sort(), ['INV-1', 'INV-2', 'INV-3']);
  assert.ok(typeof a.firmName === 'string');

  const csv = await call('GET', `/api/customers/${c.id}/statement?format=csv`);
  assert.match(csv.text, /Ageing as of/);
  assert.match(csv.text, /INV-3,.*,300,200/);
});

test('supplier statement: ageing of unpaid bills', async () => {
  const madeS = await must('POST', '/api/suppliers', { name: 'AGEING TEST SUPPLIER', phone: '9876500000' });
  const sp = madeS.supplier || madeS;
  assert.ok(sp.id, JSON.stringify(madeS).slice(0, 200));
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO supplier_bills (id, bill_number, supplier_id, bill_date, due_date, status, grand_total, amount_paid, amount_payable, created_at, updated_at)
    VALUES ('sb1', 'PB-1', ?, ?, ?, 'open', 800, 0, 800, ?, ?)`).run(sp.id, day(-70), day(-40), now, now);
  const a = (await must('GET', `/api/suppliers/${sp.id}/statement`)).ageing;
  assert.equal(a.total, 800);
  assert.equal(a.overdueTotal, 800);
  assert.equal(a.buckets.find((x) => x.key === '31-60').amount, 800);
  assert.equal(a.items[0].number, 'PB-1');
  assert.equal(a.items[0].daysOverdue, 40);
});
