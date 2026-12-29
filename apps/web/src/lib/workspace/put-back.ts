import type { ItemFields, ItemValues, SyncEngine } from '@ensydo/kernel';
import { tagKey } from '#lib/tasks.js';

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

async function stored(engine: Stored, ids: string[]): Promise<Map<string, Fields>> {
  const found = await engine.storage.getMany(ids);
  return new Map(
    found.flatMap((r) => (r?.payload?.type === 'item' ? [[r.id, { ...r.payload.fields }]] : [])),
  );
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
 * to write.
 */
export async function putBack(engine: Stored, was: Update[]): Promise<() => Promise<Update[]>> {
  const ids = was.map((u) => u.id);
  const left = await storedOrNone(engine, ids);
  return async () => {
    const now = await stored(engine, ids);
    return was.flatMap(({ id, changes }) => {
      const [l, n] = [left.get(id), now.get(id)];
      // (Moved to another list since, or not read: put back where it is now, as it was.)
      if (!l || !n) return [{ id, changes }];
      const back = Object.entries(changes).flatMap(([key, value]) => {
        if (untouched(l, n, key)) return [[key, value] as const];
        if (key !== 'tags') return [];
        const tags = (f: Fields) => (f.tags as string[] | undefined) ?? [];
        return [[key, tagsBack(value as string[], tags(l), tags(n))] as const];
      });
      return back.length ? [{ id, changes: Object.fromEntries(back) }] : [];
    });
  };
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
