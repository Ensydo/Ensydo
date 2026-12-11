import { createHash } from 'node:crypto';
import {
  MAX_PULL_BYTES,
  PULL_PAGE_SIZE,
  type ViewLinkCreate,
  type ViewLinkInfo,
  type ViewLinkUpdate,
  type ViewPage,
} from '@ensydo/core/protocol';
import type { Sql } from './db';
import { ShareError } from './sharing';
import { membership } from './spaces';

/**
 * Live read-only links to a list (docs/architecture/sharing.md, "Links"): one per list, made,
 * changed and deleted by its owner. The server keeps the token's SHA-256 and the blob the owner's
 * device sealed; it never sees the secret that opens the blob (the link's fragment). Anyone with
 * the token reads the list's ciphertexts and files through it, nothing else, and writes nothing.
 */

const hashToken = (token: string) => createHash('sha256').update(token).digest();

async function requireOwner(sql: Sql, spaceId: string, userId: string) {
  const m = await membership(sql, spaceId, userId, ['list']);
  if (!m) throw new ShareError('not_found', 404);
  if (m.role !== 'owner') throw new ShareError('not_owner', 403);
}

/** The list's link for a member of it (`opens` only for the owner), or null. */
export async function linkOf(
  sql: Sql,
  spaceId: string,
  userId: string,
): Promise<ViewLinkInfo | null> {
  const m = await membership(sql, spaceId, userId, ['list']);
  if (!m) throw new ShareError('not_found', 404);
  const [row] = await sql<
    { id: string; expires_at: Date | null; created_at: Date; opens: number; last: Date | null }[]
  >`
    select id, expires_at, created_at, opens, last_opened_at as last from view_links
    where space_id = ${spaceId} and (expires_at is null or expires_at > now())`;
  if (!row) return null;
  return {
    id: row.id,
    expiresAt: row.expires_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    ...(m.role === 'owner'
      ? { opens: row.opens, lastOpenedAt: row.last?.toISOString() ?? null }
      : {}),
  };
}

/** Makes the list's link (the owner). 409 if it has one already, the turn-off first. */
export async function createLink(
  sql: Sql,
  spaceId: string,
  userId: string,
  req: ViewLinkCreate,
): Promise<void> {
  await requireOwner(sql, spaceId, userId);
  // One that expired and wasn't turned off yet goes: the owner's device is making a new one.
  await sql`delete from view_links
    where space_id = ${spaceId} and expires_at is not null and expires_at <= now()`;
  const rows = await sql`
    insert into view_links (id, space_id, owner_id, token_hash, sealed, expires_at)
    values (${req.id}, ${spaceId}, ${userId}, ${hashToken(req.token)}, ${req.sealed},
      ${req.expiresAt})
    on conflict do nothing returning id`;
  if (!rows.count) throw new ShareError('exists', 409);
}

/** A new seal or expiry (the owner); false: the list has no link. */
export async function updateLink(
  sql: Sql,
  spaceId: string,
  userId: string,
  req: ViewLinkUpdate,
): Promise<boolean> {
  await requireOwner(sql, spaceId, userId);
  const rows = await sql`
    update view_links set
      sealed = coalesce(${req.sealed ?? null}, sealed),
      expires_at = ${req.expiresAt === undefined ? sql`expires_at` : req.expiresAt}
    where space_id = ${spaceId}`;
  return rows.count > 0;
}

/** Deletes the list's link (the owner); none is fine. */
export async function deleteLink(sql: Sql, spaceId: string, userId: string): Promise<void> {
  await requireOwner(sql, spaceId, userId);
  await sql`delete from view_links where space_id = ${spaceId}`;
}

/** A link that works: not expired, its list not deleted, its maker still the list's owner. */
export async function findLink(sql: Sql, token: string) {
  const [row] = await sql<{ id: string; space_id: string; sealed: string }[]>`
    select l.id, l.space_id, l.sealed from view_links l
    join spaces s on s.id = l.space_id and s.deleted_at is null
    join space_members m on m.space_id = l.space_id and m.user_id = l.owner_id and m.role = 'owner'
    where l.token_hash = ${hashToken(token)} and (l.expires_at is null or l.expires_at > now())`;
  return row;
}

/** Counts an open (the first page a viewer loads, not its updates). */
export async function countOpen(sql: Sql, id: string): Promise<void> {
  await sql`update view_links set opens = opens + 1, last_opened_at = now() where id = ${id}`;
}

/**
 * A page of the list's records after `since` (seq), as JSON with base64 ciphertexts, the way a
 * pull pages them: up to PULL_PAGE_SIZE records and MAX_PULL_BYTES of ciphertext (at least one).
 */
export async function viewPage(
  sql: Sql,
  link: { id: string; space_id: string; sealed: string },
  since: number,
  { limit = PULL_PAGE_SIZE, maxBytes = MAX_PULL_BYTES } = {},
): Promise<ViewPage> {
  const rows = await sql<
    { id: string; key_id: string | null; seq: number; ciphertext: Buffer | null; before: number }[]
  >`
    select id, key_id, seq, ciphertext, before from (
      select id, key_id, seq, ciphertext,
        coalesce(sum(octet_length(ciphertext)) over (
          order by seq rows between unbounded preceding and 1 preceding), 0)::bigint as before
      from (select * from records where space_id = ${link.space_id} and seq > ${since}
        order by seq limit ${limit + 1}) r
    ) x where before < ${maxBytes} order by seq`;
  const page = rows.slice(0, limit);
  const records: ViewPage['records'] = [];
  const purged: string[] = [];
  for (const r of page) {
    if (r.ciphertext && r.key_id)
      records.push({
        id: r.id,
        key_id: r.key_id,
        seq: Number(r.seq),
        ciphertext: r.ciphertext.toString('base64'),
      });
    else purged.push(r.id);
  }
  const [count] = await sql<{ more: boolean }[]>`
    select exists (select 1 from records where space_id = ${link.space_id}
      and seq > ${page.at(-1)?.seq ?? since}) as more`;
  return {
    link: link.id,
    space: link.space_id,
    sealed: link.sealed,
    records,
    purged,
    cursor: Number(page.at(-1)?.seq ?? since),
    more: count!.more,
  };
}
