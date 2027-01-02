/**
 * A supplier's invoice number goes on one purchase bill of that supplier, and a customer's PO
 * number on one live invoice of that customer (compared on letters and digits, case ignored).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-dupref-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
process.env.DEFAULT_ADMIN_EMAIL = 'dupref-test@example.invalid';
process.env.DEFAULT_ADMIN_PASSWORD = 'setup-pass-for-tests';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { getDatabase, closeDatabase } = await import('../src/database/connection.js');
const { assertSupplierInvoiceFree, assertCustomerPoFree } = await import('../src/core/duplicate-refs.js');
const { purchaseService } = await import('../src/services/purchases.js');

const actor = { user: { id: 'test', fullName: 'Test', roleSlug: 'owner_admin' }, permissions: ['*'] };
const id = () => crypto.randomUUID();
const now = new Date().toISOString();
const ids = {};

before(async () => {
  await runDatabaseSetup();
  const db = getDatabase();
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const insert = (t, row) => {
    const keys = Object.keys(row).filter((k) => cols(t).includes(k));
    db.prepare(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
  };
  ids.wh = id();
  insert('warehouses', { id: ids.wh, code: 'W1', name: 'MAIN', is_active: 1, created_at: now, updated_at: now });
  ids.prod = id();
  insert('products', { id: ids.prod, name: 'TEST ITEM', sku: 'TEST-ITEM', gst_percentage: 18, hsn_code: '8536', is_active: 1, created_at: now, updated_at: now });
  for (const k of ['supA', 'supB']) {
    ids[k] = id();
    insert('suppliers', { id: ids[k], code: k, name: k, is_active: 1, created_at: now, updated_at: now });
  }
  ids.bill = id();
  insert('supplier_bills', { id: ids.bill, bill_number: 'PB/1', supplier_id: ids.supA, supplier_invoice_number: 'Inv 12', bill_date: now.slice(0, 10), subtotal: 0, gst_amount: 0, grand_total: 0, amount_paid: 0, amount_payable: 0, status: 'open', reference_type: 'purchase_bill', created_at: now, updated_at: now });
  for (const k of ['custA', 'custB']) {
    ids[k] = id();
    insert('customers', { id: ids[k], code: k, name: k, is_walk_in: 0, is_active: 1, created_at: now, updated_at: now });
  }
  const sale = (no, status) => {
    const s = id();
    insert('pos_sales', { id: s, invoice_number: no, customer_id: ids.custA, warehouse_id: ids.wh, status, customer_po_number: 'PO/77', payment_status: 'credit', subtotal: 0, item_discount_total: 0, invoice_discount: 0, taxable_amount: 0, cgst_amount: 0, sgst_amount: 0, igst_amount: 0, gst_amount: 0, grand_total: 0, amount_paid: 0, amount_credit: 0, created_at: now, completed_at: now, document_type: 'tax_invoice' });
    return s;
  };
  sale('T/0001-E1', 'voided');
  ids.sale = sale('T/0001', 'completed');
  sale('T/0009', 'voided');
  getDatabase().prepare("UPDATE pos_sales SET customer_po_number = 'OLD-PO' WHERE invoice_number = 'T/0009'").run();
});

after(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('supplier invoice number: blocked on a second bill of the same supplier only', () => {
  assert.throws(() => assertSupplierInvoiceFree(ids.supA, 'INV12'), (e) => e.code === 'DUPLICATE_SUPPLIER_INVOICE' && /PB\/1/.test(e.message));
  assert.throws(() => assertSupplierInvoiceFree(ids.supA, ' inv  12 '), /already entered/);
  assert.throws(() => assertSupplierInvoiceFree(ids.supA, 'INV-12'), /already entered/); // separators ignored
  assert.throws(() => assertSupplierInvoiceFree(ids.supA, 'inv/12'), /already entered/);
  assert.doesNotThrow(() => assertSupplierInvoiceFree(ids.supB, 'INV 12')); // another supplier
  assert.doesNotThrow(() => assertSupplierInvoiceFree(ids.supA, 'INV 12', ids.bill)); // editing that bill
  assert.doesNotThrow(() => assertSupplierInvoiceFree(ids.supA, '')); // blank is never a duplicate
  assert.doesNotThrow(() => assertSupplierInvoiceFree(ids.supA, 'INV 13'));
});

test('purchase bill save refuses a repeated supplier invoice number', () => {
  assert.throws(() => purchaseService.createBill({
    supplierId: ids.supA, supplierInvoiceNumber: 'inv12', warehouseId: ids.wh,
    items: [{ productId: ids.prod, quantity: 1, unitPrice: 100 }],
  }, actor, null), (e) => e.code === 'DUPLICATE_SUPPLIER_INVOICE');
  assert.equal(getDatabase().prepare('SELECT COUNT(*) n FROM supplier_bills').get().n, 1);
});

test('customer PO number: blocked on a second live invoice of the same customer only', () => {
  assert.throws(() => assertCustomerPoFree(ids.custA, 'po/77'), (e) => e.code === 'DUPLICATE_CUSTOMER_PO' && /T\/0001/.test(e.message));
  assert.throws(() => assertCustomerPoFree(ids.custA, 'PO 77'), /already on invoice/);
  assert.doesNotThrow(() => assertCustomerPoFree(ids.custB, 'PO/77')); // another customer
  assert.doesNotThrow(() => assertCustomerPoFree(ids.custA, 'PO/77', ids.sale)); // editing that invoice
  assert.doesNotThrow(() => assertCustomerPoFree(ids.custA, 'OLD-PO')); // only on a deleted invoice
  assert.doesNotThrow(() => assertCustomerPoFree(ids.custA, null));
});
