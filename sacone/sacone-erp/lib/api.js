const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;
const APP_SUBDOMAINS = ['erp', 'owner', 'api', 'pos', 'www'];

/**
 * URL of a SACONE app as seen from this browser, so one build works everywhere:
 *   erp.sacone.local / sacone.local → <app>.sacone.local   (local-domain gateway, same port)
 *   localhost or 192.168.x.x        → same host, the app's own port (this PC / shop LAN)
 * A configured URL wins, unless it is a localhost URL and this page is on another device.
 */
export function siblingAppUrl(app, port, configured = '') {
  const fallback = configured || `http://localhost:${port}`;
  if (typeof window === 'undefined') return fallback.replace(/\/$/, '');
  const { protocol, hostname, port: pagePort } = window.location;
  if (configured && (!LOOPBACK.test(new URL(configured).hostname) || LOOPBACK.test(hostname))) {
    return configured.replace(/\/$/, '');
  }
  // A machine name, not an app subdomain: IPs, Tailscale MagicDNS (*.ts.net), bare hosts.
  if (LOOPBACK.test(hostname) || IPV4.test(hostname) || hostname.endsWith('.ts.net') || !hostname.includes('.')) {
    return `${protocol}//${hostname}:${port}`;
  }
  const labels = hostname.split('.');
  const domain = APP_SUBDOMAINS.includes(labels[0]) && labels.length > 2 ? labels.slice(1).join('.') : hostname;
  return `${protocol}//${app}.${domain}${pagePort ? `:${pagePort}` : ''}`;
}

export function getApiBase() {
  return siblingAppUrl('api', 4000, process.env.NEXT_PUBLIC_API_URL || '');
}

/**
 * The session lives in an httpOnly cookie set by the API (page scripts never see the token).
 * Every request names this app in X-Sacone-App: the API picks this app's cookie with it and
 * refuses the cookie without it, so a cross-site form or link cannot act as the signed-in user.
 */
export const APP_HEADERS = { 'X-Sacone-App': 'erp' };

/** fetch() to the API with this app's session cookie. */
export function apiFetch(path, options = {}) {
  return fetch(`${getApiBase()}${path}`, {
    ...options,
    credentials: 'include',
    headers: { ...APP_HEADERS, ...(options.headers || {}) },
  });
}

// Older builds kept the session token here; it is no longer used or sent anywhere.
function dropLegacyToken() {
  try { localStorage.removeItem('sacone_token'); } catch { /* storage unavailable */ }
}

/**
 * A non-secret copy of the signed-in session (user, firm, permissions) so screens can paint
 * before /api/auth/me answers. It holds no token; the cookie is the real sign-in.
 */
export function getStoredSession() {
  if (typeof window === 'undefined') return null;
  dropLegacyToken();
  try {
    const raw = localStorage.getItem('sacone_session');
    if (!raw) return null;
    const { token: _token, ...session } = JSON.parse(raw) || {};
    return session;
  } catch {
    return null;
  }
}

export function setStoredSession(session) {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      const { token: _token, ...safe } = session;
      localStorage.setItem('sacone_session', JSON.stringify(safe));
    } else {
      localStorage.removeItem('sacone_session');
    }
  } catch { /* storage unavailable */ }
}

export async function apiRequest(path, options = {}) {
  const response = await apiFetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = payload?.error?.message || 'Request failed';
    const error = new Error(message);
    error.status = response.status;
    error.code = payload?.error?.code;
    // The firm was switched off or access withdrawn: choose again.
    if (error.code === 'FIRM_NOT_SELECTED' && typeof window !== 'undefined' && window.location.pathname !== '/select-firm') {
      window.location.assign('/select-firm');
    }
    throw error;
  }

  return payload.data;
}

export async function apiDownload(path, filename) {
  const response = await apiFetch(path);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload?.error?.message || 'Download failed');
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function hasPermission(permissions, key) {
  if (!permissions) return false;
  if (permissions.includes('*')) return true;
  return permissions.includes(key);
}

export function canAccess(permissions, keyOrKeys) {
  if (Array.isArray(keyOrKeys)) {
    return keyOrKeys.some((key) => hasPermission(permissions, key));
  }
  return hasPermission(permissions, keyOrKeys);
}
