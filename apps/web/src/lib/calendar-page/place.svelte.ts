import { hhmm, minuteAt } from '#lib/calendar-layout.js';
import { addDays } from '#lib/dates.js';
import { calendarDrop, phoneRange } from '#lib/calendar-range.svelte.js';
import type { Task } from '#lib/tasks.js';
import { prefs } from '#lib/prefs.svelte.js';
import type { CalendarPage } from './view.svelte.js';

export type Target =
  { kind: 'time'; day: string; start: number } | { kind: 'day'; day: string } | { kind: 'tray' };

export type CalendarPlacing = ReturnType<typeof calendarPlacing>;

/**
 * Putting tasks on the calendar: new tasks in the grid, + dragged in and tap-to-place on phones,
 * dragging a task to a time, a day or back to To schedule on desktops.
 */
export function calendarPlacing(cal: CalendarPage) {
  // ---- New tasks in the grid ----

  /** Desktop: the new task's card's day and time (its ghost shows there, CalendarNewCard) */
  const newAt = $derived(cal.addBar.newCard?.at ?? null);
  /** The ghost: what the new task's card points at */
  const anchorNewCard = (el: HTMLElement) => {
    cal.addBar.newCardAnchor = el;
    return () => {
      if (cal.addBar.newCardAnchor === el) cal.addBar.newCardAnchor = null;
    };
  };
  /**
   * A press while a task's floating card is open (an open task, a new one) only closes it: no new
   * task starts there too (vIohy5ee). Read as the press starts, before the card has closed.
   */
  let closing = false;
  const cardUp = () =>
    (!!cal.sel.selectedId && !cal.shell.paneShown) ||
    (!!cal.addBar.newCard && !cal.addBar.newCard.expanded);
  $effect(() => {
    const down = () => (closing = cardUp());
    // Only for that press and its click: a key (T) after it makes a task again
    const up = () => setTimeout(() => (closing = false));
    window.addEventListener('pointerdown', down, { capture: true });
    window.addEventListener('pointerup', up, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', down, { capture: true });
      window.removeEventListener('pointerup', up, { capture: true });
    };
  });

  // ---- + dragged in (phones) ----

  let pageEl = $state<HTMLElement>();
  /** Where + held over the calendar would put a new task: an hour of a day, or the day */
  let plusAt = $state<{ day: string; start: number | null } | null>(null);
  /** The hour or day under the finger, in what the calendar shows (not under its bar or a sheet) */
  function plusSpot(y: number, under: Element[]): { day: string; start: number | null } | null {
    if (!under[0] || !pageEl?.contains(under[0])) return null;
    for (const el of under) {
      const at = el.closest<HTMLElement>('[data-cal-drop], [data-testid=calendar-month-day]');
      const day = at?.dataset.day;
      if (!at || !day) continue;
      if (at.dataset.calDrop !== 'time') return { day, start: null };
      // The new half hour's middle under the finger.
      const top = at.getBoundingClientRect().top;
      return { day, start: Math.min(24 * 60 - 30, minuteAt(y - top - cal.HOUR / 4, cal.HOUR)) };
    }
    return null;
  }
  $effect(() => {
    if (!cal.phone) return;
    calendarDrop.aim = (_x, y, under) => {
      plusAt = plusSpot(y, under);
      return plusAt && `${plusAt.day} ${plusAt.start ?? ''}`;
    };
    calendarDrop.clear = () => (plusAt = null);
    calendarDrop.drop = () => {
      const at = plusAt;
      plusAt = null;
      if (at) newTask(at.day, at.start, null);
    };
    return () => {
      calendarDrop.aim = calendarDrop.drop = calendarDrop.clear = null;
      plusAt = null;
    };
  });

  /**
   * A new task at a day (an hour of it, so long), in the app's new task's card: floating beside its
   * ghost, or in the side panel (the calendar's setting); on phones the card as + opens it (it was
   * a sheet with only a title). Added to the Inbox
   */
  function newTask(day: string, start: number | null, duration: number | null) {
    if (closing) return void (closing = false);
    const group = {
      key: 'calendar',
      due: { date: day, time: start === null ? null : hhmm(start) },
    };
    if (cal.phone)
      return cal.addBar.openNewCard(
        { section: null },
        {
          ...(cal.data.view.inbox ? { listId: cal.data.view.inbox.id } : {}),
          floating: true,
          centered: true,
          group,
        },
      );
    cal.addBar.openNewCard(
      { section: null },
      {
        ...(cal.data.view.inbox ? { listId: cal.data.view.inbox.id } : {}),
        at: { day, start, duration },
        group,
        expanded: prefs.calendarDetails.current === 'panel' && cal.shell.wide,
      },
    );
  }

  // ---- Placing on phones (Plan mode) ----

  /** The task picked in To schedule, waiting for an hour or a day */
  let placing = $state<Task | null>(null);
  /** A free stretch tapped in Schedule: the next task picked goes there */
  let slot = $state<{ day: string; start: number } | null>(null);
  let planSheet = $state(false);

  function pickToPlace(t: Task) {
    planSheet = false;
    if (slot) {
      void cal.act.change(t.id, {
        start: { date: slot.day, time: hhmm(slot.start) },
        someday: false,
      });
      slot = null;
      return;
    }
    placing = t;
    if (cal.range === 'schedule' || cal.range === 'month') phoneRange.show('day');
  }
  function placeAt(day: string, start: number | null) {
    const t = placing;
    placing = null;
    if (t)
      void cal.act.change(t.id, {
        start: { date: day, time: start === null ? null : hhmm(start) },
        someday: false,
      });
  }

  // ---- Dragging (desktop) ----

  let drag = $state<{
    task: Task;
    mode: 'move' | 'resize';
    x: number;
    y: number;
    moved: boolean;
    /** Minutes between the block's top and where it was grabbed */
    grab: number;
    target: Target | null;
    /** While resizing: the new duration */
    duration: number;
  } | null>(null);
  /** Dragging over empty hours for a new task: its day, start and end */
  let making = $state<{ day: string; start: number; end: number; moved: boolean } | null>(null);

  function targetAt(x: number, y: number, grab: number): Target | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cal-drop]');
    if (!el) return null;
    const kind = el.dataset.calDrop;
    if (kind === 'tray') return { kind: 'tray' };
    const day = el.dataset.day!;
    if (kind === 'time') {
      const top = el.getBoundingClientRect().top;
      return { kind: 'time', day, start: minuteAt(y - top - (grab / 60) * cal.HOUR, cal.HOUR) };
    }
    return { kind: 'day', day };
  }

  function grab(e: PointerEvent, task: Task, mode: 'move' | 'resize', block?: { start: number }) {
    if (cal.phone || e.button !== 0 || e.pointerType === 'touch') return;
    if ((e.target as HTMLElement).closest('[data-slot=checkbox]')) return;
    e.preventDefault();
    e.stopPropagation();
    let grabMin = 0;
    if (block && mode === 'move') {
      const top = (e.currentTarget as HTMLElement).getBoundingClientRect().top;
      grabMin = Math.round(((e.clientY - top) / cal.HOUR) * 60);
    }
    drag = {
      task,
      mode,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      grab: grabMin,
      target: null,
      duration: task.duration ?? 30,
    };
    const move = (ev: PointerEvent) => {
      // (A task only to look at, TZUZD20X, stays where it is: a click still opens it.)
      if (!drag || task.lookOnly) return;
      if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 4) return;
      drag.moved = true;
      drag.x = ev.clientX;
      drag.y = ev.clientY;
      if (drag.mode === 'resize' && block) {
        const col = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest<HTMLElement>('[data-cal-drop=time]');
        const top = (
          col ?? (e.target as HTMLElement).closest<HTMLElement>('[data-cal-drop=time]')
        )?.getBoundingClientRect().top;
        if (top !== undefined)
          drag.duration = Math.max(15, minuteAt(ev.clientY - top, cal.HOUR) - block.start);
      } else drag.target = targetAt(ev.clientX, ev.clientY, drag.grab);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      const d = drag;
      drag = null;
      if (!d) return;
      if (!d.moved) return cal.sel.open(d.task.id);
      if (d.mode === 'resize') {
        // (A point, stretched to any length, gets that duration.)
        if (d.duration !== d.task.duration)
          void cal.act.change(d.task.id, { duration: d.duration });
        return;
      }
      const t = d.target;
      if (!t) return;
      if (t.kind === 'tray') {
        if (d.task.start) void cal.act.change(d.task.id, { start: null });
      } else if (t.kind === 'time')
        void cal.act.change(d.task.id, {
          start: { date: t.day, time: hhmm(t.start) },
          someday: false,
        });
      else
        void cal.act.change(d.task.id, {
          start: { date: t.day, time: cal.range === 'month' ? (d.task.start?.time ?? null) : null },
          someday: false,
        });
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      drag = null;
      up();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  }

  /**
   * Desktop: a press on an empty hour starts a new task there, at that time with no length (a
   * point); dragging down sets its length, half an hour too.
   */
  function startMaking(e: PointerEvent, day: string) {
    if (cal.phone || e.button !== 0 || e.target !== e.currentTarget || closing) return;
    e.preventDefault();
    const col = e.currentTarget as HTMLElement;
    const top = () => col.getBoundingClientRect().top;
    const start = Math.min(24 * 60 - 30, Math.floor(((e.clientY - top()) / cal.HOUR) * 2) * 30);
    making = { day, start, end: start + 30, moved: false };
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      if (!making) return;
      if (!making.moved && Math.abs(ev.clientY - y0) < 6) return;
      making.moved = true;
      making.end = Math.max(
        making.start + 15,
        Math.min(24 * 60, minuteAt(ev.clientY - top(), cal.HOUR) + 15),
      );
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const mk = making;
      making = null;
      if (!mk) return;
      newTask(mk.day, mk.start, mk.moved ? mk.end - mk.start : null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Desktop's month: the days dragged over for a new task, from where the press was to now */
  let spanning = $state<{ from: string; to: string } | null>(null);
  /**
   * Desktop's month: a press on a day's empty room makes a task that day; dragged over more days,
   * one that starts on the first and is due on the last (vIohy5ee)
   */
  function startSpanning(e: PointerEvent, day: string) {
    if (cal.phone || e.button !== 0 || e.target !== e.currentTarget || closing) return;
    e.preventDefault();
    spanning = { from: day, to: day };
    const move = (ev: PointerEvent) => {
      const over = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest<HTMLElement>('[data-testid=calendar-month-day]')?.dataset.day;
      if (spanning && over) spanning.to = over;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      const s = spanning;
      spanning = null;
      if (!s) return;
      const [first, last] = s.from <= s.to ? [s.from, s.to] : [s.to, s.from];
      const days = Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000) + 1;
      newTask(first, null, days > 1 ? days * 24 * 60 : null);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') spanning = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  }
  /**
   * The month's new task over days, outlined as the hours' is (vIohy5ee): the days being dragged
   * over, then those of the new task's card it opened (first and last, both in)
   */
  const draftSpan = $derived.by(() => {
    // (One day pressed: no bar over the days; its card's spot shows at the day's end already,
    // where the new task goes: pressDay)
    if (spanning && spanning.from === spanning.to) return null;
    if (spanning)
      return spanning.from <= spanning.to
        ? { from: spanning.from, to: spanning.to }
        : { from: spanning.to, to: spanning.from };
    if (newAt && newAt.start === null && (newAt.duration ?? 0) > 24 * 60)
      return { from: newAt.day, to: addDays(newAt.day, Math.ceil(newAt.duration! / 1440) - 1) };
    return null;
  });

  const dropHere = (t: Target) => {
    const d = drag?.target;
    if (!d || !drag?.moved || drag.mode !== 'move') return false;
    return (
      d.kind === t.kind &&
      (d.kind === 'tray' || (d as { day: string }).day === (t as { day: string }).day)
    );
  };

  // Placing or a new task's sheet makes no sense once Plan is off or the range changed.
  $effect(() => {
    if (!cal.plan.on) {
      slot = null;
      planSheet = false;
    }
  });
  return {
    get drag() {
      return drag;
    },
    set drag(v) {
      drag = v;
    },
    grab,
    anchorNewCard,
    dropHere,
    get placing() {
      return placing;
    },
    set placing(v) {
      placing = v;
    },
    placeAt,
    newTask,
    get newAt() {
      return newAt;
    },
    get plusAt() {
      return plusAt;
    },
    set plusAt(v) {
      plusAt = v;
    },
    startMaking,
    startSpanning,
    /** The month's day pressed for a new task, before the button is let go (one day only) */
    get pressDay() {
      return spanning && spanning.from === spanning.to ? spanning.from : null;
    },
    get draftSpan() {
      return draftSpan;
    },
    get making() {
      return making;
    },
    set making(v) {
      making = v;
    },
    get slot() {
      return slot;
    },
    set slot(v) {
      slot = v;
    },
    get planSheet() {
      return planSheet;
    },
    set planSheet(v) {
      planSheet = v;
    },
    get pageEl() {
      return pageEl;
    },
    set pageEl(v) {
      pageEl = v;
    },
    pickToPlace,
  };
}
