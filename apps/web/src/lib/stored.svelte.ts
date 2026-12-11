/**
 * A value kept in localStorage that's read from memory: as runed's PersistedState, but its
 * `current` doesn't read and parse the stored string on every access (runed 0.38 does, and wraps
 * it in a proxy), which rows reading it each paid on every draw (jwrTKxzX). Another tab's change
 * comes in by the `storage` event, whoever reads it (runed's only while an effect does).
 *
 * One per key (`stored`), so every reader shares it. Values are replaced, never changed in place.
 */
export class Stored<T> {
  #value = $state.raw() as T;
  readonly #key: string;
  readonly #initial: T;

  constructor(key: string, initial: T) {
    this.#key = key;
    this.#initial = initial;
    this.#value = read(key) ?? initial;
  }

  get current(): T {
    return this.#value;
  }

  set current(value: T) {
    this.#value = value;
    try {
      localStorage.setItem(this.#key, JSON.stringify(value));
    } catch {
      // Storage refused (full, private mode): kept for this page only.
    }
  }

  /** Another tab wrote it (null: removed, as `forgetStored` does) */
  fromStorage(value: string | null) {
    if (value === null) {
      this.#value = this.#initial;
      return;
    }
    try {
      this.#value = JSON.parse(value) as T;
    } catch {
      // Not ours to read: keep what's shown.
    }
  }
}

function read<T>(key: string): T | undefined {
  try {
    const s = globalThis.localStorage?.getItem(key);
    return s == null ? undefined : (JSON.parse(s) as T);
  } catch {
    return undefined;
  }
}

// (Bookkeeping of the instances, not state: nothing reads it reactively.)
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const all = new Map<string, Stored<unknown>>();

/** The value kept under `key` (`initial` until one is), the same object for every caller */
export function stored<T>(key: string, initial: T): Stored<T> {
  let s = all.get(key) as Stored<T> | undefined;
  if (!s) {
    if (!all.size) globalThis.addEventListener?.('storage', onStorage);
    all.set(key, (s = new Stored(key, initial)));
  }
  return s;
}

function onStorage(e: StorageEvent) {
  if (e.key) all.get(e.key)?.fromStorage(e.newValue);
}

/** Removes what's kept under `key`, in this page too (forget-places.ts, at a logout) */
export function forgetStored(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage refused: nothing kept there either.
  }
  all.get(key)?.fromStorage(null);
}
