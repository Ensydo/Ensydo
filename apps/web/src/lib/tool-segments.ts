import Bell from '@lucide/svelte/icons/bell';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import Archive from '@lucide/svelte/icons/archive';
import ListTodo from '@lucide/svelte/icons/list-todo';
import Repeat from '@lucide/svelte/icons/repeat';
import type { Tool } from './workspace/navigation.svelte.js';

/** Each tool's icon: the switcher's, and Updates' and Archive's (the folded strip shows the current one) */
export const toolIcons: Record<Tool, typeof Bell> = {
  tasks: ListTodo,
  habits: Repeat,
  calendar: CalendarDays,
  updates: Bell,
  history: Archive,
};
