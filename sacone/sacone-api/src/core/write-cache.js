import { currentSeq, hasPendingWrites } from '../realtime/change-feed.js';

/**
 * Cache for heavy read-only reports. An entry is reused only while nothing has been written
 * anywhere since it was built (the change feed's sequence is unchanged) and for at most maxAgeMs,
 * so it never shows older numbers than a fresh query would.
 */
export function writeCache({ maxAgeMs = 60_000, maxEntries = 200 } = {}) {
  const entries = new Map();
  return function cached(key, build) {
    if (hasPendingWrites()) return build();
    const seq = currentSeq();
    const hit = entries.get(key);
    if (hit && hit.seq === seq && Date.now() - hit.at < maxAgeMs) return hit.value;
    const value = build();
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
    entries.set(key, { seq, at: Date.now(), value });
    return value;
  };
}
