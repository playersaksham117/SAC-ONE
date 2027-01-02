import { AppError } from './http.js';
import { getDatabase } from '../database/connection.js';

/**
 * Reference numbers are compared on their letters and digits only, case ignored:
 * "inv 12", "INV-12" and "Inv/12" are the same number.
 */
const SEPARATORS = [' ', '-', '/', '.', '_', '\\', '#', ',', ':', '(', ')'];
const key = (col) => SEPARATORS.reduce((sql, ch) => `REPLACE(${sql}, '${ch}', '')`, `UPPER(TRIM(COALESCE(${col}, '')))`);
export const refKey = (v) => String(v ?? '').toUpperCase().replace(/[\s\-/._\\#,:()]/g, '');
const norm = refKey;

/**
 * A supplier's invoice number can be entered on only one purchase bill of that supplier
 * (another supplier may use the same number). excludeBillId: the bill being edited.
 */
export function assertSupplierInvoiceFree(supplierId, invoiceNumber, excludeBillId = null) {
  const n = norm(invoiceNumber);
  if (!n || !supplierId) return;
  const hit = getDatabase().prepare(`
    SELECT bill_number FROM supplier_bills
    WHERE supplier_id = ? AND ${key('supplier_invoice_number')} = ? AND id <> COALESCE(?, '')
      AND COALESCE(status, '') <> 'cancelled'
    LIMIT 1`).get(supplierId, n, excludeBillId);
  if (hit) {
    throw new AppError(`Supplier invoice ${String(invoiceNumber).trim()} is already entered on purchase bill ${hit.bill_number}.`, 409, 'DUPLICATE_SUPPLIER_INVOICE');
  }
}

/**
 * A customer's PO number can be on only one live invoice of that customer (voided and
 * edited-away copies don't count). excludeSaleId: the invoice being edited.
 */
export function assertCustomerPoFree(customerId, poNumber, excludeSaleId = null) {
  const n = norm(poNumber);
  if (!n || !customerId) return;
  const hit = getDatabase().prepare(`
    SELECT invoice_number FROM pos_sales
    WHERE customer_id = ? AND ${key('customer_po_number')} = ? AND id <> COALESCE(?, '')
      AND COALESCE(status, '') <> 'voided'
    LIMIT 1`).get(customerId, n, excludeSaleId);
  if (hit) {
    throw new AppError(`Customer PO ${String(poNumber).trim()} is already on invoice ${hit.invoice_number}.`, 409, 'DUPLICATE_CUSTOMER_PO');
  }
}
