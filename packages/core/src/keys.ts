import { base32crockford } from '@scure/base';
import * as v from 'valibot';
import { concat, fromBase64, toBase64, utf8 } from './encoding';
import {
  KdfParamsSchema,
  KeyBlobSchema,
  LoginParamsSchema,
  type KdfParams,
  type KeyBlob,
  type LoginParams,
  type LoginSlot,
  type PasskeySlot,
  type PassphraseSlot,
  type RecoverySlot,
} from './protocol';
import { formatUuid, newId } from './ids';
import { OLD_AAD, OLD_LABELS, openOldPasskeySlot } from './legacy-labels';
import { sodium } from './sodium';
import type * as Pq from './pq';
import { randomBytes } from './host';

/** The post-quantum parts (X-Wing), loaded on first use: never on the app's start path. */
let pqReady: Promise<typeof Pq> | undefined;
const pq = () =>
  (pqReady ??= Promise.all([import('./pq'), sodium()]).then(([m, s]) => {
    m.init(s, { WrongSenderError, WrongDeviceLinkError });
    return m;
  }));

export const KEY_BYTES = 32;

export class WrongPassphraseError extends Error {
  constructor() {
    super('Wrong passphrase');
    this.name = 'WrongPassphraseError';
  }
}

export class WrongRecoveryKeyError extends Error {
  constructor(message = "That recovery key doesn't match this account") {
    super(message);
    this.name = 'WrongRecoveryKeyError';
  }
}

export class WrongPasskeyError extends Error {
  constructor() {
    super("This passkey doesn't unlock this account");
    this.name = 'WrongPasskeyError';
  }
}

const MiB = 1024 * 1024;

/**
 * What a passphrase slot is wrapped with: Argon2id with 3 passes and 256 MiB (libsodium's
 * MODERATE), ~0.7–0.9 s in WebAssembly on a desktop, a few seconds on a slow phone. A device that
 * can't allocate that much steps down (wrapMasterKey). Slots record their own parameters, so
 * slots from before (64 MiB) still open, and are wrapped again at their next unlock
 * (strongEnough).
 */
export const DEFAULT_KDF: KdfParams = {
  alg: 'argon2id13',
  opslimit: 3,
  memlimit: 256 * MiB,
};

/** The least memory a passphrase slot is wrapped with: what every slot had before the setting existed. */
export const KDF_FLOOR_MEMLIMIT = 64 * MiB;

/**
 * The parameters to try, strongest first: DEFAULT_KDF, then half the memory and twice the passes
 * (the same work), down to KDF_FLOOR_MEMLIMIT.
 */
export function kdfFallbacks(target: KdfParams = DEFAULT_KDF): KdfParams[] {
  const out: KdfParams[] = [];
  for (
    let p = target;
    p.memlimit >= KDF_FLOOR_MEMLIMIT;
    p = { ...p, opslimit: p.opslimit * 2, memlimit: p.memlimit / 2 }
  )
    out.push(p);
  return out.length ? out : [target];
}

/**
 * Whether a passphrase slot's parameters are as strong as DEFAULT_KDF's: as much work (passes ×
 * memory) with at least the floor's memory. A slot from a device that had to step down counts,
 * so a stronger device never wraps it again with more memory than that device has.
 */
export const strongEnough = (kdf: KdfParams, target: KdfParams = DEFAULT_KDF) =>
  kdf.memlimit >= KDF_FLOOR_MEMLIMIT &&
  kdf.opslimit * kdf.memlimit >= target.opslimit * target.memlimit;

/**
 * Argon2id ran out of memory: the device couldn't allocate what the parameters ask for. Opening a
 * slot can't step down (its parameters are fixed): the recovery key, a passkey or another device
 * unlocks then.
 */
export class KdfMemoryError extends Error {
  constructor() {
    super('Not enough memory for Argon2id');
    this.name = 'KdfMemoryError';
  }
}

const AAD_PASSPHRASE = utf8('ensydo key blob v2 passphrase');
const AAD_RECOVERY = utf8('ensydo key blob v2 recovery');
const AAD_LOGIN = utf8('ensydo key blob v2 login');

/**
 * What a key slot sealed with these labels says (`labels`, outside its ciphertext, so the server
 * can count the slots still on the old ones): a slot without it was sealed with todo's labels
 * (legacy-labels.ts), which open it until it's sealed again.
 */
export const SLOT_LABELS = 2;
const tagged = <T extends object>(slot: T) =>
  ({ ...slot, labels: SLOT_LABELS }) as T & {
    labels: typeof SLOT_LABELS;
  };
/** Whether a key slot was sealed with todo's labels (legacy-labels.ts) and wants sealing again. */
export const oldSlot = (slot: { labels?: number }) => slot.labels !== SLOT_LABELS;

/** A random 32-byte key: the master key or a space key. */
export async function generateKey(): Promise<Uint8Array> {
  return randomBytes(KEY_BYTES);
}

export async function deriveKek(
  passphrase: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<Uint8Array> {
  const s = await sodium();
  try {
    return s.crypto_pwhash(
      KEY_BYTES,
      utf8(passphrase.normalize('NFKC')),
      salt,
      params.opslimit,
      params.memlimit,
      s.crypto_pwhash_ALG_ARGON2ID13,
    );
  } catch (err) {
    // libsodium.js says this when crypto_pwhash fails, which for parameters within its limits
    // (KdfParamsSchema) means the memory couldn't be allocated (WebAssembly's grow failed).
    if (err instanceof Error && err.message === 'invalid usage') throw new KdfMemoryError();
    throw err;
  }
}

/** XChaCha20-Poly1305 with a random nonce (also legacy-labels.ts's). */
export async function seal(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array) {
  const s = await sodium();
  const nonce = randomBytes(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ciphertext = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad, null, nonce, key);
  return { nonce: await toBase64(nonce), ciphertext: await toBase64(ciphertext) };
}

/** Returns undefined if the key or the AAD don't match. */
export async function open(
  key: Uint8Array,
  sealed: { nonce: string; ciphertext: string },
  aad: Uint8Array,
): Promise<Uint8Array | undefined> {
  const s = await sodium();
  try {
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      await fromBase64(sealed.ciphertext),
      aad,
      await fromBase64(sealed.nonce),
      key,
    );
  } catch {
    return undefined;
  }
}

/**
 * Encrypts the master key with a key derived from the passphrase (slow: Argon2id). A device that
 * can't allocate `params`' memory steps down (kdfFallbacks); the slot says what ran. Throws
 * KdfMemoryError when not even the floor fits.
 */
export async function wrapMasterKey(
  masterKey: Uint8Array,
  passphrase: string,
  params: KdfParams = DEFAULT_KDF,
): Promise<PassphraseSlot> {
  const s = await sodium();
  const salt = randomBytes(s.crypto_pwhash_SALTBYTES);
  let kek: Uint8Array | undefined;
  for (const tried of kdfFallbacks(params)) {
    try {
      kek = await deriveKek(passphrase, salt, tried);
      params = tried;
      break;
    } catch (err) {
      if (!(err instanceof KdfMemoryError)) throw err;
    }
  }
  if (!kek) throw new KdfMemoryError();
  try {
    return tagged({
      kdf: params,
      salt: await toBase64(salt),
      ...(await seal(kek, masterKey, AAD_PASSPHRASE)),
    });
  } finally {
    s.memzero(kek);
  }
}

/**
 * Password accounts use one password for login and unlock, like Bitwarden: Argon2id (salted with
 * the email, so it runs before login) gives two keys: `authKey` goes to the server instead of the
 * password, `wrapKey` encrypts the master key and stays on the device. Each account has its own
 * parameters, which the server hands out before login (POST /api/auth/password/params) and the
 * login slot records: new accounts get DEFAULT_KDF (newLoginKeys), and accounts from before move
 * to it at their next login (the app's Account.strengthenLogin). LOGIN_KDF (3 passes, 64 MiB) is
 * what every account had before the login parameters, and still has on a server without that route.
 */
export const LOGIN_KDF: KdfParams = { alg: 'argon2id13', opslimit: 3, memlimit: 64 * MiB };

/** What a server without POST /api/auth/password/params (404) has for every account. */
export const PARAMS_BEFORE: LoginParams = { kdf: LOGIN_KDF, labels: 1 };

export const sameKdf = (a: KdfParams, b: KdfParams) =>
  a.alg === b.alg && a.opslimit === b.opslimit && a.memlimit === b.memlimit;

/**
 * Whether login parameters are fit to derive with or to store: at least LOGIN_KDF's work with at
 * least the floor's memory, and within KdfParamsSchema's bounds. A server can't talk a client
 * into a cheaper hash of the password than everyone had before (clients check what /params says),
 * and a client can't give an account parameters other devices would refuse (the server checks).
 */
export const acceptableLoginKdf = (kdf: KdfParams) =>
  v.is(KdfParamsSchema, kdf) && strongEnough(kdf, LOGIN_KDF);

/** A server's answer to POST /api/auth/password/params, if it's one to derive with. */
export function checkedLoginParams(answer: unknown): LoginParams | null {
  const parsed = v.safeParse(LoginParamsSchema, answer);
  return parsed.success && acceptableLoginKdf(parsed.output.kdf) ? parsed.output : null;
}

/** The parameters a login slot's wrapKey was derived with. */
export const loginSlotKdf = (slot: LoginSlot): KdfParams => slot.kdf ?? LOGIN_KDF;

export async function deriveLoginKeys(
  email: string,
  password: string,
  kdf: KdfParams,
): Promise<{ authKey: string; wrapKey: Uint8Array }> {
  return loginKeysWith(email, password, LOGIN_LABELS, kdf);
}

/**
 * Keys for a new login password, or the same password's on stronger parameters (the move):
 * `target` (DEFAULT_KDF), or less memory and more passes on a device that can't allocate it
 * (kdfFallbacks, as wrapMasterKey). `kdf` says what ran; the server stores it with the hash.
 * Throws KdfMemoryError when not even the floor fits.
 */
export async function newLoginKeys(
  email: string,
  password: string,
  target: KdfParams = DEFAULT_KDF,
): Promise<{ authKey: string; wrapKey: Uint8Array; kdf: KdfParams }> {
  for (const kdf of kdfFallbacks(target)) {
    try {
      return { ...(await deriveLoginKeys(email, password, kdf)), kdf };
    } catch (err) {
      if (!(err instanceof KdfMemoryError)) throw err;
    }
  }
  throw new KdfMemoryError();
}

/** The salt and the two contexts of deriveLoginKeys (todo's are in legacy-labels.ts). */
export interface LoginLabels {
  salt: string;
  auth: string;
  wrap: string;
}
const LOGIN_LABELS: LoginLabels = { salt: 'ensydo login salt', auth: 'ensyauth', wrap: 'ensywrap' };

export async function loginKeysWith(
  email: string,
  password: string,
  labels: LoginLabels,
  kdf: KdfParams,
): Promise<{ authKey: string; wrapKey: Uint8Array }> {
  const s = await sodium();
  const salt = s.crypto_generichash(
    s.crypto_pwhash_SALTBYTES,
    concat(utf8(`${labels.salt}\0`), utf8(email.trim().toLowerCase())),
    null,
  );
  const stretched = await deriveKek(password, salt, kdf);
  try {
    const auth = s.crypto_kdf_derive_from_key(KEY_BYTES, 1, labels.auth, stretched);
    const wrapKey = s.crypto_kdf_derive_from_key(KEY_BYTES, 2, labels.wrap, stretched);
    return { authKey: await toBase64(auth), wrapKey };
  } finally {
    s.memzero(stretched);
  }
}

/**
 * Encrypts the master key with the login password's wrapKey (fast: already derived). `kdf` is
 * what the wrapKey was derived with; a slot on LOGIN_KDF doesn't say it (as before the parameters were stored, so
 * older apps read it the same).
 */
export async function wrapWithLoginKey(
  masterKey: Uint8Array,
  wrapKey: Uint8Array,
  kdf: KdfParams,
): Promise<LoginSlot> {
  return tagged({
    login: true as const,
    ...(sameKdf(kdf, LOGIN_KDF) ? {} : { kdf }),
    ...(await seal(wrapKey, masterKey, AAD_LOGIN)),
  });
}

/**
 * Throws WrongPassphraseError if the key doesn't match (e.g. the password was reset). A slot
 * sealed with todo's labels opens with `oldWrapKey` (the same password's, legacy-labels.ts
 * deriveOldLoginKeys) only.
 */
export async function unwrapWithLoginKey(
  blob: KeyBlob,
  wrapKey: Uint8Array,
  oldWrapKey?: Uint8Array,
): Promise<Uint8Array> {
  const slot = v.parse(KeyBlobSchema, blob).passphrase;
  if (!('login' in slot)) throw new WrongPassphraseError();
  const mk = oldSlot(slot)
    ? oldWrapKey && (await open(oldWrapKey, slot, OLD_AAD.login))
    : await open(wrapKey, slot, AAD_LOGIN);
  if (!mk) throw new WrongPassphraseError();
  return mk;
}

/** Whether the blob is unlocked by the login password rather than a separate passphrase. */
export const usesLoginKey = (blob: KeyBlob) => 'login' in blob.passphrase;

/** Throws WrongPassphraseError if the passphrase doesn't match. */
export async function unwrapMasterKey(blob: KeyBlob, passphrase: string): Promise<Uint8Array> {
  return (await openPassphraseSlot(blob, passphrase)).masterKey;
}

/**
 * The master key from the passphrase slot, and for a slot sealed with todo's labels the same
 * slot sealed again with Ensydo's (`relabeled`: same salt, so the same Argon2 run, a new nonce;
 * opened again before it's handed out), for the caller to save. Throws WrongPassphraseError.
 */
export async function openPassphraseSlot(
  blob: KeyBlob,
  passphrase: string,
): Promise<{ masterKey: Uint8Array; relabeled: PassphraseSlot | null }> {
  const s = await sodium();
  const parsed = v.parse(KeyBlobSchema, blob).passphrase;
  if ('login' in parsed) throw new WrongPassphraseError();
  const slot = parsed;
  const kek = await deriveKek(passphrase, await fromBase64(slot.salt), slot.kdf);
  try {
    const old = oldSlot(slot);
    const mk = await open(kek, slot, old ? OLD_AAD.passphrase : AAD_PASSPHRASE);
    if (!mk) throw new WrongPassphraseError();
    if (!old) return { masterKey: mk, relabeled: null };
    const relabeled = tagged({
      kdf: slot.kdf,
      salt: slot.salt,
      ...(await seal(kek, mk, AAD_PASSPHRASE)),
    });
    const check = await open(kek, relabeled, AAD_PASSPHRASE);
    return {
      masterKey: mk,
      relabeled: check && s.memcmp(check, mk) ? relabeled : null,
    };
  } finally {
    s.memzero(kek);
  }
}

// Recovery keys: 20 random bytes (160 bits) in Crockford base32, 32 characters in groups of 4.
// High-entropy, so a fast hash is enough to derive the wrapping key; no Argon2 needed.
const RECOVERY_BYTES = 20;

/** A new random recovery key, formatted for display: "ABCD-EFGH-…" (8 groups of 4). */
export async function generateRecoveryKey(): Promise<string> {
  return formatRecoveryKey(base32crockford.encode(randomBytes(RECOVERY_BYTES)));
}

const formatRecoveryKey = (chars: string) => chars.match(/.{1,4}/g)!.join('-');

/**
 * Parses a recovery key as typed or pasted: ignores case, spaces and dashes, and reads the
 * look-alikes O, I and L as 0, 1 and 1. Throws WrongRecoveryKeyError if it can't be one.
 */
export function parseRecoveryKey(input: string): Uint8Array {
  const chars = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  let bytes: Uint8Array | undefined;
  try {
    bytes = chars.length === 32 ? base32crockford.decode(chars) : undefined;
  } catch {
    // Not Crockford base32 (e.g. a U).
  }
  if (bytes?.length !== RECOVERY_BYTES) {
    throw new WrongRecoveryKeyError('A recovery key has 32 letters and digits');
  }
  return bytes;
}

/** True if two inputs are the same recovery key, however they were typed. */
export function sameRecoveryKey(a: string, b: string): boolean {
  try {
    return (
      base32crockford.encode(parseRecoveryKey(a)) === base32crockford.encode(parseRecoveryKey(b))
    );
  } catch {
    return false;
  }
}

/** The key a recovery key wraps the master key with; `label`: todo's for an old slot. */
export async function recoveryWrappingKey(
  recoveryKey: string,
  label = 'ensydo recovery key v1',
): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_generichash(KEY_BYTES, parseRecoveryKey(recoveryKey), utf8(label));
}

export async function wrapWithRecoveryKey(
  masterKey: Uint8Array,
  recoveryKey: string,
): Promise<RecoverySlot> {
  return tagged(await seal(await recoveryWrappingKey(recoveryKey), masterKey, AAD_RECOVERY));
}

/** Throws WrongRecoveryKeyError if the recovery key doesn't match. */
export async function unwrapWithRecoveryKey(
  blob: KeyBlob,
  recoveryKey: string,
): Promise<Uint8Array> {
  return unwrapRecoverySlot(blob.recovery, recoveryKey);
}

/**
 * The same with the slot alone (a backup holds only this one). A slot sealed with todo's labels
 * (any backup made before the rename to Ensydo) opens with them, for good.
 */
export async function unwrapRecoverySlot(
  slot: RecoverySlot,
  recoveryKey: string,
): Promise<Uint8Array> {
  const mk = oldSlot(slot)
    ? await open(
        await recoveryWrappingKey(recoveryKey, OLD_LABELS.recoveryKey),
        slot,
        OLD_AAD.recovery,
      )
    : await open(await recoveryWrappingKey(recoveryKey), slot, AAD_RECOVERY);
  if (!mk) throw new WrongRecoveryKeyError();
  return mk;
}

/**
 * The input of every passkey's PRF (WebAuthn `prf` extension, `eval.first`): one constant, so
 * the same request both signs in and unlocks, whichever passkey the user picks. The browser
 * hashes it with a WebAuthn-specific prefix before it reaches the authenticator. Requests ask for
 * todo's too (`eval.second`, legacy-labels.ts OLD_PASSKEY_PRF_INPUT), which opens a slot sealed
 * before the rename to Ensydo.
 */
export const PASSKEY_PRF_INPUT = utf8('ensydo unlock v1');

/**
 * The key that wraps the master key for a passkey, from its PRF output (32 bytes, high-entropy,
 * so a KDF without stretching is enough).
 */
export async function passkeyWrappingKey(
  prfOutput: Uint8Array,
  context = 'ensypkey',
): Promise<Uint8Array> {
  const s = await sodium();
  if (prfOutput.length !== s.crypto_kdf_KEYBYTES) throw new WrongPasskeyError();
  return s.crypto_kdf_derive_from_key(KEY_BYTES, 1, context, prfOutput);
}

/** AAD of a passkey slot: bound to its credential, so slots can't be swapped between passkeys. */
const passkeyAad = (credentialId: string) => utf8(`ensydo key blob v2 passkey\0${credentialId}`);

/** Encrypts the master key for a passkey, with the PRF output it gave for PASSKEY_PRF_INPUT. */
export async function wrapWithPasskey(
  masterKey: Uint8Array,
  prfOutput: Uint8Array,
  credentialId: string,
): Promise<PasskeySlot> {
  const key = await passkeyWrappingKey(prfOutput);
  try {
    return tagged(await seal(key, masterKey, passkeyAad(credentialId)));
  } finally {
    (await sodium()).memzero(key);
  }
}

/**
 * Throws WrongPasskeyError if the PRF output doesn't open the slot. A slot sealed with todo's
 * labels opens with the output for todo's input only (`oldPrfOutput`, the request's `second`).
 */
export async function unwrapWithPasskey(
  slot: PasskeySlot,
  prfOutput: Uint8Array,
  credentialId: string,
  oldPrfOutput?: Uint8Array | null,
): Promise<Uint8Array> {
  if (oldSlot(slot)) {
    if (!oldPrfOutput) throw new WrongPasskeyError();
    return openOldPasskeySlot(slot, oldPrfOutput, credentialId);
  }
  const key = await passkeyWrappingKey(prfOutput);
  try {
    const mk = await open(key, slot, passkeyAad(credentialId));
    if (!mk) throw new WrongPasskeyError();
    return mk;
  } finally {
    (await sodium()).memzero(key);
  }
}

export class WrongDeviceLinkError extends Error {
  constructor() {
    super("This code didn't come from this account's other device");
    this.name = 'WrongDeviceLinkError';
  }
}

/**
 * Adding a device from an unlocked one (device link v2, oy3ABmLw; pq.ts has how): the new device
 * makes a one-time X-Wing key pair, posts the public key with its link and shows only the key's
 * hash (deviceLinkKeyHash) in a QR code; the unlocked device fetches the key, checks it against
 * the hash and seals the master key to it. The KEM loads on first use (pq.ts).
 */
export const newDeviceLinkKey: typeof Pq.newDeviceLinkKey = async () =>
  (await pq()).newDeviceLinkKey();
export const deviceLinkKeyHash: typeof Pq.deviceLinkKeyHash = async (...a) =>
  (await pq()).deviceLinkKeyHash(...a);
export const deviceLinkSecret: typeof Pq.deviceLinkSecret = async () =>
  (await pq()).deviceLinkSecret();
export const sealForDevice: typeof Pq.sealForDevice = async (...a) =>
  (await pq()).sealForDevice(...a);
export const openFromDevice: typeof Pq.openFromDevice = async (...a) =>
  (await pq()).openFromDevice(...a);

export class WrongAgentCodeError extends Error {
  constructor() {
    super("This code isn't valid (any more), or isn't for this agent");
    this.name = 'WrongAgentCodeError';
  }
}

/** What a pairing hands an agent, encrypted with the code's key (docs/decisions.md). */
const AgentPairingPayloadSchema = v.object({
  v: v.literal(1),
  agentId: v.string(),
  /** The agent's master key, base64 */
  masterKey: v.pipe(v.string(), v.base64()),
  /** What its owner called it */
  name: v.pipe(v.string(), v.maxLength(200)),
  /** Its owner, whose keys the agent pins (the post-quantum one since oy3ABmLw) */
  owner: v.object({
    id: v.string(),
    email: v.nullable(v.string()),
    publicKey: v.string(),
    kemPublicKey: v.optional(v.string()),
  }),
});
export type AgentPairingPayload = v.InferOutput<typeof AgentPairingPayloadSchema>;

/** The code's two keys: `auth` (shown to the server, which keeps its hash) and `key` (never sent). */
async function agentCodeKeys(code: string): Promise<{ auth: string; key: Uint8Array }> {
  const s = await sodium();
  let secret: Uint8Array;
  try {
    secret = s.from_base64(code.trim(), s.base64_variants.URLSAFE_NO_PADDING);
  } catch {
    throw new WrongAgentCodeError();
  }
  if (secret.length !== s.crypto_kdf_KEYBYTES) throw new WrongAgentCodeError();
  const auth = s.crypto_kdf_derive_from_key(32, 1, 'ensypair', secret);
  const key = s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'ensypair', secret);
  s.memzero(secret);
  return { auth: await toBase64(auth), key };
}

const agentPairingAad = (agentId: string) => utf8(`ensydo agent pairing v1\0${agentId}`);

/**
 * A one-time code that pairs an agent: the code (base64url, 32 random bytes) for the agent's
 * machine, `auth` for the server and the payload sealed with the code's other key.
 */
export async function newAgentPairing(
  payload: AgentPairingPayload,
): Promise<{ code: string; auth: string; sealed: SealedKey }> {
  const s = await sodium();
  const code = s.to_base64(
    randomBytes(s.crypto_kdf_KEYBYTES),
    s.base64_variants.URLSAFE_NO_PADDING,
  );
  const { auth, key } = await agentCodeKeys(code);
  try {
    const sealed = await seal(key, utf8(JSON.stringify(payload)), agentPairingAad(payload.agentId));
    return { code, auth, sealed };
  } finally {
    s.memzero(key);
  }
}

/** What the agent shows the server for its code; throws WrongAgentCodeError for a malformed one. */
export async function agentPairingAuth(code: string): Promise<string> {
  const { auth, key } = await agentCodeKeys(code);
  (await sodium()).memzero(key);
  return auth;
}

/**
 * Opens a pairing with its code. Throws WrongAgentCodeError unless it was sealed with this code
 * for `agentId` (the agent the server gave the session for).
 */
export async function openAgentPairing(
  code: string,
  agentId: string,
  sealed: SealedKey,
): Promise<AgentPairingPayload> {
  const { key } = await agentCodeKeys(code);
  try {
    const plain = await open(key, sealed, agentPairingAad(agentId));
    if (!plain) throw new WrongAgentCodeError();
    const payload = v.safeParse(
      AgentPairingPayloadSchema,
      JSON.parse(new TextDecoder().decode(plain)),
    );
    if (!payload.success || payload.output.agentId !== agentId) throw new WrongAgentCodeError();
    return payload.output;
  } finally {
    (await sodium()).memzero(key);
  }
}

export class WrongApiKeyError extends Error {
  constructor() {
    super("This isn't an API key of this account (any more)");
    this.name = 'WrongApiKeyError';
  }
}

/** What an API key looks like: the prefix, then 32 random bytes as base64url. */
export const API_KEY_PREFIX = 'ensydo_key_';

/**
 * An API key's two keys (docs/crypto.md, "API keys"), like a pairing code's: `auth` (shown to the
 * server, which keeps its hash) and `key` (seals the master key; never sent).
 */
async function apiKeyKeys(apiKey: string): Promise<{ auth: string; key: Uint8Array }> {
  const s = await sodium();
  const text = apiKey.trim();
  if (!text.startsWith(API_KEY_PREFIX)) throw new WrongApiKeyError();
  let secret: Uint8Array;
  try {
    secret = s.from_base64(text.slice(API_KEY_PREFIX.length), s.base64_variants.URLSAFE_NO_PADDING);
  } catch {
    throw new WrongApiKeyError();
  }
  if (secret.length !== s.crypto_kdf_KEYBYTES) throw new WrongApiKeyError();
  const auth = s.crypto_kdf_derive_from_key(32, 1, 'ensyakey', secret);
  const key = s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'ensyakey', secret);
  s.memzero(secret);
  return { auth: await toBase64(auth), key };
}

const apiKeyAad = (userId: string, keyId: string) => utf8(`ensydo api key v1\0${userId}\0${keyId}`);
const apiKeyNameAad = (keyId: string) => utf8(`ensydo api key name v1\0${keyId}`);

/** The key API key names are sealed with: `crypto_kdf(MK, 2, "ensyakey")`. */
async function apiKeyNameKey(masterKey: Uint8Array): Promise<Uint8Array> {
  return (await sodium()).crypto_kdf_derive_from_key(KEY_BYTES, 2, 'ensyakey', masterKey);
}

/**
 * A new API key for `userId`: `apiKey` to show once, and for POST /api/api-keys its `id`, `auth`,
 * the master key sealed with the key's other half, and the name sealed with the master key.
 */
export async function newApiKey(
  userId: string,
  masterKey: Uint8Array,
  name: string,
): Promise<{ apiKey: string; id: string; auth: string; sealed: SealedKey; name: SealedKey }> {
  const s = await sodium();
  const id = await newId();
  const apiKey =
    API_KEY_PREFIX +
    s.to_base64(randomBytes(s.crypto_kdf_KEYBYTES), s.base64_variants.URLSAFE_NO_PADDING);
  const { auth, key } = await apiKeyKeys(apiKey);
  try {
    const sealed = await seal(key, masterKey, apiKeyAad(userId, id));
    return { apiKey, id, auth, sealed, name: await sealApiKeyName(masterKey, id, name) };
  } finally {
    s.memzero(key);
  }
}

/** What a script shows the server for its key; throws WrongApiKeyError for a malformed one. */
export async function apiKeyAuth(apiKey: string): Promise<string> {
  const { auth, key } = await apiKeyKeys(apiKey);
  (await sodium()).memzero(key);
  return auth;
}

/**
 * Opens the master key the server handed out for an API key. Throws WrongApiKeyError unless it
 * was sealed with this key for `userId` and `keyId` (what the server gave the session for).
 */
export async function openApiKey(
  apiKey: string,
  userId: string,
  keyId: string,
  sealed: SealedKey,
): Promise<Uint8Array> {
  const { key } = await apiKeyKeys(apiKey);
  try {
    const masterKey = await open(key, sealed, apiKeyAad(userId, keyId));
    if (masterKey?.length !== KEY_BYTES) throw new WrongApiKeyError();
    return masterKey;
  } finally {
    (await sodium()).memzero(key);
  }
}

/** An API key's name, sealed with a key derived from the master key (the server can't read it). */
export async function sealApiKeyName(
  masterKey: Uint8Array,
  keyId: string,
  name: string,
): Promise<SealedKey> {
  return seal(await apiKeyNameKey(masterKey), utf8(name), apiKeyNameAad(keyId));
}

/** The name of an API key, or null if it doesn't open (not this account's). */
export async function openApiKeyName(
  masterKey: Uint8Array,
  keyId: string,
  sealed: SealedKey,
): Promise<string | null> {
  const plain = await open(await apiKeyNameKey(masterKey), sealed, apiKeyNameAad(keyId));
  return plain ? new TextDecoder().decode(plain) : null;
}

/** What an agent key looks like: the prefix, then 32 random bytes as base64url. */
export const AGENT_KEY_PREFIX = 'ensydo_agent_';

/**
 * An agent key's two keys (docs/crypto-details.md, "Agent keys"), like an API key's: `auth` (shown to the
 * server, which keeps its hash) and `key` (seals the pairing payload; never sent).
 */
async function agentKeyKeys(agentKey: string): Promise<{ auth: string; key: Uint8Array }> {
  const s = await sodium();
  const text = agentKey.trim();
  if (!text.startsWith(AGENT_KEY_PREFIX)) throw new WrongApiKeyError();
  let secret: Uint8Array;
  try {
    secret = s.from_base64(
      text.slice(AGENT_KEY_PREFIX.length),
      s.base64_variants.URLSAFE_NO_PADDING,
    );
  } catch {
    throw new WrongApiKeyError();
  }
  if (secret.length !== s.crypto_kdf_KEYBYTES) throw new WrongApiKeyError();
  const auth = s.crypto_kdf_derive_from_key(32, 1, 'ensyagky', secret);
  const key = s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'ensyagky', secret);
  s.memzero(secret);
  return { auth: await toBase64(auth), key };
}

const agentKeyAad = (agentId: string, keyId: string) =>
  utf8(`ensydo agent key v1\0${agentId}\0${keyId}`);

/**
 * A new agent key: `agentKey` to show once, and for POST /api/agents/:id/keys its `id`, `auth`,
 * the pairing payload sealed with the key's other half (bound to the agent and the key's ID), and
 * the name sealed with the agent's master key (as an API key's name).
 */
export async function newAgentKey(
  payload: AgentPairingPayload,
  name: string,
): Promise<{ agentKey: string; id: string; auth: string; sealed: SealedKey; name: SealedKey }> {
  const s = await sodium();
  const id = await newId();
  const agentKey =
    AGENT_KEY_PREFIX +
    s.to_base64(randomBytes(s.crypto_kdf_KEYBYTES), s.base64_variants.URLSAFE_NO_PADDING);
  const { auth, key } = await agentKeyKeys(agentKey);
  const masterKey = await fromBase64(payload.masterKey);
  try {
    const sealed = await seal(key, utf8(JSON.stringify(payload)), agentKeyAad(payload.agentId, id));
    return { agentKey, id, auth, sealed, name: await sealApiKeyName(masterKey, id, name) };
  } finally {
    s.memzero(key);
    s.memzero(masterKey);
  }
}

/** What an agent's machine shows the server for its key; throws WrongApiKeyError for a malformed one. */
export async function agentKeyAuth(agentKey: string): Promise<string> {
  const { auth, key } = await agentKeyKeys(agentKey);
  (await sodium()).memzero(key);
  return auth;
}

/**
 * Opens the pairing payload the server handed out for an agent key. Throws WrongApiKeyError unless
 * it was sealed with this key for `agentId` and `keyId` (what the server gave the session for).
 */
export async function openAgentKey(
  agentKey: string,
  agentId: string,
  keyId: string,
  sealed: SealedKey,
): Promise<AgentPairingPayload> {
  const { key } = await agentKeyKeys(agentKey);
  try {
    const plain = await open(key, sealed, agentKeyAad(agentId, keyId));
    if (!plain) throw new WrongApiKeyError();
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      throw new WrongApiKeyError();
    }
    const payload = v.safeParse(AgentPairingPayloadSchema, json);
    if (!payload.success || payload.output.agentId !== agentId) throw new WrongApiKeyError();
    return payload.output;
  } finally {
    (await sodium()).memzero(key);
  }
}

/** The record where a person keeps one of their agents (name and master key), one per agent. */
export function agentRecordId(key: IdKeySource, agentId: string): Promise<string> {
  return personalId(key, 'ensydo agent record', agentId);
}

/** A stored, encrypted key: { nonce, ciphertext }, both base64. */
export interface SealedKey {
  nonce: string;
  ciphertext: string;
}

/** Encrypts a key with another one, bound to a context string (e.g. "device:<user id>"). */
export async function sealKey(
  wrappingKey: Uint8Array,
  key: Uint8Array,
  context: string,
): Promise<SealedKey> {
  return seal(wrappingKey, key, utf8(`ensydo sealed key v1\0${context}`));
}

/** Returns undefined if the wrapping key or the context don't match. */
export async function openKey(
  wrappingKey: Uint8Array,
  sealed: SealedKey,
  context: string,
): Promise<Uint8Array | undefined> {
  return (await openKeyLabelled(wrappingKey, sealed, context))?.key;
}

/**
 * openKey, saying whether it was sealed with todo's label (a device's copy from before
 * the rename to Ensydo), so the caller seals it again (sealKey).
 */
export async function openKeyLabelled(
  wrappingKey: Uint8Array,
  sealed: SealedKey,
  context: string,
): Promise<{ key: Uint8Array; old: boolean } | undefined> {
  const key = await open(wrappingKey, sealed, utf8(`ensydo sealed key v1\0${context}`));
  if (key) return { key, old: false };
  const old = await open(wrappingKey, sealed, utf8(`${OLD_LABELS.sealedKey}\0${context}`));
  return old && { key: old, old: true };
}

/**
 * What the personal space's derived record IDs are keyed with: the user's ID key (deriveIdKey), or
 * an engine that has it (SyncEngine.idKey).
 */
export type IdKeySource = Uint8Array | { idKey(): Promise<Uint8Array> };

/** The ID of the record holding a space's key `version`; deterministic, so devices converge on it. */
export function keyRecordId(key: IdKeySource, spaceId: string, version: number): Promise<string> {
  return personalId(key, 'ensydo key record', `${spaceId}:${version}`);
}

/**
 * The ID of the record holding the key a profile share brought for a space (its only version, 1):
 * apart from the list keys' (keyRecordId), so such a key never takes a list's place, and a list's
 * own key can still be stored for that space (tD53bfvE).
 */
export function profileKeyRecordId(key: IdKeySource, spaceId: string): Promise<string> {
  return personalId(key, 'ensydo profile key record', spaceId);
}

/** The ID of the user's settings record in their personal space: one per user, on every device. */
export function settingsRecordId(key: IdKeySource): Promise<string> {
  return personalId(key, 'ensydo settings record', '');
}

/** The record of what the user knows about another user (contact), one per other user. */
export function contactRecordId(key: IdKeySource, userId: string): Promise<string> {
  return personalId(key, 'ensydo contact record', userId);
}

/** The record of up to when the user read a task's comments, one per task. */
export function readRecordId(key: IdKeySource, itemId: string): Promise<string> {
  return personalId(key, 'ensydo read record', itemId);
}

/** The record of whether the user follows a task (activity notifications), one per task. */
export function followRecordId(key: IdKeySource, itemId: string): Promise<string> {
  return personalId(key, 'ensydo follow record', itemId);
}

/** The record of how much of a list's activity the user is notified of, one per list. */
export function notifyRecordId(key: IdKeySource, listId: string): Promise<string> {
  return personalId(key, 'ensydo notify record', listId);
}

/**
 * The record of up to where the user has seen a space's activity, one per space and sync epoch
 * (its seqs belong to one; zDck8KMp). Without an epoch: a server that doesn't say one.
 */
export function seenRecordId(key: IdKeySource, spaceId: string, epoch?: string): Promise<string> {
  return personalId(key, 'ensydo seen record', epoch ? `${spaceId}:${epoch}` : spaceId);
}

/** The record of up to where the user has looked at a space's news in For you (as seenRecordId). */
export function lookedRecordId(key: IdKeySource, spaceId: string, epoch?: string): Promise<string> {
  return personalId(key, 'ensydo looked record', epoch ? `${spaceId}:${epoch}` : spaceId);
}

/**
 * The ID of a record's copy under another task (a comment or subtask left behind by a move,
 * repo/moved.ts): the same on every device that brings it over, so their copies are one record.
 * Not keyed: both IDs are the list's own, it says nothing about anyone.
 */
export function movedRecordId(recordId: string, underId: string): Promise<string> {
  return derivedId('ensydo moved record', `${recordId}:${underId}`);
}

/** The record of the latest reminder of a task the user has seen, one per task. */
export function reminderSeenRecordId(key: IdKeySource, itemId: string): Promise<string> {
  return personalId(key, 'ensydo reminder seen record', itemId);
}

/** The record of one of the user's devices (own-edits.ts), one per device ID. */
export function deviceRecordId(key: IdKeySource, deviceId: string): Promise<string> {
  return personalId(key, 'ensydo device record', deviceId);
}

/**
 * One person's check-ins of a habit in one year (habitLog), in the habit's space: keyed with the
 * user's ID key in the personal space, with the list's (ListFields.idKey) in a list.
 */
export function habitLogRecordId(
  key: Uint8Array,
  habitId: string,
  userId: string,
  year: number,
): Promise<string> {
  return keyedId(key, 'ensydo habit log record', `${habitId}:${userId}:${year}`);
}

/** The user's own parts of a habit (habitPrefs), one per habit. */
export function habitPrefsRecordId(key: IdKeySource, habitId: string): Promise<string> {
  return personalId(key, 'ensydo habit prefs record', habitId);
}

/** The record of whom the user takes for a list's owner (owner), one per list. */
export function ownerRecordId(key: IdKeySource, listId: string): Promise<string> {
  return personalId(key, 'ensydo owner record', listId);
}

/**
 * The record of an address the user invited to a list by email (invited), one per list and
 * address (lower-cased).
 */
export function invitedRecordId(key: IdKeySource, listId: string, email: string): Promise<string> {
  return personalId(key, 'ensydo invited record', `${listId}:${email}`);
}

/**
 * The record of a list invitation the user accepted the request for (expected), one per list and
 * inviter.
 */
export function expectedRecordId(key: IdKeySource, listId: string, from: string): Promise<string> {
  return personalId(key, 'ensydo expected record', `${listId}:${from}`);
}

/** The record of a list's live read-only link (viewLink), one per list. */
export function viewLinkRecordId(key: IdKeySource, listId: string): Promise<string> {
  return personalId(key, 'ensydo view link record', listId);
}

/** The record of someone in a shared list (member), in the list's space, one per person. */
export function memberRecordId(listIdKey: Uint8Array, userId: string): Promise<string> {
  return keyedId(listIdKey, 'ensydo member record', userId);
}

/**
 * The ID of the area foldAreas makes from a list with lists inside (nesting.ts): the same on all
 * of the user's devices, so two of them folding at once make one area.
 */
export function foldedAreaId(key: IdKeySource, listId: string): Promise<string> {
  return personalId(key, 'ensydo folded area record', listId);
}

/**
 * The ID of the user's "Personal" area, the one every user has (ensurePersonalArea, nesting.ts):
 * the same on all of their devices, so two of them making it at once make one. It names a space
 * of its own, which is the server's to tell apart across accounts, so the user's personal space
 * goes in too: two accounts with the same master key (an e2e run's) would make the same one else.
 * (Areas made before the rename to Ensydo have IDs from todo's labels: legacy-labels.ts oldPersonalAreaIds.)
 */
export function personalAreaId(key: IdKeySource, personalSpace: string): Promise<string> {
  return personalId(key, 'ensydo personal area record', personalSpace);
}

/** The record of where the user keeps a list (placement), one per list. */
export function placementRecordId(key: IdKeySource, listId: string): Promise<string> {
  return personalId(key, 'ensydo placement record', listId);
}

/**
 * The completed copy of one occurrence of a repeating task (completeItem): devices that complete
 * the same occurrence write the same record. `dueTime`, the HLC of the task's due date, sets apart
 * a completion after an Undo: that purged the earlier copy, and a purged ID can't be written again.
 */
export function occurrenceRecordId(itemId: string, date: string, dueTime: string): Promise<string> {
  return derivedId('ensydo occurrence record', `${itemId}:${date}:${dueTime}`);
}

/**
 * The user's sharing key pair (X25519), derived from the master key: the same on every device.
 * `ensyiden` since the identity reset (protocol.ts IDENTITY_EPOCH 2); `todoiden`
 * before, and no longer made anywhere.
 */
export async function deriveIdentity(
  masterKey: Uint8Array,
): Promise<{ publicKey: string; secretKey: Uint8Array }> {
  const s = await sodium();
  const seed = s.crypto_kdf_derive_from_key(s.crypto_box_SEEDBYTES, 3, 'ensyiden', masterKey);
  try {
    const kp = s.crypto_box_seed_keypair(seed);
    return { publicKey: await toBase64(kp.publicKey), secretKey: kp.privateKey };
  } finally {
    s.memzero(seed);
  }
}

/**
 * The user's post-quantum sharing key pair (X-Wing), derived from the master key next to
 * deriveIdentity's (pq.ts). Apart from deriveIdentity so that unlocking doesn't load the KEM.
 */
export const deriveKemIdentity: typeof Pq.deriveKemIdentity = async (...a) =>
  (await pq()).deriveKemIdentity(...a);

/** Both public keys derived from a master key, as PUT /api/identity takes them. */
export async function identityKeys(
  masterKey: Uint8Array,
): Promise<{ publicKey: string; kemPublicKey: string }> {
  const [{ publicKey }, { kemPublicKey }] = await Promise.all([
    deriveIdentity(masterKey),
    deriveKemIdentity(masterKey),
  ]);
  return { publicKey, kemPublicKey };
}

/**
 * The key reminder tokens are made with: `crypto_kdf(MK, 1, "ensyrmnd")`, the same on every
 * device, so one device's token names the reminder for all of them (docs/crypto.md).
 */
export async function deriveReminderKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'ensyrmnd', masterKey);
}

/**
 * What the server knows one reminder by: BLAKE2b keyed with the reminder key over the task's
 * (or habit's) ID and the fire time, as 32 hex digits. Without the key the server can't tell
 * which task it is, nor that two reminders belong to the same one.
 */
export async function reminderToken(
  key: Uint8Array,
  itemId: string,
  fireAt: string | number,
): Promise<string> {
  const s = await sodium();
  return reminderTokenWith(s, key, itemId, fireAt);
}

export function reminderTokenWith(
  s: Awaited<ReturnType<typeof sodium>>,
  key: Uint8Array,
  itemId: string,
  fireAt: string | number,
): string {
  const at = typeof fireAt === 'number' ? fireAt : Date.parse(fireAt);
  return s.to_hex(s.crypto_generichash(16, utf8(`ensydo reminder\0${itemId}\0${at}`), key));
}

/**
 * What users compare to check a user's keys out of band: 32 hex digits in groups of 4. Version 2
 * covers both keys, the X25519 and the X-Wing one (oy3ABmLw); without a KEM key (a user who hasn't
 * registered one yet) it's version 1's, over the X25519 key alone.
 */
export async function fingerprint({
  publicKey,
  kemPublicKey,
}: {
  publicKey: string;
  kemPublicKey?: string | null;
}): Promise<string> {
  const s = await sodium();
  const input = kemPublicKey
    ? concat(
        utf8('ensydo fingerprint v2\0'),
        await fromBase64(publicKey),
        await fromBase64(kemPublicKey),
      )
    : concat(utf8('ensydo fingerprint\0'), await fromBase64(publicKey));
  const hash = s.crypto_generichash(16, input, null);
  return (s.to_hex(hash).match(/.{4}/g) ?? []).join(' ');
}

export class WrongSenderError extends Error {
  constructor() {
    super("This wasn't sent with the sender's key, or was changed on the way");
    this.name = 'WrongSenderError';
  }
}

/** Encrypts for another user: share box v2 (pq.ts, docs/crypto.md). */
export const sealForUser: typeof Pq.sealForUser = async (...a) => (await pq()).sealForUser(...a);

/** Opens sealForUser's output; throws WrongSenderError if it wasn't from that key (or isn't v2). */
export const openFromUser: typeof Pq.openFromUser = async (...a) => (await pq()).openFromUser(...a);

/** A UUID that every device computes the same way, so they write to the same record. */
export function derivedId(label: string, input: string): Promise<string> {
  return hashId(null, label, input, 0x80, 0x3f);
}

/**
 * A derived record ID: BLAKE2b-128 of `label\0input`, keyed with `key` (or not), as a UUIDv8 with
 * `variant` in the top bits of its 9th byte (`keep` the bits left of the hash): 10 unkeyed, 110
 * keyed (keyedId), 111 keyed with todo's labels before the rename to Ensydo (legacy-labels.ts).
 */
export async function hashId(
  key: Uint8Array | null,
  label: string,
  input: string,
  variant: number,
  keep: number,
): Promise<string> {
  const s = await sodium();
  const b = s.crypto_generichash(16, concat(utf8(`${label}\0`), utf8(input)), key);
  b[6] = (b[6]! & 0x0f) | 0x80; // UUIDv8: custom
  b[8] = (b[8]! & keep) | variant;
  return formatUuid(s.to_hex(b));
}

/**
 * The key the personal space's derived record IDs are made with: `crypto_kdf(MK, 1, "ensyrcid")`,
 * the same on every device of the user's and unknown to the server, which so can't work out an ID
 * from the public values it's made of (a list's, task's or person's ID) nor match two people's.
 */
export async function deriveIdKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'ensyrcid', masterKey);
}

/**
 * A list's ID key (ListFields.idKey: what its member and habit log IDs are keyed with) as one of
 * its members first sets it: from their ID key and the list's ID, so their devices set the same.
 */
export async function listIdKeyFor(idKey: Uint8Array, listId: string): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_generichash(KEY_BYTES, utf8(`ensydo list id key\0${listId}`), idKey);
}

/** A derived record ID of the personal space, keyed with the user's ID key. */
async function personalId(source: IdKeySource, label: string, input: string): Promise<string> {
  return keyedId(source instanceof Uint8Array ? source : await source.idKey(), label, input);
}

/**
 * A derived UUID keyed with a secret (BLAKE2b): every device that has the key computes it, the
 * server can't. Marked by its variant bits, 110 (the fourth group starts with c or d), where the
 * ones keyed with todo's labels have 111 (e or f, isOldKeyedId), the unkeyed ones from before 10
 * (isLegacyDerivedId) and random IDs are v4.
 */
function keyedId(key: Uint8Array, label: string, input: string): Promise<string> {
  return hashId(key, label, input, 0xc0, 0x1f);
}

/** Builds a key blob from both slots. */
export const keyBlob = (
  passphrase: PassphraseSlot | LoginSlot,
  recovery: RecoverySlot,
): KeyBlob => ({
  v: 2,
  passphrase,
  recovery,
});
