import {
  bindDevice as bind,
  isBound as bound,
  unbindDevice as unbind,
  unlockFromSession as unlock,
  unlockOnDevice as unlockHere,
  type StorageAdapter,
} from '@ensydo/kernel';
import { account } from './api';
import { vaultMeta } from './native/vault';

type Meta = Pick<StorageAdapter, 'getMeta' | 'setMeta'>;

// Session-bound unlock (see core's account.ts), on this app's API calls. In the Android app, the
// sealed master key is bound to the phone too (native/vault.ts).

export const isBound = (storage: Meta) => bound(vaultMeta(storage));

export const bindDevice = (storage: Meta, userId: string, masterKey: Uint8Array) =>
  bind(vaultMeta(storage), account, userId, masterKey);

export const unlockFromSession = (
  storage: Meta,
  userId: string,
  sessionKey?: Promise<string | null>,
) => unlock(vaultMeta(storage), account, userId, sessionKey);

/** The master key from the device alone (offline-first start); undefined without a device copy */
export const unlockOnDevice = (storage: Meta, userId: string) =>
  unlockHere(vaultMeta(storage), userId);

export const unbindDevice = (storage: Meta) => unbind(vaultMeta(storage));
