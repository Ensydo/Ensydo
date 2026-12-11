import type { ApiKeyInfo } from '@ensydo/core/protocol';
import { createHash } from 'node:crypto';
import type { Sql } from './db';
import { ShareError } from './sharing';

/**
 * Account API keys (docs/decisions.md): a key logs in as its person, for scripts.
 * The person's client makes it; the server keeps only the SHA-256 of the key's `auth`, the master
 * key sealed under the key's other half and the name sealed with the master key, so it can open
 * neither. Sessions made with a key carry its ID and go with it.
 */

/** API keys per person at most. */
export const MAX_API_KEYS = 10;

type Sealed = { nonce: string; ciphertext: string };

export const authHash = (auth: string) => createHash('sha256').update(auth).digest('hex');

/** Keeps a new key. False if the ID is taken; ShareError when the person has too many. */
export async function createApiKey(
  sql: Sql,
  userId: string,
  key: { id: string; auth: string; sealed: Sealed; name: Sealed },
): Promise<boolean> {
  return sql.begin(async (tx) => {
    // One at a time per person, so two requests at once can't both pass the limit.
    await tx`select 1 from users where id = ${userId} for update`;
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
      select count(*)::int as n from api_keys where user_id = ${userId}`;
    if (n >= MAX_API_KEYS) throw new ShareError('too_many_api_keys', 409);
    const rows = await tx`
      insert into api_keys (id, user_id, auth_hash, sealed, name)
      values (${key.id}, ${userId}, ${authHash(key.auth)}, ${tx.json(key.sealed)},
        ${tx.json(key.name)})
      on conflict do nothing returning id`;
    return rows.length > 0;
  });
}

/** The person's keys; last used is the later of its last login and its sessions' last request. */
export async function listApiKeys(sql: Sql, userId: string): Promise<ApiKeyInfo[]> {
  const rows = await sql<
    { id: string; name: Sealed; created_at: Date; last_used_at: Date | null }[]
  >`
    select k.id, k.name, k.created_at, greatest(k.last_used_at, (
      select max(s.last_seen_at) from sessions s where s.api_key_id = k.id
    )) as last_used_at
    from api_keys k where k.user_id = ${userId} order by k.created_at`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at?.toISOString() ?? null,
  }));
}

/** Revokes a key: it and every session made with it go. False if it isn't the person's. */
export async function deleteApiKey(sql: Sql, userId: string, id: string): Promise<boolean> {
  const rows =
    await sql`delete from api_keys where id = ${id} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/** The key with this `auth`, marked used now; undefined if there's none. */
export async function useApiKey(
  sql: Sql,
  auth: string,
): Promise<{ id: string; userId: string; sealed: Sealed } | undefined> {
  const [row] = await sql<{ id: string; user_id: string; sealed: Sealed }[]>`
    update api_keys set last_used_at = now() where auth_hash = ${authHash(auth)}
    returning id, user_id, sealed`;
  return row && { id: row.id, userId: row.user_id, sealed: row.sealed };
}
