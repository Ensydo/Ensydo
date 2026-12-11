import type { KeyBlob } from '@ensydo/core/protocol';
import type { KdfParams } from '@ensydo/core';
import { storedKdf } from './auth';
import { emailLookup, openEmail, sealEmail } from './data-key';
import type { Sql } from './db';

/**
 * A password account's own email change (nLGOWYoo). The login keys come from the email (the salt
 * of packages/core keys.ts deriveLoginKeys), so the app derives new ones from the new address
 * and the same password, and sends the new authKey's hash and the login slot wrapped for it,
 * with the code mailed to the new address (email-codes.ts): all in one request.
 */

export interface NewLogin {
  passwordHash: string;
  /** What the app derived the new login keys with (null: LOGIN_KDF) */
  kdf: KdfParams | null;
  /** The key blob with the login slot wrapped for the new email, and the rev it was made from */
  keys?: { blob: KeyBlob; rev: number };
}

class Refused extends Error {
  constructor(readonly reason: 'email_taken' | 'keys_changed') {
    super(reason);
  }
}

/**
 * Moves the account to `email` with its new login: the address it signs in with, its password
 * hash and key blob (if `rev` still matches) in one transaction. `verified` says whether the new
 * address is confirmed (its link was opened). Pending shares sent to the old address follow only
 * when that one was confirmed: a typo'd address may be someone else's.
 */
async function moveTo(
  sql: Sql,
  userId: string,
  email: string,
  login: NewLogin,
  verified: boolean,
): Promise<true | Refused['reason']> {
  try {
    await sql.begin(async (tx) => {
      const [row] = await tx<{ email_enc: Buffer | null; email_verified: boolean }[]>`
        select email_enc, email_verified from users where id = ${userId} for update`;
      if (!row) throw new Refused('keys_changed');
      const user = { email: openEmail(row.email_enc), email_verified: row.email_verified };
      const [other] = await tx`
        select 1 from users where email_hmac = ${emailLookup(email)} and id <> ${userId}`;
      if (other) throw new Refused('email_taken');
      // The old address's login ID goes (nothing reads it since 052; the release after 053 drops
      // the column): after a rollback to 052, its sign-up of that address would trip over it.
      await tx`
        update users set email_enc = ${sealEmail(email)},
          email_hmac = ${emailLookup(email)}, oidc_sub_hmac = null,
          password_hash = ${login.passwordHash},
          password_labels = 2, login_kdf = ${storedKdf(tx, login.kdf)}, email_verified = ${verified}
        where id = ${userId} and owner_id is null`;
      if (login.keys) {
        const rows = await tx`
          update key_blobs set blob = ${tx.json(login.keys.blob)}, rev = rev + 1, updated_at = now()
          where user_id = ${userId} and rev = ${login.keys.rev} returning rev`;
        if (!rows.length) throw new Refused('keys_changed');
      }
      const old = user.email?.toLowerCase();
      if (old && user.email_verified && old !== email) {
        // A list (or a group) shared with both addresses keeps the newer invitation.
        const [from, to] = [emailLookup(old), emailLookup(email)];
        await tx`
          delete from pending_shares p where p.email_hmac = ${from} and exists (
            select 1 from pending_shares q where q.email_hmac = ${to}
              and (q.space_id = p.space_id or q.group_id = p.group_id))`;
        await tx`
          update pending_shares set email_enc = ${sealEmail(email)},
            email_hmac = ${to}
          where email_hmac = ${from}`;
      }
      await tx`delete from password_resets where user_id = ${userId}`;
    });
    return true;
  } catch (err) {
    if (err instanceof Refused) return err.reason;
    throw err;
  }
}

/** Moves the account to `email` (its code checked, or a server without email). */
export const replaceEmail = (
  sql: Sql,
  userId: string,
  email: string,
  login: NewLogin,
  verified: boolean,
) => moveTo(sql, userId, email, login, verified);
