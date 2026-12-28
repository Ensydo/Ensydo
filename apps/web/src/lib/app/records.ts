import type { LocalRecord, SyncEngine } from '@ensydo/kernel';
import type { AppMe } from '../app.svelte';
import { getSealedItem, setSealedItem } from '../sealed-local';

/** Someone used an account in this browser: after a logout it opens the login, not the start screen. */
export const ACCOUNT_KEY = 'ensydo:account';
/** The user the app last started with here (an account, or local mode's profile) */
const ME_KEY = 'ensydo:me';
/**
 * What of them names the person (their email), sealed with the
 * storage key (sealed-local.ts): `ensydo:me` keeps only what finds their database.
 */
const ME_PRIVATE_KEY = 'ensydo:me-private';
type Private = Pick<AppMe, 'email'>;

/**
 * The user this device knows from its last start, before any server says who is logged in. Null
 * when there's none, or when what's kept can't be read.
 */
export function knownMe(): AppMe | null {
  try {
    const me = JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as AppMe | null;
    // A user has an ID: anything else (an error body kept by an older build) is nobody.
    if (typeof me?.id !== 'string') return null;
    // Until the storage key has loaded, without them (kept from before: in the clear).
    const own = JSON.parse(getSealedItem(ME_PRIVATE_KEY) ?? 'null') as Private | null;
    return own ? { ...me, ...own } : me;
  } catch {
    return null;
  }
}

/**
 * What of `me` names them, taken from what's kept when `me` came without it (read before the
 * storage key had loaded).
 */
export function ownOf(me: AppMe): Partial<Private> {
  if (me.email !== null && me.email !== undefined) return {};
  const kept = knownMe();
  return kept?.id === me.id ? { email: kept.email } : {};
}

/** Keeps the user for the next start (knownMe); null forgets them. */
export function keepMe(me: AppMe | null) {
  if (me) {
    const { email, ...rest } = me;
    setSealedItem(ME_PRIVATE_KEY, JSON.stringify({ email }));
    localStorage.setItem(ME_KEY, JSON.stringify({ ...rest, email: null }));
  } else {
    setSealedItem(ME_PRIVATE_KEY, null);
    localStorage.removeItem(ME_KEY);
  }
}

/**
 * Local mode's profile after Log out: its data and keys stay here (logging
 * out of a profile on this device only doesn't delete it), and the start screen's Continue opens
 * it again. Not a lock: whoever uses this browser can continue.
 */
const LEFT_KEY = 'ensydo:local-left';

export function keepLeftLocal(me: AppMe | null) {
  if (me) localStorage.setItem(LEFT_KEY, JSON.stringify({ ...me, email: null }));
  else localStorage.removeItem(LEFT_KEY);
}

/** The local profile logged out of here, if any. */
export function leftLocal(): AppMe | null {
  try {
    const me = JSON.parse(localStorage.getItem(LEFT_KEY) ?? 'null') as AppMe | null;
    return typeof me?.id === 'string' && me.local ? me : null;
  } catch {
    return null;
  }
}

/**
 * The local records: the open workspace's copy when it has one (`read`, e.g. App.readLocal,
 * cheaper and up to date), else all of them from the engine's database.
 */
export async function localRecords(
  read: () => Promise<LocalRecord[] | null>,
  engine: SyncEngine,
): Promise<LocalRecord[]> {
  return (await read()) ?? (await engine.storage.all());
}
