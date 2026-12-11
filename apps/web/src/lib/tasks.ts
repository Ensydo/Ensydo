import {
  coldCutoff,
  type List,
  type LocalRecord,
  project as projectView,
  type StorageAdapter,
  type View,
} from '@ensydo/core';
import { m } from './i18n';

export type {
  Calendar,
  Comment,
  Habit,
  HabitCategory,
  List,
  Profile,
  SavedFilter,
  SearchWord,
  Section,
  Task,
  View,
} from '@ensydo/core';
export {
  allTags,
  anytimeTasks,
  assignedTasks,
  completedGroups,
  daysLeft,
  inboxIdOf,
  inToday,
  listProgress,
  missedDeadline,
  overdueSince,
  overdueTask,
  recentTasks,
  reorder,
  search,
  searchLists,
  searchTags,
  searchTasks,
  sectionGroups,
  somedayTasks,
  taggedTasks,
  tagKey,
  todayTasks,
  unreadComments,
  upcomingTasks,
  whenOf,
  withTag,
} from '@ensydo/core';

/** The Inbox's name, in the app's language */
export const inboxName = () => m.list_inbox();

/** The view of these records, built at once (`ViewBuilder` keeps one up to date). */
export const project = (records: Iterable<LocalRecord>): View =>
  projectView(records, { inboxName });

/**
 * A list as `project` shows it, from its own space's records only (its tasks, sections and
 * comments live there): cheaper than reading every record when one list is needed.
 */
export async function listFromStorage(
  storage: StorageAdapter,
  listId: string,
): Promise<List | undefined> {
  return project(await storage.bySpace(listId)).lists.find((l) => l.id === listId);
}

/**
 * A list as the view has it (`StorageAdapter.hotOf`: open and recently done tasks), as much as a
 * new task's place at the end needs: no long-done task, comment or history is opened
 * (boJce3yp; Agents' whole space was 12k records).
 */
export async function hotListFromStorage(
  storage: StorageAdapter,
  listId: string,
): Promise<List | undefined> {
  return project(await storage.hotOf(listId, coldCutoff())).lists.find((l) => l.id === listId);
}
