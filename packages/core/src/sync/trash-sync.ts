/**
 * Keeping the server's trash marks right (trash-mark.ts, 5iguuKMi): what the engine does around
 * them beyond the push itself. Loaded on first use, not with the app's start.
 */
import type { SpaceRole } from '../protocol';
import type { Payload } from '../schema';
import type { LocalRecord, StorageAdapter } from './storage';
import { inTrash, trashMark, trashParentId } from './trash-mark';

export interface TrashContext {
  storage: StorageAdapter;
  personalSpace: string;
  /** This user's role per space, as the last pull said */
  roles(): Promise<Map<string, SpaceRole>>;
  /** Marks records to be pushed again as they are */
  touch(ids: string[]): Promise<void>;
}

/**
 * Whether this device may set the record's mark: a space it may write; a list's own record only
 * as its owner (the server keeps no one else's mark there: deleting a list is the owner's).
 */
async function markable(ctx: TrashContext) {
  const roles = await ctx.roles();
  return (r: Pick<LocalRecord, 'id' | 'spaceId'>) => {
    if (r.spaceId === ctx.personalSpace) return true;
    const role = roles.get(r.spaceId);
    if (r.id === r.spaceId) return role === 'owner';
    return role === 'owner' || role === 'editor';
  };
}

/**
 * Marks the comments of tasks, and the log and prefs of habits, that went into the trash or came
 * back out, to be pushed again with their parent's mark: a restored task's comments must lose
 * theirs, or the server would empty them from the trash with the rest.
 */
export async function followTrash(
  ctx: TrashContext,
  flipped: Map<string, { type: string; spaceId: string }>,
): Promise<void> {
  const all = [...flipped];
  const items = all.filter(([, f]) => f.type === 'item').map(([id]) => id);
  // A habit's log is in its space; its prefs follow it only there too (trashMark).
  const habitSpaces = new Set(all.filter(([, f]) => f.type === 'habit').map(([, f]) => f.spaceId));
  const candidates = items.length ? await ctx.storage.childrenOf(items) : [];
  for (const space of habitSpaces) candidates.push(...(await ctx.storage.bySpace(space)));
  const followers = candidates.filter(
    (r) => flipped.get(trashParentId(r) ?? '')?.spaceId === r.spaceId,
  );
  await ctx.touch([...new Set(followers.map((r) => r.id))]);
}

/**
 * Once per device: what's in the trash goes out again with the mark, so the server can empty it
 * (records trashed before the mark, or by an app without it). Only records it has synced, in
 * spaces it may write; the rest goes out with the mark when it's pushed anyway.
 */
export async function backfillTrashMarks(ctx: TrashContext): Promise<void> {
  const may = await markable(ctx);
  const records = await ctx.storage.all();
  const byId = new Map(records.map((r) => [r.id, r]));
  const due = records.filter(
    (r) =>
      r.payload &&
      r.seq > 0 &&
      !r.dirty &&
      may(r) &&
      trashMark(r, byId.get(trashParentId(r) ?? '')),
  );
  await ctx.touch(due.map((r) => r.id));
}

/** A pulled record (or a push's conflict) as merged: before and after, and the server's mark. */
export interface ReceivedMark {
  id: string;
  spaceId: string;
  before: Payload | null;
  after: Payload;
  /** The server's mark on the version that came (PushRecord.trashed) */
  trashed: boolean;
}

/**
 * After a pull: puts right what the server's marks say wrong (5iguuKMi). A task or habit restored
 * elsewhere (an app without the mark doesn't push its comments again) takes its comments, log and
 * prefs out of the trash here; and a record that came marked differently from what it is here (a
 * conflict that kept the server's copy, a record pushed before the mark) goes out again with the
 * right one. Records whose copy here isn't clean yet go out anyway, with the mark of then.
 */
export async function healTrashMarks(ctx: TrashContext, received: ReceivedMark[]): Promise<void> {
  const restored = new Map(
    received
      .filter(
        (x) =>
          (x.after.type === 'item' || x.after.type === 'habit') &&
          x.before?.type === x.after.type &&
          inTrash({ id: x.id, spaceId: x.spaceId, payload: x.before }) &&
          !inTrash({ id: x.id, spaceId: x.spaceId, payload: x.after }),
      )
      .map((x) => [x.id, { type: x.after.type, spaceId: x.spaceId }]),
  );
  if (restored.size) await followTrash(ctx, restored);
  const may = await markable(ctx);
  const came = new Map(received.map((x) => [x.id, x]));
  const wrong: string[] = [];
  for (const x of received) {
    const r = { id: x.id, spaceId: x.spaceId, payload: x.after };
    if (!may(r)) continue;
    const of = trashParentId(r);
    const cameParent = of ? came.get(of) : undefined;
    const parent = cameParent
      ? ({
          id: cameParent.id,
          spaceId: cameParent.spaceId,
          payload: cameParent.after,
        } as LocalRecord)
      : of
        ? await ctx.storage.get(of)
        : undefined;
    // Without its task or habit here (not pulled yet, or unreadable), this device can't tell.
    if (of && !parent?.payload) continue;
    if (trashMark(r, parent) !== x.trashed) wrong.push(x.id);
  }
  if (wrong.length) await ctx.touch(wrong);
}
