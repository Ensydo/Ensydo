/**
 * The URL shows where the user is (docs/architecture.md, "Web client"): a view, and the task
 * open in it. Codes, not names, so renaming doesn't break links and URLs don't leak names: the
 * last 8 Base62 characters of the ID (core's linkCode), found in this device's data (LinkIndex).
 *
 * - `/`: the Inbox (and on start, wherever the user was last)
 * - `/l/<list code>`, `/today`, `/upcoming`, `/anytime`, `/someday`, `/routines`, `/calendar`,
 *   `/assigned`,
 *   `/tag/<tag>`, `/f/<filter code>` (a saved filter, "filter:<id>" as a view)
 * - Updates' tabs `/updates` (For you), `/reminders`, `/activity`; History's `/week`,
 *   `/drafts`, `/completed`, `/wontdo`, `/archive`, `/trash`, and `/history` the one of them shown last
 * - `/t/<task code>`: that task open in its list (the link to share), even after it was moved
 * - any other view + `/t/<task code>`: that task open in the view
 * - `/settings/<section>`: Settings open on that section, over the view shown last
 *   (`/settings`: a phone's list of sections)
 */
import { serverUrl } from './native/platform.js';
import type { LinkIndex } from '@ensydo/kernel';

/** Views that aren't a list, each at its own path */
export const VIEW_PATHS = [
  'today',
  'upcoming',
  'anytime',
  'someday',
  'habits',
  'calendar',
  'updates',
  'reminders',
  'assigned',
  'activity',
  'week',
  'drafts',
  'completed',
  'wontdo',
  'archive',
  'trash',
  // The Notes view (1Gbh2nbZ)
  'notes',
] as const;

/**
 * Views whose path isn't their name: Habits became Routines in the UI (PV4g7VLE), the
 * view keeps its name in code and saved state. `/habits` isn't a path any more (no
 * forwarding).
 */
const PATH_NAMES: Partial<Record<(typeof VIEW_PATHS)[number], string>> = { habits: 'routines' };

/** A view's path segment */
export const segmentOf = (view: (typeof VIEW_PATHS)[number]) => PATH_NAMES[view] ?? view;
/** The view at a path segment, or null */
export const viewAtSegment = (segment: string) =>
  VIEW_PATHS.find((v) => segmentOf(v) === segment) ?? null;

/**
 * The two tools with tabs (9Q4KQsu6): Updates (the bell), what wants the user now or soon and
 * what others did (Activity, since RDDu4kBq), and Archive (the tool's ID stays `history`), what's
 * done, dropped, archived or deleted. Each tab is a view (and path) of its own.
 */
export const UPDATES_TABS = ['updates', 'reminders', 'activity'] as const;
export const HISTORY_TABS = ['drafts', 'week', 'completed', 'wontdo', 'archive', 'trash'] as const;
export type UpdatesTab = (typeof UPDATES_TABS)[number];
export type HistoryTab = (typeof HISTORY_TABS)[number];
export const isUpdatesTab = (view: string | null | undefined): view is UpdatesTab =>
  (UPDATES_TABS as readonly string[]).includes(view ?? '');
export const isHistoryTab = (view: string | null | undefined): view is HistoryTab =>
  (HISTORY_TABS as readonly string[]).includes(view ?? '');
/** A tab of Updates or History */
export const isTab = (view: string | null | undefined) => isUpdatesTab(view) || isHistoryTab(view);

const TAB_KEYS = { updates: 'ensydo:updates-tab', history: 'ensydo:history-tab' };
/** The tab of Updates or Archive shown last on this device (For you, Completed at first). */
export function lastTab(tool: 'updates'): UpdatesTab;
export function lastTab(tool: 'history'): HistoryTab;
export function lastTab(tool: 'updates' | 'history'): UpdatesTab | HistoryTab;
export function lastTab(tool: 'updates' | 'history'): string {
  try {
    const saved = localStorage.getItem(TAB_KEYS[tool]);
    if (tool === 'updates' ? isUpdatesTab(saved) : isHistoryTab(saved)) return saved!;
  } catch {
    // Not remembered; fine.
  }
  return tool === 'updates' ? 'updates' : 'completed';
}
export function rememberTab(view: string) {
  const tool = isUpdatesTab(view) ? 'updates' : isHistoryTab(view) ? 'history' : null;
  if (!tool) return;
  try {
    localStorage.setItem(TAB_KEYS[tool], view);
  } catch {
    // Not remembered; fine.
  }
}

/** The path of a view ("tag:<name>", "filter:<id>", a list ID, a VIEW_PATHS name; the Inbox is "/"). */
export function viewPath(view: string, inboxId: string | null | undefined, links: LinkIndex) {
  if (!view || view === inboxId) return '/';
  if ((VIEW_PATHS as readonly string[]).includes(view))
    return `/${segmentOf(view as (typeof VIEW_PATHS)[number])}`;
  if (view.startsWith('tag:')) return `/tag/${encodeURIComponent(view.slice(4))}`;
  if (view.startsWith('filter:')) return `/f/${links.filterCode(view.slice(7))}`;
  return `/l/${links.listCode(view)}`;
}

/** The path of a view with a task open in it (or none): in its own list, the task's link. */
export function pathFor(
  view: string,
  task: string | null,
  inboxId: string | null | undefined,
  links: LinkIndex,
) {
  const base = viewPath(view, inboxId, links);
  if (!task) return base;
  const own = links.listOf(task);
  const t = `/t/${links.taskCode(task)}`;
  return own && own === (view || inboxId) ? t : `${base === '/' ? '' : base}${t}`;
}

/** The path of Settings open on a section ('': a phone's list of them) */
export const settingsPath = (section: string) => (section ? `/settings/${section}` : '/settings');

/**
 * What a path shows: the view ('' for "/", the Inbox) and the open task; view null for a path
 * that isn't one of ours, or (`unknown`) one with a task or list this device doesn't have.
 * Settings: `settings` is the section ('' for none), the view null (it stays as it was).
 *
 * `deleted`: whether a list is in this user's trash. It can't be shown, so its task's own link
 * opens over the Inbox, where the task can be restored from (wSQVjkhz).
 */
export function parsePath(
  pathname: string,
  links: LinkIndex,
  deleted: (listId: string) => boolean = () => false,
): { view: string | null; task: string | null; unknown?: true; settings?: string } {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'settings' && parts.length <= 2)
    return { view: null, task: null, settings: parts[1] ?? '' };
  let task: string | null = null;
  if (parts.length >= 2 && parts.at(-2) === 't') {
    task = links.task(parts.at(-1)!);
    if (!task) return { view: null, task: null, unknown: true };
    parts.splice(-2);
    // The task's own link: in its list.
    if (parts.length === 0) {
      const list = links.listOf(task);
      if (!list) return { view: null, task: null, unknown: true };
      return { view: deleted(list) ? '' : list, task };
    }
  }
  if (parts.length === 0) return { view: '', task };
  const [first, second] = parts;
  const named = parts.length === 1 ? viewAtSegment(first!) : null;
  if (named) return { view: named, task };
  if (parts.length === 1 && first === 'history') return { view: lastTab('history'), task };
  if (parts.length === 2 && first === 'l') {
    const list = links.list(second!);
    return list ? { view: list, task } : { view: null, task: null, unknown: true };
  }
  if (parts.length === 2 && first === 'f') {
    const filter = links.filter(second!);
    return filter ? { view: `filter:${filter}`, task } : { view: null, task: null, unknown: true };
  }
  if (parts.length === 2 && first === 'tag') return { view: `tag:${second}`, task };
  return { view: null, task: null };
}

/**
 * A link to a list, or a task (in whatever list it is then), for others in the list or bookmarks:
 * on the server, also from the Android app and the extension (their own origin is
 * `https://localhost` or the extension's).
 */
export const shareUrl = (links: LinkIndex, listId: string, taskId?: string) =>
  `${serverUrl() || location.origin}${taskId ? `/t/${links.taskCode(taskId)}` : `/l/${links.listCode(listId)}`}`;
