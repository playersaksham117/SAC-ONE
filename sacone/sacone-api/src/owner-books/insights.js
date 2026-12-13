import { AppError } from '../core/http.js';
import { nowIso } from '../core/utils.js';
import { getOwnerBooks } from './db.js';
import { parseDate } from './parse.js';

/**
 * SACONE Owner reports, budget and the ERP part of the P&L. Reads only the owner books: the owner's
 * own entries and the copy of ERP summaries that erp-sync.js keeps (never the ERP books).
 */

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const FLOW_MODES = ['cash', 'upi', 'bank', 'credit'];
const BYS = ['day', 'week', 'month', 'quarter', 'year'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ERP_LINES = [
  { key: 'erp:sales', kind: 'income', name: 'Sales (ERP, before GST, after returns)', group: 'From the ERP' },
  { key: 'erp:purchases', kind: 'expense', name: 'Purchases (ERP bills, with GST)', group: 'From the ERP' },
];
const UNCAT = { 'none:income': { kind: 'income', name: 'Uncategorised income' }, 'none:expense': { kind: 'expense', name: 'Uncategorised expenses' } };

const pad = (n) => String(n).padStart(2, '0');
const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const isoOf = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
const fyOf = (iso) => { const y = Number(iso.slice(0, 4)); return Number(iso.slice(5, 7)) >= 4 ? y : y - 1; };
const fyLabel = (y) => `FY ${y}-${pad((y + 1) % 100)}`;
const showDate = (iso) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** The period a day falls in: { key, label, from, to }. Weeks run Monday–Sunday; quarters and years are financial (Apr–Mar). */
export function bucketOf(iso, by) {
  if (by === 'day') return { key: iso, label: showDate(iso), from: iso, to: iso };
  if (by === 'week') {
    const dow = (toDate(iso).getUTCDay() + 6) % 7; // Monday = 0
    const from = addDays(iso, -dow);
    const to = addDays(from, 6);
    return { key: from, label: `${showDate(from)} – ${showDate(to)}`, from, to };
  }
  if (by === 'month') {
    const y = Number(iso.slice(0, 4)); const m = Number(iso.slice(5, 7));
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { key: iso.slice(0, 7), label: `${MONTHS[m - 1]} ${y}`, from: `${iso.slice(0, 7)}-01`, to: `${iso.slice(0, 7)}-${pad(last)}` };
  }
  const fy = fyOf(iso);
  if (by === 'quarter') {
    const m = Number(iso.slice(5, 7));
    const q = Math.floor(((m + 8) % 12) / 3) + 1; // Apr–Jun = Q1 … Jan–Mar = Q4
    const startM = ((q - 1) * 3 + 3) % 12 + 1;
    const y = startM >= 4 ? fy : fy + 1;
    const endM = startM + 2;
    const last = new Date(Date.UTC(y, endM, 0)).getUTCDate();
    return { key: `${fy}-Q${q}`, label: `Q${q} ${fyLabel(fy)}`, from: `${y}-${pad(startM)}-01`, to: `${y}-${pad(endM)}-${pad(last)}` };
  }
  return { key: String(fy), label: fyLabel(fy), from: `${fy}-04-01`, to: `${fy + 1}-03-31` };
}

function checkRange(from, to) {
  const f = parseDate(from); const t = parseDate(to);
  if (!f || !t || f > t) throw new AppError('Choose a valid period', 400, 'BAD_PERIOD');
  return [f, t];
}

/** Every bucket from `from` to `to`, in order (so charts show empty weeks too). */
function bucketsBetween(f, t, by) {
  const out = [];
  let d = f;
  for (let i = 0; i < 1200 && d <= t; i += 1) {
    const b = bucketOf(d, by);
    const cut = { ...b, from: b.from < f ? f : b.from, to: b.to > t ? t : b.to }; // the first and last are cut to the period
    if (by === 'week' && (cut.from !== b.from || cut.to !== b.to)) cut.label = `${showDate(cut.from)} – ${showDate(cut.to)}`;
    out.push(cut);
    d = addDays(b.to, 1);
  }
  return out;
}

const emptyRow = (b) => ({
  key: b.key, label: b.label, from: b.from, to: b.to,
  invoices: 0, sales: 0, gst: 0, salesTotal: 0, creditSales: 0,
  returns: 0, returnSales: 0, returnGst: 0, returnTotal: 0,
  netSales: 0, cogs: 0, noCostValue: 0, grossProfit: 0,
  purchases: 0, purchaseBills: 0,
  income: 0, expense: 0, netProfit: 0,
  flows: Object.fromEntries(FLOW_MODES.map((m) => [m, { in: 0, out: 0, net: 0 }])),
});

function finish(r) {
  for (const k of Object.keys(r)) if (typeof r[k] === 'number') r[k] = round2(r[k]);
  r.netSales = round2(r.sales - r.returnSales);
  r.grossProfit = round2(r.netSales - r.cogs);
  r.netProfit = round2(r.grossProfit + r.income - r.expense);
  for (const m of FLOW_MODES) {
    const f = r.flows[m];
    f.in = round2(f.in); f.out = round2(f.out); f.net = round2(f.in - f.out);
  }
  return r;
}

export class OwnerInsights {
  get db() { return getOwnerBooks(); }

  #firmFilter(firmId, alias = '') {
    return firmId ? { sql: ` AND ${alias}firm_id = ?`, args: [firmId] } : { sql: '', args: [] };
  }

  /** When the ERP copy was made, per firm. */
  erpStatus() {
    const firms = this.db.prepare('SELECT firm_id, name, refreshed_at, error FROM ob_erp_firms ORDER BY name').all()
      .map((f) => ({ firmId: f.firm_id, name: f.name, refreshedAt: f.refreshed_at, error: f.error }));
    const at = this.db.prepare("SELECT value FROM ob_settings WHERE key = 'erp_refreshed_at'").get();
    const first = this.db.prepare('SELECT MIN(day) AS d FROM ob_erp_sales_daily').get().d;
    return { refreshedAt: at?.value || null, firms, firstDay: first || null };
  }

  /**
   * Sales, cost, profit, owner income & expenses and money flows for each week / month / quarter /
   * year (or day) from `from` to `to`, with totals, per-firm totals and where the money came from.
   */
  report({ from, to, by = 'month', firmId } = {}) {
    const [f, t] = checkRange(from, to);
    const unit = BYS.includes(by) ? by : 'month';
    const firm = firmId && firmId !== 'all' ? String(firmId) : null;
    const buckets = bucketsBetween(f, t, unit);
    const rows = new Map(buckets.map((b) => [b.key, emptyRow(b)]));
    const rowOf = (day) => rows.get(bucketOf(day, unit).key);
    const ff = this.#firmFilter(firm);

    const sales = this.db.prepare(`SELECT * FROM ob_erp_sales_daily WHERE day BETWEEN ? AND ?${ff.sql}`).all(f, t, ...ff.args);
    // each firm's gross profit per row: tax is taken on each firm's own profit
    const firmGross = new Map();
    for (const s of sales) {
      const r = rowOf(s.day);
      if (!r) continue;
      const g = firmGross.get(r.key) || {};
      g[s.firm_id] = (g[s.firm_id] || 0) + s.taxable - s.return_taxable - s.cogs;
      firmGross.set(r.key, g);
      r.invoices += s.invoices; r.sales += s.taxable; r.gst += s.gst; r.salesTotal += s.total; r.creditSales += s.credit;
      r.returns += s.returns; r.returnSales += s.return_taxable; r.returnGst += s.return_gst; r.returnTotal += s.return_total;
      r.cogs += s.cogs; r.noCostValue += s.no_cost_value;
    }
    for (const p of this.db.prepare(`SELECT * FROM ob_erp_purchases_daily WHERE day BETWEEN ? AND ?${ff.sql}`).all(f, t, ...ff.args)) {
      const r = rowOf(p.day);
      if (r) { r.purchases += p.total; r.purchaseBills += p.bills; }
    }
    const flows = this.db.prepare(`SELECT * FROM ob_erp_flows_daily WHERE day BETWEEN ? AND ?${ff.sql}`).all(f, t, ...ff.args);
    const sources = new Map();
    for (const x of flows) {
      const r = rowOf(x.day);
      if (r && r.flows[x.mode]) r.flows[x.mode][x.direction] += x.amount;
      const key = `${x.source}|${x.direction}`;
      const s = sources.get(key) || { source: x.source, direction: x.direction, count: 0, ...Object.fromEntries(FLOW_MODES.map((m) => [m, 0])) };
      if (FLOW_MODES.includes(x.mode)) s[x.mode] += x.amount;
      s.count += x.count;
      sources.set(key, s);
    }
    // the owner's own entries are not per firm: they count only in the all-firms view
    if (!firm) {
      for (const e of this.db.prepare(`SELECT entry_date AS day, kind, SUM(amount) AS a FROM ob_entries WHERE entry_date BETWEEN ? AND ? AND source != 'erp_bill' GROUP BY day, kind`).all(f, t)) {
        const r = rowOf(e.day);
        if (r) r[e.kind] += e.a;
      }
    }

    // profit per row = the bill-profit entries (as the owner may have edited them), per firm
    const billRows = this.db.prepare(`SELECT entry_date AS day, erp_firm_id AS firm, SUM(CASE WHEN kind = 'income' THEN amount ELSE -amount END) AS a
      FROM ob_entries WHERE source = 'erp_bill' AND entry_date BETWEEN ? AND ?${firm ? ' AND erp_firm_id = ?' : ''} GROUP BY day, firm`).all(f, t, ...(firm ? [firm] : []));
    if (billRows.length) {
      firmGross.clear();
      const gross = new Map();
      for (const b of billRows) {
        const r = rowOf(b.day);
        if (!r) continue;
        const g = firmGross.get(r.key) || {};
        g[b.firm] = (g[b.firm] || 0) + b.a;
        firmGross.set(r.key, g);
        gross.set(r.key, (gross.get(r.key) || 0) + b.a);
      }
      // cost of goods follows: net sales less the bill profits
      for (const r of rows.values()) r.cogs = r.sales - r.returnSales - (gross.get(r.key) || 0);
    }
    const list = [...rows.values()].map(finish);
    for (const r of list) r.firmGross = Object.fromEntries(Object.entries(firmGross.get(r.key) || {}).map(([k, v]) => [k, round2(v)]));
    const total = finish(list.reduce((acc, r) => {
      for (const k of Object.keys(r)) if (typeof r[k] === 'number') acc[k] += r[k];
      for (const m of FLOW_MODES) { acc.flows[m].in += r.flows[m].in; acc.flows[m].out += r.flows[m].out; }
      return acc;
    }, emptyRow({ key: 'total', label: 'Total', from: f, to: t })));

    const perFirm = this.db.prepare(`
      SELECT f.firm_id, f.name, COALESCE(SUM(s.taxable), 0) AS sales, COALESCE(SUM(s.return_taxable), 0) AS returns,
        COALESCE(SUM(s.cogs), 0) AS cogs, COALESCE(SUM(s.gst - s.return_gst), 0) AS gst, COALESCE(SUM(s.invoices), 0) AS invoices,
        COALESCE(SUM(s.no_cost_value), 0) AS no_cost
      FROM ob_erp_firms f LEFT JOIN ob_erp_sales_daily s ON s.firm_id = f.firm_id AND s.day BETWEEN ? AND ?
      GROUP BY f.firm_id ORDER BY f.name`).all(f, t)
      .map((x) => ({
        firmId: x.firm_id, name: x.name, invoices: x.invoices, netSales: round2(x.sales - x.returns), gst: round2(x.gst),
        cogs: round2(x.cogs), grossProfit: round2(x.sales - x.returns - x.cogs), noCostValue: round2(x.no_cost),
      }));
    if (billRows.length) {
      const byFirm = new Map();
      for (const b of billRows) byFirm.set(b.firm, (byFirm.get(b.firm) || 0) + b.a);
      for (const x of perFirm) { x.grossProfit = round2(byFirm.get(x.firmId) || 0); x.cogs = round2(x.netSales - x.grossProfit); }
    }

    const order = ['sale', 'receipt', 'refund', 'supplier', 'commission', 'transfer'];
    return {
      from: f, to: t, by: unit, firmId: firm,
      rows: list, total, perFirm,
      sources: [...sources.values()]
        .map((s) => ({ ...s, ...Object.fromEntries(FLOW_MODES.map((m) => [m, round2(s[m])])), total: round2(FLOW_MODES.reduce((a, m) => a + s[m], 0)) }))
        .sort((a, b) => (a.direction === b.direction ? order.indexOf(a.source) - order.indexOf(b.source) : a.direction === 'in' ? -1 : 1)),
      erp: this.erpStatus(),
    };
  }

  /** The ERP part of the P&L for a period: net sales, cost of goods, sale value with no cost. */
  erpPnl({ from, to, firmId } = {}) {
    const [f, t] = checkRange(from, to);
    const ff = this.#firmFilter(firmId && firmId !== 'all' ? firmId : null);
    const s = this.db.prepare(`
      SELECT COALESCE(SUM(invoices), 0) AS invoices, COALESCE(SUM(taxable), 0) AS sales, COALESCE(SUM(return_taxable), 0) AS returns,
        COALESCE(SUM(gst), 0) AS gst, COALESCE(SUM(return_gst), 0) AS return_gst, COALESCE(SUM(cogs), 0) AS cogs,
        COALESCE(SUM(no_cost_value), 0) AS no_cost, COALESCE(SUM(no_cost_lines), 0) AS no_cost_lines
      FROM ob_erp_sales_daily WHERE day BETWEEN ? AND ?${ff.sql}`).get(f, t, ...ff.args);
    const months = this.db.prepare(`
      SELECT substr(day, 1, 7) AS month, SUM(taxable - return_taxable) AS net_sales, SUM(cogs) AS cogs
      FROM ob_erp_sales_daily WHERE day BETWEEN ? AND ?${ff.sql} GROUP BY month ORDER BY month`).all(f, t, ...ff.args)
      .map((m) => ({ month: m.month, netSales: round2(m.net_sales), cogs: round2(m.cogs), grossProfit: round2(m.net_sales - m.cogs) }));
    const netSales = round2(s.sales - s.returns);
    return {
      invoices: s.invoices, sales: round2(s.sales), returns: round2(s.returns), netSales,
      gst: round2(s.gst - s.return_gst), cogs: round2(s.cogs), grossProfit: round2(netSales - s.cogs),
      noCostValue: round2(s.no_cost), noCostLines: s.no_cost_lines, months, status: this.erpStatus(),
    };
  }

  // ── monthly budget ───────────────────────────────────────────────────────
  #checkMonth(month) {
    const m = String(month || '');
    if (!MONTH_RE.test(m)) throw new AppError('Choose a month (YYYY-MM)', 400, 'BAD_MONTH');
    return m;
  }

  #actuals(from, to) {
    const out = new Map();
    for (const r of this.db.prepare(`SELECT kind, category_id, SUM(amount) AS a FROM ob_entries WHERE entry_date BETWEEN ? AND ? AND source != 'erp_bill' GROUP BY kind, category_id`).all(from, to)) {
      out.set(r.category_id || `none:${r.kind}`, r.a);
    }
    const s = this.db.prepare('SELECT COALESCE(SUM(taxable - return_taxable), 0) AS a FROM ob_erp_sales_daily WHERE day BETWEEN ? AND ?').get(from, to);
    const p = this.db.prepare('SELECT COALESCE(SUM(total), 0) AS a FROM ob_erp_purchases_daily WHERE day BETWEEN ? AND ?').get(from, to);
    out.set('erp:sales', s.a);
    out.set('erp:purchases', p.a);
    return out;
  }

  /** Budget, actual and what is left for each category in a month. */
  budget(month) {
    const m = this.#checkMonth(month);
    const { from, to, label } = bucketOf(`${m}-01`, 'month');
    const budgets = new Map(this.db.prepare('SELECT line_key, amount FROM ob_budgets WHERE month = ?').all(m).map((r) => [r.line_key, r.amount]));
    const actual = this.#actuals(from, to);
    const cats = this.db.prepare('SELECT id, kind, name, group_name FROM ob_categories ORDER BY kind, COALESCE(group_name, \'zzz\') COLLATE NOCASE, name COLLATE NOCASE').all();
    const lines = [
      ...ERP_LINES,
      ...cats.map((c) => ({ key: c.id, kind: c.kind, name: c.name, group: c.group_name || null })),
      ...Object.entries(UNCAT).map(([key, v]) => ({ key, ...v, group: null })),
    ].map((l) => {
      const b = budgets.get(l.key) ?? null;
      const a = round2(actual.get(l.key) || 0);
      return {
        ...l, budget: b, actual: a,
        left: b == null ? null : round2(b - a),
        usedPercent: b ? round2((a / b) * 100) : null,
      };
    }).filter((l) => l.budget != null || l.actual || !l.key.startsWith('none:'));
    const sum = (kind, key) => round2(lines.filter((l) => l.kind === kind).reduce((s, l) => s + (l[key] || 0), 0));
    const prev = bucketOf(addDays(from, -1), 'month').key;
    return {
      month: m, label, from, to, lines,
      totals: {
        income: { budget: sum('income', 'budget'), actual: sum('income', 'actual') },
        expense: { budget: sum('expense', 'budget'), actual: sum('expense', 'actual') },
      },
      previousMonth: prev,
      previousHasBudget: Boolean(this.db.prepare('SELECT 1 FROM ob_budgets WHERE month = ? LIMIT 1').get(prev)),
    };
  }

  /** Set the month's budget lines: [{ key, amount }]; an empty amount removes the line. */
  saveBudget(month, lines) {
    const m = this.#checkMonth(month);
    if (!Array.isArray(lines) || lines.length > 2000) throw new AppError('Send the budget lines', 400);
    const valid = new Set([...ERP_LINES.map((l) => l.key), ...Object.keys(UNCAT), ...this.db.prepare('SELECT id FROM ob_categories').all().map((c) => c.id)]);
    const now = nowIso();
    const up = this.db.prepare(`INSERT INTO ob_budgets (month, line_key, amount, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(month, line_key) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at`);
    const del = this.db.prepare('DELETE FROM ob_budgets WHERE month = ? AND line_key = ?');
    this.db.transaction(() => {
      for (const l of lines) {
        const key = String(l?.key || '');
        if (!valid.has(key)) throw new AppError('Unknown budget line', 400, 'BAD_LINE');
        if (l.amount === null || l.amount === undefined || l.amount === '') { del.run(m, key); continue; }
        const a = round2(Number(l.amount));
        if (!Number.isFinite(a) || a < 0 || a > 1e12) throw new AppError('A budget is 0 or more', 400, 'BAD_AMOUNT');
        up.run(m, key, a, now);
      }
    })();
    return this.budget(m);
  }

  /** Copy one month's budget to another. Lines already set there are kept unless `overwrite`. */
  copyBudget({ from, to, overwrite = false } = {}) {
    const a = this.#checkMonth(from); const b = this.#checkMonth(to);
    if (a === b) throw new AppError('Choose another month to copy to', 400);
    const rows = this.db.prepare('SELECT line_key, amount FROM ob_budgets WHERE month = ?').all(a);
    if (!rows.length) throw new AppError(`There is no budget for ${bucketOf(`${a}-01`, 'month').label}`, 400, 'NO_BUDGET');
    const now = nowIso();
    const sql = overwrite
      ? 'INSERT INTO ob_budgets (month, line_key, amount, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(month, line_key) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at'
      : 'INSERT OR IGNORE INTO ob_budgets (month, line_key, amount, updated_at) VALUES (?, ?, ?, ?)';
    const st = this.db.prepare(sql);
    let copied = 0;
    this.db.transaction(() => { for (const r of rows) copied += st.run(b, r.line_key, r.amount, now).changes; })();
    return { copied, budget: this.budget(b) };
  }

  /** The twelve months of a financial year: income and expense budget against actual. */
  budgetYear(fy) {
    const y = Number(fy);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new AppError('Choose a financial year', 400);
    const kinds = new Map(this.db.prepare('SELECT id, kind FROM ob_categories').all().map((c) => [c.id, c.kind]));
    const kindOf = (key) => kinds.get(key) || UNCAT[key]?.kind || ERP_LINES.find((l) => l.key === key)?.kind;
    const months = [];
    for (let i = 0; i < 12; i += 1) {
      const mm = ((i + 3) % 12) + 1;
      const month = `${mm >= 4 ? y : y + 1}-${pad(mm)}`;
      const { from, to, label } = bucketOf(`${month}-01`, 'month');
      const row = { month, label, income: { budget: 0, actual: 0 }, expense: { budget: 0, actual: 0 } };
      for (const r of this.db.prepare('SELECT line_key, amount FROM ob_budgets WHERE month = ?').all(month)) {
        const k = kindOf(r.line_key);
        if (k) row[k].budget += r.amount;
      }
      for (const [key, a] of this.#actuals(from, to)) {
        const k = kindOf(key);
        if (k) row[k].actual += a;
      }
      for (const k of ['income', 'expense']) { row[k].budget = round2(row[k].budget); row[k].actual = round2(row[k].actual); }
      months.push(row);
    }
    return { fy: y, label: fyLabel(y), months };
  }

  // ── cash in hand and the daily cash book ─────────────────────────────────
  /**
   * Cash (or UPI, or bank) day by day: opening, what came in and went out by source, closing.
   * Starts from the ERP accounts' opening balances, then the ERP money flows; in the all-firms view
   * your own entries in categories named "Cash …", "UPI …" or "Bank …" count too.
   */
  /**
   * Where the cash book starts: a date and the opening cash / UPI / bank on that day (set by the
   * owner). Before it nothing counts and the ERP accounts' opening balances are not used.
   * With no start set, it counts from the ERP accounts' opening balances.
   */
  cashStart() {
    const row = this.db.prepare("SELECT value FROM ob_settings WHERE key = 'cash_start'").get();
    let v = null;
    try { v = row ? JSON.parse(row.value) : null; } catch { v = null; }
    if (!v?.date) return null;
    const o = v.opening || {};
    return { date: v.date, opening: { cash: round2(o.cash || 0), upi: round2(o.upi || 0), bank: round2(o.bank || 0) } };
  }

  saveCashStart({ date, opening } = {}) {
    if (date === null || date === '') {
      this.db.prepare("DELETE FROM ob_settings WHERE key = 'cash_start'").run();
      return null;
    }
    const d = parseDate(date);
    if (!d) throw new AppError('Choose the start date', 400, 'BAD_DATE');
    const o = {};
    for (const k of ['cash', 'upi', 'bank']) {
      const n = Number(opening?.[k] ?? 0);
      if (!Number.isFinite(n)) throw new AppError('Enter the opening amounts as numbers', 400, 'BAD_AMOUNT');
      o[k] = round2(n);
    }
    this.db.prepare("INSERT INTO ob_settings (key, value) VALUES ('cash_start', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ date: d, opening: o }));
    return this.cashStart();
  }

  cashBook({ mode = 'cash', from, to, firmId } = {}) {
    const m = ['cash', 'upi', 'bank'].includes(mode) ? mode : 'cash';
    const [f, t] = checkRange(from, to);
    const start = this.cashStart();
    const since = start ? start.date : '0000-00-00';
    if (Math.round((toDate(t) - toDate(f)) / 864e5) > 800) throw new AppError('Choose up to two years at a time', 400, 'RANGE_TOO_LONG');
    const firm = firmId && firmId !== 'all' ? String(firmId) : null;
    const ff = this.#firmFilter(firm);
    const db = this.db;
    const firms = db.prepare('SELECT firm_id, name FROM ob_erp_firms ORDER BY name').all();
    // with a start date, the owner's own opening (all firms together) replaces the ERP accounts' openings
    const openingOf = (id, upTo = '9999-12-31', inclusive = true) => {
      if (start) return id || (inclusive ? upTo < since : upTo <= since) ? 0 : start.opening[m];
      return db.prepare('SELECT COALESCE(SUM(opening), 0) AS a FROM ob_erp_openings WHERE mode = ?' + (id ? ' AND firm_id = ?' : '')).get(m, ...(id ? [id] : [])).a;
    };
    const flowsUpTo = (id, before, inclusive) => db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS a
      FROM ob_erp_flows_daily WHERE mode = ? AND day >= ? AND day ${inclusive ? '<=' : '<'} ?${id ? ' AND firm_id = ?' : ''}`).get(m, since, before, ...(id ? [id] : [])).a;
    const ownCat = `(c.name LIKE '${m === 'upi' ? 'UPI' : m === 'bank' ? 'Bank' : 'Cash'}%')`;
    const ownUpTo = (before, inclusive) => db.prepare(`SELECT COALESCE(SUM(CASE WHEN e.kind = 'income' THEN e.amount ELSE -e.amount END), 0) AS a
      FROM ob_entries e JOIN ob_categories c ON c.id = e.category_id WHERE e.source != 'erp_bill' AND ${ownCat} AND e.entry_date >= ? AND e.entry_date ${inclusive ? '<=' : '<'} ?`).get(since, before).a;

    const opening = openingOf(firm, f, false) + flowsUpTo(firm, f, false) + (firm ? 0 : ownUpTo(f, false));
    const days = new Map();
    const dayOf = (d) => {
      if (!days.has(d)) days.set(d, { day: d, in: {}, out: {}, inTotal: 0, outTotal: 0 });
      return days.get(d);
    };
    for (let d = f; d <= t; d = addDays(d, 1)) dayOf(d);
    for (const r of db.prepare(`SELECT day, direction, source, SUM(amount) AS a, SUM(count) AS n FROM ob_erp_flows_daily
      WHERE mode = ? AND day >= ? AND day BETWEEN ? AND ?${ff.sql} GROUP BY day, direction, source`).all(m, since, f, t, ...ff.args)) {
      const d = dayOf(r.day);
      d[r.direction][r.source] = (d[r.direction][r.source] || 0) + r.a;
    }
    if (!firm) {
      for (const r of db.prepare(`SELECT e.entry_date AS day, e.kind, SUM(e.amount) AS a FROM ob_entries e JOIN ob_categories c ON c.id = e.category_id
        WHERE e.source != 'erp_bill' AND ${ownCat} AND e.entry_date >= ? AND e.entry_date BETWEEN ? AND ? GROUP BY e.entry_date, e.kind`).all(since, f, t)) {
        const d = dayOf(r.day);
        const dir = r.kind === 'income' ? 'in' : 'out';
        d[dir].own = (d[dir].own || 0) + r.a;
      }
    }
    // the owner's opening goes in on the start day (when the period covers it)
    if (start && !firm && start.opening[m] && since >= f && since <= t) {
      const d = dayOf(since);
      if (start.opening[m] > 0) d.in.opening = start.opening[m]; else d.out.opening = -start.opening[m];
    }
    let bal = opening;
    const list = [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => {
      for (const k of ['in', 'out']) for (const s of Object.keys(d[k])) d[k][s] = round2(d[k][s]);
      d.inTotal = round2(Object.values(d.in).reduce((s, x) => s + x, 0));
      d.outTotal = round2(Object.values(d.out).reduce((s, x) => s + x, 0));
      d.opening = round2(bal);
      bal += d.inTotal - d.outTotal;
      d.closing = round2(bal);
      d.net = round2(d.inTotal - d.outTotal);
      return d;
    });
    const sum = (k) => {
      const out = {};
      for (const d of list) for (const [s, a] of Object.entries(d[k])) out[s] = round2((out[s] || 0) + a);
      return out;
    };
    const today = isoOf(new Date(Date.now() + 330 * 60000));
    const balanceOf = (id, upTo) => round2(openingOf(id, upTo, true) + flowsUpTo(id, upTo, true) + (id ? 0 : ownUpTo(upTo, true)));
    return {
      mode: m, from: f, to: t, firmId: firm, start,
      opening: round2(opening), closing: round2(bal),
      in: sum('in'), out: sum('out'),
      inTotal: round2(list.reduce((s, d) => s + d.inTotal, 0)), outTotal: round2(list.reduce((s, d) => s + d.outTotal, 0)),
      days: list,
      inHand: { asOf: today, total: balanceOf(firm, today),
        firms: (firm ? firms.filter((x) => x.firm_id === firm) : firms).map((x) => ({ firmId: x.firm_id, name: x.name, opening: round2(openingOf(x.firm_id, today, true)), balance: round2(openingOf(x.firm_id, today, true) + flowsUpTo(x.firm_id, today, true)) })),
        own: firm ? null : round2(ownUpTo(today, true)) },
      erp: this.erpStatus(),
    };
  }
}

export const ownerInsights = new OwnerInsights();
