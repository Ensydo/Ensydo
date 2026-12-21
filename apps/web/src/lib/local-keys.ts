import { fromBase64, type KeyBlob, type RecoverySlot } from '@ensydo/kernel';
import { keyVault } from './local-key';

/**
 * Local mode (no account, no server; docs/decisions.md): no lock, so
 * the master key is kept here as it is, next to the records it encrypts nothing of (they are
 * decrypted in IndexedDB too), with the recovery slot backups carry. `recoveryKnown`: its
 * recovery key was shown to the user. The one made at the first start never is (the recovery key
 * is shown once backups or sync are turned on), so until then the slot opens for nobody.
 *
 * In the Android and desktop apps the master key is wrapped by the Keystore / OS keyring
 * (`ks1:`, native/vault.ts) once the recovery key is known (P2OTtf8o): moved to another device
 * (or with the keyring lost), the vault can't open it and the recovery key does, once. Until the
 * recovery key is known it stays as it is: wrapped, a lost vault key would lose the data.
 */
export const LOCAL_KEYS_META = 'localKeys';
/** What the vault writes in front of a wrapped value (native/vault.ts) */
export const VAULTED = 'ks1:';
export interface LocalKeys {
  masterKey: string;
  recovery: RecoverySlot;
  recoveryKnown: boolean;
}
/**
 * Older local profiles (from when there was a lock) kept a key blob locked
 * with a passphrase instead. They unlock once with it (or the recovery key), then become
 * LocalKeys; until then this stays as it is.
 */
export interface LockedLocalKeys {
  blob: KeyBlob;
  recoveryKnown: boolean;
}

/**
 * The master key of local keys as stored (LocalKeys), opened by this device's vault where it's
 * wrapped. Null for a profile from the time of the lock (LockedLocalKeys) and for one the vault
 * doesn't open (another device's, or the keyring lost its key): the recovery key opens those.
 */
export async function openLocalMasterKey(
  keys: LocalKeys | LockedLocalKeys,
): Promise<Uint8Array | null> {
  if ('blob' in keys) return null;
  if (!keys.masterKey.startsWith(VAULTED)) return await fromBase64(keys.masterKey);
  const vault = keyVault();
  let plain: string | null;
  try {
    plain = vault ? await vault.unwrap(keys.masterKey) : null;
  } catch {
    plain = null;
  }
  return plain ? await fromBase64(plain) : null;
}
