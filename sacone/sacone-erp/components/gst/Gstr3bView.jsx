'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { Alert, LoadingState } from '../ui';
import { SectionCard, StatCard } from '../module-ui';
import { FilingBox, FilingStatus, PORTAL, PortalLink, PrintButton, Table, Warnings, dmy, inr, saveJson } from './GstShared';

const HEADS = [['igst', 'IGST'], ['cgst', 'CGST'], ['sgst', 'SGST']];

function Grid({ rows }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
          <tr><th className="px-3 py-2 text-left font-semibold">Nature of supplies</th><th className="px-3 py-2 text-right font-semibold">Taxable value</th>
            <th className="px-3 py-2 text-right font-semibold">IGST</th><th className="px-3 py-2 text-right font-semibold">CGST</th><th className="px-3 py-2 text-right font-semibold">SGST</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(([label, r, strong]) => (
            <tr key={label} className={strong ? 'bg-indigo-50/40 font-semibold' : ''}>
              <td className="px-3 py-2">{label}</td>
              {['txval', 'iamt', 'camt', 'samt'].map((k) => <td key={k} className="px-3 py-2 text-right tabular-nums">{r[k] === undefined ? '—' : inr(r[k])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Gstr3bView({ period }) {
  const { checkPermission } = useAuth();
  const canEdit = checkPermission('finance.gst_returns.edit');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [bf, setBf] = useState({ igst: 0, cgst: 0, sgst: 0 });
  const [cash, setCash] = useState({ cin: '', date: '', interest: 0, lateFee: 0 });

  const load = useCallback(() => {
    setError('');
    apiRequest(`/api/gst/gstr3b?period=${period}`).then((d) => {
      setData(d);
      setBf({ igst: d.broughtForward.igst || 0, cgst: d.broughtForward.cgst || 0, sgst: d.broughtForward.sgst || 0 });
      const c = d.filing?.cashPaid || {};
      setCash({ cin: c.cin || '', date: c.date || '', interest: c.interest || 0, lateFee: c.lateFee || 0 });
    }).catch((e) => setError(e.message));
  }, [period]);
  useEffect(() => { setData(null); load(); }, [load]);

  const saveCredit = async () => {
    setError('');
    try {
      const f = data.filing;
      await apiRequest(`/api/gst/filings/GSTR3B/${period}`, { method: 'PUT', body: JSON.stringify({ status: f?.status || 'draft', filedOn: f?.filedOn, arn: f?.arn, openingCredit: bf }) });
      load();
    } catch (e) { setError(e.message); }
  };

  if (!data) return error ? <Alert message={error} /> : <LoadingState rows={6} />;
  const o = data.outward;
  const so = data.setOff;
  const totalCash = so.cash.igst + so.cash.cgst + so.cash.sgst;
  const itc = data.itc;

  return (
    <div className="space-y-4">
      <Alert message={error} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-100 bg-gradient-to-r from-violet-50 via-white to-white px-4 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-violet-500">GSTR-3B · {data.label}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span className="font-mono">{data.firm.gstin}</span><span>·</span>
            <FilingStatus filing={data.filing} due={data.due.gstr3b} today={new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)} />
          </div>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={load}>↻ Refresh</button>
          <PrintButton />
          <PortalLink href={PORTAL.challan}>Create challan</PortalLink>
          <PortalLink href={PORTAL.returns}>File on portal</PortalLink>
          <button type="button" className="btn-secondary" disabled={!data.fileable} onClick={async () => { try { saveJson(await apiRequest(`/api/gst/gstr3b/json?period=${period}`), `GSTR3B_${data.firm.gstin}_${data.fp}.json`); } catch (e) { setError(e.message); } }}>⬇ 3B JSON</button>
        </div>
      </div>
      {data.due.iff ? <Alert type="info" message={`Quarterly filer (QRMP): no GSTR-3B for this month. Pay the tax below by challan PMT-06 by ${dmy(data.due.pmt06)} (or use the fixed-sum option on the portal); file 3B for the quarter.`} /> : null}
      {data.filing?.changedSinceFiling ? <Alert message="Bills or purchases of this month changed after GSTR-3B was filed: adjust the difference in next month's 3B." /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Output tax" value={inr(data.liability.igst + data.liability.cgst + data.liability.sgst)} hint="Table 3.1(a)" />
        <StatCard label="Input credit (ITC)" value={inr(Math.max(0, itc.net.igst) + Math.max(0, itc.net.cgst) + Math.max(0, itc.net.sgst))} hint={`${itc.bills} supplier bills · ${itc.returns} debit notes`} tone="success" />
        <StatCard label="Pay in cash" value={inr(totalCash)} hint="Create challan (PMT-06) for this" tone={totalCash > 0 ? 'warning' : 'success'} />
        <StatCard label="Credit carried forward" value={inr(so.closingCredit.igst + so.closingCredit.cgst + so.closingCredit.sgst)} hint="To next month" tone="info" />
      </div>

      <SectionCard title="Checks" subtitle="Bills the portal would reject, and gaps in input credit.">
        <Warnings items={data.warnings} />
      </SectionCard>

      <SectionCard title="3.1 Outward supplies and inward supplies liable to reverse charge" subtitle="The portal fills 3.1 from your GSTR-1: compare it with these figures.">
        <Grid rows={[
          ['(a) Outward taxable supplies (other than zero rated, nil rated and exempted)', o.taxable, true],
          ['(b) Outward taxable supplies (zero rated)', { txval: 0, iamt: 0 }],
          ['(c) Other outward supplies (nil rated, exempted)', { txval: o.nilExempt.txval }],
          ['(d) Inward supplies (liable to reverse charge)', o.reverseCharge],
          ['(e) Non-GST outward supplies', { txval: 0 }],
        ]} />
      </SectionCard>

      <SectionCard title="3.2 Inter-state supplies to unregistered persons" subtitle="Out of 3.1(a), by place of supply.">
        <Table rows={data.interUnregistered} empty="No inter-state sales to unregistered buyers"
          columns={[{ h: 'Place of supply', f: (r) => `${r.pos}-${r.posName}` }, { h: 'Taxable value', r: true, f: (r) => inr(r.txval) }, { h: 'IGST', r: true, f: (r) => inr(r.iamt) }]} />
      </SectionCard>

      <SectionCard title="4. Eligible ITC" subtitle="From supplier bills in SACONE (registered suppliers) less debit notes. The portal fills 4 from GSTR-2B: claim only what is in 2B.">
        <Grid rows={[
          ['(A)(5) All other ITC: supplier bills', { iamt: itc.gross.igst, camt: itc.gross.cgst, samt: itc.gross.sgst }],
          ['Less: debit notes (returns to suppliers)', { iamt: -itc.debitNotes.igst, camt: -itc.debitNotes.cgst, samt: -itc.debitNotes.sgst }],
          ['(C) Net ITC available', { iamt: itc.net.igst, camt: itc.net.cgst, samt: itc.net.sgst }, true],
        ]} />
        {data.purchases.length ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-indigo-600">Supplier bills of the month ({data.purchases.length})</summary>
            <div className="mt-2">
              <Table rows={data.purchases} columns={[
                { h: 'Bill', mono: true, f: (r) => r.billNumber }, { h: 'Supplier inv. no.', mono: true, f: (r) => r.invoiceNumber || <span className="text-amber-600">blank</span> },
                { h: 'Date', f: (r) => dmy(r.date) }, { h: 'Supplier', f: (r) => r.supplierName }, { h: 'GSTIN', mono: true, f: (r) => r.gstin || '—' },
                { h: 'Taxable', r: true, f: (r) => inr(r.taxable) }, { h: 'IGST', r: true, f: (r) => inr(r.igst) }, { h: 'CGST', r: true, f: (r) => inr(r.cgst) }, { h: 'SGST', r: true, f: (r) => inr(r.sgst) },
                { h: 'ITC', f: (r) => (r.itc ? '✓' : 'No') },
              ]} />
            </div>
          </details>
        ) : null}
      </SectionCard>

      <SectionCard title="5. Exempt, nil-rated and non-GST inward supplies" subtitle="Purchases from unregistered / composition suppliers.">
        <Table rows={[{ k: 'From a supplier under composition scheme, exempt and nil rated supply', ...data.inward.gst }]}
          columns={[{ h: 'Nature of supplies', f: (r) => r.k }, { h: 'Inter-state', r: true, f: (r) => inr(r.inter) }, { h: 'Intra-state', r: true, f: (r) => inr(r.intra) }]} />
      </SectionCard>

      <SectionCard title="6.1 Payment of tax" subtitle="Credit ledger used in the legal order (IGST credit first; CGST credit never pays SGST, nor SGST credit CGST); the rest is paid in cash.">
        {canEdit ? (
          <div className="no-print mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Unused credit brought forward (electronic credit ledger balance at the start of the month)</div>
            <div className="grid gap-3 sm:grid-cols-3">
              {HEADS.map(([k, label]) => (
                <label key={k} className="block text-sm"><span className="label">{label}</span>
                  <input type="number" min="0" step="0.01" className="input-field tabular-nums" value={bf[k]} onChange={(e) => setBf((b) => ({ ...b, [k]: e.target.value }))} />
                </label>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">Filled from last month's 3B when it was marked filed here. Check it against Services → Ledgers → Electronic credit ledger on the portal.</p>
              <button type="button" className="btn-secondary text-xs" onClick={saveCredit}>Save & recalculate</button>
            </div>
          </div>
        ) : null}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr><th className="px-3 py-2 text-left">Tax</th><th className="px-3 py-2 text-right">Payable</th><th className="px-3 py-2 text-right">Paid by IGST credit</th>
                <th className="px-3 py-2 text-right">Paid by CGST credit</th><th className="px-3 py-2 text-right">Paid by SGST credit</th><th className="px-3 py-2 text-right">Pay in cash</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {HEADS.map(([k, label]) => (
                <tr key={k}>
                  <td className="px-3 py-2 font-semibold">{label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(data.liability[k])}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(so.used.igst[k])}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(so.used.cgst[k])}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(so.used.sgst[k])}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-rose-700">{inr(so.cash[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Credit available this month = brought forward + net ITC: IGST {inr(data.creditAvailable.igst)} · CGST {inr(data.creditAvailable.cgst)} · SGST {inr(data.creditAvailable.sgst)}.
          {' '}Left over after this month: IGST {inr(so.closingCredit.igst)} · CGST {inr(so.closingCredit.cgst)} · SGST {inr(so.closingCredit.sgst)}.
          {' '}Interest at 18% a year applies to tax paid in cash after the due date.
        </p>
      </SectionCard>

      <FilingBox
        type="GSTR3B" period={period} fileable={data.fileable && Boolean(data.due.gstr3b)} filing={data.filing} canEdit={canEdit} onSaved={load}
        extraValue={{ openingCredit: bf, cashPaid: { ...so.cash, ...cash } }}
        extra={(
          <div className="mb-3 grid gap-3 sm:grid-cols-4">
            <label className="block text-sm"><span className="label">Challan CIN</span><input className="input-field font-mono uppercase" value={cash.cin} onChange={(e) => setCash((c) => ({ ...c, cin: e.target.value }))} /></label>
            <label className="block text-sm"><span className="label">Paid on</span><input type="date" className="input-field" value={cash.date} onChange={(e) => setCash((c) => ({ ...c, date: e.target.value }))} /></label>
            <label className="block text-sm"><span className="label">Interest ₹</span><input type="number" min="0" className="input-field" value={cash.interest} onChange={(e) => setCash((c) => ({ ...c, interest: e.target.value }))} /></label>
            <label className="block text-sm"><span className="label">Late fee ₹</span><input type="number" min="0" className="input-field" value={cash.lateFee} onChange={(e) => setCash((c) => ({ ...c, lateFee: e.target.value }))} /></label>
          </div>
        )}
      />
    </div>
  );
}
