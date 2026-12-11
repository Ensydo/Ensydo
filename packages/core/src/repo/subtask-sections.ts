/**
 * Subtasks into their parent's section, once (3sjHeZGe, option D; docs/decisions/a-subtask-in-another-section-shows-there.md).
 *
 * Before, a subtask showed under its parent wherever its own `section` said, so that field was
 * written without anyone seeing it (Move to section on a subtask, a parent moved without its
 * subtasks), and many subtasks of open tasks hold another section than their parent's. Now a
 * subtask in another section shows there, so those would move on screen by themselves: they're
 * given their parent's section instead, as they showed.
 *
 * Every device runs it after each sync, old tabs and devices that update later write on, and a
 * device may run it on stale data (offline, before its pull): so it only touches values written
 * before `SUBTASK_SECTIONS_SINCE`, and stamps what it writes just after the value it replaces, not
 * now. That beats the old value everywhere, and loses to every section set since, on any device,
 * whenever that arrives: a subtask moved on purpose is never moved back, and running it again, or
 * on several devices at once, changes nothing more.
 */
import { formatHlc, parseHlc } from '../hlc';
import { setFields, timeOf } from '../merge';
import type { ItemPayload } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { subtasksOf, type TreeTask } from '../task-tree';

/**
 * Section values written before this were never shown on a subtask (the app put it under its
 * parent). Set to when the change was made, before any build that shows them was out.
 */
export const SUBTASK_SECTIONS_SINCE = Date.parse('2026-11-17T02:00:00Z');

/** The HLC prefix of a wall time: timestamps before it sort before this string. */
const hlcAt = (ms: number) => formatHlc({ wall: ms, counter: 0, device: '' });

/**
 * Just after `previous` (or the very first time, for a value never set), from this device: newer
 * than the value it replaces, older than any edit since.
 */
function justAfter(previous: string, device: string): string {
  if (!previous) return formatHlc({ wall: 1, counter: 0, device });
  const p = parseHlc(previous);
  return p.counter >= 36 ** 3 - 1
    ? formatHlc({ wall: p.wall + 1, counter: 0, device })
    : formatHlc({ wall: p.wall, counter: p.counter + 1, device });
}

type Stored = TreeTask & { record: LocalRecord; payload: ItemPayload };

/**
 * Gives open subtasks of open tasks their parent's section where it differs and their own was
 * set before SUBTASK_SECTIONS_SINCE (with the ones that were with them: what's under a subtask
 * moved along goes along, as a move does: items.ts `withSubtasksAlong`). Only in lists this user
 * may write. Returns how many it changed.
 */
export async function alignSubtaskSections(
  engine: SyncEngine,
  records?: readonly LocalRecord[],
): Promise<number> {
  records ??= await engine.storage.all();
  const before = hlcAt(SUBTASK_SECTIONS_SINCE);
  const roles = new Map((await engine.spaces()).map((s) => [s.id, s.role]));
  const known = new Map<string, Set<string>>();
  const tasks = new Map<string, Stored>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'section' && !p.fields.deletedAt) {
      const of = known.get(r.spaceId) ?? new Set<string>();
      of.add(r.id);
      known.set(r.spaceId, of);
    }
    if (p?.type !== 'item' || (roles.get(r.spaceId) ?? 'owner') === 'viewer') continue;
    tasks.set(r.id, {
      id: r.id,
      listId: r.spaceId,
      parent: p.fields.parent ?? null,
      deletedAt: p.fields.deletedAt ?? null,
      record: r,
      payload: p,
    });
  }
  const kids = subtasksOf(tasks);
  if (!kids.size) return 0;
  const open = (t: Stored) => !t.payload.fields.completedAt && !t.deletedAt;
  const raw = (t: Stored) => t.payload.fields.section ?? null;
  const keyOf = (t: Stored, section: string | null) =>
    section && known.get(t.listId)?.has(section) ? section : null;
  const changes = new Map<string, string | null>();
  // Top down from each task that's under none, with the section each one ends up in.
  const walk = (t: Stored, section: string | null, moved: { from: string | null } | null) => {
    for (const k of kids.get(t.id) ?? []) {
      const own = raw(k);
      let to: string | null | undefined;
      if (open(k) && open(t)) {
        if (moved && keyOf(k, own) === moved.from) to = section;
        else if (timeOf(k.payload, 'section') < before && keyOf(k, own) !== keyOf(t, section))
          to = section;
      }
      if (to !== undefined && to !== own) {
        changes.set(k.id, to);
        walk(k, to, { from: keyOf(k, own) });
      } else walk(k, own, null);
    }
  };
  const under = new Set([...kids.values()].flat().map((k) => k.id));
  for (const t of tasks.values()) if (!under.has(t.id) && !t.deletedAt) walk(t, raw(t), null);
  if (!changes.size) return 0;
  const device = parseHlc(engine.now()).device;
  const refs = await Promise.all(
    [...changes.keys()].map(async (id) => {
      const r = tasks.get(id)!.record;
      return { spaceId: r.spaceId, id, keyId: (await engine.currentKeyId(r.spaceId)) ?? r.keyId };
    }),
  );
  await engine.writeMany(
    refs,
    (cur, { id }) => {
      if (cur?.type !== 'item') throw new Error(`No item ${id}`);
      // Changed since it was read (an edit, a pull): left as it is, for the next run to look at.
      if (timeOf(cur, 'section') !== timeOf(tasks.get(id)!.payload, 'section')) return cur;
      return setFields(cur, { section: changes.get(id)! }, (previous) =>
        justAfter(previous, device),
      );
    },
    // Nobody moved them (and every device does it): not "moved to …" in their history.
    { history: false },
  );
  return changes.size;
}
