import crypto from 'crypto';
import fs from 'fs';
import { nowIso } from '../core/utils.js';
import { AppError } from '../core/http.js';
import { firmDatabasePath, getCoreDatabase, getFirmDatabase } from '../database/connection.js';
import { getOwnerBooks, ownerBooksPath } from './db.js';

/**
 * Copies ERP *summaries* into the owner books (one way: ERP → owner-books.db). The Owner pages read
 * only these copies; nothing here writes to an ERP book, and the ERP never reads the owner file.
 *
 * Per firm and per day (India time, +5:30):
 *   sales      bills that are not voided (date = completed, else created): taxable, GST, total,
 *              credit still due on the bill; sales returns on their own day; cost of goods sold.
 *   flows      money in / out by mode (cash, upi, bank, credit) and by source: POS sale tenders,
 *              customer receipts, supplier payments (bill payments and vouchers), sales-return
 *              refunds, agent commission payments and transfers between accounts (cash book).
 *   purchases  supplier bills that are not cancelled.
 *
 * Cost of goods follows the per-sale profit rule (services/sale-profit.js, "avg" basis): a cost
 * entered on the bill line wins, else the weighted average of the item's purchase-bill rates up to
 * the sale date, else the Product Master purchase price. A line with no cost from any of these
 * (zero or missing) counts as ZERO profit: its cost is taken as equal to its sale value, and that
 * sale value is kept apart (no_cost_value) so the P&L can say how much of the sales had no cost.
 *
 * A quick bill counts at its full value, GST included (bought at 90, sold at 100 + 18 GST = 118:
 * sale 118, profit 28); its returns come back the same way. Tax invoices and cash invoices count
 * before GST. The GST columns still carry every bill's GST, quick bills included.
 */

const IST = "'+330 minutes'";
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const MODES = { cash: 'cash', upi: 'upi', bank: 'bank', cheque: 'bank', card: 'bank', other: 'bank', credit: 'credit', credit_note: 'credit' };
const modeOf = (m) => MODES[String(m || '').toLowerCase()] || 'bank';

/** Every active firm's book: the first firm lives in the main file, the others in data/firms/. */
export function erpBooks() {
  const core = getCoreDatabase();
  const firms = core.prepare('SELECT id, name, db_file, is_primary FROM firms WHERE is_active = 1 ORDER BY is_primary DESC, created_at').all();
  const out = [];
  for (const f of firms) {
    if (f.db_file && !fs.existsSync(firmDatabasePath(f.db_file))) {
      out.push({ firmId: f.id, name: f.name, error: 'The firm file is missing' });
      continue;
    }
    try {
      out.push({ firmId: f.id, name: f.name, db: f.db_file ? getFirmDatabase(f.id) : core });
    } catch (err) {
      out.push({ firmId: f.id, name: f.name, error: err.message });
    }
  }
  return out;
}

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** Purchase-bill rates per product, oldest first, with running quantity and value (for averages). */
function purchaseHistory(db) {
  const byProduct = new Map();
  if (!hasTable(db, 'supplier_bill_items')) return byProduct;
  const rows = db.prepare(`
    SELECT bi.product_id, b.bill_date, bi.quantity, bi.unit_price, bi.discount_percent, bi.taxable_amount
    FROM supplier_bill_items bi JOIN supplier_bills b ON b.id = bi.bill_id
    WHERE b.status != 'cancelled' AND bi.quantity > 0 AND bi.product_id IS NOT NULL
    ORDER BY b.bill_date ASC, b.created_at ASC, bi.sort_order ASC`).all();
  for (const r of rows) {
    const qty = Number(r.quantity);
    const value = Number(r.taxable_amount) > 0
      ? Number(r.taxable_amount)
      : Number(r.unit_price) * qty * (1 - Number(r.discount_percent || 0) / 100);
    const list = byProduct.get(r.product_id) || [];
    const prev = list[list.length - 1];
    list.push({ date: String(r.bill_date).slice(0, 10), cumQty: (prev?.cumQty || 0) + qty, cumValue: (prev?.cumValue || 0) + value });
    byProduct.set(r.product_id, list);
  }
  return byProduct;
}

function upTo(list, date) {
  let lo = 0; let hi = list.length - 1; let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found >= 0 ? list[found] : null;
}

/** Cost per unit of a sale line, or null when it has no purchase cost (→ zero profit). */
export function unitCostOf(line, history) {
  const qty = Number(line.quantity);
  if (Number(line.cost_amount) > 0 && qty > 0) return Number(line.cost_amount) / qty;
  const p = upTo(history.get(line.product_id) || [], line.day);
  if (p && p.cumQty > 0 && p.cumValue > 0) return p.cumValue / p.cumQty;
  if (Number(line.master_price) > 0) return Number(line.master_price);
  return null;
}

/** Everything the owner books keep about one firm, read from its ERP book. */
export function summariseFirm(db) {
  const sales = new Map();
  const day = (d) => {
    if (!sales.has(d)) sales.set(d, { day: d, invoices: 0, taxable: 0, gst: 0, total: 0, credit: 0, returns: 0, return_taxable: 0, return_gst: 0, return_total: 0, cogs: 0, no_cost_value: 0, no_cost_lines: 0 });
    return sales.get(d);
  };
  const flows = new Map();
  const flow = (d, mode, direction, source, amount, count = 1) => {
    const a = Number(amount) || 0;
    if (!a) return;
    const key = `${d}|${mode}|${direction}|${source}`;
    const f = flows.get(key) || { day: d, mode, direction, source, amount: 0, count: 0 };
    f.amount += a; f.count += count;
    flows.set(key, f);
  };
  const saleDay = `date(COALESCE(s.completed_at, s.created_at), ${IST})`;
  const bills = new Map();

  if (hasTable(db, 'pos_sales')) {
    const cols = new Set(db.prepare('PRAGMA table_info(pos_sales)').all().map((c) => c.name));
    const numberCol = cols.has('invoice_number') ? 's.invoice_number' : 'NULL';
    const typeCol = cols.has('document_type') ? 's.document_type' : 'NULL';
    // a quick bill's sale value includes its GST
    const quick = `(COALESCE(${typeCol}, '') = 'quick_bill')`;
    const gstOf = (table, alias) => (db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'gst_amount') ? `COALESCE(${alias}.gst_amount, 0)` : '0');
    for (const r of db.prepare(`
      SELECT ${saleDay} AS d, COUNT(*) AS n, SUM(s.taxable_amount + CASE WHEN ${quick} THEN COALESCE(s.gst_amount, 0) ELSE 0 END) AS taxable, SUM(s.gst_amount) AS gst,
             SUM(s.grand_total) AS total, SUM(s.amount_credit) AS credit
      FROM pos_sales s WHERE s.status != 'voided' GROUP BY d`).all()) {
      Object.assign(day(r.d), { invoices: r.n, taxable: r.taxable || 0, gst: r.gst || 0, total: r.total || 0, credit: r.credit || 0 });
    }

    // cost of goods: every sold line on its sale day, returned quantity taken back on the return day
    const history = purchaseHistory(db);
    const lines = db.prepare(`
      SELECT si.id, si.sale_id, si.product_id, si.quantity,
             si.taxable_amount + CASE WHEN ${quick} THEN ${gstOf('pos_sale_items', 'si')} ELSE 0 END AS taxable_amount, si.cost_amount, p.purchase_price AS master_price, ${saleDay} AS day
      FROM pos_sale_items si JOIN pos_sales s ON s.id = si.sale_id LEFT JOIN products p ON p.id = si.product_id
      WHERE s.status != 'voided'`).all();
    const unit = new Map();
    // each bill: number, date and profit (sale value less cost; returns taken off the same bill)
    for (const b of db.prepare(`SELECT s.id, ${numberCol} AS number, ${typeCol} AS doc_type, ${saleDay} AS day,
      s.taxable_amount + CASE WHEN ${quick} THEN COALESCE(s.gst_amount, 0) ELSE 0 END AS taxable FROM pos_sales s WHERE s.status != 'voided'`).all()) {
      bills.set(b.id, { ref: b.id, number: b.number || b.id.slice(0, 8), docType: b.doc_type || null, day: b.day, profit: Number(b.taxable) || 0, sale: Number(b.taxable) || 0 });
    }
    for (const l of lines) {
      const qty = Number(l.quantity) || 0;
      if (qty <= 0) continue;
      const cost = unitCostOf(l, history);
      const soldAt = Number(l.taxable_amount) / qty;
      unit.set(l.id, { cost, soldAt, saleId: l.sale_id });
      const bill = bills.get(l.sale_id);
      if (bill) bill.profit -= cost == null ? Number(l.taxable_amount) : cost * qty;
      const d = day(l.day);
      if (cost == null) {
        d.cogs += Number(l.taxable_amount);
        d.no_cost_value += Number(l.taxable_amount);
        d.no_cost_lines += 1;
      } else d.cogs += cost * qty;
    }

    if (hasTable(db, 'pos_sales_returns')) {
      const retDay = `date(r.created_at, ${IST})`;
      for (const r of db.prepare(`
        SELECT ${retDay} AS d, COUNT(*) AS n, SUM(r.subtotal + CASE WHEN ${quick} THEN COALESCE(r.gst_amount, 0) ELSE 0 END) AS taxable, SUM(r.gst_amount) AS gst, SUM(r.grand_total) AS total
        FROM pos_sales_returns r JOIN pos_sales s ON s.id = r.sale_id
        WHERE r.status = 'completed' AND s.status != 'voided' GROUP BY d`).all()) {
        Object.assign(day(r.d), { returns: r.n, return_taxable: r.taxable || 0, return_gst: r.gst || 0, return_total: r.total || 0 });
      }
      for (const ri of db.prepare(`
        SELECT ${retDay} AS d, ri.sale_item_id, ri.quantity,
               ri.taxable_amount + CASE WHEN ${quick} THEN ${gstOf('pos_sales_return_items', 'ri')} ELSE 0 END AS taxable_amount
        FROM pos_sales_return_items ri JOIN pos_sales_returns r ON r.id = ri.return_id JOIN pos_sales s ON s.id = r.sale_id
        WHERE r.status = 'completed' AND s.status != 'voided'`).all()) {
        const u = unit.get(ri.sale_item_id);
        if (!u) continue;
        const d = day(ri.d);
        const qty = Number(ri.quantity) || 0;
        const bill = bills.get(u.saleId);
        if (bill) bill.sale -= Number(ri.taxable_amount) || u.soldAt * qty;
        if (bill && u.cost != null) bill.profit -= (Number(ri.taxable_amount) || u.soldAt * qty) - u.cost * qty;
        if (u.cost == null) {
          // a zero-profit line comes back at what it was sold for
          const back = Number(ri.taxable_amount) || u.soldAt * qty;
          d.cogs -= back;
          d.no_cost_value -= back;
        } else d.cogs -= u.cost * qty;
      }
      // refunds go out by their mode; a credit note lowers what the customer owes
      for (const r of db.prepare(`
        SELECT ${retDay} AS d, r.refund_method AS m, SUM(r.refund_amount) AS a, COUNT(*) AS n
        FROM pos_sales_returns r JOIN pos_sales s ON s.id = r.sale_id
        WHERE r.status = 'completed' AND s.status != 'voided' GROUP BY d, m`).all()) {
        flow(r.d, modeOf(r.m), 'out', 'refund', r.a, r.n);
      }
    }

    if (hasTable(db, 'pos_payments')) {
      for (const r of db.prepare(`
        SELECT ${saleDay} AS d, p.method AS m, SUM(p.amount) AS a, COUNT(*) AS n
        FROM pos_payments p JOIN pos_sales s ON s.id = p.sale_id
        WHERE s.status != 'voided' GROUP BY d, m`).all()) {
        flow(r.d, modeOf(r.m), 'in', 'sale', r.a, r.n);
      }
    }
  }

  if (hasTable(db, 'customer_receipts')) {
    for (const r of db.prepare(`SELECT receipt_date AS d, payment_mode AS m, SUM(amount) AS a, COUNT(*) AS n
      FROM customer_receipts WHERE status = 'posted' GROUP BY d, m`).all()) {
      flow(String(r.d).slice(0, 10), modeOf(r.m), 'in', 'receipt', r.a, r.n);
      // money received against credit bills lowers what is due
      flow(String(r.d).slice(0, 10), 'credit', 'out', 'receipt', r.a, r.n);
    }
  }
  if (hasTable(db, 'supplier_payment_vouchers')) {
    for (const r of db.prepare(`SELECT payment_date AS d, payment_mode AS m, SUM(amount) AS a, COUNT(*) AS n
      FROM supplier_payment_vouchers WHERE status = 'posted' GROUP BY d, m`).all()) {
      flow(String(r.d).slice(0, 10), modeOf(r.m), 'out', 'supplier', r.a, r.n);
    }
  }
  if (hasTable(db, 'supplier_payments')) {
    for (const r of db.prepare(`SELECT substr(COALESCE(payment_date, created_at), 1, 10) AS d, method AS m, SUM(amount) AS a, COUNT(*) AS n
      FROM supplier_payments GROUP BY d, m`).all()) {
      flow(r.d, modeOf(r.m), 'out', 'supplier', r.a, r.n);
    }
  }
  if (hasTable(db, 'commission_payments')) {
    for (const r of db.prepare(`SELECT payment_date AS d, payment_mode AS m, SUM(amount) AS a, COUNT(*) AS n
      FROM commission_payments WHERE status = 'posted' GROUP BY d, m`).all()) {
      flow(String(r.d).slice(0, 10), modeOf(r.m), 'out', 'commission', r.a, r.n);
    }
  }
  // the cash book also repeats receipts and supplier payments (counted above); only transfers between
  // accounts (cash deposited in the bank and so on) are taken from it
  if (hasTable(db, 'cash_book_entries') && hasTable(db, 'financial_payment_accounts')) {
    for (const r of db.prepare(`
      SELECT e.entry_date AS d, a.account_type AS m, e.direction AS dir,
             SUM(CASE WHEN e.status = 'reversed' THEN 0 ELSE e.amount END) AS a, COUNT(*) AS n
      FROM cash_book_entries e JOIN financial_payment_accounts a ON a.id = e.payment_account_id
      WHERE e.source_type = 'bank_transfer' GROUP BY d, m, dir`).all()) {
      flow(String(r.d).slice(0, 10), modeOf(r.m), r.dir === 'out' ? 'out' : 'in', 'transfer', r.a, r.n);
    }
  }

  // opening balances of the cash / UPI / bank accounts (cash in hand starts from these)
  const accCols = hasTable(db, 'financial_payment_accounts') ? new Set(db.prepare('PRAGMA table_info(financial_payment_accounts)').all().map((c) => c.name)) : null;
  const openings = accCols
    ? db.prepare(`SELECT account_type AS t, SUM(${accCols.has('opening_balance') ? 'COALESCE(opening_balance, 0)' : '0'}) AS a, COUNT(*) AS n
        FROM financial_payment_accounts WHERE ${accCols.has('is_active') ? 'COALESCE(is_active, 1) = 1' : '1'} GROUP BY t`).all()
      .reduce((acc, r) => {
        const m = modeOf(r.t);
        if (m === 'credit') return acc;
        acc[m] = acc[m] || { mode: m, opening: 0, accounts: 0 };
        acc[m].opening += Number(r.a) || 0; acc[m].accounts += r.n;
        return acc;
      }, {})
    : {};

  const purchases = hasTable(db, 'supplier_bills')
    ? db.prepare(`SELECT substr(bill_date, 1, 10) AS day, COUNT(*) AS bills, SUM(grand_total - gst_amount) AS taxable, SUM(gst_amount) AS gst, SUM(grand_total) AS total
        FROM supplier_bills WHERE status != 'cancelled' GROUP BY day`).all()
    : [];

  return {
    sales: [...sales.values()].filter((s) => s.day).map((s) => {
      const o = { ...s };
      for (const k of Object.keys(o)) if (typeof o[k] === 'number' && !['invoices', 'returns', 'no_cost_lines'].includes(k)) o[k] = round2(o[k]);
      return o;
    }),
    flows: [...flows.values()].filter((f) => f.day && round2(f.amount)).map((f) => ({ ...f, amount: round2(f.amount) })),
    purchases: purchases.filter((p) => p.day).map((p) => ({ ...p, taxable: round2(p.taxable), gst: round2(p.gst), total: round2(p.total) })),
    openings: Object.values(openings).map((o) => ({ ...o, opening: round2(o.opening) })),
    bills: [...bills.values()].filter((b) => b.day).map((b) => ({ ...b, profit: round2(b.profit), sale: round2(b.sale) })),
  };
}

/**
 * Rewrite the owner books' copy of the ERP summaries. A firm whose book cannot be read keeps its
 * last copy and shows the error.
 */
export function refreshFromErp({ books = erpBooks() } = {}) {
  const ob = getOwnerBooks();
  const now = nowIso();
  const result = [];
  for (const b of books) {
    let summary = null;
    let error = b.error || null;
    if (!error) {
      try { summary = summariseFirm(b.db); } catch (err) { error = err.message; }
    }
    ob.transaction(() => {
      ob.prepare(`INSERT INTO ob_erp_firms (firm_id, name, refreshed_at, error) VALUES (?, ?, ?, ?)
        ON CONFLICT(firm_id) DO UPDATE SET name = excluded.name, error = excluded.error,
          refreshed_at = CASE WHEN excluded.error IS NULL THEN excluded.refreshed_at ELSE ob_erp_firms.refreshed_at END`)
        .run(b.firmId, b.name, summary ? now : null, error);
      if (!summary) return;
      for (const t of ['ob_erp_sales_daily', 'ob_erp_flows_daily', 'ob_erp_purchases_daily']) ob.prepare(`DELETE FROM ${t} WHERE firm_id = ?`).run(b.firmId);
      const s = ob.prepare(`INSERT INTO ob_erp_sales_daily (firm_id, day, invoices, taxable, gst, total, credit, returns, return_taxable, return_gst, return_total, cogs, no_cost_value, no_cost_lines)
        VALUES (@firm, @day, @invoices, @taxable, @gst, @total, @credit, @returns, @return_taxable, @return_gst, @return_total, @cogs, @no_cost_value, @no_cost_lines)`);
      for (const r of summary.sales) s.run({ firm: b.firmId, ...r });
      const f = ob.prepare('INSERT INTO ob_erp_flows_daily (firm_id, day, mode, direction, source, amount, count) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const r of summary.flows) f.run(b.firmId, r.day, r.mode, r.direction, r.source, r.amount, r.count);
      const p = ob.prepare('INSERT INTO ob_erp_purchases_daily (firm_id, day, bills, taxable, gst, total) VALUES (?, ?, ?, ?, ?, ?)');
      for (const r of summary.purchases) p.run(b.firmId, r.day, r.bills, r.taxable, r.gst, r.total);
      ob.prepare('DELETE FROM ob_erp_openings WHERE firm_id = ?').run(b.firmId);
      const o = ob.prepare('INSERT INTO ob_erp_openings (firm_id, mode, opening, accounts) VALUES (?, ?, ?, ?)');
      for (const r of summary.openings || []) o.run(b.firmId, r.mode, r.opening, r.accounts);
      syncBillEntries(ob, b, summary.bills || [], now);
    })();
    result.push({ firmId: b.firmId, name: b.name, error, days: summary?.sales.length ?? 0 });
  }
  // firms no longer in the ERP list are left out of the totals
  const keep = new Set(books.map((b) => b.firmId));
  for (const r of ob.prepare('SELECT firm_id FROM ob_erp_firms').all()) {
    if (!keep.has(r.firm_id)) {
      ob.transaction(() => {
        for (const t of ['ob_erp_sales_daily', 'ob_erp_flows_daily', 'ob_erp_purchases_daily', 'ob_erp_openings', 'ob_erp_firms']) ob.prepare(`DELETE FROM ${t} WHERE firm_id = ?`).run(r.firm_id);
      })();
    }
  }
  ob.prepare("INSERT INTO ob_settings (key, value) VALUES ('erp_refreshed_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(now);
  return { refreshedAt: now, firms: result };
}

/**
 * The income category a firm's bill profits go under: one whose name has the firm's first word
 * (e.g. "Sarthi Goods & Services SALES PROFITS"), else "<FIRM> SALES PROFITS" is made.
 */
export function firmIncomeCategory(ob, firmId, name, now = nowIso()) {
  const word = String(name || '').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const cats = ob.prepare("SELECT id, name FROM ob_categories WHERE kind = 'income'").all();
  const found = word ? cats.find((c) => c.name.toLowerCase().includes(word)) : null;
  if (found) return found.id;
  const id = crypto.randomUUID();
  ob.prepare("INSERT INTO ob_categories (id, kind, name, group_name, created_at) VALUES (?, 'income', ?, 'Business Active Income', ?)")
    .run(id, `${name} SALES PROFITS`.slice(0, 80), now);
  return id;
}

/** Where bills sold below cost go (an expense: a loss on a bill). */
function lossCategory(ob, now) {
  const name = 'Bills sold below cost';
  const c = ob.prepare("SELECT id FROM ob_categories WHERE kind = 'expense' AND name = ? COLLATE NOCASE").get(name);
  if (c) return c.id;
  const id = crypto.randomUUID();
  ob.prepare("INSERT INTO ob_categories (id, kind, name, group_name, created_at) VALUES (?, 'expense', ?, 'Business Losses', ?)").run(id, name, now);
  return id;
}

/**
 * Each bill's profit as an entry: income "Bill <number>" on the bill's date under the firm's
 * category (a loss: an expense under "Bills sold below cost"). An entry the owner edited is kept as
 * edited; one the owner deleted is not added again; a bill voided in the ERP is taken out.
 */
/**
 * What each bill's income entry is: its profit (the default), or a set % of its sale value before
 * GST (a quick bill: with GST; less returns on that bill) for the bill types listed in `docTypes` (e.g. only tax invoices;
 * empty = every bill). Bills of other types keep their profit. Stored in ob_settings as bill_income.
 */
export function billIncomeRule(ob = getOwnerBooks()) {
  const row = ob.prepare("SELECT value FROM ob_settings WHERE key = 'bill_income'").get();
  let v = {};
  try { v = row ? JSON.parse(row.value) : {}; } catch { v = {}; }
  const percent = Number(v.percent);
  const docTypes = Array.isArray(v.docTypes) && v.docTypes.length ? v.docTypes.map(String) : null;
  return v.basis === 'sale' && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? { basis: 'sale', percent, docTypes } : { basis: 'profit', percent: null, docTypes: null };
}

const DOC_TYPES = new Set(['tax_invoice', 'cash_invoice', 'quick_bill']);

export function saveBillIncomeRule({ basis, percent, docTypes } = {}) {
  const ob = getOwnerBooks();
  let rule;
  if (basis === 'sale') {
    const p = Math.round(Number(percent) * 100) / 100;
    if (!Number.isFinite(p) || p < 0 || p > 100) throw new AppError('The percentage is 0–100%', 400, 'BAD_PERCENT');
    const types = Array.isArray(docTypes) ? [...new Set(docTypes.map(String))] : [];
    if (types.some((t) => !DOC_TYPES.has(t))) throw new AppError('Bill types are tax_invoice, cash_invoice or quick_bill', 400, 'BAD_DOC_TYPE');
    rule = { basis: 'sale', percent: p, docTypes: types.length ? types : null };
  } else rule = { basis: 'profit', percent: null, docTypes: null };
  ob.prepare("INSERT INTO ob_settings (key, value) VALUES ('bill_income', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(rule));
  return rule;
}

function syncBillEntries(ob, firm, bills, now) {
  const rule = billIncomeRule(ob);
  const incomeCat = firmIncomeCategory(ob, firm.firmId, firm.name, now);
  let lossCat = null;
  const skipped = new Set(ob.prepare('SELECT erp_ref FROM ob_erp_bill_skips').all().map((r) => r.erp_ref));
  const existing = new Map(ob.prepare('SELECT id, erp_ref, edited FROM ob_entries WHERE erp_firm_id = ?').all(firm.firmId).map((r) => [r.erp_ref, r]));
  const ins = ob.prepare(`INSERT INTO ob_entries (id, entry_date, kind, amount, category_id, note, source, fingerprint, created_at, updated_at, erp_firm_id, erp_ref, edited)
    VALUES (?, ?, ?, ?, ?, ?, 'erp_bill', ?, ?, ?, ?, ?, 0)`);
  const upd = ob.prepare('UPDATE ob_entries SET entry_date = ?, kind = ?, amount = ?, category_id = ?, note = ?, fingerprint = ?, updated_at = ? WHERE id = ?');
  const seen = new Set();
  for (const bill of bills) {
    const b = { ...bill, ref: `${firm.firmId}|${bill.ref}` }; // a bill is known by firm and sale
    seen.add(b.ref);
    if (skipped.has(b.ref)) continue;
    const bySale = rule.basis === 'sale' && (!rule.docTypes || rule.docTypes.includes(b.docType));
    const value = bySale ? round2(((b.sale ?? 0) * rule.percent) / 100) : b.profit;
    const loss = value < 0;
    if (loss && !lossCat) lossCat = lossCategory(ob, now);
    const row = [b.day, loss ? 'expense' : 'income', Math.abs(value), loss ? lossCat : incomeCat, `Bill ${b.number}`];
    const fp = `erp|${b.ref}`;
    const old = existing.get(b.ref);
    if (!old) ins.run(crypto.randomUUID(), ...row, fp, now, now, firm.firmId, b.ref);
    else if (!old.edited) upd.run(...row, fp, now, old.id);
  }
  const del = ob.prepare('DELETE FROM ob_entries WHERE id = ?');
  for (const [ref, r] of existing) if (!seen.has(ref) && !r.edited) del.run(r.id);
}

export const ERP_REFRESH_EVERY_MS = 60 * 60 * 1000;

/** Refresh when the copy is older than an hour (or was never made). */
export function refreshIfStale({ maxAgeMs = ERP_REFRESH_EVERY_MS } = {}) {
  const row = getOwnerBooks().prepare("SELECT value FROM ob_settings WHERE key = 'erp_refreshed_at'").get();
  if (row && Date.now() - Date.parse(row.value) < maxAgeMs) return null;
  return refreshFromErp();
}

let timer = null;
/** Hourly refresh in the API, only once the owner has started using SACONE Owner. */
export function startErpRefresh({ everyMs = ERP_REFRESH_EVERY_MS } = {}) {
  if (timer || String(process.env.OWNER_ERP_REFRESH || '').toLowerCase() === 'off') return;
  const run = () => {
    try {
      if (fs.existsSync(ownerBooksPath())) refreshIfStale({ maxAgeMs: everyMs - 60 * 1000 });
    } catch (err) {
      console.error(`[owner-books] ERP refresh: ${err.message}`);
    }
  };
  timer = setInterval(run, everyMs);
  timer.unref();
}
