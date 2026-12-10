'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { Alert, LoadingState } from '../ui';
import { SectionCard } from '../module-ui';

const field = 'input-field';

function Field({ label, children, className = '' }) {
  return <label className={`block text-sm ${className}`}><span className="label">{label}</span>{children}</label>;
}

/** Settings → Attendance machines: fingerprint machines (ZKTeco / eSSL ADMS push) and their punches. */
export default function AttendanceMachines() {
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
