/**
 * The server's data key (ENSYDO_DATA_KEY, NtgnrkXe): what the server must know about people but
 * shouldn't keep in plain (email addresses, login IDs, two-step secrets) is stored sealed with it,
 * and found again by a keyed hash (HMAC), so a dump or a backup alone doesn't say who the users
 * are. docs/crypto-details.md, "What the server sees"; docs/decisions/the-data-key.md.
 *
 * One secret of 32 random bytes; HKDF-SHA-256 (Node `crypto`) makes three keys of it: AES-256-GCM
 * for the sealed values, HMAC-SHA-256 for the lookups, and one more for the check value the
 * database keeps (`data_key_check`), so a server started with another key refuses to start
 * instead of writing rows nobody can read. Every stored value starts with the key's ID (one byte),
 * so a second key can be added later (rotation after a leak) without guessing which rows have
 * which.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/** The ID the current key's values carry (their first byte). */
export const DATA_KEY_ID = 1;

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Why a key was refused; the caller says which setting it came from. */
export class DataKeyError extends Error {}

/** How to make one, for the error messages and the docs. */
export const MAKE_DATA_KEY = 'openssl rand -base64 32';

/** The AAD: the key ID and what the value is. */
const aad = (id: number, context: string) => Buffer.concat([Buffer.of(id), Buffer.from(context)]);

const derive = (secret: Buffer, info: string) =>
  Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), `ensydo data key\0${info}`, 32));

/**
 * The three keys made from one secret. Sealed values are bound to what they are (`context`, e.g.
 * `users.email`, as the AES-GCM additional data), so one can't be moved into another column.
 */
export class DataKey {
  readonly id = DATA_KEY_ID;
  readonly #seal: Buffer;
  readonly #lookup: Buffer;
  readonly #check: Buffer;

  constructor(secret: Buffer) {
    if (secret.length !== 32) throw new DataKeyError('must be 32 bytes');
    this.#seal = derive(secret, 'seal');
    this.#lookup = derive(secret, 'lookup');
    this.#check = derive(secret, 'check');
  }

  /** `value` sealed: key ID, IV, ciphertext, tag. */
  seal(context: string, value: string | Buffer): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#seal, iv);
    cipher.setAAD(aad(this.id, context));
    const data = typeof value === 'string' ? Buffer.from(value, 'utf8') : value;
    return Buffer.concat([
      Buffer.of(this.id),
      iv,
      cipher.update(data),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }

  /** What `seal` sealed; throws on another key, another context or a changed value. */
  open(context: string, sealed: Buffer): Buffer {
    if (sealed.length < 1 + IV_BYTES + TAG_BYTES || sealed[0] !== this.id)
      throw new DataKeyError('not sealed with this key');
    const decipher = createDecipheriv('aes-256-gcm', this.#seal, sealed.subarray(1, 1 + IV_BYTES));
    decipher.setAAD(aad(this.id, context));
    decipher.setAuthTag(sealed.subarray(-TAG_BYTES));
    return Buffer.concat([
      decipher.update(sealed.subarray(1 + IV_BYTES, -TAG_BYTES)),
      decipher.final(),
    ]);
  }

  openText(context: string, sealed: Buffer): string {
    return this.open(context, sealed).toString('utf8');
  }

  /** The lookup value of `value` in `domain` (`email`, `sub`, `trial`, `limit`, `backup`): key ID + HMAC. */
  lookup(domain: string, value: string): Buffer {
    const mac = createHmac('sha256', this.#lookup).update(`${domain}\0${value}`).digest();
    return Buffer.concat([Buffer.of(this.id), mac]);
  }

  /** The value `data_key_check` keeps: an HMAC of a constant, never the key. */
  check(): Buffer {
    const mac = createHmac('sha256', this.#check).update('ensydo data key check').digest();
    return Buffer.concat([Buffer.of(this.id), mac]);
  }
}

/** The key from its setting's value (base64, standard or URL-safe, of 32 bytes). */
export function parseDataKey(value: string): DataKey {
  const text = value.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) throw new DataKeyError('is not base64');
  const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (bytes.length !== 32)
    throw new DataKeyError(`must be 32 bytes in base64, this one is ${bytes.length}`);
  return new DataKey(bytes);
}

/** Lower case and trimmed: the one form an address's lookup value is made of. */
export const lookupEmail = (email: string) => email.trim().toLowerCase();

let current: DataKey | undefined;

/** Sets the key this process uses (the server and the admin CLI at start, tests in their setup). */
export function useDataKey(key: DataKey): void {
  current = key;
}

/** The key this process uses; throws if none was set (a bug: startup sets it first). */
export function dataKey(): DataKey {
  if (!current) throw new Error('no data key set (useDataKey)');
  return current;
}

// What the columns hold, and their contexts. Short helpers, so the queries stay readable.

/** users.email_hmac and the other email lookup columns. */
export const emailLookup = (email: string) => dataKey().lookup('email', lookupEmail(email));

/** A sealed email for an `email_enc` column (one context for all of them: joins pick either). */
export const sealEmail = (email: string) => dataKey().seal('email', email);
export const sealEmailOrNull = (email: string | null | undefined) =>
  email == null ? null : sealEmail(email);
/** The email back from an `email_enc` column (null stays null). */
export const openEmail = (sealed: Buffer | null | undefined): string | null =>
  sealed ? dataKey().openText('email', sealed) : null;

/** Rows whose `email` came out of an `email_enc` column (selected `as email`), with it opened. */
export const withEmails = <T extends { email: unknown }>(
  rows: readonly T[],
): (Omit<T, 'email'> & { email: string | null })[] =>
  rows.map((r) => ({ ...r, email: openEmail(r.email as Buffer | null) }));

/** totp_factors.secret_enc: bound to its user, so it can't be moved to another account. */
export const sealTotpSecret = (userId: string, secret: Buffer) =>
  dataKey().seal(`totp:${userId}`, secret);
export const openTotpSecret = (userId: string, sealed: Buffer) =>
  dataKey().open(`totp:${userId}`, sealed);

/**
 * In-app feedback (054, 36Kzcpu8): a message's text, error and screenshot, a thread's device info
 * and reply draft. Bound to their field and their message's or thread's ID, so a sealed value
 * can't be moved to another message or thread. Bytes in and out (a screenshot); text through
 * `sealFeedbackText` / `openFeedbackText`.
 */
export type FeedbackField = 'body' | 'error' | 'screenshot' | 'device' | 'draft';
const feedbackContext = (field: FeedbackField, id: string) => `feedback.${field}:${id}`;
export const sealFeedback = (field: FeedbackField, id: string, value: Buffer) =>
  dataKey().seal(feedbackContext(field, id), value);
export const openFeedback = (field: FeedbackField, id: string, sealed: Buffer) =>
  dataKey().open(feedbackContext(field, id), sealed);
export const sealFeedbackText = (
  field: FeedbackField,
  id: string,
  text: string | null | undefined,
) => (text == null ? null : dataKey().seal(feedbackContext(field, id), text));
export const openFeedbackText = (field: FeedbackField, id: string, sealed: Buffer | null) =>
  sealed ? dataKey().openText(feedbackContext(field, id), sealed) : null;
