/**
 * The feature player's app replicas (components/FeaturePlayer.astro), as HTML strings so the page
 * and its script draw them alike: the page renders each view's still (its end state) at build
 * time, the script renders the start state again before a view plays and with the reader's own
 * dates. Measured off the app itself (dev.ensydo.com at 1440 × 900 and 390 × 844, its computed
 * styles, and the marketing shots in assets/shots): the desktop is the app's window at 1280 × 800,
 * the phone its 390 × 844 screen, both in plain app pixels (player.css; the frame zooms them).
 *
 * Everything here is a picture of the app: the frame is one `role="img"` with a label, so nothing
 * inside is focusable or read out.
 */
import { svg, type IconName } from './icons';

export type View = 'lists' | 'today' | 'board' | 'calendar' | 'routines';
export type Form = 'desk' | 'phone';
/** `start`: before the view's little interaction plays; `end`: after it (the still) */
export type Stage = 'start' | 'end';
/** List and routine colours (the app's tints) */
export type Tint =
  'amber' | 'orange' | 'green' | 'teal' | 'sky' | 'blue' | 'violet' | 'pink' | 'grey';
export type Chip = {
  icons?: IconName[];
  text?: string;
  /** `time`: a time today (blue, medium); `late`: overdue (red) */
  tone?: 'time' | 'late';
  /** A tag: its colour's dot before the name */
  dot?: Tint;
  /** A checklist's progress ring, done of all */
  progress?: [number, number];
};
export type Task = { title: string; p?: 0 | 1 | 2 | 3; chips?: Chip[] };
export type Section = { name: string; tasks: Task[] };
export type List = { name: string; icon: IconName; tint: Tint };
export type Habit = { title: string; emoji: string; tint: Tint; streak?: number; days: number[] };
/** A calendar entry, `day` days from today; times in hours (13.5 = 1:30 PM) */
export type CalItem = {
  day: number;
  title: string;
  tint: Tint;
  start?: number;
  end?: number;
  deadline?: boolean;
};

export type Demo = {
  locale: string;
  /** Sunday (0) or Monday (1) */
  weekStart: 0 | 1;
  hour12: boolean;
  user: { name: string; initials: string };
  ui: {
    lists: string;
    routines: string;
    calendar: string;
    newMenu: string;
    newTask: string;
    newRoutine: string;
    inbox: string;
    today: string;
    upcoming: string;
    notes: string;
    tags: string;
    completed: string;
    deadlines: string;
    hideAll: string;
    relevantToday: string;
    onlyMe: string;
    checklist: string;
    addItem: string;
    done: string;
    details: string;
    save: string;
    comments: string;
    bar: string[];
    routinesSub: string;
    addRoutine: string;
    addCategory: string;
    routineViews: string[];
    calViews: string[];
    plan: string;
  };
  /** The sidebar's lists; the views below point at them by index */
  lists: List[];
  move: {
    list: number;
    note: string;
    sections: Section[];
    /** The task that opens: [section, row] */
    open: [number, number];
    detail: { note: string; todo: string[]; done: string[]; tick: number };
  };
  today: {
    habits: { title: string; tint: Tint; done?: boolean }[];
    /** Sections by list: `inbox` or a list's index */
    sections: { list: number | 'inbox'; tasks: Task[] }[];
    /** What's typed into the new task, the words read as its date, and the result */
    typed: string;
    when: string;
    chip: string;
    task: Task;
  };
  board: { list: number; columns: Section[]; drag: { from: [number, number]; to: number } };
  cal: { items: CalItem[]; drag: CalItem & { from: number } };
  habits: { items: Habit[]; tick: number };
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const icon = (name: IconName, cls = 'i', width = 2) => svg(name, cls, width);

// The Ensydo tick (apps/web lib/ensydo-tick.ts), as LiveToday draws it: the shape, drawn along its
// middle line through a mask while a task is ticked off.
const TICK_VIEWBOX = '8.9 13.15 19 19';
const TICK =
  'M9.93,22.636A0.5,0.5 0 0 1 10.113,22.249L11.227,21.337L11.289,21.294L11.358,21.259L11.433,21.234L11.512,21.218L11.593,21.213L11.674,21.218L11.753,21.234L11.828,21.259L11.897,21.294L11.959,21.337L15.068,23.884L15.183,23.965L15.312,24.029L15.452,24.077L15.599,24.106L15.75,24.115L15.901,24.106L16.048,24.077L16.188,24.029L16.317,23.965L16.432,23.884L24.807,17.024L24.868,16.981L24.937,16.946L25.012,16.92L25.091,16.905L25.172,16.9L25.253,16.905L25.332,16.92L25.407,16.946L25.476,16.981L25.538,17.024L26.652,17.936A0.5,0.5 0 0 1 26.835,18.323L26.835,19.198A0.5,0.5 0 0 1 26.652,19.585L16.067,28.256A0.5,0.5 0 0 1 15.433,28.256L10.113,23.898A0.5,0.5 0 0 1 9.93,23.511Z';
const TICK_MID = 'M8.3,19.9 L15.75,26.1 L27.6,16.4';
let maskId = 0;
let maskPre = 'fp-m';
/** The page's own render uses `fp-m…` ids; the script's renders another prefix, so no mask id repeats */
export const idPrefix = (p: string) => void (maskPre = p);
/** TaskCheckbox: a rounded box in its priority's colour; checked, the state ink with the tick */
const box = (p = 0, checked = false) => {
  const id = `${maskPre}${maskId++}`;
  return `<span class="box${checked ? ' on' : ''}" data-p="${p}"><svg viewBox="${TICK_VIEWBOX}"><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="5" width="40" height="40"><path class="draw" d="${TICK_MID}" pathLength="1" fill="none" stroke="#fff" stroke-width="5.6" stroke-linejoin="round"/></mask></defs><path d="${TICK}" fill="currentColor" mask="url(#${id})"/></svg></span>`;
};
/** HabitCheck: a ring in the routine's colour, filled with the tick when done */
const ring = (tint: Tint, done = false) =>
  `<span class="ring${done ? ' on' : ''}" data-tint="${tint}"><svg viewBox="${TICK_VIEWBOX}"><path d="${TICK}" fill="currentColor"/></svg></span>`;

const chip = (c: Chip) => {
  const cls = ['chip', c.tone].filter(Boolean).join(' ');
  const ring = c.progress
    ? `<svg class="i prog" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.4" opacity=".25"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.round((c.progress[0] / c.progress[1]) * 100)} 100" transform="rotate(-90 12 12)"/></svg>`
    : '';
  const text = c.progress ? `${c.progress[0]}/${c.progress[1]}` : (c.text ?? '');
  return `<span class="${cls}">${(c.icons ?? []).map((i) => icon(i)).join('')}${ring}${
    c.dot ? `<span class="dot" data-tint="${c.dot}"></span>` : ''
  }${text ? `<span${c.progress ? ' data-progress' : ''}>${esc(text)}</span>` : ''}</span>`;
};
/** TaskRow: the box on the title's first line, the details after the title (under it in a column) */
export const row = (t: Task, attrs = '') =>
  `<div class="row"${attrs}><div class="row-in">${box(t.p)}<div class="txt"><span class="title">${esc(t.title)}</span>${
    t.chips?.length ? ` <span class="meta">${t.chips.map(chip).join('')}</span>` : ''
  }</div></div></div>`;

/** SectionHeader: chevron, icon, name, count, the line to the end and its control */
const head = (
  name: string,
  count: number,
  opts: { icon?: IconName; end?: string; chevron?: boolean } = {},
) =>
  `<div class="head">${opts.chevron === false ? '' : icon('chevronDown', 'i chev')}${
    opts.icon ? icon(opts.icon, 'i sec-icon') : ''
  }<span class="name">${esc(name)}</span><span class="count" data-count>${count}</span><span class="line"></span>${opts.end ?? ''}</div>`;

const listHead = (l: List, sub?: string, tools: IconName[] = ['plus', 'settings2', 'ellipsis']) =>
  `<div class="lhead"><span class="lh-icon" data-tint="${l.tint}">${icon(l.icon)}</span><span class="lh-title">${esc(l.name)}</span><span class="tools">${tools
    .map((t) => icon(t))
    .join('')}</span>${sub ? `<span class="lh-sub">${sub}</span>` : ''}</div>`;

// ---- Dates -------------------------------------------------------------------------------------

const DAY = 86400000;
const at = (now: Date, days: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
const weekStartOf = (d: Date, start: 0 | 1) => at(d, -((d.getDay() - start + 7) % 7));
// Hour 24 is the day's end: midnight, 12 AM / 00:00
const hourLabel = (d: Demo, h: number) =>
  d.hour12
    ? `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`
    : `${String(h % 24).padStart(2, '0')}:00`;
const timeLabel = (d: Demo, h: number) => {
  const hh = Math.floor(h);
  const mm = String(Math.round((h - hh) * 60)).padStart(2, '0');
  return d.hour12
    ? `${hh % 12 || 12}:${mm} ${hh < 12 ? 'AM' : 'PM'}`
    : `${String(hh).padStart(2, '0')}:${mm}`;
};
const fmt = (d: Demo, o: Intl.DateTimeFormatOptions, date: Date) =>
  new Intl.DateTimeFormat(d.locale, o).format(date);
/** The weeks of `now`'s month, whole weeks from the week start */
const monthWeeks = (d: Demo, now: Date) => {
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = weekStartOf(first, d.weekStart);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const weeks = Math.ceil(((last.getTime() - start.getTime()) / DAY + 1) / 7);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => at(start, w * 7 + i)),
  );
};
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const dayOffset = (now: Date, date: Date) =>
  Math.round((at(date, 0).getTime() - at(now, 0).getTime()) / DAY);

// ---- The desktop ----------------------------------------------------------------------------------

type Place =
  { kind: 'list'; i: number } | { kind: 'today' } | { kind: 'routines' } | { kind: 'calendar' };

const sideTop = (d: Demo, mode: 'lists' | 'routines' | 'calendar') => {
  const seg = (m: typeof mode, i: IconName, label: string) =>
    m === mode
      ? `<span class="seg-on">${icon(i)}<span>${esc(label)}</span></span>`
      : `<span class="seg-off">${icon(i)}</span>`;
  return `<div class="s-top"><span class="acct"><span class="avatar">${esc(d.user.initials)}</span><span class="who">${esc(
    d.user.name,
  )}</span>${icon('chevronDown', 'i who-chev')}</span><span class="s-tools">${icon('search')}${icon('bell')}</span></div>
  <div class="seg">${seg('lists', 'listTodo', d.ui.lists)}${seg('routines', 'repeat', d.ui.routines)}${seg(
    'calendar',
    'calendarDays',
    d.ui.calendar,
  )}</div>`;
};
const item = (label: string, i: IconName, tint: Tint | 'plain', on = false, end = '') =>
  `<div class="item${on ? ' on' : ''}" data-tint="${tint}">${icon(i, 'i it-icon')}<span class="it-name">${esc(label)}</span>${end}</div>`;
const newItem = (label: string, key?: string, menu = false) =>
  `<div class="item new"><span class="new-plus">${icon('plus', 'i', 2.6)}</span><span class="it-name">${esc(label)}</span>${
    menu ? icon('chevronDown', 'i new-chev') : ''
  }${key ? `<span class="kbd">${key}</span>` : ''}</div>`;
const sideFoot = (label?: string) =>
  `<div class="s-foot">${label ? `${icon('plus')}<span>${esc(label)}</span>` : icon('settings2')}<span class="s-foot-end">${icon(
    'history',
  )}${icon('panelLeftClose')}</span></div>`;

const sidebar = (d: Demo, place: Place, now: Date) => {
  if (place.kind === 'routines')
    return `<aside class="side">${sideTop(d, 'routines')}<div class="items">${newItem(d.ui.newRoutine, 'H')}</div>
      <div class="s-hide">${esc(d.ui.hideAll)}</div>
      <div class="items">${item(d.ui.relevantToday, 'calendarCheck', 'plain', false, '<span class="toggle"></span>')}${item(
        d.ui.onlyMe,
        'userRound',
        'plain',
      )}</div>${sideFoot(d.ui.newMenu)}</aside>`;
  if (place.kind === 'calendar') {
    const weeks = monthWeeks(d, now);
    const names = weeks[0]!.map((day) => fmt(d, { weekday: 'narrow' }, day));
    return `<aside class="side cal">${sideTop(d, 'calendar')}<div class="items">${newItem(d.ui.newTask, 'T')}</div>
      <div class="mini"><div class="mini-head"><span>${esc(fmt(d, { month: 'long', year: 'numeric' }, now))}</span>${icon(
        'chevronLeft',
      )}<span class="mini-dot"></span>${icon('chevronRight')}</div>
      <div class="mini-grid">${names.map((n) => `<span class="mini-wd">${n}</span>`).join('')}${weeks
        .map(
          (w) =>
            `<div class="mini-week${w.some((day) => sameDay(day, now)) ? ' this' : ''}">${w
              .map(
                (day) =>
                  `<span class="${[
                    day.getMonth() !== now.getMonth() && 'out',
                    sameDay(day, now) && 'now',
                  ]
                    .filter(Boolean)
                    .join(' ')}">${day.getDate()}</span>`,
              )
              .join('')}</div>`,
        )
        .join('')}</div></div>
      <div class="s-hide">${esc(d.ui.hideAll)}</div>
      <div class="items">${item(d.ui.inbox, 'inbox', 'plain')}${item(d.ui.deadlines, 'hourglass', 'red')}</div>
      <div class="items lists">${d.lists.map((l) => item(l.name, l.icon, l.tint)).join('')}</div>
      ${sideFoot()}</aside>`;
  }
  const on = (i: number) => place.kind === 'list' && place.i === i;
  return `<aside class="side">${sideTop(d, 'lists')}<div class="items">${newItem(d.ui.newMenu, undefined, true)}${item(
    d.ui.inbox,
    'inbox',
    'blue',
  )}${item(d.ui.today, 'calendarCheck', 'amber', place.kind === 'today', `<span class="it-count">${d.today.sections.reduce((n, s) => n + s.tasks.length, 0)}</span>`)}${item(
    d.ui.upcoming,
    'calendarRange',
    'red',
  )}${item(d.ui.notes, 'notebookText', 'sky')}</div>
    <div class="items lists">${d.lists.map((l, i) => item(l.name, l.icon, l.tint, on(i))).join('')}</div>
    ${sideFoot(d.ui.newMenu)}</aside>`;
};

/** The list with a task open beside it (task-desktop): a checklist item gets ticked */
const deskLists = (d: Demo, stage: Stage) => {
  const m = d.move;
  const l = d.lists[m.list]!;
  const ticked = stage === 'end';
  const todo = m.detail.todo.filter((_, i) => !(ticked && i === m.detail.tick));
  const done = ticked ? [m.detail.todo[m.detail.tick]!, ...m.detail.done] : m.detail.done;
  const all = m.detail.todo.length + m.detail.done.length;
  const sections = m.sections
    .map(
      (s, si) =>
        `<div class="sec" data-tint="${l.tint}">${head(s.name, s.tasks.length, { chevron: false })}${s.tasks
          .map((t, ti) => {
            const open = si === m.open[0] && ti === m.open[1];
            const task = open
              ? {
                  ...t,
                  chips: (t.chips ?? []).map((c) =>
                    c.progress ? { ...c, progress: [done.length, all] as [number, number] } : c,
                  ),
                }
              : t;
            return row(task, open ? ` data-open${stage === 'end' ? ' data-sel' : ''}` : '');
          })
          .join('')}</div>`,
    )
    .join('');
  const detail = `<div class="detail" data-detail${stage === 'end' ? '' : ' hidden'}>
    <div class="dt-head">${box()}<span class="dt-title">${esc(m.sections[m.open[0]]!.tasks[m.open[1]]!.title)}</span><span class="dt-tools">${icon(
      'maximize2',
    )}${icon('x')}</span></div>
    <p class="dt-note">${esc(m.detail.note)}</p>
    <div class="dt-label">${esc(d.ui.checklist)}</div>
    <div class="cl" data-todo>${todo.map((t) => `<div class="cl-item" data-item="${esc(t)}">${box()}<span>${esc(t)}</span></div>`).join('')}</div>
    <div class="cl-add">${icon('plus')}<span>${esc(d.ui.addItem)}</span></div>
    <div class="cl-done-head">${icon('chevronDown')}<span>${esc(d.ui.done)} (<span data-done-count>${done.length}</span>)</span></div>
    <div class="cl done" data-done>${done.map((t) => `<div class="cl-item">${box(0, true)}<span>${esc(t)}</span></div>`).join('')}</div>
    <div class="dt-foot"><span class="dt-chip">${icon('calendar')}<span>${esc(
      m.sections[m.open[0]]!.tasks[m.open[1]]!.chips?.find((c) => c.icons?.includes('calendar'))
        ?.text ?? '',
    )}</span>${icon('x', 'i dt-x')}</span><span class="dt-end">${icon('listChecks')}${icon('folderInput')}${icon('ellipsis')}</span></div>
  </div>`;
  return `<main class="main${stage === 'end' ? ' with-detail' : ''}" data-main><div class="page list">${listHead(l, esc(m.note))}
    <div class="tagbar">${icon('tag')}<span>${esc(d.ui.tags)}</span>${icon('chevronDown', 'i tag-chev')}</div>${sections}</div></main>${detail}`;
};

const habitRow = (h: { title: string; tint: Tint; done?: boolean }) =>
  `<div class="row habit"><div class="row-in">${ring(h.tint, h.done)}<div class="txt"><span class="title">${esc(h.title)}</span></div></div></div>`;
const todayDate = (d: Demo, now: Date) =>
  esc(fmt(d, { weekday: 'long', month: 'long', day: 'numeric' }, now));

/** Today, with a new task typed in plain words: the date words light up, the task lands in Today */
const todaySections = (d: Demo, stage: Stage, phone: boolean, qa = '') => {
  const t = d.today;
  const habits = `<div class="sec" data-tint="fg">${head(d.ui.routines, t.habits.length, {
    icon: 'repeat',
    chevron: phone,
    end: `<span class="end">${icon('plus', 'i', 1.5)}</span>`,
  })}${t.habits.map(habitRow).join('')}</div>`;
  const secs = t.sections
    .map((s, si) => {
      const l: List =
        s.list === 'inbox' ? { name: d.ui.inbox, icon: 'inbox', tint: 'blue' } : d.lists[s.list]!;
      const tasks = si === 0 && stage === 'end' ? [...s.tasks, t.task] : s.tasks;
      return `<div class="sec" data-tint="${l.tint}"${si === 0 ? ' data-into' : ''}>${head(
        l.name,
        tasks.length,
        {
          icon: l.icon,
          chevron: phone,
          end: `<span class="end">${icon('chevronRight', 'i end-chev')}</span>`,
        },
      )}<div class="rows">${tasks.map((task) => row(task)).join('')}</div>${si === 0 ? qa : ''}</div>`;
    })
    .join('');
  return habits + secs;
};
/** The new task's card (DesktopQuickAdd, QuickAddSheet): the title with its date words marked */
const quickAdd = (d: Demo, phone: boolean) =>
  `<div class="qa" data-qa hidden><span class="qa-grip"></span><div class="qa-title">${box()}<span class="qa-text"><span data-typed></span><span class="qa-when" data-when></span><span class="caret"></span></span>${
    phone ? '' : icon('maximize2', 'i qa-max')
  }</div><div class="qa-details">${esc(d.ui.details)}</div><div class="qa-foot"><span class="qa-chip" data-qa-chip hidden>${icon(
    'calendar',
  )}<span>${esc(d.today.chip)}</span>${phone ? '' : icon('x', 'i qa-x')}</span><span class="qa-end">${icon('listChecks')}${phone ? '' : icon('folderInput')}${icon(
    'ellipsis',
  )}<span class="qa-save" data-save>${phone ? icon('check', 'i', 2.6) : esc(d.ui.save)}</span></span></div></div>`;

const deskToday = (d: Demo, stage: Stage, now: Date) =>
  `<main class="main" data-main><div class="page list">${listHead(
    { name: d.ui.today, icon: 'calendarCheck', tint: 'amber' },
    `<span data-date>${todayDate(d, now)}</span>`,
    ['plus', 'settings2'],
  )}${todaySections(d, stage, false, quickAdd(d, false))}</div></main>`;

/** A list as a board: a card is dragged to the next column */
const boardColumns = (d: Demo, stage: Stage) => {
  const b = d.board;
  const l = d.lists[b.list]!;
  const cols = b.columns.map((c) => [...c.tasks]);
  if (stage === 'end') {
    const [card] = cols[b.drag.from[0]]!.splice(b.drag.from[1], 1);
    cols[b.drag.to]!.push(card!);
  }
  return `${cols
    .map(
      (tasks, ci) =>
        `<div class="col sec" data-tint="${l.tint}" data-col="${ci}">${head(
          b.columns[ci]!.name,
          tasks.length,
          {
            chevron: false,
            end: '<span class="end col-more">' + icon('ellipsis') + '</span>',
          },
        )}<div class="rows">${tasks
          .map((t) =>
            row(
              t,
              t.title === b.columns[b.drag.from[0]]!.tasks[b.drag.from[1]]!.title
                ? ' data-card'
                : '',
            ),
          )
          .join('')}</div></div>`,
    )
    .join('')}`;
};
const deskBoard = (d: Demo, stage: Stage) =>
  `<main class="main" data-main><div class="page board">${listHead(d.lists[d.board.list]!)}<div class="tagbar">${icon(
    'tag',
  )}<span>${esc(d.ui.tags)}</span>${icon('chevronDown', 'i tag-chev')}</div><div class="cols" data-cols>${boardColumns(
    d,
    stage,
  )}</div></div></main>`;

/** A calendar entry's block in the hours (or a chip in the all-day row) */
const calBlock = (d: Demo, c: CalItem, attrs = '') => {
  const h = (c.end ?? 0) - (c.start ?? 0);
  return `<div class="ev${h >= 1 ? ' tall' : ''}" data-tint="${c.tint}" style="top:${((c.start ?? 0) - HOUR0) * HOUR_PX}px;height:${
    h * HOUR_PX - 2
  }px"${attrs}><span class="ev-row"><span class="ev-box"></span><span class="ev-title">${esc(c.title)}</span></span>${
    h >= 1 ? `<span class="ev-time">${timeLabel(d, c.start!)}–${timeLabel(d, c.end!)}</span>` : ''
  }</div>`;
};
const calChip = (c: CalItem, attrs = '') =>
  c.deadline
    ? `<div class="ad dl"${attrs}>${icon('hourglass')}<span>${esc(c.title)}</span></div>`
    : `<div class="ad" data-tint="${c.tint}"${attrs}><span class="ev-box"></span><span>${esc(c.title)}</span></div>`;
const HOUR0 = 8;
const HOUR_PX = 44;
const HOURS = 17;

const deskCalendar = (d: Demo, stage: Stage, now: Date) => {
  const start = weekStartOf(now, d.weekStart);
  const days = Array.from({ length: 7 }, (_, i) => at(start, i));
  const items = [...d.cal.items];
  const drag = d.cal.drag;
  const nowH = 10.5;
  // Entries a few days off stay in this week (a reader on a Saturday still sees them)
  const ti = (now.getDay() - d.weekStart + 7) % 7;
  const wk = (day: number) => ((((ti + day) % 7) + 7) % 7) - ti;
  const cols = days
    .map((day) => {
      const off = dayOffset(now, day);
      const timed = items.filter((c) => wk(c.day) === off && c.start !== undefined);
      const isDrag = stage === 'end' && drag.day === off;
      return `<div class="day${off === 0 ? ' today' : ''}" data-off="${off}">${timed.map((c) => calBlock(d, c)).join('')}${
        isDrag ? calBlock(d, drag, ' data-dropped') : ''
      }${off === 0 ? `<span class="nowline" style="top:${(nowH - HOUR0) * HOUR_PX}px"></span>` : ''}</div>`;
    })
    .join('');
  const heads = days
    .map((day) => {
      const off = dayOffset(now, day);
      return `<div class="dh${off === 0 ? ' today' : ''}"><span class="dh-wd">${esc(fmt(d, { weekday: 'short' }, day))}</span><span class="dh-n">${day.getDate()}</span></div>`;
    })
    .join('');
  const allDay = days
    .map((day) => {
      const off = dayOffset(now, day);
      const chips = items.filter((c) => wk(c.day) === off && c.start === undefined);
      const from = stage === 'start' && drag.from === off;
      return `<div class="ad-day" data-off="${off}">${chips.map((c) => calChip(c)).join('')}${
        from ? calChip({ ...drag, start: undefined }, ' data-drag') : ''
      }</div>`;
    })
    .join('');
  const views = d.ui.calViews
    .map((v, i) => `<span class="${i === 3 ? 'on' : ''}">${esc(v)}</span>`)
    .join('');
  return `<main class="main cal" data-main><div class="cal-bar"><span class="btn-today">${esc(d.ui.today)}</span>${icon(
    'chevronLeft',
  )}${icon('chevronRight')}<span class="cal-title">${esc(fmt(d, { month: 'long', year: 'numeric' }, now))}</span><span class="cal-views">${views}</span>${icon(
    'settings2',
    'i cal-set',
  )}<span class="plan">${icon('listTodo')}<span>${esc(d.ui.plan)}</span><span class="plan-n">4</span></span></div>
    <div class="cal-grid"><div class="gutter"></div>${heads}<div class="gutter"></div>${allDay}</div>
    <div class="hours"><div class="labels">${Array.from(
      { length: HOURS },
      (_, i) => `<span style="top:${i * HOUR_PX}px">${hourLabel(d, HOUR0 + i)}</span>`,
    ).join('')}</div><div class="days" data-days>${cols}</div></div></main>`;
};

/** Routines as a table: today's circle gets its check-in */
const habitCells = (h: Habit, n: number, ticked: boolean) => {
  const days = h.days.slice(-n);
  return days
    .map((v, i) => {
      const today = i === days.length - 1;
      const on = v === 1 || (today && ticked);
      return `<span class="cell${on ? ' on' : ''}${today ? ' now' : ''}" data-tint="${h.tint}">${on ? icon('check', 'i', 3) : ''}</span>`;
    })
    .join('');
};
const streak = (h: Habit, ticked: boolean) => {
  const n = (h.streak ?? 0) + (ticked ? 1 : 0);
  return n >= 2
    ? `<span class="streak">${icon('flame')}<span data-streak>${n}</span></span>`
    : '<span class="streak" hidden>' + icon('flame') + '<span data-streak></span></span>';
};
const dayHeads = (d: Demo, now: Date, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const day = at(now, i - n + 1);
    return `<span class="wd${i === n - 1 ? ' now' : ''}"><span>${esc(fmt(d, { weekday: 'narrow' }, day))}</span><span>${day.getDate()}</span></span>`;
  }).join('');
const habitTable = (d: Demo, stage: Stage, now: Date, n: number) =>
  `<div class="ht"><div class="ht-days"><span class="ht-sp"></span>${dayHeads(d, now, n)}</div>${d.habits.items
    .map((h, i) => {
      const ticked = stage === 'end' && i === d.habits.tick;
      return `<div class="hrow" data-tint="${h.tint}"${i === d.habits.tick ? ' data-tick' : ''}><span class="h-name"><span class="emoji">${h.emoji}</span><span class="h-title">${esc(
        h.title,
      )}</span>${streak(h, ticked)}</span><span class="cells">${habitCells(h, n, ticked)}</span></div>`;
    })
    .join('')}</div>`;

const deskRoutines = (d: Demo, stage: Stage, now: Date) =>
  `<main class="main" data-main><div class="page routines"><div class="lhead"><span class="lh-icon" data-tint="plain">${icon(
    'repeat',
  )}</span><span class="lh-title">${esc(d.ui.routines)}</span><span class="tools"><span class="rviews">${d.ui.routineViews
    .map(
      (v, i) =>
        `<span class="${i === 3 ? 'on' : ''}">${icon((['grid3x3', 'calendarDays', 'calendarDays', 'table'] as IconName[])[i]!)}${esc(v)}</span>`,
    )
    .join(
      '',
    )}</span>${icon('plus')}${icon('circleHelp')}${icon('settings2')}</span><span class="lh-sub">${esc(
    d.ui.routinesSub,
  )}</span></div>${habitTable(d, stage, now, 14)}<div class="h-add">${icon('plus')}<span>${esc(d.ui.addRoutine)}</span></div></div></main>`;

export function renderDesk(view: View, d: Demo, stage: Stage, now: Date): string {
  const place: Place =
    view === 'lists'
      ? { kind: 'list', i: d.move.list }
      : view === 'board'
        ? { kind: 'list', i: d.board.list }
        : view === 'today'
          ? { kind: 'today' }
          : view === 'routines'
            ? { kind: 'routines' }
            : { kind: 'calendar' };
  const main =
    view === 'lists'
      ? deskLists(d, stage)
      : view === 'today'
        ? deskToday(d, stage, now)
        : view === 'board'
          ? deskBoard(d, stage)
          : view === 'calendar'
            ? deskCalendar(d, stage, now)
            : deskRoutines(d, stage, now);
  return `${sidebar(d, place, now)}${main}`;
}

// ---- The phone ------------------------------------------------------------------------------------

const navIcons: IconName[] = ['inbox', 'calendarCheck', 'search', 'repeat', 'menu'];
const phoneBar = (d: Demo, here: number, jump = true) =>
  `${jump ? `<span class="jump">${icon('chevronsUpDown')}</span>` : ''}<span class="fab">${icon('plus', 'i', 2.5)}</span><nav class="bar">${d.ui.bar
    .map(
      (label, i) =>
        `<span class="slot${i === here ? ' here' : ''}">${icon(navIcons[i]!)}<span>${esc(label)}</span></span>`,
    )
    .join('')}</nav>`;
const phoneHead = (l: List, sub?: string, tools: IconName[] = ['settings2', 'ellipsis']) =>
  `<div class="phead"><span class="lh-icon" data-tint="${l.tint}">${icon(l.icon)}</span><span class="lh-title">${esc(l.name)}</span><span class="tools">${tools
    .map((t) => icon(t))
    .join('')}</span>${sub ? `<span class="lh-sub">${sub}</span>` : ''}</div>`;
const tagbar = (d: Demo) =>
  `<div class="tagbar">${icon('tag')}<span>${esc(d.ui.tags)}</span>${icon('chevronDown', 'i tag-chev')}</div>`;

/** The phone's task card (FloatTaskCard): where it is, the title, details, the checklist */
const phoneCard = (d: Demo, stage: Stage) => {
  const m = d.move;
  const l = d.lists[m.list]!;
  const task = m.sections[m.open[0]]!.tasks[m.open[1]]!;
  const ticked = stage === 'end';
  return `<div class="scrim" data-scrim${ticked ? '' : ' hidden'}></div><div class="card" data-card-open${ticked ? '' : ' hidden'}>
    <span class="qa-grip"></span>
    <div class="crumb"><span data-tint="${l.tint}">${icon(l.icon)}</span><span>${esc(l.name)} › ${esc(m.sections[m.open[0]]!.name)}</span></div>
    <div class="qa-title">${box()}<span class="qa-text">${esc(task.title)}</span></div>
    <p class="dt-note">${esc(m.detail.note)}</p>
    <div class="cl" data-todo>${m.detail.todo
      .map(
        (t, i) =>
          `<div class="cl-item${ticked && i === m.detail.tick ? ' ticked' : ''}" data-item="${esc(t)}">${box(0, ticked && i === m.detail.tick)}<span>${esc(t)}</span></div>`,
      )
      .join('')}</div>
    <div class="qa-foot"><span class="qa-chip plain">${icon('calendar')}<span>${esc(
      task.chips?.find((c) => c.icons?.includes('calendar'))?.text ?? '',
    )}</span></span><span class="qa-end">${icon('listChecks')}${icon('folderInput')}${icon('ellipsis')}<span class="qa-save">${icon('check', 'i', 2.6)}</span></span></div>
  </div>`;
};
const phoneLists = (d: Demo, stage: Stage) => {
  const m = d.move;
  const l = d.lists[m.list]!;
  const all = m.detail.todo.length + m.detail.done.length;
  const done = m.detail.done.length + (stage === 'end' ? 1 : 0);
  return `<div class="app">${phoneHead(l, esc(m.note))}${tagbar(d)}${m.sections
    .map(
      (s, si) =>
        `<div class="sec" data-tint="${l.tint}">${head(s.name, s.tasks.length)}${s.tasks
          .map((t, ti) => {
            const open = si === m.open[0] && ti === m.open[1];
            const task = open
              ? {
                  ...t,
                  chips: (t.chips ?? []).map((c) =>
                    c.progress ? { ...c, progress: [done, all] as [number, number] } : c,
                  ),
                }
              : t;
            return row(task, open ? ' data-open' : '');
          })
          .join('')}</div>`,
    )
    .join('')}</div>${phoneBar(d, 4)}${phoneCard(d, stage)}`;
};
const phoneToday = (d: Demo, stage: Stage, now: Date) =>
  `<div class="app">${phoneHead({ name: d.ui.today, icon: 'calendarCheck', tint: 'amber' }, `<span data-date>${todayDate(d, now)}</span>`)}${tagbar(
    d,
  )}${todaySections(d, stage, true)}</div>${phoneBar(d, 1)}<div class="scrim" data-scrim hidden></div>${quickAdd(d, true)}`;
const phoneBoard = (d: Demo, stage: Stage) =>
  `<div class="app">${phoneHead(d.lists[d.board.list]!)}${tagbar(d)}<div class="pcols" data-cols data-at="${
    stage === 'end' ? d.board.drag.to : d.board.drag.from[0]
  }"><div class="pcols-in" data-track style="transform:translateX(-${(stage === 'end' ? d.board.drag.to : d.board.drag.from[0]) * 339}px)">${boardColumns(d, stage)}</div></div></div>${phoneBar(d, 4)}`;

const phoneCalendar = (d: Demo, stage: Stage, now: Date) => {
  const weeks = monthWeeks(d, now);
  const items = d.cal.items.filter((c) => !c.deadline);
  const cells = weeks
    .map(
      (w) =>
        `<div class="mw">${w
          .map((day) => {
            const off = dayOffset(now, day);
            const here = items.filter((c) => c.day === off);
            const drop = stage === 'end' && d.cal.drag.day === off;
            return `<div class="md${day.getMonth() !== now.getMonth() ? ' out' : ''}${off === 0 ? ' today' : ''}" data-off="${off}"><span class="md-n">${day.getDate()}</span>${here
              .map((c) => `<span class="mchip" data-tint="${c.tint}">${esc(c.title)}</span>`)
              .join(
                '',
              )}${drop ? `<span class="mchip" data-tint="${d.cal.drag.tint}" data-dropped>${esc(d.cal.drag.title)}</span>` : ''}</div>`;
          })
          .join('')}</div>`,
    )
    .join('');
  return `<div class="app pcal"><div class="pc-bar"><span class="pc-title">${esc(fmt(d, { month: 'long' }, now))}${icon(
    'chevronDown',
    'i pc-chev',
  )}</span><span class="pc-today">${icon('calendar')}<span>${now.getDate()}</span></span>${icon('layers')}${icon(
    'settings2',
  )}<span class="plan">${icon('listTodo')}<span>${esc(d.ui.plan)}</span></span></div><div class="mwd">${weeks[0]!
    .map(
      (day) =>
        `<span>${esc(fmt(d, { weekday: 'short' }, day).replace('.', '').slice(0, 2))}</span>`,
    )
    .join(
      '',
    )}</div><div class="month" style="--weeks:${weeks.length}">${cells}</div></div><span class="fab">${icon(
    'plus',
    'i',
    2.5,
  )}</span><nav class="bar">${d.ui.bar
    .map((label, i) => `<span class="slot">${icon(navIcons[i]!)}<span>${esc(label)}</span></span>`)
    .join('')}</nav>`;
};
const phoneRoutines = (d: Demo, stage: Stage, now: Date) =>
  `<div class="app"><div class="phead"><span class="lh-icon" data-tint="plain">${icon('repeat')}</span><span class="lh-title">${esc(
    d.ui.routines,
  )}</span><span class="tools">${icon('circleHelp')}${icon('layers')}${icon('settings2')}</span><span class="lh-sub">${esc(
    d.ui.routinesSub,
  )}</span></div>${habitTable(d, stage, now, 6)}<div class="h-add cat">${icon('table')}<span>${esc(d.ui.addCategory)}</span></div></div>${phoneBar(d, 3, false)}`;

// Round 3's status bar and gesture pill: lab builds only, hidden unless `frames: old`
// (styles/lab/frames.css); the phone itself has neither (round 4)
const LAB = !!import.meta.env.PUBLIC_SPARK;
const STATUS = !LAB
  ? ''
  : `<div class="status"><span>9:41</span><span class="camera"></span><span class="sicons"><svg viewBox="0 0 16 16"><path d="M14.5 1.5v13h-13z"/></svg><svg viewBox="0 2.5 24 19"><path d="M12 21 23.6 7C23.15 6.66 18.67 3 12 3S.85 6.66.4 7z"/></svg><svg viewBox="0 0 10 16"><rect x="3" y="0" width="4" height="2" rx="0.6"/><rect x="1" y="1.5" width="8" height="14.5" rx="1.6"/></svg></span></div>`;

export function renderPhone(view: View, d: Demo, stage: Stage, now: Date): string {
  return `${STATUS}<div class="screen">${phoneScreen(view, d, stage, now)}${LAB ? '<span class="pill"></span>' : ''}</div>`;
}
const phoneScreen = (view: View, d: Demo, stage: Stage, now: Date): string => {
  return view === 'lists'
    ? phoneLists(d, stage)
    : view === 'today'
      ? phoneToday(d, stage, now)
      : view === 'board'
        ? phoneBoard(d, stage)
        : view === 'calendar'
          ? phoneCalendar(d, stage, now)
          : phoneRoutines(d, stage, now);
};

export const render = (form: Form, view: View, d: Demo, stage: Stage, now: Date) =>
  form === 'desk' ? renderDesk(view, d, stage, now) : renderPhone(view, d, stage, now);
