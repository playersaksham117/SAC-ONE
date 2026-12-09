import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { ApiError, call, cleanBaseUrl, isValidServerUrl, type CallOptions, type FirmChoice, type LoginResult, type SessionInfo } from './api';
import { AsyncStorage, secure } from './storage';

/**
 * Sign-in for SACONE Staff: the SACONE server address, then the staff member's own ERP email and
 * password (POST /api/auth/login). A person in more than one firm picks the firm, as in the ERP.
 * The token is kept in the phone's secure store; everything else comes from /api/me/*.
 */

const SERVER_KEY = 'sacone-staff.server';
const TOKEN_KEY = 'sacone-staff.token';

interface SessionState {
  ready: boolean;
  baseUrl: string | null;
  token: string | null;
  info: SessionInfo | null;
  firms: FirmChoice[];
  setServer: (url: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  selectFirm: (firmId: string) => Promise<void>;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Signed-in request; a lapsed session signs out. */
  api: <T>(path: string, opts?: Omit<CallOptions, 'token'>) => Promise<T>;
}

const Ctx = createContext<SessionState | null>(null);

/** On web, the server can be given in the page address: ?api=http://host:port */
function defaultServer(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const fromQuery = new URLSearchParams(window.location.search).get('api');
  if (fromQuery && isValidServerUrl(fromQuery)) return cleanBaseUrl(fromQuery);
  // No guessed default: the server is always chosen on purpose (server screen or ?api=).
  return null;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [firms, setFirms] = useState<FirmChoice[]>([]);

  const clear = useCallback(async () => {
    await secure.remove(TOKEN_KEY);
    setToken(null);
    setInfo(null);
    setFirms([]);
  }, []);

  // Restore the saved server and session at start.
  useEffect(() => {
    (async () => {
      const fromQuery = defaultServer();
      if (fromQuery) await AsyncStorage.setItem(SERVER_KEY, fromQuery); // ?api= wins and is kept for reloads
      const server = fromQuery || (await AsyncStorage.getItem(SERVER_KEY));
      const saved = await secure.get(TOKEN_KEY);
      setBaseUrl(server);
      if (server && saved) {
        try {
          const me = await call<SessionInfo>(server, '/api/auth/me', { token: saved });
          setToken(saved);
          setInfo(me);
          setFirms(await call<FirmChoice[]>(server, '/api/auth/firms', { token: saved }));
        } catch (e) {
          // offline: keep the token and try again from the screens; a refused token is dropped
          if (e instanceof ApiError && e.status === 401) await secure.remove(TOKEN_KEY);
          else setToken(saved);
        }
      }
      setReady(true);
    })();
  }, []);

  const setServer = useCallback(async (url: string) => {
    const clean = cleanBaseUrl(url);
    if (!isValidServerUrl(clean)) throw new ApiError('Enter the server address, e.g. http://192.168.1.10:4000', 0, 'VALIDATION');
    const health = await call<{ status?: string; service?: string }>(clean, '/health', { timeoutMs: 8000 });
    if (health?.service !== 'sacone-api') throw new ApiError('That address answered, but it is not a SACONE server', 0, 'NOT_SACONE');
    await AsyncStorage.setItem(SERVER_KEY, clean);
    setBaseUrl(clean);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    if (!baseUrl) throw new ApiError('Set the server address first', 0, 'VALIDATION');
    const r = await call<LoginResult>(baseUrl, '/api/auth/login', { method: 'POST', body: { email: email.trim(), password } });
    await secure.set(TOKEN_KEY, r.token);
    setToken(r.token);
    setFirms(r.firms);
    setInfo({ firm: r.firm, user: r.user, permissions: r.permissions, mustChangePassword: r.mustChangePassword });
  }, [baseUrl]);

  const selectFirm = useCallback(async (firmId: string) => {
    if (!baseUrl || !token) return;
    const me = await call<SessionInfo>(baseUrl, '/api/auth/select-firm', { method: 'POST', token, body: { firmId } });
    setInfo(me);
  }, [baseUrl, token]);

  const refresh = useCallback(async () => {
    if (!baseUrl || !token) return;
    setInfo(await call<SessionInfo>(baseUrl, '/api/auth/me', { token }));
  }, [baseUrl, token]);

  const logout = useCallback(async () => {
    if (baseUrl && token) {
      try { await call(baseUrl, '/api/auth/logout', { method: 'POST', token, timeoutMs: 5000 }); } catch { /* signed out here anyway */ }
    }
    await clear();
  }, [baseUrl, token, clear]);

  const api = useCallback(async <T,>(path: string, opts: Omit<CallOptions, 'token'> = {}) => {
    if (!baseUrl) throw new ApiError('Set the server address first', 0, 'VALIDATION');
    if (!token) throw new ApiError('Signed out', 401, 'NO_SESSION');
    try {
      return await call<T>(baseUrl, path, { ...opts, token });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await clear();
      throw e;
    }
  }, [baseUrl, token, clear]);

  const value = useMemo<SessionState>(() => ({
    ready, baseUrl, token, info, firms, setServer, login, selectFirm, refresh, logout, api,
  }), [ready, baseUrl, token, info, firms, setServer, login, selectFirm, refresh, logout, api]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

export const can = (info: SessionInfo | null, key: string) =>
  Boolean(info?.permissions.includes('*') || info?.permissions.includes(key));
