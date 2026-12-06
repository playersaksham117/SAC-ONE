/**
 * Item-wise sales / purchase registers (the "Item-wise CSV" in the ERP) on a throwaway database:
 * one row per bill line with the firm, party, HSN, rate and CGST / SGST or IGST.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-register-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
process.env.DEFAULT_ADMIN_EMAIL = 'register-test@example.invalid';
process.env.DEFAULT_ADMIN_PASSWORD = 'setup-pass-for-tests';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { getDatabase, closeDatabase } = await import('../src/database/connection.js');
const { itemRegisterService } = await import('../src/services/item-register.js');

const actor = { user: { id: 'test', fullName: 'Test', roleSlug: 'owner_admin' }, permissions: ['*'] };
const id = () => crypto.randomUUID();
const now = new Date().toISOString();

before(async () => {
  await runDatabaseSetup();
  const db = getDatabase();
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const insert = (t, row) => {
    const keys = Object.keys(row).filter((k) => cols(t).includes(k));
    db.prepare(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
  };
  const c = db.prepare('SELECT id FROM companies LIMIT 1').get();
  if (c) db.prepare("UPDATE companies SET business_name = 'TEST FIRM', gst_number = '03ABCDE1234F1Z5' WHERE id = ?").run(c.id);
  else insert('companies', { id: id(), business_name: 'TEST FIRM', gst_number: '03ABCDE1234F1Z5', created_at: now, updated_at: now });
  const wh = id();
  insert('warehouses', { id: wh, code: 'W1', name: 'MAIN', is_active: 1, created_at: now, updated_at: now });
  const prod = id();
  insert('products', { id: prod, name: 'TEST ITEM', sku: 'TEST-ITEM', is_active: 1, created_at: now, updated_at: now });
  const cust = id();
  insert('customers', { id: cust, code: 'C1', name: 'ACME', gst_number: '03AAACA1111A1Z1 ', state: 'PUNJAB', is_walk_in: 0, is_active: 1, created_at: now, updated_at: now });
  const sale = (no, igst) => {
    const s = id();
    insert('pos_sales', {
      id: s, invoice_number: no, customer_id: cust, warehouse_id: wh, status: 'completed', payment_status: 'credit', subtotal: 1000, item_discount_total: 0,
      invoice_discount: 0, taxable_amount: 1000, cgst_amount: igst ? 0 : 90, sgst_amount: igst ? 0 : 90, igst_amount: igst ? 180 : 0,
      gst_amount: 180, grand_total: 1180, amount_paid: 0, amount_credit: 1180, created_at: now, completed_at: now, document_type: 'tax_invoice',
    });
    insert('pos_sale_items', { id: id(), sale_id: s, product_id: prod, product_name: 'MCB 63A', sku: 'MCB63', hsn_code: '8536', quantity: 2, unit_price: 250, discount_amount: 0, discount_percent: 0, gst_percentage: 18, taxable_amount: 500, gst_amount: 90, line_total: 590, quantity_returned: 0, sort_order: 0 });
    insert('pos_sale_items', { id: id(), sale_id: s, product_id: prod, product_name: 'LUG 16 SQ.MM', sku: 'LUG16', hsn_code: '8536', quantity: 10, unit_price: 50, discount_amount: 0, discount_percent: 0, gst_percentage: 18, taxable_amount: 500, gst_amount: 90, line_total: 590, quantity_returned: 0, sort_order: 1 });
  };
  sale('T/0001', false);
  sale('T/0002', true);
  const sup = id();
  insert('suppliers', { id: sup, code: 'S1', name: 'SUPPLIER', gst_number: '07AAACS2222B1Z2', state: 'DELHI', is_active: 1, created_at: now, updated_at: now });
  const bill = id();
  insert('supplier_bills', { id: bill, bill_number: 'PB/1', supplier_id: sup, bill_date: now.slice(0, 10), subtotal: 1000, gst_amount: 180, grand_total: 1180, amount_paid: 0, amount_payable: 1180, status: 'open', reference_type: 'purchase_bill', created_at: now, updated_at: now, supplier_invoice_number: 'INV-9', cgst_amount: 0, sgst_amount: 0, igst_amount: 180 });
  insert('supplier_bill_items', { id: id(), bill_id: bill, product_id: prod, product_name: 'MCCB 100A', sku: 'MCCB100', hsn_code: '8536', quantity: 1, unit_price: 1000, discount_percent: 0, gst_percentage: 18, taxable_amount: 1000, gst_amount: 180, cgst_amount: 0, sgst_amount: 0, igst_amount: 180, line_total: 1180, sort_order: 0 });
});

after(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sales register: one row per line, firm and customer on every row, CGST/SGST or IGST', () => {
  const { items, bills } = itemRegisterService.sales({}, actor);
  assert.equal(bills, 2);
  assert.equal(items.length, 4);
  for (const r of items) {
    assert.equal(r.firmName, 'TEST FIRM');
    assert.equal(r.firmGstin, '03ABCDE1234F1Z5');
    assert.equal(r.party, 'ACME');
    assert.equal(r.partyGstin, '03AAACA1111A1Z1');
    assert.equal(r.hsn, '8536');
  }
  const local = items.filter((r) => r.number === 'T/0001');
  assert.deepEqual(local.map((r) => [r.line, r.item, r.quantity, r.rate, r.taxable, r.cgst, r.sgst, r.igst]), [
    [1, 'MCB 63A', 2, 250, 500, 45, 45, 0],
    [2, 'LUG 16 SQ.MM', 10, 50, 500, 45, 45, 0],
  ]);
  const inter = items.filter((r) => r.number === 'T/0002');
  assert.deepEqual(inter.map((r) => [r.cgst, r.sgst, r.igst]), [[0, 0, 90], [0, 0, 90]]);
  assert.equal(inter[0].billTotal, 1180);
});

test('purchase register: the bill line with supplier, its own IGST and the bill totals', () => {
  const { items } = itemRegisterService.purchases({}, actor);
  assert.equal(items.length, 1);
  const [r] = items;
  assert.equal(r.firmName, 'TEST FIRM');
  assert.equal(r.number, 'PB/1');
  assert.equal(r.supplierInvoice, 'INV-9');
  assert.equal(r.party, 'SUPPLIER');
  assert.equal(r.partyGstin, '07AAACS2222B1Z2');
  assert.deepEqual([r.item, r.hsn, r.quantity, r.rate, r.taxable, r.cgst, r.sgst, r.igst, r.amount], ['MCCB 100A', '8536', 1, 1000, 1000, 0, 0, 180, 1180]);
});
