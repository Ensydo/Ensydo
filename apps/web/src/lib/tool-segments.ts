import Bell from '@lucide/svelte/icons/bell';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import History from '@lucide/svelte/icons/history';
import ListTodo from '@lucide/svelte/icons/list-todo';
import Repeat from '@lucide/svelte/icons/repeat';
import type { Tool } from './workspace/navigation.svelte.js';
import { cn } from './utils';

/**
 * The tool switcher's look (Tasks · Habits · Calendar, ToolSwitcher), for a switcher that should
 * read as the same control: the Habits page's Year · Week · Month · Table (
 * the kit's `segmented` there looked much rounder beside it).
 */
export const toolTrack = 'bg-sidebar-accent/70 flex rounded-control p-[3px]';

/** A part of it: `on`, the current one, raised */
export const toolSegment = (on: boolean) =>
  cn(
    // eslint-disable-next-line ensydo-style/tokens -- inside the switcher's track: its radius less its padding
    'focus-ring flex min-w-0 flex-auto items-center justify-center gap-1 rounded-[7px]',
    on ? 'bg-segment-on font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
  );

/** Each tool's icon: the switcher's, and Updates' and History's (the folded strip shows the current one) */
export const toolIcons: Record<Tool, typeof Bell> = {
  tasks: ListTodo,
  habits: Repeat,
  calendar: CalendarDays,
  updates: Bell,
  history: History,
};
