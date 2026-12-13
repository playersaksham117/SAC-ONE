'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { apiRequest, getStoredSession, setStoredSession } from '../lib/api';

const AuthContext = createContext(null);

const PUBLIC_PATHS = ['/login'];

/**
 * SACONE Owner signs in with the owner key, or opens with no sign-in when open access is on. The owner books are the owner's own and are not
 * tied to an ERP firm or financial year, so there is no firm to pick.
 */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  // The sign-in is an httpOnly cookie the page cannot read: ask the API who we are.
  const refreshSession = useCallback(async () => {
    try {
      const data = await apiRequest('/api/auth/me');
      setSession(data);
      setStoredSession(data);
      return data;
    } catch {
      // Open access (set on the server PC): the owner books open with no sign-in.
      try {
        const open = await apiRequest('/api/auth/owner-open');
        if (open?.open) {
          const data = { open: true, user: { fullName: 'Owner', isGroupOwner: true } };
          setSession(data);
          setStoredSession(null);
          return data;
        }
      } catch { /* not open */ }
      setSession(null);
      setStoredSession(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const stored = getStoredSession();
    if (stored) setSession(stored);
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (loading) return;
    const isPublic = PUBLIC_PATHS.includes(pathname);
    if (!session && !isPublic) router.replace('/login');
    else if (session && pathname === '/login') router.replace('/');
  }, [loading, session, pathname, router]);

  /** Sign in with the private owner key. */
  const login = async (key) => {
    const data = await apiRequest('/api/auth/owner-key', {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    // The API set the session cookie; the reply carries no token.
    const next = { user: data.user, expiresAt: data.expiresAt };
    setSession(next);
    setStoredSession(next);
    return next;
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout errors
    }
    setSession(null);
    setStoredSession(null);
    router.replace('/login');
  };

  return (
    <AuthContext.Provider value={{ session, loading, login, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
