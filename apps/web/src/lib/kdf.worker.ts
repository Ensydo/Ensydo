// Argon2id is slow on purpose; running it here keeps the UI responsive while unlocking.
import {
  deriveAllLoginKeys,
  KdfMemoryError,
  newLoginKeys,
  openPassphraseSlot,
  WrongPassphraseError,
  type KeyBlob,
  type LoginKeys,
  type LoginParams,
} from '@ensydo/kernel';

export type KdfRequest =
  | { id: number; op: 'unwrap'; blob: KeyBlob; passphrase: string }
  | { id: number; op: 'login'; email: string; password: string; params: LoginParams }
  | { id: number; op: 'newLogin'; email: string; password: string };

export type KdfResponse =
  | {
      id: number;
      ok: true;
      masterKey?: Uint8Array;
      login?: LoginKeys;
    }
  | {
      id: number;
      ok: false;
      wrongPassphrase: boolean;
      /** Argon2id couldn't allocate the memory the parameters ask for (core KdfMemoryError) */
      noMemory?: boolean;
      message: string;
    };

self.onmessage = async (e: MessageEvent<KdfRequest>) => {
  const req = e.data;
  try {
    if (req.op === 'login') {
      const login = await deriveAllLoginKeys(req.email, req.password, req.params);
      self.postMessage({ id: req.id, ok: true, login } satisfies KdfResponse);
    } else if (req.op === 'newLogin') {
      const login = await newLoginKeys(req.email, req.password);
      self.postMessage({ id: req.id, ok: true, login } satisfies KdfResponse);
    } else {
      // Local mode's profiles from the time of the lock (account.svelte.ts unlock).
      const { masterKey } = await openPassphraseSlot(req.blob, req.passphrase);
      self.postMessage({ id: req.id, ok: true, masterKey } satisfies KdfResponse);
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      wrongPassphrase: err instanceof WrongPassphraseError,
      noMemory: err instanceof KdfMemoryError,
      message: err instanceof Error ? err.message : String(err),
    } satisfies KdfResponse);
  }
};
