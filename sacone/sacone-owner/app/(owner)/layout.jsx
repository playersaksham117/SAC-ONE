'use client';

import { useAuth } from '../../lib/auth-context';
import OwnerShell from '../../components/OwnerShell';
import { LoadingState } from '../../components/ui';

export default function OwnerLayout({ children }) {
  const { loading, session, logout } = useAuth();

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center"><LoadingState /></div>;
  }
  if (!session) return null;

  if (!session.user?.isGroupOwner) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="text-3xl">🔒</div>
          <h1 className="mt-3 text-lg font-semibold text-slate-900">Owner only</h1>
          <p className="mt-2 text-sm text-slate-500">SACONE Owner opens with the owner key. Sign out and enter the owner key.</p>
          <button type="button" onClick={logout} className="btn-secondary mt-5">Sign out</button>
        </div>
      </div>
    );
  }

  return <OwnerShell>{children}</OwnerShell>;
}
