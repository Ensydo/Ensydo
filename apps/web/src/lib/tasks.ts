import {
  coldCutoff,
  inboxIdOf,
  type List,
  type LocalRecord,
  project as projectView,
  type SpaceInfo,
  type StorageAdapter,
  type SyncEngine,
  type Task,
  type View,
} from '@ensydo/kernel';
import { getLocale, m } from './i18n';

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

/**
 * The Inbox among the lists' records, for something new to go into. `wait`: the account's may
 * still be on its way, so none may be made here (it would be a second one) and what's for it is
 * kept until a sync has brought everything and settled which list it is. Not without an account
 * (`local`).
 */
export async function inboxFor(
  engine: SyncEngine,
  local: boolean,
  lists: Iterable<LocalRecord>,
): Promise<{ id: string | null; wait: boolean }> {
  const spaces = await engine.spaces();
  const id = inboxIdOf(lists, spaces);
  if (local) return { id, wait: false };
  const all = await engine.pulledAll();
  // What the syncs noted ('?': the first isn't through); undefined: none did yet.
  const noted = spaces.find((s) => s.kind === 'personal')?.inbox;
  // By the marks in the lists alone, only once they are all here.
  if (id && (all || !spaces.length || noted !== undefined)) return { id, wait: false };
  const settled = !spaces.length || (noted !== undefined && noted !== '?');
  return { id: null, wait: !all || !settled };
}

/** The Inbox's name, in the app's language */
export const inboxName = () => m.list_inbox();
/** Whether the app speaks German: a shopping list's groups are named in its language */
export const german = () => getLocale() === 'de';

/**
 * The view of these records, built at once (`ViewBuilder` keeps one up to date). `spaces`: the
 * engine's, for records of lists that may be shared (which one is the Inbox).
 */
export const project = (
  records: Iterable<LocalRecord>,
  spaces: readonly SpaceInfo[] | null = null,
): View => projectView(records, { inboxName, german, spaces: () => spaces });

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

/**
 * A task by its ID now, or by one it had before it was moved to another list (another device may
 * have moved it since). Looks at every task only when the ID is gone.
 */
export function taskNow(tasks: ReadonlyMap<string, Task>, id: string): Task | undefined {
  const t = tasks.get(id);
  if (t) return t;
  for (const x of tasks.values()) if (x.formerIds.includes(id)) return x;
  return undefined;
}
