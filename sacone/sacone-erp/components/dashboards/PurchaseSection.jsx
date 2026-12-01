'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import { useLiveRefresh } from '../../lib/live';
import { Alert } from '../ui';
import {
  ChartCard, ChartTooltip, Empty, Kpi, inr, inr2, inrShort, qtyFmt,
} from './DashboardKit';

const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—');
const label = (key, bucket) => (bucket === 'month'
  ? new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  : new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }));

/**
 * Purchase half of the Sales & Purchase dashboard, for the same dates as the sales half.
 * `sales` (the sales dashboard data, when the user may see sales) adds the sales-vs-purchases
 * trend and GST payable (GST collected less input GST).
 */
export default function PurchaseSection({ range, sales = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ dateFrom: range.from, dateTo: range.to });
      setData(await apiRequest(`/api/dashboards/purchases?${q}`));
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, [range.from, range.to]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(() => load(), { tables: ['supplier_bills', 'purchase_returns', 'purchase_orders', 'supplier_payments'] });

  if (error) return <Alert message={error} />;
  if (!data) return <div className="h-28 animate-pulse rounded-2xl bg-slate-100" />;

  const k = data.kpis;
  const c = k.changes || {};
  const gstPayable = sales ? Math.round((Number(sales.kpis.gst) - Number(k.inputGst)) * 100) / 100 : null;
  const salesByKey = Object.fromEntries((sales?.trend || []).map((t) => [t.key, t.sales]));
  const trend = data.trend.map((t) => ({ label: label(t.key, data.range.bucket), purchases: t.purchases, sales: salesByKey[t.key] || 0 }));
  const hasTrend = trend.some((t) => t.purchases > 0 || t.sales > 0);

  return (
    <div className="space-y-4" data-testid="purchase-dashboard">
      <div className="flex items-center gap-2 pt-2">
        <span className="text-lg" aria-hidden>📦</span>
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">Purchases</h2>
        <span className="h-px flex-1 bg-slate-200" />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="col-span-2"><Kpi label="Net purchases" value={inr(k.netPurchases)} change={c.netPurchases} goodWhenUp={false} sub={`${qtyFmt(k.bills)} bill${k.bills === 1 ? '' : 's'} from ${k.suppliers} supplier${k.suppliers === 1 ? '' : 's'}`} tone="amber" icon="📦" /></div>
        <Kpi label="Input GST" value={inr(k.inputGst)} change={c.inputGst} sub={`on ${inrShort(k.taxable)} taxable`} tone="teal" icon="%" />
        {gstPayable !== null
          ? <Kpi label="GST payable (est.)" value={inr(gstPayable)} sub="GST collected − input GST" tone={gstPayable > 0 ? 'rose' : 'emerald'} icon="🏛" />
          : <Kpi label="Debit notes" value={inr(k.debitNotes)} sub={`${k.debitNoteCount} note${k.debitNoteCount === 1 ? '' : 's'}`} tone="rose" icon="↩" />}
        <Kpi label="Owed to suppliers" value={inr(k.payable)} sub="balance today" tone="rose" icon="⏳" />
        <Kpi label="Unpaid bills" value={qtyFmt(k.pendingBills)} sub={k.overdueBills ? `${k.overdueBills} past due date` : 'none past due'} tone="amber" icon="🧾" />
        <Kpi label="Open purchase orders" value={qtyFmt(k.openOrders)} sub="draft, sent or part received" tone="sky" icon="📝" />
        {gstPayable !== null
          ? <Kpi label="Debit notes" value={inr(k.debitNotes)} change={c.debitNotes} sub={`${k.debitNoteCount} note${k.debitNoteCount === 1 ? '' : 's'}`} tone="slate" icon="↩" />
          : <Kpi label="Bills" value={qtyFmt(k.bills)} change={c.bills} tone="slate" icon="🧾" />}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard className="lg:col-span-2" title={sales ? 'Sales vs purchases' : 'Purchase trend'} subtitle={`${data.range.bucket === 'month' ? 'Monthly' : 'Daily'} totals incl. GST (purchases by bill date)`}>
          <div className="h-72">
            {hasTrend ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={trend} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={12} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} tickFormatter={inrShort} width={56} />
                  <Tooltip content={<ChartTooltip fmt={(v) => inr2(v)} />} cursor={{ fill: '#f1f5f9' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="purchases" name="Purchases" fill="#f59e0b" radius={[6, 6, 0, 0]} maxBarSize={30} />
                  {sales && <Line type="linear" dataKey="sales" name="Sales" stroke="#4f46e5" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />}
                </ComposedChart>
              </ResponsiveContainer>
            ) : <Empty />}
          </div>
        </ChartCard>

        <ChartCard title="Latest purchase bills">
          <ul className="divide-y divide-slate-100">
            {data.recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-mono text-xs font-semibold text-slate-800">{r.number}</span>
                  <span className="block truncate text-xs text-slate-500">{r.supplier} · {day(r.at)}{r.invoice ? ` · inv ${r.invoice}` : ''}</span>
                </span>
                <span className="text-right">
                  <b className="block tabular-nums">{inr(r.total)}</b>
                  <span className={`text-[11px] font-semibold ${r.due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{r.due > 0 ? `${inr(r.due)} due` : 'paid'}</span>
                </span>
              </li>
            ))}
            {!data.recent.length && <Empty text="No purchase bills yet" />}
          </ul>
        </ChartCard>
      </div>

      <ChartCard title="Purchases by supplier" subtitle="Bills in this period (incl. GST) and what each supplier is owed today">
        {data.topSuppliers.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate-400">
                <tr><th className="py-2 pr-3">#</th><th className="py-2 pr-3">Supplier</th><th className="py-2 pr-3 text-right">Bills</th><th className="py-2 pr-3 text-right">Purchases</th><th className="py-2 text-right">Owed</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.topSuppliers.map((s, i) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 text-slate-400">{i + 1}</td>
                    <td className="py-2 pr-3"><div className="font-semibold text-slate-900">{s.name}</div>{s.code ? <div className="text-xs text-slate-500">{s.code}</div> : null}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{s.bills}</td>
                    <td className="py-2 pr-3 text-right font-semibold tabular-nums">{inr(s.total)}</td>
                    <td className={`py-2 text-right tabular-nums ${s.payable > 0 ? 'font-semibold text-amber-700' : 'text-slate-400'}`}>{s.payable > 0 ? inr(s.payable) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty text="No purchase bills in this period" />}
      </ChartCard>
    </div>
  );
}
