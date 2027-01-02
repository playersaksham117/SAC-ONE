'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../lib/auth-context';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: '🏠' },
  { href: '/cash', label: 'Cash', icon: '💵' },
  { href: '/pnl', label: 'Profit & Loss', icon: '📊' },
  { href: '/reports', label: 'Reports', icon: '📈' },
  { href: '/budget', label: 'Budget', icon: '🎯' },
  { href: '/entries', label: 'Income & Expense', icon: '💸' },
  { href: '/import', label: 'Upload', icon: '📥' },
  { href: '/settings', label: 'Categories & Slabs', icon: '⚙️' },
];

/** Top-bar shell of SACONE Owner: the owner's own books, separate from the ERP. Phone to desktop. */
export default function OwnerShell({ children }) {
  const pathname = usePathname();
  const { session, logout } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950 text-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-6">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-lg">👑</span>
            <span className="hidden leading-tight sm:block">
              <span className="block text-sm font-bold tracking-tight">SACONE Owner</span>
              <span className="block text-[11px] text-slate-400">My books</span>
            </span>
          </Link>

          <nav className="scrollbar-none order-last -mx-1 flex w-full gap-1 overflow-x-auto px-1 sm:order-none sm:mx-0 sm:ml-2 sm:w-auto sm:flex-1 sm:px-0">
            {NAV.map((n) => {
              const active = pathname === n.href || pathname.startsWith(`${n.href}/`);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span>{n.icon}</span>
                  <span className="whitespace-nowrap">{n.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto hidden text-right leading-tight sm:ml-0 lg:block">
            <div className="text-xs font-semibold">{session?.user?.fullName}</div>
            <div className="text-[11px] text-slate-400">Owner</div>
          </div>
          {!session?.open && (
            <button type="button" onClick={logout} className="ml-auto rounded-lg px-3 py-2 text-xs font-medium text-slate-300 ring-1 ring-white/15 hover:bg-white/10 hover:text-white sm:ml-0">
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] p-4 sm:p-6">{children}</main>
    </div>
  );
}
