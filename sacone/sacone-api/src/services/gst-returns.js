/**
 * GST returns for a month, worked out from the bills in SACONE (like Idea+, Vyapar, myBillBook):
 *
 *   GSTR-1   outward supplies: B2B, B2C large, B2C small, credit notes (CDNR / CDNUR), HSN summary
 *            (B2B and B2C tabs), documents issued; plus the JSON the GST portal accepts
 *            (Returns → GSTR-1 → Prepare offline → Upload).
 *   GSTR-3B  summary return: 3.1 outward tax, 3.2 inter-state to unregistered by state, 4 ITC from
 *            supplier bills less debit notes, 5 inward from unregistered, and 6.1 the tax to pay in
 *            cash after using the credit ledger (set-off order of rule 88A), with the unused credit
 *            carried to the next month.
 *   GSTR-2B  match: the 2B JSON downloaded from the portal against the supplier bills.
 *   Filings  each month's GSTR-1 / GSTR-3B marked filed with the date and ARN, and a warning when
 *            bills change after filing.
 *
 * Bill dates are IST (`completed_at`, the date printed on the bill). Edit versions (numbers ending
 * -E1, -E2 …) are not documents; any other voided bill is a cancelled document (Table 13).
 */
import { AppError } from '../core/http.js';
import { getDatabase } from '../database/connection.js';
import { generateId, nowIso } from '../core/utils.js';
import { gstinStatus, looksLikeGstin, stateName } from '../core/gstin.js';
import { isMonth } from '../core/ist.js';
import { authService } from './index.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const B2CL_LIMIT = 100000; // inter-state B2C invoice above ₹1 lakh is reported invoice-wise (from Aug 2024)
const IST = "'+330 minutes'";
const EDIT_VERSION = /-E\d+$/;
const DEAD_SUPPLIER_BILL = ['cancelled', 'canceled', 'voided', 'void', 'draft'];
const DEAD_RETURN = ['cancelled', 'canceled', 'voided', 'void', 'draft'];
const HEADS = ['igst', 'cgst', 'sgst', 'cess'];
const zeroHeads = () => ({ igst: 0, cgst: 0, sgst: 0, cess: 0 });

/** States whose quarterly (QRMP) GSTR-3B is due on the 22nd; all others on the 24th. */
const QRMP_22 = new Set(['22', '23', '24', '25', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37', '97']);
const ym = (idx) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
const lastDay = (idx) => new Date(Date.UTC(Math.floor(idx / 12), (idx % 12) + 1, 0)).getUTCDate();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A return period: 'YYYY-MM' (a month), 'YYYY-Qn' (quarter n of the financial year starting April
 * YYYY) or 'YYYY-FY' (the whole financial year, to view only). Gives the dates, the portal's
 * 'MMYYYY' (last month of the period), and the due dates: monthly filers GSTR-1 on the 11th and
 * GSTR-3B on the 20th; quarterly (QRMP) filers GSTR-1 on the 13th after the quarter (IFF for
 * months 1 and 2, optional) and GSTR-3B on the 22nd / 24th by state.
 */
export function periodInfo(period, { quarterly = false, stateCode = '' } = {}) {
  const s = String(period || '');
  let a; let b; let kind; let label;
  if (isMonth(s)) {
    const [y, m] = s.split('-').map(Number);
    a = b = y * 12 + m - 1; kind = 'month';
    label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  } else if (/^\d{4}-Q[1-4]$/.test(s)) {
    const fy = Number(s.slice(0, 4)); const q = Number(s.slice(6));
    a = fy * 12 + 3 + 3 * (q - 1); b = a + 2; kind = 'quarter';
    label = `Q${q} ${fy}-${String(fy + 1).slice(2)} (${MON[a % 12]}–${MON[b % 12]} ${Math.floor(b / 12)})`;
  } else if (/^\d{4}-FY$/.test(s)) {
    const fy = Number(s.slice(0, 4));
    a = fy * 12 + 3; b = a + 11; kind = 'year';
    label = `FY ${fy}-${String(fy + 1).slice(2)} (Apr ${fy} – Mar ${fy + 1})`;
  } else throw new AppError('Choose a month (YYYY-MM), a quarter (YYYY-Q1…Q4) or a year (YYYY-FY)', 400);
  const next = ym(b + 1);
  const quarterEnd = (b % 12) % 3 === 2; // Jun, Sep, Dec, Mar
  let due = { gstr1: null, gstr3b: null, iff: false, pmt06: null };
  if (kind === 'month' && !quarterly) due = { gstr1: `${next}-11`, gstr3b: `${next}-20`, iff: false, pmt06: null };
  else if (kind === 'month' && quarterly && !quarterEnd) due = { gstr1: `${next}-13`, gstr3b: null, iff: true, pmt06: `${next}-25` };
  else if (kind === 'quarter' || (kind === 'month' && quarterly)) due = { gstr1: `${next}-13`, gstr3b: `${next}-${QRMP_22.has(stateCode) ? 22 : 24}`, iff: false, pmt06: null };
  const dayBefore = new Date(Date.UTC(Math.floor(a / 12), a % 12, 0)).toISOString().slice(0, 10);
  return {
    period: s, kind, label, from: `${ym(a)}-01`, to: `${ym(b)}-${String(lastDay(b)).padStart(2, '0')}`,
    fp: `${String((b % 12) + 1).padStart(2, '0')}${Math.floor(b / 12)}`,
    months: b - a + 1, fileable: kind !== 'year', due, dayBefore, quarterly,
    previous: ym(a - 1),
  };
}

/** Monthly or quarterly (QRMP) filer, per firm. */
function filingFrequency() {
  const row = getDatabase().prepare("SELECT value FROM system_settings WHERE key = 'gst.filing_frequency'").get();
  return row?.value === 'quarterly' ? 'quarterly' : 'monthly';
}
function periodOf(period, firm) {
  return periodInfo(period, { quarterly: filingFrequency() === 'quarterly', stateCode: firm.stateCode });
}

const ddmmyyyy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

/** Units → GST UQC codes. Services report UQC 'NA' and no quantity. */
const UQC = [
  [/^(PCS?|PIECES?|PC|NOS?|NUMBERS?|NUMBER OF SOLDS?|EACH|EA|UNITS?)$/, 'PCS'],
  [/^(MTRS?|METERS?|METRES?|MTR|M|RMT)$/, 'MTR'],
  [/^(SETS?)$/, 'SET'],
  [/^(RL|ROLLS?|ROL|COILS?)$/, 'ROL'],
  [/^(KGS?|KILOGRAMS?|KILO)$/, 'KGS'],
  [/^(GMS?|GRAMS?|GRAMMES?)$/, 'GMS'],
  [/^(LTRS?|LITRES?|LITERS?|L)$/, 'LTR'],
  [/^(BOX(ES)?)$/, 'BOX'],
  [/^(PKTS?|PACKS?|PACKETS?|PAC)$/, 'PAC'],
  [/^(PAIRS?|PRS)$/, 'PRS'],
  [/^(BAGS?)$/, 'BAG'],
  [/^(BUNDLES?|BDL)$/, 'BDL'],
  [/^(DOZ(EN)?S?)$/, 'DOZ'],
  [/^(SQF|SQ\.? ?FT|SQUARE FEET)$/, 'SQF'],
  [/^(SQM|SQ\.? ?MTRS?|SQUARE METERS?)$/, 'SQM'],
  [/^(CTNS?|CARTONS?)$/, 'CTN'],
];
export function uqcOf(unit, hsn) {
  if (String(hsn || '').startsWith('99')) return 'NA';
  const u = String(unit || '').trim().toUpperCase();
  return UQC.find(([re]) => re.test(u))?.[1] || 'OTH';
}

/** Splits a line's GST into IGST, or CGST + SGST halves. */
function taxSplit(gst, inter) {
  const g = r2(gst);
  if (inter) return { iamt: g, camt: 0, samt: 0 };
  const camt = r2(g / 2);
  return { iamt: 0, camt, samt: r2(g - camt) };
}

function company() {
  const c = getDatabase().prepare('SELECT business_name, legal_name, gst_number, gst_state_code, state FROM companies LIMIT 1').get() || {};
  const gstin = String(c.gst_number || '').trim().toUpperCase();
  const stateCode = (/^\d{2}$/.test(String(c.gst_state_code || '')) ? String(c.gst_state_code) : gstin.slice(0, 2)) || '';
  return { name: c.business_name || c.legal_name || '', gstin, stateCode, state: c.state || stateName(stateCode) };
}

function shipState(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const code = String(s?.stateCode || '').trim() || (looksLikeGstin(s?.gstin) ? String(s.gstin).slice(0, 2) : '');
    return /^\d{2}$/.test(code) ? code : '';
  } catch { return ''; }
}

const partyState = (gstin, saved) => (/^\d{2}$/.test(String(saved || '')) ? String(saved) : (looksLikeGstin(gstin) ? String(gstin).trim().slice(0, 2) : ''));

/** Series and running number of a document number ('SE/0198/26-27' → 'SE/#/26-27', 198; Idea+ 'G285/2026-2027' → 'G#/2026-2027', 285). */
function seriesOf(number) {
  const s = String(number || '');
  const fy = s.match(/([/-](?:\d{2}|\d{4})-(?:\d{2}|\d{4}))$/);
  const head = fy ? s.slice(0, -fy[1].length) : s;
  const m = head.match(/^(.*?)(\d+)(\D*)$/);
  if (!m) return { series: s, n: 0 };
  return { series: `${m[1]}#${m[3]}${fy ? fy[1] : ''}`, n: Number(m[2]) };
}

function docRanges(docs) {
  const by = new Map();
  for (const d of docs) {
    const { series, n } = seriesOf(d.number);
    if (!by.has(series)) by.set(series, []);
    by.get(series).push({ ...d, n });
  }
  return [...by.values()].map((list) => {
    list.sort((a, b) => a.n - b.n || String(a.number).localeCompare(String(b.number)));
    const cancel = list.filter((d) => d.cancelled).length;
    return { from: list[0].number, to: list[list.length - 1].number, totnum: list.length, cancel, net_issue: list.length - cancel };
  });
}

/* ───────────────────────── data for a month ───────────────────────── */

function loadOutward(p, firmState) {
  const db = getDatabase();
  const sales = db.prepare(`
    SELECT s.id, s.invoice_number AS number, s.status, s.document_type AS docType, s.grand_total AS total,
           s.igst_amount AS igst, s.ship_to AS shipTo, date(COALESCE(s.completed_at, s.created_at), ${IST}) AS date,
           c.id AS customerId, c.code AS customerCode, c.name AS customerName, c.gst_number AS gstin, c.gst_state_code AS customerState
    FROM pos_sales s LEFT JOIN customers c ON c.id = s.customer_id
    WHERE date(COALESCE(s.completed_at, s.created_at), ${IST}) BETWEEN ? AND ?
    ORDER BY date, s.invoice_number
  `).all(p.from, p.to);
  const items = db.prepare(`
    SELECT i.sale_id AS saleId, i.product_name AS name, COALESCE(NULLIF(TRIM(pr.hsn_code), ''), i.hsn_code) AS hsn, i.gst_percentage AS rate, i.quantity AS qty,
           i.taxable_amount AS taxable, i.gst_amount AS gst, u.name AS unit
    FROM pos_sale_items i JOIN pos_sales s ON s.id = i.sale_id
    LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN units u ON u.id = pr.unit_id
    WHERE date(COALESCE(s.completed_at, s.created_at), ${IST}) BETWEEN ? AND ?
  `).all(p.from, p.to);
  const bySale = new Map();
  for (const it of items) {
    if (!bySale.has(it.saleId)) bySale.set(it.saleId, []);
    bySale.get(it.saleId).push(it);
  }

  const notes = db.prepare(`
    SELECT r.id, r.note_number AS number, r.return_number AS returnNumber, r.status, r.grand_total AS total, r.igst_amount AS igst,
           date(r.created_at, ${IST}) AS date, s.invoice_number AS invoiceNumber, s.grand_total AS invoiceTotal, s.igst_amount AS invoiceIgst,
           s.ship_to AS shipTo, date(COALESCE(s.completed_at, s.created_at), ${IST}) AS invoiceDate,
           c.id AS customerId, c.code AS customerCode, c.name AS customerName, c.gst_number AS gstin, c.gst_state_code AS customerState
    FROM pos_sales_returns r LEFT JOIN pos_sales s ON s.id = r.sale_id
    LEFT JOIN customers c ON c.id = COALESCE(r.customer_id, s.customer_id)
    WHERE date(r.created_at, ${IST}) BETWEEN ? AND ?
    ORDER BY date, r.note_number
  `).all(p.from, p.to);
  const noteItems = db.prepare(`
    SELECT ri.return_id AS returnId, si.product_name AS name, COALESCE(NULLIF(TRIM(pr.hsn_code), ''), si.hsn_code) AS hsn, ri.gst_percentage AS rate, ri.quantity AS qty,
           ri.taxable_amount AS taxable, ri.gst_amount AS gst, u.name AS unit
    FROM pos_sales_return_items ri JOIN pos_sales_returns r ON r.id = ri.return_id
    LEFT JOIN pos_sale_items si ON si.id = ri.sale_item_id
    LEFT JOIN products pr ON pr.id = ri.product_id LEFT JOIN units u ON u.id = pr.unit_id
    WHERE date(r.created_at, ${IST}) BETWEEN ? AND ?
  `).all(p.from, p.to);
  const byNote = new Map();
  for (const it of noteItems) {
    if (!byNote.has(it.returnId)) byNote.set(it.returnId, []);
    byNote.get(it.returnId).push(it);
  }

  const place = (row, inter) => {
    if (!inter) return firmState;
    return shipState(row.shipTo) || partyState(row.gstin, row.customerState) || firmState;
  };
  return {
    sales: sales.map((s) => {
      const inter = Number(s.igst) > 0.004;
      return { ...s, inter, pos: place(s, inter), registered: looksLikeGstin(s.gstin), gstin: String(s.gstin || '').trim().toUpperCase(), items: bySale.get(s.id) || [] };
    }),
    notes: notes.map((n) => {
      const inter = Number(n.igst) > 0.004 || Number(n.invoiceIgst) > 0.004;
      return { ...n, inter, pos: place(n, inter), registered: looksLikeGstin(n.gstin), gstin: String(n.gstin || '').trim().toUpperCase(), items: byNote.get(n.id) || [] };
    }),
  };
}

/** Lines grouped by GST rate: the `itms` of one invoice / note. */
function rateItems(lines, inter, sign = 1) {
  const by = new Map();
  for (const l of lines) {
    const rt = Number(l.rate) || 0;
    const cur = by.get(rt) || { rt, txval: 0, gst: 0 };
    cur.txval += Number(l.taxable) || 0;
    cur.gst += Number(l.gst) || 0;
    by.set(rt, cur);
  }
  return [...by.values()].sort((a, b) => a.rt - b.rt).map((x) => ({ rt: x.rt, txval: r2(sign * x.txval), ...taxSplitSigned(sign * x.gst, inter), csamt: 0 }));
}
function taxSplitSigned(gst, inter) {
  const t = taxSplit(Math.abs(gst), inter);
  const s = gst < 0 ? -1 : 1;
  return { iamt: r2(s * t.iamt), camt: r2(s * t.camt), samt: r2(s * t.samt) };
}

/* ───────────────────────── GSTR-1 ───────────────────────── */

function buildGstr1(period) {
  const firm = company();
  const p = periodOf(period, firm);
  const { sales, notes } = loadOutward(p, firm.stateCode);
  const warnings = [];
  const warn = (level, code, message, ref) => warnings.push({ level, code, message, ...(ref ? { ref } : {}) });

  const live = sales.filter((s) => s.status !== 'voided');
  const b2b = []; const b2cl = []; const b2csMap = new Map(); const nil = { INTRB2B: 0, INTRB2C: 0, INTRAB2B: 0, INTRAB2C: 0 };
  const hsn = { b2b: new Map(), b2c: new Map() };
  const addHsn = (tab, line, inter, sign) => {
    const code = String(line.hsn || '').trim();
    const rt = Number(line.rate) || 0;
    const uqc = uqcOf(line.unit, code);
    const key = `${code}|${rt}|${uqc}`;
    const cur = tab.get(key) || { hsn_sc: code, desc: String(line.name || '').slice(0, 30), uqc, rt, qty: 0, txval: 0, gi: 0, ga: 0 };
    cur.qty = uqc === 'NA' ? 0 : r3(cur.qty + sign * (Number(line.qty) || 0));
    cur.txval = r2(cur.txval + sign * (Number(line.taxable) || 0));
    if (inter) cur.gi += sign * (Number(line.gst) || 0); else cur.ga += sign * (Number(line.gst) || 0);
    tab.set(key, cur);
  };
  const addB2cs = (pos, inter, line, sign) => {
    const rt = Number(line.rate) || 0;
    const key = `${pos}|${rt}`;
    const cur = b2csMap.get(key) || { sply_ty: inter ? 'INTER' : 'INTRA', pos, typ: 'OE', rt, txval: 0, gi: 0, ga: 0 };
    cur.txval = r2(cur.txval + sign * (Number(line.taxable) || 0));
    if (inter) cur.gi += sign * (Number(line.gst) || 0); else cur.ga += sign * (Number(line.gst) || 0);
    b2csMap.set(key, cur);
  };
  const checkLines = (doc, lines) => {
    for (const l of lines) {
      const code = String(l.hsn || '').trim();
      if (!code) warn('error', 'hsn_missing', `${doc}: “${l.name}” has no HSN / SAC code: set it in Products`, doc);
      else if (!/^\d{4}$|^\d{6}$|^\d{8}$/.test(code)) warn('error', 'hsn_digits', `${doc}: “${l.name}” HSN ${code} must be 4, 6 or 8 digits: correct it in Products`, doc);
    }
  };

  for (const s of live) {
    const taxed = s.items.filter((l) => Number(l.rate) > 0);
    const zero = s.items.filter((l) => !(Number(l.rate) > 0));
    checkLines(s.number, s.items);
    if (String(s.number).length > 16) warn('error', 'number_long', `${s.number}: the portal takes invoice numbers of up to 16 characters`, s.number);
    if (!s.items.length) warn('warning', 'no_lines', `${s.number}: the bill has no items`, s.number);
    for (const l of zero) nil[`${s.inter ? 'INTR' : 'INTRA'}${s.registered ? 'B2B' : 'B2C'}`] += Number(l.taxable) || 0;
    if (s.registered) {
      const st = gstinStatus(s.gstin);
      if (st !== 'ok') warn('error', 'gstin_invalid', `${s.number}: ${s.customerName} GSTIN ${s.gstin} is not valid (${st === 'checksum' ? 'last character does not match: a typo' : 'wrong format'}). Fix it in Customers.`, s.number);
      if (s.inter && s.pos === firm.stateCode) warn('warning', 'pos_same_state', `${s.number}: IGST charged but the place of supply is your own state`, s.number);
      if (!s.inter && s.gstin.slice(0, 2) !== firm.stateCode && !shipState(s.shipTo)) warn('warning', 'cgst_other_state', `${s.number}: CGST + SGST charged to ${s.customerName} of state ${s.gstin.slice(0, 2)} (${stateName(s.gstin.slice(0, 2))}); IGST may be due`, s.number);
      if (taxed.length) b2b.push({ ...docSummary(s), ctin: s.gstin, itms: rateItems(taxed, s.inter) });
      for (const l of taxed) addHsn(hsn.b2b, l, s.inter, 1);
    } else {
      if (!s.customerId) {
        // walk-in: place of supply is the shop's state (CGST + SGST)
      }
      const large = s.inter && Number(s.total) > B2CL_LIMIT;
      if (large && taxed.length) b2cl.push({ ...docSummary(s), itms: rateItems(taxed, true) });
      else for (const l of taxed) addB2cs(s.pos, s.inter, l, 1);
      for (const l of taxed) addHsn(hsn.b2c, l, s.inter, 1);
    }
  }

  const cdnr = []; const cdnur = [];
  for (const n of notes.filter((x) => !DEAD_RETURN.includes(String(x.status || '').toLowerCase()))) {
    const number = n.number || n.returnNumber;
    const taxed = n.items.filter((l) => Number(l.rate) > 0);
    checkLines(number, n.items);
    if (!n.number) warn('warning', 'note_unnumbered', `Return ${n.returnNumber}: no credit note number yet (open Notes once to number old returns)`, n.returnNumber);
    const row = { number, date: n.date, idt: ddmmyyyy(n.date), val: r2(n.total), pos: n.pos, posName: stateName(n.pos), party: n.customerName || 'Walk-in', invoiceNumber: n.invoiceNumber, inter: n.inter };
    if (n.registered) {
      if (gstinStatus(n.gstin) !== 'ok') warn('error', 'gstin_invalid', `${number}: ${n.customerName} GSTIN ${n.gstin} is not valid`, number);
      cdnr.push({ ...row, ctin: n.gstin, itms: rateItems(taxed, n.inter) });
      for (const l of taxed) addHsn(hsn.b2b, l, n.inter, -1);
    } else {
      const wasLarge = n.inter && Number(n.invoiceTotal) > B2CL_LIMIT;
      if (wasLarge) cdnur.push({ ...row, typ: 'B2CL', itms: rateItems(taxed, true) });
      else for (const l of taxed) addB2cs(n.pos, n.inter, l, -1);
      for (const l of taxed) addHsn(hsn.b2c, l, n.inter, -1);
    }
  }

  // Table 13: every number used in the month, cancelled ones counted (edit versions are not documents)
  const invoiceDocs = sales.filter((s) => !(s.status === 'voided' && EDIT_VERSION.test(s.number)))
    .map((s) => ({ number: s.number, cancelled: s.status === 'voided' }));
  const noteDocs = notes.filter((n) => n.number).map((n) => ({ number: n.number, cancelled: DEAD_RETURN.includes(String(n.status || '').toLowerCase()) }));
  const docs = [
    { doc_num: 1, doc_typ: 'Invoices for outward supply', docs: docRanges(invoiceDocs) },
    ...(noteDocs.length ? [{ doc_num: 5, doc_typ: 'Credit Note', docs: docRanges(noteDocs) }] : []),
  ];

  /** CGST + SGST split once per row (not per line), so halves do not drift by a paisa. */
  const settle = ({ gi, ga, ...r }) => { const t = taxSplitSigned(ga, false); return { ...r, iamt: r2(gi), camt: t.camt, samt: t.samt, csamt: 0 }; };
  const b2cs = [...b2csMap.values()].map(settle).filter((r) => Math.abs(r.txval) > 0.004 || Math.abs(r.iamt + r.camt + r.samt) > 0.004)
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.rt - b.rt).map((r) => ({ ...r, posName: stateName(r.pos) }));
  const hsnRows = (m) => [...m.values()].map(settle).filter((r) => Math.abs(r.txval) > 0.004).sort((a, b) => a.hsn_sc.localeCompare(b.hsn_sc) || a.rt - b.rt);
  const sum = (rows, f) => r2(rows.reduce((t, r) => t + f(r), 0));
  const itmSum = (rows, k) => sum(rows, (r) => r.itms.reduce((t, i) => t + i[k], 0));
  const tot = (rows) => ({ count: rows.length, value: sum(rows, (r) => r.val), txval: itmSum(rows, 'txval'), iamt: itmSum(rows, 'iamt'), camt: itmSum(rows, 'camt'), samt: itmSum(rows, 'samt') });
  const flat = (rows) => ({ count: rows.length, txval: sum(rows, (r) => r.txval), iamt: sum(rows, (r) => r.iamt), camt: sum(rows, (r) => r.camt), samt: sum(rows, (r) => r.samt) });

  const result = {
    ...p, firm,
    b2b, b2cl, b2cs, cdnr, cdnur,
    nil: Object.entries(nil).filter(([, v]) => v > 0.004).map(([sply_ty, v]) => ({ sply_ty, nil_amt: r2(v), expt_amt: 0, ngsup_amt: 0 })),
    hsnB2b: hsnRows(hsn.b2b), hsnB2c: hsnRows(hsn.b2c),
    docs,
    totals: {
      b2b: tot(b2b), b2cl: tot(b2cl), b2cs: flat(b2cs), cdnr: tot(cdnr), cdnur: tot(cdnur),
      hsnB2b: flat(hsnRows(hsn.b2b)), hsnB2c: flat(hsnRows(hsn.b2c)),
      invoices: live.length, cancelled: invoiceDocs.filter((d) => d.cancelled).length,
    },
    warnings,
  };
  // net outward figures (what GSTR-3B 3.1(a) takes from this return)
  const t = result.totals;
  result.totals.net = {
    txval: r2(t.b2b.txval + t.b2cl.txval + t.b2cs.txval - Math.abs(t.cdnr.txval) - Math.abs(t.cdnur.txval)),
    iamt: r2(t.b2b.iamt + t.b2cl.iamt + t.b2cs.iamt - Math.abs(t.cdnr.iamt) - Math.abs(t.cdnur.iamt)),
    camt: r2(t.b2b.camt + t.b2cl.camt + t.b2cs.camt - Math.abs(t.cdnr.camt) - Math.abs(t.cdnur.camt)),
    samt: r2(t.b2b.samt + t.b2cl.samt + t.b2cs.samt - Math.abs(t.cdnr.samt) - Math.abs(t.cdnur.samt)),
  };
  if (!firm.gstin) warn('error', 'firm_gstin', 'Your firm has no GSTIN: add it in Administration → Company');
  return result;
}

function docSummary(s) {
  return { number: s.number, inum: s.number, date: s.date, idt: ddmmyyyy(s.date), val: r2(s.total), pos: s.pos, posName: stateName(s.pos), party: s.customerName || 'Walk-in', inter: s.inter };
}

/** GSTR-1 in the GST portal's upload format (same layout Idea+ writes, version GST3.2.2). */
function gstr1PortalJson(g) {
  const item = (i) => ({ num: Math.round(i.rt * 100) + 1, itm_det: { txval: i.txval, rt: i.rt, iamt: i.iamt, camt: i.camt, samt: i.samt, csamt: 0 } });
  const abs = (i) => ({ ...i, txval: Math.abs(i.txval), iamt: Math.abs(i.iamt), camt: Math.abs(i.camt), samt: Math.abs(i.samt) });
  const group = (rows, key) => {
    const m = new Map();
    for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); }
    return m;
  };
  const out = { gstin: g.firm.gstin, fp: g.fp, version: 'GST3.2.2', hash: 'hash' };
  if (g.b2b.length) {
    out.b2b = [...group(g.b2b, 'ctin')].map(([ctin, inv]) => ({
      ctin,
      inv: inv.map((x) => ({ inum: x.inum, idt: x.idt, val: x.val, pos: x.pos, rchrg: 'N', inv_typ: 'R', itms: x.itms.map(item) })),
    }));
  }
  if (g.b2cl.length) {
    out.b2cl = [...group(g.b2cl, 'pos')].map(([pos, inv]) => ({
      pos,
      inv: inv.map((x) => ({ inum: x.inum, idt: x.idt, val: x.val, itms: x.itms.map((i) => ({ num: Math.round(i.rt * 100) + 1, itm_det: { txval: i.txval, rt: i.rt, iamt: i.iamt, csamt: 0 } })) })),
    }));
  }
  if (g.b2cs.length) {
    out.b2cs = g.b2cs.map((r) => (r.sply_ty === 'INTER'
      ? { sply_ty: 'INTER', rt: r.rt, typ: 'OE', pos: r.pos, txval: r.txval, iamt: r.iamt, csamt: 0 }
      : { sply_ty: 'INTRA', rt: r.rt, typ: 'OE', pos: r.pos, txval: r.txval, camt: r.camt, samt: r.samt, csamt: 0 }));
  }
  if (g.cdnr.length) {
    out.cdnr = [...group(g.cdnr, 'ctin')].map(([ctin, nt]) => ({
      ctin,
      nt: nt.map((x) => ({ ntty: 'C', nt_num: x.number, nt_dt: x.idt, val: x.val, pos: x.pos, rchrg: 'N', inv_typ: 'R', itms: x.itms.map((i) => item(abs(i))) })),
    }));
  }
  if (g.cdnur.length) {
    out.cdnur = g.cdnur.map((x) => ({ typ: x.typ, ntty: 'C', nt_num: x.number, nt_dt: x.idt, val: x.val, pos: x.pos, itms: x.itms.map((i) => item(abs(i))) }));
  }
  if (g.nil.length) out.nil = { inv: g.nil };
  const hsnJson = (rows) => rows.map((r, i) => ({ num: i + 1, hsn_sc: r.hsn_sc, desc: r.desc, uqc: r.uqc, qty: r.qty, rt: r.rt, txval: r.txval, iamt: r.iamt, camt: r.camt, samt: r.samt, csamt: 0 }));
  if (g.hsnB2b.length || g.hsnB2c.length) out.hsn = { hsn_b2b: hsnJson(g.hsnB2b), hsn_b2c: hsnJson(g.hsnB2c) };
  const docDet = g.docs.filter((d) => d.docs.length).map((d) => ({ doc_num: d.doc_num, doc_typ: d.doc_typ, docs: d.docs.map((x, i) => ({ num: i + 1, ...x })) }));
  if (docDet.length) out.doc_issue = { doc_det: docDet };
  return out;
}

/* ───────────────────────── GSTR-3B ───────────────────────── */

function loadInward(p, firmState) {
  const db = getDatabase();
  const dead = DEAD_SUPPLIER_BILL.map(() => '?').join(',');
  const bills = db.prepare(`
    SELECT b.id, b.bill_number AS billNumber, b.supplier_invoice_number AS invoiceNumber, b.bill_date AS date, b.status,
           b.subtotal, b.gst_amount AS gst, b.grand_total AS total, b.cgst_amount AS cgst, b.sgst_amount AS sgst, b.igst_amount AS igst,
           b.is_unregistered AS unregistered, s.name AS supplierName, s.gst_number AS gstin, s.gst_state_code AS supplierState,
           (SELECT COALESCE(SUM(taxable_amount), 0) FROM supplier_bill_items WHERE bill_id = b.id) AS taxable
    FROM supplier_bills b LEFT JOIN suppliers s ON s.id = b.supplier_id
    WHERE substr(b.bill_date, 1, 10) BETWEEN ? AND ? AND LOWER(COALESCE(b.status, '')) NOT IN (${dead})
    ORDER BY b.bill_date, b.bill_number
  `).all(p.from, p.to, ...DEAD_SUPPLIER_BILL);
  const returns = db.prepare(`
    SELECT r.id, r.note_number AS number, r.return_number AS returnNumber, r.return_date AS date, r.status,
           r.subtotal, r.cgst_amount AS cgst, r.sgst_amount AS sgst, r.igst_amount AS igst, r.grand_total AS total,
           s.name AS supplierName, s.gst_number AS gstin, b.is_unregistered AS unregistered
    FROM purchase_returns r LEFT JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN supplier_bills b ON b.id = r.bill_id
    WHERE substr(r.return_date, 1, 10) BETWEEN ? AND ? AND LOWER(COALESCE(r.status, '')) NOT IN (${dead})
  `).all(p.from, p.to, ...DEAD_SUPPLIER_BILL);
  const itcBill = (b) => !Number(b.unregistered) && looksLikeGstin(b.gstin);
  return {
    bills: bills.map((b) => ({ ...b, gstin: String(b.gstin || '').trim().toUpperCase(), itc: itcBill(b), taxable: r2(Number(b.taxable) || Number(b.subtotal) || 0), inter: Number(b.igst) > 0.004 || (partyState(b.gstin, b.supplierState) && partyState(b.gstin, b.supplierState) !== firmState) })),
    returns: returns.map((r) => ({ ...r, gstin: String(r.gstin || '').trim().toUpperCase(), itc: !Number(r.unregistered) && looksLikeGstin(r.gstin) })),
  };
}

/**
 * Pays the month's tax from the credit ledger, rule 88A: IGST credit first (IGST, then CGST /
 * SGST: here to whichever its own credit cannot cover), then CGST credit (CGST, then IGST), then
 * SGST credit (SGST, then IGST). CGST credit never pays SGST, nor SGST credit CGST.
 */
export function setOff(liability, credit) {
  const L = { ...zeroHeads(), ...liability };
  const C = { ...zeroHeads(), ...credit };
  const used = { igst: zeroHeads(), cgst: zeroHeads(), sgst: zeroHeads(), cess: zeroHeads() }; // used[creditHead][taxHead]
  const pay = (from, to, amount) => {
    const a = r2(Math.max(0, Math.min(amount, C[from], L[to])));
    if (a <= 0) return;
    C[from] = r2(C[from] - a); L[to] = r2(L[to] - a); used[from][to] = r2(used[from][to] + a);
  };
  pay('igst', 'igst', L.igst);
  pay('igst', 'cgst', Math.max(0, L.cgst - C.cgst));
  pay('igst', 'sgst', Math.max(0, L.sgst - C.sgst));
  pay('igst', 'cgst', L.cgst); // IGST credit is used up before CGST / SGST credit
  pay('igst', 'sgst', L.sgst);
  pay('cgst', 'cgst', L.cgst);
  pay('cgst', 'igst', L.igst);
  pay('sgst', 'sgst', L.sgst);
  pay('sgst', 'igst', L.igst);
  pay('cess', 'cess', L.cess);
  return { used, cash: { ...L }, closingCredit: { ...C } };
}

/** The filed GSTR-3B (month or quarter) that ends the day before this period starts: its closing credit is brought forward. */
function previousFiled3b(dayBefore) {
  const rows = getDatabase().prepare("SELECT period FROM gst_return_filings WHERE return_type = 'GSTR3B' AND status = 'filed'").all();
  const hit = rows.find((r) => { try { return periodInfo(r.period).to === dayBefore; } catch { return false; } });
  return hit ? loadFiling('GSTR3B', hit.period) : null;
}

function loadFiling(type, period) {
  const row = getDatabase().prepare('SELECT * FROM gst_return_filings WHERE return_type = ? AND period = ?').get(type, period);
  if (!row) return null;
  const json = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  return {
    returnType: row.return_type, period: row.period, status: row.status, filedOn: row.filed_on, arn: row.arn, notes: row.notes,
    openingCredit: json(row.opening_credit), cashPaid: json(row.cash_paid), summary: json(row.summary), updatedAt: row.updated_at, updatedBy: row.updated_by_name,
  };
}

function buildGstr3b(period) {
  const g1 = buildGstr1(period);
  const p = periodOf(period, g1.firm);
  const { bills, returns } = loadInward(p, g1.firm.stateCode);
  const warnings = [];

  const n = g1.totals.net;
  const zeroOut = r2(g1.nil.reduce((t, r) => t + r.nil_amt, 0));
  // 3.2: inter-state supplies to unregistered persons, by place of supply (net of their credit notes)
  const unreg = new Map();
  for (const r of g1.b2cs.filter((x) => x.sply_ty === 'INTER')) {
    const cur = unreg.get(r.pos) || { pos: r.pos, posName: stateName(r.pos), txval: 0, iamt: 0 };
    cur.txval = r2(cur.txval + r.txval); cur.iamt = r2(cur.iamt + r.iamt); unreg.set(r.pos, cur);
  }
  for (const [list, sign] of [[g1.b2cl, 1], [g1.cdnur, -1]]) {
    for (const x of list) {
      const cur = unreg.get(x.pos) || { pos: x.pos, posName: stateName(x.pos), txval: 0, iamt: 0 };
      for (const i of x.itms) { cur.txval = r2(cur.txval + sign * Math.abs(i.txval)); cur.iamt = r2(cur.iamt + sign * Math.abs(i.iamt)); }
      unreg.set(x.pos, cur);
    }
  }

  const itcBills = bills.filter((b) => b.itc);
  const itcReturns = returns.filter((r) => r.itc);
  const sumHead = (rows, k) => r2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));
  const itcGross = { igst: sumHead(itcBills, 'igst'), cgst: sumHead(itcBills, 'cgst'), sgst: sumHead(itcBills, 'sgst'), cess: 0 };
  const itcLess = { igst: sumHead(itcReturns, 'igst'), cgst: sumHead(itcReturns, 'cgst'), sgst: sumHead(itcReturns, 'sgst'), cess: 0 };
  const itc = { igst: r2(itcGross.igst - itcLess.igst), cgst: r2(itcGross.cgst - itcLess.cgst), sgst: r2(itcGross.sgst - itcLess.sgst), cess: 0 };
  for (const b of bills) {
    if (!Number(b.unregistered) && !looksLikeGstin(b.gstin)) warnings.push({ level: 'warning', code: 'supplier_gstin', message: `Purchase ${b.billNumber} (${b.supplierName || 'supplier'}): no supplier GSTIN, so no input credit is taken. Add the GSTIN or mark the bill unregistered.`, ref: b.billNumber });
    else if (b.itc && gstinStatus(b.gstin) !== 'ok') warnings.push({ level: 'error', code: 'supplier_gstin', message: `Purchase ${b.billNumber}: supplier GSTIN ${b.gstin} is not valid`, ref: b.billNumber });
    if (b.itc && !String(b.invoiceNumber || '').trim()) warnings.push({ level: 'warning', code: 'supplier_invoice', message: `Purchase ${b.billNumber} (${b.supplierName}): the supplier's invoice number is blank, so it cannot be matched with GSTR-2B`, ref: b.billNumber });
  }
  const unregIn = bills.filter((b) => !b.itc);
  const inward = {
    gst: { inter: r2(unregIn.filter((b) => b.inter).reduce((t, b) => t + b.taxable, 0)), intra: r2(unregIn.filter((b) => !b.inter).reduce((t, b) => t + b.taxable, 0)) },
  };

  const liability = { igst: Math.max(0, n.iamt), cgst: Math.max(0, n.camt), sgst: Math.max(0, n.samt), cess: 0 };
  const filing = loadFiling('GSTR3B', period);
  const previous = previousFiled3b(p.dayBefore);
  const broughtForward = filing?.openingCredit || previous?.summary?.closingCredit || zeroHeads();
  const creditAvailable = Object.fromEntries(HEADS.map((h) => [h, r2((Number(broughtForward[h]) || 0) + Math.max(0, itc[h]))]));
  const settle = setOff(liability, creditAvailable);

  if (n.txval < 0) warnings.push({ level: 'warning', code: 'negative', message: 'Credit notes are more than sales this month: the portal takes negative tax as nil; the excess carries forward' });
  if (!bills.length) warnings.push({ level: 'info', code: 'no_purchases', message: 'No supplier bills in SACONE this month: input credit (Table 4) is 0. If purchases are entered in another program, take ITC from GSTR-2B on the portal.' });

  return {
    ...p, firm: g1.firm,
    outward: {
      taxable: { txval: n.txval, iamt: n.iamt, camt: n.camt, samt: n.samt, csamt: 0 },
      zeroRated: { txval: 0, iamt: 0, csamt: 0 },
      nilExempt: { txval: zeroOut },
      reverseCharge: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      nonGst: { txval: 0 },
    },
    interUnregistered: [...unreg.values()].filter((r) => Math.abs(r.txval) > 0.004).sort((a, b) => a.pos.localeCompare(b.pos)),
    itc: { gross: itcGross, debitNotes: itcLess, net: itc, bills: itcBills.length, returns: itcReturns.length },
    inward,
    liability, broughtForward, creditAvailable, setOff: settle,
    purchases: bills.map((b) => ({ billNumber: b.billNumber, invoiceNumber: b.invoiceNumber, date: String(b.date).slice(0, 10), supplierName: b.supplierName, gstin: b.gstin, taxable: b.taxable, igst: r2(b.igst), cgst: r2(b.cgst), sgst: r2(b.sgst), total: r2(b.total), itc: b.itc })),
    debitNotes: returns.map((r) => ({ number: r.number || r.returnNumber, date: String(r.date).slice(0, 10), supplierName: r.supplierName, igst: r2(r.igst), cgst: r2(r.cgst), sgst: r2(r.sgst), itc: r.itc })),
    warnings: [...g1.warnings.filter((w) => w.level === 'error'), ...warnings],
    gstr1Warnings: g1.warnings.length,
  };
}

/** GSTR-3B in the same JSON layout Idea+ writes. */
function gstr3bPortalJson(b) {
  const o = b.outward;
  const net = b.itc.net;
  const zero = { iamt: 0, camt: 0, samt: 0, csamt: 0 };
  return {
    gstin: b.firm.gstin, ret_period: b.fp,
    sup_details: {
      osup_det: { txval: Math.max(0, o.taxable.txval), iamt: Math.max(0, o.taxable.iamt), camt: Math.max(0, o.taxable.camt), samt: Math.max(0, o.taxable.samt), csamt: 0 },
      osup_zero: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      osup_nil_exmp: { txval: o.nilExempt.txval, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      isup_rev: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      osup_nongst: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
    },
    itc_elg: {
      itc_avl: [
        { ty: 'IMPG', ...zero }, { ty: 'IMPS', ...zero }, { ty: 'ISRC', ...zero }, { ty: 'ISD', ...zero },
        { ty: 'OTH', iamt: Math.max(0, net.igst), camt: Math.max(0, net.cgst), samt: Math.max(0, net.sgst), csamt: 0 },
      ],
      itc_rev: [{ ty: 'RUL', ...zero }, { ty: 'OTH', ...zero }],
      itc_net: { iamt: Math.max(0, net.igst), camt: Math.max(0, net.cgst), samt: Math.max(0, net.sgst), csamt: 0 },
      itc_inelg: [{ ty: 'OTH', ...zero }, { ty: 'RUL', ...zero }],
    },
    inward_sup: { isup_details: [{ ty: 'GST', inter: b.inward.gst.inter, intra: b.inward.gst.intra }, { ty: 'NONGST', inter: 0, intra: 0 }] },
    intr_ltfee: { intr_details: zero, ltfee_details: {} },
    inter_sup: { unreg_details: b.interUnregistered.filter((r) => r.txval > 0).map((r) => ({ pos: r.pos, txval: r.txval, iamt: r.iamt })), comp_details: [], uin_details: [] },
  };
}

/* ───────────────────────── GSTR-2B match ───────────────────────── */

const normInv = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
const dmyToIso = (s) => { const m = String(s || '').match(/^(\d{2})-(\d{2})-(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(s || ''); };

/** The invoices (and supplier credit notes) in a GSTR-2B JSON downloaded from the portal. */
export function read2b(json) {
  const root = json?.data?.docdata ? json.data : json?.docdata ? json : json?.data?.data?.docdata ? json.data.data : null;
  if (!root) throw new AppError('This is not a GSTR-2B JSON file (download it from Returns → GSTR-2B → Download → JSON)', 400);
  const docs = [];
  const taxOf = (d) => {
    const items = d.items || d.itms || [];
    const pick = (k, alt) => (items.length ? items.reduce((t, i) => t + (Number(i[k] ?? i[alt]) || 0), 0) : Number(d[k] ?? d[alt]) || 0);
    return { txval: r2(pick('txval', 'txval')), igst: r2(pick('igst', 'iamt')), cgst: r2(pick('cgst', 'camt')), sgst: r2(pick('sgst', 'samt')) };
  };
  for (const s of root.docdata.b2b || []) {
    for (const inv of s.inv || []) docs.push({ kind: 'invoice', gstin: String(s.ctin || '').toUpperCase(), supplierName: s.trdnm || '', number: inv.inum, date: dmyToIso(inv.dt), value: r2(inv.val), itcAvailable: inv.itcavl !== 'N', reverseCharge: inv.rev === 'Y', ...taxOf(inv) });
  }
  for (const s of root.docdata.cdnr || []) {
    for (const nt of s.nt || []) docs.push({ kind: nt.typ === 'D' ? 'debit note' : 'credit note', gstin: String(s.ctin || '').toUpperCase(), supplierName: s.trdnm || '', number: nt.ntnum || nt.nt_num, date: dmyToIso(nt.dt), value: r2(nt.val), itcAvailable: nt.itcavl !== 'N', reverseCharge: nt.rev === 'Y', ...taxOf(nt) });
  }
  return { gstin: root.gstin || '', period: root.rtnprd || '', docs };
}

function match2b(period, json) {
  const firm = company();
  const p = periodOf(period, firm);
  const twoB = read2b(json);
  // books: this period's bills and the two months before (a supplier may file late)
  const [y, m] = p.from.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10);
  const { bills } = loadInward({ ...p, from: start }, firm.stateCode);
  const books = bills.filter((b) => b.itc);
  const rows = [];
  const used = new Set();
  const tax = (d) => r2((d.igst || 0) + (d.cgst || 0) + (d.sgst || 0));
  for (const d of twoB.docs.filter((x) => x.kind === 'invoice')) {
    let hit = books.find((b) => !used.has(b.id) && b.gstin === d.gstin && normInv(b.invoiceNumber) && normInv(b.invoiceNumber) === normInv(d.number));
    let how = 'number';
    if (!hit) {
      hit = books.find((b) => !used.has(b.id) && b.gstin === d.gstin && Math.abs(Number(b.total) - d.value) <= 1);
      how = 'amount';
    }
    if (hit) used.add(hit.id);
    const diff = hit ? r2(tax(d) - tax(hit)) : null;
    rows.push({
      status: !hit ? 'not_in_books' : Math.abs(diff) > 1 ? 'mismatch' : how === 'amount' ? 'probable' : 'matched',
      gstin: d.gstin, supplierName: d.supplierName || hit?.supplierName, number: d.number, date: d.date, value: d.value, txval: d.txval, tax: tax(d),
      itcAvailable: d.itcAvailable, reverseCharge: d.reverseCharge,
      book: hit ? { billNumber: hit.billNumber, invoiceNumber: hit.invoiceNumber, date: String(hit.date).slice(0, 10), total: r2(hit.total), tax: tax(hit) } : null,
      difference: diff,
    });
  }
  for (const b of books.filter((x) => !used.has(x.id) && String(x.date).slice(0, 10) >= p.from)) {
    rows.push({ status: 'not_in_2b', gstin: b.gstin, supplierName: b.supplierName, number: b.invoiceNumber || b.billNumber, date: String(b.date).slice(0, 10), value: r2(b.total), txval: b.taxable, tax: tax(b), book: { billNumber: b.billNumber, invoiceNumber: b.invoiceNumber, date: String(b.date).slice(0, 10), total: r2(b.total), tax: tax(b) }, difference: null });
  }
  const count = (s) => rows.filter((r) => r.status === s).length;
  const notes = twoB.docs.filter((x) => x.kind !== 'invoice');
  return {
    ...p, firm,
    file: { gstin: twoB.gstin, period: twoB.period, documents: twoB.docs.length, otherGstin: Boolean(twoB.gstin && firm.gstin && twoB.gstin !== firm.gstin) },
    summary: {
      matched: count('matched'), probable: count('probable'), mismatch: count('mismatch'), notInBooks: count('not_in_books'), notIn2b: count('not_in_2b'),
      itc2b: r2(twoB.docs.filter((d) => d.kind === 'invoice' && d.itcAvailable && !d.reverseCharge).reduce((t, d) => t + tax(d), 0) - notes.filter((d) => d.kind === 'credit note').reduce((t, d) => t + tax(d), 0)),
    },
    rows,
    supplierNotes: notes,
  };
}

/* ───────────────────────── GSTR-2 (purchase register) ───────────────────────── */

function buildGstr2(period) {
  const firm = company();
  const p = periodOf(period, firm);
  const db = getDatabase();
  const { bills, returns } = loadInward(p, firm.stateCode);
  const dead = DEAD_SUPPLIER_BILL.map(() => '?').join(',');
  const lines = db.prepare(`
    SELECT i.bill_id AS billId, i.product_name AS name, COALESCE(NULLIF(TRIM(pr.hsn_code), ''), i.hsn_code) AS hsn, i.gst_percentage AS rate,
           i.quantity AS qty, i.taxable_amount AS taxable, i.gst_amount AS gst, u.name AS unit
    FROM supplier_bill_items i JOIN supplier_bills b ON b.id = i.bill_id
    LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN units u ON u.id = pr.unit_id
    WHERE substr(b.bill_date, 1, 10) BETWEEN ? AND ? AND LOWER(COALESCE(b.status, '')) NOT IN (${dead})
  `).all(p.from, p.to, ...DEAD_SUPPLIER_BILL);
  const retLines = db.prepare(`
    SELECT i.return_id AS returnId, i.product_name AS name, COALESCE(NULLIF(TRIM(pr.hsn_code), ''), i.hsn_code) AS hsn, i.gst_percentage AS rate,
           i.quantity AS qty, i.taxable_amount AS taxable, i.gst_amount AS gst, u.name AS unit
    FROM purchase_return_items i JOIN purchase_returns r ON r.id = i.return_id
    LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN units u ON u.id = pr.unit_id
    WHERE substr(r.return_date, 1, 10) BETWEEN ? AND ? AND LOWER(COALESCE(r.status, '')) NOT IN (${dead})
  `).all(p.from, p.to, ...DEAD_SUPPLIER_BILL);
  const byBill = new Map();
  for (const l of lines) { if (!byBill.has(l.billId)) byBill.set(l.billId, []); byBill.get(l.billId).push(l); }
  const rates = (b) => {
    const m = new Map();
    for (const l of byBill.get(b.id) || []) {
      const rt = Number(l.rate) || 0;
      const cur = m.get(rt) || { rt, txval: 0, gst: 0 };
      cur.txval = r2(cur.txval + (Number(l.taxable) || 0)); cur.gst = r2(cur.gst + (Number(l.gst) || 0)); m.set(rt, cur);
    }
    return [...m.values()].map((r) => ({ ...r, ...taxSplit(r.gst, b.inter) }));
  };
  const row = (b) => ({
    id: b.id, billNumber: b.billNumber, invoiceNumber: b.invoiceNumber || '', date: String(b.date).slice(0, 10), supplierName: b.supplierName || '', gstin: b.gstin,
    pos: b.inter ? (partyState(b.gstin, b.supplierState) || '') : firm.stateCode, inter: b.inter, itc: b.itc,
    value: r2(b.total), taxable: b.taxable, igst: r2(b.igst), cgst: r2(b.cgst), sgst: r2(b.sgst), rates: rates(b),
  });
  const b2b = bills.filter((b) => b.itc).map(row);
  const unregistered = bills.filter((b) => !b.itc).map(row);
  const debitNotes = returns.map((r) => ({
    number: r.number || r.returnNumber, date: String(r.date).slice(0, 10), supplierName: r.supplierName || '', gstin: r.gstin, registered: r.itc,
    value: r2(r.total), taxable: r2(r.subtotal), igst: r2(r.igst), cgst: r2(r.cgst), sgst: r2(r.sgst),
  }));
  // HSN summary of purchases (debit notes subtract)
  const hsn = new Map();
  const interOf = new Map(bills.map((b) => [b.id, b.inter]));
  const add = (l, inter, sign) => {
    const code = String(l.hsn || '').trim(); const rt = Number(l.rate) || 0; const uqc = uqcOf(l.unit, code);
    const key = `${code}|${rt}|${uqc}`;
    const cur = hsn.get(key) || { hsn_sc: code, desc: String(l.name || '').slice(0, 30), uqc, rt, qty: 0, txval: 0, gi: 0, ga: 0 };
    cur.qty = uqc === 'NA' ? 0 : r3(cur.qty + sign * (Number(l.qty) || 0));
    cur.txval = r2(cur.txval + sign * (Number(l.taxable) || 0));
    if (inter) cur.gi += sign * (Number(l.gst) || 0); else cur.ga += sign * (Number(l.gst) || 0);
    hsn.set(key, cur);
  };
  for (const l of lines) add(l, interOf.get(l.billId), 1);
  const retInter = new Map(returns.map((r) => [r.id, Number(r.igst) > 0.004]));
  for (const l of retLines) add(l, retInter.get(l.returnId), -1);
  const hsnRows = [...hsn.values()].map(({ gi, ga, ...r }) => { const t = taxSplitSigned(ga, false); return { ...r, iamt: r2(gi), camt: t.camt, samt: t.samt }; })
    .filter((r) => Math.abs(r.txval) > 0.004).sort((x, y) => x.hsn_sc.localeCompare(y.hsn_sc) || x.rt - y.rt);
  // party-wise
  const party = new Map();
  for (const b of [...b2b, ...unregistered]) {
    const k = b.gstin || `~${b.supplierName}`;
    const cur = party.get(k) || { gstin: b.gstin, supplierName: b.supplierName, bills: 0, value: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
    cur.bills += 1; for (const f of ['value', 'taxable', 'igst', 'cgst', 'sgst']) cur[f] = r2(cur[f] + b[f]);
    party.set(k, cur);
  }
  const sum = (rows, f) => r2(rows.reduce((t, r) => t + (Number(r[f]) || 0), 0));
  const tot = (rows) => ({ count: rows.length, value: sum(rows, 'value'), taxable: sum(rows, 'taxable'), igst: sum(rows, 'igst'), cgst: sum(rows, 'cgst'), sgst: sum(rows, 'sgst') });
  const t = { b2b: tot(b2b), unregistered: tot(unregistered), debitNotes: tot(debitNotes) };
  t.net = { taxable: r2(t.b2b.taxable + t.unregistered.taxable - t.debitNotes.taxable), value: r2(t.b2b.value + t.unregistered.value - t.debitNotes.value) };
  t.itc = { igst: r2(t.b2b.igst - sum(debitNotes.filter((d) => d.registered), 'igst')), cgst: r2(t.b2b.cgst - sum(debitNotes.filter((d) => d.registered), 'cgst')), sgst: r2(t.b2b.sgst - sum(debitNotes.filter((d) => d.registered), 'sgst')) };
  const warnings = [];
  for (const b of b2b) {
    if (gstinStatus(b.gstin) !== 'ok') warnings.push({ level: 'error', code: 'supplier_gstin', message: `${b.billNumber} (${b.supplierName}): supplier GSTIN ${b.gstin} is not valid`, ref: b.billNumber });
    if (!b.invoiceNumber) warnings.push({ level: 'warning', code: 'supplier_invoice', message: `${b.billNumber} (${b.supplierName}): supplier's invoice number is blank: it cannot be matched with GSTR-2B`, ref: b.billNumber });
  }
  for (const b of unregistered) if (!b.gstin) warnings.push({ level: 'info', code: 'no_gstin', message: `${b.billNumber} (${b.supplierName || 'supplier'}): no supplier GSTIN, so no input credit`, ref: b.billNumber });
  return {
    ...p, firm, b2b, unregistered, debitNotes, hsn: hsnRows,
    partyWise: [...party.values()].sort((x, y) => y.value - x.value),
    totals: t, warnings,
  };
}

/* ───────────────────────── service ───────────────────────── */

const canView = (actor) => authService.checkPermission(actor.permissions, 'finance.gst_returns.view');
const money = (v) => r2(Math.max(0, Number(v) || 0));

export const gstReturnsService = {
  gstr1(query, actor) { canView(actor); const g = buildGstr1(String(query.period || '')); return { ...g, filing: withChange(loadFiling('GSTR1', g.period), gstr1Fingerprint(g)) }; },
  gstr1Json(query, actor) { canView(actor); return gstr1PortalJson(buildGstr1(String(query.period || ''))); },
  gstr3b(query, actor) { canView(actor); const b = buildGstr3b(String(query.period || '')); return { ...b, filing: withChange(loadFiling('GSTR3B', b.period), gstr3bFingerprint(b)) }; },
  gstr3bJson(query, actor) { canView(actor); return gstr3bPortalJson(buildGstr3b(String(query.period || ''))); },
  match2b(body, actor) { canView(actor); return match2b(String(body?.period || ''), body?.data); },

  /** The year's months with their GSTR-1 / GSTR-3B status (for the overview). */
  overview(query, actor) {
    canView(actor);
    const p = periodOf(String(query.period || ''), company());
    const g1 = buildGstr1(p.period);
    const g3 = buildGstr3b(p.period);
    const filings = getDatabase().prepare('SELECT return_type, period, status, filed_on, arn FROM gst_return_filings ORDER BY period DESC LIMIT 60').all();
    return {
      ...p, firm: g1.firm,
      gstr1: { totals: g1.totals, errors: g1.warnings.filter((w) => w.level === 'error').length, warnings: g1.warnings.length, filing: withChange(loadFiling('GSTR1', p.period), gstr1Fingerprint(g1)) },
      gstr3b: { liability: g3.liability, itc: g3.itc.net, cash: g3.setOff.cash, closingCredit: g3.setOff.closingCredit, filing: withChange(loadFiling('GSTR3B', p.period), gstr3bFingerprint(g3)) },
      filings: filings.map((f) => ({ returnType: f.return_type, period: f.period, status: f.status, filedOn: f.filed_on, arn: f.arn })),
      today: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10),
      filingFrequency: filingFrequency(),
    };
  },

  /** Purchase register for the period (Idea+ "GSTR-2"): registered (B2B), unregistered, debit notes, HSN, party-wise. */
  gstr2(query, actor) { canView(actor); return buildGstr2(String(query.period || '')); },

  settings(actor) { canView(actor); return { filingFrequency: filingFrequency() }; },
  saveSettings(body, actor) {
    authService.checkPermission(actor.permissions, 'finance.gst_returns.edit');
    const v = body?.filingFrequency === 'quarterly' ? 'quarterly' : 'monthly';
    getDatabase().prepare(`INSERT INTO system_settings (key, value, description, updated_at, updated_by) VALUES ('gst.filing_frequency', ?, 'GST returns: monthly or quarterly (QRMP) filer', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`).run(v, nowIso(), actor.user?.id || null);
    return { filingFrequency: v };
  },

  /** Saves a month's return: filed (date, ARN) or back to draft; 3B also the credit brought forward and the cash paid. */
  saveFiling(type, period, body, actor) {
    authService.checkPermission(actor.permissions, 'finance.gst_returns.edit');
    const kind = String(type || '').toUpperCase();
    if (!['GSTR1', 'GSTR3B'].includes(kind)) throw new AppError('Return must be GSTR1 or GSTR3B', 400);
    if (!periodInfo(period).fileable) throw new AppError('A whole year is not a return: choose a month or a quarter', 400);
    const status = body?.status === 'filed' ? 'filed' : 'draft';
    const filedOn = body?.filedOn ? String(body.filedOn).slice(0, 10) : null;
    if (status === 'filed' && !/^\d{4}-\d{2}-\d{2}$/.test(filedOn || '')) throw new AppError('Enter the date the return was filed', 400);
    const arn = String(body?.arn || '').trim().toUpperCase().slice(0, 20) || null;
    if (arn && !/^[A-Z0-9]{10,20}$/.test(arn)) throw new AppError('ARN is letters and digits (15 characters, e.g. AA0310260012345)', 400);
    const opening = body?.openingCredit ? Object.fromEntries(HEADS.map((h) => [h, money(body.openingCredit[h])])) : null;
    const cash = body?.cashPaid ? {
      ...Object.fromEntries(HEADS.map((h) => [h, money(body.cashPaid[h])])),
      interest: money(body.cashPaid.interest), lateFee: money(body.cashPaid.lateFee),
      cin: String(body.cashPaid.cin || '').trim().slice(0, 30) || null, date: body.cashPaid.date ? String(body.cashPaid.date).slice(0, 10) : null,
    } : null;
    const db = getDatabase();
    const existing = db.prepare('SELECT * FROM gst_return_filings WHERE return_type = ? AND period = ?').get(kind, period);
    // the figures as filed, to warn when bills change afterwards (3B: also the credit carried forward)
    let summary = existing?.summary || null;
    if (status === 'filed') {
      if (kind === 'GSTR1') summary = JSON.stringify({ fingerprint: gstr1Fingerprint(buildGstr1(period)) });
      else {
        if (opening) saveRow(db, existing, kind, period, { ...rowOf(existing), opening_credit: JSON.stringify(opening) }, actor);
        const b = buildGstr3b(period);
        summary = JSON.stringify({ fingerprint: gstr3bFingerprint(b), liability: b.liability, itc: b.itc.net, cash: b.setOff.cash, closingCredit: b.setOff.closingCredit });
      }
    }
    const current = db.prepare('SELECT * FROM gst_return_filings WHERE return_type = ? AND period = ?').get(kind, period);
    saveRow(db, current, kind, period, {
      status, filed_on: status === 'filed' ? filedOn : null, arn: status === 'filed' ? arn : null,
      opening_credit: opening ? JSON.stringify(opening) : current?.opening_credit ?? null,
      cash_paid: cash ? JSON.stringify(cash) : current?.cash_paid ?? null,
      summary: status === 'filed' ? summary : null,
      notes: body?.notes !== undefined ? String(body.notes || '').slice(0, 1000) || null : current?.notes ?? null,
    }, actor);
    return loadFiling(kind, period);
  },
};

function rowOf(r) {
  return r ? { status: r.status, filed_on: r.filed_on, arn: r.arn, opening_credit: r.opening_credit, cash_paid: r.cash_paid, summary: r.summary, notes: r.notes } : { status: 'draft' };
}
function saveRow(db, existing, kind, period, v, actor) {
  const now = nowIso();
  if (existing) {
    db.prepare(`UPDATE gst_return_filings SET status = ?, filed_on = ?, arn = ?, opening_credit = ?, cash_paid = ?, summary = ?, notes = ?,
      updated_by = ?, updated_by_name = ?, updated_at = ? WHERE id = ?`)
      .run(v.status || 'draft', v.filed_on ?? null, v.arn ?? null, v.opening_credit ?? null, v.cash_paid ?? null, v.summary ?? null, v.notes ?? null,
        actor.user?.id || null, actor.user?.fullName || null, now, existing.id);
  } else {
    db.prepare(`INSERT INTO gst_return_filings (id, return_type, period, status, filed_on, arn, opening_credit, cash_paid, summary, notes, updated_by, updated_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(generateId(), kind, period, v.status || 'draft', v.filed_on ?? null, v.arn ?? null, v.opening_credit ?? null, v.cash_paid ?? null, v.summary ?? null, v.notes ?? null,
        actor.user?.id || null, actor.user?.fullName || null, now, now);
  }
}

const gstr1Fingerprint = (g) => {
  const t = g.totals;
  return [t.b2b, t.b2cl, t.b2cs, t.cdnr, t.cdnur].map((x) => `${x.count}:${x.txval}:${r2(x.iamt + x.camt + x.samt)}`).join('|');
};
const gstr3bFingerprint = (b) => `${b.outward.taxable.txval}|${b.liability.igst}|${b.liability.cgst}|${b.liability.sgst}|${b.itc.net.igst}|${b.itc.net.cgst}|${b.itc.net.sgst}`;
/** A filed return whose bills changed since: correct it in the next return / GSTR-1A. */
function withChange(filing, fingerprint) {
  if (!filing) return null;
  return { ...filing, changedSinceFiling: filing.status === 'filed' && Boolean(filing.summary?.fingerprint) && filing.summary.fingerprint !== fingerprint };
}

export const _test = { buildGstr1, buildGstr3b, gstr1PortalJson, gstr3bPortalJson, seriesOf, docRanges };
