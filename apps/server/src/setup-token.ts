import { createHash, timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';
import type { Sql } from './db';

/**
 * The one-time setup token for a new instance's first admin (ENSYDO_SETUP_TOKEN, R8vNoq7f). While
 * no admin exists, the join link `/join#token=<it>` is the only way to create an account (any
 * sign-up mode), and that account is the admin (auth.ts `firstAdmin`). Once an
 * admin exists it does nothing, and the server says so in its log while it's still set.
 */

/** Why an account wasn't created: no setup token while it's needed, or one that does nothing. */
export class SetupRefused extends Error {
  constructor(readonly reason: 'setup_required' | 'invalid_invite') {
    super(reason);
  }
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Whether `given` is the setup token, compared in constant time (hashed: same lengths). */
export function isSetupToken(setupToken: string | undefined, given: string | null | undefined) {
  if (!setupToken || !given) return false;
  return timingSafeEqual(digest(setupToken), digest(given));
}

const adminExists = async (sql: Sql | postgres.TransactionSql) =>
  (await sql`select 1 from users where role = 'admin' limit 1`).length > 0;

/**
 * Whether the instance waits for its setup link: a token is set and there's no admin yet. For what
 * the login screen offers and the join page's look at a link; the account's transaction checks
 * again (`setupAccount`). Once an admin is seen it stays seen for this process (the last admin
 * can't lose the role; if the only person deletes their account, sign-up looks open here but is
 * still refused without the link, until a restart).
 */
export function setupPending(sql: Sql, setupToken: string | undefined) {
  let adminSeen = false;
  return async () => {
    if (!setupToken || adminSeen) return false;
    adminSeen = await adminExists(sql);
    return !adminSeen;
  };
}

/**
 * In a new account's transaction, after its row went in with `firstAdmin`'s role: true when it's
 * the setup account (the token, and it became the admin). Throws SetupRefused when a token is set
 * and this would be the first admin without it, or when it came with the token but an admin
 * exists. False otherwise: sign-up goes on as without a token.
 */
export async function setupAccount(
  tx: postgres.TransactionSql,
  setupToken: string | undefined,
  userId: string,
  given: string | null | undefined,
): Promise<boolean> {
  if (!setupToken) return false;
  const [row] = await tx<{ admin: boolean }[]>`
    select role = 'admin' as admin from users where id = ${userId}`;
  const withToken = isSetupToken(setupToken, given);
  if (row?.admin && !withToken) throw new SetupRefused('setup_required');
  if (!withToken) return false;
  if (!row?.admin) throw new SetupRefused('invalid_invite');
  console.log(
    'setup link used: the instance has its admin; remove ENSYDO_SETUP_TOKEN, it does nothing now',
  );
  return true;
}

/** At startup: the log line for a setup token that's still set once an admin exists. */
export async function staleSetupTokenWarning(
  sql: Sql,
  setupToken: string | undefined,
): Promise<string | undefined> {
  if (!setupToken || !(await adminExists(sql))) return undefined;
  return 'ENSYDO_SETUP_TOKEN is set, but this instance has an admin: the token does nothing; remove it';
}
