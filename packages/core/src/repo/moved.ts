/**
 * What a move leaves behind on other devices, brought over to the task where it went (W1W0v2AG).
 *
 * Moving a task copies it under a new ID and purges the old records (moveItem). Whatever was done
 * to the old ones elsewhere before that device heard of the move would be lost: edits not pushed
 * yet go with the purge, and comments and subtasks added meanwhile stay in the old list, pointing
 * at a task that's gone. After a sync that brought or dropped such records, the engine runs
 * `rejoinMoved`, which
 * - merges the edits it kept of a purged task (SyncEngine.rescued) into the live task whose
 *   `formerIds` name it, and those of a purged comment into the comment's moved copy;
 * - puts comments and subtasks whose task is gone but named in a live task's `formerIds` under
 *   that task: moved into its list under IDs every device derives the same (movedRecordId), so
 *   two devices doing it make one record.
 * What finds no live copy here (deleted for good, or moved to a list this user isn't in) stays
 * kept on this device.
 */
import { canonicalJson } from '../canonical';
import { movedRecordId } from '../keys';
import { oldDerivedIds } from '../legacy-labels';
import {
  MERGE_STRATEGIES,
  mergeBase,
  mergeEntry,
  mergePayloads,
  mergeText,
  setFields,
  timeOf,
} from '../merge';
import type { CommentPayload, ItemPayload, Payload, Stamped } from '../schema';
import type { Rescued, SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { HttpError } from '../sync/transport';
import { moveTree, updateItem } from './items';
import { keyIdFor, updateFields } from './write';

/**
 * Values the move set for the copy, with the time of the move: the old list's section, parent,
 * order and people don't apply where it went, so changes to them there are left out.
 */
const MOVED_ITEM = new Set(['section', 'parent', 'order', 'formerIds', 'assignee', 'assignedBy']);
const MOVED_COMMENT = new Set(['item']);

/** The newest time of an entry (a checklist line, an attachment) */
const newest = (e: Stamped) => Object.values(e.ts ?? {}).reduce((a, b) => (b > a ? b : a), e.t);

/**
 * A copy made by a move (`copy`) with the changes in `kept` that weren't synced, a version of
 * the record it was copied from: what's newer there than its last synced version (`synced`,
 * whose `t` is the newest time it had: mergeBase), as fresh edits, so they win everywhere.
 *
 * A value of the copy no newer than the move (`formerIds`' time: when the copy was made) is one
 * the move took along (with the time it was written: movedPayload), so a change from `kept` wins
 * over it; one changed since wins if it's newer. Text merges line by line against the synced version;
 * entries keep their own times (a copy takes them along as they were), so they merge as always.
 */
export function mergeIntoMoved<P extends ItemPayload | CommentPayload>(
  copy: P,
  kept: P,
  synced: Payload | null,
  clock: (previous: string) => string,
): P {
  const isItem = kept.type === 'item';
  const moved = isItem ? MOVED_ITEM : MOVED_COMMENT;
  const strategies: Record<string, string> = MERGE_STRATEGIES[kept.type];
  const base = synced?.type === kept.type ? (synced as unknown as Stamped) : undefined;
  const since = base?.t ?? '';
  const madeAt = timeOf(copy as Stamped, isItem ? 'formerIds' : 'item');
  const c = copy as Stamped;
  const k = kept as Stamped;
  const changes: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(k.fields)) {
    if (moved.has(name) || value === undefined) continue;
    if (strategies[name] === 'entries') {
      const there = (c.fields[name] ?? {}) as Record<string, Stamped>;
      let next: Record<string, Stamped> | undefined;
      // Entry by entry and property by property, by their own times: what the copy has newer
      // stays, so all of them can go (a time filter would miss lines added here before a pull
      // brought newer changes from elsewhere).
      for (const [id, e] of Object.entries(value as Record<string, Stamped>)) {
        const merged = there[id] ? mergeEntry(there[id], e) : e;
        if (canonicalJson(merged) !== canonicalJson(there[id]))
          (next ??= { ...there })[id] = merged;
      }
      if (next) changes[name] = next;
      continue;
    }
    const time = timeOf(k, name);
    const was = base && (base.fields[name] ?? '');
    // Text against the synced version: what differs from it was changed here, whatever its time.
    const merges = strategies[name] === 'text' && typeof was === 'string';
    if (time <= since && !merges) continue;
    const theirs = { value: c.fields[name], time: timeOf(c, name) };
    let next: unknown = value;
    if (
      strategies[name] === 'text' &&
      typeof was === 'string' &&
      typeof theirs.value === 'string' &&
      typeof value === 'string'
    )
      next =
        theirs.time > time
          ? mergeText(value, was, theirs.value)
          : mergeText(theirs.value, was, value);
    else if (theirs.time > madeAt && theirs.time > time) continue;
    if (canonicalJson(next) !== canonicalJson(theirs.value)) changes[name] = next;
  }
  return Object.keys(changes).length ? setFields(copy, changes, clock) : copy;
}

/**
 * What a newer version of a record (`next`, from the server) brings that the version a move here
 * copied (`copied`, with `synced`, its last synced version) doesn't have, as a kept record for
 * mergeIntoMoved: values newer than the copied ones (last write wins, as a merge would), text
 * that differs (merged line by line against the synced text), entries that differ (merged entry
 * by entry). Null when there's nothing, or for records moves don't rejoin.
 */
export function changedSince(
  next: Payload,
  copied: Payload,
  synced: Payload | null,
): { payload: ItemPayload | CommentPayload; synced: Payload } | null {
  if (next.type !== copied.type || (next.type !== 'item' && next.type !== 'comment')) return null;
  const n = next as Stamped;
  const c = copied as Stamped;
  const strategies: Record<string, string> = MERGE_STRATEGIES[next.type];
  const fields: Record<string, unknown> = {};
  const ts: Record<string, string> = {};
  for (const [name, value] of Object.entries(n.fields)) {
    if (strategies[name] === 'entries') {
      const was = (c.fields[name] ?? {}) as Record<string, Stamped>;
      const changed = Object.entries(value as Record<string, Stamped>).filter(
        ([id, e]) => canonicalJson(e) !== canonicalJson(was[id]),
      );
      if (changed.length) fields[name] = Object.fromEntries(changed);
      continue;
    }
    const newer =
      strategies[name] === 'text'
        ? canonicalJson(value) !== canonicalJson(c.fields[name])
        : timeOf(n, name) > timeOf(c, name);
    if (!newer) continue;
    fields[name] = value;
    ts[name] = timeOf(n, name);
  }
  if (!Object.keys(fields).length) return null;
  const payload = { ...next, ts, fields } as unknown as ItemPayload | CommentPayload;
  // No time: whatever is here counts (mergeIntoMoved goes by what's newer than `synced.t`).
  const base = synced?.type === next.type ? synced : mergeBase(copied);
  return { payload, synced: { ...base, t: '' } as Payload };
}

/**
 * Copies files to another list's space (under `item` there); leaves out those the server no
 * longer has (purged with their task a day ago), throws on other failures. Returns the IDs copied.
 */
async function copyFiles(
  engine: SyncEngine,
  from: string,
  to: string,
  item: string,
  fileIds: string[],
): Promise<Set<string>> {
  const copied = new Set<string>();
  for (const id of fileIds) {
    try {
      await engine.files.copy({ space: from, id }, { space: to, item });
      copied.add(id);
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 404)) throw err;
    }
  }
  return copied;
}

type Attachments = Record<string, Stamped<{ deletedAt?: string | null }>>;

/**
 * A kept record's attachments that the copy (`there`) lacks and that were added here: their
 * files are in the old list's space. Copied over to the copy's (`to`, under `item`); those that
 * can't be are left out of what's merged.
 */
async function bringFiles<P extends ItemPayload | CommentPayload>(
  engine: SyncEngine,
  kept: P,
  from: string,
  to: LocalRecord,
  item: string,
  since: string,
): Promise<P> {
  const mine = (kept.fields.attachments ?? {}) as Attachments;
  const there = ((to.payload as P | null)?.fields.attachments ?? {}) as Attachments;
  const added = Object.entries(mine)
    .filter(([id, a]) => !there[id] && !a.fields.deletedAt && newest(a) > since)
    .map(([id]) => id);
  if (!added.length || from === to.spaceId) return kept;
  const copied = await copyFiles(engine, from, to.spaceId, item, added);
  const attachments = Object.fromEntries(
    Object.entries(mine).filter(([id]) => !added.includes(id) || copied.has(id)),
  );
  return { ...kept, fields: { ...kept.fields, attachments } };
}

/** Merges a kept record into its moved copy `to` (mergeIntoMoved), as an edit made here. */
async function mergeKept(engine: SyncEngine, kept: Rescued, to: LocalRecord): Promise<void> {
  const since = kept.synced?.type === kept.payload.type ? kept.synced.t : '';
  const payload = kept.payload as ItemPayload | CommentPayload;
  const ready = await bringFiles(engine, payload, kept.spaceId, to, to.id, since);
  const keyId = (await engine.currentKeyId(to.spaceId)) ?? to.keyId;
  const clock = engine.editClock();
  await engine.writeMany([{ spaceId: to.spaceId, id: to.id, keyId }], (cur) => {
    if (cur?.type !== ready.type) throw new Error(`No ${ready.type} ${to.id}`);
    return mergeIntoMoved(cur as typeof ready, ready, kept.synced, clock);
  });
}

/**
 * The ID of a record's copy under another task (movedRecordId), or the one from todo's label
 * from before the rename to Ensydo where this device has a copy under it already: one record, not two.
 */
export function movedIds(engine: SyncEngine) {
  return async (recordId: string, underId: string): Promise<string> => {
    const old = await oldDerivedIds.moved(recordId, underId);
    return (await engine.storage.get(old)) ? old : movedRecordId(recordId, underId);
  };
}

/** Puts a comment under the task it was moved to, in that task's list: a copy, then a purge. */
export async function moveComment(
  engine: SyncEngine,
  r: LocalRecord,
  to: { id: string; spaceId: string },
): Promise<void> {
  const p = r.payload as CommentPayload;
  const id = await movedIds(engine)(r.id, to.id);
  const files = Object.entries(p.fields.attachments ?? {})
    .filter(([, a]) => !a.fields.deletedAt)
    .map(([fileId]) => fileId);
  const copied = await copyFiles(engine, r.spaceId, to.spaceId, id, files);
  const attachments = Object.fromEntries(
    Object.entries(p.fields.attachments ?? {}).filter(
      ([fileId]) => !files.includes(fileId) || copied.has(fileId),
    ),
  );
  const next = setFields(
    { ...p, fields: { ...p.fields, ...(p.fields.attachments ? { attachments } : {}) } },
    { item: to.id },
    engine.editClock(),
  );
  const keyId = await keyIdFor(engine, to.spaceId);
  // Another device may have made it already: one record, merged.
  await engine.write({ spaceId: to.spaceId, id, keyId }, (cur) =>
    cur?.type === 'comment' ? mergePayloads(cur, next) : next,
  );
  await engine.purge([r.id], { copied: [r], copies: [id] });
}

/** The IDs a kept record is about: its own, and a comment's task (what a move takes it to) */
export const rescuedIds = (kept: readonly Rescued[]): string[] =>
  kept.flatMap((k) => (k.payload.type === 'comment' ? [k.id, k.payload.fields.item] : [k.id]));

/** The task or parent a comment or subtask names */
const refOf = (r: LocalRecord): string | null => {
  const p = r.payload;
  return p?.type === 'comment'
    ? p.fields.item
    : p?.type === 'item'
      ? (p.fields.parent ?? null)
      : null;
};

/**
 * Whether a move may have left something behind around these IDs (what a sync purged, a moved
 * task's former IDs, tasks missing here, kept records): a kept record of one of them, or a
 * comment or subtask of one that isn't here. Reads those by index (StorageAdapter.childrenOf),
 * not every record: most syncs that bring a move bring the whole tree along, and nothing is left
 * behind (QzSMKMke).
 */
async function mayHaveLeftBehind(engine: SyncEngine, ids: ReadonlySet<string>): Promise<boolean> {
  if (rescuedIds(await engine.rescued()).some((id) => ids.has(id))) return true;
  const kids = await engine.storage.childrenOf([...ids]);
  const refs = [...new Set(kids.map(refOf))].filter((id): id is string => !!id);
  return refs.length > 0 && (await engine.storage.getMany(refs)).some((r) => !r);
}

/**
 * See the top of this file. With `ids` (what a sync found to look at: SyncEngine.movesToCheck),
 * it reads everything only when something around them was left behind (mayHaveLeftBehind): then
 * the live task each former ID went to is the same one on every device, whatever came when.
 */
export async function rejoinMoved(engine: SyncEngine, ids?: ReadonlySet<string>): Promise<void> {
  if (ids && !(await mayHaveLeftBehind(engine, ids))) return;
  const all = await engine.storage.all();
  const here = new Set(all.map((r) => r.id));
  // The live task each former ID went to; of two (moved at once on two devices), the same one
  // on every device.
  const movedTo = new Map<string, LocalRecord>();
  for (const r of all) {
    if (r.payload?.type !== 'item') continue;
    for (const id of r.payload.fields.formerIds ?? []) {
      const had = movedTo.get(id);
      if (!had || r.id < had.id) movedTo.set(id, r);
    }
  }
  const roles = new Map((await engine.spaces()).map((s) => [s.id, s.role]));
  // A list the server doesn't know (not synced yet) is this user's own.
  const writable = (...spaces: string[]) => spaces.every((s) => roles.get(s) !== 'viewer');

  const done: string[] = [];
  for (const kept of await engine.rescued()) {
    const p = kept.payload;
    let to: LocalRecord | undefined;
    if (p.type === 'item') to = movedTo.get(kept.id);
    else if (p.type === 'comment') {
      const item = movedTo.get(p.fields.item);
      // The comment's copy: moved along with the same author and time (moveItem).
      to = all.find(
        (r) =>
          r.payload?.type === 'comment' &&
          r.payload.fields.item === item?.id &&
          r.payload.fields.author === p.fields.author &&
          r.payload.fields.createdAt === p.fields.createdAt,
      );
    }
    if (!to || !writable(to.spaceId)) {
      // Others' changes to what a move here copied, and the copy is gone (deleted for good
      // since) or can't be written: nothing to bring them to, and no task to restore.
      if (kept.partial) done.push(kept.id);
      continue;
    }
    await mergeKept(engine, kept, to);
    done.push(kept.id);
  }
  if (done.length) await engine.forgetRescued(done);

  const byId = new Map(all.map((r) => [r.id, r]));
  /** Where a record's task or parent is: here, or the live task a move took it to */
  const target = (r: LocalRecord): LocalRecord | undefined => {
    const p = r.payload;
    const ref = p?.type === 'comment' ? p.fields.item : p?.type === 'item' ? p.fields.parent : null;
    if (!ref) return undefined;
    return here.has(ref) ? byId.get(ref) : movedTo.get(ref);
  };
  /** A task whose parent a move took to another list: it follows it there */
  const follows = (r: LocalRecord): LocalRecord | undefined => {
    const ref = r.payload?.type === 'item' ? r.payload.fields.parent : null;
    const to = ref && !here.has(ref) ? movedTo.get(ref) : undefined;
    return to && to.spaceId !== r.spaceId ? to : undefined;
  };
  /**
   * Of tasks that would each follow the other into its list (moved on two devices and nested
   * under each other there, bWtyqqbM), the one with the smallest ID stays where it is, top-level,
   * and the others follow it. Following each other, they'd swap lists with every sync.
   */
  const staysTopLevel = (r: LocalRecord): boolean => {
    const loop = [r];
    for (let cur = target(r); cur !== r; cur = target(cur)) {
      // Up to a top-level task, or into a loop r isn't in
      if (!cur || loop.includes(cur)) return false;
      loop.push(cur);
    }
    return loop.filter((x) => follows(x)).every((x) => r.id <= x.id);
  };

  // Loops are cut first, so the tasks moved next don't take a record along that's cut after.
  const cut = all.filter((r) => follows(r) && writable(r.spaceId) && staysTopLevel(r));
  for (const r of cut) await updateItem(engine, r.id, { parent: null });
  const isCut = new Set(cut);

  for (const r of all) {
    if (isCut.has(r)) continue;
    const p = r.payload;
    const ref = p?.type === 'comment' ? p.fields.item : p?.type === 'item' ? p.fields.parent : null;
    const to = ref && !here.has(ref) ? movedTo.get(ref) : undefined;
    if (!to || !writable(r.spaceId, to.spaceId)) continue;
    if (p?.type === 'comment') {
      if (to.spaceId === r.spaceId) await updateFields(engine, 'comment', r.id, { item: to.id });
      else await moveComment(engine, r, to);
    } else if (to.spaceId === r.spaceId) await updateItem(engine, r.id, { parent: to.id });
    // Already moved by another device, whose purge of this one follows; never purged from here,
    // as that device may still be copying what's under it.
    else if (
      !here.has(await movedRecordId(r.id, to.id)) &&
      // (Or before the rename to Ensydo, under the ID from todo's label.)
      !here.has(await oldDerivedIds.moved(r.id, to.id))
    )
      await moveTree(engine, r.id, to.spaceId, to.id, undefined, undefined, movedIds(engine));
  }
}
