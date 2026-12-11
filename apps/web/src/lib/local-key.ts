import {
  localCrypto,
  openKeyLabelled,
  sealKey,
  toBase64,
  type LocalCrypto,
  type LocalKey,
} from '@ensydo/core';
import type { EnsydoDb } from './storage';

/**
 * The local key of a device's database (core's local-crypto.ts, docs/crypto-details.md "The device's
 * storage"): what records and other local values are sealed with, so a copy of the device's
 * storage shows no content. Made at the database's first open, 32 random bytes, kept in its meta:
 *
 * - wrapped by a key vault where there is one (the Android Keystore, the desktop app's OS keyring:
 *   native/vault.ts registers it with `useKeyVault`), so the files alone don't open it;
 * - sealed with the master key too (`keepWith`), so a lost Keystore key (a phone moved, an app
 *   reinstalled from a backup) doesn't lose the data: once unlocked again, the master key opens
 *   it, and the recovery key opens the master key (local mode has no server copy of anything).
 *
 * In a plain browser it's kept as is: there's nothing to wrap it with there.
 */

/** Wraps the local key where the platform can (Keystore, OS keyring). */
export interface KeyVault {
  /** The value wrapped, checked by opening it again; null when it can't be */
  wrap(plain: string): Promise<string | null>;
  /** The plain value; null when this device's vault doesn't open it (another phone's) */
  unwrap(stored: string): Promise<string | null>;
  isWrapped(stored: string): boolean;
}

let vault: KeyVault | null = null;

/** Where the local key is wrapped (native/vault.ts, in the Android and desktop apps). */
export function useKeyVault(v: KeyVault | null) {
  vault = v;
}

/** The platform's vault, if it has one (local mode wraps its master key with it too). */
export function keyVault(): KeyVault | null {
  return vault;
}

/** The local key (wrapped where the platform can) */
const LOCAL_KEY = 'localKey';
/** The local key sealed with the master key (core's SealedKey, JSON) */
const LOCAL_KEY_MK = 'localKeyMk';
/** '1' once every record and meta value from before was sealed (Keyring.sealAll) */
export const AT_REST = 'atRest';
/** '1' once every sealed record read after the first screen carries its marker (DexieStorage.tagLater) */
export const LATER_TAGGED = 'laterTagged';
/**
 * Meta values kept as they are: the local key itself, and what unlocking reads before it (the
 * sealed master key and the device copy of the session key: sealed already, and wrapped by the
 * vault where there is one), and local mode's keys (account.svelte.ts `localKeys`: its master key,
 * wrapped by the vault once the recovery key is known, and the recovery slot). Those must open without the storage key: when the Keystore has lost its key,
 * the master key is what opens the storage key again (`keepWith`), and local mode has no server
 * to get it from.
 */
export const PLAIN_META = new Set([
  LOCAL_KEY,
  LOCAL_KEY_MK,
  AT_REST,
  LATER_TAGGED,
  'sealedMasterKey',
  'sessionKeyCopy',
  'localKeys',
]);

/** The local key can't be opened on this device: the master key has to open it (Keyring.keepWith). */
export class LocalKeyLockedError extends Error {
  constructor() {
    super("The device's local key can't be opened here");
    this.name = 'LocalKeyLockedError';
  }
}

export interface Sealer {
  c: LocalCrypto;
  k: LocalKey;
}

type KeyDb = EnsydoDb;

const context = (db: KeyDb) => `local:${db.name}`;

/**
 * A step of the local key's at a start, for the "app start" span (telemetry-start.ts START_MARKS):
 * marked once per page load, by the first database to load its key (the early read's, usually the
 * start's). A background page marks its own timeline, which sends no start span.
 */
const step = (name: string) => {
  if (!performance.getEntriesByName(name, 'mark').length) performance.mark(name);
};

/** The local key of one database, loaded once per connection (`keyring`). */
export class Keyring {
  private ready: Sealer | undefined;
  private loading: Promise<Sealer> | undefined;
  /**
   * The loaded key as stored, when it was plain where the vault is and a copy sealed with the
   * master key exists: the files alone can't tell a planted one from ours, so it's used for now
   * (the app opens offline, a quick-add window, the background page) and the master key's copy
   * decides at the next unlock (keepWith; crypto review D-C).
   */
  private unconfirmed: string | null = null;

  constructor(private readonly db: KeyDb) {}

  /** The key, when it's loaded: storage reads use it without awaiting anything (liveQuery). */
  now(): Sealer | undefined {
    return this.ready;
  }

  /** The key; made when the database has none. Throws LocalKeyLockedError when it can't be opened. */
  get(): Promise<Sealer> {
    if (this.ready) return Promise.resolve(this.ready);
    return (this.loading ??= this.load().catch((err: unknown) => {
      this.loading = undefined;
      throw err;
    }));
  }

  /** Forgets the loaded key (the database was cleared: the next use makes a new one). */
  forget() {
    this.ready = undefined;
    this.loading = undefined;
    this.unconfirmed = null;
  }

  private async load(): Promise<Sealer> {
    // libsodium loads meanwhile: the key's read and the Keystore's unwrap don't need it. Awaited
    // first, they queued behind its load (~0.1–0.3 s on a phone) and the Keystore calls started
    // meanwhile (the token's, the device copy's), on the start's path (5mp0mZGw).
    const loading = localCrypto();
    loading.catch(() => {}); // awaited below
    const meta = this.db.meta;
    // Two tabs may make one at once: the first one stored wins, the other reads it.
    for (let tries = 0; tries < 5; tries++) {
      const stored = (await meta.get(LOCAL_KEY))?.value;
      step('ensydo:key-read');
      if (stored) {
        const plain = vault?.isWrapped(stored)
          ? await vault.unwrap(stored)
          : stored.startsWith('ks1:')
            ? null
            : stored;
        step('ensydo:key-vault');
        if (!plain) throw new LocalKeyLockedError();
        const c = await loading;
        step('ensydo:key-sodium');
        this.ready = { c, k: c.key(plain) };
        if (vault && !vault.isWrapped(stored)) {
          // A plain key where the vault is (kept before the vault existed, a wrap that failed, or
          // one planted in the files) and a copy sealed with the master key: used for now, never
          // wrapped or sealed again before that copy says it's ours (keepWith; crypto review D-C).
          if ((await meta.get(LOCAL_KEY_MK))?.value) this.unconfirmed = plain;
          else void this.rewrap(plain).catch(() => {});
        }
        return this.ready;
      }
      // Only a sealed copy: the vault's lost its key. The master key opens it (keepWith).
      if ((await meta.get(LOCAL_KEY_MK))?.value) throw new LocalKeyLockedError();
      const c = await loading;
      const plain = c.newKey();
      const value = (await vault?.wrap(plain)) ?? plain;
      const made = await this.db.transaction('rw', meta, async () => {
        if ((await meta.get(LOCAL_KEY))?.value || (await meta.get(LOCAL_KEY_MK))?.value)
          return false;
        await meta.put({ key: LOCAL_KEY, value });
        return true;
      });
      if (made) {
        this.ready = { c, k: c.key(plain) };
        return this.ready;
      }
    }
    throw new Error('The local key could not be read');
  }

  /** A key kept plain before the vault could wrap it: wrapped now, if it reads back. */
  private async rewrap(plain: string) {
    const wrapped = await vault?.wrap(plain);
    if (!wrapped) return;
    await this.db.transaction('rw', this.db.meta, async () => {
      if ((await this.db.meta.get(LOCAL_KEY))?.value === plain)
        await this.db.meta.put({ key: LOCAL_KEY, value: wrapped });
    });
  }

  /**
   * With the master key at hand (an unlock): opens the local key with it when the vault can't
   * (and wraps it anew), and keeps it sealed with the master key for that case. Before anything
   * reads records at a start.
   */
  async keepWith(masterKey: Uint8Array): Promise<void> {
    const meta = this.db.meta;
    // The key loads meanwhile: usually begun already by the start's early read (boot readEarly);
    // without one (a login, another user) its read and the vault's unwrap would otherwise wait for
    // the copy's read and opening (NyeOW4tD).
    const loading = this.get();
    loading.catch(() => {}); // awaited below
    const raw = (await meta.get(LOCAL_KEY_MK))?.value;
    let sealed: Uint8Array | undefined;
    // Sealed with todo's label (the app's former name): sealed again below.
    let oldLabel = false;
    try {
      const opened = raw
        ? await openKeyLabelled(masterKey, JSON.parse(raw), context(this.db))
        : undefined;
      sealed = opened?.key;
      oldLabel = !!opened?.old;
    } catch {
      sealed = undefined;
    }
    step('ensydo:key-copy');
    let ready: Sealer;
    try {
      ready = await loading;
      step('ensydo:key-loaded');
    } catch (err) {
      if (!(err instanceof LocalKeyLockedError) || !sealed) throw err;
      const c = await localCrypto();
      const plain = await toBase64(sealed);
      const value = (await vault?.wrap(plain)) ?? plain;
      await meta.put({ key: LOCAL_KEY, value });
      this.forget();
      this.ready = { c, k: c.key(plain) };
      return;
    }
    const unconfirmed = this.unconfirmed;
    // The master key's copy holds another key. A plain key the vault didn't confirm gives way to
    // it (planted in the files: the real one is put back, wrapped); any other is never put over
    // it (a planted plain key in a browser; crypto review D-C).
    if (sealed && !sameBytes(sealed, ready.k.key)) {
      if (unconfirmed === null)
        throw new Error("The device's local key doesn't match its copy sealed with the master key");
      console.warn("the device's local key isn't its master key copy's: that one is put back");
      const c = await localCrypto();
      const plain = await toBase64(sealed);
      const value = (await vault?.wrap(plain)) ?? plain;
      await meta.put({ key: LOCAL_KEY, value });
      this.forget();
      this.ready = { c, k: c.key(plain) };
      return;
    }
    // An unconfirmed plain key with a copy that doesn't open: never sealed over it.
    if (unconfirmed !== null && raw && !sealed)
      throw new Error("The device's local key can't be checked against its master key copy");
    if (unconfirmed !== null) {
      // Ours (kept before the vault existed, or a wrap failed): wrapped now.
      this.unconfirmed = null;
      await this.rewrap(unconfirmed).catch(() => {});
    }
    if (sealed && !oldLabel) return;
    await meta.put({
      key: LOCAL_KEY_MK,
      value: JSON.stringify(await sealKey(masterKey, ready.k.key, context(this.db))),
    });
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const rings = new WeakMap<KeyDb, Keyring>();

/** The keyring of a database connection (one per connection, shared by its storages). */
export function keyring(db: KeyDb): Keyring {
  let ring = rings.get(db);
  if (!ring) rings.set(db, (ring = new Keyring(db)));
  return ring;
}
