import { DEVICE_COPY, type StorageAdapter } from '@ensydo/kernel';
import { useKeyVault } from '../local-key';
import { native } from './bridge';
import { holdToken, isDesktop, isNative, setToken } from './platform';

/**
 * The Android app (and the desktop app, with the OS keyring: apps/desktop/src/vault.ts) binds the
 * session token, the sealed master key and the device copy of its
 * session key to the phone (EZpT9AWT, docs/decisions.md): they're kept wrapped by a Keystore key
 * that never leaves it (Vault.kt), so
 * a copy of the app's files (root, a forensic copy, a device-to-device transfer) can't sign in
 * or unlock elsewhere. Moved to another phone, neither opens: the app asks to sign in and unlock
 * again, with the local data still there. The web and the extension keep them as before.
 *
 * Values from before (plain) are wrapped on the first start after the update, and the plain copy
 * goes only once the wrapped one has read back. An APK without Vault keeps them plain.
 */

const TOKEN_KEY = 'ensydo:token';
/** Where values are wrapped: the Android app (Keystore) and the desktop app (keyring). */
const VAULTED = isNative || isDesktop;
/** The token, wrapped */
const SEALED_TOKEN_KEY = 'ensydo:token-ks';
/** Core's meta keys of the sealed master key and the device copy of its session key (account.ts) */
const SEALED_MK = 'sealedMasterKey';
const WRAPPED = new Set([SEALED_MK, DEVICE_COPY]);
/** What Vault.seal writes in front */
const PREFIX = 'ks1:';

/** Wraps `plain`, checked by opening it again: null if that doesn't give `plain` back. */
async function seal(plain: string): Promise<string | null> {
  const sealed = await native.vaultSeal(plain);
  if (!sealed?.startsWith(PREFIX)) return null;
  try {
    return (await native.vaultOpen(sealed)) === plain ? sealed : null;
  } catch {
    return null;
  }
}

// The local database's key too (local-key.ts): records and local values are sealed with it.
if (VAULTED)
  useKeyVault({
    wrap: seal,
    unwrap: (stored) => native.vaultOpen(stored),
    isWrapped: (stored) => stored.startsWith(PREFIX),
  });

let loaded: Promise<void> | null = null;

/**
 * Opens the token before anything asks for it (the app's boot, the background page); wraps a
 * plain one. Throws when the Keystore fails (the app shows its error, no logout).
 */
export function loadToken(): Promise<void> {
  if (!VAULTED) return Promise.resolve();
  return (loaded ??= openToken().catch((err: unknown) => {
    loaded = null;
    throw err;
  }));
}

async function openToken() {
  const sealed = localStorage.getItem(SEALED_TOKEN_KEY);
  if (sealed) {
    const t = await native.vaultOpen(sealed);
    if (t !== null) {
      holdToken(t);
      // Left from a rewrap cut off before it was done
      localStorage.removeItem(TOKEN_KEY);
      return;
    }
    // Another phone's (moved here): no session on this one.
    localStorage.removeItem(SEALED_TOKEN_KEY);
  }
  const plain = localStorage.getItem(TOKEN_KEY);
  if (!plain) return holdToken(sealed ? null : undefined);
  await keep(plain);
}

/** Stores the token wrapped, or plain when it can't be (then token() reads localStorage). */
async function keep(t: string) {
  const sealed = await seal(t);
  if (sealed) {
    localStorage.setItem(SEALED_TOKEN_KEY, sealed);
    // The plain copy goes once the stored one reads back.
    const back = localStorage.getItem(SEALED_TOKEN_KEY);
    if (back && (await native.vaultOpen(back).catch(() => null)) === t) {
      holdToken(t);
      localStorage.removeItem(TOKEN_KEY);
      return;
    }
    localStorage.removeItem(SEALED_TOKEN_KEY);
  }
  setToken(t);
}

/** A new session's token (null: logged out), wrapped in the app. */
export async function saveToken(t: string | null): Promise<void> {
  if (!VAULTED || t === null) {
    localStorage.removeItem(SEALED_TOKEN_KEY);
    setToken(t);
    if (VAULTED) holdToken(null);
    return;
  }
  // Until it's stored, this session's calls use it already.
  holdToken(t);
  await keep(t);
}

type Meta = Pick<StorageAdapter, 'getMeta' | 'setMeta'>;

/**
 * The local storage as core's session-bound unlock sees it (device.ts), with the sealed master key
 * wrapped in the app. One another phone's key can't open reads as none, so the app asks to unlock
 * and binds anew.
 */
export function vaultMeta(storage: Meta): Meta {
  if (!VAULTED) return storage;
  return {
    async getMeta(key) {
      const raw = await storage.getMeta(key);
      if (!WRAPPED.has(key) || !raw) return raw;
      if (raw.startsWith(PREFIX)) {
        const plain = await native.vaultOpen(raw);
        if (plain === null) await storage.setMeta(key, '');
        return plain ?? '';
      }
      await rewrap(storage, key, raw);
      return raw;
    },
    async setMeta(key, value) {
      const sealed = WRAPPED.has(key) && value ? await seal(value) : null;
      await storage.setMeta(key, sealed ?? value);
    },
  };
}

/** A value from before (plain): wrapped, and back to plain unless the wrapped one reads back. */
async function rewrap(storage: Meta, key: string, plain: string) {
  const sealed = await seal(plain);
  if (!sealed) return;
  await storage.setMeta(key, sealed);
  const back = await storage.getMeta(key);
  if (back && (await native.vaultOpen(back).catch(() => null)) === plain) return;
  await storage.setMeta(key, plain);
}
