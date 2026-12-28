import {
  coldCutoff,
  type List,
  type LocalRecord,
  project as projectView,
  type SpaceInfo,
  type StorageAdapter,
  type View,
} from '@ensydo/kernel';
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
} from '@ensydo/kernel';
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
} from '@ensydo/kernel';

/** The Inbox's name, in the app's language */
export const inboxName = () => m.list_inbox();

/**
 * The view of these records, built at once (`ViewBuilder` keeps one up to date). `spaces`: the
 * engine's, for records of lists that may be shared (which one is the Inbox).
 */
export const project = (
  records: Iterable<LocalRecord>,
  spaces: readonly SpaceInfo[] | null = null,
): View => projectView(records, { inboxName, spaces: () => spaces });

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
 * (boJce3yp; a busy 12k-record space).
 */
export async function hotListFromStorage(
  storage: StorageAdapter,
  listId: string,
): Promise<List | undefined> {
  return project(await storage.hotOf(listId, coldCutoff())).lists.find((l) => l.id === listId);
}
