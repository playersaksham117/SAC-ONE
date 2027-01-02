'use client';

import { useState } from 'react';
import { books, inr } from '../lib/books';

/** Payment modes in the money-flow views, with their chart colours. */
export const MODES = [
  { key: 'cash', label: 'Cash', color: '#059669' },
  { key: 'upi', label: 'UPI', color: '#7c3aed' },
  { key: 'bank', label: 'Bank', color: '#2563eb' },
  { key: 'credit', label: 'Credit (due)', color: '#d97706' },
];

export const SOURCE_LABELS = {
  'sale|in': 'Sales (POS / invoices)',
  'receipt|in': 'Customer receipts',
  'receipt|out': 'Dues collected (credit cleared)',
  'refund|out': 'Sales-return refunds',
  'supplier|out': 'Supplier payments',
  'commission|out': 'Agent commission paid',
  'transfer|in': 'Transfers in (between accounts)',
  'transfer|out': 'Transfers out (between accounts)',
};

function ago(iso) {
  if (!iso) return 'never';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * When the copy of ERP figures was made, a "Refresh from ERP" button and the firm picker.
 * The owner books keep their own read-only copy of ERP summaries; it refreshes itself every hour.
 */
export function ErpBar({ status, firmId, onFirm, onRefreshed }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = async () => {
    setBusy(true); setError('');
    try { await books.post('/erp/refresh'); onRefreshed?.(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const failed = (status?.firms || []).filter((f) => f.error);
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-3 py-3 sm:py-3">
      {onFirm && (
        <div className="flex items-center gap-2">
          <label htmlFor="erp-firm" className="text-sm font-medium text-slate-700">Firm</label>
          <select id="erp-firm" className="input-field w-auto" value={firmId || 'all'} onChange={(e) => onFirm(e.target.value)}>
            <option value="all">All firms</option>
            {(status?.firms || []).map((f) => <option key={f.firmId} value={f.firmId}>{f.name}</option>)}
          </select>
        </div>
      )}
      <div className="order-last w-full text-xs text-slate-500 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
        ERP figures are a copy made {ago(status?.refreshedAt)}; it refreshes every hour.
        {failed.map((f) => <span key={f.firmId} className="ml-2 text-rose-600">{f.name}: {f.error}</span>)}
        {error && <span className="ml-2 text-rose-600">{error}</span>}
      </div>
      <button type="button" className="btn-secondary" onClick={refresh} disabled={busy}>{busy ? 'Refreshing…' : '↻ Refresh from ERP'}</button>
    </div>
  );
}

/** Money in / out / net per mode. */
export function FlowTable({ flows }) {
  const total = MODES.filter((m) => m.key !== 'credit').reduce((a, m) => ({ in: a.in + flows[m.key].in, out: a.out + flows[m.key].out }), { in: 0, out: 0 });
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
          <th className="py-2 font-medium">Mode</th><th className="py-2 text-right font-medium">In</th>
          <th className="py-2 text-right font-medium">Out</th><th className="py-2 text-right font-medium">Net</th>
        </tr>
      </thead>
      <tbody>
        {MODES.map((m) => {
          const f = flows[m.key];
          return (
            <tr key={m.key} className="border-b border-slate-100">
              <td className="py-2"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: m.color }} />{m.label}</td>
              <td className="py-2 text-right tabular-nums text-emerald-700">{inr(f.in)}</td>
              <td className="py-2 text-right tabular-nums text-rose-700">{inr(f.out)}</td>
              <td className={`py-2 text-right font-medium tabular-nums ${f.net < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{inr(f.net)}</td>
            </tr>
          );
        })}
        <tr className="font-semibold">
          <td className="py-2">Money (cash + UPI + bank)</td>
          <td className="py-2 text-right tabular-nums">{inr(total.in)}</td>
          <td className="py-2 text-right tabular-nums">{inr(total.out)}</td>
          <td className="py-2 text-right tabular-nums">{inr(total.in - total.out)}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function Stat({ label, value, tone = 'text-slate-900', sub, signed }) {
  return (
    <div className="card">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${tone}`}>{signed && value < 0 ? '− ' : ''}{inr(signed ? Math.abs(value) : value)}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/** A CSV file from rows of plain values. */
export function downloadCsv(rows, filename) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
