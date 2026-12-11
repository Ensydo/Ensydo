<script lang="ts">
  import { onMount, type Component, type Snippet } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import Archive from '@lucide/svelte/icons/archive';
  import Bell from '@lucide/svelte/icons/bell';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Coffee from '@lucide/svelte/icons/coffee';
  import Dumbbell from '@lucide/svelte/icons/dumbbell';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Flame from '@lucide/svelte/icons/flame';
  import Footprints from '@lucide/svelte/icons/footprints';
  import GlassWater from '@lucide/svelte/icons/glass-water';
  import Minus from '@lucide/svelte/icons/minus';
  import Moon from '@lucide/svelte/icons/moon';
  import Pause from '@lucide/svelte/icons/pause';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Phone from '@lucide/svelte/icons/phone';
  import Plus from '@lucide/svelte/icons/plus';
  import PersonStanding from '@lucide/svelte/icons/person-standing';
  import Sprout from '@lucide/svelte/icons/sprout';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import Sun from '@lucide/svelte/icons/sun';
  import Target from '@lucide/svelte/icons/target';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { shiftDate } from '@ensydo/core';
  import { colorText } from '#lib/lists.js';
  import { cn } from '#lib/utils.js';

  /**
   * Mockup for task OP4jSZZz: how the habit features from the research (notes on a
   * day, amounts with a unit, "at most" limits, pausing, monthly and every-N-days goals, a
   * forgiving strength score, time-of-day groups) fit in without making habits harder to use.
   * Everything is drawn here on demo data with its own small model; nothing is saved. A phone
   * (the default) and a desktop frame, with a tour of the screens and notes beside it.
   */

  // ---- The model as it would become -------------------------------------------------------

  /** How often: today's four kinds become five, monthly and "every N days" new */
  type Freq =
    | { kind: 'daily' }
    | { kind: 'days'; days: number[] }
    | { kind: 'week'; n: number }
    | { kind: 'month'; n: number }
    | { kind: 'every'; n: number };
  /** What a day needs: a check (today's default), at least an amount, or at most one (a limit) */
  type Amount = { mode: 'check' } | { mode: 'least' | 'most'; n: number; unit: string };
  type Day = { v: number; skipped?: boolean; note?: string };
  type Habit = {
    id: string;
    name: string;
    icon: Component;
    color: string;
    freq: Freq;
    amount: Amount;
    category: string | null;
    reminders: string[];
    pausedUntil: string | null;
    days: Record<string, Day>;
  };

  const today = new Date().toLocaleDateString('sv');
  const wd = (d: string) => new Date(`${d}T12:00`).getDay();
  const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const short = (d: string) =>
    d === today
      ? 'Today'
      : d === shiftDate(today, -1)
        ? 'Yesterday'
        : new Date(`${d}T12:00`).toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          });
  const dayMonth = (d: string) =>
    new Date(`${d}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  const CATEGORIES = [
    { id: 'morning', name: 'Morning', icon: Sun },
    { id: 'evening', name: 'Evening', icon: Moon },
  ];

  /** A seeded random history, the same on every load */
  function demo(
    h: Omit<Habit, 'days' | 'reminders' | 'pausedUntil'> & Partial<Habit>,
    rate: number,
    seed: number,
    notes: Record<number, string> = {},
  ): Habit {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const days: Record<string, Day> = {};
    for (let i = 1; i < 380; i++) {
      const d = shiftDate(today, -i);
      const r = rnd();
      const a = h.amount;
      if (a.mode === 'most') {
        days[d] = { v: r < rate ? Math.floor(rnd() * (a.n + 1)) : a.n + 1 };
      } else if (a.mode === 'least') {
        if (r < rate) days[d] = { v: a.n + (rnd() < 0.3 ? Math.round(a.n * 0.2) : 0) };
        else if (r < rate + 0.15) days[d] = { v: Math.ceil(a.n * rnd() * 0.8) };
      } else if (r < rate) days[d] = { v: 1 };
      else if (r < rate + 0.03) days[d] = { v: 0, skipped: true };
    }
    for (const [ago, note] of Object.entries(notes)) {
      const d = shiftDate(today, -Number(ago));
      days[d] = { ...(days[d] ?? { v: 0 }), note };
    }
    return { reminders: [], pausedUntil: null, ...h, days };
  }

  let habits = $state<Habit[]>([
    demo(
      {
        id: 'stretch',
        name: 'Stretch',
        icon: PersonStanding,
        color: 'green',
        freq: { kind: 'daily' },
        amount: { mode: 'check' },
        category: 'morning',
        reminders: ['07:30'],
      },
      0.86,
      7,
    ),
    demo(
      {
        id: 'water',
        name: 'Drink water',
        icon: GlassWater,
        color: 'blue',
        freq: { kind: 'daily' },
        amount: { mode: 'least', n: 8, unit: 'glasses' },
        category: 'morning',
      },
      0.6,
      11,
    ),
    demo(
      {
        id: 'read',
        name: 'Read',
        icon: BookOpen,
        color: 'orange',
        freq: { kind: 'daily' },
        amount: { mode: 'least', n: 20, unit: 'pages' },
        category: 'evening',
        reminders: ['21:30'],
      },
      0.72,
      23,
      { 1: 'Finished part one of Piranesi', 4: 'Only on the train', 9: 'Started Piranesi' },
    ),
    demo(
      {
        id: 'phone',
        name: 'No phone in bed',
        icon: Moon,
        color: 'purple',
        freq: { kind: 'days', days: [0, 1, 2, 3, 4] },
        amount: { mode: 'check' },
        category: 'evening',
      },
      0.55,
      3,
    ),
    demo(
      {
        id: 'coffee',
        name: 'Coffee',
        icon: Coffee,
        color: 'amber',
        freq: { kind: 'daily' },
        amount: { mode: 'most', n: 2, unit: 'cups' },
        category: null,
      },
      0.8,
      17,
      { 3: 'Three: long night before the release' },
    ),
    demo(
      {
        id: 'run',
        name: 'Run',
        icon: Footprints,
        color: 'red',
        freq: { kind: 'week', n: 3 },
        amount: { mode: 'check' },
        category: null,
      },
      0.42,
      5,
      { 2: '5 km, knee fine' },
    ),
    demo(
      {
        id: 'call',
        name: 'Call Mum',
        icon: Phone,
        color: 'pink',
        freq: { kind: 'month', n: 2 },
        amount: { mode: 'check' },
        category: null,
      },
      0.07,
      13,
    ),
    demo(
      {
        id: 'plants',
        name: 'Water the plants',
        icon: Sprout,
        color: 'teal',
        freq: { kind: 'every', n: 4 },
        amount: { mode: 'check' },
        category: null,
      },
      0.25,
      29,
    ),
    demo(
      {
        id: 'gym',
        name: 'Gym',
        icon: Dumbbell,
        color: 'indigo',
        freq: { kind: 'week', n: 2 },
        amount: { mode: 'check' },
        category: null,
        pausedUntil: shiftDate(today, 12),
      },
      0.5,
      31,
    ),
  ]);
  // Gym is paused since a few days ago (a knee): those days read as paused.
  const PAUSED_FROM: Record<string, string> = { gym: shiftDate(today, -4) };

  const byId = (id: string | null) => habits.find((h) => h.id === id) ?? null;

  // ---- Days, goals and stats --------------------------------------------------------------

  const paused = (h: Habit, d: string) =>
    !!h.pausedUntil && d >= (PAUSED_FROM[h.id] ?? today) && d <= h.pausedUntil;
  const dueOn = (h: Habit, d: string) => h.freq.kind !== 'days' || h.freq.days.includes(wd(d));
  const value = (h: Habit, d: string) => h.days[d]?.v ?? 0;
  /** done · partial · missed · over (past a limit) · off (not due, skipped, paused) · open (today, not yet) */
  type State = 'done' | 'partial' | 'missed' | 'over' | 'off' | 'open';
  function stateOf(h: Habit, d: string): State {
    if (paused(h, d) || h.days[d]?.skipped || !dueOn(h, d)) return 'off';
    const v = value(h, d);
    const a = h.amount;
    if (a.mode === 'most') return v > a.n ? 'over' : d === today ? 'open' : 'done';
    const target = a.mode === 'check' ? 1 : a.n;
    if (v >= target) return 'done';
    if (v > 0) return 'partial';
    if (d === today) return 'open';
    // Week, month and every-N habits don't need every day.
    return h.freq.kind === 'week' || h.freq.kind === 'month' || h.freq.kind === 'every'
      ? 'off'
      : 'missed';
  }
  const doneOn = (h: Habit, d: string) => {
    const s = stateOf(h, d);
    return s === 'done' || (s === 'open' && h.amount.mode === 'most');
  };

  function periodCount(h: Habit, from: string) {
    let n = 0;
    for (let d = from; d <= today; d = shiftDate(d, 1)) if (doneOn(h, d)) n++;
    return n;
  }
  const weekStart = (d: string) => shiftDate(d, -((wd(d) + 6) % 7));
  const monthStart = (d: string) => `${d.slice(0, 8)}01`;

  /** The streak in the habit's own unit: days, weeks, months, or rounds of N days */
  function streak(h: Habit): { n: number; unit: string } {
    if (h.freq.kind === 'week' || h.freq.kind === 'month') {
      const { n: need, kind } = h.freq;
      let n =
        periodCount(h, kind === 'week' ? weekStart(today) : monthStart(today)) >= need ? 1 : 0;
      let start = kind === 'week' ? weekStart(today) : monthStart(today);
      for (let i = 0; i < 60; i++) {
        const end = shiftDate(start, -1);
        start = kind === 'week' ? weekStart(end) : monthStart(end);
        let c = 0;
        let off = true;
        for (let d = start; d <= end; d = shiftDate(d, 1)) {
          if (doneOn(h, d)) c++;
          if (!paused(h, d)) off = false;
        }
        if (off) continue;
        if (c < need) break;
        n++;
      }
      return { n, unit: kind === 'week' ? 'weeks' : 'months' };
    }
    if (h.freq.kind === 'every') {
      let n = 0;
      let gap = 0;
      for (let i = 0; i < 365; i++) {
        const d = shiftDate(today, -i);
        if (doneOn(h, d)) {
          n++;
          gap = 0;
        } else if (++gap > h.freq.n && i > 0) break;
      }
      return { n, unit: 'times' };
    }
    let n = doneOn(h, today) && h.amount.mode !== 'most' ? 1 : 0;
    for (let i = 1; i < 380; i++) {
      const s = stateOf(h, shiftDate(today, -i));
      if (s === 'off') continue;
      if (s !== 'done') break;
      n++;
    }
    return { n, unit: 'days' };
  }

  /**
   * Strength, like Loop's: a moving average that a miss lowers a bit and a done day raises a
   * bit, so one bad day doesn't wipe out a good month. Off days leave it as it is.
   */
  function strengthSeries(h: Habit, days = 380): number[] {
    const out: number[] = [];
    let s = 0;
    const alpha = 1 / 14;
    for (let i = days - 1; i >= 0; i--) {
      const d = shiftDate(today, -i);
      const st = stateOf(h, d);
      if (
        st === 'off' &&
        h.freq.kind !== 'week' &&
        h.freq.kind !== 'month' &&
        h.freq.kind !== 'every'
      ) {
        out.push(s);
        continue;
      }
      let x = st === 'done' ? 1 : st === 'partial' ? 0.5 : 0;
      if (h.freq.kind === 'week') x = doneOn(h, d) ? 1 : 1 - h.freq.n / 7;
      if (h.freq.kind === 'month') x = doneOn(h, d) ? 1 : 1 - h.freq.n / 30;
      if (h.freq.kind === 'every') x = doneOn(h, d) ? 1 : 1 - 1 / h.freq.n;
      if (st === 'open') x = s;
      s = s + alpha * (x - s);
      out.push(s);
    }
    return out;
  }
  const strength = (h: Habit) => Math.round((strengthSeries(h, 120).at(-1) ?? 0) * 100);

  const unitLabel = (a: Amount, n: number) =>
    a.mode === 'check'
      ? ''
      : n === 1
        ? a.unit.replace(/(es|s)$/, '').replace(/glass$/, 'glass')
        : a.unit;

  function freqLabel(f: Freq): string {
    switch (f.kind) {
      case 'daily':
        return 'Every day';
      case 'days':
        if (f.days.length === 7) return 'Every day';
        if ([0, 1, 2, 3, 4].every((d) => f.days.includes(d)) && f.days.length === 5)
          return 'Sun–Thu';
        if ([1, 2, 3, 4, 5].every((d) => f.days.includes(d)) && f.days.length === 5)
          return 'Mon–Fri';
        return [1, 2, 3, 4, 5, 6, 0]
          .filter((d) => f.days.includes(d))
          .map((d) => WD[d])
          .join(' ');
      case 'week':
        return `${f.n}× a week`;
      case 'month':
        return `${f.n}× a month`;
      case 'every':
        return `Every ${f.n} days`;
    }
  }
  function amountLabel(a: Amount): string {
    if (a.mode === 'check') return 'check off';
    if (a.mode === 'most')
      return a.n === 0 ? `no ${a.unit}` : `at most ${a.n} ${unitLabel(a, a.n)}`;
    return `${a.n} ${unitLabel(a, a.n)}`;
  }
  /** The one line under a habit's name: "Every day · 8 glasses" */
  const goalLine = (h: Habit) =>
    h.amount.mode === 'check'
      ? freqLabel(h.freq)
      : `${freqLabel(h.freq)} · ${amountLabel(h.amount)}`;

  /** Progress for the period habits ("2/3 this week") */
  function periodLine(h: Habit): string | null {
    if (h.freq.kind === 'week') return `${periodCount(h, weekStart(today))}/${h.freq.n} this week`;
    if (h.freq.kind === 'month')
      return `${periodCount(h, monthStart(today))}/${h.freq.n} this month`;
    if (h.freq.kind === 'every') {
      let last = 0;
      while (last < 60 && !doneOn(h, shiftDate(today, -last))) last++;
      const left = h.freq.n - last;
      return left > 0 ? `next in ${left} ${left === 1 ? 'day' : 'days'}` : 'due today';
    }
    return null;
  }

  /** Small amounts count up with a tap, like today's count habits; big ones open the day card */
  const tapCounts = (h: Habit) => h.amount.mode !== 'check' && h.amount.n <= 10;

  function setDay(id: string, d: string, change: Partial<Day>) {
    const h = byId(id);
    if (!h) return;
    const next = { v: 0, ...h.days[d], ...change };
    h.days = { ...h.days, [d]: next };
  }
  function tapCheck(h: Habit) {
    if (h.amount.mode === 'check')
      setDay(h.id, today, { v: value(h, today) ? 0 : 1, skipped: false });
    else if (tapCounts(h)) {
      const v = value(h, today);
      // Up to the goal and then back to 0, like today's count habits; limits count on.
      setDay(h.id, today, {
        v: h.amount.mode === 'least' && v >= h.amount.n ? 0 : v + 1,
        skipped: false,
      });
    } else openDay(h.id, today);
  }

  // ---- What's open in the mock ------------------------------------------------------------

  let device = $state<'phone' | 'desktop'>('phone');
  let screen = $state<'list' | 'details'>('list');
  let selected = $state<string | null>('read');
  let dayCard = $state<{ id: string; date: string } | null>(null);
  let menuOpen = $state(false);
  let pauseFor = $state<string | null>(null);
  let historyTab = $state<'month' | 'year' | 'trend'>('month');
  let tour = $state('list');

  // The editor's state
  let editing = $state<string | null>(null); // a habit's id, 'new', or null
  let eName = $state('');
  let eFreq = $state<Freq>({ kind: 'daily' });
  let eAmount = $state<Amount>({ mode: 'check' });
  let eCategory = $state<string | null>(null);
  let eReminders = $state<string[]>([]);
  let eOpen = $state<'freq' | 'amount' | null>(null);
  let eMoreFreq = $state(false);
  let eMore = $state(false);

  function openEditor(id: string | 'new') {
    const h = id === 'new' ? null : byId(id);
    editing = id;
    eName = h?.name ?? '';
    eFreq = h ? $state.snapshot(h.freq) : { kind: 'daily' };
    eAmount = h ? $state.snapshot(h.amount) : { mode: 'check' };
    eCategory = h?.category ?? null;
    eReminders = h ? [...h.reminders] : [];
    eOpen = null;
    eMoreFreq = eFreq.kind === 'month' || eFreq.kind === 'every';
    eMore = false;
  }
  function saveEditor() {
    if (!eName.trim()) return;
    if (editing === 'new') {
      habits.push({
        id: `new-${habits.length}`,
        name: eName.trim(),
        icon: Target,
        color: 'blue',
        freq: $state.snapshot(eFreq),
        amount: $state.snapshot(eAmount),
        category: eCategory,
        reminders: eReminders,
        pausedUntil: null,
        days: {},
      });
    } else {
      const h = byId(editing);
      if (h)
        Object.assign(h, {
          name: eName.trim(),
          freq: $state.snapshot(eFreq),
          amount: $state.snapshot(eAmount),
          category: eCategory,
          reminders: eReminders,
        });
    }
    editing = null;
  }

  function openDay(id: string, date: string) {
    dayCard = { id, date };
  }
  function openDetails(id: string) {
    selected = id;
    screen = 'details';
    menuOpen = false;
  }
  function closeAll() {
    dayCard = null;
    menuOpen = false;
    pauseFor = null;
    editing = null;
  }

  const TOUR: { id: string; label: string; go: () => void }[] = [
    { id: 'list', label: 'Habits', go: () => (screen = 'list') },
    { id: 'new', label: 'New habit', go: () => openEditor('new') },
    {
      id: 'edit',
      label: 'Edit a limit',
      go: () => {
        openEditor('coffee');
        eOpen = 'amount';
      },
    },
    { id: 'day', label: 'Day card', go: () => openDay('read', today) },
    { id: 'details', label: 'Details', go: () => openDetails('read') },
    {
      id: 'trend',
      label: 'Strength',
      go: () => {
        openDetails('read');
        historyTab = 'trend';
      },
    },
    {
      id: 'pause',
      label: 'Pause',
      go: () => {
        openDetails('run');
        pauseFor = 'run';
      },
    },
  ];
  function goTour(id: string) {
    closeAll();
    historyTab = 'month';
    tour = id;
    TOUR.find((t) => t.id === id)?.go();
  }

  const NOTES: Record<string, { title: string; body: string[] }> = {
    list: {
      title: 'The Habits page: still one tap per habit',
      body: [
        'Rows look like today’s Week cards. The line under the name is the goal as one short sentence (“Every day · 8 glasses”), the same words the editor builds, so nothing new to learn.',
        'The check stays one tap. Check-off habits fill; small amounts (≤ 10, water) count up per tap like today’s count habits; big amounts (Read, 20 pages) open the day card to type the number. Limits (Coffee ≤ 2) start out fine and each tap adds one; over the limit turns the box red.',
        'Week, month and every-N habits say where they stand (“1/3 this week”, “next in 2 days”) instead of a streak alone.',
        'Paused habits (Gym) sink to the end, greyed, with “Paused until …” and Resume; no check, no reminders.',
        'A dot under a day means it has a note. Morning and Evening are the existing categories, now offered as suggestions (time-of-day groups need nothing more).',
      ],
    },
    new: {
      title: 'Create: three rows, as simple as today',
      body: [
        'Name, Goal, Reminders. That’s it by default. A new habit is “Every day · check off”: type a name and save.',
        'The goal is one sentence with two parts you tap: how often, and what counts. This replaces today’s four tabs (Daily / N a day / Weekly / Days), the − + stepper and the weekday row, and holds all the new goals without a new row.',
        'How often: Every day, Some days, Times a week. “More” reveals Times a month and Every N days, so the common three stay up front.',
        'What counts: Check off (default), An amount (number + unit: 8 glasses, 20 pages, 30 min, 2 L), or A limit (at most N; 0 = quit entirely). Timed habits are just “30 min”: no timer.',
        'More options: Category (with Morning / Evening suggestions) and Started on (for back-filling). Pause isn’t here: it’s a moment in time, so it’s in the habit’s menu.',
      ],
    },
    edit: {
      title: 'A limit: same sentence, other direction',
      body: [
        '“Every day · at most 2 cups”. Quitting (“no cigarettes”) is a limit of 0, not a separate habit type. No Build/Quit switch at the top that every new habit would have to answer.',
        'A limit day counts as done unless you go over, so an untouched past day is a good day and the streak grows on its own.',
      ],
    },
    day: {
      title: 'The day card: one place for a day',
      body: [
        'Today’s past-day behaviour has two modes: once-a-day habits cycle done → skipped → nothing per tap, count habits open a − + popover. Both become this one card: amount (or Done), Skip, and a note.',
        'It opens from any day in the history, from the check of big amounts, and on long-press / right-click of any check. Phones: a bottom sheet; desktop: a popover at the day.',
        'The note is one line per day (“Finished part one”). No mood emoji.',
        'In the Table view a tap still toggles straight away (that view is for speed); the card is a long-press there.',
      ],
    },
    details: {
      title: 'Details: fewer blocks, more to see',
      body: [
        'Today the details stack a year grid, three stat tiles and a month calendar. Here: one history card with Month / Year / Strength tabs, so it’s one block instead of three.',
        'Top line: streak (in the habit’s own unit: days, weeks, months), strength, today’s check.',
        'Stats speak the unit: “412 pages in total”, “18 a day on average”.',
        'Notes: the days with a note, newest first, tap to open the day. Only shown when there are any.',
        '“Skip today” leaves the page body and joins Pause in the ⋯ menu (and the day card).',
      ],
    },
    trend: {
      title: 'Strength: forgiving instead of all-or-nothing',
      body: [
        'Like Loop’s habit strength: each done day nudges it up, each miss nudges it down a bit; skipped and paused days leave it alone. A broken streak after a good month still shows ~80 %, which is the cure for streak anxiety.',
        'It replaces the “30-day rate” tile (same idea, but jumpy). The chart shows the last 6 months.',
      ],
    },
    pause: {
      title: 'Pause: one action instead of skipping day after day',
      body: [
        'From the ⋯ menu: 1 week, 2 weeks, until a date, or until I resume. Paused days count like skipped ones: the streak carries over, no reminders, nothing missed.',
        'The habit goes greyed to the end of the list with Resume; it comes back on its own on the end date.',
        'Archive stays for habits you’re done with; pause is for a break.',
      ],
    },
  };
  const note = $derived(NOTES[tour] ?? NOTES.list!);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
  });

  let holder = $state(0);
  const FRAME = $derived(device === 'phone' ? { w: 360, h: 740 } : { w: 1100, h: 700 });
  const scale = $derived(holder ? Math.min(1, holder / FRAME.w) : 1);

  const visible = $derived([
    ...habits.filter((h) => !h.pausedUntil),
    ...habits.filter((h) => h.pausedUntil),
  ]);
  const groups = $derived([
    ...CATEGORIES.map((c) => ({ ...c, habits: visible.filter((h) => h.category === c.id) })),
    { id: null, name: 'Other', icon: null, habits: visible.filter((h) => !h.category) },
  ]);
  const week = Array.from({ length: 7 }, (_, i) => shiftDate(today, i - 6));

  const fill = (s: State) =>
    s === 'done'
      ? 'bg-current'
      : s === 'partial'
        ? 'bg-current/35'
        : s === 'over'
          ? 'bg-red-500'
          : s === 'off'
            ? 'bg-muted-foreground/10'
            : s === 'open'
              ? 'ring-1 ring-current/50'
              : 'bg-muted-foreground/20';
</script>

<!-- ======================================================================================= -->
<!-- Pieces                                                                                    -->

{#snippet check(h: Habit, size: 'md' | 'lg' = 'md')}
  {@const v = value(h, today)}
  {@const st = stateOf(h, today)}
  {@const a = h.amount}
  {@const target = a.mode === 'check' ? 1 : a.n}
  <button
    type="button"
    class={cn(
      'relative flex shrink-0 items-center justify-center border-current font-semibold tabular-nums transition-colors',
      size === 'md'
        ? 'size-9 rounded-lg border-2 text-[11px]'
        : 'size-14 rounded-xl border-[2.5px] text-sm',
      st === 'done' && a.mode !== 'most' && 'bg-current',
      st === 'over' && 'border-red-500 bg-red-500',
      st === 'off' && 'border-muted-foreground/40',
    )}
    style={a.mode === 'least' && v > 0 && v < target
      ? `background: conic-gradient(color-mix(in oklab, currentColor 30%, transparent) ${(v / target) * 360}deg, transparent 0)`
      : undefined}
    aria-label="Check {h.name}"
    onclick={(e) => {
      e.stopPropagation();
      tapCheck(h);
    }}
    oncontextmenu={(e) => {
      e.preventDefault();
      e.stopPropagation();
      openDay(h.id, today);
    }}
  >
    {#if st === 'off'}
      <span class="text-muted-foreground text-[10px]">skip</span>
    {:else if a.mode === 'check'}
      {#if st === 'done'}<Check class="size-5 text-white" strokeWidth={3} />{/if}
    {:else if a.mode === 'most'}
      <span class={st === 'over' ? 'text-white' : 'text-foreground'}>{v}/{a.n}</span>
    {:else if st === 'done'}
      <Check class="size-5 text-white" strokeWidth={3} />
    {:else}
      <span class="text-foreground">{v}/{a.n}</span>
    {/if}
  </button>
{/snippet}

{#snippet weekDots(h: Habit)}
  <div class="flex gap-1">
    {#each week as d (d)}
      {@const s = stateOf(h, d)}
      <button
        type="button"
        class="flex flex-1 flex-col items-center gap-0.5"
        aria-label="{h.name}, {short(d)}"
        onclick={(e) => {
          e.stopPropagation();
          openDay(h.id, d);
        }}
      >
        <span class="text-muted-foreground text-[9px]">{WD[wd(d)]}</span>
        <span class={cn('h-5 w-full rounded-[5px]', fill(s), paused(h, d) && 'bg-stripes')}></span>
        <span
          class={cn('size-1 rounded-full', h.days[d]?.note ? 'bg-foreground/50' : 'bg-transparent')}
        ></span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet card(h: Habit)}
  {@const st = streak(h)}
  {@const period = periodLine(h)}
  <div
    class={cn(
      'bg-card flex min-w-0 cursor-pointer flex-col gap-2.5 rounded-xl border p-3',
      colorText(h.color),
      h.pausedUntil && 'opacity-60',
      device === 'desktop' && selected === h.id && screen === 'details' && 'ring-primary/60 ring-2',
    )}
    role="button"
    tabindex="0"
    onclick={() => openDetails(h.id)}
    onkeydown={(e) => e.key === 'Enter' && openDetails(h.id)}
  >
    <div class="flex items-center gap-3">
      <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-current/12">
        <h.icon class="size-5" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="text-foreground truncate text-sm font-medium">{h.name}</div>
        <div class="text-muted-foreground flex items-center gap-2 text-xs">
          {#if h.pausedUntil}
            <span class="flex items-center gap-1"
              ><Pause class="size-3" />Paused until {dayMonth(h.pausedUntil)}</span
            >
          {:else}
            <span class="truncate">{period ?? goalLine(h)}</span>
            {#if st.n > 0}
              <span class="text-foreground flex shrink-0 items-center gap-0.5"
                ><Flame class="size-3 text-orange-500" />{st.n}</span
              >
            {/if}
          {/if}
        </div>
      </div>
      {#if h.pausedUntil}
        <Button
          size="sm"
          variant="outline"
          class="text-foreground h-8"
          onclick={(e: MouseEvent) => {
            e.stopPropagation();
            h.pausedUntil = null;
          }}>Resume</Button
        >
      {:else}
        {@render check(h)}
      {/if}
    </div>
    {#if !h.pausedUntil}{@render weekDots(h)}{/if}
  </div>
{/snippet}

{#snippet list()}
  <div class={cn('flex flex-col gap-4', device === 'phone' ? 'px-3 pb-28' : 'px-5 pb-6')}>
    {#each groups as g (g.id)}
      {#if g.habits.length}
        <section class="flex flex-col gap-2">
          <h3 class="text-muted-foreground flex items-center gap-1.5 px-1 text-xs font-semibold">
            {#if g.icon}<g.icon class="size-3.5" />{/if}{g.name}
            <span class="font-normal">{g.habits.length}</span>
          </h3>
          <div class={cn('grid gap-2', device === 'desktop' && 'grid-cols-2')}>
            {#each g.habits as h (h.id)}{@render card(h)}{/each}
          </div>
        </section>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet monthGrid(h: Habit)}
  {@const first = monthStart(today)}
  {@const lead = (wd(first) + 6) % 7}
  {@const len = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate()}
  <div class="grid grid-cols-7 gap-1 text-center">
    {#each ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as w (w)}
      <span class="text-muted-foreground text-[10px]">{w}</span>
    {/each}
    {#each Array.from({ length: lead }, (_, i) => i) as i (i)}<span></span>{/each}
    {#each Array.from({ length: len }, (_, i) => shiftDate(first, i)) as d (d)}
      {@const s = d > today ? 'future' : stateOf(h, d)}
      {@const v = value(h, d)}
      <button
        type="button"
        disabled={d > today}
        class={cn(
          'relative flex aspect-square items-center justify-center rounded-md text-[11px] tabular-nums',
          s === 'future' ? 'text-muted-foreground/50' : fill(s as State),
          (s === 'done' || s === 'over') && 'font-medium',
          paused(h, d) && 'bg-stripes',
          dayCard?.date === d && dayCard.id === h.id && 'ring-foreground ring-2',
        )}
        onclick={() => openDay(h.id, d)}
        aria-label={short(d)}
      >
        <span
          class={s === 'done' || s === 'over'
            ? 'text-white'
            : s === 'future'
              ? ''
              : 'text-foreground'}
          >{h.amount.mode !== 'check' && s !== 'future' && (v || h.amount.mode === 'most')
            ? v
            : Number(d.slice(8))}</span
        >
        {#if h.days[d]?.note}
          <span class="absolute right-0.5 bottom-0.5 size-1 rounded-full bg-current opacity-70"
          ></span>
        {/if}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet yearGrid(h: Habit)}
  {@const start = weekStart(shiftDate(today, -7 * 52))}
  <div class="flex justify-end gap-[2px] overflow-hidden">
    {#each Array.from({ length: 53 }, (_, w) => shiftDate(start, w * 7)) as col (col)}
      <div class="flex flex-col gap-[2px]">
        {#each Array.from({ length: 7 }, (_, i) => shiftDate(col, i)) as d (d)}
          <span
            class={cn(
              'size-[5px] rounded-[1px] sm:size-[6px]',
              d > today ? 'bg-transparent' : fill(stateOf(h, d)),
            )}
          ></span>
        {/each}
      </div>
    {/each}
  </div>
  <p class="text-muted-foreground mt-2 text-[11px]">The last 12 months. Tap Month to edit days.</p>
{/snippet}

{#snippet trend(h: Habit)}
  {@const series = strengthSeries(h, 180)}
  {@const W = 300}
  {@const H = 110}
  {@const pts = series.map((s, i) => `${(i / (series.length - 1)) * W},${H - s * H}`).join(' ')}
  <svg
    viewBox="0 0 {W} {H + 16}"
    class="w-full overflow-visible"
    aria-label="Strength over 6 months"
  >
    {#each [0.25, 0.5, 0.75, 1] as g (g)}
      <line x1="0" x2={W} y1={H - g * H} y2={H - g * H} class="stroke-border" stroke-width="1" />
      <text x={W} y={H - g * H - 2} text-anchor="end" class="fill-muted-foreground text-[8px]"
        >{g * 100}%</text
      >
    {/each}
    <polygon points="0,{H} {pts} {W},{H}" class="fill-current opacity-10" />
    <polyline
      points={pts}
      fill="none"
      class="stroke-current"
      stroke-width="2"
      stroke-linejoin="round"
    />
    {#each [5, 4, 3, 2, 1, 0] as mo (mo)}
      {@const d = new Date()}
      {@const x = W - (mo * W) / 6 - W / 12}
      <text {x} y={H + 12} text-anchor="middle" class="fill-muted-foreground text-[8px]"
        >{new Date(d.getFullYear(), d.getMonth() - mo, 1).toLocaleDateString('en-GB', {
          month: 'short',
        })}</text
      >
    {/each}
  </svg>
  <p class="text-muted-foreground mt-1 text-[11px]">
    Done days raise it, misses lower it a little; skipped and paused days leave it alone.
  </p>
{/snippet}

{#snippet details(h: Habit)}
  {@const st = streak(h)}
  {@const str = strength(h)}
  {@const notes = Object.entries(h.days)
    .filter(([, d]) => d.note)
    .sort(([a], [b]) => b.localeCompare(a))}
  {@const total = Object.values(h.days).reduce((s, d) => s + d.v, 0)}
  {@const done30 = Array.from({ length: 30 }, (_, i) => shiftDate(today, -i)).filter((d) =>
    doneOn(h, d),
  ).length}
  <div class={cn('relative flex min-w-0 flex-col gap-4', colorText(h.color))}>
    <div class="flex items-start gap-3">
      {#if device === 'phone'}
        <button
          type="button"
          class="text-foreground -ml-1 flex size-9 items-center justify-center"
          aria-label="Back"
          onclick={() => (screen = 'list')}><ChevronLeft class="size-5" /></button
        >
      {/if}
      <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-current/12">
        <h.icon class="size-5" />
      </span>
      <div class="min-w-0 flex-1">
        <h2 class="text-foreground text-base font-semibold">{h.name}</h2>
        <p class="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          <span>{goalLine(h)}</span>
          {#if h.reminders.length}<span class="flex items-center gap-1"
              ><Bell class="size-3" />{h.reminders.join(', ')}</span
            >{/if}
        </p>
      </div>
      <button
        type="button"
        class="text-muted-foreground hover:bg-accent flex size-8 items-center justify-center rounded-md"
        aria-label="Habit menu"
        onclick={() => (menuOpen = !menuOpen)}><Ellipsis class="size-4" /></button
      >
      {#if menuOpen}
        <div
          class="bg-popover text-foreground absolute top-10 right-0 z-30 w-48 rounded-lg border p-1 text-sm shadow-lg"
          role="menu"
        >
          {#each [{ icon: Pencil, label: 'Edit', go: () => openEditor(h.id) }, { icon: X, label: 'Skip today', go: () => setDay( h.id, today, { skipped: true } ) }, { icon: Pause, label: 'Pause…', go: () => (pauseFor = h.id) }, { icon: Archive, label: 'Archive', go: () => {} }] as item (item.label)}
            <button
              type="button"
              class="hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left"
              onclick={() => {
                menuOpen = false;
                item.go();
              }}><item.icon class="text-muted-foreground size-4" />{item.label}</button
            >
          {/each}
          <div class="bg-border my-1 h-px"></div>
          <span class="flex items-center gap-2 rounded-md px-2 py-1.5 text-red-600"
            ><Trash2 class="size-4" />Delete</span
          >
        </div>
      {/if}
    </div>

    <div class="flex items-center gap-4">
      <div class="flex flex-1 items-center gap-2">
        <Flame class="size-7 text-orange-500" />
        <div>
          <div class="text-foreground text-2xl leading-none font-semibold">{st.n}</div>
          <div class="text-muted-foreground mt-1 text-[11px]">
            {st.unit === 'times' ? 'times on time' : `${st.unit} in a row`}
          </div>
        </div>
      </div>
      <button
        type="button"
        class="flex flex-1 items-center gap-2 text-left"
        onclick={() => (historyTab = 'trend')}
      >
        <svg viewBox="0 0 36 36" class="size-9 -rotate-90">
          <circle cx="18" cy="18" r="15" fill="none" class="stroke-muted" stroke-width="4" />
          <circle
            cx="18"
            cy="18"
            r="15"
            fill="none"
            class="stroke-current"
            stroke-width="4"
            stroke-linecap="round"
            stroke-dasharray="{(str / 100) * 94.2} 94.2"
          />
        </svg>
        <div>
          <div class="text-foreground text-2xl leading-none font-semibold">{str}%</div>
          <div class="text-muted-foreground mt-1 text-[11px]">strength</div>
        </div>
      </button>
      {@render check(h, 'lg')}
    </div>

    <div class="rounded-xl border p-3">
      <div class="bg-muted mb-3 grid grid-cols-3 gap-1 rounded-lg p-1" role="tablist">
        {#each [['month', 'Month'], ['year', 'Year'], ['trend', 'Strength']] as const as [id, label] (id)}
          <button
            type="button"
            role="tab"
            aria-selected={historyTab === id}
            class={cn(
              'rounded-md px-2 py-1 text-xs font-medium',
              historyTab === id
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground',
            )}
            onclick={() => (historyTab = id)}>{label}</button
          >
        {/each}
      </div>
      {#if historyTab === 'month'}
        {@render monthGrid(h)}
        <p class="text-muted-foreground mt-2 text-[11px]">
          Tap a day for its amount, skip or note.
        </p>
      {:else if historyTab === 'year'}
        {@render yearGrid(h)}
      {:else}
        {@render trend(h)}
      {/if}
    </div>

    <dl class="grid grid-cols-3 gap-2 text-center">
      <div class="bg-muted/50 rounded-lg p-2">
        <dt class="text-muted-foreground text-[11px]">
          {h.freq.kind === 'month'
            ? 'This month'
            : h.freq.kind === 'week'
              ? 'This week'
              : 'Last 30 days'}
        </dt>
        <dd class="text-foreground text-sm font-semibold">
          {periodLine(h)?.split(' ')[0] ?? `${done30}/30`}
        </dd>
      </div>
      <div class="bg-muted/50 rounded-lg p-2">
        <dt class="text-muted-foreground text-[11px]">Total</dt>
        <dd class="text-foreground text-sm font-semibold">
          {h.amount.mode === 'least' ? `${total} ${h.amount.unit}` : `${total}×`}
        </dd>
      </div>
      <div class="bg-muted/50 rounded-lg p-2">
        <dt class="text-muted-foreground text-[11px]">
          {h.amount.mode === 'check' ? 'Best streak' : 'A day, avg'}
        </dt>
        <dd class="text-foreground text-sm font-semibold">
          {h.amount.mode === 'check'
            ? `${Math.max(st.n, 21)}`
            : `${(
                Object.values(h.days)
                  .slice(-30)
                  .reduce((s, d) => s + d.v, 0) / 30
              ).toFixed(1)}`}
        </dd>
      </div>
    </dl>

    {#if notes.length}
      <section class="flex flex-col gap-1">
        <h3 class="text-foreground text-sm font-semibold">Notes</h3>
        {#each notes.slice(0, 4) as [d, day] (d)}
          <button
            type="button"
            class="hover:bg-accent -mx-2 flex items-baseline gap-3 rounded-md px-2 py-1.5 text-left"
            onclick={() => openDay(h.id, d)}
          >
            <span class="text-muted-foreground w-20 shrink-0 text-xs">{short(d)}</span>
            <span class="text-foreground min-w-0 flex-1 text-sm">{day.note}</span>
          </button>
        {/each}
      </section>
    {/if}
  </div>
{/snippet}

<!-- The day card: amount or Done, Skip, a note -->
{#snippet dayCardBody(h: Habit, d: string)}
  {@const day = h.days[d] ?? { v: 0 }}
  {@const a = h.amount}
  <div class={cn('flex flex-col gap-4', colorText(h.color))}>
    <div class="flex items-center gap-2">
      <h.icon class="size-4" />
      <span class="text-foreground flex-1 text-sm font-semibold">{h.name} · {short(d)}</span>
      <button
        type="button"
        class="text-muted-foreground flex size-8 items-center justify-center"
        aria-label="Close"
        onclick={() => (dayCard = null)}><X class="size-4" /></button
      >
    </div>
    {#if a.mode === 'check'}
      <button
        type="button"
        class={cn(
          'flex h-12 items-center justify-center gap-2 rounded-xl border-2 border-current text-sm font-semibold',
          day.v ? 'bg-current' : '',
        )}
        onclick={() => setDay(h.id, d, { v: day.v ? 0 : 1, skipped: false })}
      >
        <Check class={cn('size-5', day.v ? 'text-white' : '')} strokeWidth={3} />
        <span class={day.v ? 'text-white' : 'text-foreground'}
          >{day.v ? 'Done' : 'Mark as done'}</span
        >
      </button>
    {:else}
      <div class="flex items-center justify-center gap-3">
        <Button
          variant="outline"
          size="icon"
          class="text-foreground size-11 rounded-full"
          aria-label="One less"
          disabled={day.v <= 0}
          onclick={() => setDay(h.id, d, { v: day.v - 1, skipped: false })}><Minus /></Button
        >
        <label class="flex items-baseline gap-1.5">
          <input
            type="number"
            inputmode="decimal"
            class="text-foreground w-20 border-0 border-b-2 border-current bg-transparent text-center text-3xl font-semibold tabular-nums outline-none"
            value={day.v}
            oninput={(e) =>
              setDay(h.id, d, { v: Number(e.currentTarget.value) || 0, skipped: false })}
          />
          <span class="text-muted-foreground text-sm">{a.unit}</span>
        </label>
        <Button
          variant="outline"
          size="icon"
          class="text-foreground size-11 rounded-full"
          aria-label="One more"
          onclick={() => setDay(h.id, d, { v: day.v + 1, skipped: false })}><Plus /></Button
        >
      </div>
      <p class="text-muted-foreground -mt-2 text-center text-xs">
        {a.mode === 'most'
          ? day.v > a.n
            ? `Over the limit of ${a.n}`
            : `Limit ${a.n} · ${a.n - day.v} left`
          : day.v >= a.n
            ? `Goal of ${a.n} reached`
            : `Goal ${a.n} · ${a.n - day.v} to go`}
      </p>
      {#if a.mode === 'least' && a.n > 10}
        <div class="flex justify-center gap-2">
          {#each [5, 10] as step (step)}
            <Button
              size="sm"
              variant="outline"
              class="text-foreground"
              onclick={() => setDay(h.id, d, { v: day.v + step })}>+{step}</Button
            >
          {/each}
          <Button
            size="sm"
            variant="outline"
            class="text-foreground"
            onclick={() => setDay(h.id, d, { v: a.n })}>All {a.n}</Button
          >
        </div>
      {/if}
    {/if}
    <label class="bg-muted/60 flex items-center gap-2 rounded-lg px-3">
      <StickyNote class="text-muted-foreground size-4 shrink-0" />
      <input
        class="text-foreground placeholder:text-muted-foreground h-10 min-w-0 flex-1 bg-transparent text-sm outline-none"
        placeholder="Add a note for this day"
        value={day.note ?? ''}
        oninput={(e) => setDay(h.id, d, { note: e.currentTarget.value })}
      />
    </label>
    <div class="flex items-center gap-2">
      <Button
        variant="ghost"
        size="sm"
        class="text-muted-foreground"
        onclick={() => setDay(h.id, d, { skipped: !day.skipped, v: 0 })}
        >{day.skipped ? 'Don’t skip' : 'Skip this day'}</Button
      >
      <span class="flex-1"></span>
      <Button size="sm" onclick={() => (dayCard = null)}>Done</Button>
    </div>
  </div>
{/snippet}

<!-- The editor -->
{#snippet token(label: string, which: 'freq' | 'amount')}
  <button
    type="button"
    class={cn(
      'flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-sm font-medium',
      eOpen === which ? 'border-primary bg-primary/10 text-foreground' : 'text-foreground',
    )}
    aria-expanded={eOpen === which}
    onclick={() => (eOpen = eOpen === which ? null : which)}
  >
    {label}<ChevronDown
      class={cn(
        'text-muted-foreground size-3.5 transition-transform',
        eOpen === which && 'rotate-180',
      )}
    />
  </button>
{/snippet}

{#snippet chip(on: boolean, label: string, go: () => void)}
  <button
    type="button"
    class={cn(
      'rounded-full border px-3 py-1 text-sm',
      on ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground',
    )}
    onclick={go}>{label}</button
  >
{/snippet}

{#snippet stepper(n: number, set: (n: number) => void, min = 1)}
  <div class="flex items-center gap-1">
    <Button
      variant="outline"
      size="icon-sm"
      aria-label="Less"
      disabled={n <= min}
      onclick={() => set(n - 1)}><Minus /></Button
    >
    <span class="w-8 text-center text-sm font-medium tabular-nums">{n}</span>
    <Button variant="outline" size="icon-sm" aria-label="More" onclick={() => set(n + 1)}
      ><Plus /></Button
    >
  </div>
{/snippet}

{#snippet editor()}
  <div class="flex min-w-0 flex-col gap-5">
    <div class="flex items-center gap-1">
      <span class="text-muted-foreground flex-1 text-sm font-semibold"
        >{editing === 'new' ? 'New habit' : 'Edit habit'}</span
      >
      <button
        type="button"
        class="text-muted-foreground flex size-8 items-center justify-center"
        aria-label="Close"
        onclick={() => (editing = null)}><X class="size-4" /></button
      >
    </div>
    <div class="flex items-center gap-3">
      <span
        class="bg-primary/12 text-primary-text flex size-11 shrink-0 items-center justify-center rounded-lg"
        ><Target class="size-5" /></span
      >
      <input
        bind:value={eName}
        class="border-foreground placeholder:text-muted-foreground h-11 min-w-0 flex-1 border-0 border-b-2 bg-transparent px-0.5 text-lg font-semibold outline-none"
        placeholder="e.g. Read"
      />
    </div>

    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium">Goal</span>
      <div class="flex flex-wrap items-center gap-1.5">
        {@render token(freqLabel(eFreq), 'freq')}
        <span class="text-muted-foreground text-sm">·</span>
        {@render token(amountLabel(eAmount), 'amount')}
      </div>

      {#if eOpen === 'freq'}
        <div class="bg-muted/50 flex flex-col gap-3 rounded-xl p-3">
          <div class="flex flex-wrap gap-1.5">
            {@render chip(eFreq.kind === 'daily', 'Every day', () => (eFreq = { kind: 'daily' }))}
            {@render chip(
              eFreq.kind === 'days',
              'Some days',
              () => (eFreq = { kind: 'days', days: [1, 2, 3, 4, 5] }),
            )}
            {@render chip(
              eFreq.kind === 'week',
              'Times a week',
              () => (eFreq = { kind: 'week', n: 3 }),
            )}
            {#if eMoreFreq}
              {@render chip(
                eFreq.kind === 'month',
                'Times a month',
                () => (eFreq = { kind: 'month', n: 2 }),
              )}
              {@render chip(
                eFreq.kind === 'every',
                'Every N days',
                () => (eFreq = { kind: 'every', n: 3 }),
              )}
            {:else}
              <button
                type="button"
                class="text-muted-foreground flex items-center gap-0.5 px-2 text-sm"
                onclick={() => (eMoreFreq = true)}>More<ChevronRight class="size-3.5" /></button
              >
            {/if}
          </div>
          {#if eFreq.kind === 'days'}
            {@const f = eFreq}
            <div class="flex justify-between gap-1">
              {#each [1, 2, 3, 4, 5, 6, 0] as d (d)}
                <button
                  type="button"
                  aria-pressed={f.days.includes(d)}
                  class={cn(
                    'flex size-9 items-center justify-center rounded-full border text-xs font-medium',
                    f.days.includes(d)
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'text-muted-foreground',
                  )}
                  onclick={() =>
                    (eFreq = {
                      kind: 'days',
                      days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d],
                    })}>{WD[d]}</button
                >
              {/each}
            </div>
          {:else if eFreq.kind === 'week' || eFreq.kind === 'month' || eFreq.kind === 'every'}
            {@const f = eFreq}
            <div class="flex items-center gap-2">
              <span class="text-muted-foreground flex-1 text-sm"
                >{f.kind === 'every'
                  ? 'Every … days'
                  : f.kind === 'week'
                    ? 'Times a week'
                    : 'Times a month'}</span
              >
              {@render stepper(
                f.n,
                (n) => (eFreq = { ...f, n: Math.min(n, f.kind === 'week' ? 7 : 31) }),
                f.kind === 'every' ? 2 : 1,
              )}
            </div>
          {/if}
        </div>
      {:else if eOpen === 'amount'}
        <div class="bg-muted/50 flex flex-col gap-3 rounded-xl p-3">
          <div class="flex flex-wrap gap-1.5">
            {@render chip(
              eAmount.mode === 'check',
              'Check off',
              () => (eAmount = { mode: 'check' }),
            )}
            {@render chip(
              eAmount.mode === 'least',
              'An amount',
              () => (eAmount = { mode: 'least', n: 8, unit: 'glasses' }),
            )}
            {@render chip(
              eAmount.mode === 'most',
              'A limit',
              () => (eAmount = { mode: 'most', n: 2, unit: 'cups' }),
            )}
          </div>
          {#if eAmount.mode !== 'check'}
            {@const a = eAmount}
            <div class="flex items-center gap-2">
              <span class="text-muted-foreground text-sm"
                >{a.mode === 'most' ? 'At most' : 'At least'}</span
              >
              {@render stepper(a.n, (n) => (eAmount = { ...a, n }), a.mode === 'most' ? 0 : 1)}
              <input
                class="bg-background h-8 min-w-0 flex-1 rounded-md border px-2 text-sm"
                value={a.unit}
                aria-label="Unit"
                oninput={(e) => (eAmount = { ...a, unit: e.currentTarget.value })}
              />
            </div>
            <div class="flex flex-wrap gap-1">
              {#each ['times', 'glasses', 'pages', 'min', 'km', 'L', 'cups'] as u (u)}
                <button
                  type="button"
                  class={cn(
                    'rounded-md px-2 py-0.5 text-xs',
                    a.unit === u
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground',
                  )}
                  onclick={() => (eAmount = { ...a, unit: u })}>{u}</button
                >
              {/each}
            </div>
            <p class="text-muted-foreground text-xs">
              {a.mode === 'most'
                ? 'A day counts as done unless you go over. 0 means quitting it altogether.'
                : a.n <= 10
                  ? 'Tapping the check adds one.'
                  : 'Tapping the check opens the day to type how many.'}
            </p>
          {/if}
        </div>
      {/if}
    </div>

    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium">Reminders</span>
      <div class="flex flex-wrap gap-1.5">
        {#each eReminders as r (r)}
          <span class="bg-muted flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-sm"
            >{r}<button
              type="button"
              aria-label="Remove"
              onclick={() => (eReminders = eReminders.filter((x) => x !== r))}
              ><X class="size-3.5" /></button
            ></span
          >
        {/each}
        <Button
          variant="outline"
          size="sm"
          onclick={() => (eReminders = [...eReminders, eReminders.length ? '21:00' : '08:00'])}
          ><Bell />Add reminder</Button
        >
      </div>
    </div>

    <div class="flex flex-col gap-3">
      <button
        type="button"
        class="text-muted-foreground flex items-center gap-1 self-start text-sm"
        aria-expanded={eMore}
        onclick={() => (eMore = !eMore)}
      >
        <ChevronRight class={cn('size-4 transition-transform', eMore && 'rotate-90')} />More options
        {#if !eMore && eCategory}<span class="text-foreground"
            >· {CATEGORIES.find((c) => c.id === eCategory)?.name}</span
          >{/if}
      </button>
      {#if eMore}
        <div class="flex flex-col gap-2 pl-5">
          <span class="text-sm font-medium">Category</span>
          <div class="flex flex-wrap gap-1.5">
            {@render chip(eCategory === null, 'None', () => (eCategory = null))}
            {#each CATEGORIES as c (c.id)}
              {@render chip(eCategory === c.id, c.name, () => (eCategory = c.id))}
            {/each}
            <span class="text-muted-foreground rounded-full border border-dashed px-3 py-1 text-sm"
              >+ Afternoon</span
            >
          </div>
          <span class="mt-2 text-sm font-medium">Started on</span>
          <span class="text-muted-foreground text-sm">Today · change to fill in earlier days</span>
        </div>
      {/if}
    </div>

    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (editing = null)}>Cancel</Button>
      <Button disabled={!eName.trim()} onclick={saveEditor}
        >{editing === 'new' ? 'Create' : 'Save'}</Button
      >
    </div>
  </div>
{/snippet}

{#snippet pauseBody(h: Habit)}
  <div class="flex flex-col gap-4">
    <div class="flex items-center gap-2">
      <Pause class="size-4" />
      <span class="flex-1 text-sm font-semibold">Pause {h.name}</span>
    </div>
    <div class="grid grid-cols-2 gap-2">
      {#each [['1 week', 7], ['2 weeks', 14], ['Until a date…', 30], ['Until I resume', 3650]] as const as [label, n] (label)}
        <button
          type="button"
          class="hover:bg-accent rounded-xl border px-3 py-3 text-left text-sm"
          onclick={() => {
            h.pausedUntil = shiftDate(today, n);
            PAUSED_FROM[h.id] = today;
            pauseFor = null;
            screen = 'list';
          }}
        >
          <span class="font-medium">{label}</span>
          {#if n < 100}<span class="text-muted-foreground block text-xs"
              >until {dayMonth(shiftDate(today, n))}</span
            >{/if}
        </button>
      {/each}
    </div>
    <p class="text-muted-foreground text-xs">
      Paused days count like skipped ones: the streak goes on, no reminders. It comes back by itself
      on the end date.
    </p>
  </div>
{/snippet}

<!-- ======================================================================================= -->
<!-- The frames                                                                              -->

{#snippet sheet(content: Snippet, close: () => void, tall = false)}
  <button type="button" class="absolute inset-0 z-20 bg-black/35" aria-label="Close" onclick={close}
  ></button>
  <div
    class={cn(
      'bg-popover text-popover-foreground absolute inset-x-0 bottom-0 z-30 overflow-y-auto rounded-t-2xl border-t p-4 pb-6 shadow-2xl',
      tall && 'top-10',
    )}
  >
    <div class="bg-muted-foreground/30 mx-auto -mt-1 mb-3 h-1 w-10 rounded-full"></div>
    {@render content()}
  </div>
{/snippet}

{#snippet phoneFrame()}
  {@const sel = byId(selected)}
  <div
    class="bg-background text-foreground relative flex flex-col overflow-hidden rounded-[28px] border shadow-sm"
    style:width="{FRAME.w}px"
    style:height="{FRAME.h}px"
  >
    {#if screen === 'details' && sel}
      <div class="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-28">{@render details(sel)}</div>
    {:else}
      <header class="flex items-center gap-1 px-3 pt-4 pb-2">
        <h2 class="flex-1 pl-1 text-lg font-semibold">Habits</h2>
        <span class="text-muted-foreground px-2 text-sm">Week</span>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto">{@render list()}</div>
    {/if}
    <!-- The bottom bar, for the room it takes; + makes a habit -->
    <div
      class="bg-popover absolute inset-x-6 bottom-4 z-10 flex h-14 items-center justify-around rounded-full border shadow-lg"
    >
      <span class="text-muted-foreground text-xs">Tools</span>
      <button
        type="button"
        class="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-full"
        aria-label="New habit"
        onclick={() => openEditor('new')}><Plus class="size-6" /></button
      >
      <span class="text-muted-foreground text-xs">Go to</span>
    </div>
    {#if dayCard && byId(dayCard.id)}
      {@const dc = dayCard}
      {#snippet dcContent()}{@render dayCardBody(byId(dc.id)!, dc.date)}{/snippet}
      {@render sheet(dcContent, () => (dayCard = null))}
    {/if}
    {#if pauseFor && byId(pauseFor)}
      {@const pf = pauseFor}
      {#snippet pContent()}{@render pauseBody(byId(pf)!)}{/snippet}
      {@render sheet(pContent, () => (pauseFor = null))}
    {/if}
    {#if editing}
      {@render sheet(editor, () => (editing = null), true)}
    {/if}
  </div>
{/snippet}

{#snippet desktopFrame()}
  {@const sel = byId(selected)}
  <div
    class="bg-background text-foreground relative flex overflow-hidden rounded-lg border shadow-sm"
    style:width="{FRAME.w}px"
    style:height="{FRAME.h}px"
  >
    <div class="bg-muted/40 flex w-14 shrink-0 flex-col items-center gap-3 border-r pt-4">
      <span class="bg-muted size-8 rounded-lg"></span>
      <span
        class="bg-primary/15 text-primary-text flex size-8 items-center justify-center rounded-lg"
        ><Target class="size-4" /></span
      >
      <span class="bg-muted size-8 rounded-lg"></span>
    </div>
    <div class="flex min-w-0 flex-1 flex-col">
      <header class="flex items-center gap-2 px-5 pt-5 pb-3">
        <h2 class="flex-1 text-xl font-semibold">Habits</h2>
        <span class="text-muted-foreground text-sm">Week</span>
        <Button size="sm" onclick={() => openEditor('new')}><Plus />New habit</Button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto">{@render list()}</div>
    </div>
    {#if screen === 'details' && sel}
      <div class="relative w-[360px] shrink-0 overflow-y-auto border-l p-4">
        {@render details(sel)}
        {#if dayCard && dayCard.id === sel.id}
          <div class="bg-popover absolute inset-x-3 top-56 z-30 rounded-xl border p-4 shadow-xl">
            {@render dayCardBody(sel, dayCard.date)}
          </div>
        {/if}
      </div>
    {/if}
    {#if dayCard && (screen !== 'details' || dayCard.id !== selected) && byId(dayCard.id)}
      <button
        type="button"
        class="absolute inset-0 z-20"
        aria-label="Close"
        onclick={() => (dayCard = null)}
      ></button>
      <div class="bg-popover absolute top-40 left-1/3 z-30 w-80 rounded-xl border p-4 shadow-xl">
        {@render dayCardBody(byId(dayCard.id)!, dayCard.date)}
      </div>
    {/if}
    {#if pauseFor && byId(pauseFor)}
      <button
        type="button"
        class="absolute inset-0 z-20 bg-black/35"
        aria-label="Close"
        onclick={() => (pauseFor = null)}
      ></button>
      <div
        class="bg-popover absolute top-1/2 left-1/2 z-30 w-96 -translate-1/2 rounded-xl border p-5 shadow-xl"
      >
        {@render pauseBody(byId(pauseFor)!)}
      </div>
    {/if}
    {#if editing}
      <button
        type="button"
        class="absolute inset-0 z-20 bg-black/35"
        aria-label="Close"
        onclick={() => (editing = null)}
      ></button>
      <div
        class="bg-popover absolute top-1/2 left-1/2 z-30 max-h-[90%] w-[28rem] -translate-1/2 overflow-y-auto rounded-xl border p-5 shadow-xl"
      >
        {@render editor()}
      </div>
    {/if}
  </div>
{/snippet}

<!-- ======================================================================================= -->

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Habits: more features, not more UI</h1>
    <div class="bg-muted flex gap-1 rounded-lg p-1 text-xs" role="radiogroup" aria-label="Device">
      {#each [['phone', 'Phone'], ['desktop', 'Desktop']] as const as [id, label] (id)}
        <button
          type="button"
          role="radio"
          aria-checked={device === id}
          class={cn(
            'rounded-md px-2.5 py-1 font-medium',
            device === id ? 'bg-background shadow-sm' : 'text-muted-foreground',
          )}
          onclick={() => {
            device = id;
            closeAll();
          }}>{label}</button
        >
      {/each}
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-4 p-4 lg:min-h-0 lg:flex-row">
    <div class="flex min-w-0 flex-col gap-3 lg:flex-1 lg:overflow-y-auto">
      <div class="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1" role="radiogroup" aria-label="Tour">
        {#each TOUR as t, i (t.id)}
          <button
            type="button"
            role="radio"
            aria-checked={tour === t.id}
            class={cn(
              'shrink-0 rounded-full border px-3 py-1 text-sm',
              tour === t.id
                ? 'bg-primary text-primary-foreground border-primary'
                : 'hover:bg-accent',
            )}
            onclick={() => goTour(t.id)}>{i + 1}. {t.label}</button
          >
        {/each}
      </div>
      <div bind:clientWidth={holder}>
        <div class="mx-auto" style:width="{FRAME.w * scale}px" style:height="{FRAME.h * scale}px">
          <div style:transform="scale({scale})" class="origin-top-left" style:width="{FRAME.w}px">
            {#if device === 'phone'}{@render phoneFrame()}{:else}{@render desktopFrame()}{/if}
          </div>
        </div>
      </div>
      <p class="text-muted-foreground text-center text-xs">
        Demo data, nothing is saved. Tap checks, days, cards, ⋯ and +. Long-press / right-click a
        check opens its day.
      </p>
    </div>

    <aside
      class="flex min-w-0 flex-col gap-5 pb-10 text-sm lg:w-[28rem] lg:shrink-0 lg:overflow-y-auto"
    >
      <section class="bg-muted/50 rounded-xl p-3">
        <h2 class="mb-2 font-semibold">{note.title}</h2>
        <ul class="text-muted-foreground list-disc space-y-1.5 pl-5">
          {#each note.body as b (b)}<li>{b}</li>{/each}
        </ul>
      </section>

      <section>
        <h2 class="mb-2 font-semibold">Where each feature lives</h2>
        <div class="overflow-hidden rounded-xl border">
          <table class="w-full text-left text-xs">
            <thead class="bg-muted/50 text-muted-foreground">
              <tr
                ><th class="p-2 font-medium">Feature</th><th class="p-2 font-medium">Where</th><th
                  class="p-2 font-medium">Seen by default?</th
                ></tr
              >
            </thead>
            <tbody class="divide-y">
              {#each [['1 Note on a day', 'Day card', 'No: in the card, a dot marks days with one'], ['2 Amount + unit', 'Goal → “what counts”', 'No: default is Check off'], ['3 At-most limit / quit', 'Goal → “what counts”', 'No'], ['4 Pause', 'Details ⋯ → Pause…', 'No'], ['5 Monthly, every N days', 'Goal → how often → More', 'No: two taps in'], ['6 Strength', 'Details top line + tab', 'Yes, replaces the rate tile'], ['7 Timed', 'Unit “min” of an amount', 'No timer at all'], ['Time-of-day groups', 'Existing categories', 'Suggested names only']] as row (row[0])}
                <tr
                  >{#each row as c, i (i)}<td class={cn('p-2 align-top', i === 0 && 'font-medium')}
                      >{c}</td
                    >{/each}</tr
                >
              {/each}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 class="mb-2 font-semibold">What I’d cut or merge to make room</h2>
        <ol class="text-muted-foreground list-decimal space-y-1.5 pl-5">
          <li>
            <b class="text-foreground">Goal:</b> the four tabs (Daily / N a day / Weekly / Days), the
            − + stepper and the weekday row become one sentence with two parts (“Every day · 8 glasses”).
            The same words are the goal line on cards and details.
          </li>
          <li>
            <b class="text-foreground">Past days:</b> tap-to-cycle (done → skipped → nothing) and the
            count popover become one day card. One more tap for back-filling a check habit, but no hidden
            cycle, and room for notes. (Table view keeps one-tap toggling.)
          </li>
          <li>
            <b class="text-foreground">Details:</b> year grid, month calendar and the 30-day rate tile
            become one history card with Month / Year / Strength tabs.
          </li>
          <li>
            <b class="text-foreground">Skip today</b> moves from the details body into ⋯ (next to Pause)
            and the day card.
          </li>
          <li>
            <b class="text-foreground">Category</b> moves into “More options” of the editor (it’s set
            once). The card still shows the group.
          </li>
          <li>
            <b class="text-foreground">Count habits</b> (“8 a day”) aren’t a kind of their own any more:
            they’re an amount in “times”. Existing ones migrate one-to-one.
          </li>
          <li>
            <b class="text-foreground">Not built:</b> a timer, mood, a Build/Quit switch, separate time-of-day
            groups.
          </li>
        </ol>
      </section>

      <section class="bg-muted/50 rounded-xl p-3">
        <h2 class="mb-2 font-semibold">Questions (also on the task)</h2>
        <ol class="text-muted-foreground list-decimal space-y-1.5 pl-5">
          <li>
            Goal as one sentence with two parts, replacing the four tabs? <b class="text-foreground"
              >Recommend yes.</b
            >
          </li>
          <li>
            Past days: one day card for every habit (A), or keep one-tap cycling for check habits
            and the card only for amounts and notes (B)? <b class="text-foreground">Recommend A.</b>
          </li>
          <li>
            Amounts: small goals (≤ 10) count up per tap, bigger ones open the day card. OK, or
            always open the card? <b class="text-foreground">Recommend the ≤ 10 rule.</b>
          </li>
          <li>
            Details: one history card with tabs (Month / Year / Strength) instead of stacking them? <b
              class="text-foreground">Recommend yes.</b
            >
          </li>
          <li>Strength replaces the 30-day rate? <b class="text-foreground">Recommend yes.</b></li>
          <li>
            Build order: (a) goal sentence + amounts/limits, (b) day card + notes, (c) pause + skip
            in ⋯, (d) monthly / every N, (e) strength + history tabs. <b class="text-foreground"
              >Recommend that order</b
            >, each its own release.
          </li>
        </ol>
      </section>
    </aside>
  </div>
</div>

<style>
  :global(.bg-stripes) {
    background-image: repeating-linear-gradient(
      135deg,
      color-mix(in oklab, currentColor 18%, transparent) 0 3px,
      transparent 3px 6px
    );
  }
</style>
