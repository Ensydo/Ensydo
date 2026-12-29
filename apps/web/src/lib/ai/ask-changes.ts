/**
 * Writes Ask's bulk changes (a9p7Ewvq) and undoes them: the picked fields of each task in one
 * write, then the moves (a move makes copies with new IDs, so what's written is kept by the IDs
 * after it). What was done is kept sealed as the last Ask change (store.ts), which "Undo last Ask
 * change" puts back for 24 h, field by field.
 */
import { itemChanges, updateItems, type Due, type ItemValues, type Task } from '@ensydo/kernel';
import { app } from '../app.svelte';
import type { Place } from '../workspace/actions.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import { aiStore } from './ask.svelte';
import {
  valueOf,
  type Applied,
  type AppliedTask,
  type Context,
  type Field,
  type TaskChange,
  type Value,
} from './changes';

/** One task's fields to write: each to `after` (from a preview, the ones ticked) */
export interface Write {
  id: string;
  title: string;
  fields: { field: Field; before: Value; after: Value }[];
}

/** A task by its ID now, or by one it had before a move (another device moved it since) */
export function findTask(ws: Workspace, id: string): Task | undefined {
  const tasks = ws.data.view.tasks;
  const t = tasks.get(id);
  if (t) return t;
  for (const x of tasks.values()) if (x.formerIds.includes(id)) return x;
  return undefined;
}

/**
 * The other people of a list by name, null when it isn't shared. Shared by what the sync says too
 * (`spaces`): its people are asked for after that, so [] is a shared list whose people aren't
 * known (yet).
 */
export function sharedWith(listId: string): string[] | null {
  const me = app.me?.id ?? null;
  const people = app
    .membersOf(listId)
    .filter((u) => u.id !== me && !u.agentOf)
    .map((u) => app.nameOf(u.id, u.email) || u.email || '')
    .filter(Boolean);
  const shared = app.spaces.some((s) => s.id === listId && s.members >= 2);
  return people.length || shared ? people : null;
}

/** What changes.ts's rules read, from the workspace */
export function context(ws: Workspace): Context {
  const view = ws.data.view;
  return {
    task: (id) => findTask(ws, id),
    descendants: (id) => ws.act.descendants(id),
    // Not a list made for a routine (List.forRoutine): no task moves there
    listIds: new Set(view.lists.filter((l) => !l.forRoutine).map((l) => l.id)),
    sharedWith,
  };
}

/** A field's value as the task's values to write */
function values(field: Exclude<Field, 'list'>, v: Value, now: string): Partial<ItemValues> {
  switch (field) {
    case 'title':
      return { title: v as string };
    case 'start':
      return v ? { start: v as Due, someday: false, snoozedUntil: null } : { start: null };
    case 'deadline':
      return { deadline: (v as Due | null) ?? null };
    case 'priority':
      return { priority: v as number };
    case 'tags':
      return { tags: v as string[] };
    case 'done':
      return v ? { completedAt: now } : { completedAt: null, cancelled: false };
  }
}

/**
 * Writes `writes` (fields in one write, then the moves), adding what was done to `done` as it
 * goes, by the tasks' IDs after it (so a move that fails keeps what was written before it
 * undoable). `back`: an undo's record, by task ID: each move goes back into the section (and its
 * subtasks into theirs) it had, and a start put back takes its Someday and This Evening along.
 */
async function write(
  ws: Workspace,
  writes: Write[],
  done: AppliedTask[],
  back?: Map<string, AppliedTask>,
): Promise<void> {
  const now = new Date().toISOString();
  const kept = new Map<string, AppliedTask>();
  const updates = writes.flatMap((w) => {
    const t = findTask(ws, w.id);
    if (!t) return [];
    let changes: Partial<ItemValues> = {};
    for (const f of w.fields)
      if (f.field !== 'list') changes = { ...changes, ...values(f.field, f.after, now) };
    const starts = w.fields.some((f) => f.field === 'start');
    const day = back?.get(w.id)?.day;
    if (starts && day) changes = { ...changes, ...day };
    const fields = w.fields.filter((f) => f.field !== 'list');
    if (fields.length)
      kept.set(t.id, {
        id: t.id,
        title: w.title,
        fields,
        // What a new start also clears, for the undo
        ...(starts ? { day: { someday: t.someday, evening: t.evening } } : {}),
      });
    if (!Object.keys(changes).length) return [];
    const c = itemChanges(t, changes);
    // Put back as it was: This Evening too (itemChanges clears it for a start not today)
    return [{ id: t.id, changes: starts && day ? { ...c, evening: day.evening } : c }];
  });
  if (updates.length) await ws.data.updateItems(updates);
  done.push(...kept.values());
  for (const w of writes) {
    const t = findTask(ws, w.id);
    const list = w.fields.find((f) => f.field === 'list');
    if (!t || !list || list.after === t.listId) continue;
    // An undo takes a task back only from the list its preview showed it in: moved on since, it
    // may be in a private one, and this one shared.
    if (back && t.listId !== list.before) continue;
    const was = back?.get(w.id)?.moved;
    // Where it was (another device may have moved it before the screen shows that)
    let place: Place | undefined;
    const subs: [string, string | null][] = [];
    let first = true;
    const copy = await ws.data.edit(async () => {
      const engine = ws.data.engine();
      // (Another device's move may be here before the screen shows it.)
      if (back && !(await engine.storage.get(t.id))) return undefined;
      const to = await ws.act.moveTree(t.id, list.after as string, null, async (from, to, at) => {
        // (The task itself comes first.)
        if (first) place = at;
        else subs.push([to, at?.section ?? null]);
        first = false;
        // Back where it was: each subtask in its section again.
        const section = was?.subs.find(([sub]) => sub === from)?.[1];
        if (section)
          await updateItems(engine, [{ id: to, changes: { section } }], { along: false });
      });
      if (was?.section)
        await updateItems(engine, [{ id: to, changes: { section: was.section } }], {
          along: false,
        });
      return to;
    });
    if (!copy) continue;
    // Open in the details, they follow it to its copy.
    if (ws.sel.selectedId === t.id) ws.sel.selectedId = copy;
    const entry = done.find((d) => d.id === t.id);
    if (!place) {
      if (entry) entry.id = copy;
      continue;
    }
    const shared = sharedWith(place.listId) !== null;
    const moved = { section: place.section, subs, shared };
    const fromThere = { ...list, before: place.listId };
    if (entry) {
      entry.id = copy;
      entry.fields.push(fromThere);
      entry.moved = moved;
    } else done.push({ id: copy, title: w.title, fields: [fromThere], moved });
  }
}

/** The ticked fields of `tasks` as writes, each from its value now (kept for the undo) */
export function picked(
  ws: Workspace,
  tasks: TaskChange[],
  on: (t: TaskChange, field: Field) => boolean,
): Write[] {
  return tasks.flatMap((t) => {
    const now = findTask(ws, t.id);
    const fields = now ? t.fields.filter((f) => on(t, f.field)) : [];
    return now && fields.length
      ? [
          {
            id: t.id,
            title: t.title,
            fields: fields.map(({ field, after }) => ({
              field,
              before: valueOf(now, field),
              after,
            })),
          },
        ]
      : [];
  });
}

/**
 * Applies Ask's changes and keeps them as the last Ask change (replacing the one before), also
 * what was written before a write failed
 */
export async function applyChanges(ws: Workspace, writes: Write[]): Promise<Applied | null> {
  if (!writes.length) return null;
  const applied: Applied = { at: Date.now(), tasks: [] };
  try {
    await write(ws, writes, applied.tasks);
  } finally {
    if (applied.tasks.length) await (await aiStore())?.setLastChange(applied);
  }
  return applied.tasks.length ? applied : null;
}

/**
 * Undoes the last Ask change, the ticked fields of its undo preview (`writes`: from as they are
 * now back to as they were), and forgets it: it's undone once.
 */
export async function undoChanges(ws: Workspace, applied: Applied, writes: Write[]) {
  // By the IDs Ask left, and by the ones they have now (moved since on another device), which
  // the preview found them by.
  const back = new Map<string, AppliedTask>();
  for (const a of applied.tasks) {
    back.set(a.id, a);
    const now = findTask(ws, a.id);
    if (now) back.set(now.id, a);
  }
  try {
    await write(ws, writes, [], back);
  } finally {
    await (await aiStore())?.setLastChange(null);
  }
}
