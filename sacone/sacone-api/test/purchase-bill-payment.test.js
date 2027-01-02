/** A purchase bill paid at entry (cash / bank / UPI, full or part): a posted payment voucher against it. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-bill-pay-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'billpay-owner@example.invalid';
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

const { productService, categoryService, unitService } = await import('../src/services/products.js');
const { inventoryMovementService } = await import('../src/services/inventory.js');
const { MOVEMENT_TYPES } = await import('../src/core/inventory-constants.js');

test('purchase bill paid at entry: part cash, full UPI, too much refused (nothing saved)', async () => {
  const db = getDatabase();
  const me = await must('GET', '/api/auth/me');
  const actor = { user: { id: (me.user || me).id, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || (await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' })).id;
  const cat = categoryService.create({ name: 'Bill pay test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const p = productService.create({ name: 'Bill Pay Item', sku: 'BPI1', categoryId: cat.id, unitId: unit.id, sellingPrice: 150, gstPercentage: 0 }, actor);
  const made = await must('POST', '/api/suppliers', { name: 'BILL PAY SUPPLIER' });
  const sup = made.supplier || made;
  const payable = () => db.prepare('SELECT outstanding_payable v FROM suppliers WHERE id = ?').get(sup.id).v;
  const line = (q) => [{ productId: p.id, quantity: q, unitPrice: 100 }];

  const part = await must('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: line(10), payment: { method: 'cash', amount: 400 } });
  assert.equal(part.grandTotal, 1000);
  assert.equal(part.amountPaid, 400);
  assert.equal(part.amountPayable, 600);
  assert.equal(payable(), 600);
  const v = db.prepare("SELECT status, payment_mode, amount FROM supplier_payment_vouchers WHERE supplier_id = ?").get(sup.id);
  assert.deepEqual({ ...v }, { status: 'posted', payment_mode: 'cash', amount: 400 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cash_book_entries WHERE source_type = 'supplier_payment' AND direction = 'out' AND amount = 400").get().n, 1);

  const full = await must('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: line(2), payment: { method: 'upi', reference: 'UTR123' } });
  assert.equal(full.amountPaid, 200);
  assert.equal(full.amountPayable, 0);
  assert.equal(payable(), 600);

  const credit = await must('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: line(1), payment: { method: 'credit' } });
  assert.equal(credit.amountPaid, 0);
  assert.equal(payable(), 700);

  const bills = () => db.prepare('SELECT COUNT(*) n FROM supplier_bills WHERE supplier_id = ?').get(sup.id).n;
  const before = bills();
  const bad = await call('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: line(1), payment: { method: 'bank', amount: 500 } });
  assert.equal(bad.status, 400);
  assert.match(bad.error.message, /more than the bill total/);
  assert.equal(bills(), before);
  assert.equal(payable(), 700);
});
