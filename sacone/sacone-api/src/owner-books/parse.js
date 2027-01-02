import { AppError } from '../core/http.js';

/**
 * Turn an uploaded file into rows the owner checks before anything is saved.
 * Understands:
 *   - income & expense lists (date, amount, income/expense or debit/credit, category, note)
 *   - bank statements (date, narration, withdrawal/deposit or Dr/Cr, balance)
 *   - finished profit & loss statements (Tally horizontal "To … / By …" or vertical with
 *     Income / Expenses sections): label + amount lines with no dates
 * from JSON, CSV, Excel (.xlsx) and PDF (text PDFs; scanned images have no text to read).
 *
 * Result: { mode: 'entries' | 'bank' | 'pnl', rows: [{ date, kind, amount, category, note, unsure }], warnings }
 */

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

const pad = (n) => String(n).padStart(2, '0');
const validYmd = (y, m, d) => {
  if (y < 100) y += 2000;
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/** A date in any common Indian form (dd/mm/yyyy first), an ISO date, or a spreadsheet Date. */
export function parseDate(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return validYmd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/);
  if (m) return validYmd(+m[3], +m[2], +m[1]);
  const month = (t) => MONTHS[t.slice(0, 4).toLowerCase()] ?? MONTHS[t.slice(0, 3).toLowerCase()];
  m = s.match(/^(\d{1,2})[-\s/.]?([A-Za-z]{3,9})[-\s/.,]*(\d{2}|\d{4})(?:\s.*)?$/);
  if (m && month(m[2])) return validYmd(+m[3], month(m[2]), +m[1]);
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m && month(m[1])) return validYmd(+m[3], month(m[1]), +m[2]);
  return null;
}

/** "1,23,456.50", "(1,200.00)", "₹ 500 Dr", "-75" → { value, side: 'dr' | 'cr' | null } or null. */
export function parseAmount(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? { value, side: null } : null;
  let s = String(value).trim();
  let side = null;
  const mark = s.match(/\b(dr|cr)\.?$/i);
  if (mark) { side = mark[1].toLowerCase(); s = s.slice(0, mark.index).trim(); }
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/₹|rs\.?|inr/gi, '').replace(/\s/g, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (!/^\d{1,3}(,\d{2,3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? { value: negative ? -n : n, side } : null;
}

const HEADER = {
  date: /^(txn\.?|transaction|value|posting|entry|voucher)?\s*date$|^date\b/i,
  note: /^(description|narration|particulars|details|remarks?|note|notes|memo|transaction details|naration)$/i,
  amount: /^(amount|amt|value|amount \(?(rs|inr|₹)\.?\)?)$/i,
  kind: /^(type|kind|dr\s*\/\s*cr|cr\s*\/\s*dr|income\s*\/\s*expense|nature)$/i,
  debit: /^(debit|withdrawal|withdrawals|withdrawal amt\.?|withdrawal amount|dr|debit amount|paid out|payment|payments|expense|outflow)$/i,
  credit: /^(credit|deposit|deposits|deposit amt\.?|deposit amount|cr|credit amount|paid in|receipt|receipts|income|inflow)$/i,
  balance: /^(balance|closing balance|running balance|bal\.?)$/i,
  category: /^(category|head|ledger|account|account head|expense head)$/i,
  group: /^(group|category group|slab|section)$/i,
};

const cellText = (c) => {
  if (c == null) return '';
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? '' : c.toISOString().slice(0, 10);
  return String(c.text ?? c).trim();
};

function findHeader(grid) {
  let best = null;
  grid.slice(0, 60).forEach((row, index) => {
    const cols = {};
    row.forEach((c, i) => {
      const t = cellText(c).replace(/\s+/g, ' ');
      if (!t || t.length > 40) return;
      for (const [key, re] of Object.entries(HEADER)) if (!(key in cols) && re.test(t)) { cols[key] = i; break; }
    });
    const money = ['amount', 'debit', 'credit'].some((k) => k in cols);
    const score = Object.keys(cols).length;
    if ('date' in cols && money && score >= 2 && (!best || score > best.score)) best = { index, cols, score };
  });
  return best;
}

/** PDF rows: put each cell under the header column it sits closest to. */
function alignToHeader(row, headerRow) {
  if (!headerRow.some((c) => typeof c === 'object' && c && 'x' in c)) {
    return row.map((c) => (c instanceof Date || typeof c === 'number' ? c : cellText(c)));
  }
  const centers = headerRow.map((c) => c.x + c.w / 2);
  const out = new Array(headerRow.length).fill('');
  for (const c of row) {
    const mid = c.x + c.w / 2;
    let at = 0;
    centers.forEach((x, i) => { if (Math.abs(x - mid) < Math.abs(centers[at] - mid)) at = i; });
    out[at] = out[at] ? `${out[at]} ${c.text}` : c.text;
  }
  return out;
}

function kindFromText(t) {
  const s = String(t || '').toLowerCase();
  if (/^(cr|credit|income|receipt|in|deposit|sale|sales)\b/.test(s)) return 'income';
  if (/^(dr|debit|expense|expenditure|payment|out|withdrawal|purchase)\b/.test(s)) return 'expense';
  return null;
}

function rowsFromHeader(grid, header) {
  const { cols } = header;
  const headerRow = grid[header.index];
  const bank = 'debit' in cols || 'credit' in cols || 'balance' in cols;
  const rows = [];
  const warnings = [];
  let lastBalance = null;
  for (const raw of grid.slice(header.index + 1)) {
    const r = alignToHeader(raw, headerRow);
    const get = (k) => (k in cols ? r[cols[k]] : '');
    const date = parseDate(get('date'));
    const note = cellText(get('note'));
    if (!date) {
      // a narration that wrapped onto the next line of a PDF statement
      if (rows.length && note && !r.some((c) => parseAmount(c) && c !== get('note'))) rows[rows.length - 1].note = `${rows[rows.length - 1].note} ${note}`.trim();
      continue;
    }
    const balance = parseAmount(get('balance'));
    let kind = null;
    let amount = null;
    let unsure = false;
    const debit = parseAmount(get('debit'));
    const credit = parseAmount(get('credit'));
    if (credit && Math.abs(credit.value) > 0) { kind = 'income'; amount = Math.abs(credit.value); }
    else if (debit && Math.abs(debit.value) > 0) { kind = 'expense'; amount = Math.abs(debit.value); }
    else {
      const a = parseAmount(get('amount'));
      if (a && a.value !== 0) {
        amount = Math.abs(a.value);
        kind = kindFromText(get('kind'))
          || (a.side === 'cr' ? 'income' : a.side === 'dr' ? 'expense' : null)
          || (balance && lastBalance != null ? (balance.value >= lastBalance ? 'income' : 'expense') : null)
          || (a.value < 0 ? 'expense' : null);
        if (!kind) { kind = bank ? 'expense' : 'income'; unsure = true; }
      }
    }
    if (balance) lastBalance = balance.value;
    if (!amount) continue;
    rows.push({ date, kind, amount: Math.round(amount * 100) / 100, category: cellText(get('category')) || null, group: cellText(get('group')) || null, note, unsure });
  }
  if (rows.some((r) => r.unsure)) warnings.push('Some rows could not tell income from expense: check the ones marked "check".');
  return { mode: bank ? 'bank' : 'entries', rows, warnings };
}

const SKIP_PNL = /\b(total|gross (profit|loss)|net (profit|loss)|profit & loss|profit and loss|c\/o|b\/f|c\/f|b\/d|c\/d|carried|brought|particulars|as at|for the (year|period))\b/i;
const INCOME_HEAD = /^(income|incomes|revenue|revenues|other income|indirect incomes?|direct incomes?|sales accounts?|credit|cr\.?)$/i;
const EXPENSE_HEAD = /^(expenses?|expenditure|indirect expenses?|direct expenses?|purchase accounts?|cost of (goods|sales).*|debit|dr\.?)$/i;

/** Finished P&L: label + amount lines, no dates. Tally's "To …" lines are expenses, "By …" lines income. */
function rowsFromPnl(grid) {
  const rows = [];
  let section = null;
  for (const raw of grid) {
    const cells = raw.map(cellText).filter((t) => t !== '');
    if (!cells.length) continue;
    if (cells.length === 1) {
      if (INCOME_HEAD.test(cells[0])) section = 'income';
      else if (EXPENSE_HEAD.test(cells[0])) section = 'expense';
      continue;
    }
    // pairs of (label, amount); a horizontal P&L has an expense pair on the left, income on the right
    const pairs = [];
    let label = null;
    for (const t of cells) {
      const a = parseAmount(t);
      if (a && label) { pairs.push({ label, amount: a.value }); label = null; }
      else if (!a) label = label ? `${label} ${t}` : t;
      else if (a && pairs.length) pairs[pairs.length - 1].amount = a.value; // sub-total column: keep the last figure
    }
    pairs.forEach((p, i) => {
      let text = p.label.trim();
      let kind = null;
      const prefix = text.match(/^(to|by)\s+/i);
      if (prefix) { kind = prefix[1].toLowerCase() === 'to' ? 'expense' : 'income'; text = text.slice(prefix[0].length); }
      if (SKIP_PNL.test(text) || !p.amount) return;
      if (INCOME_HEAD.test(text)) { section = 'income'; }
      if (EXPENSE_HEAD.test(text)) { section = 'expense'; }
      if (!kind) kind = pairs.length > 1 ? (i === 0 ? 'expense' : 'income') : section;
      rows.push({ date: null, kind: kind || 'expense', amount: Math.abs(Math.round(p.amount * 100) / 100), category: text, note: 'From P&L statement', unsure: !kind });
    });
  }
  return { mode: 'pnl', rows, warnings: ['A finished P&L has no dates: choose the date its figures belong to (usually the last day of the period).'] };
}

export function rowsFromGrid(grid) {
  const header = findHeader(grid);
  if (header) return rowsFromHeader(grid, header);
  // statement lines with no header: "date … amount … balance"
  const dated = grid.filter((r) => parseDate(cellText(r[0])));
  if (dated.length >= 3) {
    const rows = [];
    let lastBalance = null;
    for (const r of dated) {
      const nums = r.slice(1).map((c) => ({ t: cellText(c), a: parseAmount(cellText(c)) })).filter((x) => x.a);
      const note = r.slice(1).map(cellText).filter((t) => !parseAmount(t)).join(' ').trim();
      if (!nums.length) continue;
      let amount = nums[0].a;
      let kind = amount.side === 'cr' ? 'income' : amount.side === 'dr' ? 'expense' : null;
      if (nums.length >= 2) {
        amount = nums[nums.length - 2].a;
        const bal = nums[nums.length - 1].a.value;
        if (!kind && lastBalance != null) kind = bal >= lastBalance ? 'income' : 'expense';
        lastBalance = bal;
      }
      rows.push({ date: parseDate(cellText(r[0])), kind: kind || 'expense', amount: Math.abs(amount.value), category: null, note, unsure: !kind });
    }
    return { mode: 'bank', rows, warnings: rows.some((x) => x.unsure) ? ['No column headings found: income/expense was guessed from the balance; check the rows marked "check".'] : [] };
  }
  return rowsFromPnl(grid);
}

function splitCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const delim = (src.split('\n')[0].match(/;/g) || []).length > (src.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const out = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim || ch === '\t') { row.push(field.trim()); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field.trim()); out.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field.trim()); out.push(row); }
  return out.filter((r) => r.some((c) => c !== ''));
}

async function excelGrid(buffer) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new AppError('Could not read this Excel file. Save it as .xlsx (Excel Workbook) or CSV and try again.', 400, 'BAD_FILE');
  }
  const grid = [];
  wb.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        let v = cell.value;
        if (v && typeof v === 'object' && !(v instanceof Date)) {
          if ('result' in v) v = v.result;
          else if ('richText' in v) v = v.richText.map((t) => t.text).join('');
          else if ('text' in v) v = v.text;
        }
        cells[col - 1] = v instanceof Date ? v : v == null ? '' : typeof v === 'number' ? v : String(v);
      });
      grid.push(Array.from(cells, (c) => (c === undefined ? '' : c)));
    });
  });
  return grid;
}

async function pdfGrid(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  } catch (err) {
    if (/password/i.test(err?.message || '')) throw new AppError('This PDF is password-protected. Open it, save a copy without a password, and upload that.', 400, 'PDF_PASSWORD');
    throw new AppError('Could not read this PDF.', 400, 'BAD_FILE');
  }
  const grid = [];
  for (let p = 1; p <= Math.min(doc.numPages, 200); p += 1) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const lines = [];
    for (const it of items) {
      const text = String(it.str || '').trim();
      if (!text) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      let line = lines.find((l) => Math.abs(l.y - y) <= 3);
      if (!line) { line = { y, items: [] }; lines.push(line); }
      line.items.push({ text, x, w: it.width || text.length * 4 });
    }
    lines.sort((a, b) => b.y - a.y);
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const it of line.items) {
        const last = cells[cells.length - 1];
        if (last && it.x - (last.x + last.w) < 6) { last.text = `${last.text} ${it.text}`; last.w = it.x + it.w - last.x; }
        else cells.push({ ...it });
      }
      grid.push(cells);
    }
  }
  await doc.destroy();
  if (!grid.length) throw new AppError('This PDF has no readable text (it may be a scan). Export it from the bank or Tally as Excel/CSV, or add the entries by hand.', 400, 'PDF_NO_TEXT');
  return grid;
}

const pick = (obj, re) => {
  const k = Object.keys(obj).find((key) => re.test(key.trim()));
  return k === undefined ? undefined : obj[k];
};

function rowsFromJson(text) {
  let data;
  try { data = JSON.parse(String(text).replace(/^﻿/, '')); } catch { throw new AppError('This is not valid JSON.', 400, 'BAD_FILE'); }
  // { income: { Sales: 100 }, expenses: { Rent: 20 } }  → a finished P&L
  const inc = data && !Array.isArray(data) && pick(data, /^(income|incomes|revenue)$/i);
  const exp = data && !Array.isArray(data) && pick(data, /^(expenses?|expenditure)$/i);
  if (inc && exp && !Array.isArray(inc) && !Array.isArray(exp)) {
    const rows = [];
    for (const [label, v] of Object.entries(inc)) { const a = parseAmount(v); if (a?.value) rows.push({ date: null, kind: 'income', amount: Math.abs(a.value), category: label, note: 'From P&L statement', unsure: false }); }
    for (const [label, v] of Object.entries(exp)) { const a = parseAmount(v); if (a?.value) rows.push({ date: null, kind: 'expense', amount: Math.abs(a.value), category: label, note: 'From P&L statement', unsure: false }); }
    const date = parseDate(pick(data, /^(date|to|period_?end|as_?on)$/i));
    return { mode: 'pnl', rows: rows.map((r) => ({ ...r, date })), warnings: date ? [] : ['Choose the date these P&L figures belong to.'] };
  }
  const list = Array.isArray(data) ? data : pick(data || {}, /^(entries|transactions|rows|data|items)$/i);
  if (!Array.isArray(list)) throw new AppError('JSON must be a list of entries, { "entries": [...] }, or { "income": {...}, "expenses": {...} }.', 400, 'BAD_FILE');
  if (list.length && Array.isArray(list[0])) return rowsFromGrid(list);
  const keys = [...new Set(list.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : [])))];
  const grid = [keys, ...list.map((o) => keys.map((k) => (o?.[k] == null ? '' : o[k])))];
  const result = rowsFromGrid(grid);
  if (!result.rows.length) throw new AppError('No entries with a date and an amount were found in this JSON.', 400, 'NOTHING_FOUND');
  return result;
}

export async function parseUpload(fileName, buffer) {
  const name = String(fileName || '').toLowerCase();
  if (!buffer?.length) throw new AppError('The file is empty.', 400, 'BAD_FILE');
  let result;
  if (name.endsWith('.json')) result = rowsFromJson(buffer.toString('utf8'));
  else if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) result = rowsFromGrid(splitCsv(buffer.toString('utf8')));
  else if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) result = rowsFromGrid(await excelGrid(buffer));
  else if (name.endsWith('.xls')) throw new AppError('Old .xls files cannot be read. Open it in Excel and save as .xlsx (Excel Workbook) or CSV.', 400, 'OLD_XLS');
  else if (name.endsWith('.pdf')) result = rowsFromGrid(await pdfGrid(buffer));
  else throw new AppError('Upload a JSON, CSV, Excel (.xlsx) or PDF file.', 400, 'BAD_FILE');
  if (!result.rows.length) throw new AppError('No income or expense lines were found in this file.', 400, 'NOTHING_FOUND');
  return { ...result, rows: result.rows.slice(0, 5000) };
}
