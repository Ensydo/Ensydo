import { primeKeyboard, keyboardOnFocus } from '#lib/keyboard.svelte.js';
import { viewInset } from '#lib/glass.js';
import { reducedMotion } from '#lib/motion.svelte.js';
import { glideScroll } from '#lib/scroll-motion.svelte.js';
import type { Component } from 'svelte';
import { m } from '#lib/i18n.js';
import { ui } from '#lib/ui.svelte.js';
import Search from '@lucide/svelte/icons/search';
import CalendarRange from '@lucide/svelte/icons/calendar-range';
import Clock from '@lucide/svelte/icons/clock';
import ListsIcon from '@lucide/svelte/icons/list';
import Bell from '@lucide/svelte/icons/bell';
import Archive from '@lucide/svelte/icons/archive';
import ListTodo from '@lucide/svelte/icons/list-todo';
import SettingsIcon from '@lucide/svelte/icons/settings';
import Repeat from '@lucide/svelte/icons/repeat';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import CalendarFold from '@lucide/svelte/icons/calendar-fold';
import CalendarIcon from '@lucide/svelte/icons/calendar';
import ListFilter from '@lucide/svelte/icons/list-filter';
import type { Tool } from '#lib/workspace/navigation.svelte.js';
import { recentTasks, type Task, type View } from '#lib/tasks.js';
import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
import { resting } from '#lib/resting.svelte.js';
import { app } from '#lib/app.svelte.js';
import { VIEW_COLOURS } from '#lib/lists.js';
import {
  RECENT_LISTS,
  RECENT_TASKS,
  recentListIds,
  recentTaskIds,
  rememberList,
  lateNow,
  smartViews,
  type Due,
} from '#lib/nav.svelte.js';
import { openAfterClose } from '#lib/back.svelte.js';
import { sidebarAreas } from '#lib/areas.svelte.js';
import { areaName } from '#lib/area-rows.js';
import Layers from '@lucide/svelte/icons/layers';
import { tips } from '#lib/tips.svelte.js';
import { HABITS_VIEWS, HABITS_VIEW_ICONS, habitsViewLabel } from '#lib/habits.js';
import { openPlanHours } from '#lib/calendar-page/plan-hours.js';
import { phoneRange } from '#lib/calendar-range.svelte.js';
import { setShowsDone, showsDone } from '#lib/calendar-layers.svelte.js';
import {
  barTool,
  isBarTool,
  places,
  setSlot,
  SLOT_COUNT,
  slotDefault,
  SEARCH_SLOT,
  BAR_TOOLS,
} from './bar-slots.svelte.js';
import { browseRow, canSet, rowOf, toStore, withCell } from './browse-row.svelte.js';
import Plus from '@lucide/svelte/icons/plus';
import X from '@lucide/svelte/icons/x';

export interface Item {
  id: string;
  label: string;
  icon: Component<{ class?: string }> | null;
  /** A list (a saved filter): its own icon instead */
  list?: { icon: string | null; color: string | null; inbox: boolean };
  /** A list's place: its ID (the new user guide points at the place of its task's list) */
  listId?: string;
  /** The icon's colour (a smart view's) */
  iconClass?: string;
  /** A recent place that isn't a list (a smart view) */
  recent?: boolean;
  /** A task: its checkbox's look (a note's icon) instead, its list after it */
  task?: Task;
  place?: string;
  count?: number;
  /** Something waits there: a badge */
  badge?: number;
  /** The tool shown, or the section at the top of the list */
  on?: boolean;
  /** It shows another view (a tool, a list): `pick` lights it first */
  view?: boolean;
  /** It opens a bottom sheet: the menu's shade stays until the sheet's takes over */
  sheet?: boolean;
  /** A switch: it changes in place and the sheet stays open (`on` is its state) */
  toggle?: boolean;
  /** A line above it, setting it apart from the items before */
  apart?: boolean;
  /** A smart view's numbers, as in the sidebar */
  due?: Due;
  /** This bar place is the Search button (MobileNav draws its own) */
  search?: boolean;
  /** The place picker: its group (a hairline between groups), a step in under its area */
  group?: string;
  depth?: number;
  /** The place picker: an area's name that isn't a place (Personal, Shared with you) */
  heading?: boolean;
  /** Browse's row: a grey cell, no place picked yet */
  empty?: boolean;
  /** Browse's row picker: it can't be picked here (`place` says why) */
  off?: boolean;
  /** Picked, the card goes back to Browse instead of closing (Browse's row picker) */
  back?: boolean;
  run: () => void;
}

/**
 * What the phone bar's cards (MobileNav) hold: Me's profile menu; Places' places (Inbox, the smart
 * views) over the lists and the tools; Go to's recent tasks, recent lists, the list's sections,
 * Inbox · Today · Upcoming and Search; View's tool views (Habits' views, Calendar's ranges) or a
 * list's Filter. `itemById` finds the one picked; `jumpTo` and `sectionAtTop` are the sections'
 * own.
 */
export function navItems(p: {
  readonly tool: Tool;
  /** The view shown: a list's ID or a smart view */
  readonly current: string;
  /** The Inbox list, opened like any other list */
  readonly inboxId: string | null;
  /** What Places lists, as the sidebar does (lib/nav) */
  readonly view: View;
  /** The sections of the list shown (none in a smart view), with their open tasks */
  readonly sections: { id: string; name: string; count: number }[];
  /**
   * A smart view's groups with a heading (Today's Overdue, Upcoming's days, by list…): the jump
   * menu's in place of sections (uiGXiAgG; their headings carry `data-jump-id`, TaskGroups)
   */
  readonly groups?: { id: string; name: string; count: number }[];
  /** Reminders that fired and still wait: a badge on Reminders */
  readonly missed: number;
  /** The list shown, for its sections' heading */
  readonly listName: string;
  /** Go to or the floating search shows (not given: always) */
  readonly recentsShown?: boolean;
  ontasks: () => void;
  onselect: (view: string) => void;
  onsearch: () => void;
  onopentask: (task: Task) => void;
  /** Search's second tap, for the floating search: true if it took it */
  onlift?: () => boolean;
}) {
  const { shell, sel, filter, data } = getWorkspace();
  /** Your name at the top of Browse: the account sheet, the card's shade handed over to the sheet's */
  const accountItem: Item = {
    id: 'account',
    label: m.account(),
    icon: null,
    sheet: true,
    run: () => void openAfterClose(() => (ui.account = true)),
  };
  const settingsItem: Item = {
    id: 'settings',
    label: m.settings_title(),
    icon: SettingsIcon,
    sheet: true,
    run: () => void openAfterClose(() => (ui.settings = true)),
  };
  /** The tools, in the desktop's order (Browse's switcher, a tool's View sheet) */
  const toolItems = $derived<Item[]>([
    {
      id: 'tasks',
      label: m.tool_lists(),
      icon: ListTodo,
      on: p.tool === 'tasks',
      view: true,
      run: p.ontasks,
    },
    {
      id: 'habits',
      label: m.view_habits(),
      icon: Repeat,
      on: p.tool === 'habits',
      view: true,
      run: () => p.onselect('habits'),
    },
    {
      id: 'calendar',
      label: m.tool_calendar(),
      icon: CalendarDays,
      on: p.tool === 'calendar',
      view: true,
      run: () => p.onselect('calendar'),
    },
    {
      id: 'updates',
      label: m.tool_updates(),
      icon: Bell,
      badge: p.missed,
      on: p.tool === 'updates',
      view: true,
      run: () => p.onselect('updates'),
    },
    {
      id: 'history',
      label: m.tool_history(),
      icon: Archive,
      on: p.tool === 'history',
      view: true,
      run: () => p.onselect('history'),
    },
  ]);
  /**
   * Places' places, on top of its lists as in the desktop's sidebar: the Inbox and the smart views
   * (the one you're at lit while you're in Tasks).
   */
  const placeItems = $derived.by<Item[]>(() => {
    const tasks = p.tool === 'tasks';
    return [
      ...(inbox
        ? [
            {
              id: `place:${inbox.id}`,
              label: m.list_inbox(),
              icon: null,
              list: inbox,
              on: tasks && p.current === inbox.id,
              due: lateNow(inbox.open),
              view: true,
              run: () => p.onselect(inbox.id),
            },
          ]
        : []),
      ...smart.map((v) => ({
        id: `place:${v.id}`,
        label: v.label,
        icon: v.icon,
        iconClass: VIEW_COLOURS[v.id],
        on: tasks && p.current === v.id,
        due: v.count,
        view: true,
        run: () => p.onselect(v.id),
      })),
    ];
  });
  /** Calendar: its ranges (in View) */
  const rangeItems = $derived.by<Item[]>(() =>
    p.tool !== 'calendar'
      ? []
      : (
          [
            ['schedule', m.calendar_schedule(), ListsIcon],
            ['day', m.calendar_day(), CalendarIcon],
            ['3day', m.calendar_three_days(), CalendarRange],
            ['week', m.calendar_week(), CalendarFold],
            ['month', m.calendar_month(), CalendarDays],
          ] as const
        )
          .map(([r, label, icon]): Item => ({
            id: `range:${r}`,
            label,
            icon,
            on: phoneRange.current === r,
            run: () => (phoneRange.current = r),
          }))
          // Then what shows, as the desktop's View menu has it (vIohy5ee)
          .concat(
            (
              [
                ['completed', m.calendar_show_completed()],
                ['declined', m.calendar_show_declined()],
              ] as const
            ).map(([key, label], i): Item => ({
              id: `show:${key}`,
              label,
              icon: null,
              on: showsDone(key),
              toggle: true,
              apart: i === 0,
              run: () => setShowsDone(key, !showsDone(key)),
            })),
          )
          // Plan mode's hours: a way to their setting
          .concat({
            id: 'plan-hours',
            label: m.calendar_plan_hours_link(),
            icon: Clock,
            apart: true,
            run: () => void openPlanHours(),
          }),
  );
  /**
   * The View sheet's rows (ViewSheet): Calendar's ranges, Habits' views; in Tasks the view's
   * options are above them (ViewCardOptions) and Filter is the one row. Updates and Archive: nothing.
   */
  const viewMenuItems = $derived.by<Item[]>(() => {
    if (p.tool === 'calendar') return rangeItems;
    if (p.tool === 'habits') return viewItems;
    if (p.tool !== 'tasks' || !filter.available) return [];
    return [
      {
        id: 'view-filter',
        label: m.filter_tasks(),
        icon: ListFilter,
        run: () => {
          filter.open();
          setTimeout(() => filter.focus?.(), 200);
        },
      },
    ];
  });
  /** The section at the top of the list when Go to opened: marked, and the sections open on it */
  let here = $state<string | null>(null);
  const sectionItems = $derived<Item[]>(
    p.sections.map((s) => ({
      id: `section:${s.id}`,
      label: s.name || m.untitled(),
      icon: null,
      count: s.count,
      on: s.id === here,
      run: () => jumpTo(s.id),
    })),
  );
  /** The jump menu's rows (JumpMenu): the list's sections, or a smart view's groups */
  const jumpItems = $derived<Item[]>(
    p.sections.length
      ? sectionItems
      : (p.groups ?? []).map((g) => ({
          id: `section:${g.id}`,
          label: g.name,
          icon: null,
          count: g.count,
          run: () => jumpTo(g.id),
        })),
  );
  /** What the jump menu moves between: the sections, or else the groups */
  const jumpable = () => (p.sections.length ? p.sections : (p.groups ?? []));
  /**
   * The places opened last on this device (lists with the Inbox, smart views, saved filters), not
   * the one shown: above the sections
   */
  const recentItems = $derived.by<Item[]>(() => {
    return recentListIds()
      .filter((id) => id !== p.current)
      .flatMap((id): Item[] => {
        const l = p.view.lists.find((x) => x.id === id);
        if (l)
          return [
            {
              id: `recent:${id}`,
              label: l.inbox ? m.list_inbox() : l.name || m.untitled(),
              icon: null,
              list: l,
              view: true,
              run: () => p.onselect(id),
            },
          ];
        const v = smart.find((x) => x.id === id);
        if (v)
          return [
            {
              id: `recent:${id}`,
              label: v.label,
              icon: v.icon,
              iconClass: VIEW_COLOURS[id],
              recent: true,
              view: true,
              run: () => p.onselect(id),
            },
          ];
        const f = id.startsWith('filter:')
          ? p.view.filters.find((x) => `filter:${x.id}` === id)
          : undefined;
        if (f)
          return [
            {
              id: `recent:${id}`,
              label: f.name || m.untitled(),
              icon: null,
              list: { icon: f.icon ?? 'lucide:list-filter', color: null, inbox: false },
              view: true,
              run: () => p.onselect(id),
            },
          ];
        return [];
      })
      .slice(0, RECENT_LISTS);
  });
  $effect(() => {
    if (
      p.view.lists.some((l) => l.id === p.current) ||
      smart.some((v) => v.id === p.current) ||
      (p.current.startsWith('filter:') &&
        p.view.filters.some((f) => `filter:${f.id}` === p.current))
    )
      rememberList(p.current);
  });
  // (Hidden, Go to stays built: its tasks follow when the app is idle, not in every tap.)
  const recentFrom = resting(
    () => ({ view: p.view, open: sel.selectedId, opened: recentTaskIds() }),
    () => p.recentsShown ?? true,
  );
  /**
   * The tasks opened or added last on this device, not the one open: on top of Go to, with their list. Too few yet (a new
   * device): the recently changed ones fill up, as Search shows them.
   */
  const recentTaskItems = $derived.by<Item[]>(() => {
    const { view, open, opened } = recentFrom.current;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const shown = new Set(view.lists.map((l) => l.id));
    const ok = (t: Task | undefined): t is Task =>
      !!t && !t.deletedAt && shown.has(t.listId) && t.id !== open;
    const seen = opened.map((id) => view.tasks.get(id)).filter(ok);
    const tasks =
      seen.length >= RECENT_TASKS
        ? seen
        : [
            ...seen,
            ...recentTasks(view, 2 * RECENT_TASKS).filter((t) => ok(t) && !seen.includes(t)),
          ];
    return tasks.slice(0, RECENT_TASKS).map((t) => {
      const list = view.lists.find((l) => l.id === t.listId);
      return {
        id: `task:${t.id}`,
        label: t.title || m.untitled(),
        icon: null,
        task: t,
        // (Its list, unless it's the one shown.)
        place:
          list && list.id !== p.current
            ? list.inbox
              ? m.list_inbox()
              : list.name || m.untitled()
            : undefined,
        run: () => p.onopentask(t),
      };
    });
  });
  /** In Habits: its views (as the header's view button offers), where a list's sections go */
  const viewItems = $derived<Item[]>(
    p.tool === 'habits'
      ? HABITS_VIEWS.phone.map((v) => ({
          id: `view:${v}`,
          label: habitsViewLabel(v),
          icon: HABITS_VIEW_ICONS[v],
          on: shell.habitsMode === v,
          run: () => shell.setHabitsMode(v),
        }))
      : [],
  );
  /** Search, the nearest to the thumb in Go to */
  const goItems = $derived<Item[]>([
    {
      id: 'search',
      label: m.view_search(),
      icon: Search,
      sheet: true,
      run: () => {
        // The floating search takes the keyboard itself, in this tap.
        if (p.onlift?.()) return;
        // (Within the tap, for the keyboard, except in the app: there the search focuses its field
        // once it has slid in. The sheet rises as the menu goes, its history entry pushed once
        // the menu's is left, else that one stays behind it and Back seems to do nothing.)
        if (!keyboardOnFocus) primeKeyboard();
        void openAfterClose(p.onsearch);
      },
    },
  ]);
  /**
   * The bar's four places (Ovy1Kd6n, iaCy6q3W): one tap opens each, a hold picks another.
   */
  // (One store with Settings › Appearance › Bottom bar: bar-slots.svelte.ts.)
  /** The slot whose place is being picked (its card) */
  let slotPicking = $state(0);
  const slotTarget = (v: string) => (v === 'inbox' ? p.inboxId : v);
  /** A place as a bar slot or a row of the slot's card */
  function slotItem(v: string, id: string, run: () => void): Item | null {
    const target = slotTarget(v);
    if (!target) return null;
    // (The bar's Search, or a tool, may be a place too)
    if (target === SEARCH_SLOT)
      return { id, label: m.view_search(), icon: Search, search: true, run };
    if (isBarTool(target)) {
      const t = barTool(target);
      return {
        id,
        label: t.label,
        icon: t.icon,
        on: p.tool === target,
        view: true,
        badge: target === 'updates' ? p.missed : undefined,
        run,
      };
    }
    const on = p.tool === 'tasks' && p.current === target;
    // (An area may be a place too: its page)
    const area = p.view.lists.find((x) => x.id === target && x.kind === 'area');
    if (area)
      return {
        id,
        label: area.name || m.untitled(),
        icon: area.icon ? null : Layers,
        list: area.icon ? { icon: area.icon, color: null, inbox: false } : undefined,
        on,
        view: true,
        run,
      };
    const l = p.view.lists.find((x) => x.id === target && x.kind !== 'area');
    if (l)
      return {
        id,
        label: l.inbox ? m.list_inbox() : l.name || m.untitled(),
        icon: null,
        list: l,
        listId: l.id,
        on,
        view: true,
        due: lateNow(l.open),
        run,
      };
    const v2 = smart.find((x) => x.id === target);
    if (v2)
      return {
        id,
        label: v2.label,
        icon: v2.icon,
        iconClass: VIEW_COLOURS[v2.id],
        on,
        view: true,
        due: v2.count,
        run,
      };
    const f = target.startsWith('filter:')
      ? p.view.filters.find((x) => `filter:${x.id}` === target)
      : undefined;
    if (f)
      return {
        id,
        label: f.name || m.untitled(),
        icon: null,
        list: { icon: f.icon ?? 'lucide:list-filter', color: null, inbox: false },
        on,
        view: true,
        run,
      };
    return null;
  }
  /**
   * Upcoming reached by tapping Today's slot again: only then the slot shows it.
   * (Plain, not state: written as the slots are worked out; leaving Upcoming works them out again.)
   */
  let cycledToUpcoming = false;
  /** Whether a place's value opens something (the Inbox does, even before it's read) */
  const opens = (v: string) => v === 'inbox' || !!slotItem(v, v, () => {});
  /** What the places open (one gone, its list deleted: a default no other place holds) */
  const placeValues = $derived(places(opens));
  /** The bar's slots */
  const slotItems = $derived<Item[]>(
    Array.from({ length: SLOT_COUNT }, (_, i) => i).flatMap((i) => {
      const id = `bar-slot:${i}`;
      const v = placeValues[i] ?? slotDefault(i);
      const open = (x: string) => () => {
        const t = slotTarget(x);
        if (t) p.onselect(t);
      };
      // Today's slot, tapped again: Upcoming, and the slot shows it; again, Today.
      // Only when it got there that way: reached by sliding (or anything else) the slot stays
      // Today. Leaving Upcoming forgets it.
      if (slotTarget(v) === 'today') {
        const upcoming = p.tool === 'tasks' && p.current === 'upcoming';
        if (!upcoming) cycledToUpcoming = false;
        const run = () => {
          const next = p.tool === 'tasks' && p.current === 'today' ? 'upcoming' : 'today';
          cycledToUpcoming = next === 'upcoming';
          p.onselect(next);
        };
        const cycled = slotItem(upcoming && cycledToUpcoming ? 'upcoming' : 'today', id, run);
        if (cycled) return [cycled];
      }
      const item = slotItem(v, id, open(v)) ?? slotItem(slotDefault(i), id, open(slotDefault(i)));
      if (item) return [item];
      // (The Inbox list isn't read yet at start: the slot stands there already, so the pill doesn't
      // start with Today alone and widen ~100 ms later as the Inbox comes.)
      if (slotDefault(i) === 'inbox')
        return [
          {
            id,
            label: m.list_inbox(),
            icon: null,
            list: { icon: null, color: null, inbox: true },
            on: false,
            view: true,
            run: open('inbox'),
          },
        ];
      return [];
    }),
  );
  /** A slot slid right: the Inbox and the smart views no slot opens */
  const peekItems = $derived.by<Item[]>(() => {
    const taken = placeValues.map(slotTarget);
    return ['inbox', ...smart.map((v) => v.id)].flatMap((v) => {
      if (taken.includes(slotTarget(v))) return [];
      const item = slotItem(v, `peek:${v}`, () => {
        cycledToUpcoming = false;
        const t = slotTarget(v);
        if (t) p.onselect(t);
      });
      return item ? [item] : [];
    });
  });
  /**
   * The place picker: the default views, the saved filters, the
   * tools (Search first), then the areas with their lists a step in, as the sidebar nests them;
   * a hairline between the groups. An area that isn't a place of its own (Personal, Shared with
   * you) is only a heading.
   */
  const slotLayout = (): { value?: string; label?: string; group: string; depth: number }[] => [
    ...['inbox', ...smart.map((v) => v.id)].map((value) => ({ value, group: 'views', depth: 0 })),
    ...p.view.filters.map((f) => ({ value: `filter:${f.id}`, group: 'filters', depth: 0 })),
    ...[SEARCH_SLOT, ...BAR_TOOLS].map((value) => ({ value, group: 'tools', depth: 0 })),
    // (Every area of the user's own is a place, even the only one, whose heading the sidebar
    // hides; a built-in group is a heading only beside others)
    ...sidebarAreas(p.view.lists).flatMap((g, _, groups) => {
      const head =
        g.area?.kind === 'area'
          ? [{ value: g.area.id, group: 'lists', depth: 0 }]
          : groups.length > 1
            ? [{ label: areaName(g), group: 'lists', depth: 0 }]
            : [];
      return [
        ...head,
        ...g.lists.flatMap((x) =>
          x.list.inbox ? [] : [{ value: x.list.id, group: 'lists', depth: head.length }],
        ),
      ];
    }),
  ];
  /** The slot's card: every place it can open, grouped (slotLayout); the one it opens lit */
  const slotPickItems = $derived.by<Item[]>(() => {
    const now = slotTarget(placeValues[slotPicking] ?? slotDefault(slotPicking));
    const pick = (v: string) => () => setSlot(slotPicking, v, opens);
    return slotLayout().flatMap(({ value, label, group, depth }, n): Item[] => {
      if (!value)
        return [
          { id: `slot-head:${n}`, label: label ?? '', icon: null, heading: true, group, run() {} },
        ];
      const item = slotItem(value, `slot-pick:${value}`, pick(value));
      return item
        ? [{ ...item, view: false, search: false, on: slotTarget(value) === now, group, depth }]
        : [];
    });
  });
  /** Settings › Appearance › Bottom bar: the picker's rows, as the hold's card has them */
  const slotChoices = $derived.by(() =>
    slotLayout().flatMap(({ value, label, group, depth }, n) => {
      if (!value)
        return [{ value: `heading:${n}`, label: label ?? '', group, depth, heading: true }];
      const item = slotItem(value, value, () => {});
      return item ? [{ value, label: item.label, group, depth, heading: false }] : [];
    }),
  );
  /**
   * Browse's row (browse-row.svelte.ts): five cells over the pill's buttons, the tools the pill
   * lacks and favourites. A tap opens a cell's place (a grey one, its picker); held, its picker.
   */
  let cellPicking = $state(0);
  const rowValues = $derived(rowOf(browseRow.current, placeValues, opens));
  /** Shows Browse's card or the cell picker's in the open card (set by MobileNavMenu) */
  let showCard: (which: 'cell' | 'places') => void = () => {};
  const cellItems = $derived<Item[]>(
    rowValues.map((v, i) => {
      const id = `cell:${i}`;
      const pick = () => {
        cellPicking = i;
        showCard('cell');
      };
      const grey: Item = {
        id,
        label: m.browse_cell_add(),
        icon: Plus,
        empty: true,
        back: true,
        run: pick,
      };
      if (!v) return grey;
      // (Search as Go to's: its sheet, the keyboard within the tap)
      if (v === SEARCH_SLOT) return { ...goItems[0]!, id };
      return (
        slotItem(v, id, () => {
          const t = slotTarget(v);
          if (t) p.onselect(t);
        }) ?? grey
      );
    }),
  );
  /**
   * Cell `i` set to `value` (null: grey); swaps with a cell that holds it. Only the cells that
   * changed are stored: a favourite hidden under a tool or by the bar stays for later.
   */
  function setCell(i: number, value: string | null) {
    browseRow.current = toStore(browseRow.current, rowValues, withCell(rowValues, i, value));
  }
  /**
   * The cell's picker: grey first (not for a tool: it can't go), then every place a pill slot can
   * open (slotLayout). What the pill opens can't be picked; a tool can only swap with another
   * cell's place while no cell is grey.
   */
  const cellPickItems = $derived.by<Item[]>(() => {
    const now = rowValues[cellPicking] ?? null;
    const choose = (v: string | null) => () => {
      setCell(cellPicking, v);
      showCard('places');
    };
    const grey: Item[] = canSet(rowValues, cellPicking, null)
      ? [
          {
            id: 'cell-pick:',
            label: m.browse_cell_none(),
            icon: X,
            on: now === null,
            back: true,
            group: 'none',
            run: choose(null),
          },
        ]
      : [];
    return [
      ...grey,
      ...slotLayout().flatMap(({ value, label, group, depth }, n): Item[] => {
        if (!value)
          return [
            {
              id: `cell-head:${n}`,
              label: label ?? '',
              icon: null,
              heading: true,
              group,
              run() {},
            },
          ];
        const item = slotItem(value, `cell-pick:${value}`, choose(value));
        if (!item) return [];
        const inPill = placeValues.map(slotTarget).includes(slotTarget(value));
        const off = inPill || !canSet(rowValues, cellPicking, value);
        return [
          {
            ...item,
            view: false,
            search: false,
            sheet: false,
            on: value === now,
            back: true,
            off,
            place: inPill ? m.browse_cell_in_pill() : undefined,
            group,
            depth,
          },
        ];
      }),
    ];
  });
  /** A list or saved filter in Places */
  const listItem = (id: string): Item | undefined =>
    p.view.lists.some((l) => l.id === id) ||
    (id.startsWith('filter:') && p.view.filters.some((f) => `filter:${f.id}` === id))
      ? { id: `list:${id}`, label: '', icon: null, view: true, run: () => p.onselect(id) }
      : undefined;
  const itemById = (id: string) =>
    (id.startsWith('list:') ? listItem(id.slice(5)) : undefined) ??
    [
      ...slotItems,
      ...slotPickItems,
      ...cellItems,
      ...cellPickItems,
      ...toolItems,
      ...placeItems,
      ...recentTaskItems,
      ...recentItems,
      ...sectionItems,
      ...goItems,
      ...viewMenuItems,
      settingsItem,
      accountItem,
    ].find((i) => i.id === id);

  /** Scrolls the list to a section: its heading at the top, under what sticks there (a board: its column). */
  function jumpTo(id: string) {
    tips.learned('go-sections');
    const key = CSS.escape(id);
    const heading = document.querySelector<HTMLElement>(
      `main :is([data-section-id="${key}"], [data-jump-id="${key}"])`,
    );
    if (!heading) return;
    const behavior = reducedMotion() ? 'instant' : 'smooth';
    const column = heading.closest<HTMLElement>('[data-board-column]');
    if (column) {
      column.scrollIntoView({ inline: 'start', block: 'nearest', behavior });
      return;
    }
    const list = heading.closest<HTMLElement>('.overflow-y-auto');
    if (!list) return;
    // Its part of the list: the heading sticks, so it isn't always where its part starts. (A
    // smart view's group: the mark right above its heading, TaskGroups.)
    const part = partOf(heading);
    const top = () =>
      list.scrollTop +
      part.getBoundingClientRect().top -
      list.getBoundingClientRect().top -
      viewInset(list) -
      (list.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0);
    // Past the rows built so far (right after the list opened): all of them first (7wryKdl6).
    data.rowsTo(list, top());
    // The last ones can't come all the way up: the list ends first.
    const end = () => Math.max(0, Math.min(top(), list.scrollHeight - list.clientHeight));
    const to = { id, list, top: end() };
    jumped = to;
    // Our glide, measured again on every frame: the rows on the way grow from their placeholder's
    // height as they come near (content-visibility), and a target taken at the start stopped
    // short of the section by all they grew (8qlEJrtB).
    void glideScroll(list, () => ({ top: top() })).then(() => {
      if (jumped === to) to.top = list.scrollTop;
    });
  }
  /** Where a section's part of the list starts: a group's mark is its own (TaskGroups) */
  const partOf = (h: HTMLElement) => (h.hasAttribute('data-jump-id') ? h : (h.parentElement ?? h));
  /** The section last jumped to, and where its list stopped: it's the one at the top while the list stays there */
  let jumped: { id: string; list: HTMLElement; top: number } | null = null;
  /** The section whose part of the list is at its top (the first, above them all) */
  function sectionAtTop(): string | null {
    if (
      jumped?.list.isConnected &&
      Math.abs(jumped.list.scrollTop - jumped.top) < 4 &&
      jumpable().some((s) => s.id === jumped!.id)
    )
      return jumped.id;
    let at: string | null = null;
    for (const h of document.querySelectorAll<HTMLElement>(
      'main :is([data-section-id], [data-jump-id])',
    )) {
      // A board: the column at the left edge.
      const column = h.closest<HTMLElement>('[data-board-column]');
      if (column) {
        const board = column.closest('.overflow-x-auto')?.getBoundingClientRect();
        if (board && column.getBoundingClientRect().left > board.left + 24) break;
        at = h.dataset.sectionId ?? h.dataset.jumpId ?? at;
        continue;
      }
      const list = h.closest('.overflow-y-auto');
      if (!list) continue;
      const stuck = list.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0;
      const part = partOf(h);
      const view = list.getBoundingClientRect().top + viewInset(list);
      if (part.getBoundingClientRect().top > view + stuck + 8) break;
      at = h.dataset.sectionId ?? h.dataset.jumpId ?? at;
    }
    return at ?? jumpable()[0]?.id ?? null;
  }

  // The same rows as the sidebar's, in its order and with its numbers and pies (lib/nav).
  const smart = $derived(smartViews(p.view, app.me?.id ?? null, p.current, app.isMember));
  const inbox = $derived(p.view.lists.find((l) => l.id === p.inboxId) ?? null);

  return {
    get slotItems() {
      return slotItems;
    },
    get peekItems() {
      return peekItems;
    },
    get slotPickItems() {
      return slotPickItems;
    },
    get slotChoices() {
      return slotChoices;
    },
    /** What each place opens (bar-slots.svelte.ts `places`) */
    get placeValues() {
      return placeValues;
    },
    /** Points place `i` at `value`, swapping with a place that holds it */
    setPlace(i: number, value: string) {
      setSlot(i, value, opens);
    },
    /** What each of Browse's row cells opens (null: grey) */
    get rowValues() {
      return rowValues;
    },
    get cellItems() {
      return cellItems;
    },
    get cellPickItems() {
      return cellPickItems;
    },
    get cellPicking() {
      return cellPicking;
    },
    set cellPicking(i) {
      cellPicking = i;
    },
    /** Shows Browse's card or the cell picker's (MobileNavMenu sets it: it has the menu) */
    set showCard(run: (which: 'cell' | 'places') => void) {
      showCard = run;
    },
    get slotPicking() {
      return slotPicking;
    },
    set slotPicking(i) {
      slotPicking = i;
    },
    get toolItems() {
      return toolItems;
    },
    get placeItems() {
      return placeItems;
    },
    get here() {
      return here;
    },
    set here(id) {
      here = id;
    },
    get sectionItems() {
      return sectionItems;
    },
    get jumpItems() {
      return jumpItems;
    },
    get recentItems() {
      return recentItems;
    },
    get recentTaskItems() {
      return recentTaskItems;
    },
    get goItems() {
      return goItems;
    },
    get viewMenuItems() {
      return viewMenuItems;
    },
    itemById,
    sectionAtTop,
  };
}

export type NavItems = ReturnType<typeof navItems>;
