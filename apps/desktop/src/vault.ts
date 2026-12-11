/**
 * "Stay unlocked" and the session token on the desktop, like the Android Keystore (Vault.kt,
 * apps/web/src/lib/native/vault.ts): values are wrapped with Electron's safeStorage, whose key the
 * OS keeps (libsecret or KWallet on Linux, DPAPI on Windows, the Keychain on macOS), so a copy of
 * the app's folder doesn't sign in or unlock elsewhere.
 *
 * On Linux without a keyring, safeStorage falls back to a key everyone knows (`basic_text`): then
 * nothing is wrapped and the values stay as on the web (seal answers null), and something wrapped
 * earlier reads as an error, not as gone: the keyring may only be late (a session that starts the
 * app before it), and gone would sign out and forget the device unlock.
 */

/** What vault.ts checks in front of a wrapped value (the same as Vault.kt's). */
const PREFIX = 'ks1:';

export interface SafeStorage {
  isEncryptionAvailable(): boolean;
  /** Linux only */
  getSelectedStorageBackend?(): string;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type Opened = { plain: string } | { gone: true } | { error: string };

function usable(storage: SafeStorage, platform: NodeJS.Platform): string | null {
  if (!storage.isEncryptionAvailable()) return 'no encryption available';
  if (platform === 'linux') {
    const backend = storage.getSelectedStorageBackend?.() ?? 'unknown';
    if (backend === 'basic_text' || backend === 'unknown') return `no keyring (${backend})`;
  }
  return null;
}

export function seal(storage: SafeStorage, plain: string, platform = process.platform) {
  if (usable(storage, platform)) return null;
  try {
    return PREFIX + storage.encryptString(plain).toString('base64');
  } catch {
    return null;
  }
}

export function open(storage: SafeStorage, sealed: string, platform = process.platform): Opened {
  if (!sealed.startsWith(PREFIX)) return { error: 'not sealed' };
  const why = usable(storage, platform);
  if (why) return { error: why };
  try {
    return { plain: storage.decryptString(Buffer.from(sealed.slice(PREFIX.length), 'base64')) };
  } catch {
    // Another machine's or user's key: the app asks to sign in and unlock again.
    return { gone: true };
  }
}
