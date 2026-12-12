'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { Alert, LoadingState } from '../ui';
import { SectionCard, StatCard } from '../module-ui';
import { PORTAL, PortalLink, PrintButton, Table, Warnings, dmy, inr, saveCsv } from './GstShared';

const TABS = [
  { id: 'b2b', label: 'B2B (registered)', hint: 'Bills from GST-registered suppliers: input credit (ITC) is taken on these' },
  { id: 'unregistered', label: 'Unregistered', hint: 'Bills from unregistered / composition suppliers, or with no supplier GSTIN: no ITC' },
  { id: 'debitNotes', label: 'Debit notes', hint: 'Goods returned to suppliers: reduce purchases and ITC' },
  { id: 'hsn', label: 'HSN', hint: 'Purchases by HSN and rate (debit notes subtract)' },
  { id: 'partyWise', label: 'Party-wise', hint: 'Totals by supplier' },
];

const billCols = [
  { h: 'GSTIN', mono: true, f: (r) => r.gstin || '—' },
  { h: 'Supplier', f: (r) => <span className="block max-w-[200px] truncate" title={r.supplierName}>{r.supplierName}</span> },
  { h: 'Inv. no.', mono: true, f: (r) => r.invoiceNumber || <span className="text-amber-600">blank</span> },
  { h: 'Date', f: (r) => dmy(r.date) },
  { h: 'Bill amt', r: true, f: (r) => inr(r.value) },
  { h: 'GST %', r: true, f: (r) => r.rates.map((x) => `${x.rt}%`).join(', ') },
  { h: 'Taxable', r: true, f: (r) => inr(r.taxable) },
  { h: 'SGST', r: true, f: (r) => inr(r.sgst) },
  { h: 'CGST', r: true, f: (r) => inr(r.cgst) },
  { h: 'IGST', r: true, f: (r) => inr(r.igst) },
  { h: 'Our bill', mono: true, f: (r) => r.billNumber },
];

export default function Gstr2View({ period }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('b2b');
  const load = useCallback(() => {
    setError('');
    apiRequest(`/api/gst/gstr2?period=${period}`).then(setData).catch((e) => setError(e.message));
  }, [period]);
  useEffect(() => { setData(null); load(); }, [load]);

  if (!data) return error ? <Alert message={error} /> : <LoadingState rows={6} />;
  const t = data.totals;
  const rows = data[tab];
  const foot = (list) => ({ 'Bill amt': inr(list.reduce((s, r) => s + r.value, 0)), Taxable: inr(list.reduce((s, r) => s + r.taxable, 0)), SGST: inr(list.reduce((s, r) => s + r.sgst, 0)), CGST: inr(list.reduce((s, r) => s + r.cgst, 0)), IGST: inr(list.reduce((s, r) => s + r.igst, 0)) });
  const csv = () => {
    const name = `GSTR2_${tab}_${data.fp}.csv`;
    if (tab === 'b2b' || tab === 'unregistered') {
      saveCsv(rows.flatMap((r) => (r.rates.length ? r.rates : [{ rt: 0, txval: r.taxable, iamt: r.igst, camt: r.cgst, samt: r.sgst }]).map((x) => ({ ...r, x }))), [
        ['GSTIN of Supplier', (r) => r.gstin], ['Supplier', (r) => r.supplierName], ['Invoice Number', (r) => r.invoiceNumber], ['Invoice date', (r) => dmy(r.date)],
        ['Invoice Value', (r) => r.value], ['Place Of Supply', (r) => r.pos], ['Rate', (r) => r.x.rt], ['Taxable Value', (r) => r.x.txval],
        ['Integrated Tax', (r) => r.x.iamt], ['Central Tax', (r) => r.x.camt], ['State/UT Tax', (r) => r.x.samt], ['Our bill', (r) => r.billNumber],
      ], name);
    } else if (tab === 'debitNotes') {
      saveCsv(rows, [['Note', (r) => r.number], ['Date', (r) => dmy(r.date)], ['Supplier', (r) => r.supplierName], ['GSTIN', (r) => r.gstin], ['Value', (r) => r.value], ['Taxable', (r) => r.taxable], ['IGST', (r) => r.igst], ['CGST', (r) => r.cgst], ['SGST', (r) => r.sgst]], name);
    } else if (tab === 'hsn') {
      saveCsv(rows, [['HSN', (r) => r.hsn_sc], ['Description', (r) => r.desc], ['UQC', (r) => r.uqc], ['Quantity', (r) => r.qty], ['Rate', (r) => r.rt], ['Taxable', (r) => r.txval], ['IGST', (r) => r.iamt], ['CGST', (r) => r.camt], ['SGST', (r) => r.samt]], name);
    } else {
      saveCsv(rows, [['GSTIN', (r) => r.gstin], ['Supplier', (r) => r.supplierName], ['Bills', (r) => r.bills], ['Value', (r) => r.value], ['Taxable', (r) => r.taxable], ['IGST', (r) => r.igst], ['CGST', (r) => r.cgst], ['SGST', (r) => r.sgst]], name);
    }
  };
  const current = TABS.find((x) => x.id === tab);

  return (
    <div className="space-y-4">
      <Alert message={error} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-100 bg-gradient-to-r from-amber-50 via-white to-white px-4 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-600">GSTR-2 · Purchase register · {data.label}</div>
          <div className="mt-0.5 text-sm text-slate-600"><span className="font-mono">{data.firm.gstin}</span> · from supplier bills and debit notes entered in SACONE</div>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={load}>↻ Refresh</button>
          <PrintButton />
          <PortalLink href={PORTAL.searchGstin}>Check GSTIN online</PortalLink>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="B2B purchases (taxable)" value={inr(t.b2b.taxable)} hint={`${t.b2b.count} bills`} />
        <StatCard label="Unregistered / no GSTIN" value={inr(t.unregistered.taxable)} hint={`${t.unregistered.count} bills`} />
        <StatCard label="Debit notes" value={inr(t.debitNotes.taxable)} hint={`${t.debitNotes.count} notes`} tone="warning" />
        <StatCard label="Input credit (ITC)" value={inr(t.itc.igst + t.itc.cgst + t.itc.sgst)} hint={`IGST ${inr(t.itc.igst)} · CGST ${inr(t.itc.cgst)} · SGST ${inr(t.itc.sgst)}`} tone="success" />
      </div>

      {data.warnings.length ? (
        <SectionCard title="Checks" subtitle="Supplier bills that cannot be matched with GSTR-2B or give no credit.">
          <Warnings items={data.warnings} />
        </SectionCard>
      ) : null}

      <SectionCard title={current.label} subtitle={current.hint}
        action={<button type="button" className="btn-secondary no-print text-xs" onClick={csv} disabled={!rows?.length}>⬇ CSV / Excel</button>}>
        <div className="no-print -mx-1 mb-3 flex gap-1 overflow-x-auto pb-1">
          {TABS.map((x) => (
            <button key={x.id} type="button" onClick={() => setTab(x.id)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${tab === x.id ? 'bg-amber-500 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {x.label} <span className={`ml-1 rounded-full px-1.5 ${tab === x.id ? 'bg-white/25' : 'bg-white text-slate-500'}`}>{data[x.id].length}</span>
            </button>
          ))}
        </div>
        {tab === 'b2b' || tab === 'unregistered' ? <Table rows={rows} columns={billCols} foot={foot(rows)} empty="No bills" />
          : tab === 'debitNotes' ? <Table rows={rows} empty="No debit notes" foot={{ Value: inr(rows.reduce((s, r) => s + r.value, 0)), Taxable: inr(rows.reduce((s, r) => s + r.taxable, 0)) }} columns={[
            { h: 'Note', mono: true, f: (r) => r.number }, { h: 'Date', f: (r) => dmy(r.date) }, { h: 'Supplier', f: (r) => r.supplierName }, { h: 'GSTIN', mono: true, f: (r) => r.gstin || '—' },
            { h: 'Value', r: true, f: (r) => inr(r.value) }, { h: 'Taxable', r: true, f: (r) => inr(r.taxable) }, { h: 'IGST', r: true, f: (r) => inr(r.igst) }, { h: 'CGST', r: true, f: (r) => inr(r.cgst) }, { h: 'SGST', r: true, f: (r) => inr(r.sgst) },
          ]} />
            : tab === 'hsn' ? <Table rows={rows} empty="No purchases" columns={[
              { h: 'HSN / SAC', mono: true, f: (r) => r.hsn_sc || <span className="text-rose-600">missing</span> }, { h: 'Description', f: (r) => r.desc }, { h: 'UQC', f: (r) => r.uqc },
              { h: 'Qty', r: true, f: (r) => r.qty }, { h: 'Rate', r: true, f: (r) => `${r.rt}%` }, { h: 'Taxable', r: true, f: (r) => inr(r.txval) },
              { h: 'IGST', r: true, f: (r) => inr(r.iamt) }, { h: 'CGST', r: true, f: (r) => inr(r.camt) }, { h: 'SGST', r: true, f: (r) => inr(r.samt) },
            ]} />
              : <Table rows={rows} empty="No purchases" foot={{ 'Bill amt': inr(rows.reduce((s, r) => s + r.value, 0)), Taxable: inr(rows.reduce((s, r) => s + r.taxable, 0)) }} columns={[
                { h: 'GSTIN', mono: true, f: (r) => r.gstin || '—' }, { h: 'Supplier', f: (r) => r.supplierName }, { h: 'Bills', r: true, f: (r) => r.bills },
                { h: 'Bill amt', r: true, f: (r) => inr(r.value) }, { h: 'Taxable', r: true, f: (r) => inr(r.taxable) }, { h: 'IGST', r: true, f: (r) => inr(r.igst) }, { h: 'CGST', r: true, f: (r) => inr(r.cgst) }, { h: 'SGST', r: true, f: (r) => inr(r.sgst) },
              ]} />}
      </SectionCard>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 text-sm font-bold text-slate-800">Purchase summary</div>
        <dl className="grid max-w-md gap-1 text-sm">
          {[['B2B', t.b2b.taxable], ['Unregistered', t.unregistered.taxable], ['Debit notes (−)', -t.debitNotes.taxable]].map(([k, v]) => (
            <div key={k} className="flex justify-between"><dt className="text-slate-500">{k}</dt><dd className="tabular-nums">{inr(v)}</dd></div>
          ))}
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 font-bold"><dt>Total purchases (taxable)</dt><dd className="tabular-nums">{inr(t.net.taxable)}</dd></div>
        </dl>
      </div>
    </div>
  );
}
