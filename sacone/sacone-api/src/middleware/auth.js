import { AppError } from '../core/http.js';
import { runWithFirm } from '../database/context.js';
import { authService } from '../services/index.js';
import { cookieToken } from '../core/session-cookie.js';

const PASSWORD_CHANGE_PATHS = new Set([
  '/api/auth/me', '/api/auth/me/password', '/api/auth/logout', '/api/auth/firms', '/api/auth/select-firm', '/api/events',
]);

/**
 * Session token of a request: `Authorization: Bearer` (SAC-POS, scripts), `X-Session-Token`, or the
 * web apps' httpOnly cookie — the cookie only alongside `X-Sacone-App` (CSRF guard, see session-cookie.js).
 */
export function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  return req.headers['x-session-token'] || cookieToken(req) || null;
}

/**
 * Sign-in check. Business data needs a chosen firm: the rest of the request then runs in that
 * firm's books and financial year. Shared screens (users, roles, the firm picker) pass
 * { firm: 'optional' }.
 */
export function authenticate(required = true, { firm = 'required' } = {}) {
  return (req, res, next) => {
    const token = extractToken(req);
    if (!token) {
      if (required) {
        return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      }
      req.actor = null;
      return next();
    }

    const session = authService.getSession(token);
    if (!session) {
      return next(new AppError('Invalid or expired session', 401, 'UNAUTHORIZED'));
    }

    req.token = token;
    req.actor = session;
    // Signed in with the setup password: only the password change (and sign-out / firm picker) works.
    if (session.mustChangePassword && !PASSWORD_CHANGE_PATHS.has(`${req.baseUrl}${req.path}`.replace(/\/$/, ''))) {
      return next(new AppError('Change the setup password first (Password & POS PIN).', 403, 'PASSWORD_CHANGE_REQUIRED'));
    }
    if (!session.firm) {
      if (firm === 'required') {
        return next(new AppError('Choose a firm and financial year first', 409, 'FIRM_NOT_SELECTED'));
      }
      return next();
    }
    return runWithFirm({ firmId: session.firm.id, financialYear: session.financialYear?.code }, () => next());
  };
}

export function requirePermission(permissionKey) {
  return (req, res, next) => {
    try {
      authService.checkPermission(req.actor.permissions, permissionKey);
      next();
    } catch (err) {
      next(err);
    }
  };
}
