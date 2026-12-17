import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import { istDate } from '../core/ist.js';
import { getDatabase } from '../database/connection.js';
import { cleanSerials } from './warranty.js';

/**
 * Serial numbers on purchase bill lines. Each line may carry `serials` (typed / scanned, an array
 * or text split by commas / new lines) and `generateSerials: true` to have SACONE number the rest
 * of the units: <SKU>-<YYMMDD>-<0001>, counting on from the highest number already given with
 * that prefix. A serial can be on only one purchase bill per product.
 */


// The table comes with migration 065; a database not yet set up again (the main firm's file is
// migrated by `db:setup` at start) gets it here the first time it is used. Same SQL, idempotent.
const MIGRATION = path.join(path.dirname(fileURLToPath(import.meta.url)), '../database/migrations/065_purchase_serials.sql');
const ready = new WeakSet();
const db = () => {
  const d = getDatabase();
  if (!ready.has(d)) {
    if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'purchase_item_serials'").get()) d.exec(fs.readFileSync(MIGRATION, 'utf8'));
    ready.add(d);
  }
  return d;
};

function prefixFor(product, date) {
  const sku = String(product.sku || 'SN').toUpperCase().replace(/[^A-Z0-9-]+/g, '').slice(0, 20) || 'SN';
  const ymd = String(date || istDate()).slice(0, 10).replace(/-/g, '').slice(2);
  return `${sku}-${ymd}-`;
}

function nextNumbers(prefix, count, taken) {
  const rows = db().prepare('SELECT serial_number FROM purchase_item_serials WHERE serial_number LIKE ?').all(`${prefix}%`);
  let max = 0;
  for (const r of [...rows.map((x) => x.serial_number), ...taken]) {
    if (!String(r).toUpperCase().startsWith(prefix)) continue;
    const n = Number(String(r).slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return Array.from({ length: count }, (_, i) => `${prefix}${String(max + i + 1).padStart(4, '0')}`);
}

/**
 * Work out each line's serials before anything is saved (errors stop the bill).
 * lines: [{ product, quantity, serials?, generateSerials? }] → [{ serials, generated: Set }]
 */
export function planBillSerials(lines, { billDate, exceptBillId = null } = {}) {
  const plan = [];
  const all = [];
  lines.forEach((line) => {
    const name = line.product.name;
    const typed = cleanSerials(line.serials, line.quantity, name);
    const qty = Math.floor(Number(line.quantity) || 0);
    let generated = [];
    if (line.generateSerials) {
      if (Number(line.quantity) !== qty) throw new AppError(`${name}: serial numbers can be generated only for whole units`, 400);
      if (qty > 500) throw new AppError(`${name}: at most 500 serial numbers per line`, 400);
      generated = nextNumbers(prefixFor(line.product, billDate), Math.max(0, qty - typed.length), all);
    }
    const serials = [...typed, ...generated];
    for (const s of serials) all.push(s.toUpperCase());
    plan.push({ productId: line.product.id, productName: name, serials, generated: new Set(generated) });
  });
  // the same serial twice on this bill, or already on another purchase bill for the product
  const seen = new Map();
  for (const p of plan) {
    for (const s of p.serials) {
      const k = `${p.productId}|${s.toUpperCase()}`;
      if (seen.has(k)) throw new AppError(`${p.productName}: serial number ${s} is on two lines`, 400);
      seen.set(k, true);
    }
    if (!p.serials.length) continue;
    const clash = db().prepare(`
      SELECT x.serial_number, b.bill_number FROM purchase_item_serials x JOIN supplier_bills b ON b.id = x.bill_id
      WHERE x.product_id = ? AND UPPER(x.serial_number) IN (${p.serials.map(() => '?').join(',')})
        ${exceptBillId ? 'AND x.bill_id != ?' : ''} AND b.status != 'cancelled' LIMIT 1
    `).get(p.productId, ...p.serials.map((s) => s.toUpperCase()), ...(exceptBillId ? [exceptBillId] : []));
    if (clash) throw new AppError(`${p.productName}: serial number ${clash.serial_number} is already on purchase bill ${clash.bill_number}`, 409, 'SERIAL_PURCHASED');
  }
  return plan;
}

/** Store the planned serials of a bill (replacing what it had). */
export function saveBillSerials(billId, plan, userId) {
  const ins = db().prepare('INSERT INTO purchase_item_serials (id, bill_id, line_no, product_id, serial_number, generated, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db().prepare('DELETE FROM purchase_item_serials WHERE bill_id = ?').run(billId);
  plan.forEach((p, lineNo) => {
    for (const s of p.serials) ins.run(generateId(), billId, lineNo, p.productId, s, p.generated.has(s) ? 1 : 0, userId || null, nowIso());
  });
}

export function deleteBillSerials(billId) {
  db().prepare('DELETE FROM purchase_item_serials WHERE bill_id = ?').run(billId);
}

/** line_no → [serial] of a bill. */
export function serialsByBillLine(billId) {
  const out = {};
  for (const r of db().prepare('SELECT line_no, serial_number FROM purchase_item_serials WHERE bill_id = ? ORDER BY line_no, serial_number').all(billId)) {
    (out[r.line_no] ||= []).push(r.serial_number);
  }
  return out;
}

/** Where a serial was bought: [{ serial, productName, sku, billNumber, billDate, supplierName, generated }]. */
export function purchaseOfSerial(serial) {
  return db().prepare(`
    SELECT x.serial_number, x.generated, p.name AS product_name, p.sku, b.id AS bill_id, b.bill_number, b.bill_date,
      b.supplier_invoice_number, s.name AS supplier_name
    FROM purchase_item_serials x
    JOIN supplier_bills b ON b.id = x.bill_id
    LEFT JOIN products p ON p.id = x.product_id
    LEFT JOIN suppliers s ON s.id = b.supplier_id
    WHERE UPPER(x.serial_number) = UPPER(?) AND b.status != 'cancelled'
    ORDER BY b.bill_date DESC LIMIT 10
  `).all(String(serial || '').trim()).map((r) => ({
    serial: r.serial_number, generated: Boolean(r.generated), productName: r.product_name, sku: r.sku,
    billId: r.bill_id, billNumber: r.bill_number, billDate: r.bill_date, supplierInvoiceNumber: r.supplier_invoice_number, supplierName: r.supplier_name,
  }));
}
