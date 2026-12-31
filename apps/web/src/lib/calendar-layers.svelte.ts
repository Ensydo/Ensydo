import { showCalendars } from '@ensydo/kernel';
import { app } from './app.svelte';
import { sidebarAreas } from './areas.svelte';
import type { Calendar } from './tasks';
import type { Workspace } from './workspace/workspace.svelte';

/** A thing the calendar can show or hide: a list's tasks, a habit, deadlines, a calendar */
export type LayerKey =
  | `list:${string}`
  | `habit:${string}`
  | 'deadlines'
  | `calendar:${string}`
  /** Completed tasks, and events the user declined (the View menu's Show completed, Show declined) */
  | 'completed'
  | 'declined';

/** Whether completed tasks or declined events show (the View menu; synced with the rest) */
export const showsDone = (key: 'completed' | 'declined') =>
  !app.synced.calendarHidden.current.includes(key);
export function setShowsDone(key: 'completed' | 'declined', on: boolean) {
  const rest = app.synced.calendarHidden.current.filter((k) => k !== key);
  app.synced.calendarHidden.current = on ? rest : [...rest, key];
}
/**
 * A routine moved into a list, to another or out of one is a copy under a new ID (moveHabit):
 * hidden in the calendar, it stays hidden as the copy (iCQ7C7WM: sharing a hidden routine brought
 * it back). Returns the new list, or null when nothing changes.
 */
export function carryHidden(hidden: readonly string[], from: string, to: string): string[] | null {
  if (from === to || !hidden.includes(`habit:${from}`)) return null;
  const rest = hidden.filter((k) => k !== `habit:${from}` && k !== `habit:${to}`);
  return [...rest, `habit:${to}`];
}

/** Carries a moved routine's hidden state in the calendar over to its new ID (carryHidden) */
export function habitMoved(from: string, to: string) {
  const next = carryHidden(app.synced.calendarHidden.current, from, to);
  if (next) app.synced.calendarHidden.current = next;
}

export type LayerGroup = 'lists' | 'habits' | 'calendars';

/** Keys a group's "only" and "Show all" act on: deadlines go with the lists */
export const groupOf = (key: LayerKey): LayerGroup =>
  key.startsWith('habit:') ? 'habits' : key.startsWith('calendar:') ? 'calendars' : 'lists';

/**
 * What the calendar shows, synced across devices: lists, habits
 * and deadlines in the settings record's `calendarHidden`, external calendars in their own
 * `hidden` (Settings › Calendars shows the same switch). Everything shows until hidden.
 */
export class CalendarLayers {
  readonly #ws!: Workspace;
  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built anew in the derived
  readonly #hidden = $derived(new Set(app.synced.calendarHidden.current));

  /** Whether `key` shows */
  shown(key: LayerKey): boolean {
    if (key.startsWith('calendar:')) {
      const c = this.#calendar(key);
      return !!c && !c.hidden;
    }
    return !this.#hidden.has(key);
  }

  /** The lists (areas hold no tasks: not theirs; nor lists made for a routine: List.forRoutine) */
  readonly lists = $derived(
    this.#ws.data.view.lists.filter(
      (l) => !l.archivedAt && !l.deletedAt && l.kind !== 'area' && !l.forRoutine,
    ),
  );
  /** The lists in their areas, as the sidebar has them (the Inbox isn't in one) */
  readonly areas = $derived(sidebarAreas(this.#ws.data.view.lists));
  readonly habits = $derived(this.#ws.data.view.habits.filter((h) => h.takesPart));
  readonly calendars = $derived(this.#ws.data.view.calendars);

  /** Every key of a group, in the order the menu shows them */
  keys(group: LayerGroup): LayerKey[] {
    if (group === 'lists')
      return [...this.lists.map((l) => `list:${l.id}` as const), 'deadlines' as const];
    if (group === 'habits') return this.habits.map((h) => `habit:${h.id}` as const);
    return this.calendars.map((c) => `calendar:${c.id}` as const);
  }

  set(key: LayerKey, on: boolean) {
    this.setMany([[key, on]]);
  }

  toggle(key: LayerKey) {
    this.set(key, !this.shown(key));
  }

  /** Shows `key` and hides the rest of its group */
  only(key: LayerKey) {
    this.setMany(this.keys(groupOf(key)).map((k) => [k, k === key]));
  }

  /** Shows or hides a whole group */
  all(group: LayerGroup, on: boolean) {
    this.setMany(this.keys(group).map((k) => [k, on]));
  }

  allShown(group: LayerGroup) {
    return this.keys(group).every((k) => this.shown(k));
  }

  allHidden(group: LayerGroup) {
    return this.keys(group).every((k) => !this.shown(k));
  }

  /** How many things are hidden, over all groups ("2 hidden · Show all") */
  readonly hiddenCount = $derived(
    (['lists', 'habits', 'calendars'] as const).reduce(
      (n, g) => n + this.keys(g).filter((k) => !this.shown(k)).length,
      0,
    ),
  );

  /** Shows everything again */
  showEverything() {
    this.setMany(
      (['lists', 'habits', 'calendars'] as const).flatMap((g) =>
        this.keys(g).map((k): [LayerKey, boolean] => [k, true]),
      ),
    );
  }

  /** Hides everything (the sidebar's Hide all, as Routines has it) */
  hideEverything() {
    this.setMany(
      (['lists', 'habits', 'calendars'] as const).flatMap((g) =>
        this.keys(g).map((k): [LayerKey, boolean] => [k, false]),
      ),
    );
  }

  setMany(changes: [LayerKey, boolean][]) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read within the call
    const hidden = new Set(app.synced.calendarHidden.current);
    let settings = false;
    const show: string[] = [];
    const hide: string[] = [];
    for (const [key, on] of changes) {
      if (key.startsWith('calendar:')) {
        const c = this.#calendar(key);
        if (c && c.hidden === on) (on ? show : hide).push(c.id);
        continue;
      }
      if (on === !hidden.has(key)) continue;
      settings = true;
      if (on) hidden.delete(key);
      else hidden.add(key);
    }
    if (settings) app.synced.calendarHidden.current = [...hidden];
    const { data } = this.#ws;
    if (show.length || hide.length) void data.edit(() => showCalendars(data.engine(), show, hide));
  }

  #calendar(key: string): Calendar | undefined {
    return this.calendars.find((c) => `calendar:${c.id}` === key);
  }
}
