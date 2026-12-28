import type { Sealer } from './local-key';

/**
 * localStorage values that name people (the user's email, list members' emails, agent names),
 * sealed with the user's storage key like the local database (P2OTtf8o, docs/crypto-details.md
 * "The device's storage"). localStorage is read synchronously, before the
 * database's key has loaded: until it has (`useLocalSealer`, at the app's start and the
 * background page's), sealed values read as missing and writes wait in memory; callers that
 * show them read again then (`onLocalSealer`). Values from before are read as they are and
 * sealed once the key is there.
 */

let sealer: Sealer | null = null;
/** Written before the key was there: stored once it is (null: removed) */
const waiting = new Map<string, string | null>();
const listeners = new Set<() => void>();

const PREFIX = 'lk1:';

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, sealer!.c.sealString(sealer!.k, 'localStorage', key, value));
  } catch {
    // No storage (a private window, full): kept for this page only
  }
}

/** The user's storage key is loaded (null: logged out, nothing to seal with). */
export function useLocalSealer(s: Sealer | null) {
  sealer = s;
  if (!s) return;
  for (const [key, value] of waiting) store(key, value);
  waiting.clear();
  for (const f of listeners) f();
}

/** Whether the key is loaded, so what is sealed now is stored now */
export const localSealed = () => sealer !== null;

/** Calls `f` when the key is loaded (now, if it is), so what a sealed value shows is read again. */
export function onLocalSealer(f: () => void): () => void {
  listeners.add(f);
  if (sealer) f();
  return () => listeners.delete(f);
}

/** A sealed value; null when there's none, or until the key has loaded. */
export function getSealedItem(key: string): string | null {
  if (waiting.has(key)) return waiting.get(key)!;
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  if (!raw.startsWith(PREFIX)) {
    // From before: sealed from now on
    if (sealer) store(key, raw);
    return raw;
  }
  if (!sealer) return null;
  try {
    return sealer.c.openString(sealer.k, 'localStorage', key, raw);
  } catch {
    // Another user's, or another key's: as good as none
    return null;
  }
}

/** Keeps a value sealed (null: removes it). */
export function setSealedItem(key: string, value: string | null) {
  if (sealer) store(key, value);
  else {
    waiting.set(key, value);
    // Not left in the clear meanwhile
    if (value === null) store(key, null);
  }
}
