import type { Component } from 'svelte';
import type { Due } from '@ensydo/kernel';
import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
import CalendarX from '@lucide/svelte/icons/calendar-x';
import Copy from '@lucide/svelte/icons/copy';
import Check from '@lucide/svelte/icons/check';
import CircleSlash from '@lucide/svelte/icons/circle-slash';
import Inbox from '@lucide/svelte/icons/inbox';
import AskIcon from '@lucide/svelte/icons/message-circle-question-mark';
import Flag from '@lucide/svelte/icons/flag';
import FolderInput from '@lucide/svelte/icons/folder-input';
import PanelLeft from '@lucide/svelte/icons/panel-left';
import Plus from '@lucide/svelte/icons/plus';
import Settings from '@lucide/svelte/icons/settings';
import Sunrise from '@lucide/svelte/icons/sunrise';
import Undo2 from '@lucide/svelte/icons/undo-2';
import { changeable } from '#lib/changeable.js';
import { addDays, localDate, nextMonday } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import { PRIORITIES } from '#lib/priority.js';
import { mod } from '#lib/tip.js';
import { ui } from '#lib/ui.svelte.js';
import { prefs } from '#lib/prefs.svelte.js';
import { fuzzyMatches } from '#lib/fuzzy.js';
import { viewShown } from '#lib/nav.svelte.js';
import { VIEW_ICONS, viewTitles } from './views.js';
import type { Workspace } from './workspace.svelte.js';
import { calendarColumn } from '#lib/calendar-range.svelte.js';
import { askFlag } from '#lib/dev-flags.svelte.js';
import { openAsk } from '#lib/ai/ask-ui.svelte.js';

/** Something the command palette can do (Ctrl+K), and the single key that does it, if any. */
export interface Command {
  id: string;
  label: string;
  /** Where it's listed: what can be done to the open task, going somewhere, or the app itself */
  group: 'task' | 'go' | 'app';
  icon?: Component<{ class?: string }>;
  /** The key (KeyboardEvent.key) that runs it on the open task, outside text fields */
  key?: string;
  /** The same key as shown in the palette and in Shortcuts */
  keys?: string[];
  /** More words it is found by */
  words?: string[];
  run: () => void;
}

/**
 * Commands that go with the open task (none without one, for a note, which has no date, or for one
 * that may only be looked at, TZUZD20X).
 */
export function taskCommands(ws: Workspace): Command[] {
  const task = ws.sel.selected;
  if (!task || task.kind !== 'task' || task.lookOnly || ws.sel.picked.size > 1) return [];
  const menu = ws.act.taskMenu(task);
  const due = (days: number | 'monday'): Due => ({
    date: days === 'monday' ? nextMonday() : addDays(localDate(), days),
    time: task.start?.time ?? null,
  });
  const list: Command[] = [
    {
      id: 'complete',
      label: task.completedAt ? m.mark_not_done() : m.mark_done(),
      group: 'task',
      icon: task.completedAt ? Undo2 : Check,
      key: 'c',
      keys: ['C'],
      words: [m.cmd_complete()],
      run: () => void ws.act.toggle(task, !task.completedAt),
    },
    ...(task.cancelled
      ? []
      : [
          {
            id: 'wontdo',
            label: m.wontdo_action(),
            group: 'task' as const,
            icon: CircleSlash,
            key: 'C',
            keys: ['Shift', 'C'],
            words: [m.cmd_wontdo()],
            run: () => void ws.act.wontDo(task),
          },
        ]),
    {
      id: 'today',
      label: `${m.cmd_date()}: ${m.day_today()}`,
      group: 'task',
      icon: CalendarCheck,
      key: 's',
      keys: ['S'],
      run: () => menu.ondue(due(0)),
    },
    {
      id: 'tomorrow',
      label: `${m.cmd_date()}: ${m.day_tomorrow()}`,
      group: 'task',
      icon: Sunrise,
      key: 'S',
      keys: ['Shift', 'S'],
      run: () => menu.ondue(due(1)),
    },
    {
      id: 'next-week',
      label: `${m.cmd_date()}: ${m.next_week()}`,
      group: 'task',
      icon: CalendarPlus,
      run: () => menu.ondue(due('monday')),
    },
    ...(task.start
      ? [
          {
            id: 'no-date',
            label: `${m.cmd_date()}: ${m.no_date()}`,
            group: 'task' as const,
            icon: CalendarX,
            run: () => menu.ondue(null),
          },
        ]
      : []),
    {
      id: 'duplicate',
      label: m.duplicate(),
      group: 'task',
      icon: Copy,
      key: 'd',
      keys: ['D'],
      words: [m.cmd_copy()],
      run: () => void ws.act.duplicate(task),
    },
    ...[...PRIORITIES].reverse().map((p): Command => ({
      id: `priority-${p.value}`,
      label: `${m.priority()}: ${p.label()}`,
      group: 'task',
      icon: Flag,
      key: String(p.value),
      keys: [String(p.value)],
      run: () => menu.onpriority(p.value),
    })),
  ];
  // Every other list to move it to, found by typing (not listed while nothing is typed).
  for (const l of ws.data.view.lists)
    if (l.id !== task.listId && changeable(l))
      list.push({
        id: `move-${l.id}`,
        label: `${m.move_to()} ${l.name || m.untitled()}`,
        group: 'task',
        icon: FolderInput,
        words: [m.cmd_move()],
        run: () => menu.onmove(l.id),
      });
  return list;
}

/** Commands for going somewhere, and for the app. */
export function appCommands(ws: Workspace): Command[] {
  const { nav, shell, data } = ws;
  const titles = viewTitles();
  const go = (id: string, label: string, icon: Command['icon']): Command => ({
    id: `go-${id}`,
    label: m.cmd_go_to({ name: label }),
    group: 'go',
    icon,
    run: () => nav.show(id),
  });
  const inbox = data.view.inbox;
  return [
    {
      id: 'new-task',
      label: m.new_task(),
      group: 'app',
      icon: Plus,
      keys: ['T'],
      run: () => {
        // After the palette has closed and given the focus back.
        setTimeout(() => {
          if (shell.phone) shell.phoneAdd?.();
          else if (document.querySelector('[data-testid=header-add]')) ws.addBar.addFromHeader();
        }, 150);
      },
    },
    // Ask (cNWkU9Bm), behind Ask's flag
    ...(askFlag.on()
      ? [
          {
            id: 'ask',
            label: m.ask_command(),
            group: 'app',
            icon: AskIcon,
            words: ['ai', 'ki', 'ask', 'fragen'],
            // After the palette has closed and given the focus back
            run: () => setTimeout(() => openAsk(), 150),
          } satisfies Command,
        ]
      : []),
    ...(inbox ? [go(inbox.id, m.list_inbox(), Inbox)] : []),
    ...['today', 'upcoming', 'anytime', 'someday', 'habits', 'calendar']
      .filter(viewShown)
      .map((v) => go(v, titles[v]!, VIEW_ICONS[v])),
    go('updates', m.tool_updates(), VIEW_ICONS.updates),
    go('reminders', m.tool_reminders(), VIEW_ICONS.reminders),
    go('activity', m.history_tab(), VIEW_ICONS.activity),
    go('completed', m.tool_history(), VIEW_ICONS.completed),
    {
      id: 'settings',
      label: m.shortcut_settings(),
      group: 'app',
      icon: Settings,
      keys: [mod, ','],
      run: () => setTimeout(() => (ui.settings = true), 100),
    },
    // Phones have a drawer instead of a sidebar.
    ...(shell.phone
      ? []
      : [
          {
            id: 'sidebar',
            label: m.shortcut_sidebar(),
            group: 'app',
            icon: PanelLeft,
            keys: [mod, '\\'],
            run: () => {
              // The calendar's column has a setting of its own.
              const open = ws.nav.tool === 'calendar' ? calendarColumn : prefs.sidebarOpen;
              open.current = !open.current;
            },
          } satisfies Command,
        ]),
  ];
}

/** The commands whose words match what was typed (the fuzzy matcher of the page filter). */
export function matchCommands(commands: Command[], query: string): Command[] {
  const q = query.trim();
  return q ? commands.filter((c) => fuzzyMatches(q, c.label, c.words ?? [])) : [];
}
