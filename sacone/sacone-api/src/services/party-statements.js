import { currentFirmId, withFinancialYear } from '../database/context.js';
import { AppError } from '../core/http.js';
import { openingBalanceFor, openingBalancesOf } from './opening-balances.js';
import { getCoreDatabase, getDatabase } from '../database/connection.js';
import { repos } from '../repositories/index.js';
import { authService } from './index.js';
import {
  AGEING_BUCKETS,
  ageingBucket,
  resolveInvoicePaymentDisplay,
  round2,
} from '../repositories/sqlite/party-payments.js';

const customerRepo = repos.customers;
const supplierRepo = repos.suppliers;

/**
 * Money on receipts / payments not set against an invoice first pays off the party's opening
 * balance (see openingBalanceFor); only what is left over is an advance. `rows` in date order.
 * Returns id → ledger note, e.g. " (₹10193 against opening balance)".
 */
function unallocatedNotes(rows, opening) {
  let left = opening && opening.amount > 0 ? round2(opening.amount) : 0;
  const notes = {};
  for (const r of rows) {
    const free = round2(Number(r.unallocated_amount) || 0);
    if (free <= 0.001) continue;
    const toOpening = round2(Math.min(free, left));
    left = round2(left - toOpening);
    const advance = round2(free - toOpening);
    const parts = [];
    if (toOpening > 0.001) parts.push(`₹${toOpening} against opening balance`);
    if (advance > 0.001) parts.push(`incl. advance ₹${advance}`);
    notes[r.id] = ` (${parts.join(', ')})`;
  }
  return notes;
}

function daysBetween(fromDate, toDate = new Date().toISOString().slice(0, 10)) {
  const a = new Date(`${String(fromDate).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(toDate).slice(0, 10)}T00:00:00`);
  return Math.floor((b - a) / 86400000);
}

function emptyAgeing() {
  return Object.fromEntries(AGEING_BUCKETS.map((k) => [k, { amount: 0, count: 0, items: [] }]));
}

/** The firm whose books these are (its name signs payment reminders). */
function firmName() {
  try {
    const core = getCoreDatabase();
    const id = currentFirmId();
    const row = (id && core.prepare('SELECT name FROM firms WHERE id = ?').get(id))
      || core.prepare('SELECT name FROM firms WHERE is_primary = 1 LIMIT 1').get();
    return row?.name || '';
  } catch {
    return '';
  }
}

/**
 * Ageing as of today for a statement: what is still open on each bill (and the opening balance),
 * by days past its due date (no due date: the bill date). The whole balance, whatever dates the
 * statement shows.
 */
function statementAgeing(outstanding, kind) {
  const items = outstanding.items.map((i) => ({
    id: i.id,
    number: kind === 'customer' ? i.invoiceNumber : i.billNumber,
    date: kind === 'customer' ? i.invoiceDate : i.billDate,
    dueDate: i.dueDate || null,
    amount: kind === 'customer' ? i.invoiceAmount : i.billAmount,
    paid: i.paidAmount,
    due: i.dueAmount,
    daysOverdue: i.daysOverdue,
    bucket: i.ageingBucket,
  }));
  return {
    asOf: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10),
    buckets: AGEING_BUCKETS.map((key) => ({ key, amount: outstanding.buckets[key].amount, count: outstanding.buckets[key].count })),
    total: outstanding.total,
    overdueTotal: outstanding.overdueTotal,
    oldestDaysOverdue: items.reduce((m, i) => Math.max(m, i.daysOverdue), 0),
    items,
    firmName: firmName(),
  };
}

/** Ageing without some bills (Quick Bills left out of a statement): buckets and totals again. */
function withoutBills(ageing, ids) {
  const items = ageing.items.filter((i) => !ids.has(i.id));
  const buckets = ageing.buckets.map((b) => {
    const mine = items.filter((i) => i.bucket === b.key);
    return { ...b, amount: round2(mine.reduce((t, i) => t + i.due, 0)), count: mine.length };
  });
  return {
    ...ageing,
    items,
    buckets,
    total: round2(items.reduce((t, i) => t + i.due, 0)),
    overdueTotal: round2(items.filter((i) => i.daysOverdue > 0).reduce((t, i) => t + i.due, 0)),
    oldestDaysOverdue: items.reduce((m, i) => Math.max(m, i.daysOverdue), 0),
  };
}

export class PartyStatementService {
  customerStatement(customerId, query, actor) {
    query = withFinancialYear(query);
    authService.checkPermission(actor.permissions, 'parties.customers.view');
    const customer = customerRepo.findById(customerId);
    if (!customer) throw new AppError('Customer not found', 404);

    const dateFrom = query.dateFrom || '';
    const dateTo = query.dateTo || '';
    const firmId = query.firmId || '';
    const typeFilter = query.transactionType || '';

    const db = getDatabase();
    const lines = [];

    const saleParams = [customerId];
    let saleFilter = `customer_id = ? AND status != 'voided'`;
    if (firmId) { saleFilter += ' AND firm_id = ?'; saleParams.push(firmId); }

    const allSales = db.prepare(`
      SELECT id, invoice_number, grand_total, amount_paid, amount_credit, payment_status, due_date,
             COALESCE(completed_at, created_at) as txn_date, firm_id, COALESCE(document_type, '') AS document_type
      FROM pos_sales WHERE ${saleFilter}
      ORDER BY txn_date ASC
    `).all(...saleParams);
    // Quick Bills: left out of the statement when the firm also bills this customer on GST
    // invoices (quickBills=show puts them back; =hide leaves them out anyway).
    const isQuick = (row) => row.document_type === 'quick_bill';
    const quickRows = allSales.filter(isQuick);
    const hasGstInvoices = allSales.some((r) => !isQuick(r));
    const qbMode = query.quickBills === 'show' || query.quickBills === 'hide' ? query.quickBills : 'auto';
    const hideQuick = quickRows.length > 0 && (qbMode === 'hide' || (qbMode === 'auto' && hasGstInvoices));
    const quickIds = new Set(hideQuick ? quickRows.map((r) => r.id) : []);
    const sales = allSales.filter((r) => !quickIds.has(r.id));

    const returns = db.prepare(`
      SELECT r.id, r.return_number, r.note_number, r.grand_total, r.refund_amount, r.refund_method,
             r.created_at as txn_date, s.invoice_number, r.sale_id
      FROM pos_sales_returns r
      LEFT JOIN pos_sales s ON s.id = r.sale_id
      WHERE r.customer_id = ? AND r.status = 'completed'
      ORDER BY r.created_at ASC
    `).all(customerId).filter((r) => !quickIds.has(r.sale_id));

    let receipts = [];
    try {
      const rParams = [customerId];
      let rFilter = `customer_id = ? AND status = 'posted'`;
      if (firmId) { rFilter += ' AND firm_id = ?'; rParams.push(firmId); }
      receipts = db.prepare(`
        SELECT id, voucher_number, amount, unallocated_amount, receipt_date as txn_date, remarks
        FROM customer_receipts WHERE ${rFilter}
        ORDER BY receipt_date ASC
      `).all(...rParams);
    } catch {
      receipts = [];
    }

    for (const s of sales) {
      lines.push({
        date: String(s.txn_date).slice(0, 10),
        particulars: `Sales Invoice ${s.invoice_number}`,
        documentType: 'sales',
        documentNumber: s.invoice_number,
        documentId: s.id,
        debit: round2(s.grand_total),
        credit: 0,
        paymentStatus: s.payment_status,
      });
      // Invoice-time collections (POS tenders excluding pure credit)
      const paidAtSale = round2(s.amount_paid);
      // Only show POS collection that happened at sale if it wasn't later RV (RV increases amount_paid too).
      // Approximate: treat initial paid as part of invoice line credit for statement clarity when no RV table match.
      if (paidAtSale > 0.001 && !receipts.length) {
        // handled below via pos_payments when no RV yet — skip duplicate if RVs exist
      }
    }

    // POS payments as receipt lines (sale-tied collections)
    const posPays = db.prepare(`
      SELECT p.id, p.amount, p.method, p.created_at as txn_date, p.reference, s.invoice_number, s.id as sale_id
      FROM pos_payments p
      INNER JOIN pos_sales s ON s.id = p.sale_id
      WHERE s.customer_id = ? AND p.method != 'credit' AND s.status != 'voided'
      ORDER BY p.created_at ASC
    `).all(customerId).filter((p) => !quickIds.has(p.sale_id));
    for (const p of posPays) {
      lines.push({
        date: String(p.txn_date).slice(0, 10),
        particulars: `Collection on ${p.invoice_number} (${p.method})`,
        documentType: 'receipt',
        documentNumber: p.invoice_number,
        documentId: p.sale_id,
        debit: 0,
        credit: round2(p.amount),
        source: 'pos_payment',
        recordId: p.id,
      });
    }

    for (const r of returns) {
      const number = r.note_number || r.return_number;
      lines.push({
        date: String(r.txn_date).slice(0, 10),
        particulars: `Credit Note ${number}${r.invoice_number ? ` (vs ${r.invoice_number})` : ''}`,
        documentType: 'sales_return',
        documentNumber: number,
        documentId: r.id,
        debit: 0,
        credit: round2(r.grand_total),
      });
      // Money paid back on the note: the customer's balance goes back up by that much.
      if (Number(r.refund_amount) > 0.001) {
        lines.push({
          date: String(r.txn_date).slice(0, 10),
          particulars: `Refund paid on ${number} (${r.refund_method})`,
          documentType: 'refund',
          documentNumber: number,
          documentId: r.id,
          debit: round2(r.refund_amount),
          credit: 0,
        });
      }
    }

    const receiptNotes = unallocatedNotes(receipts, openingBalanceFor('customer', customerId));
    // money of a receipt set against a hidden Quick Bill is left out with that bill
    const onQuick = new Map();
    if (quickIds.size) {
      for (const a of db.prepare(`SELECT receipt_id, document_id, allocated_amount FROM customer_receipt_allocations WHERE document_type = 'sales_invoice'`).all()) {
        if (quickIds.has(a.document_id)) onQuick.set(a.receipt_id, round2((onQuick.get(a.receipt_id) || 0) + Number(a.allocated_amount)));
      }
    }
    for (const r0 of receipts) {
      const r = onQuick.has(r0.id) ? { ...r0, amount: round2(r0.amount - onQuick.get(r0.id)) } : r0;
      if (onQuick.has(r0.id) && r.amount < 0.005) continue;
      const advanceNote = receiptNotes[r.id] || '';
      lines.push({
        date: String(r.txn_date).slice(0, 10),
        particulars: `Receipt ${r.voucher_number}${advanceNote}${r.remarks ? ` — ${r.remarks}` : ''}`,
        documentType: 'receipt',
        documentNumber: r.voucher_number,
        documentId: r.id,
        debit: 0,
        credit: round2(r.amount),
        source: 'customer_receipt',
      });
    }

    const ob = openingBalanceFor('customer', customerId);
    if (ob) {
      lines.push({
        date: ob.asOfDate,
        particulars: `Opening balance${ob.notes ? ` — ${ob.notes}` : ''}`,
        documentType: 'opening_balance',
        documentNumber: 'OB',
        documentId: ob.id,
        debit: ob.amount > 0 ? ob.amount : 0,
        credit: ob.amount < 0 ? -ob.amount : 0,
        source: 'opening_balance',
      });
    }
    lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    // Opening = activity before dateFrom
    let opening = 0;
    const periodLines = [];
    for (const line of lines) {
      if (dateFrom && line.date < dateFrom) {
        opening = round2(opening + line.debit - line.credit);
        continue;
      }
      if (dateTo && line.date > dateTo) continue;
      if (typeFilter && line.documentType !== typeFilter
        && !(typeFilter === 'advance' && line.particulars.includes('advance'))) {
        continue;
      }
      periodLines.push(line);
    }

    let balance = opening;
    const withBalance = [];
    if (dateFrom) {
      withBalance.push({
        date: dateFrom,
        particulars: 'Opening Balance',
        documentType: 'opening',
        documentNumber: null,
        documentId: null,
        debit: opening > 0 ? opening : 0,
        credit: opening < 0 ? Math.abs(opening) : 0,
        balance: opening,
      });
    }

    let totalSales = 0;
    let totalReturns = 0;
    let totalReceipts = 0;
    let totalAdjustments = 0;

    for (const line of periodLines) {
      balance = round2(balance + line.debit - line.credit);
      withBalance.push({ ...line, balance });
      if (line.documentType === 'sales') totalSales = round2(totalSales + line.debit);
      if (line.documentType === 'sales_return') totalReturns = round2(totalReturns + line.credit);
      if (line.documentType === 'receipt') totalReceipts = round2(totalReceipts + line.credit);
      if (line.documentType === 'adjustment') totalAdjustments = round2(totalAdjustments + line.debit - line.credit);
    }

    const closingBalance = balance;
    const matchesLedger = !dateFrom && !dateTo && !typeFilter && !hideQuick
      ? Math.abs(closingBalance - round2(customer.outstandingBalance)) < 0.05
      : null;
    const quickDue = round2(quickRows.reduce((t, r) => t + Number(r.amount_credit || 0), 0));
    let ageing = statementAgeing(this.customerOutstanding({ customerId: customer.id }, actor), 'customer');
    if (hideQuick) ageing = withoutBills(ageing, quickIds);

    return {
      partyType: 'customer',
      customer: {
        id: customer.id,
        code: customer.code,
        name: customer.name,
        gstNumber: customer.gstNumber,
        phone: customer.phone,
        email: customer.email || null,
        outstandingBalance: customer.outstandingBalance,
      },
      filters: { dateFrom, dateTo, firmId, transactionType: typeFilter, quickBills: qbMode },
      // Quick Bills of this customer and whether this statement leaves them out
      quickBills: {
        count: quickRows.length,
        total: round2(quickRows.reduce((t, r) => t + Number(r.grand_total || 0), 0)),
        due: quickDue,
        hidden: hideQuick,
        hasGstInvoices,
      },
      summary: {
        openingBalance: opening,
        totalSales,
        totalReturns,
        totalReceipts,
        adjustments: totalAdjustments,
        closingBalance,
        totalReceivable: closingBalance,
      },
      lines: withBalance,
      closingBalance,
      matchesLedger,
      ageing,
    };
  }

  supplierStatement(supplierId, query, actor) {
    query = withFinancialYear(query);
    authService.checkPermission(actor.permissions, 'parties.suppliers.view');
    const supplier = supplierRepo.findById(supplierId);
    if (!supplier) throw new AppError('Supplier not found', 404);

    const dateFrom = query.dateFrom || '';
    const dateTo = query.dateTo || '';
    const typeFilter = query.transactionType || '';
    const db = getDatabase();
    const lines = [];

    const bills = db.prepare(`
      SELECT id, bill_number, grand_total, bill_date as txn_date, amount_payable, amount_paid, status, due_date
      FROM supplier_bills
      WHERE supplier_id = ? AND status != 'cancelled'
      ORDER BY bill_date ASC
    `).all(supplierId);

    for (const b of bills) {
      lines.push({
        date: String(b.txn_date).slice(0, 10),
        particulars: `Purchase Bill ${b.bill_number}`,
        documentType: 'purchase',
        documentNumber: b.bill_number,
        documentId: b.id,
        debit: 0,
        credit: round2(b.grand_total),
      });
    }

    try {
      const returns = db.prepare(`
        SELECT pr.id, pr.return_number, pr.note_number, pr.grand_total, pr.return_date as txn_date, b.bill_number
        FROM purchase_returns pr LEFT JOIN supplier_bills b ON b.id = pr.bill_id
        WHERE pr.supplier_id = ? AND pr.status != 'cancelled'
        ORDER BY pr.return_date ASC
      `).all(supplierId);
      for (const r of returns) {
        lines.push({
          date: String(r.txn_date).slice(0, 10),
          particulars: `Debit Note ${r.note_number || r.return_number}${r.bill_number ? ` (vs ${r.bill_number})` : ''}`,
          documentType: 'purchase_return',
          documentNumber: r.note_number || r.return_number,
          documentId: r.id,
          debit: round2(r.grand_total),
          credit: 0,
        });
      }
    } catch {
      // table may not exist in older DBs
    }

    const legacyPays = db.prepare(`
      SELECT id, amount, payment_date as txn_date, method, reference
      FROM supplier_payments WHERE supplier_id = ?
      ORDER BY payment_date ASC
    `).all(supplierId);
    for (const p of legacyPays) {
      lines.push({
        date: String(p.txn_date).slice(0, 10),
        particulars: `Payment (${p.method})${p.reference ? ` ${p.reference}` : ''}`,
        documentType: 'payment',
        documentNumber: p.reference || p.id.slice(0, 8),
        documentId: p.id,
        debit: round2(p.amount),
        credit: 0,
        source: 'legacy_supplier_payment',
      });
    }

    try {
      const vouchers = db.prepare(`
        SELECT id, voucher_number, amount, unallocated_amount, payment_date as txn_date, remarks
        FROM supplier_payment_vouchers
        WHERE supplier_id = ? AND status = 'posted'
        ORDER BY payment_date ASC
      `).all(supplierId);
      const voucherNotes = unallocatedNotes(vouchers, openingBalanceFor('supplier', supplierId));
      for (const v of vouchers) {
        const advanceNote = voucherNotes[v.id] || '';
        lines.push({
          date: String(v.txn_date).slice(0, 10),
          particulars: `Payment ${v.voucher_number}${advanceNote}${v.remarks ? ` — ${v.remarks}` : ''}`,
          documentType: 'payment',
          documentNumber: v.voucher_number,
          documentId: v.id,
          debit: round2(v.amount),
          credit: 0,
          source: 'supplier_payment_voucher',
        });
      }
    } catch {
      // ignore
    }

    const ob = openingBalanceFor('supplier', supplierId);
    if (ob) {
      lines.push({
        date: ob.asOfDate,
        particulars: `Opening balance${ob.notes ? ` — ${ob.notes}` : ''}`,
        documentType: 'opening_balance',
        documentNumber: 'OB',
        documentId: ob.id,
        debit: ob.amount < 0 ? -ob.amount : 0,
        credit: ob.amount > 0 ? ob.amount : 0,
        source: 'opening_balance',
      });
    }
    lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    let opening = 0;
    const periodLines = [];
    for (const line of lines) {
      if (dateFrom && line.date < dateFrom) {
        opening = round2(opening + line.credit - line.debit);
        continue;
      }
      if (dateTo && line.date > dateTo) continue;
      if (typeFilter && line.documentType !== typeFilter) continue;
      periodLines.push(line);
    }

    let balance = opening;
    const withBalance = [];
    if (dateFrom) {
      withBalance.push({
        date: dateFrom,
        particulars: 'Opening Balance',
        documentType: 'opening',
        documentNumber: null,
        documentId: null,
        debit: 0,
        credit: opening > 0 ? opening : 0,
        balance: opening,
      });
    }

    let totalPurchases = 0;
    let totalReturns = 0;
    let totalPayments = 0;
    let totalAdjustments = 0;

    for (const line of periodLines) {
      balance = round2(balance + line.credit - line.debit);
      withBalance.push({ ...line, balance });
      if (line.documentType === 'purchase') totalPurchases = round2(totalPurchases + line.credit);
      if (line.documentType === 'purchase_return') totalReturns = round2(totalReturns + line.debit);
      if (line.documentType === 'payment') totalPayments = round2(totalPayments + line.debit);
      if (line.documentType === 'adjustment') totalAdjustments = round2(totalAdjustments + line.credit - line.debit);
    }

    const closingBalance = balance;
    const matchesLedger = !dateFrom && !dateTo && !typeFilter
      ? Math.abs(closingBalance - round2(supplier.outstandingPayable)) < 0.05
      : null;

    return {
      partyType: 'supplier',
      supplier: {
        id: supplier.id,
        code: supplier.code,
        name: supplier.name,
        gstNumber: supplier.gstNumber,
        phone: supplier.phone,
        email: supplier.email || null,
        outstandingPayable: supplier.outstandingPayable,
      },
      filters: { dateFrom, dateTo, transactionType: typeFilter },
      summary: {
        openingBalance: opening,
        totalPurchases,
        totalReturns,
        totalPayments,
        adjustments: totalAdjustments,
        closingBalance,
        totalPayable: closingBalance,
      },
      lines: withBalance,
      closingBalance,
      matchesLedger,
      ageing: statementAgeing(this.supplierOutstanding({ supplierId: supplier.id }, actor), 'supplier'),
    };
  }

  customerOutstanding(query, actor) {
    authService.checkPermission(actor.permissions, 'parties.customers.view');
    const db = getDatabase();
    const customerId = query.customerId || null;
    const today = new Date().toISOString().slice(0, 10);
    const params = [];
    let filter = `s.status != 'voided' AND s.amount_credit > 0.001 AND c.is_walk_in = 0`;
    if (customerId) { filter += ' AND s.customer_id = ?'; params.push(customerId); }

    const rows = db.prepare(`
      SELECT s.id, s.invoice_number, s.grand_total, s.amount_paid, s.amount_credit, s.payment_status,
             s.due_date, s.customer_id, c.name as customer_name, c.code as customer_code,
             COALESCE(s.completed_at, s.created_at) as invoice_date
      FROM pos_sales s
      JOIN customers c ON c.id = s.customer_id
      WHERE ${filter}
      ORDER BY COALESCE(s.due_date, date(COALESCE(s.completed_at, s.created_at))) ASC
    `).all(...params);

    for (const ob of openingBalancesOf('customer')) {
      if (customerId && ob.partyId !== customerId) continue;
      const c = db.prepare('SELECT name, code FROM customers WHERE id = ?').get(ob.partyId);
      if (!c) continue;
      rows.unshift({
        id: ob.id, invoice_number: 'Opening balance', grand_total: ob.amount, amount_paid: round2(ob.amount - ob.remaining),
        amount_credit: ob.remaining, payment_status: 'credit', due_date: ob.asOfDate, customer_id: ob.partyId,
        customer_name: c.name, customer_code: c.code, invoice_date: ob.asOfDate, is_opening: 1,
      });
    }

    const buckets = emptyAgeing();
    const items = rows.map((row) => {
      const anchor = row.due_date || String(row.invoice_date).slice(0, 10);
      const days = daysBetween(anchor, today);
      const bucket = ageingBucket(days);
      const display = resolveInvoicePaymentDisplay({
        paymentStatus: row.payment_status,
        amountCredit: row.amount_credit,
        dueDate: row.due_date,
        today,
      });
      const item = {
        id: row.id,
        invoiceNumber: row.invoice_number,
        customerId: row.customer_id,
        customerName: row.customer_name,
        customerCode: row.customer_code,
        invoiceDate: String(row.invoice_date).slice(0, 10),
        dueDate: row.due_date,
        invoiceAmount: round2(row.grand_total),
        paidAmount: round2(row.amount_paid),
        dueAmount: round2(row.amount_credit),
        daysOverdue: Math.max(0, days),
        ageingBucket: bucket,
        displayStatus: display.displayStatus,
        isOverdue: display.isOverdue,
      };
      buckets[bucket].amount = round2(buckets[bucket].amount + item.dueAmount);
      buckets[bucket].count += 1;
      buckets[bucket].items.push(item);
      return item;
    });

    return {
      buckets,
      items,
      total: round2(items.reduce((s, i) => s + i.dueAmount, 0)),
      overdueTotal: round2(
        AGEING_BUCKETS.filter((b) => b !== 'current').reduce((s, b) => s + buckets[b].amount, 0)
      ),
    };
  }

  supplierOutstanding(query, actor) {
    authService.checkPermission(actor.permissions, 'parties.suppliers.view');
    const db = getDatabase();
    const supplierId = query.supplierId || null;
    const today = new Date().toISOString().slice(0, 10);
    const params = [];
    let filter = `b.status != 'cancelled' AND b.amount_payable > 0.001`;
    if (supplierId) { filter += ' AND b.supplier_id = ?'; params.push(supplierId); }

    const rows = db.prepare(`
      SELECT b.id, b.bill_number, b.grand_total, b.amount_paid, b.amount_payable, b.status,
             b.due_date, b.bill_date, b.supplier_id, s.name as supplier_name, s.code as supplier_code
      FROM supplier_bills b
      JOIN suppliers s ON s.id = b.supplier_id
      WHERE ${filter}
      ORDER BY COALESCE(b.due_date, b.bill_date) ASC
    `).all(...params);

    for (const ob of openingBalancesOf('supplier')) {
      if (supplierId && ob.partyId !== supplierId) continue;
      const sp = db.prepare('SELECT name, code FROM suppliers WHERE id = ?').get(ob.partyId);
      if (!sp) continue;
      rows.unshift({
        id: ob.id, bill_number: 'Opening balance', grand_total: ob.amount, amount_paid: round2(ob.amount - ob.remaining),
        amount_payable: ob.remaining, status: ob.remaining < ob.amount ? 'partial' : 'unpaid', due_date: ob.asOfDate, bill_date: ob.asOfDate,
        supplier_id: ob.partyId, supplier_name: sp.name, supplier_code: sp.code, is_opening: 1,
      });
    }

    const buckets = emptyAgeing();
    const items = rows.map((row) => {
      const anchor = row.due_date || row.bill_date;
      const days = daysBetween(anchor, today);
      const bucket = ageingBucket(days);
      const isOverdue = Boolean(row.due_date && row.due_date < today);
      let displayStatus = row.status === 'partial' ? 'Partially Paid' : 'Unpaid';
      if (isOverdue) displayStatus = 'Overdue';
      const item = {
        id: row.id,
        billNumber: row.bill_number,
        supplierId: row.supplier_id,
        supplierName: row.supplier_name,
        supplierCode: row.supplier_code,
        billDate: row.bill_date,
        dueDate: row.due_date,
        billAmount: round2(row.grand_total),
        paidAmount: round2(row.amount_paid),
        dueAmount: round2(row.amount_payable),
        daysOverdue: Math.max(0, days),
        ageingBucket: bucket,
        displayStatus,
        isOverdue,
      };
      buckets[bucket].amount = round2(buckets[bucket].amount + item.dueAmount);
      buckets[bucket].count += 1;
      buckets[bucket].items.push(item);
      return item;
    });

    return {
      buckets,
      items,
      total: round2(items.reduce((s, i) => s + i.dueAmount, 0)),
      overdueTotal: round2(
        AGEING_BUCKETS.filter((b) => b !== 'current').reduce((s, b) => s + buckets[b].amount, 0)
      ),
    };
  }

  statementCsv(statement) {
    const headers = ['Date', 'Particulars', 'Document', 'Debit', 'Credit', 'Balance'];
    const escape = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = statement.lines.map((l) => [
      l.date,
      l.particulars,
      l.documentNumber || '',
      l.debit || 0,
      l.credit || 0,
      l.balance || 0,
    ].map(escape).join(','));
    const out = [headers.join(','), ...rows];
    const ageing = statement.ageing;
    if (ageing) {
      out.push('', `Ageing as of ${ageing.asOf}`, ['Bucket', 'Bills', 'Amount'].join(','));
      for (const b of ageing.buckets) out.push([b.key === 'current' ? 'Not due' : `${b.key} days`, b.count, b.amount].map(escape).join(','));
      out.push(['Total', ageing.items.length, ageing.total].map(escape).join(','), ['Overdue', '', ageing.overdueTotal].map(escape).join(','));
      out.push('', ['Bill', 'Date', 'Due date', 'Amount', 'Paid', 'Due', 'Days overdue'].join(','));
      for (const i of ageing.items) out.push([i.number, i.date, i.dueDate || '', i.amount, i.paid, i.due, i.daysOverdue].map(escape).join(','));
    }
    return out.join('\n');
  }
}

export const partyStatementService = new PartyStatementService();

/** One customer's ageing as on a statement (for SAC-POS). */
export function customerAgeing(customerId, actor) {
  return statementAgeing(partyStatementService.customerOutstanding({ customerId }, actor), 'customer');
}

/**
 * Every customer's ageing in short (for the SAC-POS dues list): what is open, what is overdue,
 * the oldest bill's days overdue and the amount per bucket.
 */
export function allCustomersAgeing(actor) {
  const out = {};
  for (const i of partyStatementService.customerOutstanding({}, actor).items) {
    const c = out[i.customerId] || (out[i.customerId] = { total: 0, overdue: 0, oldestDaysOverdue: 0, bills: 0, buckets: Object.fromEntries(AGEING_BUCKETS.map((k) => [k, 0])) });
    c.total = round2(c.total + i.dueAmount);
    if (i.daysOverdue > 0) c.overdue = round2(c.overdue + i.dueAmount);
    c.oldestDaysOverdue = Math.max(c.oldestDaysOverdue, i.daysOverdue);
    c.bills += 1;
    c.buckets[i.ageingBucket] = round2(c.buckets[i.ageingBucket] + i.dueAmount);
  }
  return { asOf: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), buckets: AGEING_BUCKETS, customers: out };
}
