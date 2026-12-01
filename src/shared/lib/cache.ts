import { getTimestamp } from './time';

/**
 * localStorage helpers with optional expiry. A value with an expiry is stored
 * as `<expiresAtSeconds>:<value>`; a value without one is stored as-is.
 */
export function cacheGet(key: string): string | null {
  const stored = localStorage.getItem(key);
  if (stored === null) return null;
  const sep = stored.indexOf(':');
  const expiresAt = sep > 0 ? Number(stored.slice(0, sep)) : NaN;
  if (!Number.isFinite(expiresAt)) return stored;
  if (expiresAt > 0 && expiresAt < getTimestamp()) {
    localStorage.removeItem(key);
    return null;
  }
  return stored.slice(sep + 1);
}

/** Stores `value`; `expiresAt` is an absolute Unix time in seconds (0 = never). */
export function cacheSet(key: string, value: string, expiresAt = 0): void {
  localStorage.setItem(key, expiresAt ? `${expiresAt}:${value}` : value);
}

export function cacheRemove(key: string): void {
  localStorage.removeItem(key);
}
