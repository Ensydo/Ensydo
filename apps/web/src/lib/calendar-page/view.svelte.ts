/* eslint-disable svelte/prefer-svelte-reactivity -- its Dates are made to be read (formatted, compared) and its Set anew in a derived, never changed; in CalendarPage.svelte the rule didn't look at them */
import { tick, untrack } from 'svelte';
import { CalendarLayers, showsDone } from '#lib/calendar-layers.svelte.js';
import {
  bookedMinutes,
  freeGaps,
  minutesInDay,
  rangeDays,
  shiftAnchor,
  taskBlock,
  type CalendarRange,
  type PhoneRange,
  type Span,
} from '#lib/calendar-layout.js';
import {
  calendarColumn,
  calendarView,
  calendarPlan,
  deskZoom,
  phoneRange,
  phoneZoom,
  ZOOM_MAX,
} from '#lib/calendar-range.svelte.js';
import { calendarHistory } from './history.svelte.js';
import { CalendarRangeChoice } from '#lib/calendar-range-choice.svelte.js';
import { repeatsAhead } from '#lib/calendar-repeats.js';
import { TINT_HOVER } from '#lib/calendars.js';
import { colorVars, solidClass } from '#lib/colors.js';
import { app } from '#lib/app.svelte.js';
import { planWindow } from '#lib/calendar-page/plan-hours.js';
import { priority } from '#lib/priority.js';
import { cn } from '#lib/utils.js';
import { addDays, dayLabel, daysSpan, localDate } from '#lib/dates.js';
import { formatTime, hour12, weekStartsOn } from '#lib/format.svelte.js';
import { intlLocale, m } from '#lib/i18n.js';
import { startCutoff } from '#lib/storage.js';
import type { Task } from '#lib/tasks.js';
import type { CalendarEvent } from '#lib/workspace/calendars.svelte.js';
import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
import type { Snippet } from 'svelte';

export type Timed =
  | {
      kind: 'task';
      key: string;
      task: Task;
      start: number;
      end: number;
      /** A time but no duration: a thin chip at its time, no length (taskBlock) */
      point: boolean;
      room?: number;
    }
  | { kind: 'event'; key: string; event: CalendarEvent; start: number; end: number };
export type Untimed =
  | { kind: 'task'; key: string; task: Task }
  | { kind: 'deadline'; key: string; task: Task }
  | { kind: 'ghost'; key: string; task: Task };
/** A bar across days: an event's, or a task's that starts on one day and is due on a later one */
export type EventSpan = Span &
  ({ event: CalendarEvent; task?: undefined } | { task: Task; event?: undefined });

/** The pieces CalendarPage draws and its parts render (its top-level snippets) */
export type Bits = {
  habitDots: Snippet<[string]>;
  untimedChip: Snippet<[Untimed, ('sm' | 'md')?]>;
  dropGhost: Snippet<[string, string?]>;
  newGhost: Snippet;
  plusGhost: Snippet;
  spanBar: Snippet<[EventSpan, string, boolean, boolean, string]>;
};

export type CalendarPage = ReturnType<typeof calendarPage>;
/** The desktop's ranges (its View menu) */
export type DeskRange = 'day' | 'week' | 'month' | '4day' | 'schedule';

/**
 * The calendar's page (CalendarPage): the range and its days, what's shown on them (tasks, events,
 * habits), the header, the keys, the time grid's scroll position. Made first: its effects ran
 * first in the component. `newTask` is calendarPlacing's (T opens a new task).
 */
export function calendarPage(
  newTask: (day: string, start: number | null, duration: number | null) => void,
  /** A task or a new one is being dragged: Escape is its (it lets go) */
  dragging: () => boolean = () => false,
) {
  const ws = getWorkspace();
  const { data, nav, shell, sel, act, addBar, model, calendars, habits: habitUi } = ws;
  const layers = new CalendarLayers(ws);
  const today = $derived(nav.today);
  const phone = $derived(shell.phone);
  const plan = calendarPlan;

  // The range picked last on this device, Month on the first start (vIohy5ee); going into a day
  // shows Day for this visit only (3unLT5wV)
  const rangePref = new CalendarRangeChoice<DeskRange>(
    'ensydo:calendar-range',
    ['day', 'week', 'month', '4day', 'schedule'],
    'month',
  );
  phoneRange.reset();
  const range = $derived<CalendarRange | 'schedule'>(
    phone ? phoneRange.current : rangePref.current,
  );
  let anchor = $state(nav.today);
  /** Phones' month: the day whose agenda shows below it */
  let picked = $state(nav.today);
  /** How many days Schedule lists from its anchor */
  const SCHEDULE_DAYS = 14;

  /** The days a range shows from an anchor */
  const daysFor = (a: string) =>
    range === 'schedule'
      ? Array.from({ length: SCHEDULE_DAYS }, (_, i) => addDays(a, i))
      : rangeDays(a, range, weekStartsOn());
  const days = $derived(daysFor(anchor));
  /**
   * Where a slide to another page is going (CalendarPager), while it moves: the title and the
   * column's small month show it at once, not once the slide has ended (vIohy5ee).
   */
  let going = $state<string | null>(null);
  const headDays = $derived(going ? daysFor(going) : days);
  /**
   * Phones: the anchors of the pages beside this one while a swipe or a slide to a date shows
   * them (CalendarPager); their days are read in too. Empty at rest.
   */
  let extra = $state<string[]>([]);
  const allDays = $derived(
    extra.length ? [...new Set([...days, ...extra.flatMap(daysFor)])].sort() : days,
  );
  /** The anchor of the page `by` pages away */
  const neighbour = (by: -1 | 1) =>
    range === 'schedule'
      ? addDays(anchor, by * 7)
      : shiftAnchor(phone && range === 'month' ? picked : anchor, range, by);
  // Days from before the cold cutoff show tasks completed then: read those in (data.svelte.ts).
  $effect(() => {
    if (days[0] && days[0] < startCutoff.slice(0, 10) && !data.coldAll)
      untrack(() => void data.loadCold('', 'calendar'));
  });
  const first = $derived(days[0]!);
  const end = $derived(addDays(days.at(-1)!, 1));
  /** What's read in: the pages beside this one too, while they show */
  const loadFirst = $derived(allDays[0]!);
  const loadEnd = $derived(addDays(allDays.at(-1)!, 1));

  /** Px per hour in the time grid: as pinched on this device, down to all 24 hours on screen */
  const zoom = $derived(phone ? phoneZoom : deskZoom);
  /** The hours' scroller's height (CalendarTimeGrid) */
  let gridH = $state(0);
  const minHour = $derived(gridH ? gridH / 24 : 12);
  const HOUR = $derived(Math.min(ZOOM_MAX, Math.max(minHour, zoom.current)));
  const zoomTo = (px: number) =>
    (zoom.current = Math.min(ZOOM_MAX, Math.max(minHour, Math.round(px * 10) / 10)));
  /** Zoomed far out, every second or third hour has its line and label */
  const hourStep = $derived(HOUR < 18 ? 3 : HOUR < 30 ? 2 : 1);
  /** The hour lines' labels, 0:00 to 24:00: the day's start and end named too (vIohy5ee) */
  const HOURS = $derived(Array.from({ length: 25 }, (_, i) => i).filter((h) => h % hourStep === 0));

  // ---- Colours: a task in its list's, an event in its calendar's (vIohy5ee) ----

  const listColors = $derived(new Map(data.view.lists.map((l) => [l.id, l.color ?? null])));
  /** A task's list colour, or null for a list without one */
  const colorOf = (t: Task) => listColors.get(t.listId) ?? null;
  /** A task's strong fill with readable text (as an event's): its list's colour, else neutral grey
   *  (not the page's colour: it read as an empty slot) */
  const taskTint = (t: Task) => `${solidClass(colorOf(t))} ${TINT_HOVER}`;
  /**
   * A task's checkbox: its outline in its priority's colour (as the lists' rows have it), its fill
   * in its list's, soft, then solid once ticked (vIohy5ee). On its colour's fill (`taskTint`; not
   * the desktop month's rows): drawn in the fill's text colour.
   */
  const taskCheck = (t: Task, onFill = true) => {
    const vars = colorVars(colorOf(t));
    return cn(
      'rounded-tick border-0 inset-ring-[1.5px] inset-ring-foreground/30 data-checked:inset-ring-transparent',
      t.priority && !t.completedAt && priority(t.priority).border,
      vars && onFill
        ? `${vars} inset-ring-tint-on-solid/75 bg-transparent dark:bg-transparent data-checked:bg-tint-on-solid dark:data-checked:bg-tint-on-solid data-checked:text-tint-solid`
        : onFill
          ? 'inset-ring-white/75 bg-transparent dark:bg-transparent data-checked:bg-white dark:data-checked:bg-white data-checked:text-neutral-solid'
          : vars
            ? `${vars} bg-tint/25 dark:bg-tint/25 data-checked:bg-tint dark:data-checked:bg-tint data-checked:text-white`
            : 'bg-transparent dark:bg-transparent',
    );
  };
  const hourLabel = (h: number) =>
    hour12()
      ? new Date(2026, 0, 1, h).toLocaleTimeString(intlLocale(), { hour: 'numeric', hour12: true })
      : formatTime(h, 0);
  const timeOf = (min: number) => formatTime(Math.floor(min / 60) % 24, min % 60);
  const span = (b: { start: number; end: number }) => `${timeOf(b.start)}–${timeOf(b.end)}`;
  const hoursText = (min: number) =>
    min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;

  // ---- What's shown ----

  const shownTask = (t: Task) => t.kind === 'task' && layers.shown(`list:${t.listId}`);
  // The lists' tasks, as Today and Upcoming read them: none of a list in the trash or the
  // archive (not in the layers, so they couldn't be hidden), none in the trash.
  // Show completed off: only what's still to do (the View menu, vIohy5ee)
  const all = $derived(
    data.view.lists
      .flatMap((l) => (showsDone('completed') ? [...l.open, ...l.done] : l.open))
      .filter(shownTask),
  );
  /** An event the user declined (ATTENDEE;PARTSTAT=DECLINED with one of their addresses) */
  const declined = (e: CalendarEvent) => calendars.declined(e, e.calendar);
  // Show declined off: those leave the calendar
  const events = $derived(
    calendars.between(loadFirst, loadEnd).filter((e) => showsDone('declined') || !declined(e)),
  );
  const habitsShown = $derived(layers.habits.filter((h) => layers.shown(`habit:${h.id}`)));

  const DAY_MS = 24 * 60 * 60 * 1000;
  /** A task over several days: a start day (no time) and a length of more than a day (vIohy5ee) */
  const multiDay = (t: Task) =>
    !!t.start && !t.start.time && (t.duration ?? 0) > 24 * 60 && !t.repeat;
  /** All-day events, timed ones of a day or more, and tasks over several days: bars across the
   *  days they cover */
  const spans = $derived([
    ...all.filter(multiDay).map<EventSpan>((t) => ({
      key: `span:${t.id}`,
      from: t.start!.date,
      to: addDays(t.start!.date, Math.ceil(t.duration! / (24 * 60))),
      task: t,
    })),
    ...events.flatMap<EventSpan>((e) => {
      if (e.allDay) return [{ key: e.key, from: e.start as string, to: e.end as string, event: e }];
      const s = e.start as number;
      const t = e.end as number;
      if (t - s < DAY_MS) return [];
      return [
        {
          key: e.key,
          from: localDate(new Date(s)),
          to: addDays(localDate(new Date(t - 1)), 1),
          event: e,
        },
      ];
    }),
  ]);
  const spanKeys = $derived(new Set(spans.map((s) => s.key)));

  /** Per day: the timed blocks and the untimed row (deadlines, tasks, repeats ahead) */
  const byDay = $derived.by(() => {
    const out = new Map<string, { timed: Timed[]; untimed: Untimed[] }>();
    for (const day of allDays) out.set(day, { timed: [], untimed: [] });
    const untimed: Untimed[] = [];
    for (const t of all) {
      // (Over several days: a bar, not a chip on its first day; its deadline still shows.)
      if (!multiDay(t) && t.start && t.start.date >= loadFirst && t.start.date < loadEnd) {
        const slot = out.get(t.start.date);
        if (slot && t.start.time)
          slot.timed.push({
            kind: 'task',
            key: t.id,
            task: t,
            ...taskBlock(t.start.time, t.duration),
          });
        else if (slot) untimed.push({ kind: 'task', key: t.id, task: t });
      }
      if (
        layers.shown('deadlines') &&
        t.deadline &&
        !t.completedAt &&
        t.deadline.date >= loadFirst &&
        t.deadline.date < loadEnd
      )
        out.get(t.deadline.date)?.untimed.push({ kind: 'deadline', key: `dl:${t.id}`, task: t });
      if (t.repeat && t.start && !t.completedAt)
        for (const d of repeatsAhead(t.start.date, t.repeat, loadFirst, loadEnd))
          out.get(d)?.untimed.push({ kind: 'ghost', key: `rep:${t.id}:${d}`, task: t });
    }
    for (const u of untimed) out.get((u.task.start as { date: string }).date)!.untimed.push(u);
    const rank = (u: Untimed) =>
      u.kind === 'deadline' ? 0 : u.kind === 'ghost' ? 3 : u.task.completedAt ? 2 : 1;
    for (const day of allDays) {
      const slot = out.get(day)!;
      const dayEnd = addDays(day, 1);
      const from = new Date(`${day}T00:00`).getTime();
      const to = new Date(`${dayEnd}T00:00`).getTime();
      for (const e of events) {
        if (e.allDay || spanKeys.has(e.key)) continue;
        if ((e.start as number) >= to || (e.end as number) <= from) continue;
        slot.timed.push({
          kind: 'event',
          key: e.key,
          event: e,
          start: minutesInDay(e.start as number, day),
          end: Math.max(
            minutesInDay(e.end as number, day),
            minutesInDay(e.start as number, day) + 15,
          ),
        });
      }
      slot.untimed.sort((a, b) => rank(a) - rank(b) || b.task.priority - a.task.priority);
    }
    return out;
  });

  /** What books a day's time: its timed events and tasks, but no event marked free (TRANSP) */
  const booking = (day: string) =>
    (byDay.get(day)?.timed ?? []).filter((t) => t.kind !== 'event' || !t.event.free);
  /** Minutes booked on a day by timed events and tasks (Plan mode) */
  const bookedOn = (day: string) => bookedMinutes(booking(day));
  /** Free stretches of a day within its planning hours, from now today (Plan mode) */
  function gapsOn(day: string) {
    if (day < today) return [];
    // The day's planning hours (settings › Calendars; 8:00–21:00 unless set), none on a day off
    const hours = planWindow(app.synced.planHours.current, day);
    if (!hours) return [];
    const from = day === today ? Math.max(hours.from, Math.ceil(nowMin / 30) * 30) : hours.from;
    return freeGaps(booking(day), from, hours.to);
  }
  // ---- Header ----

  const title = $derived.by(() => {
    const at = going ?? anchor;
    if (range === 'day' && !phone)
      return new Date(`${at}T12:00`).toLocaleDateString(intlLocale(), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    // Days are named by themselves, on every app (D6HAZ4RF)
    if (range === 'day') return daysSpan(at, at);
    if (range === '3day' || range === '4day' || range === 'week')
      return daysSpan(headDays[0]!, headDays.at(-1)!);
    // (Schedule is a list from its day on: the month it begins in)
    const mid = range === 'month' ? `${(going ?? (phone ? picked : anchor)).slice(0, 7)}-15` : at;
    return new Date(`${mid}T12:00`).toLocaleDateString(intlLocale(), {
      month: 'long',
      ...(phone ? {} : { year: 'numeric' }),
    });
  });
  // The keys Google Calendar has for them (vIohy5ee): D W M X A and 1 to 5
  const ranges: { value: DeskRange; label: () => string; keys: string[] }[] = [
    // From the fewest days to the most, Schedule first (the toolbar's switcher's order)
    { value: 'schedule', label: m.calendar_schedule, keys: ['A', '5'] },
    { value: 'day', label: m.calendar_day, keys: ['D', '1'] },
    { value: '4day', label: m.calendar_four_days, keys: ['X', '4'] },
    { value: 'week', label: m.calendar_week, keys: ['W', '2'] },
    { value: 'month', label: m.calendar_month, keys: ['M', '3'] },
  ];
  const phoneRanges: { value: PhoneRange; label: () => string }[] = [
    { value: 'schedule', label: m.calendar_schedule },
    { value: 'day', label: m.calendar_day },
    { value: '3day', label: m.calendar_three_days },
    { value: 'week', label: m.calendar_week },
    { value: 'month', label: m.calendar_month },
  ];
  /** Whether today is among the days shown (Today fades then) */
  const showsToday = $derived(
    range === 'month'
      ? (phone ? picked : anchor).slice(0, 7) === today.slice(0, 7)
      : days.includes(today),
  );
  /**
   * Phones: the pager (CalendarPager) slides to a date from its side; without it (Schedule,
   * desktop) the date is just set.
   */
  let slider: ((to: string) => boolean) | null = null;
  function goTo(day: string) {
    if (slider?.(day)) return;
    anchor = day;
    picked = day;
  }

  /** Earlier or later (← →, the arrows): the page slides there (CalendarPager) */
  function go(by: -1 | 1) {
    if (range !== 'schedule' && slider?.(neighbour(by))) return;
    if (range === 'schedule') anchor = addDays(anchor, by * 7);
    else if (range === 'month' && phone) {
      picked = shiftAnchor(picked, 'month', by);
      anchor = picked;
    } else anchor = shiftAnchor(anchor, range, by);
  }
  function goToday() {
    goTo(today);
  }
  /** A day picked in the small month (or a month in the phones' strip) */
  function jump(day: string) {
    goTo(day);
    monthOpen = false;
    phoneMenu = false;
    if (phone && range === 'schedule') phoneRange.show('day');
  }
  // Back and Forward go through the ranges chosen, at the days they showed.
  calendarHistory(
    () => ({ range, anchor, picked }),
    (s) => {
      if (
        phone &&
        (s.range === 'schedule' ||
          s.range === 'day' ||
          s.range === '3day' ||
          s.range === 'week' ||
          s.range === 'month')
      )
        phoneRange.show(s.range);
      else if (
        !phone &&
        (s.range === 'day' ||
          s.range === 'week' ||
          s.range === 'month' ||
          s.range === '4day' ||
          s.range === 'schedule')
      )
        rangePref.show(s.range);
      anchor = s.anchor;
      picked = s.picked;
    },
    () => phone,
  );
  let monthOpen = $state(false);
  let layersOpen = $state(false);
  /** Desktop: the calendar's sidebar is out, with the small month and what shows */
  const sidebarOut = $derived(!phone && shell.mdUp && calendarColumn.current);
  // The column (CalendarSidebar) shows where the calendar is and goes to the day picked there.
  $effect(() => {
    calendarView.anchor = going ?? anchor;
    calendarView.from = range === 'month' ? null : going ? headDays[0]! : first;
    calendarView.to = range === 'month' ? null : going ? addDays(headDays.at(-1)!, 1) : end;
  });
  /** A new task on the day shown (today if it's among the days), at no time yet: T, the column's New task */
  const addOnDay = () => newTask(days.includes(today) ? today : first, null, null);
  // Desktop: an event opened from search (Calendars.open): its day, where its popover opens
  // (An event the day doesn't show, under a month day's "more": nothing opens, and it doesn't
  // open some later time either)
  $effect(() => {
    const r = calendars.reveal;
    if (!r || phone) return;
    untrack(() => jump(r.day));
    const timer = setTimeout(() => {
      if (calendars.reveal === r) calendars.reveal = null;
    }, 1000);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    calendarView.jump = jump;
    calendarView.add = addOnDay;
    return () => {
      calendarView.jump = null;
      calendarView.add = null;
    };
  });
  /** L: what shows, in the column if it's out (its first box gets the focus), else a popover */
  function showLayers() {
    const box = document.querySelector<HTMLElement>(
      '[data-testid=calendar-sidebar] [data-testid=calendar-layer]',
    );
    if (sidebarOut && box) box.focus();
    else layersOpen = !layersOpen;
  }
  /** Phones: the month name's menu (range, small month, Plan) */
  let phoneMenu = $state(false);
  let layersSheet = $state(false);

  // ---- Keys (desktop): D W M X A (1 to 5) the range, ← → (J K) earlier/later, L what's shown, P Plan ----

  const typing = (t: EventTarget | null) =>
    !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable=true]');
  const overlay = () =>
    !!document.querySelector(
      // (A popover too: To schedule's filters, whose Escape is its own.)
      '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-slot=popover-content]:not([data-closed])',
    );
  function onkey(e: KeyboardEvent) {
    if (phone || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (typing(e.target) || overlay() || sel.selected) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // Escape leaves Plan mode (what's open over it, a task, a drag, the panel's search, first).
    if (k === 'Escape') {
      if (!plan.on || dragging()) return;
      e.preventDefault();
      e.stopPropagation();
      plan.on = false;
      return;
    }
    const run: Record<string, () => void> = {
      d: () => (rangePref.current = 'day'),
      w: () => (rangePref.current = 'week'),
      m: () => (rangePref.current = 'month'),
      x: () => (rangePref.current = '4day'),
      a: () => (rangePref.current = 'schedule'),
      '1': () => (rangePref.current = 'day'),
      '2': () => (rangePref.current = 'week'),
      '3': () => (rangePref.current = 'month'),
      '4': () => (rangePref.current = '4day'),
      '5': () => (rangePref.current = 'schedule'),
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      j: () => go(1),
      k: () => go(-1),
      l: showLayers,
      t: addOnDay,
      p: () => (plan.on = !plan.on),
    };
    if (e.shiftKey || !run[k]) return;
    e.preventDefault();
    e.stopPropagation();
    run[k]();
  }
  // Before WindowShortcuts (bubbling, on window): the calendar's letters win while it shows.
  $effect(() => {
    window.addEventListener('keydown', onkey, true);
    return () => window.removeEventListener('keydown', onkey, true);
  });

  // ---- The time grid's scroll position ----

  let scroller = $state<HTMLElement | null>(null);
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  const nowMin = $derived(minutesInDay(now, today));
  $effect(() => {
    // On opening a range: an hour and a half before now in today's days, else 7:00. Paging on
    // (a swipe, ← →) keeps the hours where they are.
    const el = scroller;
    void range;
    if (!el) return;
    untrack(() => {
      const hasToday = days.includes(today);
      const at = hasToday ? nowMin / 60 - 1.5 : 7;
      void tick().then(() => (el.scrollTop = Math.max(0, at * HOUR)));
    });
  });
  /** A block's least height: a line of text, less zoomed far out (they'd pile up) */
  const minBlock = $derived(HOUR >= 36 ? 18 : 12);
  /** CSS for a block in a day column */
  const blockStyle = (start: number, endMin: number, column: number, columns: number) =>
    `top:${(start / 60) * HOUR}px;height:${Math.max(((endMin - start) / 60) * HOUR, minBlock) - 2}px;` +
    `left:calc(${(column / columns) * 100}% + 2px);width:calc(${100 / columns}% - 4px);`;
  /** Whether a block is tall enough for its time under the title: two text-xs lines and its
   *  padding. A shorter one shows only the title, never a time line cut in half (dfMSfqUd). */
  const TWO_LINES = 38;
  const roomForTime = (start: number, endMin: number) =>
    Math.max(((endMin - start) / 60) * HOUR, 18) - 2 >= TWO_LINES;
  /** A block too short for a line of text and its padding (15 min at the usual zoom) */
  const short = (start: number, endMin: number) => ((endMin - start) / 60) * HOUR < 22;
  /** A point's chip (a task at a time, no duration): one line from its time, kept in the day */
  const POINT_H = 18;
  const pointStyle = (start: number, column: number, columns: number) =>
    `top:${Math.min((start / 60) * HOUR, 24 * HOUR - POINT_H)}px;height:${POINT_H}px;` +
    `left:calc(${(column / columns) * 100}% + 2px);width:calc(${100 / columns}% - 4px);`;

  /** Phones' month: the weeks' rows' height together (how many chips a day has room for) */
  let monthRows = $state(0);
  /** Desktop: the month's weeks' height, for how many lines fit in a day */
  let deskMonthRows = $state(0);

  /** The untimed row's items per day before "+n" */
  let expanded = $state(false);
  const cap = $derived(expanded ? 99 : days.length === 1 ? 6 : 2);

  /** Phones' agenda: a day's rows by time, untimed and all-day ones first */
  function agendaOf(day: string) {
    const slot = byDay.get(day) ?? { timed: [], untimed: [] };
    type Row =
      | { at: number; kind: 'span'; key: string; span: EventSpan }
      | { at: number; kind: 'untimed'; key: string; item: Untimed }
      | { at: number; kind: 'timed'; key: string; item: Timed }
      | { at: number; kind: 'gap'; key: string; start: number; end: number };
    const rows: Row[] = [
      ...spans
        .filter((s) => s.from <= day && s.to > day)
        .map((s) => ({ at: -2, kind: 'span' as const, key: s.key, span: s })),
      ...slot.untimed.map((u) => ({ at: -1, kind: 'untimed' as const, key: u.key, item: u })),
      ...slot.timed.map((t) => ({ at: t.start, kind: 'timed' as const, key: t.key, item: t })),
    ];
    if (plan.on && day < addDays(today, 3))
      for (const g of gapsOn(day))
        rows.push({ at: g.start, kind: 'gap', key: `gap:${g.start}`, start: g.start, end: g.end });
    return rows.sort((a, b) => a.at - b.at || Number(b.kind === 'gap') - Number(a.kind === 'gap'));
  }
  const dayHeading = (day: string) =>
    `${dayLabel(day, today)}${
      // Today and Tomorrow too (JzEIUm07: planning a week out wants the date)
      day >= addDays(today, -1) && day < addDays(today, 7)
        ? ` · ${new Date(`${day}T12:00`).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' })}`
        : ''
    }`;
  return {
    data,
    get today() {
      return today;
    },
    addBar,
    get HOUR() {
      return HOUR;
    },
    get minHour() {
      return minHour;
    },
    zoomTo,
    get gridH() {
      return gridH;
    },
    set gridH(v) {
      gridH = v;
    },
    get extra() {
      return extra;
    },
    set extra(v) {
      extra = v;
    },
    daysFor,
    neighbour,
    declined,
    get showsToday() {
      return showsToday;
    },
    set slider(v: ((to: string) => boolean) | null) {
      slider = v;
    },
    get phone() {
      return phone;
    },
    shell,
    act,
    get range() {
      return range;
    },
    sel,
    plan,
    get habitsShown() {
      return habitsShown;
    },
    habitUi,
    get sidebarOut() {
      return sidebarOut;
    },
    get title() {
      return title;
    },
    get monthOpen() {
      return monthOpen;
    },
    set monthOpen(v) {
      monthOpen = v;
    },
    get anchor() {
      return anchor;
    },
    get going() {
      return going;
    },
    set going(v) {
      going = v;
    },
    set anchor(v) {
      anchor = v;
    },
    get first() {
      return first;
    },
    get end() {
      return end;
    },
    jump,
    go,
    goToday,
    ranges,
    rangePref,
    get layersOpen() {
      return layersOpen;
    },
    set layersOpen(v) {
      layersOpen = v;
    },
    layers,
    hoursText,
    model,
    get days() {
      return days;
    },
    get spans() {
      return spans;
    },
    bookedOn,
    get byDay() {
      return byDay;
    },
    get cap() {
      return cap;
    },
    get expanded() {
      return expanded;
    },
    set expanded(v) {
      expanded = v;
    },
    get scroller() {
      return scroller;
    },
    set scroller(v) {
      scroller = v;
    },
    get HOURS() {
      return HOURS;
    },
    get hourStep() {
      return hourStep;
    },
    colorOf,
    taskTint,
    taskCheck,
    /** Checkboxes on tasks: on phones only in Schedule and Day, too small to hit in the others
     *  (vIohy5ee) */
    get checks() {
      return !phone || range === 'day' || range === 'schedule';
    },
    hourLabel,
    gapsOn,
    get nowMin() {
      return nowMin;
    },
    blockStyle,
    roomForTime,
    short,
    pointStyle,
    POINT_H,
    span,
    timeOf,
    get deskMonthRows() {
      return deskMonthRows;
    },
    set deskMonthRows(v) {
      deskMonthRows = v;
    },
    get phoneMenu() {
      return phoneMenu;
    },
    set phoneMenu(v) {
      phoneMenu = v;
    },
    get layersSheet() {
      return layersSheet;
    },
    set layersSheet(v) {
      layersSheet = v;
    },
    phoneRanges,
    get picked() {
      return picked;
    },
    set picked(v) {
      picked = v;
    },
    agendaOf,
    dayHeading,
    get monthRows() {
      return monthRows;
    },
    set monthRows(v) {
      monthRows = v;
    },
  };
}
