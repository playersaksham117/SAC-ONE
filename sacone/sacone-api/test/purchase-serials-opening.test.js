/** Purchase serial numbers (typed / generated) and opening balances from the product / party forms. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-serial-open-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'serialopen-owner@example.invalid';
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
const { warrantyService } = await import('../src/services/warranty.js');

test('purchase bill serials: typed + generated, clash refused, kept on edit, gone on delete; Warranty Check finds them', async () => {
  const db = getDatabase();
  const me = await must('GET', '/api/auth/me');
  const actor = { user: { id: (me.user || me).id, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || (await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' })).id;
  const cat = categoryService.create({ name: 'Serial test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const p = productService.create({ name: 'Pump 1HP', sku: 'PMP1', categoryId: cat.id, unitId: unit.id, sellingPrice: 150, gstPercentage: 0 }, actor);
  const made = await must('POST', '/api/suppliers', { name: 'SERIAL SUPPLIER' });
  const sup = made.supplier || made;

  const bill = await must('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, billDate: '2026-12-17',
    items: [{ productId: p.id, quantity: 3, unitPrice: 100, serials: 'MAKER-1', generateSerials: true }] });
  assert.deepEqual(bill.items[0].serials, ['MAKER-1', 'PMP1-261217-0001', 'PMP1-261217-0002']);
  const again = await must('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, billDate: '2026-12-17',
    items: [{ productId: p.id, quantity: 2, unitPrice: 100, generateSerials: true }] });
  assert.deepEqual(again.items[0].serials, ['PMP1-261217-0003', 'PMP1-261217-0004']);

  const clash = await call('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: [{ productId: p.id, quantity: 1, unitPrice: 100, serials: ['maker-1'] }] });
  assert.equal(clash.status, 409);
  const tooMany = await call('POST', '/api/purchases/bills', { supplierId: sup.id, warehouseId: wh, items: [{ productId: p.id, quantity: 1, unitPrice: 100, serials: 'A1, A2' }] });
  assert.equal(tooMany.status, 400);

  const got = await must('GET', `/api/purchases/bills/${bill.id}`);
  assert.equal(got.items[0].serials.length, 3);
  const found = warrantyService.lookup('PMP1-261217-0002');
  assert.equal(found.purchased[0].billNumber, bill.billNumber);
  assert.equal(found.purchased[0].supplierName, 'SERIAL SUPPLIER');

  await must('PUT', `/api/purchases/bills/${bill.id}`, { items: [{ productId: p.id, quantity: 4, unitPrice: 100, serials: got.items[0].serials, generateSerials: true }] });
  assert.deepEqual((await must('GET', `/api/purchases/bills/${bill.id}`)).items[0].serials, ['MAKER-1', 'PMP1-261217-0001', 'PMP1-261217-0002', 'PMP1-261217-0005']);
  await must('PUT', `/api/purchases/bills/${bill.id}`, { notes: 'x', items: [{ productId: p.id, quantity: 4, unitPrice: 110 }] });
  assert.equal((await must('GET', `/api/purchases/bills/${bill.id}`)).items[0].serials.length, 4);

  await must('DELETE', `/api/purchases/bills/${again.id}`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM purchase_item_serials WHERE bill_id = ?').get(again.id).n, 0);
});

test('opening balance from the customer / supplier form and opening stock from the product form', async () => {
  const db = getDatabase();
  const c = await must('POST', '/api/customers', { name: 'OPENING CUSTOMER', openingBalance: { amount: 2500, asOfDate: '2026-04-01' } });
  const cust = c.customer || c;
  assert.equal(db.prepare('SELECT outstanding_balance v FROM customers WHERE id = ?').get(cust.id).v, 2500);
  assert.equal((await must('GET', `/api/opening-balances/party?type=customer&id=${cust.id}`)).amount, 2500);
  await must('PUT', `/api/customers/${cust.id}`, { name: 'OPENING CUSTOMER', openingBalance: { amount: 1000 } });
  assert.equal(db.prepare('SELECT outstanding_balance v FROM customers WHERE id = ?').get(cust.id).v, 1000);
  await must('PUT', `/api/customers/${cust.id}`, { name: 'OPENING CUSTOMER 2' });
  assert.equal(db.prepare('SELECT outstanding_balance v FROM customers WHERE id = ?').get(cust.id).v, 1000);

  const s = await must('POST', '/api/suppliers', { name: 'OPENING SUPPLIER', openingBalance: { amount: 700 } });
  const sup = s.supplier || s;
  assert.equal(db.prepare('SELECT outstanding_payable v FROM suppliers WHERE id = ?').get(sup.id).v, 700);
  const bad = await call('POST', '/api/suppliers', { name: 'BAD OPENING', openingBalance: { amount: 'abc' } });
  assert.equal(bad.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM suppliers WHERE name = 'BAD OPENING'").get().n, 0);

  const cat = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
  const unit = db.prepare('SELECT id FROM units LIMIT 1').get().id;
  const prod = await must('POST', '/api/products', { name: 'Opening Item', sku: 'OPN1', categoryId: cat, unitId: unit, sellingPrice: 50, gstPercentage: 0, openingStock: { quantity: 12, unitCost: 30 } });
  const onHand = () => db.prepare('SELECT COALESCE(SUM(quantity_on_hand),0) q FROM stock_levels WHERE product_id = ?').get(prod.id).q;
  assert.equal(onHand(), 12);
  assert.equal((await must('GET', `/api/products/${prod.id}`)).purchasePrice, 30);
  assert.equal((await must('GET', `/api/opening-balances/product?id=${prod.id}`)).openingQty, 12);
  await must('PUT', `/api/products/${prod.id}`, { name: 'Opening Item', openingStock: { quantity: 10 } });
  assert.equal(onHand(), 10);
});
