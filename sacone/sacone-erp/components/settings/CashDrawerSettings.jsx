'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useLiveRefresh } from '../../lib/live';
import { Alert, LoadingState } from '../ui';
import { SectionCard } from '../module-ui';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const notesText = (notes) => Object.entries(notes || {})
  .filter(([, n]) => n)
  .sort((a, b) => Number(b[0]) - Number(a[0]))
  .map(([d, n]) => `₹${d}×${n}`)
  .join(', ');
const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const REASON = { sale: 'Cash bill', manual: 'Opened by hand', test: 'Test from ERP' };

/**
 * Settings → Cash drawer: the receipt printer (on the SACONE PC) the drawer's RJ11 cable is in,
 * opening it for cash bills, counting notes at checkout, and the day's drawer log.
 */
export default function CashDrawerSettings() {
  const { checkPermission } = useAuth();
  const canEdit = checkPermission('pos.devices.edit');
  const [cfg, setCfg] = useState(null);
  const [printers, setPrinters] = useState(null);
  const [printerError, setPrinterError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [date, setDate] = useState(todayIst());
  const [log, setLog] = useState(null);

  useEffect(() => {
    apiRequest('/api/pos-devices/cash-drawer').then(setCfg).catch((e) => setError(e.message));
    apiRequest('/api/pos-devices/cash-drawer/printers')
      .then((r) => { setPrinters(r.printers || []); setPrinterError(r.error || ''); })
      .catch((e) => { setPrinters([]); setPrinterError(e.message); });
  }, []);

  const loadLog = useCallback(() => {
    apiRequest(`/api/pos-devices/cash-drawer/log?date=${date}`).then(setLog).catch(() => {});
  }, [date]);
  useEffect(() => { loadLog(); }, [loadLog]);
  useLiveRefresh(loadLog, { tables: ['cash_drawer_log'] });

  const save = async (patch = {}) => {
    setBusy('save'); setError(''); setMessage('');
    try {
      const next = await apiRequest('/api/pos-devices/cash-drawer', { method: 'PUT', body: JSON.stringify({ ...cfg, ...patch }) });
      setCfg(next);
      setMessage(next.printer ? `Saved. The drawer opens through “${next.printer}”.` : 'Saved. No cash drawer is set up.');
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  };
  const test = async () => {
    setBusy('test'); setError(''); setMessage('');
    try {
      await apiRequest('/api/pos-devices/cash-drawer/test', { method: 'POST' });
      setMessage('The drawer should have opened.');
    } catch (e) { setError(e.message); } finally { setBusy(''); loadLog(); }
  };

  if (!cfg) return error ? <Alert message={error} /> : <LoadingState rows={3} />;
  const set = (k) => (e) => setCfg((c) => ({ ...c, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const known = (printers || []).some((p) => p.name === cfg.printer);

  return (
    <div className="space-y-4">
      <Alert type="error" message={error} />
      <Alert type="success" message={message} />

      <SectionCard title="🗄️ Cash drawer" subtitle="The drawer's RJ11 cable goes into the receipt printer's DK / drawer port; the printer is plugged into this SACONE PC by USB.">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm"><span className="label">Receipt printer the drawer is plugged into</span>
            <select className="input-field" value={cfg.printer} onChange={set('printer')} disabled={!canEdit}>
              <option value="">No cash drawer</option>
              {cfg.printer && !known ? <option value={cfg.printer}>{cfg.printer} (not found on this PC)</option> : null}
              {(printers || []).map((p) => <option key={p.name} value={p.name}>{p.name}{p.port && p.port.length <= 12 ? ` · ${p.port}` : ''}</option>)}
            </select>
            {printers === null ? <span className="mt-1 block text-xs text-slate-500">Looking for printers…</span> : null}
            {printerError ? <span className="mt-1 block text-xs text-amber-700">{printerError}</span> : null}
          </label>
          <label className="block text-sm"><span className="label">Drawer pin</span>
            <select className="input-field" value={cfg.pin} onChange={set('pin')} disabled={!canEdit}>
              <option value="2">Pin 2 (most drawers)</option>
              <option value="5">Pin 5</option>
              <option value="both">Both (if pin 2 does not open it)</option>
            </select>
          </label>
        </div>
        <div className="mt-4 space-y-2 text-sm">
          <label className="flex items-center gap-3">
            <input type="checkbox" className="h-4 w-4" checked={cfg.autoOpen} onChange={set('autoOpen')} disabled={!canEdit} />
            <span>Open the drawer automatically when a SAC-POS bill is paid in cash (fully or partly)</span>
          </label>
          <label className="flex items-center gap-3">
            <input type="checkbox" className="h-4 w-4" checked={cfg.countNotes} onChange={set('countNotes')} disabled={!canEdit} />
            <span>Count notes at checkout for cash bills (notes received and change given are recorded below)</span>
          </label>
        </div>
        {canEdit ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn-secondary" disabled={Boolean(busy) || !cfg.printer} onClick={test}>{busy === 'test' ? 'Opening…' : 'Open drawer now (test)'}</button>
          </div>
        ) : null}
        <p className="mt-3 text-xs text-slate-500">
          Save first, then test. If the drawer does not open: check the printer is on and has paper, try “Both” pins, and make sure the
          RJ11 cable is in the printer’s drawer port (not a phone socket). Phones and the web POS pick up these settings when they next connect.
          {cfg.serverOs && cfg.serverOs !== 'win32' ? ' This SACONE server is not running on Windows, so it cannot reach a USB printer.' : ''}
        </p>
      </SectionCard>

      <SectionCard
        title="Drawer log"
        subtitle="Every opening, with the cash and notes counted on that bill"
        action={<input type="date" className="input-field !w-auto" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value || todayIst())} />}
      >
        {!log ? <LoadingState rows={2} /> : (
          <>
            <div className="mb-3 grid gap-2 text-sm sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">Cash bills</div><div className="font-semibold">{inr(log.totals.cashSales)}</div></div>
              <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">Openings</div><div className="font-semibold">{log.totals.openings}</div></div>
              <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">Opened by hand</div><div className="font-semibold">{log.totals.manual}</div></div>
              <div className={`rounded-lg px-3 py-2 ${log.totals.failed ? 'bg-red-50' : 'bg-slate-50'}`}><div className="text-xs text-slate-500">Did not open</div><div className="font-semibold">{log.totals.failed}</div></div>
            </div>
            {notesText(log.totals.notes) ? (
              <p className="mb-3 text-sm text-slate-700"><span className="font-medium">Notes in the drawer from bills</span> (received − change): {notesText(log.totals.notes)}</p>
            ) : null}
            {log.rows.length === 0 ? <p className="text-sm text-slate-500">No drawer openings on this day.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Time</th><th className="py-2 pr-3">What</th><th className="py-2 pr-3">Bill</th>
                    <th className="py-2 pr-3 text-right">Cash</th><th className="py-2 pr-3">Notes received</th><th className="py-2 pr-3">Change</th>
                    <th className="py-2 pr-3">By</th><th className="py-2">Result</th>
                  </tr></thead>
                  <tbody>
                    {log.rows.map((r) => (
                      <tr key={r.id} className="border-t border-slate-100 align-top">
                        <td className="py-2 pr-3 whitespace-nowrap">{time(r.openedAt)}</td>
                        <td className="py-2 pr-3">{REASON[r.reason] || r.reason}</td>
                        <td className="py-2 pr-3">{r.billRef || '—'}</td>
                        <td className="py-2 pr-3 text-right">{r.reason === 'sale' ? inr(r.cashAmount) : '—'}</td>
                        <td className="py-2 pr-3">{notesText(r.notesReceived) || (r.tendered ? inr(r.tendered) : '—')}</td>
                        <td className="py-2 pr-3">{notesText(r.notesChange) || (r.change ? inr(r.change) : '—')}</td>
                        <td className="py-2 pr-3">{[r.userName, r.deviceName].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="py-2">{r.ok ? <span className="text-emerald-700">Opened</span> : <span className="text-red-700" title={r.error || ''}>Did not open{r.error ? `: ${r.error}` : ''}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </SectionCard>
    </div>
  );
}
