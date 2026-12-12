'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth-context';
import { usePathname, useRouter } from 'next/navigation';
import { apiRequest } from '../../lib/api';
import { Alert, LoadingState } from '../ui';
import { SectionCard } from '../module-ui';
import { FilingStatus, Pill, Table, dmy, inr } from './GstShared';

const sum3 = (o) => (o?.igst || 0) + (o?.cgst || 0) + (o?.sgst || 0);

function ReturnCard({ name, what, due, filing, today, lines, problems, onOpen, accent }) {
  return (
    <div className={`relative overflow-hidden rounded-2xl border bg-white p-5 shadow-sm ${accent.border}`}>
      <div className={`absolute inset-x-0 top-0 h-1 ${accent.bar}`} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-lg font-bold text-slate-900">{name}</div>
          <div className="text-xs text-slate-500">{what}</div>
        </div>
        <FilingStatus filing={filing} due={due} today={today} />
      </div>
      <dl className="mt-4 space-y-1.5 text-sm">
        {lines.map(([k, v, strong]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-slate-500">{k}</dt>
            <dd className={`tabular-nums ${strong ? 'font-bold text-slate-900' : 'text-slate-700'}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex items-center justify-between">
        {problems ? <Pill tone="red">{problems} to fix</Pill> : <Pill tone="green">✓ Checks passed</Pill>}
        <button type="button" className="btn-primary text-sm" onClick={onOpen}>Open {name} →</button>
      </div>
    </div>
  );
}

export default function GstOverview({ period }) {
  const { checkPermission } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    apiRequest(`/api/gst/overview?period=${period}`).then(setData).catch((e) => setError(e.message));
  }, [period]);
  useEffect(() => { setData(null); load(); }, [load]);
  const setFrequency = async (v) => {
    try { await apiRequest('/api/gst/settings', { method: 'PUT', body: JSON.stringify({ filingFrequency: v }) }); load(); } catch (e) { setError(e.message); }
  };
  const go = (view) => router.replace(`${pathname}?view=${view}`, { scroll: false });

  if (!data) return error ? <Alert message={error} /> : <LoadingState rows={4} />;
  const g1 = data.gstr1;
  const g3 = data.gstr3b;

  return (
    <div className="space-y-4">
      {!data.firm.gstin ? <Alert message="This firm has no GSTIN. Add it in Settings → Company before preparing returns." /> : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl border border-slate-200 bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white shadow-sm">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Return period</div>
          <div className="text-xl font-bold">{data.label}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">GSTIN</div>
          <div className="font-mono">{data.firm.gstin || '—'}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">State</div>
          <div>{data.firm.state || '—'}</div>
        </div>
        <div className="ml-auto flex flex-col items-end gap-1.5 text-right text-xs text-slate-400">
          <div className="inline-flex rounded-lg bg-white/10 p-0.5">
            {[['monthly', 'Monthly returns'], ['quarterly', 'Quarterly (QRMP)']].map(([v, l]) => (
              <button key={v} type="button" disabled={!checkPermission('finance.gst_returns.edit')} onClick={() => setFrequency(v)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${data.filingFrequency === v ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white'}`}>{l}</button>
            ))}
          </div>
          <div>
            {!data.fileable ? 'Whole year: to view and print (no return is filed for a year)'
              : data.due.iff ? `IFF (optional, B2B) by ${dmy(data.due.gstr1)} · tax by PMT-06 by ${dmy(data.due.pmt06)} · no 3B this month`
                : `GSTR-1 by ${dmy(data.due.gstr1)} · GSTR-3B by ${dmy(data.due.gstr3b)}`}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ReturnCard
          name="GSTR-1" what="Sales: invoice-wise for B2B, summary for B2C, HSN, documents"
          due={data.due.gstr1} filing={g1.filing} today={data.today} problems={g1.errors}
          accent={{ border: 'border-indigo-100', bar: 'bg-gradient-to-r from-indigo-500 to-sky-400' }}
          onOpen={() => go('gstr1')}
          lines={[
            ['Invoices', `${g1.totals.invoices} (${g1.totals.cancelled} cancelled)`],
            ['B2B invoices', g1.totals.b2b.count],
            ['Credit notes', g1.totals.cdnr.count + g1.totals.cdnur.count],
            ['Taxable value', inr(g1.totals.net.txval)],
            ['Tax', inr(g1.totals.net.iamt + g1.totals.net.camt + g1.totals.net.samt), true],
          ]}
        />
        <ReturnCard
          name="GSTR-3B" what="Summary return: tax on sales, input credit, tax paid"
          due={data.due.gstr3b} filing={g3.filing} today={data.today} problems={0}
          accent={{ border: 'border-violet-100', bar: 'bg-gradient-to-r from-violet-500 to-fuchsia-400' }}
          onOpen={() => go('gstr3b')}
          lines={[
            ['Output tax', inr(sum3(g3.liability))],
            ['Input credit (from SACONE bills)', inr(sum3(g3.itc))],
            ['Credit carried forward', inr(sum3(g3.closingCredit))],
            ['Pay in cash', inr(sum3(g3.cash)), true],
          ]}
        />
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {[
          ['1', 'Check & fix', 'Open GSTR-1, clear the red checks (wrong GSTIN, missing HSN) in Customers / Products, refresh.'],
          ['2', 'Upload GSTR-1', 'Download the JSON → portal: Returns → GSTR-1 → Prepare offline → Upload → Submit → File with DSC / EVC. Then mark filed with the ARN.'],
          ['3', 'Match 2B, file 3B', 'After the 14th, upload GSTR-2B to match purchases. Check 3B against the portal, pay the cash challan (PMT-06), file, mark filed.'],
        ].map(([n, t, d]) => (
          <div key={n} className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">{n}</span>
            <div><div className="font-semibold text-slate-900">{t}</div><p className="mt-0.5 text-xs leading-relaxed text-slate-500">{d}</p></div>
          </div>
        ))}
      </div>

      <SectionCard title="Filing history" subtitle="Returns marked filed in SACONE.">
        <Table rows={data.filings} empty="No returns marked filed yet" columns={[
          { h: 'Period', f: (r) => r.period },
          { h: 'Return', f: (r) => (r.returnType === 'GSTR1' ? 'GSTR-1' : 'GSTR-3B') },
          { h: 'Status', f: (r) => (r.status === 'filed' ? <Pill tone="green">Filed</Pill> : <Pill>Draft</Pill>) },
          { h: 'Filed on', f: (r) => dmy(r.filedOn) },
          { h: 'ARN', mono: true, f: (r) => r.arn || '—' },
        ]} />
      </SectionCard>
    </div>
  );
}
