/** Quotations keep each line's unit (MTRS, SET…): new, edited, and old ones saved without it. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-quote-unit-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
const OWNER = 'quoteunit-owner@example.invalid';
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

test('a quotation line prints the product unit, not pieces', async () => {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO units (id, name, abbreviation, is_active, created_at, updated_at) VALUES ('unit-m', 'METERS TEST', 'MTRST', 1, ?, ?)").run(now, now);
  const lookup = async (url, name) => (await must('POST', url, { name, code: name.slice(0, 3).toUpperCase() })).id;
  const product = await must('POST', '/api/products', {
    name: 'INDUSTRIAL CABLE TEST 1.50 SQ.MM', sku: 'CABLE-M', unitId: 'unit-m', gstPercentage: 18, hsnCode: '8544',
    categoryId: await lookup('/api/categories', 'Wires test'), brandId: await lookup('/api/brands', 'Havtest'),
    sellingPrice: 30, retailPrice: 35, itemType: 'goods',
  });
  const items = [{ productId: product.id, quantity: 180, unitPrice: 35 }];
  const unitOf = (id) => db.prepare('SELECT unit_abbreviation u FROM pos_quotation_items WHERE quotation_id = ?').get(id).u;

  const quote = await must('POST', '/api/pos/quotations', { items });
  assert.equal(quote.items[0].unitAbbreviation, 'MTRST');
  assert.equal(unitOf(quote.id), 'MTRST');
  assert.equal(quote.grandTotal, 7434);

  await must('PUT', `/api/pos/quotations/${quote.id}`, { items });
  assert.equal(unitOf(quote.id), 'MTRST');

  db.prepare('UPDATE pos_quotation_items SET unit_abbreviation = NULL WHERE quotation_id = ?').run(quote.id);
  assert.equal((await must('GET', `/api/pos/quotations/${quote.id}`)).items[0].unitAbbreviation, 'MTRST');
});

test('terms: typed ones are kept, else the firm\'s usual quotation terms; phone marks stay off prints', async () => {
  const { customerNotes } = await import('../src/repositories/sqlite/quotations.js');
  assert.equal(customerNotes('From SALES TRIZON 1 (POSTR-Q1-0012)'), null);
  assert.equal(customerNotes('Delivery Friday · From COUNTER SAC (POS1-Q1-0001)'), 'Delivery Friday');
  assert.equal(customerNotes('From Monday (by hand)'), 'From Monday (by hand)');

  const productId = getDatabase().prepare("SELECT id FROM products WHERE sku = 'CABLE-M'").get().id;
  const items = [{ productId, quantity: 1, unitPrice: 35 }];
  assert.match((await must('POST', '/api/pos/quotations', { items })).termsConditions, /not a tax invoice/);
  await must('PUT', '/api/settings/quotation.terms', { value: '50% advance\nBalance on delivery' });
  assert.equal((await must('GET', '/api/settings/invoice')).quotationTerms, '50% advance\nBalance on delivery');
  const usual = await must('POST', '/api/pos/quotations', { items, notes: 'Site visit extra' });
  assert.equal(usual.termsConditions, '50% advance\nBalance on delivery');
  assert.equal(usual.customerNotes, 'Site visit extra');
  const own = await must('POST', '/api/pos/quotations', { items, termsConditions: 'Full advance' });
  assert.equal(own.termsConditions, 'Full advance');
  const edited = await must('PUT', `/api/pos/quotations/${own.id}`, { items, notes: 'New note', termsConditions: 'Net 15 days' });
  assert.equal(edited.termsConditions, 'Net 15 days');
  assert.equal(edited.notes, 'New note');

  // an edit in the ERP changes the customer's note only; the terminal mark stays on record
  const mark = 'From COUNTER SAC (POS1-Q1-0001)';
  const phone = await must('POST', '/api/pos/quotations', { items, notes: `Old · ${mark}` });
  assert.equal(phone.customerNotes, 'Old');
  const changed = await must('PUT', `/api/pos/quotations/${phone.id}`, { items, notes: 'Changed' });
  assert.equal(changed.notes, `Changed · ${mark}`);
  assert.equal(changed.customerNotes, 'Changed');
  const cleared = await must('PUT', `/api/pos/quotations/${phone.id}`, { items, notes: '' });
  assert.equal(cleared.notes, mark);
  assert.equal(cleared.customerNotes, null);
});
