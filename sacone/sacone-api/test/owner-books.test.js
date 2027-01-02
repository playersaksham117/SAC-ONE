/**
 * SACONE Owner books on a throwaway database: reading uploads (JSON, CSV, Excel, PDF), duplicate-safe
 * imports, the profit & loss and tax slabs.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-owner-books-'));
process.env.OWNER_BOOKS_PATH = path.join(dir, 'owner-books.db');
process.env.DATABASE_PATH = path.join(dir, 'unused.db');

const { parseUpload, parseDate, parseAmount } = await import('../src/owner-books/parse.js');
const { ownerBooks, taxOn, DEFAULT_TAX_SETS } = await import('../src/owner-books/service.js');
const { closeOwnerBooks } = await import('../src/owner-books/db.js');

after(() => { closeOwnerBooks(); fs.rmSync(dir, { recursive: true, force: true }); });

/** A minimal one-page PDF with text at the given positions (Helvetica, no compression). */
function makePdf(lines) {
  const esc = (s) => s.replace(/[()\\]/g, (c) => `\\${c}`);
  const content = lines.map(([x, y, text]) => `BT /F1 9 Tf ${x} ${y} Td (${esc(text)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

test('dates and amounts in Indian formats', () => {
  assert.equal(parseDate('05/04/2026'), '2026-04-05');
  assert.equal(parseDate('5-Apr-26'), '2026-04-05');
  assert.equal(parseDate('05 April 2026'), '2026-04-05');
  assert.equal(parseDate('2026-04-05'), '2026-04-05');
  assert.equal(parseDate('31/02/2026'), null);
  assert.deepEqual(parseAmount('1,23,456.50'), { value: 123456.5, side: null });
  assert.deepEqual(parseAmount('(1,200.00)'), { value: -1200, side: null });
  assert.deepEqual(parseAmount('₹ 500.00 Dr'), { value: 500, side: 'dr' });
  assert.equal(parseAmount('ABC123'), null);
});

test('an income & expense list from CSV', async () => {
  const csv = 'Date,Type,Amount,Category,Note\n01/04/2026,Income,50000,Sales,Counter sales\n02/04/2026,Expense,12000,Rent,April rent\n';
  const r = await parseUpload('list.csv', Buffer.from(csv));
  assert.equal(r.mode, 'entries');
  assert.deepEqual(r.rows.map((x) => [x.date, x.kind, x.amount, x.category]), [['2026-04-01', 'income', 50000, 'Sales'], ['2026-04-02', 'expense', 12000, 'Rent']]);
});

test('a bank statement from Excel: deposits are income, withdrawals expense', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Statement');
  ws.addRow(['HDFC BANK statement']);
  ws.addRow(['Date', 'Narration', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance']);
  ws.addRow([new Date(Date.UTC(2026, 3, 3)), 'NEFT FROM ASHA TRADERS', '', 25000, 125000]);
  ws.addRow([new Date(Date.UTC(2026, 3, 4)), 'ELECTRICITY BILL', 3200, '', 121800]);
  const r = await parseUpload('statement.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(r.mode, 'bank');
  assert.deepEqual(r.rows.map((x) => [x.date, x.kind, x.amount, x.note]), [
    ['2026-04-03', 'income', 25000, 'NEFT FROM ASHA TRADERS'],
    ['2026-04-04', 'expense', 3200, 'ELECTRICITY BILL'],
  ]);
});

test('a bank statement PDF: columns matched by position, wrapped narration joined', async () => {
  const pdf = makePdf([
    [40, 760, 'Date'], [110, 760, 'Narration'], [330, 760, 'Withdrawal'], [420, 760, 'Deposit'], [510, 760, 'Balance'],
    [40, 740, '03/04/2026'], [110, 740, 'UPI/RAVI KUMAR'], [425, 740, '1,500.00'], [505, 740, '11,500.00'],
    [110, 728, 'PAYMENT FOR WIRES'],
    [40, 712, '04/04/2026'], [110, 712, 'SHOP RENT'], [335, 712, '8,000.00'], [505, 712, '3,500.00'],
  ]);
  const r = await parseUpload('statement.pdf', pdf);
  assert.equal(r.mode, 'bank');
  assert.deepEqual(r.rows.map((x) => [x.date, x.kind, x.amount, x.note]), [
    ['2026-04-03', 'income', 1500, 'UPI/RAVI KUMAR PAYMENT FOR WIRES'],
    ['2026-04-04', 'expense', 8000, 'SHOP RENT'],
  ]);
});

test('a Tally-style P&L (To … / By …) becomes undated income and expense lines', async () => {
  const csv = [
    'Particulars,Amount,Particulars,Amount',
    'To Purchase Accounts,"8,00,000.00",By Sales Accounts,"12,50,000.00"',
    'To Gross Profit c/o,"4,50,000.00",,',
    'To Salary,"1,20,000.00",By Gross Profit b/f,"4,50,000.00"',
    'To Net Profit,"3,30,000.00",By Discount Received,"5,000.00"',
    'Total,"12,50,000.00",Total,"12,50,000.00"',
  ].join('\n');
  const r = await parseUpload('pnl.csv', Buffer.from(csv));
  assert.equal(r.mode, 'pnl');
  assert.deepEqual(r.rows.map((x) => [x.kind, x.category, x.amount]), [
    ['expense', 'Purchase Accounts', 800000], ['income', 'Sales Accounts', 1250000],
    ['expense', 'Salary', 120000], ['income', 'Discount Received', 5000],
  ]);
});

test('JSON: a list of entries, and an income/expenses P&L', async () => {
  const list = await parseUpload('e.json', Buffer.from(JSON.stringify([{ date: '2026-05-01', type: 'expense', amount: 900, category: 'Tea', note: 'staff tea' }])));
  assert.deepEqual(list.rows.map((x) => [x.date, x.kind, x.amount, x.category]), [['2026-05-01', 'expense', 900, 'Tea']]);
  const pnl = await parseUpload('p.json', Buffer.from(JSON.stringify({ to: '2027-03-31', income: { Sales: 1000 }, expenses: { Rent: 400 } })));
  assert.equal(pnl.mode, 'pnl');
  assert.deepEqual(pnl.rows.map((x) => [x.date, x.kind, x.amount]), [['2027-03-31', 'income', 1000], ['2027-03-31', 'expense', 400]]);
});

test('imports skip rows already in the books; undo takes an upload back', () => {
  const rows = [
    { date: '2026-04-01', kind: 'income', amount: 50000, category: 'Sales', group: 'Business income', note: 'Counter sales' },
    { date: '2026-04-02', kind: 'expense', amount: 12000, category: 'Rent', group: 'Premises', note: 'April rent' },
  ];
  const first = ownerBooks.importRows({ fileName: 'a.csv', source: 'csv', rows });
  assert.deepEqual([first.added, first.skipped], [2, 0]);
  const again = ownerBooks.importRows({ fileName: 'a.csv', source: 'csv', rows });
  assert.deepEqual([again.added, again.skipped], [0, 2]);
  const extra = ownerBooks.importRows({ fileName: 'b.csv', source: 'csv', rows: [rows[1], rows[1]] }); // two equal rents: one is new
  assert.deepEqual([extra.added, extra.skipped], [1, 1]);
  assert.equal(ownerBooks.undoImport(extra.importId).removed, 1);
});

test('profit & loss by period, grouped by the category groups', () => {
  ownerBooks.createEntry({ date: '2026-05-10', kind: 'expense', amount: 3000, category: 'Electricity' });
  const elec = ownerBooks.categories().find((c) => c.name === 'Electricity');
  ownerBooks.updateCategory(elec.id, { group: 'Premises' });
  ownerBooks.createEntry({ date: '2025-12-01', kind: 'income', amount: 999, category: 'Sales' }); // outside the year
  const p = ownerBooks.profitAndLoss({ from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual([p.income, p.expense, p.profit], [50000, 15000, 35000]);
  const premises = p.expenseGroups.find((g) => g.group === 'Premises');
  assert.equal(premises.total, 15000);
  assert.deepEqual(premises.categories.map((c) => c.name).sort(), ['Electricity', 'Rent']);
  assert.deepEqual(p.months.map((m) => [m.month, m.profit]), [['2026-04', 38000], ['2026-05', -3000]]);
});

test('income-tax slabs: new regime rebate and marginal relief, old regime, flat rate', () => {
  const [nr, old, firm] = DEFAULT_TAX_SETS;
  assert.equal(taxOn(1200000, nr).total, 0); // fully rebated
  assert.equal(taxOn(1210000, nr).total, 10400); // marginal relief: 10,000 + 4% cess
  assert.equal(taxOn(1600000, nr).total, 124800); // 1,20,000 + cess
  assert.equal(taxOn(500000, old).total, 0);
  assert.equal(taxOn(1000000, old).total, 117000); // 1,12,500 + cess
  assert.equal(taxOn(100000, firm).total, 31200);
  assert.equal(taxOn(-5000, nr).total, 0); // a loss pays nothing
  assert.throws(() => ownerBooks.saveTaxSets([{ name: 'Bad', slabs: [{ upTo: 500, rate: 5 }, { upTo: 100, rate: 10 }, { upTo: null, rate: 20 }] }]), /end above/);
});
