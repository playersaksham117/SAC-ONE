'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/api';
import { Alert } from '../ui';
import { SectionCard, StatCard } from '../module-ui';
import { Pill, Table, dmy, inr, saveCsv } from './GstShared';

const STATUS = {
  matched: ['green', 'Matched'],
  probable: ['indigo', 'Matched by amount'],
  mismatch: ['amber', 'Tax differs'],
  not_in_books: ['red', 'Not in SACONE'],
  not_in_2b: ['red', 'Not in 2B'],
};

/** GSTR-2B (downloaded from the portal as JSON) against the supplier bills in SACONE. */
export default function Gstr2bMatch({ period }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');

  const upload = async (file) => {
    if (!file) return;
    setBusy(true); setError(''); setResult(null);
    try {
      const data = JSON.parse(await file.text());
      setResult(await apiRequest('/api/gst/gstr2b/match', { method: 'POST', body: JSON.stringify({ period, data }) }));
    } catch (e) {
      setError(e instanceof SyntaxError ? 'This file is not JSON. On the portal choose GSTR-2B → Download → JSON (not Excel).' : e.message);
    } finally { setBusy(false); }
  };

  const rows = result ? result.rows.filter((r) => filter === 'all' || (filter === 'problems' ? r.status !== 'matched' : r.status === filter)) : [];
  const s = result?.summary;

  return (
    <div className="space-y-4">
      <SectionCard title="Match GSTR-2B with your purchases" subtitle="Input credit can be claimed only for bills your suppliers have reported (they appear in your GSTR-2B).">
        <ol className="mb-4 grid gap-2 text-sm text-slate-600 sm:grid-cols-3">
          <li className="rounded-xl bg-slate-50 px-3 py-2"><b className="text-slate-800">1.</b> GST portal → Returns → Returns dashboard → month → GSTR-2B → <b>Download → JSON</b></li>
          <li className="rounded-xl bg-slate-50 px-3 py-2"><b className="text-slate-800">2.</b> Choose the file here: SACONE matches it with supplier bills (this month and the two before)</li>
          <li className="rounded-xl bg-slate-50 px-3 py-2"><b className="text-slate-800">3.</b> Chase suppliers whose bills are <b>Not in 2B</b>; enter bills that are <b>Not in SACONE</b></li>
        </ol>
        <label className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition ${busy ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'}`}>
          <span className="text-3xl">📥</span>
          <span className="text-sm font-semibold text-slate-700">{busy ? 'Matching…' : 'Choose GSTR-2B JSON file'}</span>
          <span className="text-xs text-slate-400">The file stays on this SACONE server</span>
          <input type="file" accept=".json,application/json" className="hidden" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <div className="mt-3"><Alert message={error} /></div>
      </SectionCard>

      {result ? (
        <>
          {result.file.otherGstin ? <Alert message={`This 2B file is for GSTIN ${result.file.gstin}, not this firm (${result.firm.gstin}). Switch firm or choose the right file.`} /> : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard compact label="Matched" value={s.matched + s.probable} tone="success" />
            <StatCard compact label="Tax differs" value={s.mismatch} tone={s.mismatch ? 'warning' : 'default'} />
            <StatCard compact label="Not in SACONE" value={s.notInBooks} tone={s.notInBooks ? 'danger' : 'default'} />
            <StatCard compact label="Not in 2B" value={s.notIn2b} tone={s.notIn2b ? 'danger' : 'default'} />
            <StatCard compact label="ITC as per 2B" value={inr(s.itc2b)} tone="info" />
          </div>
          <SectionCard
            title={`GSTR-2B ${result.file.period ? `${result.file.period.slice(0, 2)}-${result.file.period.slice(2)}` : ''} · ${result.file.documents} documents`}
            action={<button type="button" className="btn-secondary text-xs" onClick={() => saveCsv(result.rows, [
              ['Status', (r) => STATUS[r.status][1]], ['GSTIN', (r) => r.gstin], ['Supplier', (r) => r.supplierName], ['Invoice', (r) => r.number], ['Date', (r) => r.date],
              ['Value', (r) => r.value], ['Tax (2B)', (r) => r.tax], ['Bill in SACONE', (r) => r.book?.billNumber || ''], ['Tax (SACONE)', (r) => r.book?.tax ?? ''], ['Difference', (r) => r.difference ?? ''],
            ], `GSTR2B_match_${period}.csv`)}>⬇ CSV</button>}
          >
            <div className="mb-3 flex flex-wrap gap-1">
              {[['all', 'All'], ['problems', 'Needs attention'], ['not_in_2b', 'Not in 2B'], ['not_in_books', 'Not in SACONE'], ['mismatch', 'Tax differs']].map(([k, l]) => (
                <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{l}</button>
              ))}
            </div>
            <Table rows={rows} empty="Nothing here" columns={[
              { h: 'Status', f: (r) => <Pill tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Pill> },
              { h: 'Supplier', f: (r) => <span className="block max-w-[200px] truncate" title={r.supplierName}>{r.supplierName}</span> },
              { h: 'GSTIN', mono: true, f: (r) => r.gstin },
              { h: 'Invoice', mono: true, f: (r) => r.number },
              { h: 'Date', f: (r) => dmy(r.date) },
              { h: 'Value', r: true, f: (r) => inr(r.value) },
              { h: 'Tax (2B)', r: true, f: (r) => (r.status === 'not_in_2b' ? '—' : inr(r.tax)) },
              { h: 'SACONE bill', mono: true, f: (r) => r.book?.billNumber || '—' },
              { h: 'Tax (SACONE)', r: true, f: (r) => (r.book ? inr(r.book.tax) : '—') },
              { h: 'Difference', r: true, f: (r) => (r.difference ? <span className="font-semibold text-amber-700">{inr(r.difference)}</span> : '') },
            ]} />
            {result.supplierNotes?.length ? <p className="mt-2 text-xs text-slate-500">{result.supplierNotes.length} credit / debit note(s) from suppliers are in this 2B; credit notes reduce ITC.</p> : null}
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
