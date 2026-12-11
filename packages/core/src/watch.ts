import type { View } from './view';

/**
 * (6p0xZrPZ) Whether people in a list may only watch it (a viewer): a list holding routines and
 * nothing else (no tasks, not even in the trash, no notes, sections or lists inside it). A viewer's
 * list is out of their sidebar and its routines are under Watching, so anything else in it would
 * be out of their sight, and a list inside it would be shared along to read only.
 */
export function routineOnlyList(
  view: Pick<View, 'lists' | 'habits' | 'archivedHabits'>,
  listId: string,
): boolean {
  const list = view.lists.find((l) => l.id === listId);
  if (!list || list.inbox || list.kind !== 'list' || list.description.trim()) return false;
  if ([list.open, list.done, list.trashed, list.sections].some((x) => x.length)) return false;
  if (view.lists.some((l) => l.parent === listId || l.sharedParent === listId)) return false;
  return [...view.habits, ...view.archivedHabits].some((h) => h.listId === listId);
}
