import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import CalendarRange from '@lucide/svelte/icons/calendar-range';
import Layers from '@lucide/svelte/icons/layers';
import Sofa from '@lucide/svelte/icons/sofa';
import Repeat from '@lucide/svelte/icons/repeat';
import UserRoundCheck from '@lucide/svelte/icons/user-round-check';
import Bell from '@lucide/svelte/icons/bell';
import History from '@lucide/svelte/icons/history';
import Rocket from '@lucide/svelte/icons/rocket';
import NotebookText from '@lucide/svelte/icons/notebook-text';
import { m } from '#lib/i18n.js';

export const VIEW_KEY = 'ensydo:view';

/**
 * A tag's view (`tag:<name>`): never remembered in plain storage, where its name would sit
 * unsealed (tb3cyt05: after a restart the app opens on the Inbox instead).
 */
export const isTagView = (view: string | null | undefined) => !!view?.startsWith('tag:');

/** Views that aren't a list. */
export const SPECIAL = [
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
  'drafts',
  'completed',
  'wontdo',
  'archive',
  'trash',
  'start',
  // The Notes view (1Gbh2nbZ)
  'notes',
];

/** The views that smart-collect tasks from several lists, and can be grouped and sorted. */
export const CONFIGURABLE = ['today', 'upcoming', 'anytime', 'someday', 'assigned'];

/** The titles of the special views, in the current language. */
export const viewTitles = (): Record<string, string> => ({
  today: m.view_today(),
  upcoming: m.view_upcoming(),
  anytime: m.view_anytime(),
  someday: m.view_someday(),
  habits: m.view_habits(),
  calendar: m.tool_calendar(),
  updates: m.tool_updates(),
  reminders: m.tool_updates(),
  assigned: m.view_assigned(),
  activity: m.view_history(),
  drafts: m.view_history(),
  completed: m.view_history(),
  wontdo: m.view_history(),
  archive: m.view_history(),
  trash: m.view_history(),
  start: m.start_title(),
  notes: m.view_notes(),
});

/**
 * The browser tab's title (Akd5Hdly): "Ensydo", plus the built-in view shown ("Ensydo - Today",
 * "Ensydo - Inbox", "Ensydo - Settings" while Settings are open). Lists, tags and saved filters
 * show just "Ensydo", and so does the Get started view.
 * **Why:** their names are end-to-end encrypted, and a tab title lands in plain text in browser
 * history (and its sync), the OS task switcher and screen-sharing pickers.
 */
export function tabTitle(
  view: string | null | undefined,
  inboxId: string | null | undefined,
  settings = false,
) {
  const titles = viewTitles();
  const name = settings
    ? m.settings_title()
    : view && view === inboxId
      ? m.list_inbox()
      : view && view !== 'start' && Object.hasOwn(titles, view)
        ? titles[view]
        : null;
  return name ? `Ensydo - ${name}` : 'Ensydo';
}

/** Shown before a view's title, as in the sidebar. */
export const VIEW_ICONS: Record<string, typeof CalendarCheck> = {
  today: CalendarCheck,
  upcoming: CalendarRange,
  anytime: Layers,
  someday: Sofa,
  habits: Repeat,
  calendar: CalendarDays,
  updates: Bell,
  reminders: Bell,
  assigned: UserRoundCheck,
  activity: History,
  drafts: History,
  completed: History,
  wontdo: History,
  archive: History,
  trash: History,
  start: Rocket,
  notes: NotebookText,
};

/** What an empty smart view says */
export const EMPTY: Record<string, () => string> = {
  today: m.empty_today,
  all: m.empty_all,
  assigned: m.empty_assigned,
  notes: m.empty_notes_view,
};

/** A leading "note:" in the add bar or quick-add makes a note */
export const NOTE_PREFIX = /^note:\s*/i;

/**
 * A list's Completed section (the filter bar's Completed, as a section at the end) where the
 * section switchers look for sections: the desktop strip and the phone's Go to.
 */
export const DONE_SECTION = 'completed';
