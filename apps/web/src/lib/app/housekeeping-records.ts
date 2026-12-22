import type { LocalRecord } from '@ensydo/kernel';

/**
 * What the housekeeping after each sync hands the kernel: only the records its jobs can change.
 * Every record handed over is copied into the kernel, on the main thread: all of them, twice, held
 * typing up after every pause (two tasks of ~70 ms with 6,000 tasks). Going through them here
 * costs next to nothing.
 */

/** The habits: all `foldOldHabits` looks at */
export const habitRecords = (records: readonly LocalRecord[]) =>
  records.filter((r) => r.payload?.type === 'habit');

const item = (r: LocalRecord) => (r.payload?.type === 'item' ? r.payload.fields : null);

/**
 * What `alignSubtaskSections` needs: the trees of tasks (all of each, and the sections) that hold
 * an open subtask in another section than its open parent; it changes nothing in the others. Empty
 * when there are none, as in most accounts.
 */
export function misplacedSubtasks(records: readonly LocalRecord[]): LocalRecord[] {
  const items = new Map<string, LocalRecord>();
  for (const r of records) if (item(r)) items.set(r.id, r);
  // Each task with a parent points towards one task that stands for its tree (union-find: parents
  // may loop, two devices can make two tasks each other's).
  const up = new Map<string, string>();
  const top = (id: string) => {
    let at = id;
    for (let next = up.get(at); next !== undefined; next = up.get(at)) at = next;
    // (Straight to it the next time)
    for (let next = up.get(id); next !== undefined && next !== at; next = up.get(id)) {
      up.set(id, at);
      id = next;
    }
    return at;
  };
  const misplaced: string[] = [];
  for (const r of items.values()) {
    const kid = item(r)!;
    const parent = kid.parent ? items.get(kid.parent) : undefined;
    if (!parent || parent === r) continue;
    const [a, b] = [top(r.id), top(parent.id)];
    if (a !== b) up.set(a, b);
    const over = item(parent)!;
    if (kid.completedAt || kid.deletedAt || over.completedAt || over.deletedAt) continue;
    if ((kid.section ?? null) !== (over.section ?? null)) misplaced.push(r.id);
  }
  if (!misplaced.length) return [];
  const trees = new Set(misplaced.map(top));
  return records.filter(
    (r) => r.payload?.type === 'section' || (items.has(r.id) && trees.has(top(r.id))),
  );
}
