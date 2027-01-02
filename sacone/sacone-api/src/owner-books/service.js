import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import { getOwnerBooks } from './db.js';
import { parseDate } from './parse.js';
import { ownerInsights } from './insights.js';

const KINDS = new Set(['income', 'expense']);
const SOURCES = new Set(['manual', 'json', 'csv', 'excel', 'pdf']);
const UNCATEGORISED = 'Uncategorised';

const round2 = (n) => Math.round(n * 100) / 100;
const cleanText = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fingerprintOf = ({ date, kind, amount, note }) => `${date}|${kind}|${Number(amount).toFixed(2)}|${cleanText(note, 500).toLowerCase()}`;

function checkEntry(input, { partial = false } = {}) {
  const out = {};
  if (!partial || input.date !== undefined) {
    out.date = parseDate(input.date);
    if (!out.date) throw new AppError('Enter a valid date', 400, 'BAD_DATE');
  }
  if (!partial || input.kind !== undefined) {
    out.kind = String(input.kind || '').toLowerCase();
    if (!KINDS.has(out.kind)) throw new AppError('Choose income or expense', 400, 'BAD_KIND');
  }
  if (!partial || input.amount !== undefined) {
    out.amount = round2(Number(input.amount));
    if (!Number.isFinite(out.amount) || out.amount <= 0 || out.amount > 1e12) throw new AppError('Amount must be more than 0', 400, 'BAD_AMOUNT');
  }
  if (input.note !== undefined) out.note = cleanText(input.note, 500) || null;
  return out;
}

const mapEntry = (r) => r && ({
  id: r.id, date: r.entry_date, kind: r.kind, amount: r.amount, note: r.note || '', source: r.source,
  importId: r.import_id, categoryId: r.category_id, category: r.category_name || UNCATEGORISED, group: r.group_name || null,
  createdAt: r.created_at, updatedAt: r.updated_at,
  erpBill: r.source === 'erp_bill', edited: Boolean(r.edited),
});

/** Own entries only: the bill-profit entries from the ERP count through each firm's profit instead. */
const OWN = "source != 'erp_bill'";
const mapCategory = (r) => ({ id: r.id, kind: r.kind, name: r.name, group: r.group_name || null, entries: r.entries ?? 0, total: r.total ?? 0 });

const ENTRY_SELECT = `SELECT e.*, c.name AS category_name, c.group_name FROM ob_entries e LEFT JOIN ob_categories c ON c.id = e.category_id`;

/** Default tax slab sets (estimates: no surcharge, deductions or presumptive schemes). Rates in %. */
export const DEFAULT_TAX_SETS = [
  {
    id: 'new-regime', name: 'New regime (individual, FY 2025-26 on)', cessPercent: 4,
    slabs: [{ upTo: 400000, rate: 0 }, { upTo: 800000, rate: 5 }, { upTo: 1200000, rate: 10 }, { upTo: 1600000, rate: 15 }, { upTo: 2000000, rate: 20 }, { upTo: 2400000, rate: 25 }, { upTo: null, rate: 30 }],
    rebateUpTo: 1200000, marginalRelief: true,
  },
  {
    id: 'old-regime', name: 'Old regime (individual below 60)', cessPercent: 4,
    slabs: [{ upTo: 250000, rate: 0 }, { upTo: 500000, rate: 5 }, { upTo: 1000000, rate: 20 }, { upTo: null, rate: 30 }],
    rebateUpTo: 500000, marginalRelief: false,
  },
  {
    id: 'firm', name: 'Partnership firm / LLP (flat 30%)', cessPercent: 4,
    slabs: [{ upTo: null, rate: 30 }], rebateUpTo: 0, marginalRelief: false,
  },
];

function checkTaxSets(sets) {
  if (!Array.isArray(sets) || !sets.length || sets.length > 20) throw new AppError('Keep between 1 and 20 slab sets', 400);
  return sets.map((s, i) => {
    const name = cleanText(s.name, 80);
    if (!name) throw new AppError(`Slab set ${i + 1} needs a name`, 400);
    const slabs = (Array.isArray(s.slabs) ? s.slabs : []).map((b) => ({
      upTo: b.upTo === null || b.upTo === '' || b.upTo === undefined ? null : Number(b.upTo),
      rate: Number(b.rate),
    }));
    if (!slabs.length || slabs.length > 15) throw new AppError(`"${name}" needs 1 to 15 slabs`, 400);
    let prev = 0;
    slabs.forEach((b, j) => {
      if (!(b.rate >= 0 && b.rate <= 100)) throw new AppError(`"${name}": rates are 0–100%`, 400);
      if (j < slabs.length - 1 && !(b.upTo > prev)) throw new AppError(`"${name}": each slab must end above the one before`, 400);
      if (b.upTo !== null) prev = b.upTo;
    });
    slabs[slabs.length - 1].upTo = null; // the last slab is open-ended
    const cessPercent = Number(s.cessPercent ?? 0);
    const rebateUpTo = Number(s.rebateUpTo || 0);
    if (!(cessPercent >= 0 && cessPercent <= 20)) throw new AppError(`"${name}": cess is 0–20%`, 400);
    return { id: cleanText(s.id, 40) || generateId(), name, slabs, cessPercent, rebateUpTo: rebateUpTo > 0 ? rebateUpTo : 0, marginalRelief: Boolean(s.marginalRelief) };
  });
}

/** Tax on a profit with one slab set: slab tax, rebate (with marginal relief) and cess. */
export function taxOn(profit, set) {
  const income = Math.max(0, Number(profit) || 0);
  let tax = 0;
  let from = 0;
  const lines = [];
  for (const b of set.slabs) {
    const top = b.upTo == null ? Infinity : b.upTo;
    const part = Math.max(0, Math.min(income, top) - from);
    if (part > 0) {
      const t = (part * b.rate) / 100;
      lines.push({ from, upTo: b.upTo, rate: b.rate, taxable: round2(part), tax: round2(t) });
      tax += t;
    }
    if (income <= top) break;
    from = top;
  }
  let rebate = 0;
  if (set.rebateUpTo && income <= set.rebateUpTo) rebate = tax;
  else if (set.rebateUpTo && set.marginalRelief && income > set.rebateUpTo && tax > income - set.rebateUpTo) rebate = tax - (income - set.rebateUpTo);
  const afterRebate = Math.max(0, tax - rebate);
  const cess = (afterRebate * (set.cessPercent || 0)) / 100;
  return { income: round2(income), slabTax: round2(tax), rebate: round2(rebate), cess: round2(cess), total: round2(afterRebate + cess), lines };
}

export class OwnerBooksService {
  get db() { return getOwnerBooks(); }

  // ── categories and their groups ──────────────────────────────────────────
  categories() {
    return this.db.prepare(`
      SELECT c.*, COUNT(e.id) AS entries, COALESCE(SUM(e.amount), 0) AS total
      FROM ob_categories c LEFT JOIN ob_entries e ON e.category_id = c.id
      GROUP BY c.id ORDER BY c.kind, COALESCE(c.group_name, 'zzz') COLLATE NOCASE, c.name COLLATE NOCASE
    `).all().map(mapCategory);
  }

  #category(id) {
    const r = this.db.prepare('SELECT * FROM ob_categories WHERE id = ?').get(id);
    if (!r) throw new AppError('Category not found', 404);
    return r;
  }

  /** The category of this kind with this name, made when missing (imports, quick entry). */
  ensureCategory(kind, name, group = null) {
    const clean = cleanText(name, 80);
    if (!clean || clean.toLowerCase() === UNCATEGORISED.toLowerCase()) return null;
    const found = this.db.prepare('SELECT id FROM ob_categories WHERE kind = ? AND name = ? COLLATE NOCASE').get(kind, clean);
    if (found) return found.id;
    const id = generateId();
    this.db.prepare('INSERT INTO ob_categories (id, kind, name, group_name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, clean, cleanText(group, 80) || null, nowIso());
    return id;
  }

  createCategory({ kind, name, group } = {}) {
    if (!KINDS.has(kind)) throw new AppError('Choose income or expense', 400);
    const clean = cleanText(name, 80);
    if (!clean) throw new AppError('Enter a category name', 400);
    if (this.db.prepare('SELECT 1 FROM ob_categories WHERE kind = ? AND name = ? COLLATE NOCASE').get(kind, clean)) {
      throw new AppError(`There is already a ${kind} category "${clean}"`, 409, 'DUPLICATE');
    }
    const id = this.ensureCategory(kind, clean, group);
    return mapCategory(this.#category(id));
  }

  updateCategory(id, { name, group } = {}) {
    const c = this.#category(id);
    const nextName = name === undefined ? c.name : cleanText(name, 80);
    if (!nextName) throw new AppError('Enter a category name', 400);
    const clash = this.db.prepare('SELECT id FROM ob_categories WHERE kind = ? AND name = ? COLLATE NOCASE AND id != ?').get(c.kind, nextName, id);
    if (clash) throw new AppError(`There is already a ${c.kind} category "${nextName}"`, 409, 'DUPLICATE');
    this.db.prepare('UPDATE ob_categories SET name = ?, group_name = ? WHERE id = ?')
      .run(nextName, group === undefined ? c.group_name : (cleanText(group, 80) || null), id);
    return mapCategory(this.#category(id));
  }

  /** Delete a category; its entries move to another category of the same kind, or become uncategorised. */
  deleteCategory(id, { moveTo } = {}) {
    const c = this.#category(id);
    if (moveTo) {
      const target = this.#category(moveTo);
      if (target.kind !== c.kind || target.id === c.id) throw new AppError('Move entries to another category of the same kind', 400);
    }
    this.db.transaction(() => {
      this.db.prepare('UPDATE ob_entries SET category_id = ?, updated_at = ? WHERE category_id = ?').run(moveTo || null, nowIso(), id);
      this.db.prepare('DELETE FROM ob_budgets WHERE line_key = ?').run(id);
      this.db.prepare('DELETE FROM ob_categories WHERE id = ?').run(id);
    })();
    return { success: true };
  }

  // ── entries ──────────────────────────────────────────────────────────────
  listEntries({ from, to, kind, categoryId, group, q, limit = 200, offset = 0, sort = 'date', dir = 'desc' } = {}) {
    const where = [];
    const args = [];
    const f = parseDate(from); const t = parseDate(to);
    if (f) { where.push('e.entry_date >= ?'); args.push(f); }
    if (t) { where.push('e.entry_date <= ?'); args.push(t); }
    if (KINDS.has(kind)) { where.push('e.kind = ?'); args.push(kind); }
    if (categoryId === 'none') where.push('e.category_id IS NULL');
    else if (categoryId) { where.push('e.category_id = ?'); args.push(categoryId); }
    if (group === 'none') where.push('(c.group_name IS NULL OR c.group_name = \'\')');
    else if (group) { where.push('c.group_name = ? COLLATE NOCASE'); args.push(group); }
    if (q) { where.push('(e.note LIKE ? OR c.name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = { date: 'e.entry_date', amount: 'e.amount', category: 'c.name COLLATE NOCASE', kind: 'e.kind' }[sort] || 'e.entry_date';
    const d = dir === 'asc' ? 'ASC' : 'DESC';
    const n = Math.min(Math.max(Number(limit) || 200, 1), 2000);
    const rows = this.db.prepare(`${ENTRY_SELECT} ${sql} ORDER BY ${order} ${d}, e.created_at ${d} LIMIT ? OFFSET ?`).all(...args, n, Math.max(Number(offset) || 0, 0));
    const sums = this.db.prepare(`
      SELECT COUNT(*) AS count,
        COALESCE(SUM(CASE WHEN e.kind = 'income' THEN e.amount END), 0) AS income,
        COALESCE(SUM(CASE WHEN e.kind = 'expense' THEN e.amount END), 0) AS expense
      FROM ob_entries e LEFT JOIN ob_categories c ON c.id = e.category_id ${sql}`).get(...args);
    return { entries: rows.map(mapEntry), total: sums.count, income: round2(sums.income), expense: round2(sums.expense), profit: round2(sums.income - sums.expense) };
  }

  #entry(id) {
    const r = this.db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(id);
    if (!r) throw new AppError('Entry not found', 404);
    return r;
  }

  #categoryFor(kind, { categoryId, category }) {
    if (categoryId) {
      const c = this.#category(categoryId);
      if (c.kind !== kind) throw new AppError(`"${c.name}" is a${c.kind === 'income' ? 'n income' : 'n expense'} category`, 400);
      return c.id;
    }
    return category ? this.ensureCategory(kind, category) : null;
  }

  createEntry(input = {}) {
    const e = checkEntry(input);
    const id = generateId();
    const now = nowIso();
    const categoryId = this.#categoryFor(e.kind, input);
    this.db.prepare(`INSERT INTO ob_entries (id, entry_date, kind, amount, category_id, note, source, fingerprint, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`).run(id, e.date, e.kind, e.amount, categoryId, e.note ?? null, fingerprintOf(e), now, now);
    return mapEntry(this.#entry(id));
  }

  updateEntry(id, input = {}) {
    const old = this.#entry(id);
    const e = checkEntry(input, { partial: true });
    const next = {
      date: e.date ?? old.entry_date, kind: e.kind ?? old.kind, amount: e.amount ?? old.amount,
      note: e.note !== undefined ? e.note : old.note,
    };
    let categoryId = old.category_id;
    if (input.categoryId !== undefined || input.category !== undefined) categoryId = input.categoryId || input.category ? this.#categoryFor(next.kind, input) : null;
    else if (next.kind !== old.kind) categoryId = null; // an income category cannot hold an expense
    // a bill-profit entry the owner edits keeps the edit when the ERP copy is refreshed
    const fp = old.source === 'erp_bill' ? old.fingerprint : fingerprintOf(next);
    this.db.prepare(`UPDATE ob_entries SET entry_date = ?, kind = ?, amount = ?, category_id = ?, note = ?, fingerprint = ?, updated_at = ?,
      edited = CASE WHEN source = 'erp_bill' THEN 1 ELSE edited END WHERE id = ?`)
      .run(next.date, next.kind, next.amount, categoryId, next.note, fp, nowIso(), id);
    return mapEntry(this.#entry(id));
  }

  deleteEntries(ids = []) {
    const list = [].concat(ids).filter(Boolean).slice(0, 5000);
    if (!list.length) throw new AppError('Choose entries to delete', 400);
    const del = this.db.prepare('DELETE FROM ob_entries WHERE id = ?');
    const ref = this.db.prepare("SELECT erp_ref FROM ob_entries WHERE id = ? AND source = 'erp_bill'");
    // a deleted bill-profit entry is remembered, so the next ERP refresh does not add it again
    const skip = this.db.prepare('INSERT OR IGNORE INTO ob_erp_bill_skips (erp_ref, created_at) VALUES (?, ?)');
    let removed = 0;
    this.db.transaction(() => {
      for (const id of list) {
        const r = ref.get(id);
        if (r?.erp_ref) skip.run(r.erp_ref, nowIso());
        removed += del.run(id).changes;
      }
    })();
    return { removed };
  }

  // ── imports ──────────────────────────────────────────────────────────────
  /**
   * Save checked rows from an upload. A row already in the books (same date, type, amount and
   * note) is skipped, so the same statement can be uploaded twice without counting anything twice.
   */
  importRows({ fileName, source, rows, date } = {}) {
    const src = SOURCES.has(source) ? source : 'manual';
    if (!Array.isArray(rows) || !rows.length) throw new AppError('No rows to add', 400);
    if (rows.length > 5000) throw new AppError('Add at most 5,000 rows at a time', 400);
    const fallbackDate = parseDate(date);
    const checked = rows.map((r, i) => {
      try {
        const e = checkEntry({ ...r, date: r.date || fallbackDate });
        return { ...e, category: cleanText(r.category, 80) || null, group: cleanText(r.group, 80) || null };
      } catch (err) {
        throw new AppError(`Row ${i + 1}: ${err.message}`, 400, err.code);
      }
    });
    const importId = generateId();
    const now = nowIso();
    let added = 0;
    let skipped = 0;
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO ob_imports (id, file_name, source, created_at) VALUES (?, ?, ?, ?)').run(importId, cleanText(fileName, 200) || null, src, now);
      const have = new Map();
      const countFp = this.db.prepare('SELECT COUNT(*) AS n FROM ob_entries WHERE fingerprint = ?');
      const seen = new Map();
      const insert = this.db.prepare(`INSERT INTO ob_entries (id, entry_date, kind, amount, category_id, note, source, import_id, fingerprint, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const e of checked) {
        const fp = fingerprintOf(e);
        if (!have.has(fp)) have.set(fp, countFp.get(fp).n);
        seen.set(fp, (seen.get(fp) || 0) + 1);
        // the n-th copy in this file is new only if the books hold fewer than n already
        if (seen.get(fp) <= have.get(fp)) { skipped += 1; continue; }
        const categoryId = e.category ? this.ensureCategory(e.kind, e.category, e.group) : null;
        insert.run(generateId(), e.date, e.kind, e.amount, categoryId, e.note ?? null, src, importId, fp, now, now);
        added += 1;
      }
      this.db.prepare('UPDATE ob_imports SET added = ?, skipped = ? WHERE id = ?').run(added, skipped, importId);
    })();
    return { importId, added, skipped };
  }

  imports() {
    return this.db.prepare(`SELECT i.*, (SELECT COUNT(*) FROM ob_entries e WHERE e.import_id = i.id) AS still_there
      FROM ob_imports i ORDER BY i.created_at DESC LIMIT 100`).all()
      .map((r) => ({ id: r.id, fileName: r.file_name, source: r.source, added: r.added, skipped: r.skipped, stillThere: r.still_there, createdAt: r.created_at }));
  }

  /** Take back everything one upload added. */
  undoImport(id) {
    const removed = this.db.prepare('DELETE FROM ob_entries WHERE import_id = ?').run(id).changes;
    return { removed };
  }

  // ── profit & loss ────────────────────────────────────────────────────────
  /**
   * The P&L: the owner's own income and expenses, and (unless erp is 'off') the ERP's trading part
   * from the copy of ERP summaries: sales before GST less returns, less the cost of goods sold.
   * Net profit = gross profit from sales + other income − expenses.
   */
  profitAndLoss({ from, to, erp = 'on', firmId } = {}) {
    const f = parseDate(from); const t = parseDate(to);
    if (!f || !t || f > t) throw new AppError('Choose a valid period', 400, 'BAD_PERIOD');
    const rows = this.db.prepare(`
      SELECT e.kind, e.category_id, c.name, c.group_name, SUM(e.amount) AS total, COUNT(*) AS n
      FROM ob_entries e LEFT JOIN ob_categories c ON c.id = e.category_id
      WHERE e.entry_date BETWEEN ? AND ? AND e.${OWN} GROUP BY e.kind, e.category_id`).all(f, t);
    const groups = new Map();
    let income = 0; let expense = 0; let count = 0;
    for (const r of rows) {
      const groupName = r.group_name || (r.category_id ? r.name : UNCATEGORISED);
      const key = `${r.kind}|${groupName.toLowerCase()}`;
      if (!groups.has(key)) groups.set(key, { kind: r.kind, group: groupName, grouped: Boolean(r.group_name), total: 0, categories: [] });
      const g = groups.get(key);
      g.total += r.total;
      g.categories.push({ id: r.category_id, name: r.name || UNCATEGORISED, total: round2(r.total), entries: r.n });
      if (r.kind === 'income') income += r.total; else expense += r.total;
      count += r.n;
    }
    const months = this.db.prepare(`
      SELECT substr(entry_date, 1, 7) AS month,
        COALESCE(SUM(CASE WHEN kind = 'income' THEN amount END), 0) AS income,
        COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount END), 0) AS expense
      FROM ob_entries WHERE entry_date BETWEEN ? AND ? AND ${OWN} GROUP BY month ORDER BY month`).all(f, t)
      .map((m) => ({ month: m.month, income: round2(m.income), expense: round2(m.expense), profit: round2(m.income - m.expense) }));
    const list = [...groups.values()]
      .map((g) => ({ ...g, total: round2(g.total), categories: g.categories.sort((a, b) => b.total - a.total) }))
      .sort((a, b) => b.total - a.total);
    const trading = erp === 'off' ? null : ownerInsights.erpPnl({ from: f, to: t, firmId });
    const firm = firmId && firmId !== 'all' ? String(firmId) : null;
    // profit = the bill-profit entries (as the owner may have edited them), per firm and month
    const firmMonths = trading ? this.db.prepare(`
      SELECT substr(entry_date, 1, 7) AS month, erp_firm_id AS firm_id, SUM(CASE WHEN kind = 'income' THEN amount ELSE -amount END) AS gross
      FROM ob_entries WHERE source = 'erp_bill' AND entry_date BETWEEN ? AND ?${firm ? ' AND erp_firm_id = ?' : ''}
      GROUP BY month, erp_firm_id`).all(f, t, ...(firm ? [firm] : [])) : [];
    if (trading && firmMonths.length) {
      const g = new Map();
      for (const r of firmMonths) g.set(r.month, (g.get(r.month) || 0) + r.gross);
      for (const m of trading.months) { m.grossProfit = round2(g.get(m.month) || 0); m.cogs = round2(m.netSales - m.grossProfit); }
      for (const [month, gross] of g) if (!trading.months.some((m) => m.month === month)) trading.months.push({ month, netSales: 0, cogs: round2(-gross), grossProfit: round2(gross) });
      trading.grossProfit = round2(firmMonths.reduce((s, r) => s + r.gross, 0));
      trading.cogs = round2(trading.netSales - trading.grossProfit);
    }
    if (trading) {
      const byMonth = new Map(months.map((m) => [m.month, m]));
      for (const m of trading.months) {
        if (!byMonth.has(m.month)) byMonth.set(m.month, { month: m.month, income: 0, expense: 0, profit: 0 });
        Object.assign(byMonth.get(m.month), { netSales: m.netSales, cogs: m.cogs, grossProfit: m.grossProfit });
      }
      months.splice(0, months.length, ...[...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => ({ netSales: 0, cogs: 0, grossProfit: 0, ...m, netProfit: round2((m.grossProfit || 0) + m.income - m.expense) })));
    }
    const grossProfit = trading ? trading.grossProfit : 0;
    const netProfit = round2(grossProfit + income - expense);

    // Tax on each firm's own profit; each firm's profit after tax shows as income under its category.
    const perMonth = new Map();
    for (const r of firmMonths) {
      if (!perMonth.has(r.month)) perMonth.set(r.month, {});
      perMonth.get(r.month)[r.firm_id] = r.gross;
    }
    const ft = this.firmTax(months.map((m) => perMonth.get(m.month) || {}));
    months.forEach((m, i) => {
      const before = m.netProfit ?? m.profit;
      Object.assign(m, { tax: ft.rows[i], profitAfterTax: round2(before - ft.rows[i]) });
    });
    const incomeGroups = list.filter((g) => g.kind === 'income');
    const cats = this.db.prepare("SELECT id, name, group_name FROM ob_categories WHERE kind = 'income'").all();
    let firmIncome = 0;
    for (const x of ft.firms) {
      const word = String(x.name || '').trim().split(/\s+/)[0]?.toLowerCase();
      const cat = word ? cats.find((c) => c.name.toLowerCase().includes(word)) : null;
      const groupName = cat?.group_name || cat?.name || 'Business Active Income';
      let g = incomeGroups.find((y) => y.group.toLowerCase() === groupName.toLowerCase());
      if (!g) { g = { kind: 'income', group: groupName, grouped: Boolean(cat?.group_name) || !cat, total: 0, categories: [] }; incomeGroups.push(g); }
      g.categories.unshift({ id: cat?.id || null, name: cat?.name || `${x.name} profit`, total: x.profitAfterTax, entries: 0, fromErp: true, firm: x.name, tax: x.tax });
      g.total = round2(g.total + x.profitAfterTax);
      firmIncome += x.profitAfterTax;
    }
    incomeGroups.sort((a, b) => b.total - a.total);
    return {
      from: f, to: t, entries: count,
      income: round2(income), expense: round2(expense), profit: round2(income - expense),
      erp: trading,
      netProfit,
      tax: { total: ft.total, mode: ft.mode, label: ft.label, ratePercent: ft.ratePercent, firms: ft.firms },
      profitAfterTax: round2(netProfit - ft.total),
      firmIncome: round2(firmIncome),
      incomeWithFirms: round2(income + firmIncome),
      incomeGroups,
      expenseGroups: list.filter((g) => g.kind === 'expense'),
      months,
      firstDate: this.db.prepare(`SELECT MIN(entry_date) AS d FROM ob_entries WHERE ${OWN}`).get().d,
    };
  }

  // ── tax slab sets ────────────────────────────────────────────────────────
  taxSets() {
    const row = this.db.prepare("SELECT value FROM ob_settings WHERE key = 'tax_sets'").get();
    try { return row ? JSON.parse(row.value) : DEFAULT_TAX_SETS; } catch { return DEFAULT_TAX_SETS; }
  }

  saveTaxSets(sets) {
    const clean = checkTaxSets(sets);
    this.db.prepare("INSERT INTO ob_settings (key, value) VALUES ('tax_sets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(clean));
    return clean;
  }

  resetTaxSets() {
    this.db.prepare("DELETE FROM ob_settings WHERE key = 'tax_sets'").run();
    return DEFAULT_TAX_SETS;
  }

  /**
   * How tax is worked out: the owner's own percentage ("percent", the default once a percentage is
   * set) or one of the slab sets. Stored in ob_settings as tax_pref.
   */
  taxPref() {
    const row = this.db.prepare("SELECT value FROM ob_settings WHERE key = 'tax_pref'").get();
    let saved = {};
    try { saved = row ? JSON.parse(row.value) : {}; } catch { saved = {}; }
    const percent = Number.isFinite(saved.percent) ? saved.percent : null;
    const sets = this.taxSets();
    let mode = saved.mode;
    if (mode === 'percent' && percent == null) mode = null;
    if (mode && mode !== 'percent' && !sets.some((x) => x.id === mode)) mode = null;
    if (!mode) mode = percent != null ? 'percent' : sets[0]?.id;
    return { percent, mode };
  }

  saveTaxPref({ percent, mode } = {}) {
    const cur = this.taxPref();
    let p = cur.percent;
    if (percent !== undefined) {
      if (percent === null || percent === '') p = null;
      else {
        p = Math.round(Number(percent) * 100) / 100;
        if (!Number.isFinite(p) || p < 0 || p > 100) throw new AppError('The tax percentage is 0–100%', 400, 'BAD_PERCENT');
      }
    }
    let m = mode === undefined ? (percent !== undefined && p != null ? 'percent' : cur.mode) : String(mode);
    if (m === 'percent' && p == null) throw new AppError('Enter your tax percentage first', 400, 'NO_PERCENT');
    if (m !== 'percent' && !this.taxSets().some((x) => x.id === m)) throw new AppError('Choose your percentage or a slab set', 400, 'BAD_MODE');
    this.db.prepare("INSERT INTO ob_settings (key, value) VALUES ('tax_pref', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ percent: p, mode: m }));
    return this.taxPref();
  }

  /**
   * Tax on a profit: by the owner's percentage (setId 'percent') or a slab set; with no setId, by the
   * saved choice. A loss or zero profit pays nothing.
   */
  tax({ profit, setId } = {}) {
    const pref = this.taxPref();
    const id = setId || pref.mode;
    if (id === 'percent' && pref.percent != null) {
      const income = round2(Math.max(0, Number(profit) || 0));
      const total = round2((income * pref.percent) / 100);
      return {
        set: { id: 'percent', name: `My rate (${pref.percent}%)`, percent: pref.percent, cessPercent: 0, rebateUpTo: 0, marginalRelief: false },
        income, slabTax: total, rebate: 0, cess: 0, total,
        lines: income > 0 ? [{ from: 0, upTo: null, rate: pref.percent, taxable: income, tax: total }] : [],
      };
    }
    const set = this.taxSets().find((s) => s.id === id) || this.taxSets()[0];
    return { set, ...taxOn(profit, set) };
  }

  /** The weekly / monthly / quarterly / yearly report with profit before tax → tax → profit after tax. */
  report(query = {}) {
    const r = ownerInsights.report(query);
    const ft = this.firmTax(r.rows.map((x) => x.firmGross || {}), query.taxMode);
    r.rows.forEach((x, i) => Object.assign(x, { profitBeforeTax: x.netProfit, tax: ft.rows[i], profitAfterTax: round2(x.netProfit - ft.rows[i]) }));
    Object.assign(r.total, { profitBeforeTax: r.total.netProfit, tax: ft.total, profitAfterTax: round2(r.total.netProfit - ft.total) });
    const byFirm = new Map(ft.firms.map((x) => [x.firmId, x]));
    for (const p of r.perFirm || []) Object.assign(p, { tax: byFirm.get(p.firmId)?.tax || 0, profitAfterTax: round2(p.grossProfit - (byFirm.get(p.firmId)?.tax || 0)) });
    r.tax = { mode: ft.mode, label: ft.label, ratePercent: ft.ratePercent, effective: ft.mode !== 'percent', perFirm: true };
    return r;
  }

  /**
   * Tax taken on each firm's own profit (the owner's own income and expenses are not taxed again).
   * `rows` are periods, each { firmId: gross profit }. Each firm is taxed on its total for the whole
   * span (a loss month lowers it), by your percentage or by the slabs; that tax is then spread over
   * the periods in which the firm made a profit, so the rows add up to the total.
   */
  firmTax(rows, setId) {
    const names = new Map(this.db.prepare('SELECT firm_id, name FROM ob_erp_firms').all().map((x) => [x.firm_id, x.name]));
    const pos = (n) => Math.max(0, Number(n) || 0);
    const totals = new Map();
    for (const r of rows) for (const [id, g] of Object.entries(r)) totals.set(id, (totals.get(id) || 0) + (Number(g) || 0));
    const probe = this.tax({ profit: 0, setId });
    const firmTaxTotal = new Map();
    const positive = new Map();
    for (const [id, total] of totals) {
      firmTaxTotal.set(id, this.tax({ profit: round2(total), setId }).total);
      positive.set(id, rows.reduce((s, r) => s + pos(r[id]), 0));
    }
    const out = rows.map((r) => {
      let tax = 0;
      for (const [id, g] of Object.entries(r)) {
        if (positive.get(id) > 0) tax += (firmTaxTotal.get(id) * pos(g)) / positive.get(id);
      }
      return round2(tax);
    });
    const firms = [...totals].map(([id, gross]) => {
      const tax = round2(firmTaxTotal.get(id) || 0);
      return { firmId: id, name: names.get(id) || id, grossProfit: round2(gross), tax, profitAfterTax: round2(gross - tax), ratePercent: gross > 0 ? round2((tax / gross) * 100) : 0 };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const total = round2(firms.reduce((s, x) => s + x.tax, 0));
    const grossPos = firms.reduce((s, x) => s + pos(x.grossProfit), 0);
    return {
      mode: probe.set.id, label: probe.set.name,
      ratePercent: probe.set.id === 'percent' ? probe.set.percent : round2(grossPos > 0 ? (total / grossPos) * 100 : 0),
      total, rows: out, firms,
    };
  }

  /**
   * Tax for a list of periods (report rows) and their total. By percentage each period pays its own
   * share; by slab set the total is taxed by the slabs and each period with a profit carries that
   * total at the same effective rate.
   */
  taxRows(rows, totalProfit, setId) {
    const t = this.tax({ profit: totalProfit, setId });
    const pos = (n) => Math.max(0, Number(n) || 0);
    const rate = t.set.id === 'percent' ? t.set.percent : (t.income > 0 ? (t.total / t.income) * 100 : 0);
    return {
      mode: t.set.id, label: t.set.name, ratePercent: round2(rate), effective: t.set.id !== 'percent',
      total: { profitBeforeTax: round2(totalProfit), tax: t.total, profitAfterTax: round2(totalProfit - t.total) },
      rows: rows.map((r) => {
        const tax = round2((pos(r) * rate) / 100);
        return { profitBeforeTax: round2(r), tax, profitAfterTax: round2(r - tax) };
      }),
    };
  }

  /** Everything in the owner books, for a backup the owner keeps. */
  exportAll() {
    return {
      exportedAt: nowIso(),
      categories: this.categories().map(({ entries, total, ...c }) => c),
      entries: this.db.prepare(`${ENTRY_SELECT} ORDER BY e.entry_date, e.created_at`).all().map(mapEntry)
        .map(({ id, date, kind, amount, category, group, note }) => ({ id, date, kind, amount, category, group, note })),
      taxSets: this.taxSets(),
      taxPref: this.taxPref(),
      budgets: this.db.prepare('SELECT month, line_key AS key, amount FROM ob_budgets ORDER BY month, line_key').all(),
    };
  }
}

export const ownerBooks = new OwnerBooksService();
