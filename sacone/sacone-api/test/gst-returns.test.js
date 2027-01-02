/**
 * GST returns: GSTR-1 sections (B2B, B2C large / small, credit notes, HSN B2B / B2C, documents
 * issued), the portal JSON, GSTR-3B with input credit and the rule 88A set-off, GSTR-2B matching,
 * GSTIN checks, and marking a month filed (with a warning when bills change afterwards).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sacone-gst-'));
process.env.DATABASE_DRIVER = 'sqlite';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.APP_ENV = 'development';
process.env.MONGODB_URI = '';
process.env.AUTO_MAINTENANCE = 'off';
process.env.DEFAULT_ADMIN_EMAIL = 'gst-owner@example.invalid';
process.env.DEFAULT_ADMIN_PASSWORD = 'setup-pass-for-tests';

const { runDatabaseSetup } = await import('../src/database/setup.js');
const { getDatabase, closeDatabase } = await import('../src/database/connection.js');
const { gstReturnsService, setOff, read2b, uqcOf, periodInfo, _test } = await import('../src/services/gst-returns.js');
const { gstinStatus } = await import('../src/core/gstin.js');

const owner = { user: { id: 'u-owner', fullName: 'Owner' }, permissions: ['*'] };
const clerk = { user: { id: 'u-clerk', fullName: 'Clerk' }, permissions: ['pos.sales.view'] };
const P = '2026-11';
let n = 0;
const id = (p) => `${p}-${++n}`;

function seed() {
  const db = getDatabase();
  db.pragma('foreign_keys = OFF'); // bare rows: no users / stock behind them
  const now = new Date().toISOString();
  db.prepare("UPDATE companies SET gst_number = '03AKGPA2291M1ZC', gst_state_code = '03', state = 'PUNJAB'").run();
  if (!db.prepare('SELECT 1 FROM companies').get()) {
    db.prepare("INSERT INTO companies (id, business_name, gst_number, gst_state_code, state, created_at, updated_at) VALUES ('co', 'Test Electricals', '03AKGPA2291M1ZC', '03', 'PUNJAB', ?, ?)").run(now, now);
  }
  let wh = db.prepare('SELECT id FROM warehouses LIMIT 1').get()?.id;
  if (!wh) { wh = 'wh-1'; db.prepare("INSERT INTO warehouses (id, code, name, created_at, updated_at) VALUES ('wh-1', 'MAIN', 'Main', ?, ?)").run(now, now); }
  let unit = db.prepare("SELECT id FROM units WHERE UPPER(name) IN ('PIECES', 'PCS') LIMIT 1").get()?.id;
  if (!unit) { unit = 'unit-pcs'; db.prepare("INSERT INTO units (id, name, abbreviation, is_active, created_at, updated_at) VALUES (?, 'PIECES', 'PCS', 1, ?, ?)").run(unit, now, now); }
  db.prepare("INSERT INTO products (id, name, sku, unit_id, hsn_code, gst_percentage, created_at, updated_at) VALUES ('prod-1', 'LED BULB 9W', 'LED9', ?, '8539', 18, ?, ?)").run(unit, now, now);
  db.prepare("INSERT INTO products (id, name, sku, hsn_code, gst_percentage, created_at, updated_at) VALUES ('prod-2', 'LABOUR', 'LAB', '998719', 18, ?, ?)").run(now, now);
  const cust = (cid, name, gstin, state) => db.prepare('INSERT INTO customers (id, code, name, gst_number, gst_state_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, cid, name, gstin, state, now, now);
  cust('c-reg', 'KFC Jalandhar', '03AANCS5595A1ZB', '03');
  cust('c-chd', 'KFC Chandigarh', '04AANCS5595A2ZB', '04'); // last character wrong (a typo)
  cust('c-walk', 'Walk-in', null, null);
  cust('c-hr', 'Retail buyer Haryana', null, '06');

  const sale = ({ number, customer, date, lines, inter = false, status = 'completed', total }) => {
    const sid = id('sale');
    const taxable = lines.reduce((t, l) => t + l.taxable, 0);
    const gst = lines.reduce((t, l) => t + l.taxable * 0.18, 0);
    db.prepare(`INSERT INTO pos_sales (id, invoice_number, warehouse_id, customer_id, status, document_type, taxable_amount, cgst_amount, sgst_amount, igst_amount, gst_amount, grand_total, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, 'tax_invoice', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(sid, number, wh, customer, status, taxable, inter ? 0 : gst / 2, inter ? 0 : gst / 2, inter ? gst : 0, gst, total ?? Math.round(taxable + gst), `${date}T06:30:00.000Z`, `${date}T06:30:00.000Z`);
    const items = lines.map((l) => {
      const iid = id('item');
      db.prepare(`INSERT INTO pos_sale_items (id, sale_id, product_id, product_name, hsn_code, quantity, unit_price, gst_percentage, taxable_amount, gst_amount, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, 18, ?, ?, ?)`).run(iid, sid, l.product || 'prod-1', l.name || 'LED BULB 9W', l.hsn || '8539', l.qty || 1, l.taxable / (l.qty || 1), l.taxable, l.taxable * 0.18, l.taxable * 1.18);
      return iid;
    });
    return { sid, items };
  };
  sale({ number: 'SE/0001/26-27', customer: 'c-reg', date: '2026-11-03', lines: [{ taxable: 1000, qty: 10 }, { taxable: 500, product: 'prod-2', name: 'LABOUR', hsn: '998719' }] });
  sale({ number: 'SE/0002/26-27', customer: 'c-chd', date: '2026-11-05', inter: true, lines: [{ taxable: 2000, qty: 20 }] });
  const walk = sale({ number: 'SE/0003/26-27', customer: 'c-walk', date: '2026-11-07', lines: [{ taxable: 300, qty: 3 }] });
  sale({ number: 'SE/0004/26-27', customer: 'c-hr', date: '2026-11-08', inter: true, lines: [{ taxable: 100000, qty: 1000 }] }); // B2C large
  sale({ number: 'SE/0005/26-27', customer: 'c-hr', date: '2026-11-09', inter: true, lines: [{ taxable: 5000, qty: 50 }] }); // B2C small, inter
  sale({ number: 'SE/0006/26-27', customer: 'c-walk', date: '2026-11-10', status: 'voided', lines: [{ taxable: 700 }] }); // cancelled
  sale({ number: 'SE/0007/26-27-E1', customer: 'c-walk', date: '2026-11-10', status: 'voided', lines: [{ taxable: 700 }] }); // edit version
  sale({ number: 'SE/0008/26-27', customer: 'c-walk', date: '2026-10-31', lines: [{ taxable: 9999 }] }); // October, not in November
  // 2026-11-30 23:00 IST is still November (stored in UTC on the 30th 17:30)
  const late = id('sale');
  db.prepare(`INSERT INTO pos_sales (id, invoice_number, warehouse_id, customer_id, status, document_type, taxable_amount, cgst_amount, sgst_amount, igst_amount, gst_amount, grand_total, created_at, completed_at)
    VALUES (?, 'SE/0009/26-27', ?, 'c-walk', 'completed', 'cash_invoice', 100, 9, 9, 0, 18, 118, '2026-11-30T17:30:00.000Z', '2026-11-30T17:30:00.000Z')`).run(late, wh);
  db.prepare(`INSERT INTO pos_sale_items (id, sale_id, product_id, product_name, hsn_code, quantity, unit_price, gst_percentage, taxable_amount, gst_amount, line_total)
    VALUES ('late-item', ?, 'prod-1', 'LED BULB 9W', '8539', 1, 100, 18, 100, 18, 118)`).run(late);

  // credit note for 1 bulb of the walk-in bill (net off B2C small)
  db.prepare(`INSERT INTO pos_sales_returns (id, return_number, note_number, sale_id, warehouse_id, customer_id, status, refund_method, subtotal, gst_amount, cgst_amount, sgst_amount, igst_amount, grand_total, created_at)
    VALUES ('ret-1', 'R-1', 'SE/CN/0001/26-27', ?, ?, 'c-walk', 'completed', 'cash', 100, 18, 9, 9, 0, 118, '2026-11-12T06:00:00.000Z')`).run(walk.sid, wh);
  db.prepare(`INSERT INTO pos_sales_return_items (id, return_id, sale_item_id, product_id, quantity, unit_price, gst_percentage, taxable_amount, gst_amount, line_total)
    VALUES ('ri-1', 'ret-1', ?, 'prod-1', 1, 100, 18, 100, 18, 118)`).run(walk.items[0]);

  // purchases: a registered supplier (ITC) and an unregistered one
  db.prepare("INSERT INTO suppliers (id, code, name, gst_number, gst_state_code, created_at, updated_at) VALUES ('s-reg', 'S1', 'Wire Co', '03AMSPS5731J1ZL', '03', ?, ?)").run(now, now);
  db.prepare("INSERT INTO suppliers (id, code, name, created_at, updated_at) VALUES ('s-unreg', 'S2', 'Local fitter', ?, ?)").run(now, now);
  db.prepare(`INSERT INTO supplier_bills (id, bill_number, supplier_invoice_number, supplier_id, bill_date, status, subtotal, gst_amount, cgst_amount, sgst_amount, igst_amount, grand_total, is_unregistered, created_at, updated_at)
    VALUES ('b-1', 'SE/PB/0001/26-27', 'WC/77', 's-reg', '2026-11-04', 'open', 50000, 9000, 4500, 4500, 0, 59000, 0, ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO supplier_bills (id, bill_number, supplier_id, bill_date, status, subtotal, gst_amount, grand_total, is_unregistered, created_at, updated_at)
    VALUES ('b-2', 'SE/PB/0002/26-27', 's-unreg', '2026-11-06', 'open', 2000, 0, 2000, 1, ?, ?)`).run(now, now);
  db.pragma('foreign_keys = ON');
}

before(async () => {
  await runDatabaseSetup();
  seed();
  owner.user.id = getDatabase().prepare('SELECT id FROM users LIMIT 1').get().id; // a real user (settings link to users)
});

after(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('GSTIN check character catches a typo', () => {
  assert.equal(gstinStatus('03AKGPA2291M1ZC'), 'ok');
  assert.equal(gstinStatus('03AANCS5595A1ZB'), 'ok');
  assert.equal(gstinStatus('04AANCS5595A2ZB'), 'checksum');
  assert.equal(gstinStatus('03AKGPA2291M1Z'), 'format');
  assert.equal(gstinStatus(''), 'empty');
});

test('GSTR-1 sorts every bill of the month into its section', () => {
  const g = gstReturnsService.gstr1({ period: P }, owner);
  assert.equal(g.fp, '112026');
  assert.deepEqual(g.b2b.map((x) => x.inum).sort(), ['SE/0001/26-27', 'SE/0002/26-27']);
  const chd = g.b2b.find((x) => x.inum === 'SE/0002/26-27');
  assert.equal(chd.pos, '04');
  assert.equal(chd.itms[0].iamt, 360);
  assert.deepEqual(g.b2cl.map((x) => x.inum), ['SE/0004/26-27']);
  const intra = g.b2cs.find((r) => r.sply_ty === 'INTRA');
  assert.equal(intra.pos, '03');
  assert.equal(intra.txval, 300); // 300 walk-in + 100 late-night bill − 100 credit note
  assert.equal(intra.camt, 27);
  const inter = g.b2cs.find((r) => r.sply_ty === 'INTER');
  assert.deepEqual([inter.pos, inter.txval, inter.iamt], ['06', 5000, 900]);
  assert.equal(g.cdnr.length, 0); // walk-in credit note nets into B2C small
  assert.ok(!JSON.stringify(g).includes('SE/0008/26-27'), 'October bill left out');
  // HSN: B2B and B2C tabs; services report UQC NA with no quantity
  const lab = g.hsnB2b.find((r) => r.hsn_sc === '998719');
  assert.deepEqual([lab.uqc, lab.qty, lab.txval], ['NA', 0, 500]);
  const bulbB2b = g.hsnB2b.find((r) => r.hsn_sc === '8539');
  assert.deepEqual([bulbB2b.uqc, bulbB2b.qty, bulbB2b.txval, bulbB2b.iamt, bulbB2b.camt], ['PCS', 30, 3000, 360, 90]);
  const bulbB2c = g.hsnB2c.find((r) => r.hsn_sc === '8539');
  assert.equal(bulbB2c.txval, 105300);
  // Table 13: SE/0006 cancelled, the -E1 edit version is not a document
  const inv = g.docs.find((d) => d.doc_num === 1).docs[0];
  assert.deepEqual([inv.from, inv.to, inv.totnum, inv.cancel, inv.net_issue], ['SE/0001/26-27', 'SE/0009/26-27', 7, 1, 6]);
  assert.equal(g.docs.find((d) => d.doc_num === 5).docs[0].totnum, 1);
  // the typo GSTIN is flagged
  assert.ok(g.warnings.some((w) => w.code === 'gstin_invalid' && w.ref === 'SE/0002/26-27'));
});

test('HSN comes from the item in Products, as edited now, not the code typed on the bill', () => {
  const db = getDatabase();
  db.prepare("UPDATE pos_sale_items SET hsn_code = '853950' WHERE sale_id = (SELECT id FROM pos_sales WHERE invoice_number = 'SE/0003/26-27')").run();
  db.prepare("UPDATE products SET hsn_code = '85395200' WHERE id = 'prod-1'").run();
  const g = gstReturnsService.gstr1({ period: P }, owner);
  assert.ok(!g.hsnB2c.some((r) => r.hsn_sc === '853950' || r.hsn_sc === '8539'));
  assert.ok(g.hsnB2c.some((r) => r.hsn_sc === '85395200'));
  db.prepare("UPDATE products SET hsn_code = '8539' WHERE id = 'prod-1'").run();
  db.prepare("UPDATE pos_sale_items SET hsn_code = '8539' WHERE sale_id = (SELECT id FROM pos_sales WHERE invoice_number = 'SE/0003/26-27')").run();
});

test('GSTR-1 portal JSON has the upload layout', () => {
  const j = gstReturnsService.gstr1Json({ period: P }, owner);
  assert.equal(j.gstin, '03AKGPA2291M1ZC');
  assert.equal(j.fp, '112026');
  assert.equal(j.version, 'GST3.2.2');
  const kfc = j.b2b.find((x) => x.ctin === '03AANCS5595A1ZB');
  assert.deepEqual(kfc.inv[0], { inum: 'SE/0001/26-27', idt: '03-11-2026', val: 1770, pos: '03', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1801, itm_det: { txval: 1500, rt: 18, iamt: 0, camt: 135, samt: 135, csamt: 0 } }] });
  assert.equal(j.b2cl[0].pos, '06');
  assert.deepEqual(Object.keys(j.b2cl[0].inv[0].itms[0].itm_det).sort(), ['csamt', 'iamt', 'rt', 'txval']);
  assert.ok(j.b2cs.every((r) => r.typ === 'OE'));
  assert.ok(Array.isArray(j.hsn.hsn_b2b) && Array.isArray(j.hsn.hsn_b2c));
  assert.equal(j.doc_issue.doc_det[0].doc_typ, 'Invoices for outward supply');
});

test('GSTR-3B: tax, ITC from supplier bills and cash to pay', () => {
  const b = gstReturnsService.gstr3b({ period: P }, owner);
  // outward 1500 + 2000 + 300 + 100000 + 5000 + 100 − 100 = 108800
  assert.equal(b.outward.taxable.txval, 108800);
  assert.equal(b.liability.igst, 19260); // (2000 + 100000 + 5000) × 18%
  assert.equal(b.liability.cgst, 162); // (1500 + 300 + 100 − 100) × 9%
  assert.deepEqual(b.itc.net, { igst: 0, cgst: 4500, sgst: 4500, cess: 0 });
  assert.deepEqual(b.inward.gst, { inter: 0, intra: 2000 });
  assert.deepEqual(b.interUnregistered.map((r) => [r.pos, r.txval, r.iamt]), [['06', 105000, 18900]]);
  // CGST credit pays CGST then IGST; SGST credit pays SGST then IGST
  assert.equal(b.setOff.cash.cgst, 0);
  assert.equal(b.setOff.cash.igst, 19260 - (4500 - 162) - (4500 - 162));
  const j = gstReturnsService.gstr3bJson({ period: P }, owner);
  assert.equal(j.ret_period, '112026');
  assert.equal(j.itc_elg.itc_avl.find((x) => x.ty === 'OTH').camt, 4500);
  assert.deepEqual(j.inter_sup.unreg_details, [{ pos: '06', txval: 105000, iamt: 18900 }]);
});

test('set-off follows rule 88A: IGST credit first, never CGST for SGST', () => {
  const r = setOff({ igst: 100, cgst: 500, sgst: 500 }, { igst: 300, cgst: 100, sgst: 600 });
  assert.equal(r.used.igst.igst, 100);
  assert.equal(r.used.igst.cgst, 200); // to CGST, which its own credit cannot cover
  assert.equal(r.used.cgst.cgst, 100);
  assert.equal(r.cash.cgst, 200);
  assert.equal(r.cash.sgst, 0);
  assert.equal(r.closingCredit.sgst, 100);
  assert.equal(r.used.cgst.sgst, 0);
});

test('GSTR-2B match: matched by number, by amount, missing either side', () => {
  const twoB = {
    data: {
      gstin: '03AKGPA2291M1ZC', rtnprd: '112026',
      docdata: {
        b2b: [
          { ctin: '03AMSPS5731J1ZL', trdnm: 'WIRE CO', inv: [{ inum: 'WC-77', dt: '04-11-2026', val: 59000, itcavl: 'Y', rev: 'N', items: [{ rt: 18, txval: 50000, igst: 0, cgst: 4500, sgst: 4500, cess: 0 }] }] },
          { ctin: '03AAACT5094J1ZA', trdnm: 'OTHER', inv: [{ inum: 'X1', dt: '10-11-2026', val: 1180, itcavl: 'Y', rev: 'N', items: [{ rt: 18, txval: 1000, igst: 0, cgst: 90, sgst: 90 }] }] },
        ],
      },
    },
  };
  const m = gstReturnsService.match2b({ period: P, data: twoB }, owner);
  assert.equal(m.summary.matched, 1); // WC/77 = WC-77
  assert.equal(m.summary.notInBooks, 1);
  assert.equal(m.summary.itc2b, 9180);
  assert.throws(() => read2b({ hello: 1 }), /not a GSTR-2B/);
});

test('marking filed keeps the figures and warns when bills change afterwards', () => {
  assert.throws(() => gstReturnsService.saveFiling('GSTR1', P, { status: 'filed', filedOn: '2026-12-10', arn: 'AA031126001234X' }, clerk), /permission/i);
  assert.throws(() => gstReturnsService.saveFiling('GSTR1', P, { status: 'filed' }, owner), /date/);
  const f = gstReturnsService.saveFiling('GSTR1', P, { status: 'filed', filedOn: '2026-12-10', arn: 'AA031126001234X' }, owner);
  assert.equal(f.status, 'filed');
  assert.equal(gstReturnsService.gstr1({ period: P }, owner).filing.changedSinceFiling, false);
  getDatabase().prepare("UPDATE pos_sale_items SET taxable_amount = 1200 WHERE sale_id = (SELECT id FROM pos_sales WHERE invoice_number = 'SE/0001/26-27') AND product_id = 'prod-1'").run();
  assert.equal(gstReturnsService.gstr1({ period: P }, owner).filing.changedSinceFiling, true);
  // 3B: closing credit carries to the next month as credit brought forward
  gstReturnsService.saveFiling('GSTR3B', P, { status: 'filed', filedOn: '2026-12-20', openingCredit: { igst: 0, cgst: 0, sgst: 0 } }, owner);
  const dec = gstReturnsService.gstr3b({ period: '2026-12' }, owner);
  assert.deepEqual(dec.broughtForward, gstReturnsService.gstr3b({ period: P }, owner).filing.summary.closingCredit);
  assert.throws(() => gstReturnsService.gstr1({ period: P }, clerk), /permission/i);
});

test('units map to GST UQC codes; document series', () => {
  assert.equal(uqcOf('PIECES', '8539'), 'PCS');
  assert.equal(uqcOf('METERS', '8544'), 'MTR');
  assert.equal(uqcOf('RL', '8544'), 'ROL');
  assert.equal(uqcOf('SETS', '8536'), 'SET');
  assert.equal(uqcOf('PCS', '998719'), 'NA');
  assert.deepEqual(_test.seriesOf('SE/QB/0005/26-27'), { series: 'SE/QB/#/26-27', n: 5 });
  assert.deepEqual(_test.seriesOf('TR/0278/26-27'), { series: 'TR/#/26-27', n: 278 });
  assert.deepEqual(_test.seriesOf('G285/2026-2027'), { series: 'G#/2026-2027', n: 285 });
  assert.deepEqual(_test.seriesOf('G7/2026-27'), { series: 'G#/2026-27', n: 7 });
  assert.equal(_test.docRanges(['G271/2026-2027', 'G300/2026-2027', 'G285/2026-2027'].map((number) => ({ number, cancelled: false }))).length, 1);
});

test('periods: month, quarter of the financial year, whole year; quarterly (QRMP) due dates', () => {
  const q = periodInfo('2026-Q3', { quarterly: true, stateCode: '03' });
  assert.deepEqual([q.from, q.to, q.fp, q.months, q.due.gstr1, q.due.gstr3b], ['2026-10-01', '2026-12-31', '122026', 3, '2027-01-13', '2027-01-24']);
  assert.equal(periodInfo('2026-Q4', { quarterly: true, stateCode: '27' }).due.gstr3b, '2027-04-22');
  assert.deepEqual([periodInfo('2026-Q4').from, periodInfo('2026-Q4').to], ['2027-01-01', '2027-03-31']);
  const y = periodInfo('2026-FY');
  assert.deepEqual([y.from, y.to, y.fileable], ['2026-04-01', '2027-03-31', false]);
  const m = periodInfo('2026-11', { quarterly: true });
  assert.deepEqual([m.due.iff, m.due.gstr1, m.due.gstr3b, m.due.pmt06], [true, '2026-12-13', null, '2026-12-25']);
  assert.deepEqual([periodInfo('2026-11').due.gstr1, periodInfo('2026-11').due.gstr3b], ['2026-12-11', '2026-12-20']);
  assert.throws(() => periodInfo('2026-13'), /Choose a month/);
});

test('quarter and year add up the months; a year cannot be marked filed', () => {
  const nov = gstReturnsService.gstr1({ period: P }, owner).totals.net.txval;
  const oct = gstReturnsService.gstr1({ period: '2026-10' }, owner).totals.net.txval;
  assert.equal(gstReturnsService.gstr1({ period: '2026-Q3' }, owner).totals.net.txval, Math.round((nov + oct) * 100) / 100);
  assert.equal(gstReturnsService.gstr1Json({ period: '2026-Q3' }, owner).fp, '122026');
  assert.throws(() => gstReturnsService.saveFiling('GSTR1', '2026-FY', { status: 'draft' }, owner), /whole year/);
});

test('quarterly filer setting; GSTR-2 purchase register', () => {
  assert.equal(gstReturnsService.settings(owner).filingFrequency, 'monthly');
  assert.throws(() => gstReturnsService.saveSettings({ filingFrequency: 'quarterly' }, clerk), /permission/i);
  gstReturnsService.saveSettings({ filingFrequency: 'quarterly' }, owner);
  assert.equal(gstReturnsService.overview({ period: '2026-Q3' }, owner).due.gstr3b, '2027-01-24');
  gstReturnsService.saveSettings({ filingFrequency: 'monthly' }, owner);
  const g2 = gstReturnsService.gstr2({ period: P }, owner);
  assert.deepEqual(g2.b2b.map((b) => [b.gstin, b.invoiceNumber, b.taxable, b.cgst]), [['03AMSPS5731J1ZL', 'WC/77', 50000, 4500]]);
  assert.deepEqual(g2.unregistered.map((b) => [b.supplierName, b.taxable]), [['LOCAL FITTER', 2000]]);
  assert.deepEqual(g2.totals.itc, { igst: 0, cgst: 4500, sgst: 4500 });
  assert.equal(g2.totals.net.taxable, 52000);
  assert.equal(g2.partyWise.length, 2);
});
