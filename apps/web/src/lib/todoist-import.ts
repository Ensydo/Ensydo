import {
  createComment,
  createList,
  orderBetween,
  setPlacement,
  updateList,
  type SyncEngine,
} from '@ensydo/kernel';
import {
  conflicts,
  counter,
  fill,
  keyOf,
  splitEmoji,
  type Conflict,
  type Progress,
} from './import';
import { changeable } from '#lib/changeable.js';
import type { View } from './tasks';
import type { TodoistList } from './todoist';

/**
 * Top-level Todoist projects whose name a list here already has (Todoist's Inbox goes into the
 * Inbox here, so it never clashes). Nested projects are always new, inside their parent.
 */
export function todoistConflicts(lists: TodoistList[], view: View): Conflict[] {
  return conflicts(
    lists.filter((l) => !l.parentKey && !l.inbox),
    view,
  );
}

/**
 * Creates a Todoist account read by `parseTodoist`: a list per project (nested inside its
 * parent's list), with sections, tasks, subtasks and comments. Todoist's Inbox fills the Inbox
 * here; a top-level project whose name is in `merge` fills the list here with that name. Encrypted
 * like any edit. `author`: who the comments are by (this user). A leading emoji becomes the
 * list's icon (splitEmoji); `progress` hears the tasks made so far.
 */
export async function importTodoist(
  engine: SyncEngine,
  lists: TodoistList[],
  view: View,
  merge: Set<string>,
  author: string,
  progress?: Progress,
): Promise<{ lists: number; tasks: number }> {
  // Not areas: an area and a list may have the same name (conflicts); nor lists made for a
  // routine, which aren't lists to the user (List.forRoutine), nor ones that may only be looked at.
  const byName = new Map(
    view.lists
      .filter((l) => !l.inbox && l.kind !== 'area' && changeable(l))
      .map((l) => [keyOf(l.name), l]),
  );
  let lastOrder = view.lists.at(-1)?.order ?? null;
  const listIds = new Map<string, string>();
  const taskIds = new Map<string, string>();
  let created = 0;
  let tasks = 0;
  const counted = counter(progress);
  for (const l of lists) {
    const there = l.inbox
      ? (view.inbox ?? undefined)
      : !l.parentKey && merge.has(keyOf(l.name))
        ? byName.get(keyOf(l.name))
        : undefined;
    let listId = there?.id;
    if (!listId) {
      lastOrder = orderBetween(lastOrder, null);
      const { name, icon } = splitEmoji(l.name);
      listId = await createList(engine, { name, order: lastOrder });
      created++;
      const parent = l.parentKey ? listIds.get(l.parentKey) : undefined;
      if (parent) await setPlacement(engine, listId, parent);
      if (l.description.trim() || l.board || icon)
        await updateList(engine, listId, {
          ...(icon ? { icon } : {}),
          ...(l.description.trim() ? { description: l.description.trim().slice(0, 20_000) } : {}),
          ...(l.board ? { layout: 'board' as const } : {}),
        });
    }
    listIds.set(l.key, listId);
    tasks += await fill(engine, listId, there, l, null, taskIds, counted);
    for (const c of l.comments) {
      const itemId = taskIds.get(c.taskKey);
      if (itemId)
        await createComment(engine, itemId, { body: c.body, author, createdAt: c.postedAt });
    }
  }
  return { lists: created, tasks };
}
