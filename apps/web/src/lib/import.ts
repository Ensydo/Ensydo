import {
  createArea,
  createItem,
  createList,
  createSection,
  newId,
  updateList,
  orderBetween,
  ordersBetween,
  setPlacement,
  updateChecklist,
  withDefaultReminder,
  type Due,
  type List,
  type SyncEngine,
} from '@ensydo/kernel';
import { changeable } from '#lib/changeable.js';
import type { View } from './tasks';
import type { TickTickList, TickTickTask } from './ticktick';

/** A task to import: TickTick's, or one read from pasted text (pasted.ts), which can have more. */
export type ImportTask = TickTickTask & {
  deadline?: Due | null;
  /** Reminders before the deadline (minutes, like `reminders`) */
  deadlineReminders?: number[];
  /** Today's "This Evening" part ("tonight") */
  evening?: boolean;
};

/** A list to import, with its sections and tasks */
export type ImportList = Omit<TickTickList, 'tasks'> & { tasks: ImportTask[] };

/** A name in the backup (a folder or a list) that a list (or, for a folder, an area) here has */
export interface Conflict {
  /** Lower case, as matched; a folder's starts with "folder:" (a list may have its name too) */
  key: string;
  name: string;
  kind: 'folder' | 'list';
}

/**
 * A name that starts with an emoji ("🛒 Groceries"): the emoji becomes the list's (or area's)
 * icon and the rest its name (QVvdQAO8). Only an emoji in emoji presentation counts (not ©, ™ or
 * a digit); a name that is only an emoji stays a name, without an icon (it'd show twice).
 */
export function splitEmoji(name: string): { name: string; icon: string | null } {
  const trimmed = name.trim();
  const first = graphemes.segment(trimmed)[Symbol.iterator]().next().value?.segment;
  if (!first || !EMOJI.test(first) || `emoji:${first}`.length > 64)
    return { name: trimmed, icon: null };
  const rest = trimmed.slice(first.length).trim();
  return rest ? { name: rest, icon: `emoji:${first}` } : { name: trimmed, icon: null };
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** A grapheme drawn as an emoji: emoji presentation, or a text one made emoji by U+FE0F, a flag
 * or a keycap */
const EMOJI =
  /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\p{Regional_Indicator}|\u20E3/u;

/** How list and folder names are matched: without a leading emoji (it's an icon here), any case */
export const keyOf = (name: string) => splitEmoji(name).name.toLowerCase();
/** How section names are matched (sections have no icon: the emoji is part of the name) */
const sectionKey = (name: string) => name.trim().toLowerCase();
/** A folder's key in `merge` (folderKey) */
export const folderKey = (name: string) => `folder:${keyOf(name)}`;

/**
 * What the backup's folders and lists can be merged into here, by name: lists match lists, and
 * folders areas (they become areas). Areas and lists may have the same names, so one never matches the other.
 */
function namesHere(view: View) {
  const byName = (lists: View['lists']) => new Map(lists.map((l) => [keyOf(l.name), l]));
  return {
    // Only lists that can be added to: not one made for a routine (List.forRoutine), nor one that
    // may only be looked at
    lists: byName(view.lists.filter((l) => l.kind !== 'area' && changeable(l))),
    folders: byName(view.lists.filter((l) => l.kind === 'area' && changeable(l))),
  };
}

/** Folders and lists of the backup whose name an area or list here already has (namesHere). */
export function conflicts(lists: TickTickList[], view: View): Conflict[] {
  const here = namesHere(view);
  const out = new Map<string, Conflict>();
  for (const l of lists) {
    if (l.folder && here.folders.has(keyOf(l.folder)))
      out.set(folderKey(l.folder), { key: folderKey(l.folder), name: l.folder, kind: 'folder' });
    if (here.lists.has(keyOf(l.name)))
      out.set(keyOf(l.name), { key: keyOf(l.name), name: l.name, kind: 'list' });
  }
  return [...out.values()];
}

/**
 * Creates what a TickTick backup holds: an area for each folder (docs/decisions) with
 * its lists (lists without a folder go to the user's first area, as lists with no area do),
 * sections, tasks with their subtasks and checklists. Lists that are already here stay as they
 * are, unless their name is in `merge`: then the backup's tasks are added to them; a folder whose
 * name is in `merge` adds its new lists to the area of that name here. A name starting with an
 * emoji gives it to the new list or area as its icon (splitEmoji). `progress` hears the number of
 * tasks made so far after each one. Encrypted like any edit.
 */
export async function importTickTick(
  engine: SyncEngine,
  lists: TickTickList[],
  view: View,
  merge: Set<string>,
  progress?: Progress,
): Promise<{ lists: number; tasks: number }> {
  const here = namesHere(view);
  let lastOrder = view.lists.at(-1)?.order ?? null;
  let created = 0;
  let tasks = 0;
  const newList = async (full: string) => {
    lastOrder = orderBetween(lastOrder, null);
    created++;
    const { name, icon } = splitEmoji(full);
    const id = await createList(engine, { name, order: lastOrder });
    if (icon) await updateList(engine, id, { icon });
    return id;
  };
  const newArea = async (full: string) => {
    lastOrder = orderBetween(lastOrder, null);
    return createArea(engine, { ...splitEmoji(full), order: lastOrder });
  };
  const counted = counter(progress);
  const archivedAt = new Date().toISOString();
  const folders = new Map<string, string>();
  for (const folder of new Set(lists.flatMap((l) => (l.folder ? [l.folder] : [])))) {
    const there = merge.has(folderKey(folder)) ? here.folders.get(keyOf(folder)) : undefined;
    const id = there?.id ?? (await newArea(folder));
    folders.set(folder, id);
    // A new folder whose lists are all archived goes to the archive with them.
    if (!there && lists.every((l) => l.folder !== folder || l.archived))
      await updateList(engine, id, { archivedAt });
  }
  for (const l of lists) {
    // Archived: always a list of its own in the archive, never added to a live one here.
    const there =
      !l.archived && merge.has(keyOf(l.name)) ? here.lists.get(keyOf(l.name)) : undefined;
    const listId = there?.id ?? (await newList(l.name));
    if (!there && l.folder) await setPlacement(engine, listId, folders.get(l.folder)!);
    // Archived: archived here, in its folder's area (Unarchive puts it back there).
    if (!there && l.archived) await updateList(engine, listId, { archivedAt });
    tasks += await fill(engine, listId, there, l, null, new Map(), counted);
  }
  return { lists: created, tasks };
}

/** Hears how many tasks an import has made so far, after each one */
export type Progress = (tasks: number) => void;
/** One count over several fill() calls: the callback fill takes, telling `progress` the total */
export function counter(progress: Progress | undefined): (() => void) | undefined {
  let n = 0;
  return progress && (() => progress(++n));
}

/** What to do with a list of the backup (2Jv7PR9c): bring it in, leave it out, or archive it */
export type ListChoice = 'keep' | 'omit' | 'archive';

/** The lists to import after the user's choices (by index): omitted ones gone, archived marked */
export function chosen<L extends { archived?: boolean }>(lists: L[], choices: ListChoice[]): L[] {
  return lists.flatMap((l, i) => {
    const c = choices[i] ?? 'keep';
    return c === 'omit' ? [] : [{ ...l, archived: c === 'archive' }];
  });
}

/**
 * Creates what was read from pasted text (pasted.ts) in the list `target` (an ID; its sections
 * with the same names are used), or in a new list named `list.name` after the others when
 * `target` is null. `reminder`: the automatic reminder, as quick add gives it to tasks with a time.
 */
export async function importPasted(
  engine: SyncEngine,
  list: ImportList,
  view: View,
  target: string | null,
  reminder: number | null,
): Promise<{ lists: number; tasks: number }> {
  const there = target ? view.lists.find((l) => l.id === target) : undefined;
  if (target && !there) throw new Error('list not found');
  const { name, icon } = splitEmoji(list.name);
  let listId = there?.id;
  if (!listId) {
    listId = await createList(engine, {
      name,
      order: orderBetween(view.lists.at(-1)?.order ?? null, null),
    });
    if (icon) await updateList(engine, listId, { icon });
  }
  const tasks = await fill(engine, listId, there, list, reminder);
  return { lists: there ? 0 : 1, tasks };
}

/**
 * Adds a list's sections and tasks to the list `listId` (`there`: as it is now, if it was here
 * before): sections with a name it already has are used, the others added after its own; tasks
 * in the given order after its own, parents before their subtasks. `reminder`: the automatic
 * reminder for tasks with a time and none of their own (null: none). `ids` gets each task's
 * new ID by its key. How many tasks it made.
 */
export async function fill(
  engine: SyncEngine,
  listId: string,
  there: List | undefined,
  l: ImportList,
  reminder: number | null = null,
  ids = new Map<string, string>(),
  /** Called after each task it made */
  made?: () => void,
): Promise<number> {
  let tasks = 0;
  // Sections: the ones with the same name are used, the others added after them.
  const sections = new Map((there?.sections ?? []).map((s) => [sectionKey(s.name), s.id]));
  let lastSection = there?.sections.at(-1)?.order ?? null;
  for (const name of l.sections) {
    if (sections.has(sectionKey(name))) continue;
    lastSection = orderBetween(lastSection, null);
    sections.set(
      sectionKey(name),
      await createSection(engine, listId, { name, order: lastSection }),
    );
  }
  // Tasks in the source's order, after the list's own; parents before their subtasks.
  const sorted = [...l.tasks].sort((a, b) => a.order - b.order);
  const lastTask = [...(there?.open ?? []), ...(there?.done ?? [])]
    .map((t) => t.order)
    .sort()
    .at(-1);
  const orders = ordersBetween(lastTask ?? null, null, sorted.length);
  const orderOf = new Map(sorted.map((t, i) => [t.key, orders[i]!]));
  const keys = new Set(sorted.map((t) => t.key));
  let pending = sorted;
  while (pending.length) {
    const ready = pending.filter(
      (t) => !t.parentKey || !keys.has(t.parentKey) || ids.has(t.parentKey),
    );
    // A loop of parents: the rest goes in without them.
    const batch = ready.length ? ready : pending;
    for (const t of batch) {
      const values = {
        kind: t.kind,
        title: t.title,
        body: t.body,
        order: orderOf.get(t.key)!,
        completedAt: t.completedAt,
        ...(t.cancelled ? { cancelled: true } : {}),
        start: t.start,
        reminders: t.reminders,
        repeat: t.repeat,
        priority: t.priority,
        tags: t.tags,
        section: t.section ? (sections.get(sectionKey(t.section)) ?? null) : null,
        parent: (t.parentKey && ids.get(t.parentKey)) || null,
        checklistMode: !!t.checklist,
        pinnedAt: t.pinnedAt,
        ...(t.deadline ? { deadline: t.deadline } : {}),
        ...(t.deadline && t.deadlineReminders?.length
          ? { deadlineReminders: t.deadlineReminders }
          : {}),
        ...(t.evening && t.start ? { evening: true } : {}),
      };
      const id = await createItem(engine, listId, withDefaultReminder(null, values, reminder));
      if (t.checklist) {
        const lineOrders = ordersBetween(null, null, t.checklist.length);
        const now = new Date().toISOString();
        const lines: Record<string, { text: string; done: string | null; order: string }> = {};
        for (const [i, line] of t.checklist.entries())
          lines[await newId()] = {
            text: line.text,
            done: line.done ? now : null,
            order: lineOrders[i]!,
          };
        await updateChecklist(engine, id, lines);
      }
      ids.set(t.key, id);
      tasks++;
      made?.();
    }
    pending = pending.filter((t) => !batch.includes(t));
  }
  return tasks;
}
