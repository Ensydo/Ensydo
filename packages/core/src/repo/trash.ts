/**
 * Purging trashed lists and tasks, and what expired in the trash.
 * Split out of repo.ts, which re-exports all of them.
 */
import type { Stamped } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { TRASH_DAYS } from './write';
import { commentsOf } from './comments';
import { habitRecordsOf } from './habits';
import { currentTime } from '../host';

/** Deletes items for good, with their comments. */
export const purgeItems = async (engine: SyncEngine, ids: string[]) =>
  engine.purge([...ids, ...(await commentsOf(engine, ids)).map((c) => c.id)]);

/** Deletes a list, its items and its keys for good. */
export const purgeList = (engine: SyncEngine, id: string) => engine.deleteSpace(id);

/**
 * Per device: when it first saw each record in the trash (its `deletedAt` then, and the time by
 * this device's clock).
 */
const META_TRASH_SEEN = 'trashSeen';

/**
 * Purges what has been in the trash for more than TRASH_DAYS (any device may; twice is
 * harmless). Only where the user may: a shared list's owner deletes it, its editors purge in
 * it; the rest waits for them. Spaces the server doesn't know yet (never synced) are the user's.
 *
 * `deletedAt` is the deleting device's clock, so the trash also has to have been seen here for
 * TRASH_DAYS, by this device's clock: a device whose clock is a month ahead (purging) or behind
 * (deleting) can't empty everyone's trash at once. Records first seen now wait their days.
 */
export async function purgeExpired(engine: SyncEngine, now = currentTime()): Promise<number> {
  const cutoff = now - TRASH_DAYS * 24 * 60 * 60 * 1000;
  const roles = new Map((await engine.spaces()).map((s) => [s.id, s.role]));
  const seen = parseSeen(await engine.storage.getMeta(META_TRASH_SEEN));
  const stillSeen: Record<string, [string, number]> = {};
  const expired = (r: LocalRecord, s: Stamped) => {
    const deletedAt = s.fields.deletedAt as string | null | undefined;
    if (!deletedAt) return false;
    const was = seen[r.id];
    const at = was?.[0] === deletedAt ? was[1] : now;
    stillSeen[r.id] = [deletedAt, at];
    return (
      Date.parse(deletedAt) < cutoff &&
      at < cutoff &&
      (roles.get(r.spaceId) ?? 'owner') !== 'viewer'
    );
  };
  const items: string[] = [];
  const lists: string[] = [];
  const records = await engine.storage.all();
  for (const r of records) {
    const p = r.payload;
    if (
      p?.type === 'list' &&
      r.id === r.spaceId &&
      expired(r, p) &&
      (roles.get(r.id) ?? 'owner') === 'owner'
    )
      lists.push(r.id);
    if (
      (p?.type === 'item' ||
        p?.type === 'section' ||
        p?.type === 'comment' ||
        p?.type === 'habit' ||
        p?.type === 'habitCategory' ||
        p?.type === 'calendar' ||
        p?.type === 'filter' ||
        p?.type === 'template') &&
      expired(r, p)
    )
      items.push(r.id);
  }
  // Comments go with their task, logs and habitPrefs with their habit.
  items.push(...(await commentsOf(engine, items, records)).map((c) => c.id));
  items.push(...(await habitRecordsOf(engine, items, records)));
  if (items.length) await engine.purge([...new Set(items)]);
  for (const id of lists) await engine.deleteSpace(id);
  for (const id of [...items, ...lists]) delete stillSeen[id];
  await engine.storage.setMeta(META_TRASH_SEEN, JSON.stringify(stillSeen));
  return items.length + lists.length;
}

function parseSeen(saved: string | undefined): Record<string, [string, number] | undefined> {
  try {
    const seen: unknown = saved ? JSON.parse(saved) : {};
    return seen && typeof seen === 'object' ? (seen as Record<string, [string, number]>) : {};
  } catch {
    return {};
  }
}
