/**
 * Item-wise sales and purchase registers for CSV: one row per bill line with the firm, the
 * invoice, the party, the product, HSN, quantity, rate, discount, taxable value, CGST / SGST /
 * IGST and totals. The bills are the ones the Sales invoices / Purchase bill lists show for the
 * same filters (and financial year).
 */
import { getDatabase } from '../database/connection.js';
import { istDate } from '../core/ist.js';
import { repos } from '../repositories/index.js';
import { posService } from './pos.js';
import { purchaseService } from './purchases.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const dateOf = (v) => {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v).slice(0, 10) : istDate(d);
};

function firm() {
  const c = repos.company.get() || {};
  return { firmName: c.businessName || c.legalName || '', firmGstin: c.gstNumber || '', firmState: c.state || '' };
}

/** Lines of the given bills, in bill order then line order. */
function linesOf(sql, ids) {
  if (!ids.length) return new Map();
  const rows = getDatabase().prepare(sql).all(JSON.stringify(ids));
  const byBill = new Map();
  for (const row of rows) {
    if (!byBill.has(row.billId)) byBill.set(row.billId, []);
    byBill.get(row.billId).push(row);
  }
  return byBill;
}

/** CGST / SGST / IGST of one line: the bill's own split (IGST bill, or CGST + SGST halves). */
function split(gst, interstate) {
  const g = r2(gst);
  if (interstate) return { cgst: 0, sgst: 0, igst: g };
  const half = r2(g / 2);
  return { cgst: half, sgst: r2(g - half), igst: 0 };
}

export const itemRegisterService = {
  sales(filters, actor) {
    const list = posService.listSales({ ...filters, limit: 5000, offset: 0 }, actor);
    const sales = list.items || [];
    const extra = new Map(getDatabase().prepare(`
      SELECT s.id, c.gst_number AS gstin, c.state, c.is_walk_in AS walkIn
      FROM pos_sales s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(sales.map((s) => s.id))).map((r) => [r.id, r]));
    const lines = linesOf(`
      SELECT i.sale_id AS billId, i.product_name AS item, i.sku, i.hsn_code AS hsn, i.quantity, u.name AS unit,
        i.unit_price AS rate, i.discount_percent AS discountPercent, i.discount_amount AS discountAmount,
        i.taxable_amount AS taxable, i.gst_percentage AS gstPercent, i.gst_amount AS gst, i.line_total AS amount,
        i.short_description AS description
      FROM pos_sale_items i LEFT JOIN products p ON p.id = i.product_id LEFT JOIN units u ON u.id = p.unit_id
      WHERE i.sale_id IN (SELECT value FROM json_each(?))
      ORDER BY i.sale_id, i.sort_order, i.rowid
    `, sales.map((s) => s.id));
    const f = firm();
    const rows = [];
    for (const s of sales) {
      const x = extra.get(s.id) || {};
      const interstate = Number(s.igstAmount || 0) > 0;
      (lines.get(s.id) || []).forEach((l, i) => rows.push({
        ...f,
        number: s.invoiceNumber, date: dateOf(s.createdAt), type: s.documentType === 'quick_bill' ? 'Quick Bill' : 'Tax invoice',
        status: s.status, party: x.walkIn || !s.customerName ? 'Walk-in' : s.customerName, partyGstin: (x.gstin || '').trim(), partyState: x.state || '',
        supply: interstate ? 'Inter-state (IGST)' : 'Intra-state (CGST + SGST)',
        line: i + 1, item: l.item, description: l.description || '', sku: l.sku, hsn: l.hsn, quantity: l.quantity, unit: l.unit || '',
        rate: r2(l.rate), discountPercent: l.discountPercent || 0, discountAmount: r2(l.discountAmount),
        taxable: r2(l.taxable), gstPercent: l.gstPercent, ...split(l.gst, interstate), gst: r2(l.gst), amount: r2(l.amount),
        billTaxable: r2(s.taxableAmount), billGst: r2(s.gstAmount), billDiscount: r2(Number(s.itemDiscountTotal || 0) + Number(s.invoiceDiscount || 0)),
        billTotal: r2(s.grandTotal), paid: r2(s.amountPaid), due: r2(s.amountCredit),
      }));
    }
    return { items: rows, bills: sales.length, total: list.total };
  },

  purchases(filters, actor) {
    const list = purchaseService.listBills({ ...filters, limit: 5000, offset: 0 }, actor);
    const bills = list.items || [];
    const extra = new Map(getDatabase().prepare(`
      SELECT b.id, s.gst_number AS gstin, s.state
      FROM supplier_bills b LEFT JOIN suppliers s ON s.id = b.supplier_id
      WHERE b.id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(bills.map((b) => b.id))).map((r) => [r.id, r]));
    const lines = linesOf(`
      SELECT i.bill_id AS billId, i.product_name AS item, i.sku, i.hsn_code AS hsn, i.quantity, u.name AS unit,
        i.unit_price AS rate, i.discount_percent AS discountPercent, i.taxable_amount AS taxable,
        i.gst_percentage AS gstPercent, i.gst_amount AS gst, i.cgst_amount AS cgst, i.sgst_amount AS sgst,
        i.igst_amount AS igst, i.line_total AS amount, i.batch_number AS batch
      FROM supplier_bill_items i LEFT JOIN products p ON p.id = i.product_id LEFT JOIN units u ON u.id = p.unit_id
      WHERE i.bill_id IN (SELECT value FROM json_each(?))
      ORDER BY i.bill_id, i.sort_order, i.rowid
    `, bills.map((b) => b.id));
    const f = firm();
    const rows = [];
    for (const b of bills) {
      const x = extra.get(b.id) || {};
      const interstate = Number(b.igstAmount || 0) > 0;
      (lines.get(b.id) || []).forEach((l, i) => {
        const own = Number(l.cgst || 0) + Number(l.sgst || 0) + Number(l.igst || 0) > 0;
        const taxes = own ? { cgst: r2(l.cgst), sgst: r2(l.sgst), igst: r2(l.igst) } : split(l.gst, interstate);
        const gross = r2(Number(l.quantity || 0) * Number(l.rate || 0));
        rows.push({
          ...f,
          number: b.billNumber, supplierInvoice: b.supplierInvoiceNumber || '', date: dateOf(b.billDate), status: b.status,
          party: b.supplierName || '', partyGstin: (x.gstin || '').trim(), partyState: x.state || '',
          supply: interstate ? 'Inter-state (IGST)' : 'Intra-state (CGST + SGST)',
          line: i + 1, item: l.item, sku: l.sku, hsn: l.hsn, quantity: l.quantity, unit: l.unit || '', batch: l.batch || '',
          rate: r2(l.rate), discountPercent: l.discountPercent || 0, discountAmount: r2(Math.max(0, gross - Number(l.taxable || 0))),
          taxable: r2(l.taxable), gstPercent: l.gstPercent, ...taxes, gst: r2(l.gst), amount: r2(l.amount),
          billTaxable: r2(b.taxableAmount ?? b.subtotal), billGst: r2(b.gstAmount), billTotal: r2(b.grandTotal),
          paid: r2(b.amountPaid), due: r2(b.amountPayable),
        });
      });
    }
    return { items: rows, bills: bills.length, total: list.total };
  },
};
