import { createWriteStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FilesConfig } from './config';
import { planOf, trialOnly } from './billing';
import { exclusive, LOCKS, type Sql } from './db';
import { ALL_KINDS, createLists, membership } from './spaces';
import { DEFAULT_LIMITS } from './quotas';
import { storeOf } from './storage';

/**
 * Attachments: encrypted files stored as they come under `<space>/<file>`, at FILES_DIR or in an
 * S3-compatible bucket (storage.ts, docs/architecture.md).
 */

export class FileError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 404 | 409 | 413,
  ) {
    super(code);
  }
}

/** The biggest ciphertext a file of `max` bytes makes (secretstream: header + a tag per chunk). */
export const maxEncrypted = (max: number) => max + 24 + 17 * Math.max(1, Math.ceil(max / 65536));

const keyOf = (space: string, id: string) => `${space}/${id}`;

const roleIn = async (sql: Sql, space: string, user: string) =>
  (await membership(sql, space, user, ALL_KINDS))?.role;

/** A temporary name per upload, so concurrent uploads of one file ID don't share a file. */
const partialOf = (cfg: FilesConfig, space: string, id: string) =>
  join(cfg.dir, space, `${id}.${randomBytes(6).toString('hex')}.partial`);

/**
 * Checks that the user may add files to a list: they own or edit it, or the server doesn't know it
 * yet (made offline, its records not pushed yet). Such a list is created with the file's row
 * (addRow), as a push would, so an upload that's refused makes none.
 */
async function mayAdd(sql: Sql, space: string, user: string) {
  const role = await roleIn(sql, space, user);
  if (role === 'owner' || role === 'editor') return;
  const [known] = await sql`select 1 from spaces where id = ${space}`;
  // Agents make no lists (docs/decisions.md, "Agents").
  const [agent] = await sql`select 1 from users where id = ${user} and owner_id is not null`;
  if (known || agent) throw new FileError('no_access', 403);
}

/**
 * What the files in the lists (and personal space) the user owns add up to (encrypted). Like
 * records, files count for the owner of the list they're in, whoever uploaded them: the server
 * keeps no uploader (HS7FANsw).
 */
export async function usedBytes(sql: Sql, owner: string): Promise<number> {
  const [row] = await sql<{ used: string }[]>`
    select coalesce(sum(f.size), 0) as used
    from space_members m join files f on f.space_id = m.space_id
    where m.user_id = ${owner} and m.role = 'owner'`;
  return Number(row!.used);
}

/** Whose quota a file in `space` counts against: its owner's, or the uploader's for a list the server doesn't know yet (it becomes theirs). */
async function quotaHolder(sql: Sql, space: string, user: string): Promise<string> {
  const [row] = await sql<{ user_id: string }[]>`
    select user_id from space_members where space_id = ${space} and role = 'owner'`;
  return row?.user_id ?? user;
}

/**
 * Records a stored file, within its list owner's quota, and makes its list if the server doesn't
 * know it yet, within the lists limit. One at a time per owner, so two uploads (by anyone) can't
 * both fit the quota's last bit. False if the file ID is taken.
 */
async function addRow(
  sql: Sql,
  cfg: FilesConfig,
  f: { space: string; id: string; item: string; user: string; size: number },
): Promise<boolean> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Sql;
    // The uploader's row (for the lists limit) and the owner's (for the quota), in one order, so
    // two people uploading into each other's lists don't deadlock. Users before spaces, as pushes.
    const holder = await quotaHolder(tx, f.space, f.user);
    await tx`select 1 from users where id in ${tx([...new Set([f.user, holder])])}
      order by id for update`;
    if (!(await createLists(tx, f.user, [f.space], cfg.maxLists ?? DEFAULT_LIMITS.lists)))
      throw new FileError('too_many_lists', 413);
    // Its owner can't change hands now (makeOwner and deleting an account lock the list).
    await tx`select 1 from spaces where id = ${f.space} for share`;
    const owner = await quotaHolder(tx, f.space, f.user);
    // Handed over since the first look (rare): that one's quota, under their lock too.
    if (owner !== holder) await tx`select 1 from users where id = ${owner} for update`;
    // Under the lock, so a list left or deleted since mayAdd takes no file.
    const role = await roleIn(tx, f.space, f.user);
    if (role !== 'owner' && role !== 'editor') throw new FileError('no_access', 403);
    const rows = await tx`insert into files (space_id, id, item_id, size)
      values (${f.space}, ${f.id}, ${f.item}, ${f.size})
      on conflict do nothing returning id`;
    // Checked with the new row in, so the transaction rolls it back when over.
    if (rows.length) await checkQuota(tx, cfg, owner, 0);
    return rows.length > 0;
  });
}

/**
 * Records a file that's in the store under `key` (addRow). When it can't be, the stored file goes
 * again, unless another upload or copy of the same file was recorded meanwhile.
 */
async function recordStored(
  sql: Sql,
  cfg: FilesConfig,
  key: string,
  f: { space: string; id: string; item: string; user: string; size: number },
): Promise<boolean> {
  try {
    return await addRow(sql, cfg, f);
  } catch (err) {
    const [kept] = await sql`select 1 from files where space_id = ${f.space} and id = ${f.id}`;
    if (!kept) await storeOf(cfg).delete(key);
    throw err;
  }
}

/** Whether `owner`'s lists can take `adding` more bytes (0: the new row is in already). */
async function checkQuota(sql: Sql, cfg: FilesConfig, owner: string, adding: number) {
  const used = (await usedBytes(sql, owner)) + adding;
  if (used > cfg.quotaBytes) throw new FileError('quota', 413);
  // The free trial's smaller quota (TRIAL_FILES_MB), looked up only past it.
  if (
    cfg.trialQuotaBytes !== undefined &&
    used > cfg.trialQuotaBytes &&
    trialOnly(await planOf(sql, owner))
  )
    throw new FileError('quota', 413);
  // Many tiny files fill the table and the disk's inodes long before the quota (quotas.ts).
  const max = cfg.maxFiles ?? DEFAULT_LIMITS.files;
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n
    from space_members m join files f on f.space_id = m.space_id
    where m.user_id = ${owner} and m.role = 'owner'`;
  // With the new row in (addRow): over only past the limit.
  if (row!.n + (adding ? 1 : 0) > max) throw new FileError('too_many_files', 413);
}

/**
 * Stores an uploaded (encrypted) file. Stored first, then recorded, as copies are: a row never
 * points at a file that isn't there, so an upload whose store write failed can be tried again
 * under the same ID (a restore's re-upload: 02#2 of the deep review). Of two uploads of one
 * ID at once, the second write wins the store and the first the row: both are the same file (its
 * ID is new for each attachment; a restore uploads the device's copy of it).
 */
export async function putFile(
  sql: Sql,
  cfg: FilesConfig,
  req: { space: string; id: string; item: string; user: string; length: number | undefined },
  body: ReadableStream<Uint8Array> | null,
): Promise<void> {
  const limit = maxEncrypted(cfg.maxFileBytes);
  if (!body) throw new FileError('empty', 400);
  if (req.length !== undefined && req.length > limit) throw new FileError('too_large', 413);
  await mayAdd(sql, req.space, req.user);
  const [exists] = await sql`select 1 from files where space_id = ${req.space} and id = ${req.id}`;
  if (exists) throw new FileError('exists', 409);
  await checkQuota(sql, cfg, await quotaHolder(sql, req.space, req.user), req.length ?? 0);

  const partial = partialOf(cfg, req.space, req.id);
  await mkdir(join(cfg.dir, req.space), { recursive: true });
  let size = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      done(size > limit ? new FileError('too_large', 413) : null, chunk);
    },
  });
  const key = keyOf(req.space, req.id);
  try {
    await pipeline(Readable.fromWeb(body as never), count, createWriteStream(partial));
    await storeOf(cfg).put(key, partial, size);
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
  // Another upload of this ID was recorded meanwhile: its row stays, and so does the file.
  if (!(await recordStored(sql, cfg, key, { ...req, size }))) throw new FileError('exists', 409);
}

/** A file to send to a member of its list. */
export async function getFile(sql: Sql, cfg: FilesConfig, space: string, id: string, user: string) {
  if (!(await roleIn(sql, space, user))) throw new FileError('not_found', 404);
  return getListFile(sql, cfg, space, id);
}

/** A list's file, for whoever may read the list (a member, or its read-only link). */
export async function getListFile(sql: Sql, cfg: FilesConfig, space: string, id: string) {
  const [row] = await sql<{ size: string }[]>`
    select size from files where space_id = ${space} and id = ${id}`;
  if (!row) throw new FileError('not_found', 404);
  const file = await storeOf(cfg).get(keyOf(space, id));
  if (!file) throw new FileError('not_found', 404);
  return file;
}

/**
 * Of these files, the ones without a row in lists the user may add files to: what a device
 * uploads again after a restored database (core's restoreFiles).
 */
export async function missingFiles(
  sql: Sql,
  user: string,
  files: { space: string; id: string }[],
): Promise<{ space: string; id: string }[]> {
  if (!files.length) return [];
  const spaces = [...new Set(files.map((f) => f.space))];
  const writable = new Set(
    (
      await sql<{ space_id: string }[]>`
        select m.space_id from space_members m join spaces s on s.id = m.space_id
        where m.user_id = ${user} and m.role in ('owner', 'editor')
          and m.space_id in ${sql(spaces)} and s.deleted_at is null`
    ).map((r) => r.space_id),
  );
  const asked = files.filter((f) => writable.has(f.space));
  if (!asked.length) return [];
  const have = new Set(
    (
      await sql<{ space_id: string; id: string }[]>`
        select space_id, id from files
        where space_id in ${sql([...writable])} and id in ${sql(asked.map((f) => f.id))}`
    ).map((r) => `${r.space_id}/${r.id}`),
  );
  return asked.filter((f) => !have.has(`${f.space}/${f.id}`));
}

/** Deletes a file (owners and editors). */
export async function deleteFile(
  sql: Sql,
  cfg: FilesConfig,
  space: string,
  id: string,
  user: string,
) {
  const role = await roleIn(sql, space, user);
  if (role !== 'owner' && role !== 'editor') throw new FileError('no_access', 403);
  await sql`delete from files where space_id = ${space} and id = ${id}`;
  await storeOf(cfg).delete(keyOf(space, id));
}

/**
 * Copies file `source` of list `from` into list `space` as file `id`, for another item: a task
 * moved there (same ID), or a duplicate (a new ID, in the same list or another), so every task
 * has a file of its own to delete. The user must be able to read the source and write the
 * target. Copying again is a no-op, but for a row whose item is gone: that one moves to the new
 * item.
 */
export async function copyFileTo(
  sql: Sql,
  cfg: FilesConfig,
  req: { from: string; source: string; space: string; id: string; item: string; user: string },
) {
  if (!(await roleIn(sql, req.from, req.user))) throw new FileError('not_found', 404);
  const [src] = await sql<{ size: string }[]>`
    select size from files where space_id = ${req.from} and id = ${req.source}`;
  if (!src) throw new FileError('not_found', 404);
  await mayAdd(sql, req.space, req.user);
  // There already: a task moved away and back (Undo) finds the row of its first record, which
  // the move purges. The row follows the new item, with a new day's grace for its record to be
  // pushed (cleanUpFiles), or the cleanup deletes the file under it. That record can still be
  // live when the copy comes (an Undo within a second, before the move's purge is pushed), so a
  // copy from another list under the same file ID (only a move back does that) always takes
  // the row. Otherwise a row whose item is still there stays as it is (an older app's
  // duplicate in the same list). One statement, so the cleanup either sees the new row or ran
  // before.
  const back = req.from !== req.space && req.source === req.id;
  const [moved] = await sql`
    update files f set item_id = ${req.item}, created_at = now()
    where f.space_id = ${req.space} and f.id = ${req.id}
      and (${back} or not exists (
        select 1 from records r
        where r.space_id = f.space_id and r.id = f.item_id and r.ciphertext is not null))
    returning 1`;
  if (moved) return;
  const [exists] = await sql`select 1 from files where space_id = ${req.space} and id = ${req.id}`;
  if (exists) return;
  await checkQuota(sql, cfg, await quotaHolder(sql, req.space, req.user), Number(src.size));
  const key = keyOf(req.space, req.id);
  // Copied first, then recorded: a row never points at a file that isn't there.
  if (!(await storeOf(cfg).copy(keyOf(req.from, req.source), key)))
    throw new FileError('not_found', 404);
  // Of two copies at once, the second finds the row taken; the file is the same.
  await recordStored(sql, cfg, key, { ...req, size: Number(src.size) });
}

/**
 * Deletes files whose item is gone: purged, its list deleted, or never pushed (an upload whose
 * item didn't follow within a day). Returns how many.
 */
export async function cleanUpFiles(sql: Sql, cfg: FilesConfig, graceHours = 24): Promise<number> {
  const orphans = await sql<{ space_id: string; id: string }[]>`
    delete from files f
    where f.created_at < now() - make_interval(hours => ${graceHours})
      and not exists (
        select 1 from records r
        where r.space_id = f.space_id and r.id = f.item_id and r.ciphertext is not null)
    returning space_id, id`;
  for (const f of orphans) await storeOf(cfg).delete(keyOf(f.space_id, f.id));
  return orphans.length;
}

/** Deletes stored files of a list whose rows are gone already (trial.ts deleteServerCopy). */
export async function deleteStoredFiles(cfg: FilesConfig, space: string, ids: string[]) {
  for (const id of ids) await storeOf(cfg).delete(keyOf(space, id));
}

/** Runs the cleanup every hour. Returns a stop function. */
export function startFileCleanup(sql: Sql, cfg: FilesConfig): () => void {
  // One process at a time; a second run right after another finds nothing left (harmless).
  const run = () =>
    void exclusive(sql, LOCKS.fileCleanup, () => cleanUpFiles(sql, cfg))
      .then((n) => n && console.log(`deleted ${n} attachment(s) whose task is gone`))
      .catch((err) => console.error('attachment cleanup failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}
