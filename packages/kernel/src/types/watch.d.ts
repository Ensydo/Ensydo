import type { View } from './view';
/**
 * (6p0xZrPZ) Whether people in a list may only watch it (a viewer): a list holding routines and
 * nothing else (no tasks, not even in the trash, no notes, sections or lists inside it). A viewer's
 * list is out of their sidebar and its routines are under Watching, so anything else in it would
 * be out of their sight, and a list inside it would be shared along to read only.
 */
export declare function routineOnlyList(
  view: Pick<View, 'lists' | 'habits' | 'archivedHabits'>,
  listId: string,
): boolean;
