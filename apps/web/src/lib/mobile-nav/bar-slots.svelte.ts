import { PersistedState } from 'runed';
import type { Component } from 'svelte';
import Repeat from '@lucide/svelte/icons/repeat';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import Bell from '@lucide/svelte/icons/bell';
import History from '@lucide/svelte/icons/history';
import { m } from '#lib/i18n.js';

/**
 * The phone bar's four places (Ovy1Kd6n, iaCy6q3W; four since eL4NR16K), kept per
 * device: 'inbox', a smart view's ID, a list's, an area's, `filter:<id>`, a tool (`habits`,
 * `calendar`, `updates`, `history`) or `search` (the bar's Search button, the third by default).
 * One store for the bar and Settings › Appearance › Bottom bar.
 */
export const barSlots = new PersistedState<string[]>('ensydo:bar-slots', ['inbox', 'today']);

/** The bar's Search button as a place's value */
export const SEARCH_SLOT = 'search';

/**
 * What each place opens until another is picked (or its list is gone). A bar stored with three
 * places (before eL4NR16K) gets Routines as its fourth.
 */
const DEFAULTS = ['inbox', 'today', SEARCH_SLOT, 'habits'];

/** How many places the bar has (Inbox · Today · Search · Routines by default) */
export const SLOT_COUNT = DEFAULTS.length;

/** What a slot opens until another is picked (or its list is gone) */
export const slotDefault = (i: number): string => DEFAULTS[i] ?? 'inbox';

/**
 * What each place opens: its stored value, or (none stored, its list gone, or another place
 * holding the same) a default no other place holds, its own first. So no two places open the same
 * and Search is in the bar once at most. `opens`: whether a value still opens something (a deleted
 * list's doesn't).
 */
export function places(opens: (v: string) => boolean = () => true): string[] {
  return placesOf(barSlots.current, opens);
}

/** `places` for these stored values (a bar stored with fewer places gets defaults for the rest) */
export function placesOf(
  saved: readonly string[],
  opens: (v: string) => boolean = () => true,
): string[] {
  const stored = Array.from({ length: SLOT_COUNT }, (_, i) => saved[i] ?? null);
  const kept = stored.map((v, i) => (v !== null && stored.indexOf(v) === i && opens(v) ? v : null));
  const out: string[] = [];
  kept.forEach((v, i) => {
    out.push(
      v ??
        [slotDefault(i), ...DEFAULTS].find((d) => !kept.includes(d) && !out.includes(d)) ??
        slotDefault(i),
    );
  });
  return out;
}

/** Points slot `i` at `value`; a value another place holds swaps the two (see `places`). */
export function setSlot(i: number, value: string, opens: (v: string) => boolean = () => true) {
  barSlots.current = withSlot(barSlots.current, i, value, opens);
}

/** What `setSlot` stores, from these stored values */
export function withSlot(
  saved: readonly string[],
  i: number,
  value: string,
  opens: (v: string) => boolean = () => true,
): string[] {
  const next = placesOf(saved, opens);
  const other = next.findIndex((v, n) => n !== i && v === value);
  if (other >= 0) next[other] = next[i]!;
  next[i] = value;
  return next;
}

/** The tools a place can open (Tasks is what Inbox and Today are in) */
export const BAR_TOOLS = ['habits', 'calendar', 'updates', 'history'] as const;
export type BarTool = (typeof BAR_TOOLS)[number];
export const isBarTool = (v: string): v is BarTool => (BAR_TOOLS as readonly string[]).includes(v);

/** A tool's name and icon, as Browse's switcher and the sidebar name them */
export function barTool(t: BarTool): { label: string; icon: Component<{ class?: string }> } {
  switch (t) {
    case 'habits':
      return { label: m.view_habits(), icon: Repeat };
    case 'calendar':
      return { label: m.tool_calendar(), icon: CalendarDays };
    case 'updates':
      return { label: m.tool_updates(), icon: Bell };
    case 'history':
      return { label: m.tool_history(), icon: History };
  }
}
