'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { Alert, LoadingState } from '../ui';
import { SectionCard } from '../module-ui';
import QrImage from '../QrImage';

const field = 'input-field';

function Field({ label, children, className = '' }) {
  return <label className={`block text-sm ${className}`}><span className="label">{label}</span>{children}</label>;
}

/**
 * The SACONE Staff app this server offers: version, an install QR / link for a new phone, and
 * "Check for new version". Phones that have the app update themselves with one tap.
 */
export default function StaffAppSettings() {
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
          {installUrl && <QrImage link={installUrl} alt="QR code to install the SACONE Staff app" />}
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
