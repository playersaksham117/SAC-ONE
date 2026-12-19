/** SKU-only bill lines are kept on the saved bill (and through an edit); Quick Bill for a GSTIN customer. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-sku-only-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'skuonly-owner@example.invalid';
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

test('a line billed SKU only stays SKU only on the saved bill and after an edit', async () => {
  const db = getDatabase();
  const me = await must('GET', '/api/auth/me');
  const actor = { user: { id: (me.user || me).id, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id || (await must('POST', '/api/warehouses', { code: 'MAIN', name: 'Main shop' })).id;
  const cat = categoryService.create({ name: 'SKU test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const a = productService.create({ name: 'Long Product Name A', sku: 'SKU-A1', categoryId: cat.id, unitId: unit.id, sellingPrice: 100, retailPrice: 100, gstPercentage: 18, hsnCode: '8413' }, actor);
  const b = productService.create({ name: 'Product B', sku: 'SKU-B1', categoryId: cat.id, unitId: unit.id, sellingPrice: 50, retailPrice: 50, gstPercentage: 18, hsnCode: '8413' }, actor);
  for (const p of [a, b]) inventoryMovementService.createMovement({ movementType: MOVEMENT_TYPES.ADJUSTMENT_INCREASE, productId: p.id, warehouseId: wh, quantity: 20, reason: 'opening', requiresApproval: false }, actor, null, { skipPermissionCheck: true });

  const sale = await must('POST', '/api/pos/checkout', {
    warehouseId: wh,
    items: [{ productId: a.id, quantity: 1, unitPrice: 100, skuOnly: true }, { productId: b.id, quantity: 1, unitPrice: 50 }],
    payments: [{ method: 'cash', amount: 177 }],
  });
  const got = await must('GET', `/api/pos/sales/${sale.id}`);
  assert.deepEqual(got.items.map((i) => [i.sku, i.skuOnly]), [['SKU-A1', true], ['SKU-B1', false]]);

  const edited = await must('PUT', `/api/pos/sales/${sale.id}`, {
    items: [{ productId: a.id, quantity: 2, unitPrice: 100 }, { productId: b.id, quantity: 1, unitPrice: 50 }],
    payments: [{ method: 'cash', amount: 295 }],
  });
  const after = await must('GET', `/api/pos/sales/${edited.id}`);
  assert.deepEqual(after.items.map((i) => [i.sku, i.skuOnly]), [['SKU-A1', true], ['SKU-B1', false]]);

  // a Quick Bill for a customer with a GSTIN goes through (it can be converted to a GST invoice later)
  const m = await must('POST', '/api/customers', { name: 'SKU REGISTERED FIRM', gstNumber: '03AANCS5595A1ZB', gstStateCode: '03', state: 'PUNJAB' });
  const qb = await must('POST', '/api/pos/checkout', {
    warehouseId: wh, customerId: (m.customer || m).id, series: 'quick',
    items: [{ productId: b.id, quantity: 1, unitPrice: 50 }], payments: [{ method: 'upi', amount: 59 }],
  });
  assert.equal(qb.documentType, 'quick_bill');
});
