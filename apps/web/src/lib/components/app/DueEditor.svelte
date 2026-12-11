<script lang="ts">
  import { EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { fadeGhost, ghostOf, slideIn } from '#lib/sheet-pages.js';
  import { clipResize } from '#lib/chrome-motion.svelte.js';
  import { tip } from '#lib/tip.js';
  import { slowed } from '#lib/animation-speed.js';
  import { m } from '#lib/i18n.js';
  import Bell from '@lucide/svelte/icons/bell';
  import Check from '@lucide/svelte/icons/check';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import CalendarArrowRight from '@lucide/svelte/icons/calendar-arrow-right';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Clock from '@lucide/svelte/icons/clock';
  import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
  import RepeatIcon from '@lucide/svelte/icons/refresh-cw';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import Sunrise from '@lucide/svelte/icons/sunrise';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import Sofa from '@lucide/svelte/icons/sofa';
  import Type from '@lucide/svelte/icons/type';
  import X from '@lucide/svelte/icons/x';
  import { tick, untrack, type Component } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { monthEnd, reminderAt, type Due, type RepeatRule } from '@ensydo/core';
  import { Button } from '#lib/components/ui/button/index.js';
  import BottomSheet from './BottomSheet.svelte';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import {
    addDays,
    DAY_DURATIONS,
    DURATIONS,
    deadlineLabel,
    dueByLabel,
    dueLabel,
    dayMonth,
    durationLabel,
    isOverdue,
    localDate,
    longDate,
    parseDuration,
    parseTime,
    reminderMoment,
    repeatLabel,
    timeLabel,
    nextMonday,
    nextWeekday,
    weekdayLong,
    weekdayShort,
  } from '#lib/dates.js';
  import { readWhen } from '#lib/when-text.js';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
  import { cn, menuRow } from '#lib/utils.js';
  import { lastTime } from '#lib/last-time.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import DueCalendar from './DueCalendar.svelte';
  import ReminderPanel from './ReminderPanel.svelte';
  import SegmentSwitch from './SegmentSwitch.svelte';
  import RepeatPanel from './RepeatPanel.svelte';
  import TimePanel from './TimePanel.svelte';
  import { popoverMargin } from '#lib/popover-margin.js';

  type Changes = {
    start?: Due | null;
    reminders?: number[];
    repeat?: RepeatRule | null;
    someday?: boolean;
    duration?: number | null;
    evening?: boolean;
    deadline?: Due | null;
    deadlineReminders?: number[];
  };
  /** The menu's pages: the main one, a chip's, and the deadline's time and reminders (from its page) */
  type Panel =
    'main' | 'time' | 'reminder' | 'repeat' | 'deadline' | 'deadline-time' | 'deadline-reminder';
  type Chip = 'time' | 'reminder' | 'repeat' | 'deadline';

  let {
    start: given,
    reminders,
    repeat,
    deadline = null,
    deadlineReminders = [],
    onchange: emit,
    onclear,
    many = false,
    triggerClass,
    iconOnly = false,
    text,
    textClass,
    open = $bindable(false),
    focus = 'start',
    someday = false,
    duration = null,
    evening = false,
    at = null,
  }: {
    /** When it starts */
    start: Due | null;
    reminders: number[];
    repeat: RepeatRule | null;
    /** When it must be done by (red once missed) */
    deadline?: Due | null;
    deadlineReminders?: number[];
    onchange: (changes: Changes) => void;
    /** Clear takes every date away its own way (the selection's: as one step to undo) */
    onclear?: () => void;
    /**
     * For several tasks: their dates aren't shown (`start` is null), so nothing is picked when it
     * opens, and Clear is always there (GpdwexsS)
     */
    many?: boolean;
    /** Replaces the button's look, e.g. a chip in the quick-add sheet */
    triggerClass?: string;
    /** Only an icon (the details' footer, while no date is set) */
    iconOnly?: boolean;
    /** With iconOnly: a label beside the icon (the selection bar's), and its class */
    text?: string;
    textClass?: string;
    /** The menu is open */
    open?: boolean;
    /** What it opens on: the deadline's page from ⋯ → Deadline (its own icon then) */
    focus?: 'start' | 'deadline';
    /** Put off to Someday (no start) */
    someday?: boolean;
    /** Its length in minutes, or null for the default (with a start time) */
    duration?: number | null;
    /** In Today's "This Evening" part */
    evening?: boolean;
    /** Opened at this element (a row's date, V0Tfz1RQ), without a button of its own; desktop */
    at?: Element | null;
  } = $props();
  const label = $derived(iconOnly && focus === 'deadline' ? m.deadline() : m.when());

  // Phones get a bottom sheet (same breakpoint as the task details sheet).
  const phone = new IsMobile(640);
  /** Desktops: the phone sheet's look, sized for a mouse (the user, 2026-12-03) */
  const dense = $derived(!phone.current);
  let sheet = $state<HTMLElement | null>(null);
  /**
   * Opened on the deadline's page (desktop): its pages take the menu's place, as on phones, since
   * there's no chip beside which to open it
   */
  let inPlace = $state(false);
  /**
   * Desktop: a chip's page opens as a menu of its own beside the chip and the main one stays
   * open; on phones it takes the sheet's place (pages)
   */
  const cascaded = $derived(!phone.current && !inPlace);
  /** The chip whose page is open beside it (cascaded) */
  let anchor = $state<HTMLElement | null>(null);
  /** The page beside's shadow layer */
  let besideShadow = $state<HTMLElement | undefined>();

  let panel = $state<Panel>('main');
  /**
   * The page in the menu beside the chip: the last one shown, kept while that menu fades out on
   * closing (emptied at once, it dropped to no height at full opacity: motion:check due-panels).
   */
  let lastBeside: Panel = 'main';
  const beside = $derived.by(() => (panel !== 'main' ? (lastBeside = panel) : lastBeside));
  /** Opened for the deadline: a quick deadline closes the menu then */
  let forDeadline = false;
  let body = $state<HTMLElement | null>(null);
  /** The desktop menu's surface and shadow fade in and out as its popover would (it can't: above) */
  const FADE =
    'in-data-open:animate-in in-data-open:fade-in-0 in-data-open:duration-(--motion-pop) in-data-closed:animate-out in-data-closed:fade-out-0 in-data-closed:duration-(--motion-pop-out) ease-out'; // motion-exception: a glass surface and its shadow fade themselves (CSS), as their clip is clipResize's play and a parent's opacity hides the page from the blur
  /** The desktop menu's shadow, a layer behind its surface (clipResize moves its edge along) */
  let shadow = $state<HTMLElement | undefined>();
  /** What's typed into the date field */
  let typed = $state('');
  const reading = $derived(readWhen(typed));

  /** The workspace's clock: a menu first used yesterday picks today's Today after midnight */
  const ws = getWorkspace();
  const today = $derived(ws?.nav.today ?? localDate());
  /**
   * Opened without a start: Today, picked in the menu but not stored, so its time, reminders and
   * repeat can be set at once (AR5EoMRS). It's stored with the first of those; closed untouched,
   * the task keeps no date.
   */
  let draft = $state<Due | null>(null);
  /** The start the menu shows and works from: the task's, or the draft */
  const start = $derived(given ?? draft);
  /** What needs a start (time, reminders, repeat, length) brings the draft's along */
  const NEEDS_START = ['reminders', 'repeat', 'duration', 'evening'] as const;
  function onchange(c: Changes) {
    const needs = NEEDS_START.some((k) => c[k] !== undefined);
    if (!given && draft && needs && c.start === undefined && c.someday === undefined)
      c = { start: draft, someday: false, ...c };
    // (Kept once stored: `given` wins over it. Only taking the start away drops it.)
    if (c.start === null || c.someday) draft = null;
    emit(c);
  }

  // Each time it opens: the main page, or the deadline's when opened for it.
  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen) {
      untrack(() => {
        forDeadline = focus === 'deadline';
        panel = forDeadline ? 'deadline' : 'main';
        inPlace = forDeadline;
        typed = '';
        draft = !many && !given && !someday && !forDeadline ? { date: today, time: null } : null;
      });
    }
    wasOpen = open;
  });

  const late = $derived(!!deadline && isOverdue(deadline));
  /** "3 days left" in the deadline's last week */
  const countdown = $derived(
    deadline && deadline.date > today && deadline.date <= addDays(today, 7)
      ? deadlineLabel({ date: deadline.date, time: null }, today)
      : null,
  );
  /** The start's reminders as when they fire, in order */
  const moments = $derived(
    start
      ? [...reminders]
          .sort((a, b) => reminderAt(start, a).getTime() - reminderAt(start, b).getTime())
          .map((r) => reminderMoment(start, r))
      : [],
  );
  /** Every reminder, the deadline's too: the button's bell */
  const anyReminder = $derived(moments.length > 0 || (!!deadline && deadlineReminders.length > 0));

  function setStart(date: string) {
    onchange({ start: { date, time: start?.time ?? null }, someday: false, evening: false });
  }

  function setDeadline(date: string) {
    onchange({ deadline: { date, time: deadline?.time ?? null } });
  }

  /** A quick start (Today, Evening, ...) is the whole choice: it closes the menu. */
  function quick(date: string, isEvening = false) {
    onchange({
      start: { date, time: start?.time ?? null },
      someday: false,
      evening: isEvening,
    });
    open = false;
  }

  /** A quick deadline: closes the menu when opened for it, else back to the main page. */
  function quickDeadline(date: string) {
    setDeadline(date);
    if (forDeadline) open = false;
    else void show('main');
  }

  /** Someday: no start date (nor what needs one), out of Today and Anytime. */
  function setSomeday() {
    onchange({ start: null, reminders: [], repeat: null, someday: true });
    open = false;
  }

  /** What's typed, read as a date: it sets what it names (and nothing else) and closes. */
  function applyTyped() {
    const r = reading;
    if (!r) return;
    if (r.someday) return setSomeday();
    onchange({
      ...(r.start
        ? {
            start: r.start,
            someday: false,
            evening: r.evening,
            ...(r.repeat ? { repeat: r.repeat } : {}),
          }
        : {}),
      ...(r.deadline ? { deadline: r.deadline } : {}),
    });
    typed = '';
    open = false;
  }

  /** What the typed date would set, said in a line */
  const readingLabel = $derived.by(() => {
    const r = reading;
    if (!r) return null;
    if (r.someday) return m.view_someday();
    return [
      r.start && (r.evening ? m.this_evening() : dueLabel(r.start, today)),
      r.repeat && repeatLabel(r.repeat),
      r.deadline && `⚑ ${deadlineLabel(r.deadline, today)}`,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  /** A time for the start or the deadline (`which`), keeping "one reminder" across all-day/timed. */
  function setTime(which: 'start' | 'deadline', time: string | null) {
    const before = which === 'deadline' ? deadline : start;
    const kept = which === 'deadline' ? deadlineReminders : reminders;
    const next = { date: before?.date ?? localDate(), time };
    // Reminders mean something else with and without a time; keep "one reminder" either way.
    const one =
      !!next.time !== !!before?.time && kept.length ? [next.time ? 0 : 9 * 60] : undefined;
    if (which === 'deadline')
      onchange({ deadline: next, ...(one ? { deadlineReminders: one } : {}) });
    else onchange({ start: next, ...(one ? { reminders: one } : {}) });
  }

  function removeDeadline() {
    onchange({ deadline: null, deadlineReminders: [] });
    if (forDeadline) open = false;
    else void show('main');
  }

  const tiles = $derived([
    { label: m.day_today(), date: today, icon: Sun, testid: 'pick-today' },
    { label: m.quick_evening(), date: today, icon: Moon, evening: true, testid: 'pick-evening' },
    { label: m.day_tomorrow(), date: addDays(today, 1), icon: Sunrise, testid: 'pick-tomorrow' },
    {
      // Next week's start, said as the day it is (the user, 2026-12-03)
      label: m.week_monday(),
      date: nextMonday(today),
      icon: CalendarArrowRight,
      testid: 'pick-next-week',
    },
  ]);
  const isOn = (t: { date: string; evening?: boolean }) =>
    start?.date === t.date && (t.evening ?? false) === evening;
  const friday = $derived(nextWeekday(5, addDays(today, 1)));
  /** The deadline's quick days, each with its weekday or date under it (the user, 2026-12-03) */
  const deadlineTiles = $derived(
    [
      { label: m.day_today(), date: today },
      { label: m.day_tomorrow(), date: addDays(today, 1) },
      // "By Friday": the end of the week (Wochenende doesn't fit a quarter tile); never tomorrow's
      // tile again (on a Thursday, the Friday after)
      { label: weekdayLong(friday), date: friday },
      { label: m.week_monday(), date: nextMonday(today) },
    ].map((t) => ({
      ...t,
      note: t.date <= addDays(today, 1) ? weekdayShort(t.date) : dayMonth(t.date),
    })),
  );

  /**
   * Changes what the menu shows: it changes its height smoothly (no height animated; the
   * surface's free edge moves by a clip: on phones the sheet's top, its handle along; a popover
   * its edge away from the button), and `enter` animates the new content.
   */
  async function morph(
    change: () => void,
    enter: (box: HTMLElement) => void,
    { leave = false, back = false } = {},
  ) {
    const box = body;
    const before = box?.offsetHeight ?? 0;
    const old = leave && box && !reducedMotion() ? ghostOf(box) : null;
    paging = true;
    change();
    await tick();
    if (!box || reducedMotion()) return void (paging = false);
    const surface = phone.current ? sheet : box;
    const up = phone.current || box.closest('[data-side]')?.getAttribute('data-side') === 'top';
    if (surface)
      clipResize(surface, box, before, {
        up,
        round: '8px',
        slide: phone.current,
        shadow: phone.current ? undefined : shadow,
        options: { duration: MOTION.move, easing: EASE.out },
      });
    // (Nothing to resize: no clip holds the box, so no resize ends the page change)
    if (!box.style.minHeight) {
      paging = false;
      grown = box.scrollHeight;
    } else
      // (And if it ends at the height it held, no resize says so)
      setTimeout(
        () => {
          if (!paging || box.style.minHeight) return;
          paging = false;
          grown = box.scrollHeight;
        },
        slowed(MOTION.move) + 50,
      );
    enter(box);
    if (old) fadeGhost(box, 'due', old, before, up, back);
  }

  /** A page change is resizing the sheet itself: what grows within a page waits for it */
  let paging = false;
  /** The sheet's content height when it last rested */
  let grown = 0;
  /**
   * What grows or shrinks within a page (a section opening, the deadline's reminders, what's
   * typed) moves the sheet's edge as a page change does, never a jump (lab 2vuEaFFg).
   * A ResizeObserver runs after layout and before the frame is painted, so the old height is
   * what's seen first.
   */
  $effect(() => {
    const box = body;
    const surface = sheet;
    if (!box || !surface || !phone.current) return;
    grown = box.scrollHeight;
    /** The box's height last seen: what a resize starts from */
    let shown = box.offsetHeight;
    const ro = new ResizeObserver(() => {
      // (While clipResize plays it holds the box's height)
      if (box.style.minHeight) return;
      // What it holds, not the box: the keyboard or a drag capping the sheet changes only the box
      const now = box.scrollHeight;
      const before = shown;
      shown = box.offsetHeight;
      if (paging) {
        paging = false;
        grown = now;
        return;
      }
      const changed = Math.abs(now - grown) >= 1;
      grown = now;
      if (!changed || Math.abs(shown - before) < 1 || reducedMotion() || !open) return;
      clipResize(surface, box, before, {
        up: true,
        round: '8px',
        slide: true,
        options: { duration: MOTION.move, easing: EASE.out },
      });
    });
    ro.observe(box);
    return () => ro.disconnect();
  });

  /**
   * Desktops: what grows or shrinks within the menu or a page beside it (Repeat's details as a
   * unit is picked, the custom reminder's wheel, Ends opening) moves the menu's edge smoothly, as
   * on phones (the user, 2026-12-03). `box` holds the content; the menu it's in
   * (`[data-due-menu]`) is the surface whose edge moves.
   */
  const smoothResize =
    (shadowOf?: () => HTMLElement | undefined): Attachment<HTMLElement> =>
    (box) => {
      let shown = box.offsetHeight;
      /** A page change's clipResize held the box: its end is where it rests, not a change */
      let held = false;
      const ro = new ResizeObserver(() => {
        // (While clipResize plays it holds the box's height)
        if (box.style.minHeight) return void (held = true);
        if (held) {
          held = false;
          shown = box.offsetHeight;
          return;
        }
        const before = shown;
        shown = box.offsetHeight;
        if (Math.abs(shown - before) < 1 || reducedMotion() || !open) return;
        const surface = box.closest<HTMLElement>('[data-due-menu]') ?? box;
        clipResize(surface, box, before, {
          up: surface.closest('[data-side]')?.getAttribute('data-side') === 'top',
          round: '8px',
          shadow: shadowOf?.(),
          options: { duration: MOTION.move, easing: EASE.out },
        });
      });
      ro.observe(box);
      return () => ro.disconnect();
    };

  /** Desktops: the dates as a chip's dropdown opened, which its Cancel puts back (the user, 2026-12-03) */
  let saved: Changes | null = null;
  const snapshot = (): Changes => ({
    start: given,
    reminders: [...reminders],
    repeat,
    someday,
    duration,
    evening,
    deadline,
    deadlineReminders: [...deadlineReminders],
  });
  /** Cancel in a chip's dropdown: what it changed undone, and it closes */
  function cancelPage() {
    if (saved) emit(saved);
    saved = null;
    panel = 'main';
  }

  /** ✓ on a page: back to where it came from (the user, 2026-12-02); edits saved as they were made */
  function pageDone(p: Panel) {
    // (Opened for the deadline: its page is the whole menu, and ✓ closes it)
    if (forDeadline && p === 'deadline') return void (open = false);
    void show(parentOf(p));
  }

  /** The deadline's own pages, opened from its page */
  const ofDeadline = (p: Panel) => p === 'deadline-time' || p === 'deadline-reminder';
  /** The page a page goes back to */
  const parentOf = (p: Panel): Panel => (ofDeadline(p) ? 'deadline' : 'main');
  /** The chip a page belongs to */
  const chipOf = (p: Panel) => (ofDeadline(p) ? 'deadline' : p);

  /** Switches pages and moves the focus along: into the new page, or back to what opened it. */
  async function show(next: Panel) {
    const from = panel;
    const back = next === parentOf(from);
    if (cascaded) {
      // Within the deadline's menu beside its chip: its time or reminders take its place there.
      if (ofDeadline(next) || (ofDeadline(from) && next === 'deadline')) {
        panel = next;
        await tick();
        document
          .querySelector<HTMLElement>(
            next === 'deadline'
              ? `[data-due-panel] [data-row="${from}"]`
              : '[data-due-panel] [data-panel-back]',
          )
          ?.focus();
        return;
      }
      // A dropdown of its own under the chip (a second click on the chip closes it); it moves the
      // focus. What the dates were as it opens, for its Cancel.
      if (from === 'main' && next !== 'main') saved = snapshot();
      anchor =
        next === 'main'
          ? anchor
          : (body?.querySelector<HTMLElement>(`[data-row="${next}"]`) ?? null);
      panel = next === from ? 'main' : next;
      return;
    }
    await morph(
      () => (panel = next),
      (box) => slideIn(box, back, 'due-panel'),
      { leave: true, back },
    );
    const target = back ? `[data-row="${from}"]` : '[data-panel-back]';
    body?.querySelector<HTMLElement>(target)?.focus();
  }

  function clear() {
    draft = null;
    if (onclear) {
      onclear();
      open = false;
      return;
    }
    onchange({
      start: null,
      reminders: [],
      repeat: null,
      someday: false,
      deadline: null,
      deadlineReminders: [],
    });
    open = false;
  }

  const TITLES = $derived<Record<Exclude<Panel, 'main'>, string>>({
    time: m.start_time(),
    reminder: m.reminders(),
    repeat: m.repeat_label(),
    deadline: m.deadline(),
    'deadline-time': m.deadline_time(),
    'deadline-reminder': m.reminders(),
  });

  /** Without a time, a length over a day: the task takes several days */
  const overDays = $derived(!start?.time && duration && duration > 24 * 60 ? duration : null);
  /** The length the duration page shows as picked: with a time any, without one only days */
  const pickedLen = $derived(start?.time ? duration : overDays);
  /**
   * The chips under the calendar, two by two (the user, 2026-12-03): Start time and Deadline,
   * then Repeat and Reminder. What each shows, whether it's set, and what its × clears.
   */
  const chips = $derived<
    {
      name: Chip;
      icon: Component;
      label: string;
      value: string | null;
      disabled?: boolean;
      clear: () => void;
    }[]
  >([
    {
      name: 'time',
      icon: Clock,
      // (Without a time: a task over several days shows its length here, vIohy5ee; a length
      // left from a time since taken away isn't one)
      label: overDays ? m.duration() : m.start_time(),
      value: start?.time
        ? timeLabel(start.time) + (duration ? ` · ${durationLabel(duration)}` : '')
        : overDays
          ? durationLabel(overDays)
          : null,
      clear: () => {
        if (start?.time) setTime('start', null);
        onchange({ duration: null });
      },
    },
    {
      name: 'deadline',
      icon: Hourglass,
      label: m.deadline(),
      value: deadline ? (countdown ?? dueLabel(deadline, today)) : null,
      clear: () => onchange({ deadline: null, deadlineReminders: [] }),
    },
    {
      name: 'repeat',
      icon: RepeatIcon,
      label: m.repeat_label(),
      value: repeat ? repeatLabel(repeat) : null,
      disabled: !start,
      clear: () => onchange({ repeat: null }),
    },
    {
      name: 'reminder',
      icon: Bell,
      label: m.reminder(),
      value: moments.length ? moments.join(', ') : null,
      disabled: !start,
      clear: () => onchange({ reminders: [] }),
    },
  ]);

  /** The deadline's reminders as when they fire, in order */
  const deadlineMoments = $derived(
    deadline
      ? [...deadlineReminders]
          .sort((a, b) => reminderAt(deadline, a).getTime() - reminderAt(deadline, b).getTime())
          .map((r) => reminderMoment(deadline, r))
      : [],
  );
  /** The deadline page's time and reminders, each a page of its own */
  const deadlineChips = $derived([
    {
      name: 'deadline-time' as const,
      icon: Clock,
      label: m.time(),
      value: deadline?.time ? timeLabel(deadline.time) : null,
      clear: () => setTime('deadline', null),
    },
    {
      name: 'deadline-reminder' as const,
      icon: Bell,
      label: m.reminder(),
      value: deadlineMoments.length ? deadlineMoments.join(', ') : null,
      disabled: !deadline,
      clear: () => onchange({ deadlineReminders: [] }),
    },
  ]);

  /** The phone's Start time page: all day, or at a time (the user, 2026-12-03) */
  function setTimed(which: 'start' | 'deadline', timed: boolean) {
    const due = which === 'deadline' ? deadline : start;
    if (timed === !!due?.time) return;
    setTime(which, timed ? (lastTime(which) ?? '09:00') : null);
  }
  /** The lengths the phone offers: with a time (two rows of four with None and Custom; no 1 h 30, too wide for a tile) or in days */
  const PHONE_DURATIONS = [15, 30, 45, 60, 120, 180];
  /** The length the Custom tile shows: one picked that isn't among the presets */
  let customLen = $state(false);
  /** What the start and its length come to, in words: "9:00 – 10:00", "Thu, 3 Dec – Sat, 5 Dec" */
  const span = $derived.by(() => {
    if (!start) return '';
    if (start.time) {
      if (!duration) return timeLabel(start.time);
      const [h, min] = start.time.split(':').map(Number) as [number, number];
      const end = (h * 60 + min + duration) % (24 * 60);
      const hhmm = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
      return `${timeLabel(start.time)} – ${timeLabel(hhmm)}`;
    }
    const days = overDays ? Math.ceil(overDays / (24 * 60)) : 1;
    return days > 1
      ? `${longDate(start.date, today)} – ${longDate(addDays(start.date, days - 1), today)}`
      : longDate(start.date, today);
  });
</script>

<!--
  One "When" menu for everything about time (like Things, with TickTick's extras): the button
  shows the start and the deadline. The menu has a typed date (quick add's parser), four quick
  starts, a calendar that always picks the start, and a row of chips (Time, Reminders, Repeat,
  Deadline), each opening a page of its own; the deadline's has its own calendar, time and
  reminders. A popover on bigger screens (a chip's page opens beside it), a bottom sheet on
  phones (pages). Changes apply right away.
-->
{#snippet trigger(props: Record<string, unknown>)}
  <Button
    {...props}
    variant="ghost"
    size={iconOnly && !text ? 'icon-sm' : 'sm'}
    aria-label={label}
    {...tip(iconOnly ? label : undefined)}
    data-kind={iconOnly ? focus : 'start'}
    class={cn(
      !iconOnly && '-ml-2',
      !given && !someday && !deadline && 'text-muted-foreground',
      triggerClass,
    )}
  >
    {#if iconOnly}
      {#if focus === 'deadline'}<Hourglass />{:else}<CalendarDays />{/if}
      {#if text}<span class={textClass}>{text}</span>{/if}
    {:else if given || someday}
      {#if someday && !given}<Sofa />{:else}<CalendarDays />{/if}
      <span data-testid="when-start"
        >{given ? dueLabel(given, today, duration) : m.view_someday()}</span
      >
      {#if deadline}
        <span class="text-muted-foreground" aria-hidden="true">→</span>
        <!-- (In the chip's own colour, which TaskDetailFooter picks: VBFnoNnj) -->
        <Hourglass />
        <span data-testid="when-deadline">{deadlineLabel(deadline, today)}</span>
      {/if}
    {:else if deadline}
      <Hourglass />
      <span data-testid="when-deadline">{dueByLabel(deadline, today)}</span>
    {:else}
      <CalendarDays />{m.when()}
    {/if}
    {#if repeat && !iconOnly}<RepeatIcon class="size-3.5" aria-label={m.repeats()} />{/if}
    {#if anyReminder && !iconOnly}<Bell class="size-3.5" aria-label={m.reminders()} />{/if}
  </Button>
{/snippet}

<!-- A date typed in words: what it reads is shown below, Enter (or a tap on it) sets it. -->
{#snippet typedField(large: boolean)}
  <form
    class={cn('px-3 pt-3', large && 'px-4 pt-2', large && dense && 'px-3 pt-0')}
    onsubmit={(e) => {
      e.preventDefault();
      applyTyped();
    }}
  >
    <label
      class={cn(
        'border-input focus-within:border-ring focus-within:ring-ring/50 flex h-9 items-center gap-2 rounded-md border px-2.5 focus-within:ring-[3px]',
        large && 'bg-fill-quiet h-11 rounded-control border-transparent px-3.5',
        large && dense && 'h-8 px-2.5',
      )}
    >
      {#if !large}<Type class="text-muted-foreground size-4 shrink-0" />{/if}
      <input
        bind:value={typed}
        class={cn(
          'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none',
          large && (dense ? 'text-sm' : 'text-base'),
        )}
        placeholder={m.when_type_placeholder()}
        aria-label={m.when_type()}
        aria-invalid={typed.trim() !== '' && !reading}
        autocomplete="off"
        enterkeyhint="done"
        data-testid="when-type"
      />
    </label>
    {#if typed.trim() && !large}
      {#if readingLabel}
        <button
          type="submit"
          class={cn(
            menuRow(large),
            'text-primary-text mt-1 h-auto min-h-8 py-1 font-medium',
            large && 'min-h-11',
          )}
          data-testid="when-typed"
        >
          {#if reading?.someday}<Sofa />{:else}<CalendarDays />{/if}
          <span class="min-w-0 flex-1 truncate">{readingLabel}</span>
          <CornerDownLeft class="text-muted-foreground" />
        </button>
      {:else}
        <p
          class={cn('text-muted-foreground px-2 pt-1.5 text-xs', large && 'px-3 text-sm')}
          data-testid="when-typed-none"
        >
          {m.when_type_none()}
        </p>
      {/if}
    {/if}
  </form>
{/snippet}

<!-- On phones, what's typed is read in the quick picks' place, at their height: nothing moves. -->
{#snippet typedReading()}
  <div class="flex items-center px-4 pt-2.5">
    {#if readingLabel}
      <button
        type="button"
        class={cn(
          'bg-accent text-primary-text focus-ring flex h-14 w-full items-center gap-2.5 rounded-control px-3.5 font-medium [&_svg]:size-4.5',
          dense && 'h-8 text-meta [&_svg]:size-4',
        )}
        data-testid="when-typed"
        onclick={applyTyped}
      >
        {#if reading?.someday}<Sofa />{:else}<CalendarDays />{/if}
        <span class="min-w-0 flex-1 truncate text-start">{readingLabel}</span>
        <CornerDownLeft class="text-muted-foreground" />
      </button>
    {:else}
      <p
        class={cn(
          'text-muted-foreground flex h-14 items-center px-3.5 text-sm',
          dense && 'h-8 text-meta',
        )}
        data-testid="when-typed-none"
      >
        {m.when_type_none()}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet quickTiles(large: boolean)}
  <div
    class={cn(
      'grid grid-cols-4 gap-1 px-3 pt-2',
      large && 'gap-2 px-4 pt-2.5',
      large && dense && 'gap-1 px-3 pt-1.5',
    )}
  >
    {#each tiles as t (t.testid)}
      {@const on = isOn(t)}
      <button
        type="button"
        class={cn(
          'hover:bg-accent focus-ring label-cap flex h-16 flex-col items-center justify-start gap-1 rounded-control pt-2 text-xs font-medium',
          large &&
            'bg-fill-quiet h-14 min-w-0 justify-center rounded-control px-0.5 pt-0 text-meta',
          large && dense && 'h-12 gap-0.5 text-xs',
          // The calendar's dark day marks the date; only Evening (the same day) needs its own mark.
          on && t.evening && 'bg-accent ring-state/40 ring-1 ring-inset',
        )}
        aria-pressed={on}
        aria-label={t.label}
        data-testid={t.testid}
        onclick={() => quick(t.date, t.evening)}
      >
        <t.icon
          class={cn('text-muted-foreground size-5', large && 'size-4.5', dense && 'size-4')}
        />
        <span class="text-center leading-tight whitespace-nowrap">{t.label}</span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet chipRow(large: boolean)}
  <!-- (Its room below is its own: the bar under every page keeps one spacing, or each page change
       moved the sheet's edge at once by the difference, the jump the user saw: 2vuEaFFg) -->
  <div
    class={cn(
      'grid grid-cols-2 gap-1.5 px-3 py-3',
      large && 'gap-2 px-4 pt-1 pb-2',
      large && dense && 'gap-1 px-3 pt-0 pb-2',
    )}
  >
    {#each chips as c (c.name)}
      {#if large}
        {@render tile({
          ...c,
          red: c.name === 'deadline' && !late,
          onclick: () => show(c.name),
        })}
      {:else}
        {@const expanded = cascaded && chipOf(panel) === c.name}
        <button
          type="button"
          class={cn(
            'hover:bg-accent focus-ring label-cap flex h-8 min-w-0 items-center gap-1.5 rounded-pill border px-3 text-meta disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0',
            c.value && 'bg-accent border-transparent',
            c.value && c.name === 'deadline' && 'text-destructive bg-destructive-soft',
            c.value && c.name === 'deadline' && late && 'text-foreground',
            expanded && 'border-ring',
          )}
          data-row={c.name}
          aria-label={c.value ? `${c.label}: ${c.value}` : c.label}
          aria-haspopup={cascaded ? 'dialog' : undefined}
          aria-expanded={cascaded ? expanded : undefined}
          disabled={c.disabled}
          onclick={() => show(c.name)}
        >
          <c.icon class={cn(!c.value && 'text-muted-foreground')} />
          <span class="truncate" data-testid="{c.name}-value">{c.value ?? c.label}</span>
        </button>
      {/if}
    {/each}
  </div>
{/snippet}

<!--
  A phone tile that opens a page (the user, 2026-12-03): unset, its name in full ink (a button,
  not greyed out); set, the name small above what it's set to, and an × that clears it.
-->
{#snippet tile(t: {
  name: string;
  icon: Component;
  label: string;
  value: string | null;
  disabled?: boolean;
  red?: boolean;
  clear: () => void;
  onclick: () => void;
})}
  <div class="relative min-w-0">
    <button
      type="button"
      class={cn(
        'bg-fill-quiet hover:bg-accent focus-ring flex h-12 w-full min-w-0 items-center gap-2.5 rounded-control ps-3.5 pe-3 text-start text-sm disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
        t.value && 'pe-9',
        dense && 'h-9 gap-2 ps-2.5 text-meta [&_svg]:size-3.5',
      )}
      data-row={t.name}
      aria-label={t.value ? `${t.label}: ${t.value}` : t.label}
      disabled={t.disabled}
      onclick={t.onclick}
    >
      <t.icon
        class={cn(
          !t.value ? 'text-muted-foreground' : t.red ? 'text-destructive' : 'text-foreground',
        )}
      />
      {#if t.value}
        <span class="flex min-w-0 flex-col">
          <span class="text-muted-foreground text-xs leading-tight">{t.label}</span>
          <span
            class={cn('truncate leading-tight font-medium', t.red && 'text-destructive')}
            data-testid="{t.name}-value">{t.value}</span
          >
        </span>
      {:else}
        <span class="truncate" data-testid="{t.name}-value">{t.label}</span>
      {/if}
    </button>
    {#if t.value && !t.disabled}
      <button
        type="button"
        class={cn(
          'text-muted-foreground focus-ring hover:bg-accent absolute end-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full [&_svg]:size-3.5',
          dense && 'size-6 [&_svg]:size-3',
        )}
        aria-label={m.clear_named({ label: t.label })}
        data-testid="{t.name}-clear"
        onclick={t.clear}><X /></button
      >
    {/if}
  </div>
{/snippet}

<!-- The phone's time pages: all day or at a time; at a time, the times and the wheels -->
{#snippet timeChoice(which: 'start' | 'deadline')}
  {@const due = which === 'deadline' ? deadline : start}
  <div class="px-4 pt-1">
    <SegmentSwitch
      options={[
        { value: 'allday', label: m.all_day(), icon: CalendarDays },
        { value: 'timed', label: m.time(), icon: Clock },
      ]}
      value={due?.time ? 'timed' : 'allday'}
      onchange={(v) => setTimed(which, v === 'timed')}
      testid="{which}-timed"
      {dense}
    />
  </div>
  {#if !due?.time && !phone.current}
    <!-- Desktops type a time without switching first: it sets it, and the page shows Time -->
    <!-- (The deadline's time page ends here: its own room below; the start's has its length next) -->
    <form
      class={cn('px-4 pt-3', which === 'deadline' && 'pb-4')}
      onsubmit={(e) => {
        e.preventDefault();
        const t = parseTime(new FormData(e.currentTarget).get('time')?.toString() ?? '');
        if (t) setTime(which, t);
      }}
    >
      <input
        name="time"
        class="bg-fill-quiet focus-ring h-8 w-full rounded-control px-3 text-meta placeholder:text-muted-foreground"
        placeholder={m.time_placeholder()}
        aria-label={m.type_time()}
        autocomplete="off"
      />
    </form>
  {/if}
  {#if due?.time}
    <TimePanel
      value={due.time}
      kind={which}
      large={phone.current}
      bare
      onlive={(t) => setTime(which, t)}
      onpick={(t) => setTime(which, t)}
    />
  {/if}
{/snippet}

<!-- The phone's length: equal tiles, and Custom typed in its tile's place; then what it comes to -->
{#snippet phoneDuration(at: Due)}
  {@const presets = at.time ? PHONE_DURATIONS : DAY_DURATIONS}
  {@const other = pickedLen !== null && !presets.includes(pickedLen)}
  <div class="flex flex-col gap-2 px-4 pt-3 pb-3">
    <div class="text-muted-foreground text-sm font-medium">{m.duration()}</div>
    <div
      class={cn('grid gap-2', at.time ? 'grid-cols-4' : 'grid-cols-3')}
      role="radiogroup"
      aria-label={m.duration()}
    >
      {#each [null, ...presets] as d (d)}
        <button
          type="button"
          role="radio"
          aria-checked={pickedLen === d}
          class={cn(
            'bg-fill-quiet focus-ring h-10 rounded-control text-sm tabular-nums',
            dense && 'hover:bg-accent h-7 text-meta',
            // (The picked one keeps its fill under the pointer: the hover's grey under its light
            // text was unreadable in dark mode)
            pickedLen === d && 'bg-state text-state-foreground hover:bg-state',
          )}
          onclick={() => {
            customLen = false;
            onchange({ duration: d });
          }}>{d === null ? m.value_none() : durationLabel(d)}</button
        >
      {/each}
      <!-- Any other length, typed: "75", "1:15", "1h 15m" (vIohy5ee) -->
      {#if customLen}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class={cn(
            'bg-fill-quiet focus-ring h-10 min-w-0 rounded-control px-2 text-center text-sm tabular-nums placeholder:text-muted-foreground',
            dense && 'h-7 text-meta',
          )}
          placeholder={m.duration_custom()}
          aria-label={m.duration_custom()}
          data-testid="duration-custom"
          autofocus
          onkeydown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
          onblur={(e) => {
            const d = parseDuration(e.currentTarget.value);
            if (d) onchange({ duration: d });
            customLen = false;
          }}
        />
      {:else}
        <button
          type="button"
          role="radio"
          aria-checked={other}
          class={cn(
            'bg-fill-quiet focus-ring h-10 truncate rounded-control px-1 text-sm tabular-nums',
            dense && 'hover:bg-accent h-7 text-meta',
            other && 'bg-state text-state-foreground hover:bg-state',
          )}
          data-testid="duration-other"
          onclick={() => (customLen = true)}
          >{other && pickedLen !== null ? durationLabel(pickedLen) : m.duration_custom()}</button
        >
      {/if}
    </div>
    <p class="pt-1 text-sm font-semibold tabular-nums" data-testid="time-span">{span}</p>
  </div>
{/snippet}

{#snippet startCalendar(large: boolean)}
  <div class={cn('px-4 pt-3 pb-2', !large && 'pb-3', large && 'pt-2')}>
    <DueCalendar
      value={start?.date ?? null}
      start={start?.date ?? null}
      deadline={deadline?.date ?? null}
      through={start && !start.time && duration && duration > 24 * 60
        ? addDays(start.date, Math.ceil(duration / (24 * 60)) - 1)
        : null}
      onpick={setStart}
      large={large && !dense}
    />
  </div>
{/snippet}

<!-- A page's head: Back (or, beside a chip, only its title), and Remove on the deadline's. -->
{#snippet pageHead(large: boolean, p: Panel)}
  {#if p !== 'main' && large}
    <!-- On the phone no head row: where you are, which also goes back; Done is at the bottom -->
    <button
      type="button"
      class="text-muted-foreground focus-ring flex h-9 items-center gap-1 self-start rounded-control ps-2.5 pe-3 text-sm font-medium [&_svg]:size-4"
      aria-label="{m.action_back()}: {TITLES[p]}"
      data-panel-back
      onclick={() => void show(parentOf(p))}
    >
      <ChevronLeft />
      {#if p === 'deadline'}<Hourglass class="text-destructive size-3.5!" />{/if}
      {TITLES[p]}
    </button>
  {:else if p !== 'main'}
    <div
      class={cn(
        'flex items-center gap-1 px-1.5 py-1.5',
        large && 'px-2 pe-4 pt-1',
        cascaded && p !== 'deadline-time' && 'h-11 px-3.5 py-0',
      )}
    >
      {#if !cascaded || p === 'deadline-time'}
        <Button
          variant="ghost"
          size="icon"
          class="text-muted-foreground"
          aria-label={m.action_back()}
          data-panel-back
          onclick={() => void show(parentOf(p))}
        >
          <ChevronLeft />
        </Button>
      {/if}
      {#if p === 'deadline'}<Hourglass class="text-destructive size-4" />{/if}
      <span class={cn('flex-1 text-sm font-medium', large && 'text-base font-semibold')}
        >{TITLES[p]}</span
      >
      {#if p === 'deadline' && deadline && !large}
        <Button
          variant="ghost"
          size="sm"
          class="text-destructive"
          data-testid="remove-deadline"
          onclick={removeDeadline}>{m.remove_deadline()}</Button
        >
      {/if}
    </div>
    {#if !large}<div class="border-t"></div>{/if}
  {/if}
{/snippet}

<!--
  The deadline's page, built like Wann (the user, 2026-12-03): four quick days, its own calendar
  (the start marked), what it comes to in words, and its time and reminders as pages of their own.
-->
{#snippet deadlinePage(large: boolean)}
  <div
    class={cn('grid grid-cols-4 gap-1 px-3 pt-2', large && 'gap-2 px-4 pt-1')}
    role="group"
    aria-label={m.deadline_must()}
    data-testid="deadline-page"
  >
    {#each deadlineTiles as t (t.label)}
      {@const on = deadline?.date === t.date}
      <button
        type="button"
        class={cn(
          'hover:bg-accent focus-ring label-cap flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-control text-xs font-medium',
          large && 'bg-fill-quiet text-meta',
          large && dense && 'h-12',
          on && 'bg-destructive hover:bg-destructive text-white',
        )}
        aria-pressed={on}
        onclick={() => quickDeadline(t.date)}
      >
        <span class="max-w-full truncate px-1">{t.label}</span>
        <span class={cn('text-xs font-normal', on ? 'opacity-80' : 'text-muted-foreground')}
          >{t.note}</span
        >
      </button>
    {/each}
  </div>
  <div class={cn('px-4 pt-2 pb-1', large && 'pt-2')}>
    <DueCalendar
      value={deadline?.date ?? null}
      picking="deadline"
      start={start?.date ?? null}
      deadline={deadline?.date ?? null}
      onpick={setDeadline}
      large={large && !dense}
    />
  </div>
  {#if deadline}
    <p
      class={cn(
        'text-destructive px-4 pb-2 text-xs',
        large && 'text-sm',
        late && 'text-foreground',
      )}
      data-testid="deadline-words"
    >
      {longDate(deadline.date, today)}{deadline.time
        ? `, ${timeLabel(deadline.time)}`
        : ''}{countdown ? ` · ${countdown}` : ''}
    </p>
  {/if}
  {#if large}
    <div class="grid grid-cols-2 gap-2 px-4 pt-1 pb-3">
      {#each deadlineChips as c (c.name)}
        {@render tile({ ...c, red: !late, onclick: () => show(c.name) })}
      {/each}
    </div>
  {:else}
    <div class="border-t"></div>
    <div class="flex flex-col p-1.5">
      {#each deadlineChips as c (c.name)}
        <button
          type="button"
          class={menuRow(false)}
          data-row={c.name}
          disabled={c.disabled}
          onclick={() => show(c.name)}
        >
          <c.icon class="text-muted-foreground" />
          <span class="shrink-0">{c.label}</span>
          <span
            class={cn('min-w-0 flex-1 truncate text-end', !c.value && 'text-muted-foreground')}
            data-testid="{c.name}-value">{c.value ?? m.value_none()}</span
          >
          <ChevronRight class="text-muted-foreground" />
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet subPanel(large: boolean, p: Panel)}
  {#if p !== 'main'}
    {@render pageHead(large, p)}
    {#if p === 'time' && large}
      {@render timeChoice('start')}
      {#if start}{@render phoneDuration(start)}{/if}
    {:else if p === 'time'}
      <TimePanel
        value={start?.time ?? null}
        kind="start"
        onpick={(t) => {
          setTime('start', t);
          void show('main');
        }}
      />
      {#if start}
        <!-- Its length: minutes and hours with a time, days without one (a task over several
             days, vIohy5ee) -->
        {@const presets = start.time ? DURATIONS : DAY_DURATIONS}
        <div class="border-t"></div>
        <div class="px-3 pt-2.5 pb-3">
          <div class="text-muted-foreground pb-2 text-xs font-medium">{m.duration()}</div>
          <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={m.duration()}>
            {#each [null, ...presets, ...(pickedLen !== null && !presets.includes(pickedLen) ? [pickedLen] : [])] as d (d)}
              <button
                type="button"
                role="radio"
                aria-checked={pickedLen === d}
                class={cn(
                  'hover:bg-accent focus-ring h-8 rounded-pill border px-3 text-meta tabular-nums',
                  pickedLen === d && 'bg-state text-state-foreground border-state hover:bg-state',
                )}
                onclick={() => onchange({ duration: d })}
                >{d === null ? m.value_none() : durationLabel(d)}</button
              >
            {/each}
            <!-- Any other length, typed: "75", "1:15", "1h 15m" (vIohy5ee) -->
            <input
              class="focus-ring h-8 w-24 rounded-pill border bg-transparent px-3 text-meta tabular-nums placeholder:text-muted-foreground"
              placeholder={m.duration_custom()}
              aria-label={m.duration_custom()}
              data-testid="duration-custom"
              onkeydown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const d = parseDuration(e.currentTarget.value);
                if (d) {
                  onchange({ duration: d });
                  e.currentTarget.value = '';
                }
              }}
              onblur={(e) => {
                const d = parseDuration(e.currentTarget.value);
                if (d) onchange({ duration: d });
                e.currentTarget.value = '';
              }}
            />
          </div>
        </div>
      {/if}
    {:else if p === 'reminder'}
      <div class="flex flex-col pb-1">
        {#if start}
          <ReminderPanel
            anchor="start"
            due={start}
            {reminders}
            large={large && !dense}
            {evening}
            onchange={(r) => onchange({ reminders: r })}
          />
        {/if}
      </div>
    {:else if p === 'repeat'}
      <RepeatPanel
        value={repeat}
        start={start?.date ?? null}
        large={large && !dense}
        onchange={(r) => {
          // A rule on the month's last day moves the start there, so this occurrence is on it too.
          const end = r?.last && start ? monthEnd(start.date) : null;
          onchange({
            repeat: r,
            ...(end && start && end !== start.date ? { start: { ...start, date: end } } : {}),
          });
        }}
      />
    {:else if p === 'deadline'}
      {@render deadlinePage(large)}
    {:else if p === 'deadline-reminder'}
      {#if deadline}
        <div class="flex flex-col pb-1">
          <ReminderPanel
            anchor="deadline"
            due={deadline}
            reminders={deadlineReminders}
            large={large && !dense}
            onchange={(r) => onchange({ deadlineReminders: r })}
          />
        </div>
      {/if}
    {:else if large}
      {@render timeChoice('deadline')}
    {:else}
      <TimePanel
        value={deadline?.time ?? null}
        kind="deadline"
        onpick={(t) => {
          setTime('deadline', t);
          void show('deadline');
        }}
      />
    {/if}
  {/if}
{/snippet}

<!-- Done at the thumb (the sheet rides above the keyboard, so it does too), what clears on the
   left, its text in line with the buttons' above (the user, 2026-12-02); the desktop menu too
   (2026-12-03) -->
{#snippet doneBar(p: Panel)}
  <div
    class={cn(
      'flex shrink-0 items-center gap-6 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]',
      // On a layer of its own for good, as the sheet's other parts: clipResize slides the sheet
      // past it on a page change, and a layer made only for that went as the motion ended.
      !dense && 'will-change-transform',
      dense && 'px-3 pt-1 pb-3',
    )}
    data-testid="when-bar"
  >
    {#if p === 'main'}
      <button
        type="button"
        class={cn(
          'text-destructive focus-ring h-control rounded-control ps-3.5 pe-1 text-sm font-medium disabled:invisible',
          dense && 'ps-3 text-meta',
        )}
        disabled={!many && !given && !someday && !deadline}
        aria-label={m.remove_dates()}
        onclick={clear}>{m.action_clear()}</button
      >
    {:else if p === 'deadline' && deadline}
      <button
        type="button"
        class={cn(
          'text-destructive focus-ring h-control truncate rounded-control ps-3.5 pe-1 text-sm font-medium',
          dense && 'ps-3 text-meta',
        )}
        data-testid="remove-deadline"
        onclick={removeDeadline}>{m.remove_deadline()}</button
      >
    {/if}
    <!-- On a page it goes back to Wann (edits saved at once), on Wann it closes -->
    <Button
      class={cn('ms-auto w-24 rounded-control [&_svg]:size-4.5', dense && 'w-16 [&_svg]:size-4')}
      aria-label={m.action_done()}
      data-testid={p === 'main' ? 'when-done' : 'page-done'}
      onclick={() => (p === 'main' ? (open = false) : pageDone(p))}
      ><Check class="stroke-[2.5]" /></Button
    >
  </div>
{/snippet}

{#if phone.current}
  {#if !at}{@render trigger({ onclick: () => (open = true) })}{/if}
  <BottomSheet bind:open bind:ref={sheet} {label} class="text-row" testid="due-editor">
    <!-- Its parts each on a layer of their own for good (`*:will-change-transform`): slideIn
         moves them one by one, and when layers made only for that ended, Chrome on a phone folded
         them back into the scroller's, drew that empty for a frame and painted the calendar anew:
         the flicker at the end of Back (aZ8gNxiF). The scroller too, which clipResize
         counter-slides: Chrome 133 (the emulator's) gave it a layer only for that and dropped it
         at the end (MonerayY). -->
    <div
      bind:this={body}
      class={cn(
        'flex min-h-0 flex-col overflow-y-auto overscroll-contain will-change-transform *:will-change-transform',
        // Never sideways: a page sliding in from the side overflowed it, a scrollbar for the
        // length of the slide (2vuEaFFg). (It's a scroller, so it clipped there already.)
        'overflow-x-hidden',
      )}
      data-sheet-scroll
      data-panel={panel}
    >
      {#if panel === 'main'}
        <!-- No title row: the sheet starts with what you type (the user, 2026-12-02) -->
        {@render typedField(true)}
        {#if typed.trim()}{@render typedReading()}{:else}{@render quickTiles(true)}{/if}
        {@render startCalendar(true)}
        {@render chipRow(true)}
      {:else}
        {@render subPanel(true, panel)}
      {/if}
    </div>
    {@render doneBar(panel)}
  </BottomSheet>
{:else}
  <Popover.Root bind:open>
    {#if !at}
      <Popover.Trigger>
        {#snippet child({ props })}{@render trigger(props)}{/snippet}
      </Popover.Trigger>
    {/if}
    <!-- The menu's surface is its content, which a clip resizes (with the islands, its glass:
         islands.css); its shadow is a layer of its own behind it, whose edge moves with the clip
         (a filter around both would hide the page from the glass's blur: rYurWYAp). -->
    <Popover.Content
      class={cn(
        'relative w-[24rem] gap-0 p-0',
        'bg-transparent shadow-none ring-0',
        // Its shadow layer sits outside its box: no clip here, the surface scrolls itself. And
        // no fade here: a parent at an opacity below 1 hides the page from the surface's blur,
        // so the surface and its shadow fade themselves (rYurWYAp).
        'max-h-none overflow-visible',
      )}
      fade={false}
      align="start"
      customAnchor={at}
      data-testid="due-editor"
    >
      <div
        bind:this={shadow}
        class={cn(
          'rounded-control pointer-events-none absolute inset-0 [box-shadow:var(--shadow-float)]',
          FADE,
        )}
        aria-hidden="true"
        data-due-shadow
      ></div>
      <div
        bind:this={body}
        class={cn(
          'relative flex max-h-(--bits-floating-available-height) flex-col overflow-y-auto',
          'bg-popover ring-outline rounded-control ring-1 ring-inset',
          FADE,
        )}
        data-probe="due-surface"
        data-due-surface
        data-due-menu
        data-panel={panel}
        {@attach smoothResize(() => shadow)}
      >
        <!-- The phone sheet's look on desktops too (the user, 2026-12-03); typing stays -->
        {#if panel === 'main' || cascaded}
          <div class="flex flex-col pt-4">
            {@render typedField(true)}
            {#if typed.trim()}{@render typedReading()}{:else}{@render quickTiles(true)}{/if}
            {@render startCalendar(true)}
            {@render chipRow(true)}
          </div>
          {@render doneBar('main')}
          {#if cascaded}
            <!-- The chip's page, a menu of its own beside the chip (nested: a click in it keeps
                 the main one open). Escape or a click elsewhere, the main menu too, closes only
                 it. One per chip: another chip's opens fresh under that chip, not moved there from
                 the last one's spot (the user, 2026-12-03). -->
            {#key anchor}
              <Popover.Root
                open={panel !== 'main'}
                onOpenChange={(o) => {
                  if (!o) panel = 'main';
                }}
              >
                <Popover.Content
                  customAnchor={anchor}
                  side="bottom"
                  align="start"
                  sideOffset={4}
                  collisionPadding={popoverMargin()}
                  class="relative w-[22rem] max-h-none gap-0 overflow-visible bg-transparent p-0 shadow-none ring-0"
                  data-testid="due-editor"
                  data-due-panel
                  data-panel={panel}
                  onInteractOutside={(e) => {
                    // Its own chip toggles it itself.
                    if (anchor && e.target instanceof Node && anchor.contains(e.target))
                      e.preventDefault();
                  }}
                  onCloseAutoFocus={(e) => {
                    e.preventDefault();
                    if (open) anchor?.focus();
                  }}
                >
                  <!-- Its shadow a layer of its own, as the menu's: a resize clips the surface, and
                     a shadow of the surface's own went and came back with it (the user, 2026-12-03) -->
                  <div
                    bind:this={besideShadow}
                    class="rounded-control pointer-events-none absolute inset-0 [box-shadow:var(--shadow-float)]"
                    aria-hidden="true"
                    data-due-shadow
                  ></div>
                  <div
                    class="bg-popover ring-outline relative max-h-(--bits-floating-available-height) overflow-y-auto rounded-control ring-1 ring-inset"
                    data-due-surface
                    data-due-menu
                  >
                    <div class="flex flex-col pt-2" {@attach smoothResize(() => besideShadow)}>
                      {@render subPanel(true, beside)}
                      <!-- Cancel undoes what was changed here, ✓ keeps it (the user, 2026-12-03) -->
                      <div class="flex items-center gap-2 px-3 pt-1 pb-3">
                        <button
                          type="button"
                          class="text-muted-foreground hover:text-foreground focus-ring h-control rounded-control px-3 text-meta font-medium"
                          data-testid="page-cancel"
                          onclick={cancelPage}>{m.action_cancel()}</button
                        >
                        <Button
                          class="ms-auto w-16 rounded-control [&_svg]:size-4"
                          aria-label={m.action_done()}
                          data-testid="page-done"
                          onclick={() => pageDone(beside)}><Check class="stroke-[2.5]" /></Button
                        >
                      </div>
                    </div>
                  </div>
                </Popover.Content>
              </Popover.Root>
            {/key}
          {/if}
        {:else}
          <div class="flex flex-col pt-2">{@render subPanel(true, panel)}</div>
          {@render doneBar(panel)}
        {/if}
      </div>
    </Popover.Content>
  </Popover.Root>
{/if}
