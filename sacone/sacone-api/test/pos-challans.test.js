/** Delivery challans from SAC-POS: make one (stock out, no sale), list it, close it (stock back). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-pos-challans-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'challan-owner@example.invalid';
const SETUP = 'setup-pass-for-tests';
process.env.DEFAULT_ADMIN_EMAIL = OWNER;
process.env.DEFAULT_ADMIN_PASSWORD = SETUP;
const PASS = 'test-pass-1234';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { closeDatabase } = await import('../src/database/connection.js');
const { createApp } = await import('../src/app.js');
const { getDatabase } = await import('../src/database/connection.js');
const { productService, categoryService, unitService } = await import('../src/services/products.js');
const { inventoryMovementService } = await import('../src/services/inventory.js');
const { MOVEMENT_TYPES } = await import('../src/core/inventory-constants.js');

let server;
let base;
const t = {};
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
const stock = () => getDatabase().prepare('SELECT COALESCE(SUM(quantity_on_hand), 0) q FROM stock_levels WHERE product_id = ? AND warehouse_id = ?').get(t.productId, t.warehouseId).q;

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
  t.warehouseId = getDatabase().prepare('SELECT warehouse_id w FROM pos_devices').get().w;
  const actor = { user: { id: t.ownerId, fullName: 'Owner', email: OWNER }, permissions: ['*'] };
  const cat = categoryService.create({ name: 'Challan test' }, actor);
  const unit = unitService.create({ name: 'Piece', abbreviation: 'pc' }, actor);
  const p = productService.create({ name: 'Test Monitor', sku: 'TMON1', categoryId: cat.id, unitId: unit.id, sellingPrice: 1000, retailPrice: 1000, gstPercentage: 18 }, actor);
  t.productId = p.id;
  inventoryMovementService.createMovement({ movementType: MOVEMENT_TYPES.ADJUSTMENT_INCREASE, productId: p.id, warehouseId: t.warehouseId, quantity: 10, reason: 'opening', requiresApproval: false }, actor, null, { skipPermissionCheck: true });
});

after(() => {
  server?.close();
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a terminal makes a delivery challan: stock out, numbered, no sale', async () => {
  assert.equal(stock(), 10);
  const bad = await call('POST', '/api/v1/sync/challans', { device: t.device, body: { userId: 'nobody', purpose: 'approval', partyName: 'X', items: [{ productId: t.productId, quantity: 1 }] } });
  assert.equal(bad.status, 403);
  const ch = await must('POST', '/api/v1/sync/challans', { device: t.device, body: {
    userId: t.ownerId, purpose: 'approval', partyName: 'Ravi Traders', vehicleNumber: 'PB08 AB 1234',
    items: [{ productId: t.productId, quantity: 3, rate: 900 }],
  } });
  assert.ok(ch.challanNumber);
  assert.equal(ch.status, 'open');
  assert.equal(ch.totalValue, 2700);
  assert.equal(ch.createdBy, t.ownerId);
  assert.equal(stock(), 7);
  assert.equal(getDatabase().prepare('SELECT COUNT(*) n FROM pos_sales').get().n, 0);
  t.challanId = ch.id;

  const listed = await must('GET', `/api/v1/sync/challans?userId=${t.ownerId}&status=open`, { device: t.device });
  assert.deepEqual(listed.items.map((c) => c.id), [ch.id]);
  const one = await must('GET', `/api/v1/sync/challans/${ch.id}?userId=${t.ownerId}`, { device: t.device });
  assert.equal(one.items[0].quantity, 3);
});

test('closing as returned brings the stock back; it cannot be closed twice', async () => {
  const closed = await must('POST', `/api/v1/sync/challans/${t.challanId}/close`, { device: t.device, body: { userId: t.ownerId, as: 'returned' } });
  assert.equal(closed.status, 'returned');
  assert.equal(stock(), 10);
  const again = await call('POST', `/api/v1/sync/challans/${t.challanId}/close`, { device: t.device, body: { userId: t.ownerId, as: 'kept' } });
  assert.equal(again.status, 400);
  const open = await must('GET', `/api/v1/sync/challans?userId=${t.ownerId}&status=open`, { device: t.device });
  assert.equal(open.items.length, 0);
});

test('a terminal sees customer dues by age and notes a payment reminder on the CRM timeline', async () => {
  const made = await must('POST', '/api/customers', { token: t.owner, body: { name: 'POS AGEING CUSTOMER', phone: '9876543210' } });
  const c = made.customer || made;
  const day = (p) => new Date(Date.now() + 330 * 60000 + p * 86400000).toISOString().slice(0, 10);
  const ins = getDatabase().prepare(`INSERT INTO pos_sales (id, invoice_number, warehouse_id, customer_id, status, grand_total, amount_paid, amount_credit, payment_status, due_date, created_at, completed_at)
    VALUES (?, ?, ?, ?, 'completed', ?, 0, ?, 'credit', ?, ?, ?)`);
  ins.run('ag1', 'AG-1', t.warehouseId, c.id, 1000, 1000, day(5), `${day(-25)}T06:00:00.000Z`, `${day(-25)}T06:00:00.000Z`);
  ins.run('ag2', 'AG-2', t.warehouseId, c.id, 600, 600, day(-100), `${day(-130)}T06:00:00.000Z`, `${day(-130)}T06:00:00.000Z`);

  assert.equal((await call('GET', `/api/v1/sync/customers/${c.id}/ageing?userId=nobody`, { device: t.device })).status, 403);
  const one = await must('GET', `/api/v1/sync/customers/${c.id}/ageing?userId=${t.ownerId}`, { device: t.device });
  assert.equal(one.total, 1600);
  assert.equal(one.overdueTotal, 600);
  assert.equal(one.buckets.find((b) => b.key === '91-180').amount, 600);
  assert.equal(one.oldestDaysOverdue, 100);

  const all = await must('GET', `/api/v1/sync/customers/ageing?userId=${t.ownerId}`, { device: t.device });
  assert.equal(all.customers[c.id].overdue, 600);
  assert.equal(all.customers[c.id].bills, 2);

  const logged = await must('POST', `/api/v1/sync/customers/${c.id}/reminder`, { device: t.device, body: { userId: t.ownerId, channel: 'whatsapp', tone: 'firm', amount: 600, followUpDate: day(3) } });
  assert.deepEqual(logged, { logged: true, followUp: day(3) });
  const db = getDatabase();
  assert.match(db.prepare('SELECT notes FROM crm_activities WHERE customer_id = ?').get(c.id).notes, /Payment reminder \(firm\).*WhatsApp|whatsapp/);
  assert.equal(db.prepare('SELECT due_date FROM crm_followups WHERE customer_id = ?').get(c.id).due_date, day(3));
});
