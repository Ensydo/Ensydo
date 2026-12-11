import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashToken } from './auth';
import { emailLookup } from './data-key';
import type { Sql } from './db';

/**
 * One-time codes that prove an email address (nLGOWYoo): 6 digits, mailed to the address, typed
 * into the same screen that holds the password, so the code and the change go in one request.
 * For sign-up (before the account exists), an email change (the new address) and an account
 * confirming the address it has (QTz8rUC7). A new code replaces the one before for the same purpose, address
 * and account.
 */

export type CodePurpose = 'signup' | 'change' | 'confirm';

export const CODE_TTL_MS = 15 * 60_000;
/** Wrong tries per code, then a new one is needed */
export const CODE_ATTEMPTS = 5;

const codeHash = (purpose: CodePurpose, email: string, code: string) =>
  hashToken(`ensydo email code\0${purpose}\0${email}\0${code}`);

/** A new code for `email` (lower-cased); returns it for the mail. */
export async function createEmailCode(
  sql: Sql,
  purpose: CodePurpose,
  email: string,
  userId: string | null,
): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const hmac = emailLookup(email);
  await sql.begin(async (tx) => {
    await tx`delete from email_codes where expires_at < now()`;
    await tx`
      delete from email_codes where purpose = ${purpose} and email_hmac = ${hmac}
        and user_id is not distinct from ${userId}`;
    await tx`
      insert into email_codes (purpose, email_hmac, user_id, code_hash, expires_at)
      values (${purpose}, ${hmac}, ${userId}, ${codeHash(purpose, email, code)},
        ${new Date(Date.now() + CODE_TTL_MS)})`;
  });
  return code;
}

export type CodeCheck = 'ok' | 'wrong' | 'expired';

/**
 * Checks a code; `use`: it's used up when right (the change it was for goes ahead). A wrong one
 * counts a try; after CODE_ATTEMPTS, or once it's expired, it's 'expired' (ask for a new one).
 */
export async function checkEmailCode(
  sql: Sql,
  purpose: CodePurpose,
  email: string,
  userId: string | null,
  code: string,
  use: boolean,
): Promise<CodeCheck> {
  const [row] = await sql<{ id: string; code_hash: Buffer }[]>`
    update email_codes set attempts = attempts + 1
    where purpose = ${purpose} and email_hmac = ${emailLookup(email)}
      and user_id is not distinct from ${userId}
      and expires_at > now() and attempts < ${CODE_ATTEMPTS}
    returning id, code_hash`;
  if (!row) return 'expired';
  const typed = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed) || !timingSafeEqual(row.code_hash, codeHash(purpose, email, typed)))
    return 'wrong';
  // Right: the try doesn't count, and with `use` the code is gone.
  if (use) await sql`delete from email_codes where id = ${row.id}`;
  else await sql`update email_codes set attempts = attempts - 1 where id = ${row.id}`;
  return 'ok';
}
