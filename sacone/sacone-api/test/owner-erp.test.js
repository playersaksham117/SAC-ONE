/**
 * SACONE Owner: the copy of ERP summaries (sales, cost of goods, money flows by mode, purchases),
 * weekly / monthly / quarterly / yearly reports, the monthly budget and the combined P&L.
 * Runs on a throwaway owner-books file and a small ERP book made in memory.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-owner-erp-'));
process.env.OWNER_BOOKS_PATH = path.join(dir, 'owner-books.db');
process.env.DATABASE_PATH = path.join(dir, 'unused.db');

const { refreshFromErp, summariseFirm, saveBillIncomeRule } = await import('../src/owner-books/erp-sync.js');
const { ownerInsights, bucketOf } = await import('../src/owner-books/insights.js');
const { ownerBooks } = await import('../src/owner-books/service.js');
const { closeOwnerBooks, getOwnerBooks } = await import('../src/owner-books/db.js');

/** A minimal ERP book with the tables the owner copy reads. */
function makeErp() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE products (id TEXT PRIMARY KEY, purchase_price REAL, item_type TEXT);
    CREATE TABLE pos_sales (id TEXT PRIMARY KEY, status TEXT, taxable_amount REAL, gst_amount REAL, grand_total REAL, amount_credit REAL, created_at TEXT, completed_at TEXT);
    CREATE TABLE pos_sale_items (id TEXT PRIMARY KEY, sale_id TEXT, product_id TEXT, quantity REAL, taxable_amount REAL, cost_amount REAL, sort_order INTEGER DEFAULT 0);
    CREATE TABLE pos_payments (id TEXT PRIMARY KEY, sale_id TEXT, method TEXT, amount REAL, created_at TEXT);
    CREATE TABLE pos_sales_returns (id TEXT PRIMARY KEY, sale_id TEXT, status TEXT, subtotal REAL, gst_amount REAL, grand_total REAL, refund_method TEXT, refund_amount REAL, created_at TEXT);
    CREATE TABLE pos_sales_return_items (id TEXT PRIMARY KEY, return_id TEXT, sale_item_id TEXT, quantity REAL, taxable_amount REAL);
    CREATE TABLE supplier_bills (id TEXT PRIMARY KEY, bill_date TEXT, status TEXT, gst_amount REAL, grand_total REAL, created_at TEXT);
    CREATE TABLE supplier_bill_items (id TEXT PRIMARY KEY, bill_id TEXT, product_id TEXT, quantity REAL, unit_price REAL, discount_percent REAL, taxable_amount REAL, sort_order INTEGER DEFAULT 0);
    CREATE TABLE customer_receipts (id TEXT PRIMARY KEY, receipt_date TEXT, payment_mode TEXT, amount REAL, status TEXT);
    CREATE TABLE supplier_payment_vouchers (id TEXT PRIMARY KEY, payment_date TEXT, payment_mode TEXT, amount REAL, status TEXT);
    CREATE TABLE financial_payment_accounts (id TEXT PRIMARY KEY, account_type TEXT);
    CREATE TABLE cash_book_entries (id TEXT PRIMARY KEY, entry_date TEXT, payment_account_id TEXT, direction TEXT, amount REAL, source_type TEXT, status TEXT);

    INSERT INTO products VALUES ('billed', 0, 'goods'), ('master', 40, 'goods'), ('nocost', 0, 'goods');
    -- bought 10 billed @ 50 then 10 @ 70 (average 60 from 20 May)
    INSERT INTO supplier_bills VALUES ('b1', '2026-05-01', 'open', 90, 590, '2026-05-01'), ('b2', '2026-05-20', 'open', 126, 826, '2026-05-20');
    INSERT INTO supplier_bill_items VALUES ('bi1', 'b1', 'billed', 10, 50, 0, 500, 0), ('bi2', 'b2', 'billed', 10, 70, 0, 700, 0);

    -- 31 May 20:00 UTC = 1 June in India
    INSERT INTO pos_sales VALUES ('s1', 'completed', 1000, 180, 1180, 0, '2026-05-31T20:00:00.000Z', '2026-05-31T20:00:00.000Z');
    INSERT INTO pos_sale_items VALUES
      ('l1', 's1', 'billed', 5, 500, NULL, 0),   -- cost 5 × 60 = 300
      ('l2', 's1', 'master', 2, 200, NULL, 1),   -- cost 2 × 40 = 80
      ('l3', 's1', 'nocost', 3, 300, NULL, 2);   -- no cost: zero profit, cost = 300
    INSERT INTO pos_payments VALUES ('p1', 's1', 'cash', 700, ''), ('p2', 's1', 'upi', 480, '');

    INSERT INTO pos_sales VALUES ('s2', 'completed', 500, 90, 590, 590, '2026-06-10T05:00:00.000Z', NULL);
    INSERT INTO pos_sale_items VALUES ('l4', 's2', 'billed', 2, 500, 150, 0); -- cost entered on the bill: 150
    INSERT INTO pos_payments VALUES ('p3', 's2', 'credit', 590, '');

    INSERT INTO pos_sales VALUES ('s3', 'voided', 9999, 0, 9999, 0, '2026-06-11T05:00:00.000Z', NULL);
    INSERT INTO pos_sale_items VALUES ('l5', 's3', 'nocost', 1, 9999, NULL, 0);
    INSERT INTO pos_payments VALUES ('p4', 's3', 'cash', 9999, '');

    -- 1 of the no-cost items comes back on 15 June, refunded in cash
    INSERT INTO pos_sales_returns VALUES ('r1', 's1', 'completed', 100, 18, 118, 'cash', 118, '2026-06-15T06:00:00.000Z');
    INSERT INTO pos_sales_return_items VALUES ('ri1', 'r1', 'l3', 1, 100);

    INSERT INTO customer_receipts VALUES ('cr1', '2026-06-20', 'bank', 590, 'posted'), ('cr2', '2026-06-20', 'cash', 50, 'cancelled');
    INSERT INTO supplier_payment_vouchers VALUES ('pv1', '2026-06-21', 'cheque', 826, 'posted');
    INSERT INTO financial_payment_accounts VALUES ('acash', 'cash'), ('abank', 'bank');
    INSERT INTO cash_book_entries VALUES
      ('c1', '2026-06-22', 'acash', 'out', 500, 'bank_transfer', 'posted'),
      ('c2', '2026-06-22', 'abank', 'in', 500, 'bank_transfer', 'posted'),
      ('c3', '2026-06-20', 'abank', 'in', 590, 'customer_receipt', 'posted'); -- already counted as a receipt
  `);
  return db;
}

const erp = makeErp();
const BOOKS = [{ firmId: 'f1', name: 'SARTHI', db: erp }];

after(() => { erp.close(); closeOwnerBooks(); fs.rmSync(dir, { recursive: true, force: true }); });

test('weeks run Monday–Sunday; quarters and years are financial (April–March)', () => {
  assert.deepEqual(bucketOf('2026-06-10', 'week'), { key: '2026-06-08', label: '08 Jun – 14 Jun', from: '2026-06-08', to: '2026-06-14' });
  assert.equal(bucketOf('2026-06-30', 'quarter').label, 'Q1 FY 2026-27');
  assert.equal(bucketOf('2026-10-01', 'quarter').key, '2026-Q3');
  assert.deepEqual(bucketOf('2027-02-15', 'quarter'), { key: '2026-Q4', label: 'Q4 FY 2026-27', from: '2027-01-01', to: '2027-03-31' });
  assert.equal(bucketOf('2027-03-31', 'year').label, 'FY 2026-27');
  assert.equal(bucketOf('2027-04-01', 'year').key, '2027');
});

test('ERP summary: India-time days, voided bills left out, a line with no cost is zero profit', () => {
  const s = summariseFirm(erp);
  const june1 = s.sales.find((d) => d.day === '2026-06-01');
  assert.ok(june1, 'the 31 May 20:00 UTC sale is on 1 June in India');
  assert.equal(s.sales.find((d) => d.day === '2026-05-31'), undefined);
  assert.deepEqual([june1.invoices, june1.taxable, june1.gst, june1.total], [1, 1000, 180, 1180]);
  assert.equal(june1.cogs, 300 + 80 + 300);
  assert.deepEqual([june1.no_cost_value, june1.no_cost_lines], [300, 1]);
  assert.equal(s.sales.find((d) => d.day === '2026-06-10').cogs, 150);
  assert.equal(s.sales.find((d) => d.day === '2026-06-11'), undefined, 'the voided bill is not a sale');
  const ret = s.sales.find((d) => d.day === '2026-06-15');
  assert.deepEqual([ret.returns, ret.return_taxable, ret.return_gst, ret.cogs, ret.no_cost_value], [1, 100, 18, -100, -100]);
});

test('money flows by mode: tenders, receipts, supplier payments, refunds, transfers', () => {
  const r = refreshFromErp({ books: BOOKS });
  assert.equal(r.firms[0].error, null);
  const rep = ownerInsights.report({ from: '2026-06-01', to: '2026-06-30', by: 'month' });
  const f = rep.total.flows;
  assert.deepEqual(f.cash, { in: 700, out: 118 + 500, net: 82 });
  assert.deepEqual(f.upi, { in: 480, out: 0, net: 480 });
  assert.deepEqual(f.bank, { in: 590 + 500, out: 826, net: 264 }); // a cheque payment is bank money
  assert.deepEqual(f.credit, { in: 590, out: 590, net: 0 }); // sold on credit, then received
  const sale = rep.sources.find((x) => x.source === 'sale' && x.direction === 'in');
  assert.deepEqual([sale.cash, sale.upi, sale.credit], [700, 480, 590]);
  assert.equal(rep.sources.some((x) => x.source === 'supplier' && x.bank === 826), true);
});

test('reports: sales, returns, cost and profit per week, quarter and year, with owner entries', () => {
  ownerBooks.createEntry({ date: '2026-06-05', kind: 'expense', amount: 200, category: 'Rent' });
  ownerBooks.createEntry({ date: '2026-06-25', kind: 'income', amount: 50, category: 'Interest' });
  const m = ownerInsights.report({ from: '2026-06-01', to: '2026-06-30', by: 'month' });
  const t = m.total;
  assert.deepEqual([t.sales, t.returnSales, t.netSales, t.cogs, t.grossProfit], [1500, 100, 1400, 730, 670]);
  assert.deepEqual([t.income, t.expense, t.netProfit], [50, 200, 520]);
  assert.equal(t.noCostValue, 200);
  assert.equal(t.purchases, 0, 'the May bills are outside June');

  const w = ownerInsights.report({ from: '2026-06-01', to: '2026-06-30', by: 'week' });
  assert.equal(w.rows.length, 5);
  assert.deepEqual(w.rows.map((r) => r.netSales), [1000, 500, -100, 0, 0]);
  assert.equal(w.rows[4].to, '2026-06-30', 'the last week is cut to the period');

  const q = ownerInsights.report({ from: '2026-04-01', to: '2027-03-31', by: 'quarter' });
  assert.deepEqual(q.rows.map((r) => r.netSales), [1400, 0, 0, 0]);
  assert.equal(q.rows[0].purchases, 1416);
  const y = ownerInsights.report({ from: '2026-04-01', to: '2027-03-31', by: 'year' });
  assert.deepEqual([y.rows.length, y.rows[0].label, y.rows[0].netProfit], [1, 'FY 2026-27', 520]);

  const one = ownerInsights.report({ from: '2026-06-01', to: '2026-06-30', firmId: 'f1' });
  assert.equal(one.total.expense, 0, "the owner's own entries are not in a single firm's view");
  assert.deepEqual(m.perFirm.map((x) => [x.name, x.netSales, x.grossProfit]), [['SARTHI', 1400, 670]]);
});

test('P&L: sales before GST less returns, less cost of goods, plus income, less expenses', () => {
  const p = ownerBooks.profitAndLoss({ from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual([p.erp.netSales, p.erp.cogs, p.erp.grossProfit, p.erp.gst], [1400, 730, 670, 252]);
  assert.deepEqual([p.erp.noCostValue, p.erp.noCostLines], [200, 1]);
  assert.deepEqual([p.income, p.expense, p.profit, p.netProfit], [50, 200, -150, 520]);
  assert.deepEqual(p.months.map((x) => [x.month, x.netProfit]), [['2026-06', 520]]);
  const off = ownerBooks.profitAndLoss({ from: '2026-04-01', to: '2027-03-31', erp: 'off' });
  assert.deepEqual([off.erp, off.netProfit], [null, -150]);
});

test('monthly budget: actual against budget, what is left, copy to the next month, the year', () => {
  const rent = ownerBooks.categories().find((c) => c.name === 'Rent');
  const b = ownerInsights.saveBudget('2026-06', [{ key: rent.id, amount: 500 }, { key: 'erp:sales', amount: 2000 }]);
  const line = b.lines.find((l) => l.key === rent.id);
  assert.deepEqual([line.budget, line.actual, line.left, line.usedPercent], [500, 200, 300, 40]);
  const sales = b.lines.find((l) => l.key === 'erp:sales');
  assert.deepEqual([sales.actual, sales.left], [1400, 600]);
  assert.deepEqual(b.totals.expense, { budget: 500, actual: 200 });
  assert.throws(() => ownerInsights.saveBudget('2026-06', [{ key: 'nope', amount: 1 }]), /Unknown budget line/);
  assert.throws(() => ownerInsights.saveBudget('2026-6', []), /Choose a month/);

  ownerInsights.saveBudget('2026-07', [{ key: rent.id, amount: 650 }]);
  const c = ownerInsights.copyBudget({ from: '2026-06', to: '2026-07' });
  assert.equal(c.copied, 1, 'only the line not set in July is copied');
  assert.equal(c.budget.lines.find((l) => l.key === rent.id).budget, 650);
  const c2 = ownerInsights.copyBudget({ from: '2026-06', to: '2026-07', overwrite: true });
  assert.equal(c2.budget.lines.find((l) => l.key === rent.id).budget, 500);
  assert.equal(ownerInsights.budget('2026-08').previousHasBudget, true);

  // an empty amount removes the line
  ownerInsights.saveBudget('2026-07', [{ key: 'erp:sales', amount: '' }]);
  assert.equal(ownerInsights.budget('2026-07').lines.find((l) => l.key === 'erp:sales').budget, null);

  const y = ownerInsights.budgetYear(2026);
  assert.equal(y.months.length, 12);
  assert.deepEqual(y.months[2], { month: '2026-06', label: 'Jun 2026', income: { budget: 2000, actual: 1450 }, expense: { budget: 500, actual: 200 } });
  assert.equal(y.months[1].expense.actual, 1416, 'May purchases count as spending in the planner');

  ownerBooks.deleteCategory(rent.id);
  assert.equal(getOwnerBooks().prepare('SELECT COUNT(*) AS n FROM ob_budgets WHERE line_key = ?').get(rent.id).n, 0);
});

test('a refresh replaces the copy; a firm that cannot be read keeps its last copy; the ERP book is not written', () => {
  erp.prepare("UPDATE pos_sales SET status = 'voided' WHERE id = 's2'").run();
  refreshFromErp({ books: BOOKS });
  assert.equal(ownerInsights.report({ from: '2026-06-01', to: '2026-06-30' }).total.netSales, 900);

  refreshFromErp({ books: [{ firmId: 'f1', name: 'SARTHI', error: 'The firm file is missing' }] });
  const st = ownerInsights.erpStatus();
  assert.equal(st.firms[0].error, 'The firm file is missing');
  assert.ok(st.firms[0].refreshedAt, 'the last good copy is still dated');
  assert.equal(ownerInsights.report({ from: '2026-06-01', to: '2026-06-30' }).total.netSales, 900);

  const erpTables = erp.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ob_%'").all();
  assert.deepEqual(erpTables, []);

  // a firm no longer in the ERP list drops out
  refreshFromErp({ books: [] });
  assert.deepEqual(ownerInsights.erpStatus().firms, []);
  assert.equal(ownerInsights.report({ from: '2026-06-01', to: '2026-06-30' }).total.netSales, 0);
});

test('my tax percentage: saved in the owner settings, the default once set, no tax on a loss', () => {
  // before a percentage is set, the first slab set is used
  assert.equal(ownerBooks.taxPref().mode, 'new-regime');
  assert.equal(ownerBooks.tax({ profit: 1000000 }).set.id, 'new-regime');
  assert.throws(() => ownerBooks.saveTaxPref({ mode: 'percent' }), /percentage first/);
  assert.throws(() => ownerBooks.saveTaxPref({ percent: 120 }), /0–100/);

  assert.deepEqual(ownerBooks.saveTaxPref({ percent: 25 }), { percent: 25, mode: 'percent' });
  const t = ownerBooks.tax({ profit: 80000 });
  assert.deepEqual([t.set.id, t.income, t.total], ['percent', 80000, 20000]);
  assert.equal(ownerBooks.tax({ profit: -5000 }).total, 0);
  assert.equal(ownerBooks.tax({ profit: 0 }).total, 0);
  // a slab set can still be chosen, once or as the saved choice
  assert.equal(ownerBooks.tax({ profit: 100000, setId: 'firm' }).total, 31200);
  assert.deepEqual(ownerBooks.saveTaxPref({ mode: 'firm' }), { percent: 25, mode: 'firm' });
  assert.equal(ownerBooks.tax({ profit: 100000 }).set.id, 'firm');
  ownerBooks.saveTaxPref({ mode: 'percent' });
  assert.equal(ownerBooks.exportAll().taxPref.percent, 25);
});

test('reports: profit before tax → tax → profit after tax per period and in total', () => {
  // a fresh ERP copy: June sales 1,400 net, cost 730 → gross 670; one week with a loss
  refreshFromErp({ books: [{ firmId: 'f2', name: 'TRIZON', db: makeErp() }] });
  const r = ownerBooks.report({ from: '2026-06-01', to: '2026-06-30', by: 'week', firmId: 'f2' });
  assert.deepEqual(r.tax, { mode: 'percent', label: 'My rate (25%)', ratePercent: 25, effective: false, perFirm: true });
  assert.deepEqual(r.rows.map((x) => [x.profitBeforeTax, x.tax, x.profitAfterTax]), [
    [320, 80, 240], [350, 87.5, 262.5], [0, 0, 0], [0, 0, 0], [0, 0, 0],
  ]);
  assert.deepEqual([r.total.profitBeforeTax, r.total.tax, r.total.profitAfterTax], [670, 167.5, 502.5]);

  const slab = ownerBooks.report({ from: '2026-06-01', to: '2026-06-30', by: 'month', firmId: 'f2', taxMode: 'firm' });
  assert.deepEqual([slab.tax.mode, slab.tax.effective, slab.total.tax], ['firm', true, 209.04]); // 30% + 4% cess
});

test('tax per firm: each firm pays on its own profit; its profit after tax is income under its category; own expenses are not taxed', () => {
  refreshFromErp({ books: [{ firmId: 'f1', name: 'SARTHI ENTERPRISES', db: makeErp() }, { firmId: 'f2', name: 'TRIZON CORPORATION', db: makeErp() }] });
  ownerBooks.saveTaxPref({ percent: 6, mode: 'percent' });
  const cat = ownerBooks.createCategory({ kind: 'income', name: 'Sarthi Goods & Services SALES PROFITS', group: 'Business Active Income' });
  const exp = ownerBooks.createCategory({ kind: 'expense', name: 'Shop Electricity' });
  ownerBooks.createEntry({ kind: 'expense', categoryId: exp.id, amount: 100, date: '2026-06-10' });

  const p = ownerBooks.profitAndLoss({ from: '2026-06-01', to: '2026-06-30' });
  // each firm: June gross 670 → tax 6% = 40.2 → 629.8
  assert.deepEqual(p.tax.firms.map((x) => [x.name, x.grossProfit, x.tax, x.profitAfterTax]),
    [['SARTHI ENTERPRISES', 670, 40.2, 629.8], ['TRIZON CORPORATION', 670, 40.2, 629.8]]);
  assert.equal(p.tax.total, 80.4);
  // earlier tests left own entries in June too: own income and expenses are added, never taxed
  assert.ok(p.expense >= 100);
  assert.equal(p.netProfit, Math.round((1340 + p.income - p.expense) * 100) / 100);
  assert.equal(p.profitAfterTax, Math.round((p.netProfit - 80.4) * 100) / 100);
  const g = p.incomeGroups.find((x) => x.group === 'Business Active Income');
  const sarthi = g.categories.find((c) => c.fromErp && c.firm === 'SARTHI ENTERPRISES');
  assert.deepEqual([sarthi.id, sarthi.name, sarthi.total], [cat.id, 'Sarthi Goods & Services SALES PROFITS', 629.8]);
  assert.ok(p.incomeGroups.some((x) => x.categories.some((c) => /^TRIZON.*SALES PROFITS$/.test(c.name) && c.total === 629.8)));
  assert.equal(p.incomeWithFirms, Math.round((p.income + 1259.6) * 100) / 100);

  const r = ownerBooks.report({ from: '2026-06-01', to: '2026-06-30', by: 'month' });
  assert.deepEqual([r.total.tax, r.total.profitAfterTax], [80.4, p.profitAfterTax]);
  assert.deepEqual(r.perFirm.map((x) => [x.tax, x.profitAfterTax]), [[40.2, 629.8], [40.2, 629.8]]);
});

test('each bill\'s profit is an income entry (bill number, date); an edit is kept and a delete remembered through refreshes', () => {
  const books = () => [{ firmId: 'f1', name: 'SARTHI ENTERPRISES', db: makeErp() }, { firmId: 'f2', name: 'TRIZON CORPORATION', db: makeErp() }];
  refreshFromErp({ books: books() });
  const list = () => ownerBooks.listEntries({ from: '2026-01-01', to: '2027-12-31', limit: 500 }).entries.filter((e) => e.erpBill);
  const sarthi = () => list().filter((e) => e.category === 'Sarthi Goods & Services SALES PROFITS');
  const before = sarthi();
  assert.ok(before.length > 0);
  assert.ok(before.every((e) => /^Bill /.test(e.note) && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.kind === 'income'));
  const gross = () => ownerBooks.profitAndLoss({ from: '2026-06-01', to: '2026-06-30', firmId: 'f1' }).tax.firms[0].grossProfit;
  const june = before.filter((e) => e.date.startsWith('2026-06'));
  assert.equal(Math.round(june.reduce((x, e) => x + e.amount, 0) * 100) / 100, gross());

  // edit one bill: the profit follows, and a refresh keeps the edit
  const one = june[0];
  ownerBooks.updateEntry(one.id, { amount: one.amount + 1000 });
  assert.equal(gross(), 670 + 1000);
  refreshFromErp({ books: books() });
  assert.equal(list().find((e) => e.id === one.id).amount, one.amount + 1000);
  assert.equal(list().find((e) => e.id === one.id).edited, true);

  // delete one bill: it stays deleted after a refresh
  const other = june[1] || before.find((e) => e.id !== one.id);
  ownerBooks.deleteEntries([other.id]);
  refreshFromErp({ books: books() });
  assert.equal(list().some((e) => e.note === other.note && e.category === other.category), false);
});

test('bill income can be a % of each bill\'s sale value (before GST, less returns) for chosen bill types; others keep their profit', () => {
  const erp = () => {
    const db = makeErp();
    db.exec("ALTER TABLE pos_sales ADD COLUMN document_type TEXT; UPDATE pos_sales SET document_type = 'quick_bill'; UPDATE pos_sales SET document_type = 'tax_invoice' WHERE id = 's1'");
    return db;
  };
  const bills = summariseFirm(erp()).bills;
  const byRef = Object.fromEntries(bills.map((b) => [b.ref, b]));
  saveBillIncomeRule({ basis: 'sale', percent: 10, docTypes: ['tax_invoice'] });
  refreshFromErp({ books: [{ firmId: 'f9', name: 'NEWFIRM TRADERS', db: erp() }] });
  const entries = ownerBooks.listEntries({ from: '2026-01-01', to: '2027-12-31', limit: 500 }).entries.filter((e) => e.erpBill && e.category.startsWith('NEWFIRM'));
  const amount = (ref) => entries.find((e) => e.note === `Bill ${ref}`)?.amount;
  assert.equal(amount('s1'), Math.round(byRef.s1.sale * 10) / 100); // tax invoice: 10% of sale value
  assert.equal(amount('s2'), byRef.s2.profit); // quick bill: its profit
  assert.throws(() => saveBillIncomeRule({ basis: 'sale', percent: 120 }), /0–100/);
  assert.throws(() => saveBillIncomeRule({ basis: 'sale', percent: 10, docTypes: ['bogus'] }), /Bill types/);
  saveBillIncomeRule({ basis: 'profit' });
});

test('cash in hand: opening balance of the cash accounts, then each day in and out, with own "Cash …" entries', () => {
  const erp = () => {
    const db = makeErp();
    db.exec("ALTER TABLE financial_payment_accounts ADD COLUMN opening_balance REAL; INSERT INTO financial_payment_accounts (id, account_type, opening_balance) VALUES ('cashacc', 'cash', 5000)");
    return db;
  };
  refreshFromErp({ books: [{ firmId: 'c1', name: 'CASHFIRM', db: erp() }] });
  const flows = summariseFirm(erp()).flows.filter((x) => x.mode === 'cash');
  const net = Math.round(flows.reduce((s, x) => s + (x.direction === 'in' ? x.amount : -x.amount), 0) * 100) / 100;
  const book = ownerInsights.cashBook({ mode: 'cash', from: '2026-01-01', to: '2027-12-31', firmId: 'c1' });
  assert.equal(book.opening, 5000);
  assert.equal(book.closing, Math.round((5000 + net) * 100) / 100);
  assert.equal(book.inHand.total, book.closing);
  // each day: closing = opening + in − out, and the next day opens with it
  for (let i = 0; i < book.days.length; i += 1) {
    const d = book.days[i];
    assert.equal(d.closing, Math.round((d.opening + d.inTotal - d.outTotal) * 100) / 100);
    if (i) assert.equal(d.opening, book.days[i - 1].closing);
  }
  // own entries in a "Cash …" category count in the all-firms view only
  const cat = ownerBooks.createCategory({ kind: 'expense', name: 'Cash Expense' });
  ownerBooks.createEntry({ kind: 'expense', categoryId: cat.id, amount: 300, date: '2026-06-15' });
  const day = ownerInsights.cashBook({ mode: 'cash', from: '2026-06-15', to: '2026-06-15' }).days[0];
  assert.equal(day.out.own, 300);
  assert.equal(ownerInsights.cashBook({ mode: 'cash', from: '2026-06-15', to: '2026-06-15', firmId: 'c1' }).days[0].out.own, undefined);
  assert.throws(() => ownerInsights.cashBook({ from: '2020-01-01', to: '2026-01-01' }), /two years/);
});

test('cash start: from a chosen day with the owner\'s opening (ERP openings and earlier days ignored)', () => {
  const all = ownerInsights.cashBook({ mode: 'cash', from: '2026-06-01', to: '2026-06-30', firmId: 'c1' });
  const june = all.days.filter((d) => d.inTotal || d.outTotal);
  assert.ok(june.length >= 2);
  const startDay = june[1].day;
  ownerInsights.saveCashStart({ date: startDay, opening: { cash: 0 } });
  const b = ownerInsights.cashBook({ mode: 'cash', from: '2026-06-01', to: '2026-06-30', firmId: 'c1' });
  assert.equal(b.opening, 0);
  assert.ok(b.days.filter((d) => d.day < startDay).every((d) => !d.inTotal && !d.outTotal && d.closing === 0));
  const counted = june.filter((d) => d.day >= startDay).reduce((s, d) => s + d.inTotal - d.outTotal, 0);
  assert.equal(b.closing, Math.round(counted * 100) / 100);
  // an opening amount goes in on the start day (all-firms view)
  ownerInsights.saveCashStart({ date: startDay, opening: { cash: 1000 } });
  const a = ownerInsights.cashBook({ mode: 'cash', from: startDay, to: startDay });
  assert.equal(a.days[0].in.opening, 1000);
  assert.equal(a.opening, 0);
  const july = () => ownerInsights.cashBook({ mode: 'cash', from: '2026-07-01', to: '2026-07-01' }).opening;
  const withOpening = july();
  ownerInsights.saveCashStart({ date: startDay, opening: { cash: 0 } });
  assert.equal(Math.round((withOpening - july()) * 100) / 100, 1000);
  ownerInsights.saveCashStart({ date: null });
  assert.equal(ownerInsights.cashStart(), null);
});

test('a quick bill counts at its full value with GST: bought at 90, sold at 100 + 18 GST = 118 → sale 118, profit 28', () => {
  const db = makeErp();
  db.exec(`
    ALTER TABLE pos_sales ADD COLUMN document_type TEXT;
    ALTER TABLE pos_sales ADD COLUMN invoice_number TEXT;
    ALTER TABLE pos_sale_items ADD COLUMN gst_amount REAL;
    ALTER TABLE pos_sales_return_items ADD COLUMN gst_amount REAL;
    DELETE FROM pos_sales; DELETE FROM pos_sale_items; DELETE FROM pos_sales_returns; DELETE FROM pos_sales_return_items;
    INSERT INTO products VALUES ('q', 90, 'goods');
    INSERT INTO pos_sales (id, status, taxable_amount, gst_amount, grand_total, amount_credit, created_at, document_type, invoice_number) VALUES
      ('qb', 'completed', 200, 36, 236, 0, '2026-07-01T05:00:00.000Z', 'quick_bill', 'QB1'),
      ('ti', 'completed', 100, 18, 118, 0, '2026-07-02T05:00:00.000Z', 'tax_invoice', 'TI1');
    INSERT INTO pos_sale_items (id, sale_id, product_id, quantity, taxable_amount, gst_amount, cost_amount) VALUES
      ('qbl', 'qb', 'q', 2, 200, 36, NULL), ('til', 'ti', 'q', 1, 100, 18, NULL);
    -- one of the two quick-bill pieces comes back
    INSERT INTO pos_sales_returns VALUES ('qr', 'qb', 'completed', 100, 18, 118, 'cash', 118, '2026-07-03T05:00:00.000Z');
    INSERT INTO pos_sales_return_items (id, return_id, sale_item_id, quantity, taxable_amount, gst_amount) VALUES ('qri', 'qr', 'qbl', 1, 100, 18);
  `);
  const s = summariseFirm(db);
  db.close();
  const bill = Object.fromEntries(s.bills.map((b) => [b.ref, b]));
  assert.equal(bill.qb.sale, 118);   // 236 sold, 118 back
  assert.equal(bill.qb.profit, 28);  // 118 − 90 kept
  assert.equal(bill.ti.sale, 100);   // tax invoice: before GST
  assert.equal(bill.ti.profit, 10);
  const day = Object.fromEntries(s.sales.map((d) => [d.day, d]));
  assert.equal(day['2026-07-01'].taxable, 236);
  assert.equal(day['2026-07-01'].gst, 36); // the GST is still shown
  assert.equal(day['2026-07-01'].cogs, 180);
  assert.equal(day['2026-07-03'].return_taxable, 118);
  assert.equal(day['2026-07-03'].cogs, -90);
  assert.equal(day['2026-07-02'].taxable, 100);
});
