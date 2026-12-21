import { m } from './i18n';
import {
  KdfMemoryError,
  WrongPassphraseError,
  type KeyBlob,
  type LoginKeys,
  type LoginParams,
} from '@ensydo/kernel';
import type { KdfRequest, KdfResponse } from './kdf.worker';

type Req = KdfRequest extends infer R ? (R extends KdfRequest ? Omit<R, 'id'> : never) : never;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<
  number,
  { resolve: (res: KdfResponse) => void; reject: (err: Error) => void }
>();

/** The worker crashed or couldn't load (e.g. WebAssembly or memory): fail every waiting call. */
function fail(message: string) {
  worker?.terminate();
  worker = undefined;
  for (const { reject } of waiting.values()) reject(new Error(message));
  waiting.clear();
}

function run(req: Req): Promise<KdfResponse> {
  if (!worker) {
    worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<KdfResponse>) => {
      waiting.get(e.data.id)?.resolve(e.data);
      waiting.delete(e.data.id);
      // WebAssembly memory never shrinks: after Argon2id the worker holds its 256 MiB (DEFAULT_KDF)
      // until it ends, so it ends once nothing waits; the next job starts a new one.
      if (!waiting.size) {
        worker?.terminate();
        worker = undefined;
      }
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      fail(m.kdf_failed());
    };
    worker.onmessageerror = () => fail(m.kdf_failed());
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ ...req, id });
  });
}

function check(res: KdfResponse): asserts res is Extract<KdfResponse, { ok: true }> {
  if (res.ok) return;
  if (res.wrongPassphrase) throw new WrongPassphraseError();
  if (res.noMemory) {
    // Screens show an error's message: what to do instead.
    const err = new KdfMemoryError();
    err.message = m.kdf_no_memory();
    throw err;
  }
  throw new Error(res.message);
}

/**
 * Unwraps a passphrase slot's master key (local mode's profiles from the time of the lock);
 * throws WrongPassphraseError for a wrong passphrase.
 */
export async function unwrapInWorker(blob: KeyBlob, passphrase: string): Promise<Uint8Array> {
  const res = await run({ op: 'unwrap', blob, passphrase });
  check(res);
  return res.masterKey!;
}

/**
 * The keys a password account's password gives (Argon2id in a Web Worker) with the account's
 * parameters (POST /api/auth/password/params, or a login slot's: core loginSlotParams): `authKey`
 * is what the server gets instead of the password, `wrapKey` unlocks the data and stays on the
 * device; `old` the same from todo's labels, for an account from before (core
 * deriveAllLoginKeys).
 */
export async function loginKeysInWorker(
  email: string,
  password: string,
  params: LoginParams,
): Promise<LoginKeys> {
  const res = await run({ op: 'login', email, password, params });
  check(res);
  return res.login!;
}

/**
 * Keys for a new password, or the same password on stronger parameters: core DEFAULT_KDF, or
 * what this device can allocate (core newLoginKeys); `kdf` says which.
 */
export async function newLoginKeysInWorker(email: string, password: string): Promise<LoginKeys> {
  const res = await run({ op: 'newLogin', email, password });
  check(res);
  return res.login!;
}
