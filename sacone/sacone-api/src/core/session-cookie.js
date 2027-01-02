/**
 * Web sessions (SACONE ERP, SACONE Owner) travel in an httpOnly cookie, so page scripts never see
 * the session token. SAC-POS phones and scripts keep sending `Authorization: Bearer <token>`.
 *
 * The web apps name themselves in an `X-Sacone-App: erp | owner` header on every request:
 *   - it picks the cookie, so the ERP and Owner sessions on one host (localhost:3000 / :3001 both
 *     talk to :4000, and cookies ignore ports) never overwrite each other;
 *   - it is the CSRF guard: the cookie is honoured only with that header, which a cross-site form
 *     or link cannot send, and a cross-site fetch() cannot send without a CORS preflight that only
 *     allowed origins pass.
 */
const COOKIE_NAMES = { erp: 'sacone_erp_session', owner: 'sacone_owner_session' };
const COOKIE_PATH = '/api';

/** 'erp' | 'owner' when the request comes from one of the web apps, else null. */
export function webApp(req) {
  const app = String(req.headers['x-sacone-app'] || '').trim().toLowerCase();
  return Object.hasOwn(COOKIE_NAMES, app) ? app : null;
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value) || null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The session token from the web app's cookie — only when the request carries X-Sacone-App. */
export function cookieToken(req) {
  const app = webApp(req);
  return app ? readCookie(req, COOKIE_NAMES[app]) : null;
}

function cookieAttributes(req, maxAgeSeconds) {
  const parts = [`Path=${COOKIE_PATH}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  // req.secure honours X-Forwarded-Proto from the local gateway (trust proxy = loopback).
  if (req.secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res, value) {
  const existing = res.getHeader('Set-Cookie');
  const list = existing ? [].concat(existing) : [];
  res.setHeader('Set-Cookie', [...list, value]);
}

export function setSessionCookie(req, res, app, token, expiresAt) {
  const ms = expiresAt ? new Date(expiresAt).getTime() - Date.now() : 0;
  const maxAge = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 24 * 3600;
  appendSetCookie(res, `${COOKIE_NAMES[app]}=${encodeURIComponent(token)}; ${cookieAttributes(req, maxAge)}`);
}

export function clearSessionCookie(req, res, app) {
  appendSetCookie(res, `${COOKIE_NAMES[app]}=; ${cookieAttributes(req, 0)}`);
}

/**
 * After a sign-in: a web app gets the cookie and a body without the token; any other client
 * (SAC-POS, scripts) gets the token in the body as before.
 */
export function deliverSession(req, res, result) {
  const app = webApp(req);
  if (!app || !result?.token) return result;
  setSessionCookie(req, res, app, result.token, result.expiresAt);
  const { token: _token, ...rest } = result;
  return rest;
}
