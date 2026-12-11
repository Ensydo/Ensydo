/**
 * Whether a failed write failed because the device (or the browser's share of it) is full:
 * a `QuotaExceededError`, as IndexedDB throws it or as Dexie wraps it (`inner`, `cause`).
 */
export function storageFull(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === 'object' && !seen.has(e)) {
    seen.add(e);
    if ((e as { name?: unknown }).name === 'QuotaExceededError') return true;
    e = (e as { inner?: unknown }).inner ?? (e as { cause?: unknown }).cause;
  }
  return false;
}
