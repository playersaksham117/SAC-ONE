'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { Alert, LoadingState } from '../ui';
import { SectionCard, StatCard } from '../module-ui';
import { FilingBox, FilingStatus, PORTAL, PortalLink, PrintButton, Table, Warnings, dmy, inr, saveCsv, saveJson } from './GstShared';

const TABS = [
  { id: 'b2b', label: 'B2B', table: '4A', hint: 'Bills to GST-registered buyers, invoice-wise' },
  { id: 'b2cl', label: 'B2C Large', table: '5', hint: 'Other-state unregistered buyer, bill above ₹1,00,000' },
  { id: 'b2cs', label: 'B2C Small', table: '7', hint: 'All other unregistered sales, by state and rate (credit notes netted)' },
  { id: 'cdnr', label: 'Credit notes (reg.)', table: '9B', hint: 'Returns from registered buyers' },
  { id: 'cdnur', label: 'Credit notes (unreg.)', table: '9B', hint: 'Returns against B2C Large bills' },
  { id: 'hsnB2b', label: 'HSN · B2B', table: '12', hint: 'HSN summary of B2B supplies' },
  { id: 'hsnB2c', label: 'HSN · B2C', table: '12', hint: 'HSN summary of B2C supplies' },
  { id: 'docs', label: 'Documents', table: '13', hint: 'Invoice and note number ranges issued, cancelled' },
];

const itmTotal = (r, k) => r.itms.reduce((t, i) => t + Math.abs(i[k]), 0);
const invCols = (gstin) => [
  ...(gstin ? [{ h: 'GSTIN', mono: true, f: (r) => r.ctin }] : []),
  { h: 'Party', f: (r) => <span className="block max-w-[220px] truncate" title={r.party}>{r.party}</span> },
  { h: 'Number', mono: true, f: (r) => r.inum || r.number },
  { h: 'Date', f: (r) => dmy(r.date) },
  { h: 'Place of supply', f: (r) => `${r.pos}-${r.posName}` },
  { h: 'Value', r: true, f: (r) => inr(r.val) },
  { h: 'Taxable', r: true, f: (r) => inr(itmTotal(r, 'txval')) },
  { h: 'IGST', r: true, f: (r) => inr(itmTotal(r, 'iamt')) },
  { h: 'CGST', r: true, f: (r) => inr(itmTotal(r, 'camt')) },
  { h: 'SGST', r: true, f: (r) => inr(itmTotal(r, 'samt')) },
];
const flatCols = [
  { h: 'Type', f: (r) => (r.sply_ty === 'INTER' ? 'Inter-state' : 'Intra-state') },
  { h: 'Place of supply', f: (r) => `${r.pos}-${r.posName}` },
  { h: 'Rate', r: true, f: (r) => `${r.rt}%` },
  { h: 'Taxable', r: true, f: (r) => inr(r.txval) },
  { h: 'IGST', r: true, f: (r) => inr(r.iamt) },
  { h: 'CGST', r: true, f: (r) => inr(r.camt) },
  { h: 'SGST', r: true, f: (r) => inr(r.samt) },
];
const hsnCols = [
  { h: 'HSN / SAC', mono: true, f: (r) => r.hsn_sc || <span className="text-rose-600">missing</span> },
  { h: 'Description', f: (r) => <span className="block max-w-[220px] truncate" title={r.desc}>{r.desc}</span> },
  { h: 'UQC', f: (r) => r.uqc },
  { h: 'Qty', r: true, f: (r) => r.qty },
  { h: 'Rate', r: true, f: (r) => `${r.rt}%` },
  { h: 'Taxable', r: true, f: (r) => inr(r.txval) },
  { h: 'IGST', r: true, f: (r) => inr(r.iamt) },
  { h: 'CGST', r: true, f: (r) => inr(r.camt) },
  { h: 'SGST', r: true, f: (r) => inr(r.samt) },
];

export default function Gstr1View({ period }) {
  const { checkPermission } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('b2b');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    apiRequest(`/api/gst/gstr1?period=${period}`).then(setData).catch((e) => setError(e.message));
  }, [period]);
  useEffect(() => { setData(null); load(); }, [load]);

  const downloadJson = async () => {
    setBusy(true);
    try { saveJson(await apiRequest(`/api/gst/gstr1/json?period=${period}`), `GSTR1_${data.firm.gstin}_${data.fp}.json`); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (!data) return error ? <Alert message={error} /> : <LoadingState rows={6} />;
  const t = data.totals;
  const errors = data.warnings.filter((w) => w.level === 'error').length;
  const rows = tab === 'docs' ? data.docs.flatMap((d) => d.docs.map((x) => ({ ...x, doc_typ: d.doc_typ }))) : data[tab];
  const csv = () => {
    const name = `GSTR1_${tab}_${data.fp}.csv`;
    if (tab === 'b2b' || tab === 'b2cl' || tab === 'cdnr' || tab === 'cdnur') {
      saveCsv(rows.flatMap((r) => r.itms.map((i) => ({ ...r, i }))), [
        ['GSTIN/UIN of Recipient', (r) => r.ctin || ''], ['Receiver Name', (r) => r.party], [tab.startsWith('cdn') ? 'Note Number' : 'Invoice Number', (r) => r.inum || r.number],
        [tab.startsWith('cdn') ? 'Note Date' : 'Invoice date', (r) => r.idt], ['Value', (r) => r.val], ['Place Of Supply', (r) => `${r.pos}-${r.posName}`],
        ['Rate', (r) => r.i.rt], ['Taxable Value', (r) => Math.abs(r.i.txval)], ['Integrated Tax', (r) => Math.abs(r.i.iamt)], ['Central Tax', (r) => Math.abs(r.i.camt)], ['State/UT Tax', (r) => Math.abs(r.i.samt)],
      ], name);
    } else if (tab === 'b2cs') {
      saveCsv(rows, [['Type', () => 'OE'], ['Place Of Supply', (r) => `${r.pos}-${r.posName}`], ['Rate', (r) => r.rt], ['Taxable Value', (r) => r.txval], ['Integrated Tax', (r) => r.iamt], ['Central Tax', (r) => r.camt], ['State/UT Tax', (r) => r.samt]], name);
    } else if (tab === 'docs') {
      saveCsv(rows, [['Nature of Document', (r) => r.doc_typ], ['Sr. No. From', (r) => r.from], ['Sr. No. To', (r) => r.to], ['Total Number', (r) => r.totnum], ['Cancelled', (r) => r.cancel]], name);
    } else {
      saveCsv(rows, [['HSN', (r) => r.hsn_sc], ['Description', (r) => r.desc], ['UQC', (r) => r.uqc], ['Total Quantity', (r) => r.qty], ['Rate', (r) => r.rt], ['Taxable Value', (r) => r.txval], ['Integrated Tax Amount', (r) => r.iamt], ['Central Tax Amount', (r) => r.camt], ['State/UT Tax Amount', (r) => r.samt]], name);
    }
  };
  const count = { b2b: t.b2b.count, b2cl: t.b2cl.count, b2cs: data.b2cs.length, cdnr: t.cdnr.count, cdnur: t.cdnur.count, hsnB2b: data.hsnB2b.length, hsnB2c: data.hsnB2c.length, docs: data.docs.reduce((n, d) => n + d.docs.length, 0) };
  const current = TABS.find((x) => x.id === tab);

  return (
    <div className="space-y-4">
      <Alert message={error} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-white to-white px-4 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-indigo-500">{data.due.iff ? 'IFF (B2B only, optional) / GSTR-1' : 'GSTR-1'} · {data.label}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span className="font-mono">{data.firm.gstin || 'No GSTIN'}</span><span>·</span>
            <FilingStatus filing={data.filing} due={data.due.gstr1} today={new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)} />
          </div>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={load}>↻ Refresh</button>
          <PrintButton />
          <PortalLink href={PORTAL.returns}>Upload on portal</PortalLink>
          <button type="button" className="btn-primary" disabled={busy || !data.firm.gstin || !data.fileable} onClick={downloadJson} title={data.fileable ? 'Upload on the GST portal: Returns → GSTR-1 → Prepare offline → Upload' : 'Choose a month or a quarter: the portal has no yearly GSTR-1'}>
            ⬇ JSON for GST portal
          </button>
        </div>
      </div>
      {errors ? <Alert message={`${errors} problem(s) must be fixed before upload, or the portal will reject the file.`} /> : null}
      {data.filing?.changedSinceFiling ? <Alert type="warning" message="Bills of this month changed after GSTR-1 was filed. Report the change in GSTR-1A (this month) or as an amendment in the next GSTR-1." /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Taxable value (net)" value={inr(t.net.txval)} hint={`${t.invoices} invoices · ${t.cancelled} cancelled`} />
        <StatCard label="IGST" value={inr(t.net.iamt)} tone="info" />
        <StatCard label="CGST" value={inr(t.net.camt)} tone="info" />
        <StatCard label="SGST" value={inr(t.net.samt)} tone="info" />
      </div>

      <SectionCard title="Checks before upload" subtitle="Problems the GST portal would reject, and things to look at." action={<PortalLink href={PORTAL.searchGstin}>Check GSTIN online</PortalLink>}>
        <Warnings items={data.warnings} />
      </SectionCard>

      <SectionCard
        title={`Table ${current.table} · ${current.label}`}
        subtitle={current.hint}
        action={<button type="button" className="btn-secondary no-print text-xs" onClick={csv} disabled={!rows?.length}>⬇ CSV</button>}
      >
        <div className="-mx-1 mb-3 flex gap-1 overflow-x-auto pb-1">
          {TABS.map((x) => (
            <button key={x.id} type="button" onClick={() => setTab(x.id)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${tab === x.id ? 'bg-indigo-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {x.label} <span className={`ml-1 rounded-full px-1.5 ${tab === x.id ? 'bg-white/20' : 'bg-white text-slate-500'}`}>{count[x.id]}</span>
            </button>
          ))}
        </div>
        {tab === 'b2b' || tab === 'cdnr' ? <Table rows={rows} columns={invCols(true)} />
          : tab === 'b2cl' || tab === 'cdnur' ? <Table rows={rows} columns={invCols(false)} />
            : tab === 'b2cs' ? <Table rows={rows} columns={flatCols} />
              : tab === 'docs' ? <Table rows={rows} columns={[
                { h: 'Nature of document', f: (r) => r.doc_typ }, { h: 'From', mono: true, f: (r) => r.from }, { h: 'To', mono: true, f: (r) => r.to },
                { h: 'Total', r: true, f: (r) => r.totnum }, { h: 'Cancelled', r: true, f: (r) => r.cancel }, { h: 'Net issued', r: true, f: (r) => r.net_issue },
              ]} />
                : <Table rows={rows} columns={hsnCols} />}
      </SectionCard>

      <FilingBox type="GSTR1" period={period} fileable={data.fileable} filing={data.filing} canEdit={checkPermission('finance.gst_returns.edit')} onSaved={load} />
    </div>
  );
}
