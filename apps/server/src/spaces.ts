import type { SpaceRole } from '@ensydo/core/protocol';
import type { Sql } from './db';

export type SpaceKind = 'personal' | 'list' | 'profile';
export const ALL_KINDS: readonly SpaceKind[] = ['personal', 'list', 'profile'];

/** The user's role in a space of one of the given kinds that isn't deleted, and its kind. */
export async function membership(
  sql: Sql,
  spaceId: string,
  userId: string,
  kinds: readonly SpaceKind[],
) {
  const [row] = await sql<{ role: SpaceRole; kind: SpaceKind }[]>`
    select m.role, s.kind from space_members m join spaces s on s.id = m.space_id
    where m.space_id = ${spaceId} and m.user_id = ${userId}
      and s.kind in ${sql(kinds)} and s.deleted_at is null`;
  return row;
}

/**
 * Creates the lists among `ids` the server doesn't know yet, with the user as their owner: lists
 * are made offline, so a push or an attachment is the first the server hears of one. Within the
 * number of lists an account may own (`maxLists`, quotas.ts): false, creating none, past it. One
 * at a time per user (it locks the user row), so two can't both make the last one. Agents make no
 * lists (docs/decisions.md, "Agents"): theirs stay unknown, and what they wrote there is refused
 * after. In a transaction: the one that records what goes into the new lists (task WTKlWsvI: an
 * upload refused for its quota made a list all the same, and uploads made lists past the limit).
 */
export async function createLists(
  tx: Sql,
  userId: string,
  ids: string[],
  maxLists?: number,
): Promise<boolean> {
  const unknown = async () => {
    const rows = await tx<{ id: string }[]>`select id from spaces where id in ${tx(ids)}`;
    const known = new Set(rows.map((r) => r.id));
    return ids.filter((id) => !known.has(id));
  };
  if (!ids.length || !(await unknown()).length) return true;
  await tx`select 1 from users where id = ${userId} for update`;
  // Again under the lock: another push or upload of this user may have just made one.
  const adding = await unknown();
  if (maxLists !== undefined && adding.length) {
    const [owned] = await tx<{ n: number }[]>`
      select count(*)::int as n from space_members m join spaces s on s.id = m.space_id
      where m.user_id = ${userId} and m.role = 'owner' and s.kind = 'list'
        and s.deleted_at is null`;
    if (owned!.n + adding.length > maxLists) return false;
  }
  for (const id of adding) {
    const created = await tx`
      insert into spaces (id, kind)
      select ${id}, 'list' where not exists (
        select 1 from users where id = ${userId} and owner_id is not null)
      on conflict do nothing returning id`;
    if (created.length)
      await tx`insert into space_members (space_id, user_id, role)
        values (${id}, ${userId}, 'owner')`;
  }
  return true;
}
