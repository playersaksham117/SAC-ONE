import crypto from 'crypto';

/**
 * Session tokens are kept in the database only as a SHA-256 hash, like API keys and share links:
 * a copy of the database or a backup does not hold live sign-ins. Stored as "sha256:<hex>".
 */
export const SESSION_HASH_PREFIX = 'sha256:';
export const hashSessionToken = (token) =>
  `${SESSION_HASH_PREFIX}${crypto.createHash('sha256').update(String(token || '')).digest('hex')}`;
