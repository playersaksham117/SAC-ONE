/** Quick Bill → GST invoice, and customer statements without Quick Bills (with a show option). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-qb-convert-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'qbconv-owner@example.invalid';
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

test('a Quick Bill converts to a GST invoice; statements leave Quick Bills out when the firm also has GST invoices', async () => {
  const db = getDatabase();
  const me = await must('GET', '/api/auth/me');
  const actor = { user: { id: (me.user || me).id, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || (await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' })).id;
  const cat = categoryService.create({ name: 'QB test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const p = productService.create({ name: 'QB Item', sku: 'QBI1', categoryId: cat.id, unitId: unit.id, sellingPrice: 1000, retailPrice: 1000, gstPercentage: 18, hsnCode: '8413' }, actor);
  inventoryMovementService.createMovement({ movementType: MOVEMENT_TYPES.ADJUSTMENT_INCREASE, productId: p.id, warehouseId: wh, quantity: 50, reason: 'opening', requiresApproval: false }, actor, null, { skipPermissionCheck: true });
  const mk = async (body) => { const m = await must('POST', '/api/customers', body); return m.customer || m; };
  const shop = await mk({ name: 'QB SHOP UNREGISTERED', phone: '9876500001' });
  const firm = await mk({ name: 'QB REGISTERED FIRM', gstNumber: '03AAATC4867F2ZX', gstStateCode: '03', state: 'PUNJAB' });
  db.prepare('UPDATE customers SET credit_approved = 1 WHERE id IN (?, ?)').run(shop.id, firm.id);
  const bal = (id) => db.prepare('SELECT outstanding_balance b FROM customers WHERE id = ?').get(id).b;
  const stock = () => db.prepare('SELECT SUM(quantity_on_hand) q FROM stock_levels WHERE product_id = ?').get(p.id).q;

  // a Quick Bill: 2 × 1000 + 18% = 2360, 1000 paid in cash, 1360 on credit
  const qb = await must('POST', '/api/pos/checkout', { warehouseId: wh, customerId: shop.id, series: 'quick', items: [{ productId: p.id, quantity: 2, unitPrice: 1000 }],
    payments: [{ method: 'cash', amount: 1000 }, { method: 'credit', amount: 1360 }] });
  assert.equal(qb.documentType, 'quick_bill');
  assert.equal(stock(), 48);
  assert.equal(bal(shop.id), 1360);

  const inv = await must('POST', `/api/pos/sales/${qb.id}/convert-to-invoice`, { customerId: firm.id });
  assert.notEqual(inv.documentType, 'quick_bill');
  assert.notEqual(inv.invoiceNumber, qb.invoiceNumber);
  assert.equal(inv.grandTotal, 2360);
  assert.equal(inv.amountPaid, 1000);
  assert.equal(inv.amountCredit, 1360);
  assert.equal(String(inv.completedAt || inv.createdAt).slice(0, 10), String(qb.completedAt || qb.createdAt).slice(0, 10));
  assert.equal(stock(), 48);
  assert.equal(bal(shop.id), 0);
  assert.equal(bal(firm.id), 1360);
  const old = db.prepare('SELECT status, invoice_number, notes FROM pos_sales WHERE id = ?').get(qb.id);
  assert.equal(old.status, 'voided');
  assert.equal(old.invoice_number, qb.invoiceNumber);
  assert.match(old.notes, new RegExp(`Converted to a GST invoice.*${inv.invoiceNumber.replace(/[/]/g, '\\/')}`));
  assert.equal((await call('POST', `/api/pos/sales/${inv.id}/convert-to-invoice`, {})).status, 400);

  // statements: the firm's Quick Bill is left out when it also has GST invoices
  const qb2 = await must('POST', '/api/pos/checkout', { warehouseId: wh, customerId: shop.id, series: 'quick', items: [{ productId: p.id, quantity: 1, unitPrice: 1000 }], payments: [{ method: 'credit', amount: 1180 }] });
  let st = await must('GET', `/api/customers/${shop.id}/statement`);
  assert.equal(st.quickBills.hidden, false); // only Quick Bills: shown
  assert.equal(st.closingBalance, 1180);
  const gi = await must('POST', '/api/pos/checkout', { warehouseId: wh, customerId: shop.id, items: [{ productId: p.id, quantity: 1, unitPrice: 1000 }], payments: [{ method: 'credit', amount: 1180 }] });
  assert.equal(gi.documentType, 'tax_invoice');
  st = await must('GET', `/api/customers/${shop.id}/statement`);
  assert.equal(st.quickBills.hidden, true);
  assert.equal(st.quickBills.count, 1);
  assert.equal(st.quickBills.due, 1180);
  assert.ok(!st.lines.some((l) => l.documentNumber === qb2.invoiceNumber));
  assert.equal(st.closingBalance, 1180);
  assert.equal(st.ageing.total, 1180);
  st = await must('GET', `/api/customers/${shop.id}/statement?quickBills=show`);
  assert.equal(st.quickBills.hidden, false);
  assert.ok(st.lines.some((l) => l.documentNumber === qb2.invoiceNumber));
  assert.equal(st.closingBalance, 2360);
  assert.equal(st.ageing.total, 2360);
});
