import { createHash } from 'node:crypto';
import {
  isLegacyDerivedId,
  isOldDerivedId,
  MAX_PULL_BYTES,
  PULL_PAGE_SIZE,
  type ForgetRequest,
  type ForgetResponse,
  type PullResponse,
  type PurgedRecord,
  type PushRequest,
  type PushResponse,
  type ServerRecord,
  type SpaceInfo,
} from '@ensydo/core/protocol';
import { openEmail } from './data-key';
import type { Sql } from './db';
import { groupsTag } from './groups';
import { readyCondition, requestsTag } from './pending-shares';
import { inviterMayInvite, staleInvites } from './sharing';
import { createLists } from './spaces';
import type { RecordQuota } from './quotas';

/** key_id and ciphertext are null for a purged record's tombstone. */
interface Row {
  space_id: string;
  id: string;
  key_id: string | null;
  seq: number;
  ciphertext: Buffer | null;
  /** In the trash (trashed_at set): said on each record, so devices can put a wrong mark right */
  trashed?: boolean;
}

const toServerRecord = (r: Row): ServerRecord => ({
  space_id: r.space_id,
  id: r.id,
  key_id: r.key_id!,
  seq: r.seq,
  ciphertext: r.ciphertext!,
  ...(r.trashed ? { trashed: true } : {}),
});

const toPurged = (r: { space_id: string; id: string; seq: number }): PurgedRecord => ({
  space_id: r.space_id,
  id: r.id,
  seq: r.seq,
});

/** A push the server refuses as a whole: the client sent something it must never send. */
export class PushRejected extends Error {
  constructor(
    readonly status: 400 | 403 | 413,
    message: string,
  ) {
    super(message);
  }
}

export async function spacesOf(sql: Sql, userId: string, discovery = true): Promise<SpaceInfo[]> {
  const rows = await sql<
    (SpaceInfo & {
      rekey_at: Date | null;
      gone: string[] | null;
      membersTag: string;
      owner_id: string | null;
      ready: boolean;
      resend: boolean;
      link: boolean;
    })[]
  >`
    select s.id, s.kind, m.role,
      (select count(*)::int from space_members x where x.space_id = s.id) as members,
      (select x.user_id::text from space_members x where x.space_id = s.id and x.role = 'owner'
        and s.kind = 'list') as owner_id,
      case when m.role = 'owner' then s.rekey_at end as rekey_at,
      (select array_agg(d.user_id::text order by d.deleted_at, d.user_id)
        from deleted_members d where d.space_id = s.id) as gone,
      (select left(md5(string_agg(
          concat_ws(' ', x.user_id, x.role, u.email_hmac, k.public_key, k.kem_at, u.owner_id), ',' order by x.user_id)), 12)
        from space_members x join users u on u.id = x.user_id
        left join user_keys k on k.user_id = x.user_id
        where x.space_id = s.id) as "membersTag",
      s.kind = 'list' and ${readyCondition(sql, userId, discovery)} as ready,
      s.kind = 'list' and m.role in ('owner', 'editor') and ${staleInvites(sql, userId)} as resend,
      s.kind = 'list' and exists (select 1 from view_links l where l.space_id = s.id
        and (l.expires_at is null or l.expires_at > now())) as link
    from space_members m join spaces s on s.id = m.space_id
    where m.user_id = ${userId} and s.deleted_at is null
    order by s.kind = 'personal' desc, s.id`;
  // Only when there's something to say: most spaces have neither.
  return rows.map(({ rekey_at, gone, membersTag, owner_id, ready, resend, link, ...s }) => ({
    ...s,
    // Someone else's profile: its viewers see its owner and themselves (sharing.ts members), so
    // not how many others there are or when that changes.
    ...(s.kind === 'profile' && s.role !== 'owner' ? { members: 2 } : {}),
    // Only shared spaces have members to ask for, and an owner other than this user to name.
    ...(s.members > 1 && (s.kind !== 'profile' || s.role === 'owner') ? { membersTag } : {}),
    ...(s.members > 1 && owner_id ? { owner: owner_id } : {}),
    ...(rekey_at ? { rekey: rekey_at.toISOString() } : {}),
    ...(gone ? { deleted: gone } : {}),
    ...(ready ? { pendingReady: true as const } : {}),
    ...(resend ? { resend: true as const } : {}),
    ...(link ? { link: true as const } : {}),
  }));
}

/**
 * Short hash of what `GET /api/shares` returns this user (sharing.ts `incoming`: the same rows),
 * so clients fetch the shares only when it changes. '' without any. Without user discovery the
 * share requests count too (pending-shares.ts `shareRequests`).
 */
export async function sharesTag(sql: Sql, userId: string, discovery = true): Promise<string> {
  const [row] = await sql<{ tag: string | null; requests: string | null }[]>`
    select left(md5(string_agg(
        concat_ws(' ', sh.id, sh.from_user, u.email_hmac, k.public_key, u.owner_id), ',' order by sh.id)), 12) as tag,
      ${discovery ? sql`null` : requestsTag(sql, userId)} as requests
    from space_shares sh join users u on u.id = sh.from_user
    join user_keys k on k.user_id = u.id
    join spaces s on s.id = sh.space_id and s.deleted_at is null
    where sh.to_user = ${userId} and sh.group_invite_id is null and ${inviterMayInvite(sql)}`;
  // Groups (gpdH6hma): `GET /api/groups` is fetched when this changes too.
  const groups = await groupsTag(sql, userId, discovery);
  if (!row?.requests && !groups) return row?.tag ?? '';
  return createHash('md5')
    .update(`${row?.tag ?? ''}|${row?.requests ?? ''}${groups ? `|g:${groups}` : ''}`)
    .digest('hex')
    .slice(0, 12);
}

/**
 * The database's sync epoch (docs/architecture.md, "Sync epoch"), created on first use: the
 * documented dumps leave it out (`--exclude-table-data=sync_epoch`), so a restored one starts a new one.
 */
export async function syncEpoch(sql: Sql): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const [row] = await sql<{ epoch: string }[]>`
      with made as (insert into sync_epoch default values on conflict do nothing returning epoch)
      select epoch from made union all select epoch from sync_epoch limit 1`;
    if (row) return row.epoch;
    if (attempt === 3) throw new Error('no sync epoch');
    // Another request's insert came first and this one waited for it: its row is committed
    // now, but this statement's snapshot is older and doesn't show it. The next one does.
  }
}

/** Starts a new sync epoch: every client pulls everything again and pushes what the server lost. */
export async function renewSyncEpoch(sql: Sql): Promise<string> {
  const [row] = await sql<{ epoch: string }[]>`
    insert into sync_epoch (epoch) values (gen_random_uuid())
    on conflict (one) do update set epoch = excluded.epoch, created_at = now()
    returning epoch`;
  return row!.epoch;
}

/**
 * Cursors in lists whose server copy was deleted go to the mark at least (reset_seq): nothing is
 * left below it but tombstones, and a cursor below it means "start over" (pull).
 */
function atMarks(
  cursors: Record<string, number>,
  counted: Map<string, { seq: number; reset: number | null }>,
) {
  for (const [id, c] of counted)
    if (c.reset != null && id in cursors && cursors[id]! < c.reset) cursors[id] = c.reset;
}

/**
 * The highest seq handed out so far in each of these spaces (its counter: 0, none yet), and the
 * mark of a deleted server copy (reset_seq).
 */
async function lastSeqs(
  sql: Sql,
  ids: string[],
): Promise<Map<string, { seq: number; reset: number | null }>> {
  if (!ids.length) return new Map();
  const rows = await sql<{ id: string; seq: string; reset_seq: string | null }[]>`
    select id, seq, reset_seq from spaces where id in ${sql(ids)}`;
  return new Map(
    rows.map((r) => [
      r.id,
      { seq: Number(r.seq), reset: r.reset_seq === null ? null : Number(r.reset_seq) },
    ]),
  );
}

/**
 * Of these records, the IDs of shadowed ones (created under the ID of another list's record, by
 * someone outside that list: push) whose original is in a list the user is in: the user's devices
 * would show the copy in its place, whichever came first. Their cursors still move past them.
 */
async function originalsSeen(
  sql: Sql,
  userId: string,
  rows: { id: string; ciphertext: Buffer | null; shadowed: boolean }[],
): Promise<Set<string>> {
  const ids = [...new Set(rows.filter((r) => r.shadowed && r.ciphertext).map((r) => r.id))];
  if (!ids.length) return new Set();
  const found = await sql<{ id: string }[]>`
    select distinct o.id from records o
    join spaces s on s.id = o.space_id and s.kind <> 'personal'
    join space_members m on m.space_id = o.space_id and m.user_id = ${userId}
    where o.id in ${sql(ids)} and not o.shadowed and o.ciphertext is not null`;
  return new Set(found.map((r) => r.id));
}

/**
 * Returns records newer than the client's cursor in each space the user belongs to, up to
 * `limit` in total and `maxBytes` of ciphertext (at least one record): the personal space first
 * (it holds the keys every other space's records need, so a new device can show them as they
 * come), then the others in ID order. Spaces the client has no cursor for start at 0.
 */
export async function pull(
  sql: Sql,
  userId: string,
  since: Record<string, number>,
  {
    epoch: known,
    limit = PULL_PAGE_SIZE,
    maxBytes = MAX_PULL_BYTES,
    discovery = true,
  }: {
    epoch?: string;
    limit?: number;
    maxBytes?: number;
    /** Config USER_DISCOVERY (config.ts discoveryOn) */
    discovery?: boolean;
  } = {},
): Promise<PullResponse> {
  const [spaces, shares] = await Promise.all([
    spacesOf(sql, userId, discovery),
    sharesTag(sql, userId, discovery),
  ]);
  const cursors: Record<string, number> = {};
  for (const s of spaces) cursors[s.id] = since[s.id] ?? 0;
  const epoch = await syncEpoch(sql);
  // A client of this epoch that has seen seqs the database never handed out: it went back in
  // time (a dump restored without a new epoch). That client starts over, but the epoch stays:
  // cursors are the client's word, so any account could otherwise restart every device of every
  // user (A1LtJllF). Other devices recover once someone runs `cli.js new-epoch`. Clients that
  // don't send the epoch can't start over, so they aren't told.
  // Seqs are counted per space (migration 035), so is being ahead.
  const counted = await lastSeqs(sql, Object.keys(cursors));
  const ahead =
    known === epoch &&
    Object.entries(cursors).find(([id, seq]) => seq > (counted.get(id)?.seq ?? seq));
  // A list whose server copy was deleted (trial.ts deleteServerCopy) that this client knew
  // before (a cursor below the mark, 0 too: a list it made and pushed): it starts over and pushes
  // what it has, so the copy comes back from the devices. Only clients that can start over (they
  // send the epoch) are told. The cursors it gets from then on are at the mark at least, as
  // nothing below it is left (a new device's too).
  const reset =
    known === epoch &&
    Object.entries(since).find(([id, seq]) => {
      const mark = counted.get(id)?.reset;
      return mark != null && seq < mark;
    });
  if (ahead || reset) {
    if (ahead)
      console.warn(
        `sync: a client is ahead of the database (seq ${ahead[1]} in a space at ${counted.get(ahead[0])?.seq}): it starts over; after restoring a dump, run cli.js new-epoch`,
      );
    return {
      spaces,
      records: [],
      purged: [],
      cursors,
      more: false,
      epoch,
      restart: true,
      shares,
    };
  }
  if (spaces.length === 0)
    return { spaces, records: [], purged: [], cursors, more: false, epoch, shares };
  atMarks(cursors, counted);
  const ids = spaces.map((s) => s.id);
  // The page's keys come first (a few rows per space off the (space_id, seq) index), then only
  // the page's rows are read in full, as far as they fit in maxBytes (the sizes come from the
  // column headers, so rows past that aren't read).
  const rows = await sql<(Row & { ord: number; page_rows: number; shadowed: boolean })[]>`
    with c as (
      select * from unnest(${ids}::uuid[], ${ids.map((id) => cursors[id]!)}::bigint[])
        with ordinality as t(space_id, cursor, ord)
    ), page as (
      select k.space_id, k.id, k.seq, c.ord from c
      cross join lateral (
        select r.space_id, r.id, r.seq from records r
        where r.space_id = c.space_id and r.seq > c.cursor
        order by r.seq limit ${limit + 1}
      ) k
      order by c.ord, k.seq limit ${limit + 1}
    ), sized as (
      select r.space_id, r.id, r.key_id, r.seq, r.ciphertext, r.trashed_at is not null as trashed,
        r.shadowed, p.ord,
        count(*) over () as page_rows,
        coalesce(sum(octet_length(r.ciphertext)) over (
          order by p.ord, p.seq rows between unbounded preceding and 1 preceding), 0) as before
      from page p join records r on r.space_id = p.space_id and r.id = p.id
    )
    select space_id, id, key_id, seq, ciphertext, trashed, shadowed, ord, page_rows::int from sized
    where before < ${maxBytes}
    order by ord, seq`;
  const page = rows.slice(0, limit);
  const hidden = await originalsSeen(sql, userId, page);
  const records: ServerRecord[] = [];
  const purged: PurgedRecord[] = [];
  for (const r of page) {
    if (!r.ciphertext) purged.push(toPurged(r));
    else if (!(r.shadowed && hidden.has(r.id))) records.push(toServerRecord(r));
    cursors[r.space_id] = r.seq;
  }
  // Once the page is full, every space after the last one in it counts as more to come.
  // Cut short by size: the rest comes with the next page.
  const cut = rows.length > 0 && rows[0]!.page_rows > rows.length;
  const more =
    cut || rows.length > limit || (page.length === limit && page.at(-1)!.ord < spaces.length);
  atMarks(cursors, counted);
  return { spaces, records, purged, cursors, more, epoch, shares };
}

/** The master key only encrypts the personal space; a space key only its own space. */
function keyFits(space: { id: string; kind: string }, keyId: string): boolean {
  if (space.kind === 'personal') return keyId === 'master';
  return keyId.startsWith(`${space.id}:`);
}

/**
 * Deletes a list with its records and members; its row stays with deleted_at, so later pushes
 * into it are refused. The caller holds the space's row lock (`for update`). The hourly file
 * cleanup deletes its files.
 */
export async function deleteListSpace(tx: Sql, id: string) {
  await tx`delete from records where space_id = ${id}`;
  await tx`delete from space_members where space_id = ${id}`;
  await tx`update spaces set deleted_at = now() where id = ${id}`;
}

/**
 * Applies a push in one transaction: deletes spaces (owner only; the row stays with deleted_at,
 * so later pushes into it are refused), purges records (tombstone with a new seq; with a base_seq
 * only if the record is still at it, else its current version comes back as a conflict), and writes records whose current seq still equals base_seq, else returns the current
 * version for the client to merge. An unknown space is created with the user as owner (lists
 * are made offline). Records in deleted spaces or already purged come back in deleted_spaces
 * and purged. Space deletions and purges the user may not do are skipped and their spaces come
 * back in `refused`: a device that queued them (a member purging a shared list's trash, a member
 * removed meanwhile) must not be stuck, and clients without `refused` just drop them. Records of
 * spaces whose owner is at the record quota are left out and come back in `full` (fullSpaces).
 */
export async function push(
  sql: Sql,
  userId: string,
  req: PushRequest,
  limits?: { quota: RecordQuota; lists: number },
): Promise<PushResponse> {
  const { records, purges = [], delete_spaces = [] } = req;
  return sql.begin(async (tx) => {
    const writeSpaces = [...new Set([...records, ...purges].map((r) => r.space_id))];
    const spaceIds = [...new Set([...writeSpaces, ...delete_spaces])].sort();
    if (spaceIds.length === 0)
      return { accepted: [], conflicts: [], purged: [], deleted_spaces: [], refused: [] };
    // New lists, within the number one account may own.
    const recordSpaces = [...new Set(records.map((r) => r.space_id))];
    if (!(await createLists(tx as unknown as Sql, userId, recordSpaces, limits?.lists)))
      throw new PushRejected(413, 'too_many_lists');
    // Serialise writes per space, so seq order equals commit order within a space. Sorted, so
    // two pushes touching the same spaces can't deadlock.
    const spaces = await tx<
      { id: string; kind: string; deleted: boolean; role: string | null; seq: number }[]
    >`
      select s.id, s.kind, s.deleted_at is not null as deleted, m.role, s.seq from spaces s
      left join space_members m on m.space_id = s.id and m.user_id = ${userId}
      where s.id in ${tx(spaceIds)} order by s.id for update of s`;
    const byId = new Map(spaces.map((s) => [s.id, s]));
    // Each space counts its own seqs (migration 035): the next one here, saved at the end. A
    // gap (a number taken by a write that didn't happen) is fine, only the order counts.
    const counters = new Map(spaces.map((s) => [s.id, s.seq]));
    const nextSeq = (space: string) => {
      const n = counters.get(space)! + 1;
      counters.set(space, n);
      return n;
    };
    const deleted = new Set(spaces.filter((s) => s.deleted).map((s) => s.id));
    const refused = new Set<string>();
    const canWrite = (id: string) => {
      const role = byId.get(id)?.role;
      return role === 'owner' || role === 'editor';
    };

    for (const id of delete_spaces) {
      const space = byId.get(id);
      if (!space || space.deleted) {
        // Unknown (never pushed) or already deleted: nothing to do.
        deleted.add(id);
        continue;
      }
      if (space.kind !== 'list' || space.role !== 'owner') {
        refused.add(id);
        continue;
      }
      await deleteListSpace(tx as unknown as Sql, id);
      deleted.add(id);
    }
    for (const r of records) {
      // Spaces of pushed records were created above.
      if (!deleted.has(r.space_id) && !canWrite(r.space_id)) {
        throw new PushRejected(403, `No write access to space ${r.space_id}`);
      }
    }
    for (const r of records) {
      if (!deleted.has(r.space_id) && !keyFits(byId.get(r.space_id)!, r.key_id)) {
        throw new PushRejected(400, `Key ${r.key_id} doesn't belong to space ${r.space_id}`);
      }
      // Derived IDs in the personal space are keyed (core keys.ts): a legacy one would let the
      // server work out whom and which lists it's about again, and one keyed with todo's labels
      // (isOldKeyedId) is moved off by every client that syncs (protocol 4), never written again.
      if (byId.get(r.space_id)?.kind === 'personal' && isOldDerivedId(r.id))
        throw new PushRejected(400, 'legacy_id');
    }

    const purged: PurgedRecord[] = [];
    const conflicts: ServerRecord[] = [];
    for (const p of purges) {
      // Purges in a space the server never saw (created and purged before syncing) are no-ops.
      if (deleted.has(p.space_id) || !byId.has(p.space_id)) continue;
      if (!canWrite(p.space_id)) {
        refused.add(p.space_id);
        continue;
      }
      if (byId.get(p.space_id)!.kind === 'personal' && isOldDerivedId(p.id)) {
        // A tombstone would keep the legacy ID (a purge queued before the device moved to keyed
        // IDs): gone without one, as `forget` does.
        const [gone] = await tx<{ seq: number }[]>`
          delete from records where space_id = ${p.space_id} and id = ${p.id} returning seq`;
        if (gone) purged.push({ space_id: p.space_id, id: p.id, seq: gone.seq });
        continue;
      }
      const [row] = await tx<{ space_id: string; id: string; seq: number }[]>`
        update records set key_id = null, ciphertext = null, trashed_at = null,
          seq = ${nextSeq(p.space_id)}
        where space_id = ${p.space_id} and id = ${p.id} and ciphertext is not null
          ${p.base_seq === undefined ? tx`` : tx`and seq = ${p.base_seq}`}
        returning space_id, id, seq`;
      if (row) purged.push(toPurged(row));
      else if (p.base_seq !== undefined) {
        // Written since the version the move copied: that comes back, the record stays.
        const [cur] = await tx<Row[]>`
          select space_id, id, key_id, seq, ciphertext, trashed_at is not null as trashed
          from records where space_id = ${p.space_id} and id = ${p.id} and ciphertext is not null`;
        if (cur) conflicts.push(toServerRecord(cur));
      }
    }

    const live = records.filter((r) => !deleted.has(r.space_id));
    // The current rows of everything pushed, in one query (after the purges, so they show).
    const current = new Map<string, Row & { fixed: boolean }>();
    if (live.length) {
      const found = await tx<(Row & { fixed: boolean })[]>`
        select space_id, id, key_id, seq, ciphertext, fixed, trashed_at is not null as trashed
        from records
        where (space_id, id) in (
          select * from unnest(${live.map((r) => r.space_id)}::uuid[], ${live.map((r) => r.id)}::uuid[]))`;
      for (const row of found) current.set(`${row.space_id}/${row.id}`, row);
    }

    // Records of spaces whose owner is at the record quota stay on the device; the rest goes.
    const full =
      limits && live.length
        ? await fullSpaces(tx as unknown as Sql, live, current, limits.quota, byId)
        : new Set<string>();
    const writes = full.size ? live.filter((r) => !full.has(r.space_id)) : live;

    // A new record in a shared space under an ID another one already has, from a member of that
    // one who can't edit it: dropped (see below). From someone outside it: written, but shadowed
    // (pull never sends it to a member of the other one). Outsiders may know its IDs (a former
    // member, a read-only link), and a backup restored into a new account brings the old account's
    // IDs along: dropping those lost its tasks on every other device (JxVDSxy0).
    const clashes = new Set<string>();
    const shadowed = new Set<string>();
    const creates = writes.filter(
      (r) => !current.has(`${r.space_id}/${r.id}`) && byId.get(r.space_id)!.kind !== 'personal',
    );
    if (creates.length) {
      const found = await tx<{ id: string; role: string | null; live: boolean }[]>`
        select r.id, m.role, r.ciphertext is not null as live from records r
        join spaces s on s.id = r.space_id and s.kind <> 'personal'
        left join space_members m on m.space_id = r.space_id and m.user_id = ${userId}
        where r.id in ${tx([...new Set(creates.map((r) => r.id))])}`;
      for (const row of found) {
        if (row.role === 'owner' || row.role === 'editor') continue;
        if (row.role) clashes.add(row.id);
        else if (row.live) shadowed.add(row.id);
      }
    }

    const accepted: PushResponse['accepted'] = [];
    for (const r of writes) {
      const key = `${r.space_id}/${r.id}`;
      const row = current.get(key);
      // Record IDs are unique across spaces (a move copies under a new ID), so this is a member
      // of two lists hiding an item of one (devices keep the copy that came first) behind a copy
      // in the other. Unless they may edit that list anyway: dropped without a word (QNFUy4yO;
      // docs/decisions.md). Personal spaces don't count: members'
      // key records share an ID there, and the client lets the personal space win.
      if (!row && clashes.has(r.id)) continue;
      if (row && !row.ciphertext) {
        purged.push(toPurged(row));
        continue;
      }
      // A key never changes once it's on the server: another device's copy of the same
      // version loses, and that device adopts this one (docs/decisions.md). Key
      // records live in the personal space only: elsewhere create_only (and a row fixed by it
      // before) is a plain write, or any editor of a list could freeze its records for good.
      const personal = byId.get(r.space_id)!.kind === 'personal';
      const fixed = personal && !!r.create_only;
      if (row && (row.seq !== r.base_seq || (personal && row.fixed) || fixed)) {
        conflicts.push(toServerRecord(row));
        continue;
      }
      // One write per record: the space rows are locked, so seq order is commit order.
      const ciphertext = Buffer.from(r.ciphertext);
      // The trash mark (5iguuKMi): set (keeping the time it first went), or cleared. Deleting a
      // list is its owner's: anyone else's mark on its own record leaves the owner's as it was.
      const space = byId.get(r.space_id)!;
      const mark = !r.trashed
        ? 'clear'
        : r.id === r.space_id && space.kind === 'list' && space.role !== 'owner'
          ? 'keep'
          : 'set';
      const [written] = await tx<{ seq: number; trashed: boolean }[]>`
        insert into records (space_id, id, key_id, seq, ciphertext, fixed, trashed_at, shadowed)
        values (${r.space_id}, ${r.id}, ${r.key_id}, ${nextSeq(r.space_id)}, ${ciphertext},
          ${fixed}, case when ${mark}::text = 'set' then now() end, ${!row && shadowed.has(r.id)})
        on conflict (space_id, id) do update
          set key_id = excluded.key_id, seq = excluded.seq, ciphertext = excluded.ciphertext,
            trashed_at = case ${mark}::text
              when 'set' then coalesce(records.trashed_at, now())
              when 'keep' then records.trashed_at end
        returning seq, trashed_at is not null as trashed`;
      // The same record twice in one push: the second sees the first's write.
      current.set(key, {
        space_id: r.space_id,
        id: r.id,
        key_id: r.key_id,
        seq: written!.seq,
        ciphertext,
        fixed,
        trashed: written!.trashed,
      });
      accepted.push({ space_id: r.space_id, id: r.id, seq: written!.seq });
    }
    for (const s of spaces)
      if (counters.get(s.id) !== s.seq)
        await tx`update spaces set seq = ${counters.get(s.id)!} where id = ${s.id}`;
    const deletedSpaces = [
      ...new Set([
        ...delete_spaces.filter((id) => !refused.has(id)),
        ...records.map((r) => r.space_id).filter((id) => deleted.has(id)),
      ]),
    ];
    return {
      accepted,
      conflicts,
      purged,
      deleted_spaces: deletedSpaces,
      refused: [...refused],
      ...(full.size ? { full: [...full] } : {}),
    };
  });
}

/**
 * Deletes records under derived IDs of an earlier generation (legacy unkeyed ones, and those
 * keyed with todo's labels: isOldDerivedId) whose copies a device moved to current ones (core
 * rekey.ts), without a tombstone: one would keep the old ID, which for a legacy one the server can
 * work out from public values and so learn whom and which list it's about. Only those IDs (random
 * ones would vanish from other members' devices unnoticed), only in spaces the user may write, and only
 * at the seq the device saw: a row written since stays and comes back in `conflicts`, so its
 * changes move along too. In a list, an unkeyed one (isLegacyDerivedId) is purged instead, with a
 * tombstone other devices pull: moved copies and occurrences have IDs of that shape there, and
 * deleting one of those unseen would take it from fresh devices only. With `tombstones` (the
 * device's cursor in its personal space), also the personal space's tombstones under such IDs up
 * to there, which it has pulled and dropped.
 */
export async function forget(
  sql: Sql,
  userId: string,
  req: ForgetRequest,
): Promise<ForgetResponse> {
  const records = req.records.filter((r) => isOldDerivedId(r.id));
  return sql.begin(async (tx) => {
    const spaceIds = [...new Set(records.map((r) => r.space_id))].sort();
    if (req.tombstones) spaceIds.push(userId);
    // Locked like a push, so a push into the same space waits.
    const spaces = spaceIds.length
      ? await tx<{ id: string; kind: string; role: string | null; seq: number }[]>`
          select s.id, s.kind, m.role, s.seq from spaces s
          join space_members m on m.space_id = s.id and m.user_id = ${userId}
          where s.id in ${tx([...new Set(spaceIds)].sort())} and s.deleted_at is null
          order by s.id for update of s`
      : [];
    const writable = new Set(
      spaces.filter((s) => s.role === 'owner' || s.role === 'editor').map((s) => s.id),
    );
    const forgotten: ForgetResponse['forgotten'] = [];
    const conflicts: ServerRecord[] = [];
    const inList = new Set(spaces.filter((s) => s.kind !== 'personal').map((s) => s.id));
    const purge = (r: { space_id: string; id: string }) =>
      inList.has(r.space_id) && isLegacyDerivedId(r.id);
    for (const r of records.filter((r) => writable.has(r.space_id) && purge(r))) {
      const space = spaces.find((s) => s.id === r.space_id)!;
      const [row] = await tx<{ seq: number }[]>`
        update records set key_id = null, ciphertext = null, trashed_at = null,
          seq = ${space.seq + 1}
        where space_id = ${r.space_id} and id = ${r.id} and seq = ${r.seq}
          and ciphertext is not null
        returning seq`;
      if (row) {
        space.seq++;
        await tx`update spaces set seq = ${space.seq} where id = ${space.id}`;
        forgotten.push({ space_id: r.space_id, id: r.id });
        continue;
      }
      const [cur] = await tx<Row[]>`
        select space_id, id, key_id, seq, ciphertext, trashed_at is not null as trashed from records
        where space_id = ${r.space_id} and id = ${r.id} and ciphertext is not null`;
      if (cur) conflicts.push(toServerRecord(cur));
      else forgotten.push({ space_id: r.space_id, id: r.id });
    }
    const mine = records.filter((r) => writable.has(r.space_id) && !purge(r));
    if (mine.length) {
      const spaceCol = mine.map((r) => r.space_id);
      const idCol = mine.map((r) => r.id);
      // Tombstones go whatever their seq: nothing to keep in them.
      await tx`
        delete from records r using unnest(
          ${spaceCol}::uuid[], ${idCol}::uuid[], ${mine.map((r) => r.seq)}::bigint[]
        ) as f(space_id, id, seq)
        where r.space_id = f.space_id and r.id = f.id and (r.seq = f.seq or r.ciphertext is null)`;
      const left = await tx<Row[]>`
        select space_id, id, key_id, seq, ciphertext, trashed_at is not null as trashed from records
        where (space_id, id) in (select * from unnest(${spaceCol}::uuid[], ${idCol}::uuid[]))`;
      const changed = new Set(left.map((r) => `${r.space_id}/${r.id}`));
      conflicts.push(...left.map(toServerRecord));
      // Gone now, or not there before either (another device forgot it first).
      for (const r of mine)
        if (!changed.has(`${r.space_id}/${r.id}`))
          forgotten.push({ space_id: r.space_id, id: r.id });
    }
    if (req.tombstones && writable.has(userId))
      await tx`
        delete from records where space_id = ${userId} and ciphertext is null
          and seq <= ${req.tombstones}
          and substr(id::text, 15, 1) = '8'
          and substr(id::text, 20, 1) in ('8', '9', 'a', 'b', 'e', 'f')`;
    return { forgotten, conflicts };
  });
}

/**
 * Of the spaces records are pushed into, the ones whose new records and growth would take their
 * owner past the record quota (shared lists count for their owner, whoever writes). Their records
 * are left out of the push (`full`) and stay on the device; the rest goes through. Refusing the
 * push whole (413 storage_full) would let a member who filled a shared list stop its owner's every
 * push and their own lists too.
 * Space by space, the personal space first (keys and settings), each counted in when it fits. A
 * conflict or a second copy in the same push counts too, which only matters right at the limit.
 */
async function fullSpaces(
  sql: Sql,
  live: PushRequest['records'],
  current: Map<string, Row>,
  quota: RecordQuota,
  spaces: Map<string, { kind: string }>,
): Promise<Set<string>> {
  const add = new Map<string, { records: number; bytes: number }>();
  for (const r of live) {
    const row = current.get(`${r.space_id}/${r.id}`);
    if (row && !row.ciphertext) continue;
    const a = add.get(r.space_id) ?? { records: 0, bytes: 0 };
    if (!row) a.records++;
    a.bytes += r.ciphertext.length - (row?.ciphertext?.length ?? 0);
    add.set(r.space_id, a);
  }
  const full = new Set<string>();
  if (!add.size) return full;
  const owners = new Map(
    (
      await sql<{ space_id: string; user_id: string }[]>`
        select space_id, user_id from space_members
        where role = 'owner' and space_id in ${sql([...add.keys()])}`
    ).map((o) => [o.space_id, o.user_id]),
  );
  const personal = (id: string) => (spaces.get(id)?.kind === 'personal' ? 0 : 1);
  /** What each owner's spaces counted in so far add, not written yet */
  const counted = new Map<string, { records: number; bytes: number }>();
  for (const id of [...add.keys()].sort((a, b) => personal(a) - personal(b))) {
    const owner = owners.get(id);
    if (!owner) continue;
    const a = add.get(id)!;
    const before = counted.get(owner) ?? { records: 0, bytes: 0 };
    if (!(await quota.allows(sql, owner, a, before))) full.add(id);
    else counted.set(owner, { records: before.records + a.records, bytes: before.bytes + a.bytes });
  }
  return full;
}

/**
 * Records left under unkeyed derived IDs (`isLegacyDerivedId`), per space kind: what devices
 * haven't moved to keyed IDs yet (docs/architecture/records.md, "Derived IDs"). `spaces`: how
 * many personal spaces or lists hold them. `only`: of these spaces (tests).
 */
export const legacyIds = (sql: Sql, only?: string[]) =>
  sql<{ kind: string; live: number; tombstones: number; spaces: number }[]>`
    select s.kind, count(*) filter (where r.ciphertext is not null)::int as live,
      count(*) filter (where r.ciphertext is null)::int as tombstones,
      count(distinct r.space_id)::int as spaces
    from records r join spaces s on s.id = r.space_id and s.deleted_at is null
    where substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('8', '9', 'a', 'b')
      ${only ? sql`and s.id in ${sql(only)}` : sql``}
    group by 1 order by 1`;

/** Records per format (the first byte of their ciphertext) and space owner, for the admin. */
export async function recordFormats(
  sql: Sql,
): Promise<{ email: string | null; format: number; records: number }[]> {
  const rows = await sql<{ email_enc: Buffer | null; format: number; records: number }[]>`
    select (array_agg(u.email_enc))[1] as email_enc, get_byte(r.ciphertext, 0) as format,
      count(*)::int as records
    from records r
    join spaces s on s.id = r.space_id and s.deleted_at is null
    left join space_members m on m.space_id = s.id and m.role = 'owner'
    left join users u on u.id = m.user_id
    where r.ciphertext is not null
    group by u.id, 2`;
  // Sorted here: the addresses are sealed in the database (nulls last, as the old order by).
  return rows
    .map((r) => ({ email: openEmail(r.email_enc), format: r.format, records: r.records }))
    .sort(
      (a, b) =>
        (a.email === null ? 1 : 0) - (b.email === null ? 1 : 0) ||
        (a.email ?? '').localeCompare(b.email ?? '') ||
        a.format - b.format,
    );
}
