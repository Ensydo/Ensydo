import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { hashToken } from './auth';
import { dataKey, openTotpSecret, sealTotpSecret } from './data-key';
import type { Sql } from './db';

/**
 * Two-step sign-in (task nLGOWYoo): a code from an authenticator app (TOTP, RFC 6238: HMAC-SHA1,
 * 6 digits, 30 s) after the password. A login factor only: it doesn't unlock anything (the data's
 * key comes from the password, docs/crypto-details.md). Passkeys don't ask for it: a passkey
 * already is two factors.
 */

export const STEP_SECONDS = 30;
/** Codes of the step before and after count too: phone clocks drift. */
const WINDOW = 1;
/** How long the login's second step waits for the code */
export const CHALLENGE_TTL_MS = 5 * 60_000;
/** Wrong codes per login attempt before it has to start with the password again */
export const CHALLENGE_ATTEMPTS = 5;
export const BACKUP_CODES = 10;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** The code for one 30 s step (RFC 4226's HOTP with the step as the counter). */
export function totpAt(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  const n = (mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

export const stepOf = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/**
 * The step a code matches, within WINDOW of now and newer than `after` (the last one used, so a
 * code works once); undefined if none does.
 */
export function matchStep(
  secret: Uint8Array,
  code: string,
  now = Date.now(),
  after = 0,
): number | undefined {
  const typed = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return undefined;
  const current = stepOf(now);
  for (let s = current - WINDOW; s <= current + WINDOW; s++) {
    if (s <= after) continue;
    if (timingSafeEqual(Buffer.from(totpAt(secret, s)), Buffer.from(typed))) return s;
  }
  return undefined;
}

/** What an authenticator app scans: otpauth://totp/<issuer>:<account>?secret=… */
export function otpauthUri(secret: Uint8Array, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({
    secret: base32(secret),
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${q}`;
}

/** A backup code as people read it: 10 characters without look-alikes, in two halves. */
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newBackupCode(): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
/** Typed in any case, with or without the dash or spaces */
export const normalizeBackupCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * What totp_backup_codes keeps of a code: an HMAC with the data key, bound to its user, so a dump
 * alone can't try the ~50-bit codes of every user in one pass.
 */
const backupHash = (userId: string, code: string) =>
  dataKey().lookup('backup', `${userId}\0${normalizeBackupCode(code)}`);
/** What codes made before backupHash had: a plain SHA-256, still taken until used or renewed. */
const oldBackupHash = (code: string) =>
  hashToken(`ensydo backup code\0${normalizeBackupCode(code)}`);

export interface TwoStepState {
  on: boolean;
  /** When it was turned on */
  since: string | null;
  /** Backup codes not used yet */
  backupCodes: number;
}

export async function twoStepState(sql: Sql, userId: string): Promise<TwoStepState> {
  const [row] = await sql<{ confirmed_at: Date | null; codes: number }[]>`
    select f.confirmed_at,
      (select count(*)::int from totp_backup_codes b where b.user_id = f.user_id) as codes
    from totp_factors f where f.user_id = ${userId}`;
  return {
    on: !!row?.confirmed_at,
    since: row?.confirmed_at?.toISOString() ?? null,
    backupCodes: row?.confirmed_at ? row.codes : 0,
  };
}

export async function twoStepOn(sql: Sql, userId: string): Promise<boolean> {
  const [row] = await sql`
    select 1 from totp_factors where user_id = ${userId} and confirmed_at is not null`;
  return !!row;
}

/**
 * Starts setting up (or again, replacing one being set up): a new secret, not asked for at login
 * until confirmSetup. Undefined if two-step is on already (turn it off first).
 */
export async function startSetup(sql: Sql, userId: string): Promise<Uint8Array | undefined> {
  const secret = randomBytes(20);
  // Sealed only (052_data_key_plain_unwritten.sql): the plain column isn't named, as a later
  // release drops it.
  const rows = await sql`
    insert into totp_factors (user_id, secret_enc)
    values (${userId}, ${sealTotpSecret(userId, secret)})
    on conflict (user_id) do update set secret_enc = excluded.secret_enc,
      created_at = now(), last_step = 0
    where totp_factors.confirmed_at is null
    returning user_id`;
  return rows.length ? new Uint8Array(secret) : undefined;
}

/**
 * The first code from the app: two-step is on from now, and the backup codes are made (returned
 * once, only their hashes are kept). Undefined if the code is wrong or nothing is being set up.
 */
export async function confirmSetup(
  sql: Sql,
  userId: string,
  code: string,
  now = Date.now(),
): Promise<string[] | undefined> {
  const [row] = await sql<{ secret_enc: Buffer | null }[]>`
    select secret_enc from totp_factors where user_id = ${userId} and confirmed_at is null`;
  // No sealed secret: the previous release set it up a moment ago, the sweep seals it soon.
  if (!row?.secret_enc) return undefined;
  const step = matchStep(openTotpSecret(userId, row.secret_enc), code, now);
  if (step === undefined) return undefined;
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  const done = await sql.begin(async (tx) => {
    const rows = await tx`
      update totp_factors set confirmed_at = now(), last_step = ${step}
      where user_id = ${userId} and confirmed_at is null and secret_enc = ${row.secret_enc}
      returning user_id`;
    if (!rows.length) return false;
    await tx`delete from totp_backup_codes where user_id = ${userId}`;
    for (const c of codes)
      await tx`insert into totp_backup_codes (user_id, code_hash) values (${userId}, ${backupHash(userId, c)})`;
    return true;
  });
  return done ? codes : undefined;
}

/** New backup codes in place of the old ones (all of them stop working). */
export async function renewBackupCodes(sql: Sql, userId: string): Promise<string[] | undefined> {
  if (!(await twoStepOn(sql, userId))) return undefined;
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  await sql.begin(async (tx) => {
    await tx`delete from totp_backup_codes where user_id = ${userId}`;
    for (const c of codes)
      await tx`insert into totp_backup_codes (user_id, code_hash) values (${userId}, ${backupHash(userId, c)})`;
  });
  return codes;
}

/** Turns two-step off: the secret, the backup codes and open challenges go. */
export async function turnOff(sql: Sql, userId: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from totp_factors where user_id = ${userId}`;
    await tx`delete from totp_backup_codes where user_id = ${userId}`;
    await tx`delete from totp_challenges where user_id = ${userId}`;
  });
}

/**
 * Checks a code of a user with two-step on: an authenticator code (used once: its step must be
 * newer than the last one used) or an unused backup code (used up). 'backup' says which.
 */
export async function checkCode(
  sql: Sql,
  userId: string,
  code: string,
  now = Date.now(),
): Promise<false | 'app' | 'backup'> {
  const [row] = await sql<{ secret_enc: Buffer | null; last_step: string }[]>`
    select secret_enc, last_step from totp_factors
    where user_id = ${userId} and confirmed_at is not null`;
  if (!row) return false;
  // Not sealed yet (set up on the previous release within the last minute): backup codes only.
  const step = !row.secret_enc
    ? undefined
    : matchStep(openTotpSecret(userId, row.secret_enc), code, now, Number(row.last_step));
  if (step !== undefined) {
    // Only if no other request used this step (or a newer one) meanwhile.
    const used = await sql`
      update totp_factors set last_step = ${step}
      where user_id = ${userId} and last_step < ${step} returning user_id`;
    return used.length ? 'app' : false;
  }
  if (normalizeBackupCode(code).length !== 10) return false;
  const used = await sql`
    delete from totp_backup_codes where user_id = ${userId}
      and code_hash in (${backupHash(userId, code)}, ${oldBackupHash(code)})
    returning user_id`;
  return used.length ? 'backup' : false;
}

/** The password was right and two-step is on: a token for the second step (only its hash kept). */
export async function createChallenge(sql: Sql, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await sql`delete from totp_challenges where expires_at < now()`;
  await sql`
    insert into totp_challenges (token_hash, user_id, expires_at)
    values (${hashToken(token)}, ${userId}, ${new Date(Date.now() + CHALLENGE_TTL_MS)})`;
  return token;
}

/**
 * The second step's code for a challenge: the user's ID once it's right (the challenge is used
 * up); 'expired' when the challenge is unknown, expired or had too many wrong codes (start with
 * the password again); 'wrong' otherwise.
 */
export async function answerChallenge(
  sql: Sql,
  token: string,
  code: string,
  /** Counts a try against the user across their challenges; false: too many, refused */
  take: (userId: string) => Promise<boolean> = async () => true,
  now = Date.now(),
): Promise<{ userId: string; with: 'app' | 'backup' } | 'expired' | 'wrong' | 'too_many'> {
  const [row] = await sql<{ user_id: string }[]>`
    update totp_challenges set attempts = attempts + 1
    where token_hash = ${hashToken(token)} and expires_at > now()
      and attempts < ${CHALLENGE_ATTEMPTS}
    returning user_id`;
  if (!row) return 'expired';
  if (!(await take(row.user_id))) return 'too_many';
  const ok = await checkCode(sql, row.user_id, code, now);
  if (!ok) return 'wrong';
  await sql`delete from totp_challenges where token_hash = ${hashToken(token)}`;
  return { userId: row.user_id, with: ok };
}
