/**
 * Empties the trash on the server (5iguuKMi): what has been in it past the app's TRASH_DAYS plus
 * a margin goes, as a client's purge would do it, also where no app runs any more (CLI-only lists,
 * viewers, someone who stopped using the app). The apps still purge on their own (core
 * repo/trash.ts); whichever comes first wins, twice is harmless.
 *
 * `records.trashed_at` (migration 056) is the server's own time of the first push that marked the
 * record trashed (PushRecord.trashed), so no device's clock decides. A list's own record trashed:
 * the whole list goes, like its owner's `delete_spaces`. Anything else: a tombstone with the next
 * seq of its space, like a client's purge, so devices drop it on their next pull. The hourly file
 * cleanup then deletes their files (files.ts cleanUpFiles).
 *
 * Load: the lookups read the partial index records_trashed_at, which holds only trashed rows;
 * the writes go in batches, one short transaction per list or per batch of a space.
 */
import { TRASH_DAYS } from '@ensydo/core';
import { exclusive, LOCKS, type Sql } from './db';
import { deleteListSpace } from './sync';

/** The app shows TRASH_DAYS; a device that was offline gets this many days more to sync. */
export const TRASH_MARGIN_DAYS = 3;
export const SERVER_TRASH_DAYS = TRASH_DAYS + TRASH_MARGIN_DAYS;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Purges what was marked trashed more than SERVER_TRASH_DAYS before `now`: deletes lists,
 * tombstones other records (at most `batch` per transaction). Returns how many of each.
 */
export async function purgeTrash(
  sql: Sql,
  now = new Date(),
  batch = 500,
): Promise<{ lists: number; records: number }> {
  const cutoff = new Date(now.getTime() - SERVER_TRASH_DAYS * DAY_MS);
  let lists = 0;
  let records = 0;

  // Lists first: their records go with them.
  for (;;) {
    const due = await sql<{ id: string }[]>`
      select r.space_id as id from records r
      join spaces s on s.id = r.space_id and s.kind = 'list' and s.deleted_at is null
      where r.trashed_at < ${cutoff} and r.id = r.space_id and r.ciphertext is not null
      limit ${batch}`;
    let done = 0;
    for (const { id } of due) {
      const gone = await sql.begin(async (tx_) => {
        const tx = tx_ as unknown as Sql;
        // The space's row first, as pushes lock it; then looked at again: a restore pushed
        // meanwhile cleared the mark.
        const [space] = await tx`
          select 1 from spaces where id = ${id} and deleted_at is null for update`;
        if (!space) return false;
        const [still] = await tx`
          select 1 from records where space_id = ${id} and id = ${id}
            and trashed_at < ${cutoff} and ciphertext is not null`;
        if (!still) return false;
        await deleteListSpace(tx, id);
        return true;
      });
      if (gone) done++;
    }
    lists += done;
    if (due.length < batch || done === 0) break;
  }

  // Everything else: tombstones, space by space (each space's seqs in order, under its lock).
  for (;;) {
    const spaces = await sql<{ space_id: string }[]>`
      select distinct r.space_id from records r
      join spaces s on s.id = r.space_id and s.deleted_at is null
      where r.trashed_at < ${cutoff} and r.id <> r.space_id and r.ciphertext is not null
      limit 100`;
    let done = 0;
    for (const { space_id } of spaces) {
      for (;;) {
        const n = await sql.begin(async (tx_) => {
          const tx = tx_ as unknown as Sql;
          const [space] = await tx<{ seq: string }[]>`
            select seq from spaces where id = ${space_id} and deleted_at is null for update`;
          if (!space) return 0;
          const seq = Number(space.seq);
          const rows = await tx<{ seq: string }[]>`
            with due as (
              select id, row_number() over (order by id) as n from records
              where space_id = ${space_id} and trashed_at < ${cutoff} and id <> space_id
                and ciphertext is not null
              order by id limit ${batch})
            update records r
            set key_id = null, ciphertext = null, trashed_at = null, seq = ${seq} + due.n
            from due where r.space_id = ${space_id} and r.id = due.id
            returning r.seq`;
          if (rows.length)
            await tx`update spaces set seq = ${seq + rows.length} where id = ${space_id}`;
          return rows.length;
        });
        done += n;
        if (n < batch) break;
      }
    }
    records += done;
    if (spaces.length < 100 || done === 0) break;
  }
  return { lists, records };
}

/** Runs the trash purge now and every hour, one server process at a time. Returns a stop function. */
export function startTrashPurge(sql: Sql): () => void {
  const run = () =>
    void exclusive(sql, LOCKS.trashPurge, () => purgeTrash(sql))
      .then(
        (n) =>
          n &&
          (n.lists || n.records) &&
          console.log(
            `trash purge: ${n.lists} list(s), ${n.records} record(s) trashed over ${SERVER_TRASH_DAYS} days ago`,
          ),
      )
      .catch((err) => console.error('trash purge failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}
