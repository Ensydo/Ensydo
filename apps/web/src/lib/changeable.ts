import type { List } from './tasks';

/**
 * Whether a list is one to add tasks to or move them into (every picker of lists): not one made
 * for a routine, nor one this user may only look at (TZUZD20X), which the view marks.
 */
export const changeable = (l: Pick<List, 'forRoutine' | 'lookOnly'>) =>
  !l.forRoutine && !l.lookOnly;
