import Dexie from 'dexie';
import type { AppMe } from './app.svelte';
import { m } from './i18n';
import { dbName, DexieStorage, EnsydoDb } from './storage';

/**
 * A local profile's tasks on this device while an account is signed in (VF8OYsDA): Start
 * syncing's move into an account that has data of its own, or a local profile logged out of here
 * before logging in. The app asks what becomes of them (LocalTasksScreen): added to the account,
 * kept (back to the profile, the account logged out of), or deleted from this device.
 */
export interface LocalTasks {
  /** The local profile they're in */
  profile: AppMe;
  /** What it holds, as shown (null: its database couldn't be read here) */
  counts: LocalCounts | null;
  /** The recovery key of the profile's backup was shown to the user (a backup opens for them) */
  recoveryKnown: boolean;
  /** Add needs the recovery key typed (the profile's keys don't open here) */
  askKey?: boolean;
  /** Being added to the account (LocalMode.addLocalTasks) */
  adding?: boolean;
  /** An Add that failed partway: only trying again is offered (some of it may be in already) */
  retry?: boolean;
}

export interface LocalCounts {
  /** Tasks and notes not in the trash, the Inbox's too */
  tasks: number;
  /** The names of its lists (not the Inbox, folders or deleted ones), by order */
  lists: string[];
  habits: number;
  /**
   * Anything else the user made: tasks in the trash, comments, templates, saved filters,
   * calendars, habit categories (not shown, but it means the profile isn't empty)
   */
  other: number;
}

/**
 * Nothing the user made at all (an Inbox, the Personal area, settings and keys at most): the only
 * case where the local profile goes without asking.
 */
export const nothingMade = (c: LocalCounts) => !c.tasks && !c.lists.length && !c.habits && !c.other;

/** What a local profile holds that the user made, apart from what's counted on its own */
const MADE = new Set(['item', 'comment', 'template', 'filter', 'calendar', 'habitCategory']);

/**
 * What a local profile on this device holds, read from its database (its records stay sealed
 * with this device's local key, which opens them as local mode does). Null when there's no
 * database or it doesn't open here.
 */
export async function localCounts(profileId: string): Promise<LocalCounts | null> {
  const name = dbName(profileId);
  if (!(await Dexie.exists(name).catch(() => false))) return null;
  const db = new EnsydoDb(name);
  try {
    const counts: LocalCounts = { tasks: 0, lists: [], habits: 0, other: 0 };
    const lists: { name: string; order: string }[] = [];
    for (const r of await new DexieStorage(db).all()) {
      const p = r.payload;
      if (p?.type === 'item' && !p.fields.deletedAt) counts.tasks++;
      else if (p?.type === 'habit') counts[p.fields.deletedAt ? 'other' : 'habits']++;
      else if (p?.type === 'list' && r.id === r.spaceId && !p.fields.inbox) {
        // (Areas only group lists, which count; its own Personal area comes with the profile.)
        if (p.fields.kind === 'area') continue;
        if (p.fields.deletedAt) counts.other++;
        else lists.push({ name: p.fields.name, order: p.fields.order });
      } else if (p && MADE.has(p.type)) counts.other++;
    }
    counts.lists = lists.sort((a, b) => (a.order < b.order ? -1 : 1)).map((l) => l.name);
    return counts;
  } catch (err) {
    console.warn("the local profile's tasks don't open:", (err as Error).message);
    return null;
  } finally {
    db.close();
  }
}

/** "12 tasks and 2 lists" (`names`: "2 lists (Groceries, Garden)"); null when there are none. */
export function countsText(c: LocalCounts, names = false): string | null {
  const lists = c.lists.length
    ? m.local_n_lists({ count: c.lists.length }) + (names ? ` (${c.lists.join(', ')})` : '')
    : null;
  const tasks = c.tasks ? m.local_n_tasks({ count: c.tasks }) : null;
  return tasks && lists ? m.local_and({ a: tasks, b: lists }) : (tasks ?? lists);
}

/** What the question says was made here, before the login to `email` */
export function madeText(c: LocalCounts | null, email: string): string {
  const what = c && countsText(c, true);
  if (!c || !what) return m.local_tasks_made_unknown({ email });
  return m.local_tasks_made({ what, email, count: c.tasks + c.lists.length });
}
