'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '../../../../lib/api';
import { useAuth } from '../../../../lib/auth-context';
import { useLiveRefresh } from '../../../../lib/live';
import { money } from '../../../../lib/bill-document';
import { downloadPayslip, payslipPath, printPayslip } from '../../../../lib/payslip';
import PageHeader, { Alert, LoadingState } from '../../../../components/ui';
import { EmptyPanel, ModuleTabs, SectionCard, StatCard, StatusPill } from '../../../../components/module-ui';
import {
  MonthPicker, STATUS, WEEKDAYS, hours, istMonth, monthLabel, time12,
} from '../../../../components/attendance/attendance-shared';

/**
 * My Work: the signed-in person's own profile, attendance, leave, advances and payslips
 * (all from /api/me, which only ever answers for the signed-in user).
 */

const istDay = (plus = 0) => new Date(Date.now() + 330 * 60000 + plus * 86400000).toISOString().slice(0, 10);
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const LEAVE_STATUS = {
  pending: 'bg-amber-100 text-amber-800', approved: 'bg-emerald-100 text-emerald-800', rejected: 'bg-rose-100 text-rose-700', cancelled: 'bg-slate-100 text-slate-500',
};

function Overview({ profile }) {
  const e = profile.employee;
  return (
    <div className="space-y-4">
      {!e && <Alert type="info" message="You do not have an employee profile yet, so there is no salary or payslip to show. Ask HR to add you in Employees & Payroll. Attendance and leave still work." />}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Advance to be recovered" value={money(profile.advanceBalance)} tone={profile.advanceBalance ? 'warning' : 'default'} />
        <StatCard label="Leave waiting for approval" value={profile.pendingLeave} />
        <StatCard label="Firm" value={profile.firm?.name || '—'} compact />
      </div>
      {e && (
        <SectionCard title={`${profile.user.fullName} · ${e.code}`} subtitle={[e.designation, e.department].filter(Boolean).join(' · ')}>
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            {[
              ['Joined', fmtDate(e.joiningDate)],
              ['Pay', `${money(e.salary)} ${e.payType === 'monthly' ? 'per month' : 'per day'}`],
              ['Overtime', e.overtimeRate ? `${money(e.overtimeRate)} per hour` : '—'],
              ['Paid to', e.accountNumber ? `${e.bankName || 'Bank'} ${e.accountNumber}${e.ifsc ? ` · ${e.ifsc}` : ''}` : e.upiId ? `UPI ${e.upiId}` : '—'],
              ['Phone', e.phone || '—'],
              ['Login', profile.user.email],
            ].map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">{k}</dt><dd className="font-medium text-slate-800">{v}</dd></div>)}
          </dl>
          <p className="mt-4 text-xs text-slate-500">Something wrong here? Ask HR to correct it.</p>
        </SectionCard>
      )}
    </div>
  );
}

function Attendance() {
  const [month, setMonth] = useState(istMonth());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => apiRequest(`/api/me/attendance?month=${month}`).then(setData).catch((e) => setError(e.message)), [month]);
  useEffect(() => { setData(null); load(); }, [load]);
  if (!data) return error ? <Alert message={error} /> : <LoadingState />;
  const byDate = new Map(data.records.map((r) => [r.date, r]));
  const [y, m] = month.split('-').map(Number);
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(firstDow).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const t = data.totals;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
      <SectionCard title="My month" action={<MonthPicker month={month} onChange={setMonth} />}>
        <div className="grid grid-cols-7 gap-1.5 text-center">
          {WEEKDAYS.map((d) => <div key={d} className="pb-1 text-xs font-medium text-slate-400">{d}</div>)}
          {cells.map((date, i) => {
            if (!date) return <div key={`b${i}`} />;
            const r = byDate.get(date);
            const off = data.settings.weekOff.includes(new Date(`${date}T00:00:00Z`).getUTCDay());
            const unpaid = r?.status === 'leave' && r.paidLeave === false;
            return (
              <div key={date} title={r ? `${STATUS[r.status].label}${unpaid ? ' (unpaid)' : ''}${r.inTime ? ` · ${time12(r.inTime)}–${time12(r.outTime)}` : ''}` : ''}
                className={`flex aspect-square flex-col items-center justify-center rounded-xl text-sm ${r ? (unpaid ? 'bg-rose-300 text-white' : STATUS[r.status].cell) : off ? 'bg-slate-100 text-slate-400' : date > data.date ? 'text-slate-300' : 'bg-white text-slate-500 ring-1 ring-slate-200'} ${date === data.date ? 'ring-2 ring-brand-500' : ''}`}>
                <span className="font-semibold">{Number(date.slice(8))}</span>
                {r && <span className="text-[10px] opacity-90">{r.inTime ? time12(r.inTime).replace(' ', '') : unpaid ? 'LWP' : STATUS[r.status].short}</span>}
              </div>
            );
          })}
        </div>
      </SectionCard>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 text-center text-sm">
          {[['Present', t.present], ['Half days', t.half_day], ['Leave', t.leave], ['Unpaid leave', t.unpaid_leave], ['Absent', t.absent], ['Late', t.late], ['Hours', hours(t.minutes)]].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-white p-2 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{label}</div><div className="font-semibold">{value}</div></div>
          ))}
        </div>
        <p className="text-xs text-slate-500">Check in and out with the button at the top of the ERP, from SAC-POS, or from the SACONE Staff app. <Link href="/business/attendance" className="font-medium text-brand-600">Open Attendance</Link></p>
      </div>
    </div>
  );
}

function Leave() {
  const { checkPermission } = useAuth();
  const canApply = checkPermission('hr.self.create');
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ leaveTypeId: '', fromDate: istDay(1), toDate: istDay(1), reason: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => apiRequest('/api/me/leave').then((d) => {
    setData(d);
    setForm((f) => (f.leaveTypeId ? f : { ...f, leaveTypeId: d.leaveTypes[0]?.id || '' }));
  }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, { tables: ['leave_requests'] });

  const apply = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const r = await apiRequest('/api/me/leave', { method: 'POST', body: JSON.stringify(form) });
      setMessage(`Applied for ${r.days} day(s) of ${r.leaveType}. Your manager will approve or reject it.`);
      setForm({ ...form, reason: '' });
      load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const withdraw = async (r) => {
    if (!window.confirm('Withdraw this leave request?')) return;
    try { await apiRequest(`/api/me/leave/${r.id}/cancel`, { method: 'POST' }); load(); } catch (err) { setError(err.message); }
  };

  if (!data) return error ? <Alert message={error} /> : <LoadingState />;
  return (
    <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
      {canApply && (
        <SectionCard title="Apply for leave">
          <form onSubmit={apply} className="space-y-3">
            <Alert message={error} />
            <Alert type="success" message={message} />
            <label className="block text-sm"><span className="label">Leave type</span>
              <select className="input-field" required value={form.leaveTypeId} onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })}>
                {data.leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isPaid ? '' : ' (unpaid)'}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm"><span className="label">From</span><input type="date" className="input-field" required value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value, toDate: e.target.value > form.toDate ? e.target.value : form.toDate })} /></label>
              <label className="block text-sm"><span className="label">To</span><input type="date" className="input-field" required min={form.fromDate} value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} /></label>
            </div>
            <label className="block text-sm"><span className="label">Reason</span><textarea rows={2} className="input-field" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
            <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? 'Sending…' : 'Apply'}</button>
            <p className="text-xs text-slate-500">Weekly offs inside the dates are not counted.</p>
          </form>
        </SectionCard>
      )}
      <SectionCard title="My leave requests" noPadding>
        {!data.requests.length ? <div className="p-6"><EmptyPanel title="No leave requests yet" /></div> : (
          <ul className="divide-y divide-slate-100">
            {data.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{r.leaveType} · {r.days} day{r.days === 1 ? '' : 's'} {!r.isPaid && <span className="text-xs text-rose-600">(unpaid)</span>}</div>
                  <div className="text-xs text-slate-500">{fmtDate(r.fromDate)}{r.toDate !== r.fromDate ? ` – ${fmtDate(r.toDate)}` : ''}{r.reason ? ` · ${r.reason}` : ''}</div>
                  {r.decisionNote && <div className="text-xs text-slate-500">Note: {r.decisionNote}</div>}
                </div>
                <StatusPill status={r.status} map={LEAVE_STATUS} />
                {r.status === 'pending' && canApply && <button type="button" className="text-xs font-medium text-rose-700" onClick={() => withdraw(r)}>Withdraw</button>}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

function Advances() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { apiRequest('/api/me/advances').then(setData).catch((e) => setError(e.message)); }, []);
  if (!data) return error ? <Alert message={error} /> : <LoadingState />;
  return (
    <div className="space-y-4">
      <StatCard label="Still to be recovered from my pay" value={money(data.balance)} tone={data.balance ? 'warning' : 'default'} />
      {!data.advances.length ? <EmptyPanel title="No salary advances" /> : data.advances.map((a) => (
        <SectionCard key={a.id} title={`${a.advanceNumber} · ${money(a.amount)}`} subtitle={`${fmtDate(a.givenDate)}${a.reason ? ` · ${a.reason}` : ''}`}
          action={<StatusPill status={a.status === 'closed' ? 'recovered' : a.status} map={{ open: 'bg-amber-100 text-amber-800', recovered: 'bg-emerald-100 text-emerald-800' }} />}>
          <div className="flex flex-wrap gap-6 text-sm">
            <div><div className="text-xs text-slate-500">Recovered</div><div className="font-semibold">{money(a.recoveredAmount)}</div></div>
            <div><div className="text-xs text-slate-500">Balance</div><div className="font-semibold">{money(a.balance)}</div></div>
            <div><div className="text-xs text-slate-500">Per month</div><div className="font-semibold">{a.installment ? money(a.installment) : 'All from next pay'}</div></div>
          </div>
          {a.recoveries.length > 0 && <div className="mt-3 text-xs text-slate-500">From pay: {a.recoveries.map((r) => `${monthLabel(r.month)} ${money(r.amount)}`).join(' · ')}</div>}
        </SectionCard>
      ))}
    </div>
  );
}

function Payslips() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { apiRequest('/api/me/payslips').then(setRows).catch((e) => setError(e.message)); }, []);
  const get = async (line, kind) => {
    setBusy(line.id + kind);
    setError('');
    try {
      if (kind === 'print') await printPayslip(payslipPath.self(line.id));
      else await downloadPayslip(payslipPath.self(line.id), line);
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  };
  if (!rows) return error ? <Alert message={error} /> : <LoadingState />;
  return (
    <div className="space-y-4">
      <Alert message={error} />
      {!rows.length ? <EmptyPanel title="No payslips yet" description="A payslip appears here once that month's payroll is approved." /> : (
        <SectionCard noPadding>
          <ul className="divide-y divide-slate-100">
            {rows.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{monthLabel(l.month)}</div>
                  <div className="text-xs text-slate-500">{l.paidDays} paid days · gross {money(l.grossPay)}{l.advanceRecovery ? ` · advance ${money(l.advanceRecovery)}` : ''} · {l.runStatus === 'paid' ? `paid ${fmtDate(l.paymentDate)}` : 'payment pending'}</div>
                </div>
                <div className="text-right"><div className="text-xs text-slate-500">Net pay</div><div className="text-base font-bold tabular-nums">{money(l.netPay)}</div></div>
                <button type="button" className="btn-secondary !min-h-0 !py-1.5 text-xs" disabled={!!busy} onClick={() => get(l, 'pdf')}>{busy === `${l.id}pdf` ? '…' : '⬇ PDF'}</button>
                <button type="button" className="btn-secondary !min-h-0 !py-1.5 text-xs" disabled={!!busy} onClick={() => get(l, 'print')}>Print</button>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}

export default function MyWorkPage() {
  const { checkPermission } = useAuth();
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { apiRequest('/api/me/profile').then(setProfile).catch((e) => setError(e.message)); }, []);
  const tabs = [
    { id: 'overview', label: 'Overview' },
    checkPermission('attendance.self.view') && { id: 'attendance', label: 'Attendance' },
    { id: 'leave', label: 'Leave', badge: profile?.pendingLeave },
    { id: 'advances', label: 'Advances' },
    { id: 'payslips', label: 'Payslips' },
  ].filter(Boolean);
  const [tab, setTab] = useState('overview');

  if (!checkPermission('hr.self.view')) return <Alert message="My Work is not part of your role." />;
  return (
    <>
      <PageHeader title="My Work" description="Your own attendance, leave, salary advances and payslips. Only you (and HR) can see these." />
      <div className="mb-5"><ModuleTabs active={tab} onChange={setTab} tabs={tabs} /></div>
      <Alert message={error} />
      {tab === 'overview' && (profile ? <Overview profile={profile} /> : !error && <LoadingState />)}
      {tab === 'attendance' && <Attendance />}
      {tab === 'leave' && <Leave />}
      {tab === 'advances' && <Advances />}
      {tab === 'payslips' && <Payslips />}
    </>
  );
}
