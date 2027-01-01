import type { ItemFields, ItemValues, SyncEngine } from '@ensydo/kernel';
import { tagKey } from '#lib/tasks.js';
import type { Workspace } from './workspace.svelte.js';

/** What an Undo writes: tasks with fields as they were. */
export type Update = { id: string; changes: Partial<ItemValues> };

type Fields = Record<string, unknown>;

/** What the engine's stored tasks are read from. */
type Stored = Pick<SyncEngine, 'storage'>;

const same = (a: Fields, b: Fields, key: string) =>
  JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null);

/** Whether `key` is `now` as the action `left` it (a rule with its end, which is stored apart). */
const untouched = (left: Fields, now: Fields, key: string) =>
  same(left, now, key) && (key !== 'repeat' || same(left, now, 'repeatEnd'));

/** What goes with a start: another start brings its own. */
const OF_START = new Set(['reminders', 'someday', 'evening']);

/** The tasks' fields, by the IDs asked for. */
async function stored(engine: Stored, ids: string[]): Promise<Map<string, Fields>> {
  const found = await engine.storage.getMany(ids);
  const here = new Map<string, Fields>();
  const gone = new Set<string>();
  ids.forEach((id, i) => {
    const r = found[i];
    if (r?.payload?.type === 'item') here.set(id, { ...r.payload.fields });
    else gone.add(id);
  });
  if (!gone.size) return here;
  // Moved to another list since: a new record, which names the old ones.
  for (const r of await engine.storage.all()) {
    if (r.payload?.type !== 'item') continue;
    for (const id of r.payload.fields.formerIds ?? [])
      if (gone.has(id) && !here.has(id)) here.set(id, { ...r.payload.fields });
  }
  return here;
}

/** The same right after the action, which is done: when that can't be read, its Undo puts back all. */
const storedOrNone = (engine: Stored, ids: string[]) =>
  stored(engine, ids).catch(() => new Map<string, Fields>());

/** Tags as they are `now` with what an action changed (`was` to `left`) taken back. */
export function tagsBack(was: string[], left: string[], now: string[]): string[] {
  const keys = (tags: string[]) => new Set(tags.map(tagKey));
  const [before, after, here] = [keys(was), keys(left), keys(now)];
  return [
    ...now.filter((t) => before.has(tagKey(t)) || !after.has(tagKey(t))),
    ...was.filter((t) => !after.has(tagKey(t)) && !here.has(tagKey(t))),
  ];
}

/** Colours as they are `now` with what an action changed (`was` to `left`) put back. */
export function coloursBack(
  was: Record<string, string>,
  left: Record<string, string>,
  now: Record<string, string>,
): Record<string, string> {
  const changed = [...new Set([...Object.keys(was), ...Object.keys(left)])].filter(
    (k) => was[k] !== left[k] && now[k] === left[k],
  );
  return Object.fromEntries([
    ...Object.entries(now).filter(([k]) => !changed.includes(k)),
    ...changed.flatMap((k) => (was[k] === undefined ? [] : [[k, was[k]] as const])),
  ]);
}

/**
 * An action's Undo without what was changed again since, on another device say: that stays. Asked
 * right after the action, with what it had before (`was`); the function it gives says at Undo what
 * to write. (What the screen's task doesn't have, a snooze, can't be put back: undefined.)
 */
export async function putBack(engine: Stored, given: Update[]): Promise<() => Promise<Update[]>> {
  const was = given.map(({ id, changes }) => ({
    id,
    changes: Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
  }));
  const ids = was.map((u) => u.id);
  const left = await storedOrNone(engine, ids);
  return async () => {
    const now = await stored(engine, ids);
    return was.flatMap(({ id, changes }) => {
      const [l, n] = [left.get(id), now.get(id)];
      // Deleted for good since: the others' Undo goes on.
      if (!n) return [];
      // (Not read right after the action: put back as it was.)
      if (!l) return [{ id, changes }];
      const back = Object.entries(changes).flatMap(([key, value]) => {
        // A date that stays keeps what it came with.
        if (OF_START.has(key) && 'start' in changes && !same(l, n, 'start')) return [];
        if (untouched(l, n, key)) return [[key, value] as const];
        if (key !== 'tags') return [];
        const tags = (f: Fields) => (f.tags as string[] | undefined) ?? [];
        return [[key, tagsBack(value as string[], tags(l), tags(n))] as const];
      });
      return back.length ? [{ id, changes: Object.fromEntries(back) }] : [];
    });
  };
}

/** Writes what `back` (putBack) says; that it can't be read shows as any edit that failed. */
export async function undoItems(
  data: Pick<Workspace['data'], 'edit' | 'updateItems'>,
  back: () => Promise<Update[]>,
): Promise<void> {
  let updates: Update[];
  try {
    updates = await back();
  } catch (e) {
    await data.edit(() => Promise.reject(e));
    return;
  }
  await data.updateItems(updates);
}

/**
 * Those of `items` whose task is still there: one that can't be read is, and one moved to another
 * list since is under its new ID, which a write looks for. The others were deleted for good.
 */
export async function leftOf<T extends { id: string }>(engine: Stored, items: T[]): Promise<T[]> {
  const ids = items.map((i) => i.id);
  const found = await engine.storage.getMany(ids);
  const moved = await stored(engine, ids);
  return items.filter((item, i) => found[i] || moved.has(item.id));
}

/**
 * Writes `updates` (`write`, all of them or none) without those to tasks deleted for good since,
 * which are looked for only once it has failed; returns what it wrote. With none left, or when it
 * failed for another reason (one that can't be read isn't gone), the error is the write's. So it is
 * with `first` when the first one's task is gone: the others are its subtasks.
 */
export async function writeLeft(
  engine: Stored,
  updates: Update[],
  write: (updates: Update[]) => Promise<unknown>,
  first = false,
): Promise<Update[]> {
  for (;;) {
    try {
      await write(updates);
      return updates;
    } catch (e) {
      const left = await leftOf(engine, updates);
      const none = !left.length || (first && left[0] !== updates[0]);
      if (none || left.length === updates.length) throw e;
      updates = left;
    }
  }
}

/**
 * Puts lists (and a saved filter) back with `write`, the Undo of something done to several at once.
 * One deleted for good since is passed over: the others' Undo goes on, and the IDs it brought back
 * are returned. With none left it fails, which shows as any edit that failed.
 */
export async function undoLists(
  engine: Stored,
  ids: string[],
  write: (id: string) => Promise<unknown>,
): Promise<string[]> {
  const back: string[] = [];
  let gone: unknown;
  for (const id of ids)
    try {
      await write(id);
      back.push(id);
    } catch (e) {
      if (await engine.storage.get(id)) throw e;
      gone ??= e;
    }
  if (gone && !back.length) throw gone;
  return back;
}

/** The Undos one change gives, once it's done. */
export type Undos = Promise<(() => Promise<void>)[]>;

/** Undoes `changes`, the newest first, one after the other. */
export async function undoEach(changes: Undos[]): Promise<void> {
  for (const change of changes.toReversed())
    try {
      for (const undo of (await change).toReversed()) await undo();
    } catch {
      // (This one wasn't stored, or its Undo wasn't, and it said so: the others still go back.)
    }
}

/**
 * The same for a repeating task that moved on: what `undoComplete` gets as the fields before, the
 * ones changed again since as they are now (it clears what isn't there).
 */
export async function completeBack(
  engine: Stored,
  id: string,
  before: ItemFields,
): Promise<() => Promise<ItemFields>> {
  const left = (await storedOrNone(engine, [id])).get(id);
  return async () => {
    const now = (await stored(engine, [id])).get(id);
    if (!left || !now) return before;
    const rule = untouched(left, now, 'repeat');
    const kept = (['start', 'deadline', 'repeat', 'repeatEnd', 'snoozedUntil'] as const).filter(
      (k) => (k === 'repeat' || k === 'repeatEnd' ? !rule : !untouched(left, now, k)),
    );
    return { ...before, ...Object.fromEntries(kept.map((k) => [k, now[k]])) };
  };
}
