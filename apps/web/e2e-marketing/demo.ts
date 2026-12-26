/**
 * The marketing site's demo data: one believable person's week, written by the seeder (e2e/seed.ts)
 * relative to `today`. Everything a screenshot shows comes from here, so it reads like a real life,
 * not like test data.
 */
import {
  createComment,
  createHabit,
  ensurePersonalArea,
  orderBetween,
  setCheckin,
  updateChecklist,
  type SyncEngine,
} from '@ensydo/kernel';
import type { SeededList, Seeder } from '../e2e/seed';
import { TEXT, type Lang } from './text';

/** The day every shot is taken on: a Tuesday, so the week around it is full but not crowded. */
export const TODAY = '2026-11-10';
/** 9:41 in the morning, Berlin time, like on every phone advert. */
export const NOW = new Date('2026-11-10T09:41:00+01:00');

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const day = (n: number, time: string | null = null) => ({ date: addDays(TODAY, n), time });
const at = (n: number, hhmm: string) => new Date(`${addDays(TODAY, n)}T${hhmm}:00+01:00`);

async function checklist(engine: SyncEngine, id: string, lines: [string, boolean][]) {
  let order: string | null = null;
  const changes: Record<string, { text: string; done: string | null; order: string }> = {};
  lines.forEach(([text, done], i) => {
    order = orderBetween(order, null);
    changes[`line-${i}`] = { text, done: done ? NOW.toISOString() : null, order };
  });
  await updateChecklist(engine, id, { ...changes });
  await engine.sync();
}

export interface Demo {
  /** The hero's board, "Build a productivity app" */
  app: string;
  move: string;
  work: string;
  home: string;
  /** "Pack the kitchen", the task the desktop shot opens */
  kitchen: string;
}

/** What it needs to write: the e2e seeder, or the CLI's (apps/cli/dev/demo.ts, for the native app) */
export type DemoSeeder = Pick<Seeder, 'engine' | 'inbox' | 'list' | 'set' | 'tasks'>;

/**
 * Fills the account in `lang`; returns the paths and IDs the scenes open. `move: false` leaves the
 * moving list out (the hero's Today shows the app board's tasks), `app: false` the hero's board
 * (Today on the features shows the everyday lists, not the hero again).
 */
export async function demo(
  s: DemoSeeder,
  author: string,
  opts: { lang?: Lang; move?: boolean; app?: boolean } = {},
): Promise<Demo> {
  const { engine } = s;
  const t = TEXT[opts.lang ?? 'en'];

  // The hero: a work board that plans the app it is shown in.
  let app: SeededList | null = null;
  if (opts.app !== false) app = await appBoard();
  async function appBoard() {
    const a = t.app;
    const [now, next, someday] = a.sections;
    const app = await s.list(a.name, {
      layout: 'board',
      sections: a.sections,
      tasks: [
        { title: a.pinned, section: now, pinnedAt: at(-6, '09:00').toISOString() },
        { title: a.logo, section: now, start: day(0), tags: [a.tags.design], priority: 2 },
        { title: a.bug, section: now, deadline: day(-2), priority: 3, tags: [a.tags.bug] },
        { title: a.sync, section: next, start: day(2), tags: [a.tags.sync] },
        { title: a.encrypt, section: next, tags: [a.tags.security] },
        { title: a.shortcut, section: next, tags: [a.tags.design] },
        { title: a.dark, section: someday, someday: true },
        { title: a.onboarding, section: someday, someday: true },
        { title: a.checkbox, section: now, completedAt: at(-3, '11:00').toISOString() },
        { title: a.todo, section: now, completedAt: at(-1, '17:20').toISOString() },
      ],
    });
    await s.set(app, {
      icon: 'lucide:rocket',
      color: 'sky',
      view: { group: 'section', sort: 'manual', dir: 'asc' },
    });
    for (const [i, time] of ['10:02', '10:05', '10:06'].entries())
      await createComment(engine, app.tasks[a.logo]!, {
        body: a.comments[i]!,
        author,
        createdAt: at(-1, time).toISOString(),
      });
    return app;
  }

  await s.tasks(s.inbox, [
    { title: t.inbox.table, start: day(0, '12:30'), reminders: [-30] },
    t.inbox.desk,
    { title: t.inbox.library, deadline: day(2) },
  ]);

  const h = t.home;
  const [thisWeek, later] = h.sections;
  const home = await s.list(h.name, {
    sections: h.sections,
    tasks: [
      {
        title: h.plants,
        start: day(0),
        repeat: { freq: 'weekly', interval: 1, days: [2, 5] },
        section: thisWeek,
      },
      {
        title: h.grandma,
        start: day(0, '18:00'),
        tags: [h.tags.family],
        evening: true,
        section: thisWeek,
      },
      { title: h.bike, start: day(1), priority: 2, section: thisWeek },
      {
        title: h.bill,
        start: day(0),
        deadline: day(3),
        priority: 3,
        tags: [h.tags.money],
        section: thisWeek,
      },
      { title: h.hallway, section: later, someday: true },
      { title: h.photos, section: later, someday: true },
    ],
  });
  await s.set(home, { icon: 'lucide:house', color: 'green' });

  // The list the list shots show: a move, something nearly everyone has planned once.
  let move: SeededList | null = null;
  if (opts.move !== false) {
    const m = t.move;
    const [before, packing, after] = m.sections;
    move = await s.list(m.name, {
      description: m.description,
      sections: m.sections,
      tasks: [
        {
          title: m.internet,
          start: day(0, '10:00'),
          deadline: day(4),
          priority: 3,
          section: before,
          duration: 30,
        },
        { title: m.mail, start: day(2), section: before, tags: [m.tags.paperwork] },
        { title: m.help, start: day(1), section: before, tags: [m.tags.family] },
        {
          title: m.kitchen,
          start: day(16),
          section: packing,
          body: m.kitchenNote,
          checklistMode: true,
        },
        { title: m.labels, section: packing },
        { title: m.address, section: after, tags: [m.tags.paperwork] },
        { title: m.shelves, section: after },
        { title: m.party, section: after },
      ],
    });
    await s.set(move, { icon: 'lucide:truck', color: 'amber' });
    await checklist(
      engine,
      move.tasks[m.kitchen]!,
      m.kitchenList.map((line, i) => [line, i < 2]),
    );
    await createComment(engine, move.tasks[m.kitchen]!, {
      body: m.comment,
      author,
      createdAt: at(-1, '20:14').toISOString(),
    });
  }

  const w = t.work;
  const [todo, doing, waiting] = w.sections;
  const work = await s.list(w.name, {
    layout: 'board',
    sections: w.sections,
    tasks: [
      {
        title: w.slides,
        section: todo,
        tags: [w.tags.client],
        priority: 2,
        deadline: day(2),
      },
      { title: w.lunch, section: todo, tags: [w.tags.team] },
      { title: w.expenses, section: todo, tags: [w.tags.admin], deadline: day(4) },
      { title: w.charger, section: todo },
      {
        title: w.timeline,
        section: doing,
        start: day(0, '14:00'),
        duration: 30,
        tags: [w.tags.client],
      },
      { title: w.onboarding, section: doing, tags: [w.tags.team], priority: 2, deadline: day(3) },
      { title: w.agenda, section: doing, start: day(1, '11:00'), duration: 60 },
      { title: w.contract, section: waiting, priority: 1 },
      { title: w.feedback, section: waiting, tags: [w.tags.client], deadline: day(4) },
      { title: w.notes, section: doing, completedAt: at(-2, '16:00').toISOString() },
      { title: w.room, section: todo, completedAt: at(-3, '11:00').toISOString() },
    ],
  });
  await s.set(work, {
    icon: 'lucide:briefcase',
    color: 'indigo',
    view: { group: 'section', sort: 'manual', dir: 'asc' },
  });

  const groceries = await s.list(t.groceries.name, { tasks: t.groceries.items });
  await s.set(groceries, { icon: 'lucide:shopping-cart', color: 'teal' });

  // The calendar's week: a few timed things around today.
  const k = t.week;
  await s.tasks(s.inbox, [
    { title: k.dentist, start: day(1, '08:30'), duration: 45, tags: [k.tags.health] },
    {
      title: k.yoga,
      start: day(0, '18:30'),
      duration: 60,
      repeat: { freq: 'weekly', interval: 1 },
    },
    { title: k.planning, start: day(2, '10:00'), duration: 60 },
    { title: k.oneOnOne, start: day(3, '15:00'), duration: 30 },
    { title: k.haircut, start: day(4, '17:00'), duration: 45 },
    {
      title: k.report,
      start: day(0, '15:30'),
      duration: 120,
      deadline: day(3),
      priority: 2,
    },
  ]);

  // Habits with a believable past: mostly kept, with a few gaps.
  const habits: {
    name: string;
    icon: string;
    color: string;
    goal: { per: 'day' | 'week'; count: number };
    rate: number;
    /** Today's check-ins so far */
    today?: number;
  }[] = [
    {
      name: t.habits.read,
      icon: 'emoji:📖',
      color: 'amber',
      goal: { per: 'day', count: 1 },
      rate: 0.85,
      today: 1,
    },
    {
      name: t.habits.run,
      icon: 'emoji:🏃',
      color: 'green',
      goal: { per: 'week', count: 3 },
      rate: 0.45,
    },
    {
      name: t.habits.water,
      icon: 'emoji:💧',
      color: 'blue',
      goal: { per: 'day', count: 6 },
      rate: 0.9,
      today: 4,
    },
    {
      name: t.habits.phone,
      icon: 'emoji:🌙',
      color: 'indigo',
      goal: { per: 'day', count: 1 },
      rate: 0.7,
    },
  ];
  let order: string | null = null;
  // The same "random" days on every run.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const hb of habits) {
    order = orderBetween(order, null);
    const id = await createHabit(engine, {
      name: hb.name,
      icon: hb.icon,
      color: hb.color,
      goal: hb.goal,
      startDate: addDays(TODAY, -70),
      order,
    });
    for (let n = -70; n <= 0; n++) {
      if (n === 0) {
        // Today: read already, four glasses so far.
        if (hb.today) await setCheckin(engine, id, TODAY, { count: hb.today });
        continue;
      }
      if (rand() < hb.rate)
        await setCheckin(engine, id, addDays(TODAY, n), {
          count: hb.goal.per === 'day' ? hb.goal.count : 1,
        });
    }
  }
  // Before the seeder makes it with its English name.
  await ensurePersonalArea(engine, t.area);
  await engine.sync();

  return {
    app: app?.path ?? '',
    move: move?.path ?? '',
    work: work.path,
    home: home.path,
    kitchen: move?.tasks[t.move.kitchen] ?? '',
  };
}
