'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/api';
import { Alert } from '../ui';

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dmy = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** The month being filed: last month (returns are filed in the month after). */
export function defaultPeriod() {
  const [y, m] = istToday().split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

const MONTHS = [['04', 'Apr'], ['05', 'May'], ['06', 'Jun'], ['07', 'Jul'], ['08', 'Aug'], ['09', 'Sep'], ['10', 'Oct'], ['11', 'Nov'], ['12', 'Dec'], ['01', 'Jan'], ['02', 'Feb'], ['03', 'Mar']];
/** Financial year (start year) a period belongs to. */
export function fyOf(period) {
  if (/-(Q[1-4]|FY)$/.test(period)) return Number(period.slice(0, 4));
  const [y, m] = period.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}
export const periodKind = (period) => (/-FY$/.test(period) ? 'year' : /-Q[1-4]$/.test(period) ? 'quarter' : 'month');

/** Idea+-style period choice: financial year, then a month, a quarter (Q1 = Apr–Jun) or the whole year. */
export function PeriodPicker({ value, onChange }) {
  const fy = fyOf(value);
  const thisFy = fyOf(istToday().slice(0, 7));
  const chip = (id, label, title) => {
    const on = value === id;
    return (
      <button key={id} type="button" title={title} onClick={() => onChange(id)}
        className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${on ? 'bg-slate-900 text-white shadow' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 hover:ring-slate-300'}`}>
        {label}
      </button>
    );
  };
  const setFy = (y) => {
    const k = periodKind(value);
    if (k === 'year') onChange(`${y}-FY`);
    else if (k === 'quarter') onChange(`${y}${value.slice(4)}`);
    else { const mm = value.slice(5, 7); onChange(`${Number(mm) >= 4 ? y : y + 1}-${mm}`); }
  };
  return (
    <div className="no-print flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-2 shadow-sm">
      <div className="flex items-center gap-1 rounded-xl bg-white px-1 py-0.5 ring-1 ring-slate-200">
        <button type="button" className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" onClick={() => setFy(fy - 1)} aria-label="Previous year">‹</button>
        <span className="px-1 text-sm font-bold tabular-nums text-slate-800">FY {fy}-{String(fy + 1).slice(2)}</span>
        <button type="button" className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30" disabled={fy >= thisFy} onClick={() => setFy(fy + 1)} aria-label="Next year">›</button>
      </div>
      <div className="flex flex-wrap gap-1">{MONTHS.map(([mm, l]) => chip(`${Number(mm) >= 4 ? fy : fy + 1}-${mm}`, l))}</div>
      <span className="mx-0.5 hidden h-6 w-px bg-slate-200 sm:block" />
      <div className="flex flex-wrap gap-1">
        {chip(`${fy}-Q1`, 'Q1', 'Apr–Jun')}{chip(`${fy}-Q2`, 'Q2', 'Jul–Sep')}{chip(`${fy}-Q3`, 'Q3', 'Oct–Dec')}{chip(`${fy}-Q4`, 'Q4', 'Jan–Mar')}
        {chip(`${fy}-FY`, 'Yearly', 'Whole financial year (to view)')}
      </div>
    </div>
  );
}

/** Links to the GST portal (it asks you to sign in). */
export const PORTAL = {
  returns: 'https://return.gst.gov.in/returns/auth/dashboard',
  challan: 'https://payment.gst.gov.in/payment/',
  searchGstin: 'https://services.gst.gov.in/services/searchtp',
};
export function PortalLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="no-print inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50">
      {children} <span className="text-slate-400">↗</span>
    </a>
  );
}
export function PrintButton() {
  return <button type="button" className="btn-secondary no-print" onClick={() => window.print()} title="Print, or choose “Save as PDF” in the print window">🖨 Print / PDF</button>;
}

export function saveJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

/** rows: array of objects; columns: [[header, row => value]] */
export function saveCsv(rows, columns, filename) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [columns.map(([h]) => cell(h)).join(','), ...rows.map((r) => columns.map(([, f]) => cell(f(r))).join(','))].join('\r\n');
  const blob = new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

const LEVEL = {
  error: { box: 'border-rose-200 bg-rose-50', dot: 'bg-rose-500', text: 'text-rose-800', label: 'Fix before upload' },
  warning: { box: 'border-amber-200 bg-amber-50', dot: 'bg-amber-500', text: 'text-amber-800', label: 'Check' },
  info: { box: 'border-sky-200 bg-sky-50', dot: 'bg-sky-500', text: 'text-sky-800', label: 'Note' },
};

export function Warnings({ items }) {
  const [open, setOpen] = useState(false);
  if (!items?.length) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <span className="text-base">✓</span> No problems found: the bills are ready for the portal.
      </div>
    );
  }
  const shown = open ? items : items.slice(0, 6);
  return (
    <div className="space-y-2">
      {shown.map((w, i) => {
        const s = LEVEL[w.level] || LEVEL.warning;
        return (
          <div key={i} className={`flex items-start gap-3 rounded-xl border px-3 py-2 text-sm ${s.box}`}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${s.dot}`} />
            <div className={`min-w-0 flex-1 ${s.text}`}>
              <span className="mr-2 text-[10px] font-bold uppercase tracking-wider opacity-70">{s.label}</span>{w.message}
            </div>
          </div>
        );
      })}
      {items.length > 6 ? (
        <button type="button" className="text-xs font-semibold text-indigo-600 hover:underline" onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      ) : null}
    </div>
  );
}

export function Pill({ tone = 'slate', children }) {
  const t = {
    green: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
    amber: 'bg-amber-100 text-amber-800 ring-amber-200',
    red: 'bg-rose-100 text-rose-800 ring-rose-200',
    slate: 'bg-slate-100 text-slate-700 ring-slate-200',
    indigo: 'bg-indigo-100 text-indigo-800 ring-indigo-200',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${t}`}>{children}</span>;
}

export function FilingStatus({ filing, due, today }) {
  if (filing?.status === 'filed') {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <Pill tone="green">✓ Filed {dmy(filing.filedOn)}</Pill>
        {filing.arn ? <span className="font-mono text-[11px] text-slate-500">ARN {filing.arn}</span> : null}
        {filing.changedSinceFiling ? <Pill tone="red">Bills changed after filing</Pill> : null}
      </span>
    );
  }
  if (!due) return <Pill>Not a return period</Pill>;
  const late = today && today > due;
  return <Pill tone={late ? 'red' : 'amber'}>{late ? `Overdue (due ${dmy(due)})` : `Due ${dmy(due)}`}</Pill>;
}

/** Mark the month's return filed (date + ARN) or undo; 3B also takes the credit brought forward and the cash paid. */
export function FilingBox({ type, period, filing, canEdit, onSaved, extra, extraValue, fileable = true }) {
  const [filedOn, setFiledOn] = useState(filing?.filedOn || istToday());
  const [arn, setArn] = useState(filing?.arn || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (status) => {
    setBusy(true); setError('');
    try {
      await apiRequest(`/api/gst/filings/${type}/${period}`, { method: 'PUT', body: JSON.stringify({ status, filedOn, arn, ...(extraValue || {}) }) });
      onSaved?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  if (!canEdit || !fileable) return null;
  const filed = filing?.status === 'filed';
  return (
    <div className="no-print rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="text-sm font-bold text-slate-800">After filing on the GST portal</div>
        {filed ? <Pill tone="green">✓ Marked filed</Pill> : null}
      </div>
      <Alert message={error} />
      {extra}
      <div className="grid gap-3 sm:grid-cols-[160px_1fr_auto] sm:items-end">
        <label className="block text-sm"><span className="label">Filed on</span>
          <input type="date" className="input-field" value={filedOn} max={istToday()} onChange={(e) => setFiledOn(e.target.value)} />
        </label>
        <label className="block text-sm"><span className="label">ARN (acknowledgement no.)</span>
          <input className="input-field font-mono uppercase" value={arn} maxLength={20} placeholder="AA0312260012345" onChange={(e) => setArn(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => save('filed')}>{filed ? 'Update' : 'Mark filed'}</button>
          {filed ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => save('draft')}>Undo</button> : null}
        </div>
      </div>
    </div>
  );
}

export function Table({ columns, rows, empty = 'Nothing this month', foot }) {
  if (!rows?.length) return <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">{empty}</div>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
          <tr>{columns.map((c) => <th key={c.h} className={`whitespace-nowrap px-3 py-2 font-semibold ${c.r ? 'text-right' : 'text-left'}`}>{c.h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, i) => (
            <tr key={i} className="hover:bg-slate-50/60">
              {columns.map((c) => <td key={c.h} className={`whitespace-nowrap px-3 py-2 ${c.r ? 'text-right tabular-nums' : ''} ${c.mono ? 'font-mono text-xs' : ''}`}>{c.f(row)}</td>)}
            </tr>
          ))}
        </tbody>
        {foot ? (
          <tfoot className="bg-slate-50 font-semibold">
            <tr>{columns.map((c, i) => <td key={c.h} className={`whitespace-nowrap px-3 py-2 ${c.r ? 'text-right tabular-nums' : ''}`}>{i === 0 ? 'Total' : foot[c.h] ?? ''}</td>)}</tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
