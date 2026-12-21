import type { FilterDate } from '../types/schema';

/** The presets in the order the editor offers them */
export const DATE_PRESETS: FilterDate[] = [
  'overdue',
  'today',
  'tomorrow',
  'next7',
  'later',
  'any',
  'none',
];

/** The key for "nobody" in an assignee filter */
export const NOBODY = 'none';
