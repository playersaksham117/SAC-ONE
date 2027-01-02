/** Editing an invoice that a customer receipt has paid: the receipt moves to the corrected bill. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-edit-receipt-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'edit-owner@example.invalid';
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

test('a bill with a posted receipt can be edited; the receipt stays against it and the balance is right', async () => {
  const db = getDatabase();
  const me = await must('GET', '/api/auth/me');
  const actor = { user: { id: (me.user || me).id, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || (await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' })).id;
  const cat = categoryService.create({ name: 'Edit test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const p = productService.create({ name: 'Edit Test Item', sku: 'EDT1', categoryId: cat.id, unitId: unit.id, sellingPrice: 1000, retailPrice: 1000, gstPercentage: 0 }, actor);
  inventoryMovementService.createMovement({ movementType: MOVEMENT_TYPES.ADJUSTMENT_INCREASE, productId: p.id, warehouseId: wh, quantity: 20, reason: 'opening', requiresApproval: false }, actor, null, { skipPermissionCheck: true });
  const made = await must('POST', '/api/customers', { name: 'EDIT RECEIPT CUSTOMER', phone: '9876543210' });
  const c = made.customer || made;
  db.prepare('UPDATE customers SET credit_approved = 1 WHERE id = ?').run(c.id);
  const balance = () => db.prepare('SELECT outstanding_balance b FROM customers WHERE id = ?').get(c.id).b;

  const sale = await must('POST', '/api/pos/checkout', { warehouseId: wh, customerId: c.id, items: [{ productId: p.id, quantity: 5, unitPrice: 1000 }], payments: [{ method: 'credit', amount: 5000 }] });
  assert.equal(balance(), 5000);
  const r = await must('POST', '/api/customer-receipts', { customerId: c.id, amount: 2000, paymentMode: 'cash', allocations: [{ documentType: 'sales_invoice', documentId: sale.id, allocatedAmount: 2000 }] });
  await must('POST', `/api/customer-receipts/${r.id}/post`);
  assert.equal(balance(), 3000);

  // the corrected bill: 6 pieces, still on credit → 6000 billed, 2000 already received, 4000 due
  const edited = await must('PUT', `/api/pos/sales/${sale.id}`, { items: [{ productId: p.id, quantity: 6, unitPrice: 1000 }], paymentMethod: 'credit' });
  assert.equal(edited.invoiceNumber, sale.invoiceNumber);
  assert.equal(edited.grandTotal, 6000);
  assert.equal(edited.amountCredit, 4000);
  assert.equal(edited.amountPaid, 2000);
  assert.equal(edited.paymentStatus, 'partial');
  assert.equal(balance(), 4000);
  assert.equal(db.prepare('SELECT document_id d FROM customer_receipt_allocations WHERE receipt_id = ?').get(r.id).d, edited.id);

  // a bill whose credit would fall below what the receipt paid is refused (nothing changes)
  const bad = await call('PUT', `/api/pos/sales/${edited.id}`, { items: [{ productId: p.id, quantity: 1, unitPrice: 1000 }], paymentMethod: 'credit' });
  assert.equal(bad.status, 400);
  assert.match(bad.error.message, /received against this invoice by receipt/);
  assert.equal(balance(), 4000);
  // deleting still needs the receipt taken off first
  assert.equal((await call('DELETE', `/api/pos/sales/${edited.id}`)).status, 400);
});
