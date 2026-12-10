'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../../../lib/api';
import { useAuth } from '../../../../lib/auth-context';
import { useLiveRefresh } from '../../../../lib/live';
import { money } from '../../../../lib/bill-document';
import { downloadPayslip, downloadPayslips, payslipPath, printPayslip } from '../../../../lib/payslip';
import PageHeader, { Alert, LoadingState, Modal } from '../../../../components/ui';
import { EmptyPanel, ModuleTabs, SectionCard, StatCard, StatusPill, Toolbar } from '../../../../components/module-ui';
import { MonthPicker, istMonth, monthLabel } from '../../../../components/attendance/attendance-shared';

const istDay = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const days = (n) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(1));
const RUN_STATUS = {
  draft: 'bg-amber-100 text-amber-800', approved: 'bg-sky-100 text-sky-800', paid: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-slate-100 text-slate-500',
};
const LEAVE_STATUS = {
  pending: 'bg-amber-100 text-amber-800', approved: 'bg-emerald-100 text-emerald-800', rejected: 'bg-rose-100 text-rose-700', cancelled: 'bg-slate-100 text-slate-500',
};
const field = 'input-field';

function Field({ label, children, className = '' }) {
  return <label className={`block text-sm ${className}`}><span className="label">{label}</span>{children}</label>;
}

/* ───────────── Employees ───────────── */

const EMPTY = {
  mode: 'link', userId: '', fullName: '', email: '', password: '', roleId: '', appEmail: '', appPassword: '',
  code: '', designation: '', department: '', joiningDate: '', leavingDate: '', payType: 'monthly', salary: '', overtimeRate: '',
  bankName: '', accountNumber: '', ifsc: '', upiId: '', phone: '', address: '', notes: '', isActive: true,
  checkinMethod: 'app', machineUserId: '',
};

const CHECKIN_SHORT = {
  app: 'App', biometric: 'App + fingerprint', code: 'App + manager code', biometric_code: 'App + fingerprint + code', machine: 'Machine only',
};
const CHECKIN_HELP = {
  app: 'Checks in from the Staff app (or ERP My Work / SAC-POS) with a tap.',
  biometric: 'The Staff app asks for the phone’s fingerprint or face at check-in and check-out.',
  code: 'At check-in the Staff app asks for the 6-digit code a manager or admin reads out from this page (it changes every 2 minutes).',
  biometric_code: 'Fingerprint / face on the phone and the manager’s code at check-in; fingerprint at check-out.',
  machine: 'Punches only on the fingerprint attendance machine. The Staff app shows attendance but cannot check in.',
};

function EmployeeForm({ open, employee, boot, onClose, onSaved }) {
  const { checkPermission } = useAuth();
  const canCreateLogin = checkPermission('core.users.create') && boot.roles.length > 0;
  const [form, setForm] = useState(EMPTY);
  const [linkable, setLinkable] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!open) return;
    setError('');
    if (employee) {
      setForm({ ...EMPTY, ...Object.fromEntries(Object.entries(employee).map(([k, v]) => [k, v ?? ''])), isActive: employee.isActive });
    } else {
      setForm({ ...EMPTY, mode: 'link', joiningDate: istDay() });
      apiRequest('/api/hr/employees/linkable-users').then((list) => {
        setLinkable(list);
        if (!list.length) set({ mode: canCreateLogin ? 'new' : 'none' });
      }).catch((e) => setError(e.message));
    }
  }, [open, employee, canCreateLogin]);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const profile = {
      code: form.code || undefined, designation: form.designation, department: form.department, joiningDate: form.joiningDate || null,
      leavingDate: form.leavingDate || null, payType: form.payType, salary: Number(form.salary || 0), overtimeRate: Number(form.overtimeRate || 0),
      bankName: form.bankName, accountNumber: form.accountNumber, ifsc: form.ifsc, upiId: form.upiId, phone: form.phone, address: form.address,
      notes: form.notes, isActive: form.isActive, checkinMethod: form.checkinMethod || 'app', machineUserId: form.machineUserId || null,
    };
    const noLoginNow = employee && !employee.hasLogin;
    if (noLoginNow) profile.fullName = form.fullName;
    if (noLoginNow && (form.appEmail || form.appPassword) && !(form.appEmail && form.appPassword)) {
      setSaving(false);
      setError('For an app login enter both the login ID and the password, or leave both empty.');
      return;
    }
    try {
      let saved;
      if (employee) {
        saved = await apiRequest(`/api/hr/employees/${employee.id}`, { method: 'PUT', body: JSON.stringify(profile) });
        if (noLoginNow && form.appEmail) {
          saved = await apiRequest(`/api/hr/employees/${employee.id}/app-login`, { method: 'POST', body: JSON.stringify({ email: form.appEmail, password: form.appPassword }) });
        }
      } else if (form.mode === 'none') {
        saved = await apiRequest('/api/hr/employees', { method: 'POST', body: JSON.stringify({ ...profile, fullName: form.fullName, noLogin: true }) });
      } else if (form.mode === 'new') {
        saved = await apiRequest('/api/hr/employees', {
          method: 'POST',
          body: JSON.stringify({ ...profile, fullName: form.fullName, login: { email: form.email, password: form.password, roleId: form.roleId } }),
        });
      } else {
        saved = await apiRequest('/api/hr/employees', { method: 'POST', body: JSON.stringify({ ...profile, userId: form.userId }) });
      }
      onSaved(saved);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  };

  return (
    <Modal open={open} size="lg" title={employee ? `Edit ${employee.fullName} (${employee.code})` : 'Add employee'} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Close</button><button type="submit" form="employee-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></>}>
      <form id="employee-form" onSubmit={save} className="space-y-5">
        <Alert message={error} />
        {!employee && (
          <div className="space-y-3 rounded-xl bg-slate-50 p-3">
            <div className="text-sm font-semibold text-slate-800">Login</div>
            <p className="text-xs text-slate-500">With a login the employee sees only their own attendance, leave, advances and payslips. Role <b>Staff (App only)</b> signs in to the SACONE Staff phone app only, not the ERP — for drivers, helpers and delivery staff. <b>No login</b>: you mark their attendance and pay them; they never sign in.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => set({ mode: 'link' })} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${form.mode === 'link' ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-200'}`}>Link an existing login</button>
              {canCreateLogin && <button type="button" onClick={() => set({ mode: 'new' })} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${form.mode === 'new' ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-200'}`}>Create a new login</button>}
              <button type="button" onClick={() => set({ mode: 'none' })} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${form.mode === 'none' ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-200'}`}>No login (driver / helper)</button>
            </div>
            {form.mode === 'none' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Full name"><input className={field} required value={form.fullName} onChange={(e) => set({ fullName: e.target.value.toUpperCase() })} /></Field>
                <p className="self-end pb-2 text-xs text-slate-500">You can give them a phone-app login later from Edit.</p>
              </div>
            ) : form.mode === 'link' ? (
              <Field label="Login">
                <select className={field} required value={form.userId} onChange={(e) => set({ userId: e.target.value })}>
                  <option value="">Choose…</option>
                  {linkable.map((u) => <option key={u.id} value={u.id}>{u.fullName} · {u.email} · {u.roleName}{u.isActive ? '' : ' (inactive)'}</option>)}
                </select>
                {!linkable.length && <span className="mt-1 block text-xs text-slate-500">Every login of this firm already has a profile.{canCreateLogin ? ' Create a new login instead.' : ''}</span>}
              </Field>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Full name"><input className={field} required value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} /></Field>
                <Field label="Login ID (email, or like ramesh@sarthi.staff)"><input type="email" className={field} required value={form.email} onChange={(e) => set({ email: e.target.value })} /></Field>
                <Field label="Password (8+ characters)"><input type="password" className={field} required minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => set({ password: e.target.value })} /></Field>
                <Field label="Role">
                  <select className={field} required value={form.roleId} onChange={(e) => set({ roleId: e.target.value })}>
                    <option value="">Choose…</option>
                    {boot.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <span className="mt-1 block text-xs text-slate-500">Drivers / helpers: choose Staff (App only).</span>
                </Field>
              </div>
            )}
          </div>
        )}
        {employee && !employee.hasLogin && (
          <div className="space-y-3 rounded-xl bg-slate-50 p-3">
            <div className="text-sm font-semibold text-slate-800">No login</div>
            <Field label="Full name"><input className={field} required value={form.fullName} onChange={(e) => set({ fullName: e.target.value.toUpperCase() })} /></Field>
            <p className="text-xs text-slate-500">To let them use the SACONE Staff phone app, enter a login ID and password (role Staff (App only); they cannot open the ERP). Leave empty to keep no login.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Login ID (like ramesh@sarthi.staff)"><input type="email" className={field} autoComplete="off" value={form.appEmail} onChange={(e) => set({ appEmail: e.target.value })} /></Field>
              <Field label="Password (8+ characters)"><input type="password" className={field} minLength={8} autoComplete="new-password" value={form.appPassword} onChange={(e) => set({ appPassword: e.target.value })} /></Field>
            </div>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Employee code"><input className={field} placeholder={employee ? '' : 'Auto (EMP001…)'} value={form.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Designation"><input className={field} value={form.designation} onChange={(e) => set({ designation: e.target.value })} /></Field>
          <Field label="Department">
            <input className={field} list="hr-departments" value={form.department} onChange={(e) => set({ department: e.target.value })} />
            <datalist id="hr-departments">{boot.departments.map((d) => <option key={d} value={d} />)}</datalist>
          </Field>
          <Field label="Joining date"><input type="date" className={field} value={form.joiningDate} onChange={(e) => set({ joiningDate: e.target.value })} /></Field>
          <Field label="Leaving date"><input type="date" className={field} value={form.leavingDate} onChange={(e) => set({ leavingDate: e.target.value })} /></Field>
          <Field label="Phone"><input className={field} inputMode="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Pay type">
            <select className={field} value={form.payType} onChange={(e) => set({ payType: e.target.value })}>
              <option value="monthly">Monthly salary</option>
              <option value="daily">Daily wage</option>
            </select>
          </Field>
          <Field label={form.payType === 'monthly' ? 'Salary per month (₹)' : 'Wage per day (₹)'}><input type="number" min="0" step="0.01" className={field} value={form.salary} onChange={(e) => set({ salary: e.target.value })} /></Field>
          <Field label="Overtime per hour (₹)"><input type="number" min="0" step="0.01" className={field} value={form.overtimeRate} onChange={(e) => set({ overtimeRate: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-3">
          <Field label="Check-in method" className="sm:col-span-2">
            <select className={field} value={form.checkinMethod} onChange={(e) => set({ checkinMethod: e.target.value })}>
              {(boot.checkinMethods || []).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </Field>
          <Field label={form.checkinMethod === 'machine' ? 'Machine user ID (required)' : 'Machine user ID (optional)'}>
            <input className={field} inputMode="numeric" placeholder="e.g. 7" required={form.checkinMethod === 'machine'} value={form.machineUserId}
              onChange={(e) => set({ machineUserId: e.target.value.replace(/[^0-9A-Za-z]/g, '') })} />
          </Field>
          <p className="text-xs text-slate-500 sm:col-span-3">
            {CHECKIN_HELP[form.checkinMethod] || ''} Machine user ID = this person’s user number on the fingerprint machine; when set, their machine punches count whatever the method.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Bank"><input className={field} value={form.bankName} onChange={(e) => set({ bankName: e.target.value })} /></Field>
          <Field label="Account number"><input className={field} inputMode="numeric" value={form.accountNumber} onChange={(e) => set({ accountNumber: e.target.value })} /></Field>
          <Field label="IFSC"><input className={field} value={form.ifsc} onChange={(e) => set({ ifsc: e.target.value.toUpperCase() })} /></Field>
          <Field label="UPI ID"><input className={field} value={form.upiId} onChange={(e) => set({ upiId: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Address"><textarea rows={2} className={field} value={form.address} onChange={(e) => set({ address: e.target.value })} /></Field>
          <Field label="Notes (HR only)"><textarea rows={2} className={field} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        </div>
        {employee && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Active (on the payroll)</label>
        )}
      </form>
    </Modal>
  );
}

function Employees({ boot }) {
  const { checkPermission } = useAuth();
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [editing, setEditing] = useState(undefined);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(() => apiRequest(`/api/hr/employees?status=${status}`).then(setRows).catch((e) => setError(e.message)), [status]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, { tables: ['employees', 'employee_advances'] });

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows || []).filter((e) => !q || [e.code, e.fullName, e.designation, e.department, e.phone, e.email].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [rows, search]);

  return (
    <div className="space-y-4">
      <StaffAppCard />
      <Toolbar>
        <input className="input-field !min-h-0 w-64 !py-1.5" placeholder="Search name, code, department…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input-field !min-h-0 w-36 !py-1.5" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">Active</option><option value="inactive">Left / inactive</option><option value="">All</option>
        </select>
        {checkPermission('hr.employees.create') && <button type="button" className="btn-primary ml-auto" onClick={() => setEditing(null)}>+ Add employee</button>}
      </Toolbar>
      <Alert message={error} />
      <Alert type="success" message={message} />
      {!rows ? <LoadingState /> : !list.length ? (
        <EmptyPanel title="No employees yet" description="Add an employee for each staff member who gets paid: with an ERP login, a phone-app-only login (drivers, helpers), or no login at all." />
      ) : (
        <SectionCard noPadding>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2.5">Employee</th><th className="px-4 py-2.5">Designation</th><th className="px-4 py-2.5">Joined</th><th className="px-4 py-2.5 text-right">Pay</th><th className="px-4 py-2.5 text-right">Advance due</th><th className="px-4 py-2.5">Login</th><th className="px-4 py-2.5">Check-in</th><th className="px-4 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((e) => (
                  <tr key={e.id} className={e.isActive ? '' : 'opacity-60'}>
                    <td className="px-4 py-2.5"><div className="font-medium text-slate-900">{e.fullName}</div><div className="text-xs text-slate-500">{e.code}{e.phone ? ` · ${e.phone}` : ''}</div></td>
                    <td className="px-4 py-2.5"><div>{e.designation || '—'}</div><div className="text-xs text-slate-500">{e.department || ''}</div></td>
                    <td className="px-4 py-2.5">{fmtDate(e.joiningDate)}{e.leavingDate && <div className="text-xs text-rose-600">Left {fmtDate(e.leavingDate)}</div>}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{money(e.salary)}<div className="text-xs text-slate-500">{e.payType === 'monthly' ? 'per month' : 'per day'}{e.overtimeRate ? ` · OT ${money(e.overtimeRate)}/h` : ''}</div></td>
                    <td className={`px-4 py-2.5 text-right tabular-nums ${e.advanceBalance ? 'font-semibold text-amber-700' : 'text-slate-400'}`}>{e.advanceBalance ? money(e.advanceBalance) : '—'}</td>
                    <td className="px-4 py-2.5 text-xs">{e.hasLogin
                      ? <><div>{e.email}</div><div className="text-slate-500">{e.roleName}{e.loginActive ? '' : ' · login off'}</div></>
                      : <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">No login</span>}</td>
                    <td className="px-4 py-2.5 text-xs"><div>{CHECKIN_SHORT[e.checkinMethod] || 'App'}</div>{e.machineUserId && <div className="text-slate-500">Machine ID {e.machineUserId}</div>}</td>
                    <td className="px-4 py-2.5 text-right">{checkPermission('hr.employees.edit') && <button type="button" className="text-sm font-medium text-brand-600" onClick={() => setEditing(e)}>Edit</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
      <EmployeeForm open={editing !== undefined} employee={editing} boot={boot} onClose={() => setEditing(undefined)}
        onSaved={(saved) => { setEditing(undefined); setMessage(`Saved ${saved.fullName} (${saved.code}).`); load(); }} />
    </div>
  );
}

/* ───────────── Leave ───────────── */

function Leave() {
  const { checkPermission, session } = useAuth();
  const canDecide = checkPermission('hr.leave.approve');
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => apiRequest(`/api/hr/leave${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => setError(e.message)), [status]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useLiveRefresh(load, { tables: ['leave_requests'] });

  const decide = async (row, action) => {
    const note = action === 'approve' ? '' : window.prompt(action === 'reject' ? 'Reason for rejecting (optional)' : 'Reason for cancelling this approved leave (optional)');
    if (note === null) return;
    setError('');
    try { await apiRequest(`/api/hr/leave/${row.id}/decide`, { method: 'POST', body: JSON.stringify({ action, note }) }); load(); } catch (e) { setError(e.message); }
  };

  return (
    <div className="space-y-4">
      <Toolbar>
        {['pending', 'approved', 'rejected', ''].map((s) => (
          <button key={s || 'all'} type="button" onClick={() => setStatus(s)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${status === s ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{s ? s[0].toUpperCase() + s.slice(1) : 'All'}</button>
        ))}
      </Toolbar>
      <Alert message={error} />
      {!rows ? <LoadingState /> : !rows.length ? <EmptyPanel title={status === 'pending' ? 'No leave waiting for a decision' : 'No leave requests'} description="Staff apply from My Work in the ERP or from the SACONE Staff app." /> : (
        <SectionCard noPadding>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2.5">Employee</th><th className="px-4 py-2.5">Leave</th><th className="px-4 py-2.5">Dates</th><th className="px-4 py-2.5">Reason</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">{r.fullName || '—'}</td>
                    <td className="px-4 py-2.5">{r.leaveType}<div className={`text-xs ${r.isPaid ? 'text-emerald-700' : 'text-rose-600'}`}>{r.isPaid ? 'Paid' : 'Unpaid'}</div></td>
                    <td className="px-4 py-2.5">{fmtDate(r.fromDate)}{r.toDate !== r.fromDate && <> – {fmtDate(r.toDate)}</>}<div className="text-xs text-slate-500">{days(r.days)} working day{r.days === 1 ? '' : 's'}</div></td>
                    <td className="max-w-xs px-4 py-2.5 text-slate-600">{r.reason || '—'}{r.decisionNote && <div className="text-xs text-slate-400">Note: {r.decisionNote}</div>}</td>
                    <td className="px-4 py-2.5"><StatusPill status={r.status} map={LEAVE_STATUS} />{r.decidedByName && <div className="mt-0.5 text-[11px] text-slate-400">by {r.decidedByName}</div>}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      {canDecide && r.userId !== session?.user?.id && r.status === 'pending' && (
                        <span className="inline-flex gap-2">
                          <button type="button" className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white" onClick={() => decide(r, 'approve')}>Approve</button>
                          <button type="button" className="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200" onClick={() => decide(r, 'reject')}>Reject</button>
                        </span>
                      )}
                      {canDecide && r.userId !== session?.user?.id && r.status === 'approved' && <button type="button" className="text-xs font-medium text-rose-700" onClick={() => decide(r, 'cancel')}>Cancel leave</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
      <p className="text-xs text-slate-500">Approving marks each working day of the leave in the attendance register (weekly offs are skipped; a day the person checked in stays a working day). Paid leave is paid in payroll; leave without pay is not.</p>
    </div>
  );
}

/* ───────────── Advances ───────────── */

function GiveAdvance({ open, boot, employees, onClose, onSaved }) {
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) { setError(''); setForm({ userId: '', amount: '', installment: '', givenDate: istDay(), paymentMode: 'cash', paymentAccountId: '', reason: '' }); }
  }, [open]);
  const set = (p) => setForm((f) => ({ ...f, ...p }));
  const accounts = boot.accounts.filter((a) => (form.paymentMode === 'cash' ? a.accountType === 'cash' : a.accountType !== 'cash'));
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const saved = await apiRequest('/api/hr/advances', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount), installment: Number(form.installment || 0) }) });
      onSaved(saved);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  };
  return (
    <Modal open={open} title="Give salary advance" onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Close</button><button type="submit" form="advance-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Pay advance'}</button></>}>
      <form id="advance-form" onSubmit={save} className="space-y-3">
        <Alert message={error} />
        <Field label="Employee">
          <select className={field} required value={form.userId} onChange={(e) => set({ userId: e.target.value })}>
            <option value="">Choose…</option>
            {employees.filter((x) => x.isActive).map((x) => <option key={x.userId} value={x.userId}>{x.fullName} ({x.code}){x.advanceBalance ? ` · ${money(x.advanceBalance)} due` : ''}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount (₹)"><input type="number" min="1" step="0.01" required className={field} value={form.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
          <Field label="Recover per month (₹)"><input type="number" min="0" step="0.01" className={field} placeholder="0 = all from next pay" value={form.installment} onChange={(e) => set({ installment: e.target.value })} /></Field>
          <Field label="Date"><input type="date" required className={field} value={form.givenDate} onChange={(e) => set({ givenDate: e.target.value })} /></Field>
          <Field label="Paid by">
            <select className={field} value={form.paymentMode} onChange={(e) => set({ paymentMode: e.target.value, paymentAccountId: '' })}>
              {boot.paymentModes.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
            </select>
          </Field>
        </div>
        <Field label="From account">
          <select className={field} value={form.paymentAccountId} onChange={(e) => set({ paymentAccountId: e.target.value })}>
            <option value="">Default for {form.paymentMode}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Reason"><input className={field} value={form.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>
        <p className="text-xs text-slate-500">The advance is posted to Banking &amp; Cash now (Employee Advances). Payroll recovers it from pay; recovery is part of the salary, not a second expense.</p>
      </form>
    </Modal>
  );
}

function Advances({ boot }) {
  const { checkPermission } = useAuth();
  const [status, setStatus] = useState('open');
  const [rows, setRows] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [giving, setGiving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(() => apiRequest(`/api/hr/advances${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => setError(e.message)), [status]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (checkPermission('hr.employees.view')) apiRequest('/api/hr/employees?status=active').then(setEmployees).catch(() => {}); }, [checkPermission]);
  useLiveRefresh(load, { tables: ['employee_advances'] });
  const total = (rows || []).filter((a) => a.status === 'open').reduce((s, a) => s + a.balance, 0);

  const cancel = async (a) => {
    if (!window.confirm(`Cancel advance ${a.advanceNumber} of ${money(a.amount)}? Its Banking & Cash entry is voided.`)) return;
    setError('');
    try { const r = await apiRequest(`/api/hr/advances/${a.id}/cancel`, { method: 'POST' }); setMessage(r.warning || `Cancelled ${a.advanceNumber}.`); load(); } catch (e) { setError(e.message); }
  };

  return (
    <div className="space-y-4">
      <Toolbar>
        {['open', 'closed', 'cancelled', ''].map((s) => (
          <button key={s || 'all'} type="button" onClick={() => setStatus(s)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${status === s ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{s ? s[0].toUpperCase() + s.slice(1) : 'All'}</button>
        ))}
        {status === 'open' && rows?.length > 0 && <span className="text-sm text-slate-500">Outstanding {money(total)}</span>}
        {checkPermission('hr.advances.create') && employees.length > 0 && <button type="button" className="btn-primary ml-auto" onClick={() => setGiving(true)}>+ Give advance</button>}
      </Toolbar>
      <Alert message={error} />
      <Alert type="success" message={message} />
      {!rows ? <LoadingState /> : !rows.length ? <EmptyPanel title="No advances" /> : (
        <SectionCard noPadding>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2.5">Advance</th><th className="px-4 py-2.5">Employee</th><th className="px-4 py-2.5 text-right">Amount</th><th className="px-4 py-2.5 text-right">Recovered</th><th className="px-4 py-2.5 text-right">Balance</th><th className="px-4 py-2.5 text-right">Per month</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5"><div className="font-medium">{a.advanceNumber}</div><div className="text-xs text-slate-500">{fmtDate(a.givenDate)} · {a.paymentMode.toUpperCase()}{a.reason ? ` · ${a.reason}` : ''}</div></td>
                    <td className="px-4 py-2.5">{a.fullName}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{money(a.amount)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{money(a.recoveredAmount)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{money(a.balance)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{a.installment ? money(a.installment) : 'All'}</td>
                    <td className="px-4 py-2.5"><StatusPill status={a.status} map={{ open: 'bg-amber-100 text-amber-800', closed: 'bg-emerald-100 text-emerald-800' }} /></td>
                    <td className="px-4 py-2.5 text-right">{checkPermission('hr.advances.delete') && a.status === 'open' && !a.recoveredAmount && <button type="button" className="text-xs font-medium text-rose-700" onClick={() => cancel(a)}>Cancel</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
      <GiveAdvance open={giving} boot={boot} employees={employees} onClose={() => setGiving(false)} onSaved={(a) => { setGiving(false); setMessage(`Advance ${a.advanceNumber} of ${money(a.amount)} paid to ${a.fullName}.`); load(); }} />
    </div>
  );
}

/* ───────────── Payroll ───────────── */

function useLineEditor({ line, onSave }) {
  const [v, setV] = useState({ bonus: line.bonus, deduction: line.deduction, advanceRecovery: line.advanceRecovery, overtimeHours: line.overtimeHours, note: line.note || '' });
  useEffect(() => { setV({ bonus: line.bonus, deduction: line.deduction, advanceRecovery: line.advanceRecovery, overtimeHours: line.overtimeHours, note: line.note || '' }); }, [line]);
  const changed = ['bonus', 'deduction', 'advanceRecovery', 'overtimeHours'].some((k) => Number(v[k]) !== Number(line[k])) || v.note !== (line.note || '');
  const num = (k, w = 'w-20') => <input type="number" min="0" step="0.01" className={`input-field !min-h-0 ${w} !px-1.5 !py-1 text-right text-xs`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />;
  return { cells: { overtimeHours: num('overtimeHours', 'w-16'), bonus: num('bonus'), deduction: num('deduction'), advanceRecovery: num('advanceRecovery'), note: <input className="input-field !min-h-0 w-28 !py-1 text-xs" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /> }, changed, save: () => onSave({ ...v, bonus: Number(v.bonus), deduction: Number(v.deduction), advanceRecovery: Number(v.advanceRecovery), overtimeHours: Number(v.overtimeHours) }) };
}

function LineRow({ line, editable, onSave, onPayslip }) {
  const ed = useLineEditor({ line, onSave });
  const cell = (k, value) => (editable ? ed.cells[k] : value);
  return (
    <tr className={ed.changed ? 'bg-amber-50/60' : ''}>
      <td className="sticky left-0 bg-white px-3 py-2"><div className="font-medium text-slate-900">{line.employeeName}</div><div className="text-[11px] text-slate-500">{line.employeeCode} · {line.payType === 'monthly' ? `${money(line.rate)}/m` : `${money(line.rate)}/d`}</div></td>
      <td className="px-2 py-2 text-center text-xs">{days(line.presentDays)}{line.halfDays ? ` + ${days(line.halfDays)}½` : ''}</td>
      <td className="px-2 py-2 text-center text-xs">{days(line.paidLeaveDays)}{line.unpaidLeaveDays ? <span className="text-rose-600"> / {days(line.unpaidLeaveDays)}</span> : ''}</td>
      <td className="px-2 py-2 text-center text-xs">{days(line.holidayDays + line.weekOffDays)}</td>
      <td className={`px-2 py-2 text-center text-xs ${line.absentDays + line.notMarkedDays ? 'font-semibold text-rose-600' : ''}`}>{days(line.absentDays)}{line.notMarkedDays ? <span title="Not marked in the register"> +{days(line.notMarkedDays)}?</span> : ''}</td>
      <td className="px-2 py-2 text-center font-semibold">{days(line.paidDays)}<span className="text-[11px] font-normal text-slate-400">/{line.employedDays}</span></td>
      <td className="px-2 py-2 text-right tabular-nums">{money(line.basePay)}</td>
      <td className="px-2 py-2 text-right">{cell('overtimeHours', line.overtimeHours ? `${line.overtimeHours} h` : '—')}{line.overtimePay > 0 && <div className="text-[11px] text-slate-500">{money(line.overtimePay)}</div>}</td>
      <td className="px-2 py-2 text-right tabular-nums">{cell('bonus', line.bonus ? money(line.bonus) : '—')}</td>
      <td className="px-2 py-2 text-right tabular-nums">{cell('deduction', line.deduction ? money(line.deduction) : '—')}</td>
      <td className="px-2 py-2 text-right tabular-nums">{cell('advanceRecovery', line.advanceRecovery ? money(line.advanceRecovery) : '—')}</td>
      <td className="px-2 py-2 text-right font-semibold tabular-nums">{money(line.netPay)}</td>
      <td className="px-2 py-2">{cell('note', <span className="text-xs text-slate-500">{line.note || ''}</span>)}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right text-xs">
        {editable && ed.changed && <button type="button" className="mr-2 rounded bg-slate-900 px-2 py-1 font-semibold text-white" onClick={ed.save}>Save</button>}
        <button type="button" className="font-medium text-brand-600" onClick={() => onPayslip(line, 'pdf')}>PDF</button>
        <button type="button" className="ml-2 font-medium text-slate-600" onClick={() => onPayslip(line, 'print')}>Print</button>
      </td>
    </tr>
  );
}

function PayDialog({ open, run, boot, onClose, onDone }) {
  const [form, setForm] = useState({ paymentMode: 'bank', paymentAccountId: '', paymentDate: istDay() });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setError(''); setForm({ paymentMode: 'bank', paymentAccountId: '', paymentDate: istDay() }); } }, [open]);
  const accounts = boot.accounts.filter((a) => (form.paymentMode === 'cash' ? a.accountType === 'cash' : a.accountType !== 'cash'));
  const pay = async () => {
    setBusy(true);
    setError('');
    try { onDone(await apiRequest(`/api/hr/payroll/${run.id}/pay`, { method: 'POST', body: JSON.stringify(form) })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={`Mark ${run?.runNumber} paid`} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Close</button><button type="button" className="btn-primary" disabled={busy} onClick={pay}>{busy ? 'Posting…' : `Paid ${money(run?.totalNet)}`}</button></>}>
      <div className="space-y-3">
        <Alert message={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid by">
            <select className={field} value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value, paymentAccountId: '' })}>
              {boot.paymentModes.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
            </select>
          </Field>
          <Field label="Date"><input type="date" className={field} value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} /></Field>
        </div>
        <Field label="From account">
          <select className={field} value={form.paymentAccountId} onChange={(e) => setForm({ ...form, paymentAccountId: e.target.value })}>
            <option value="">Default for {form.paymentMode}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <p className="text-xs text-slate-500">Posts one Salary/Wages expense of {money(run?.totalNet)} (total net pay) to Banking &amp; Cash.</p>
      </div>
    </Modal>
  );
}

function RunDetail({ runId, boot, onBack }) {
  const { checkPermission } = useAuth();
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [paying, setPaying] = useState(false);
  const load = useCallback(() => apiRequest(`/api/hr/payroll/${runId}`).then(setRun).catch((e) => setError(e.message)), [runId]);
  useEffect(() => { load(); }, [load]);

  const act = async (label, path, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(label);
    setError('');
    setMessage('');
    try { setRun(await apiRequest(`/api/hr/payroll/${runId}/${path}`, { method: 'POST' })); setMessage(`${label} done.`); } catch (e) { setError(e.message); } finally { setBusy(''); }
  };
  const saveLine = async (line, values) => {
    setError('');
    try { setRun(await apiRequest(`/api/hr/payroll/${runId}/lines/${line.id}`, { method: 'PUT', body: JSON.stringify(values) })); } catch (e) { setError(e.message); }
  };
  const payslip = async (line, kind) => {
    setError('');
    try {
      const path = payslipPath.manager(runId, line.id);
      if (kind === 'print') await printPayslip(path);
      else await downloadPayslip(path, { ...line, month: run.month });
    } catch (e) { setError(e.message); }
  };
  const allPdf = async () => {
    setBusy('PDF');
    setError('');
    try { await downloadPayslips(run.lines.map((l) => payslipPath.manager(runId, l.id)), `Payslips-${run.month}.pdf`); } catch (e) { setError(e.message); } finally { setBusy(''); }
  };

  if (!run) return error ? <Alert message={error} /> : <LoadingState />;
  const editable = run.status === 'draft' && checkPermission('hr.payroll.create');
  const notMarked = run.lines.reduce((s, l) => s + l.notMarkedDays, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary !min-h-0 !py-1.5 text-sm" onClick={onBack}>‹ All payroll</button>
        <h2 className="text-lg font-semibold">{monthLabel(run.month)}</h2>
        <span className="text-sm text-slate-500">{run.runNumber}</span>
        <StatusPill status={run.status} map={RUN_STATUS} />
        <div className="ml-auto flex flex-wrap gap-2">
          {editable && <button type="button" className="btn-secondary text-sm" disabled={!!busy} onClick={() => act('Recalculate', 'recalculate')}>↻ Recalculate from attendance</button>}
          {run.status === 'draft' && checkPermission('hr.payroll.approve') && <button type="button" className="btn-primary text-sm" disabled={!!busy} onClick={() => act('Approve', 'approve', `Approve and lock payroll for ${monthLabel(run.month)}? Advance recoveries are applied and staff can see their payslips.`)}>Approve &amp; lock</button>}
          {run.status === 'approved' && checkPermission('hr.payroll.approve') && <button type="button" className="btn-primary text-sm" onClick={() => setPaying(true)}>Mark paid…</button>}
          {['draft', 'approved'].includes(run.status) && checkPermission(run.status === 'draft' ? 'hr.payroll.create' : 'hr.payroll.approve') && (
            <button type="button" className="btn-secondary text-sm text-rose-700" disabled={!!busy} onClick={() => act('Cancel', 'cancel', run.status === 'approved' ? 'Cancel this approved payroll? Its advance recoveries are given back.' : 'Cancel this draft payroll?')}>Cancel</button>
          )}
          <button type="button" className="btn-secondary text-sm" disabled={!!busy || !run.lines.length} onClick={allPdf}>{busy === 'PDF' ? 'Making PDF…' : '⬇ All payslips (PDF)'}</button>
        </div>
      </div>
      <Alert message={error} />
      <Alert type="success" message={message} />
      {run.status === 'draft' && notMarked > 0 && <Alert type="warning" message={`${notMarked} working day(s) are not marked in the attendance register and are not paid (shown as “+n?” under Absent). Mark them in Attendance → Daily register, then Recalculate.`} />}
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Employees" value={run.lines.length} compact />
        <StatCard label="Gross pay" value={money(run.totalGross)} compact />
        <StatCard label="Deductions & recovery" value={money(run.totalDeductions)} compact />
        <StatCard label="Net pay" value={money(run.totalNet)} tone="dark" compact hint={run.status === 'paid' ? `Paid ${fmtDate(run.paymentDate)} · ${String(run.paymentMode || '').toUpperCase()}` : run.approvedByName ? `Approved by ${run.approvedByName}` : `Prepared by ${run.createdByName || '—'}`} />
      </div>
      <SectionCard noPadding>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="sticky left-0 bg-slate-50 px-3 py-2.5 text-left">Employee</th>
                <th className="px-2 py-2.5" title="Present + half days">Present</th><th className="px-2 py-2.5" title="Paid / unpaid leave">Leave</th><th className="px-2 py-2.5">Hol / Off</th><th className="px-2 py-2.5">Absent</th>
                <th className="px-2 py-2.5">Paid days</th><th className="px-2 py-2.5 text-right">Base pay</th><th className="px-2 py-2.5 text-right">OT hours</th><th className="px-2 py-2.5 text-right">Bonus</th>
                <th className="px-2 py-2.5 text-right">Deduction</th><th className="px-2 py-2.5 text-right">Advance</th><th className="px-2 py-2.5 text-right">Net pay</th><th className="px-2 py-2.5 text-left">Note</th><th className="px-3 py-2.5 text-right">Payslip</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {run.lines.map((l) => <LineRow key={l.id} line={l} editable={editable} onSave={(v) => saveLine(l, v)} onPayslip={payslip} />)}
            </tbody>
          </table>
        </div>
      </SectionCard>
      <p className="text-xs text-slate-500">
        Paid days = present + half days ÷ 2 + paid leave + holidays + weekly offs{boot.settings.dailyWeekOffPaid ? '' : ' (weekly offs: monthly staff only)'}. Monthly pay = salary ÷ days in the month × paid days; daily pay = wage × paid days.
        Overtime = hours beyond {boot.settings.fullDayHours} h a day × the employee&apos;s overtime rate. No PF, ESI or TDS is deducted.
      </p>
      <PayDialog open={paying} run={run} boot={boot} onClose={() => setPaying(false)} onDone={(r) => { setPaying(false); setRun(r); setMessage(`Payroll paid; ${money(r.totalNet)} posted to Banking & Cash as Salary/Wages.`); }} />
    </div>
  );
}

function Payroll({ boot }) {
  const { checkPermission } = useAuth();
  const [runs, setRuns] = useState(null);
  const [open, setOpen] = useState(null);
  const [month, setMonth] = useState(istMonth(-1));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => apiRequest('/api/hr/payroll').then(setRuns).catch((e) => setError(e.message)), []);
  useEffect(() => { if (!open) load(); }, [load, open]);

  const create = async () => {
    setBusy(true);
    setError('');
    try { setOpen((await apiRequest('/api/hr/payroll', { method: 'POST', body: JSON.stringify({ month }) })).id); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (open) return <RunDetail runId={open} boot={boot} onBack={() => setOpen(null)} />;
  return (
    <div className="space-y-4">
      {checkPermission('hr.payroll.create') && (
        <Toolbar>
          <span className="text-sm font-medium">Prepare payroll for</span>
          <MonthPicker month={month} onChange={setMonth} />
          <button type="button" className="btn-primary" disabled={busy} onClick={create}>{busy ? 'Preparing…' : 'Prepare from attendance'}</button>
        </Toolbar>
      )}
      <Alert message={error} />
      {!runs ? <LoadingState /> : !runs.length ? <EmptyPanel title="No payroll yet" description="Mark attendance through the month, then prepare the month's payroll here. It stays a draft until approved." /> : (
        <SectionCard noPadding>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-2.5">Month</th><th className="px-4 py-2.5">Run</th><th className="px-4 py-2.5 text-right">Employees</th><th className="px-4 py-2.5 text-right">Gross</th><th className="px-4 py-2.5 text-right">Net pay</th><th className="px-4 py-2.5">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(r.id)}>
                  <td className="px-4 py-2.5 font-medium">{monthLabel(r.month)}</td>
                  <td className="px-4 py-2.5 text-slate-500">{r.runNumber}</td>
                  <td className="px-4 py-2.5 text-right">{r.lineCount}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{money(r.totalGross)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{money(r.totalNet)}</td>
                  <td className="px-4 py-2.5"><StatusPill status={r.status} map={RUN_STATUS} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      )}
    </div>
  );
}

/* ───────────── Staff app: install + updates ───────────── */

function InstallQr({ link, size = 160, alt = 'QR code to install the SACONE Staff app' }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(link, { margin: 1, width: 280, errorCorrectionLevel: 'M' }))
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [link]);
  if (!src) return <div className="animate-pulse rounded-xl bg-slate-100" style={{ width: size, height: size }} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} width={size} height={size} className="rounded-xl bg-white p-2 ring-1 ring-slate-200" />;
}

/**
 * The SACONE Staff app this server offers: version, an install QR / link for a new phone, and
 * "Check for new version". Phones that have the app update themselves with one tap.
 */
function StaffAppCard() {
  const { checkPermission } = useAuth();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { apiRequest('/api/hr/staff-app').then(setStatus).catch((e) => setError(e.message)); }, []);
  const check = async () => {
    setBusy(true);
    setError('');
    try { setStatus(await apiRequest('/api/hr/staff-app/check', { method: 'POST' })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const latest = status?.latest;
  const host = status?.server?.addresses?.[0];
  const installUrl = host ? `http://${host}:${status.server.port}/api/app/sacone-staff.apk` : null;
  const githubUrl = latest ? `https://github.com/${status.repo}/releases/download/${latest.tag}/sacone-staff.apk` : null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <div className="font-semibold text-slate-900">📲 SACONE Staff app</div>
          <div className="text-slate-600">
            {latest
              ? <>Latest <b>{latest.versionName} (build {latest.versionCode})</b> · {(latest.size / 1048576).toFixed(1)} MB · {new Date(latest.publishedAt).toLocaleDateString('en-IN')}. Phones with the app see <b>Update now</b> and update in one tap.</>
              : 'No Staff app release on this server yet. New versions are built on GitHub and copied here automatically (every 30 minutes).'}
          </div>
          {status?.lastError && <div className="mt-1 text-xs text-rose-700">Last check: {status.lastError}</div>}
          {error && <div className="mt-1 text-xs text-rose-700">{error}</div>}
        </div>
        {latest && <button type="button" className="btn-secondary text-sm" onClick={() => setOpen((v) => !v)}>{open ? 'Hide install QR' : 'Install on a phone'}</button>}
        {checkPermission('hr.employees.edit') && (
          <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check for new version'}</button>
        )}
      </div>
      {open && latest && (
        <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3">
          {installUrl && <InstallQr link={installUrl} />}
          <div className="max-w-md space-y-1 text-xs text-slate-600">
            <div className="font-semibold text-slate-900">First install on a staff phone</div>
            <div>Phone on the shop Wi-Fi → scan with the camera → download → open → Install (allow “Install unknown apps” if Android asks). Then open the app and enter this server’s address.</div>
            {installUrl && <code className="block break-all rounded bg-slate-50 px-2 py-1 font-mono">{installUrl}</code>}
            {githubUrl && <div>Away from the shop: <a className="font-medium text-brand-600 underline" href={githubUrl} target="_blank" rel="noreferrer">download from GitHub</a>.</div>}
            <div>After this, every new version shows <b>Update now</b> in the app.</div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────── Check-in code ───────────── */

/** The live check-in code for staff whose method needs it. Hidden until asked, so it is not on screen for everyone. */
function CheckinCode() {
  const [shown, setShown] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [, tick] = useState(0);
  useEffect(() => {
    if (!shown) return undefined;
    let timer;
    const load = () => apiRequest('/api/hr/checkin-code').then((d) => {
      setData(d);
      setError('');
      timer = setTimeout(load, Math.max(1000, Date.parse(d.changesAt) - Date.now() + 500));
    }).catch((e) => { setError(e.message); timer = setTimeout(load, 10000); });
    load();
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => { clearTimeout(timer); clearInterval(t); };
  }, [shown]);
  const left = data ? Math.max(0, Math.round((Date.parse(data.changesAt) - Date.now()) / 1000)) : 0;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-brand-50/60 px-4 py-3">
      <div>
        <div className="text-xs font-bold uppercase tracking-wide text-brand-700">Staff check-in code</div>
        <div className="text-xs text-slate-600">Read it out, or let staff scan the QR (Staff app → Scan check-in QR, or the phone camera). It changes every 2 minutes.</div>
      </div>
      {shown ? (
        <>
          <div className="font-mono text-3xl font-bold tracking-[0.3em] text-slate-900" aria-live="polite">{data ? `${data.code.slice(0, 3)} ${data.code.slice(3)}` : '··· ···'}</div>
          {data && <div className="text-xs text-slate-500">changes in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}{data.employees ? ` · used by ${data.employees} employee${data.employees === 1 ? '' : 's'}` : ''}</div>}
          {data && <InstallQr link={`saconestaff://checkin?code=${data.code}`} size={150} alt="Staff check-in QR code" />}
          <button type="button" className="btn-secondary ml-auto" onClick={() => setShown(false)}>Hide</button>
        </>
      ) : <button type="button" className="btn-primary ml-auto" onClick={() => setShown(true)}>Show code</button>}
      {error && <div className="w-full text-xs text-red-600">{error}</div>}
    </div>
  );
}

/* ───────────── Attendance machines ───────────── */

function Machines() {
  const { checkPermission } = useAuth();
  const canEdit = checkPermission('hr.settings.edit');
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ serialNumber: '', name: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(() => apiRequest('/api/hr/attendance-devices').then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const add = async (serialNumber, name) => {
    setError('');
    setMessage('');
    try {
      setData(await apiRequest('/api/hr/attendance-devices', { method: 'POST', body: JSON.stringify({ serialNumber, name }) }));
      setForm({ serialNumber: '', name: '' });
      setMessage(`Machine ${serialNumber.toUpperCase()} added. Its punches will come in within a minute.`);
    } catch (e) { setError(e.message); }
  };
  const toggle = async (d) => {
    setError('');
    try { setData(await apiRequest(`/api/hr/attendance-devices/${d.id}/active`, { method: 'POST', body: JSON.stringify({ active: !d.isActive }) })); } catch (e) { setError(e.message); }
  };
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const online = (iso) => iso && Date.now() - Date.parse(iso) < 5 * 60000;
  if (!data) return error ? <Alert message={error} /> : <LoadingState />;
  const address = data.server.addresses[0] || 'this PC’s IP address';
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-4">
        <Alert message={error} />
        <Alert type="success" message={message} />
        <SectionCard title="Machines">
          {!data.devices.length ? <p className="text-sm text-slate-500">No machine added yet.</p> : (
            <div className="space-y-2">
              {data.devices.map((d) => (
                <div key={d.id} className={`flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm ${d.isActive ? '' : 'opacity-60'}`}>
                  <span className={`h-2.5 w-2.5 rounded-full ${d.isActive && online(d.lastSeenAt) ? 'bg-emerald-500' : 'bg-slate-300'}`} title={online(d.lastSeenAt) ? 'Online' : 'Not heard from in 5 minutes'} />
                  <div className="flex-1">
                    <div className="font-medium">{d.name} <span className="font-mono text-xs text-slate-500">{d.serialNumber}</span></div>
                    <div className="text-xs text-slate-500">Last heard {when(d.lastSeenAt)}{d.lastIp ? ` from ${d.lastIp}` : ''} · {d.punches} punches{d.lastPunchAt ? `, last ${when(d.lastPunchAt)}` : ''}</div>
                  </div>
                  {canEdit && <button type="button" className="text-xs text-slate-500" onClick={() => toggle(d)}>{d.isActive ? 'Remove' : 'Add back'}</button>}
                </div>
              ))}
            </div>
          )}
          {canEdit && (
            <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add(form.serialNumber, form.name); }}>
              <Field label="Serial number" className="flex-1"><input className={field} required value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value.toUpperCase().trim() })} /></Field>
              <Field label="Name / place" className="flex-1"><input className={field} placeholder="e.g. Godown gate" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <button type="submit" className="btn-primary">Add machine</button>
            </form>
          )}
        </SectionCard>
        {data.waiting.length > 0 && (
          <SectionCard title="Machines trying to connect">
            <p className="mb-2 text-xs text-slate-500">These machines reached SACONE but are not added, so their punches are not taken yet (they keep them and send again).</p>
            {data.waiting.map((w) => (
              <div key={w.serialNumber} className="flex items-center gap-3 py-1 text-sm">
                <span className="flex-1 font-mono">{w.serialNumber}</span>
                <span className="text-xs text-slate-500">{w.lastIp} · {when(w.lastSeenAt)}</span>
                {canEdit && <button type="button" className="btn-secondary !py-1" onClick={() => add(w.serialNumber, 'Attendance machine')}>Add</button>}
              </div>
            ))}
          </SectionCard>
        )}
        {data.unmatched.length > 0 && (
          <SectionCard title="Machine user IDs not given to an employee">
            <p className="mb-2 text-xs text-slate-500">Edit the employee and enter this number as their Machine user ID; their earlier punches are then counted too.</p>
            {data.unmatched.map((u) => (
              <div key={u.machineUserId} className="flex items-center gap-3 py-1 text-sm">
                <span className="w-16 font-mono font-semibold">{u.machineUserId}</span>
                <span className="flex-1 text-xs text-slate-500">{u.punches} punch{u.punches === 1 ? '' : 'es'} · last {when(u.lastPunchAt)}</span>
              </div>
            ))}
          </SectionCard>
        )}
      </div>
      <SectionCard title="Connect a fingerprint machine">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
          <li>Works with ZKTeco, eSSL and other ZK-based machines that have <b>ADMS</b> / <b>Cloud server</b> / <b>Push</b> in their communication menu.</li>
          <li>Connect the machine to the same network (LAN cable or Wi-Fi) as this SACONE PC.</li>
          <li>On the machine: <b>Menu → Comm. → Cloud Server Setting</b> (or ADMS). Server address <b className="font-mono">{address}</b>, server port <b className="font-mono">{data.server.port}</b>, HTTPS / proxy off.
            {data.server.addresses.length > 1 && <span className="text-xs text-slate-500"> (this PC also has {data.server.addresses.slice(1).join(', ')})</span>}</li>
          <li>Set the machine’s date and time to India time.</li>
          <li>Add the machine here with its serial number (Menu → System info → Device info), or press <b>Add</b> when it shows under “Machines trying to connect”.</li>
          <li>Enrol each person’s finger on the machine with a user number, and enter that number as the employee’s <b>Machine user ID</b>.</li>
        </ol>
        <p className="mt-3 text-xs text-slate-500">The first punch of the day is the check-in, the last one the check-out. Days you correct by hand in the attendance register are not changed by the machine. Keep this PC’s IP address fixed (reserve it in the router) so the machine always finds it.</p>
      </SectionCard>
    </div>
  );
}

/* ───────────── Settings ───────────── */

function Settings({ boot, onChanged }) {
  const { checkPermission } = useAuth();
  const canEdit = checkPermission('hr.settings.edit');
  const [form, setForm] = useState(boot.settings);
  const [types, setTypes] = useState(null);
  const [draft, setDraft] = useState({ code: '', name: '', isPaid: true });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { apiRequest('/api/hr/leave-types').then(setTypes).catch((e) => setError(e.message)); }, []);

  const saveSettings = async (e) => {
    e.preventDefault();
    setError('');
    try { setForm(await apiRequest('/api/hr/settings', { method: 'PUT', body: JSON.stringify(form) })); setMessage('Payroll settings saved.'); onChanged(); } catch (err) { setError(err.message); }
  };
  const saveType = async (t) => {
    setError('');
    try { setTypes(await apiRequest('/api/hr/leave-types', { method: 'POST', body: JSON.stringify(t) })); setDraft({ code: '', name: '', isPaid: true }); setMessage('Leave types saved.'); } catch (err) { setError(err.message); }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-4">
        <Alert message={error} />
        <Alert type="success" message={message} />
        <SectionCard title="Payroll">
          <form onSubmit={saveSettings} className="space-y-3">
            <Field label="Full working day (hours); more is overtime">
              <input type="number" min="1" max="24" step="0.5" className={field} disabled={!canEdit} value={form.fullDayHours} onChange={(e) => setForm({ ...form, fullDayHours: e.target.value })} />
            </Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit} checked={form.dailyWeekOffPaid} onChange={(e) => setForm({ ...form, dailyWeekOffPaid: e.target.checked })} /> Pay daily-wage staff for weekly offs</label>
            <p className="text-xs text-slate-500">Monthly staff are always paid for weekly offs and holidays. Office hours, late marks and weekly off days are set in Attendance → Settings.</p>
            {canEdit && <div className="flex justify-end"><button type="submit" className="btn-primary">Save</button></div>}
          </form>
        </SectionCard>
      </div>
      <SectionCard title="Leave types">
        {!types ? <LoadingState rows={3} /> : (
          <div className="space-y-2">
            {types.map((t) => (
              <div key={t.id} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                <span className="w-12 font-mono text-xs font-semibold">{t.code}</span>
                <span className="flex-1">{t.name}</span>
                <span className={`text-xs font-medium ${t.isPaid ? 'text-emerald-700' : 'text-rose-600'}`}>{t.isPaid ? 'Paid' : 'Unpaid'}</span>
                {canEdit && <button type="button" className="text-xs text-slate-500" onClick={() => saveType({ ...t, isActive: !t.isActive })}>{t.isActive ? 'Turn off' : 'Turn on'}</button>}
                {!t.isActive && <span className="text-[11px] text-slate-400">off</span>}
              </div>
            ))}
            {canEdit && (
              <div className="flex flex-wrap items-end gap-2 pt-2">
                <Field label="Code" className="w-20"><input className={field} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></Field>
                <Field label="Name" className="flex-1"><input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
                <label className="flex items-center gap-1 pb-2 text-sm"><input type="checkbox" checked={draft.isPaid} onChange={(e) => setDraft({ ...draft, isPaid: e.target.checked })} /> Paid</label>
                <button type="button" className="btn-secondary" disabled={!draft.code || !draft.name} onClick={() => saveType(draft)}>Add</button>
              </div>
            )}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

export default function EmployeesPage() {
  const { checkPermission } = useAuth();
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState('');
  const loadBoot = useCallback(() => apiRequest('/api/hr/bootstrap').then(setBoot).catch((e) => setError(e.message)), []);
  useEffect(() => { loadBoot(); }, [loadBoot]);
  const tabs = [
    checkPermission('hr.employees.view') && { id: 'employees', label: 'Employees' },
    checkPermission('hr.leave.view') && { id: 'leave', label: 'Leave requests' },
    checkPermission('hr.advances.view') && { id: 'advances', label: 'Advances' },
    checkPermission('hr.payroll.view') && { id: 'payroll', label: 'Payroll' },
    checkPermission('hr.settings.view') && { id: 'machines', label: 'Attendance machines' },
    checkPermission('hr.settings.view') && { id: 'settings', label: 'Settings' },
  ].filter(Boolean);
  const [picked, setTab] = useState(null);
  const tab = tabs.some((t) => t.id === picked) ? picked : tabs[0]?.id;

  if (!tabs.length) return <Alert message="You do not have access to Employees & Payroll." />;
  return (
    <>
      <PageHeader title="Employees & Payroll" description="Employee profiles linked to ERP logins, leave approvals, salary advances and the monthly payroll from attendance (wages and advances; no PF / ESI / TDS)." />
      {checkPermission('attendance.register.edit') && <CheckinCode />}
      <div className="mb-5"><ModuleTabs active={tab} onChange={setTab} tabs={tabs} /></div>
      <Alert message={error} />
      {!boot ? (!error && <LoadingState />) : (
        <>
          {tab === 'employees' && <Employees boot={boot} />}
          {tab === 'leave' && <Leave />}
          {tab === 'advances' && <Advances boot={boot} />}
          {tab === 'payroll' && <Payroll boot={boot} />}
          {tab === 'machines' && <Machines />}
          {tab === 'settings' && <Settings boot={boot} onChanged={loadBoot} />}
        </>
      )}
    </>
  );
}
