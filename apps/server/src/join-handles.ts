import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { hashToken } from './auth';
import type { Sql } from './db';
import { INVITE_TTL_MS } from './invitations';

/**
 * One-time handles for invitations (vRcXnnYn; docs/architecture/auth.md, "Invitations through
 * Google Play"). The join page on Android puts one into the Play link's `referrer`, and the app
 * Play installs swaps it for the invitation's token on its first start. Play's URL and logs see
 * the referrer, the token itself never leaves the phone's browser and the app (join-link.ts).
 *
 * Like app codes (auth.ts createAppCode): the database keeps the handle's SHA-256 and the token
 * sealed with a key derived from the handle, so a dump alone reveals neither. Whatever token it
 * was made for (an admin's invitation, a share's sign-up link, the setup link) is checked when the
 * handle is made and again when the token is used, as from the email's link.
 */

const handleKey = (handle: string) =>
  createHash('sha256').update('ensydo join handle\0').update(handle).digest();

/** A new handle for `token` (already checked by the caller), valid as long as an invitation. */
export async function createJoinHandle(sql: Sql, token: string): Promise<string> {
  const handle = randomBytes(32).toString('base64url');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', handleKey(handle), iv);
  const sealed = Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]);
  await sql`delete from join_handles where expires_at < now()`;
  await sql`
    insert into join_handles (handle_hash, token_sealed, expires_at)
    values (${hashToken(handle)}, ${sealed}, now() + ${INVITE_TTL_MS} * interval '1 millisecond')`;
  return handle;
}

/** Uses up a handle: its token, or undefined when it's unknown, used or expired. */
export async function claimJoinHandle(sql: Sql, handle: string): Promise<string | undefined> {
  const [row] = await sql<{ token_sealed: Buffer; live: boolean }[]>`
    delete from join_handles where handle_hash = ${hashToken(handle)}
    returning token_sealed, expires_at > now() as live`;
  if (!row?.live) return undefined;
  const sealed = row.token_sealed;
  try {
    const decipher = createDecipheriv('aes-256-gcm', handleKey(handle), sealed.subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(-16));
    return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]).toString();
  } catch {
    return undefined;
  }
}
