import {
  createArea,
  createComment,
  createFilter,
  createItem,
  createList,
  createSection,
  orderBetween,
  setPlacement,
  updateChecklist,
  updateList,
  type ItemValues,
  type SyncEngine,
} from '@ensydo/kernel';
import { addDays } from './dates';
import {
  legacyFilterNames,
  legacyProjectBodies,
  showcaseContent,
  showcaseTouch,
  type ShowcaseKey,
  type ShowcaseLocale,
} from './showcase-content';

/** What `addShowcase` made: its area, the lists (the project first) and the saved filter, to undo it. */
export interface Showcase {
  /** The area "Tour" all its lists are in, named like the project */
  area: string;
  /** The "Tour" list, first in the area: the start tasks and the banner that ends the tour */
  project: string;
  /** Every list made, the project first */
  lists: string[];
  filter: string;
}

interface Options {
  /** The local day the dates are relative to, "YYYY-MM-DD" */
  today: string;
  /** The user ID comments are written as */
  author: string;
  locale: ShowcaseLocale;
  /**
   * There's a keyboard (a mouse moved: `<html data-pointer>`): the Keyboard & quick add list.
   * Touch only, it's just Quick add, without the shortcuts and the palette (Pg20egZv).
   */
  keyboard?: boolean;
  /** The order of the last area or list in the sidebar, so the area lands after it */
  lastListOrder?: string | null;
  /** The order of the last saved filter */
  lastFilterOrder?: string | null;
  now?: Date;
}

/** The weekday (0 = Sunday) of a "YYYY-MM-DD" date */
function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getDay();
}

/**
 * Adds the showcase project to a user's lists: an area "Tour" ("Rundgang") holding a list of the
 * same name with the start tasks, then a list per part of the app, with sections and tasks that
 * each show one feature (see `showcase-content.ts` for the copy). Dates are relative to `today`.
 * Safe to run any number of times; every run makes a new copy.
 */
export async function addShowcase(engine: SyncEngine, opts: Options): Promise<Showcase> {
  const { today, author } = opts;
  const now = opts.now ?? new Date();
  const text = showcaseContent[opts.locale];
  const keyboard = opts.keyboard ?? true;
  const touch = keyboard ? {} : showcaseTouch[opts.locale];
  const t = (key: ShowcaseKey) => touch[key] ?? text[key];
  const day = (n: number) => addDays(today, n);
  const date = (n: number, time: string | null = null) => ({ date: day(n), time });
  const nextMonday = (1 - weekday(today) + 7) % 7 || 7;

  let last: string | null = null;
  const nextOrder = () => (last = orderBetween(last, null));

  const lists: string[] = [];
  async function makeList(
    key: ShowcaseKey,
    extra: Parameters<typeof updateList>[2],
    order: string,
  ): Promise<string> {
    const id = await createList(engine, { name: t(key), order });
    lists.push(id);
    await updateList(engine, id, { description: t(`${key}.body` as ShowcaseKey), ...extra });
    return id;
  }
  async function section(listId: string, key: ShowcaseKey): Promise<string> {
    return createSection(engine, listId, { name: t(key), order: nextOrder() });
  }
  /** A task whose title and description are the content under `key` */
  async function task(
    listId: string,
    sectionId: string | null,
    key: ShowcaseKey,
    values: Partial<ItemValues> = {},
  ): Promise<string> {
    const body = `${key}.body` as ShowcaseKey;
    return createItem(engine, listId, {
      title: t(key),
      body: body in text ? t(body) : '',
      order: nextOrder(),
      section: sectionId,
      ...values,
    });
  }
  /** Fills a task's checklist with the lines `<key>.cl1`, `.cl2`, ... (the first `done` ticked) */
  async function lines(id: string, key: string, count: number, done = 0) {
    const changes: Record<string, { text: string; done: string | null; order: string }> = {};
    for (let i = 1; i <= count; i++)
      changes[`${key}-${i}`] = {
        text: t(`${key}.cl${i}` as ShowcaseKey),
        done: i <= done ? now.toISOString() : null,
        order: nextOrder(),
      };
    await updateChecklist(engine, id, changes);
  }

  // The area, and the project first in it. Where a user puts a list is their own placement
  // record, not a field of the list.
  const area = await createArea(engine, {
    name: t('project'),
    order: orderBetween(opts.lastListOrder ?? null, null),
    icon: 'lucide:sparkles',
    color: 'purple',
  });
  const childOrders = (() => {
    let o: string | null = null;
    return () => (o = orderBetween(o, null));
  })();
  const project = await makeList(
    'project',
    { icon: 'lucide:sparkles', color: 'purple' },
    childOrders(),
  );
  await setPlacement(engine, project, area);
  const start = await section(project, 'sec.start');
  const welcome = await task(project, start, 'welcome', {
    pinnedAt: now.toISOString(),
    tags: ['tour'],
    checklistMode: true,
  });
  await lines(welcome, 'welcome', 3, 1);
  await task(project, start, 'where');
  await task(project, start, 'routines');
  await task(project, start, 'nested');
  await task(project, start, 'remove');

  const child = async (key: ShowcaseKey, icon: string, color: string, extra = {}) => {
    const id = await makeList(key, { icon, color, ...extra }, childOrders());
    await setPlacement(engine, id, area);
    return id;
  };

  // Dates & reminders
  const dates = await child('list.dates', 'lucide:calendar-clock', 'blue');
  let s = await section(dates, 'sec.starts');
  await task(dates, s, 'today', { start: date(0), tags: ['tour'] });
  await task(dates, s, 'tomorrow', { start: date(1), tags: ['tour'] });
  await task(dates, s, 'soon', { start: date(3) });
  await task(dates, s, 'timed', { start: date(2, '14:00'), reminders: [-30] });
  await task(dates, s, 'overdue', { start: date(-1), priority: 2 });
  s = await section(dates, 'sec.deadlines');
  await task(dates, s, 'deadline', {
    start: date(0),
    deadline: date(7),
    deadlineReminders: [-24 * 60 + 9 * 60],
    priority: 3,
  });
  await task(dates, s, 'duration', { start: date(1, '10:00'), duration: 90 });
  s = await section(dates, 'sec.repeats');
  await task(dates, s, 'weekly', {
    start: date(nextMonday),
    repeat: { freq: 'weekly', interval: 1, days: [1] },
  });
  await task(dates, s, 'limited', {
    start: date(0),
    repeat: { freq: 'daily', interval: 1 },
    repeatEnd: { left: 5 },
  });
  await task(dates, s, 'afterdone', {
    start: date(5),
    repeat: { freq: 'weekly', interval: 2, from: 'done' },
    tags: ['home'],
  });
  s = await section(dates, 'sec.views');
  await task(dates, s, 'evening', { start: date(0), evening: true });
  await task(dates, s, 'someday', { someday: true });
  await task(dates, s, 'anytime');

  // Calendar: three blocks tomorrow
  const calendar = await child('list.cal', 'lucide:calendar-days', 'teal');
  s = await section(calendar, 'sec.cal');
  await task(calendar, s, 'cal1', { start: date(1, '09:00'), duration: 30 });
  await task(calendar, s, 'cal2', { start: date(1, '12:30'), duration: 60 });
  await task(calendar, s, 'cal3', { start: date(1, '17:00'), duration: 45 });

  // Organising
  const organising = await child('list.organising', 'lucide:tags', 'green');
  s = await section(organising, 'sec.tags');
  await task(organising, s, 'tag1', { tags: ['tour', 'home'], priority: 1, start: date(1) });
  await task(organising, s, 'tag2', {
    tags: ['tour', 'work/meeting'],
    priority: 3,
    start: date(4),
  });
  await task(organising, s, 'tag3', { tags: ['tour', 'work/meeting'], priority: 2 });
  await task(organising, s, 'tag4', { tags: ['tour', 'home'], priority: 1, start: date(8) });
  s = await section(organising, 'sec.subtasks');
  const trip = await task(organising, s, 'subs', { tags: ['tour'], start: date(6) });
  await task(organising, s, 'sub1', { parent: trip, start: date(2) });
  await task(organising, s, 'sub2', { parent: trip });
  await task(organising, s, 'sub3', { parent: trip, completedAt: now.toISOString() });
  const shopping = await task(organising, s, 'checklist', { checklistMode: true, tags: ['home'] });
  await lines(shopping, 'checklist', 4, 1);
  s = await section(organising, 'sec.states');
  await task(organising, s, 'pinned', { pinnedAt: now.toISOString() });
  await task(organising, s, 'done', { completedAt: new Date(now.getTime() - 864e5).toISOString() });

  // Notes & comments
  const notes = await child('list.notes', 'lucide:notebook-pen', 'amber');
  s = await section(notes, 'sec.writing');
  await task(notes, s, 'markdown');
  await task(notes, s, 'note', { kind: 'note', tags: ['tour'] });
  await task(notes, s, 'attach');
  s = await section(notes, 'sec.together');
  const talk = await task(notes, s, 'comments', { start: date(1) });
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  await createComment(engine, talk, { body: t('comment.1'), author, createdAt: ago(90) });
  await createComment(engine, talk, { body: t('comment.2'), author, createdAt: ago(5) });
  await task(notes, s, 'share');

  // Board
  const board = await child('list.board', 'lucide:kanban', 'indigo', {
    layout: 'board',
    view: { group: 'section', sort: 'manual', dir: 'asc' },
  });
  const ideas = await section(board, 'sec.ideas');
  const doing = await section(board, 'sec.doing');
  const finished = await section(board, 'sec.finished');
  await task(board, ideas, 'card1', { tags: ['tour'] });
  await task(board, ideas, 'card2');
  await task(board, doing, 'card3', { start: date(2), priority: 2 });
  await task(board, finished, 'card4', { completedAt: now.toISOString() });

  // Keyboard & quick add (touch only: Quick add)
  const keys = keyboard
    ? await child('list.keys', 'lucide:keyboard', 'pink')
    : await child('list.quick', 'lucide:zap', 'pink');
  if (keyboard) {
    s = await section(keys, 'sec.keyboard');
    await task(keys, s, 'palette');
    await task(keys, s, 'commands');
    await task(keys, s, 'newkeys');
    await task(keys, s, 'keys', { start: date(0), tags: ['tour'] });
  }
  s = await section(keys, 'sec.quick');
  await task(keys, s, 'quick1', keyboard ? {} : { start: date(0), tags: ['tour'] });
  await task(keys, s, 'quick2');
  await task(keys, s, 'quick3');

  const filter = await createFilter(engine, {
    name: t('filter'),
    icon: 'lucide:flag',
    order: orderBetween(opts.lastFilterOrder ?? null, null),
    rules: { tags: ['tour'], priorities: [3], status: 'open' },
  });

  return { area, project, lists, filter };
}

/** The showcase projects added, by the project's ID (synced setting `showcases`) */
export type ShowcaseRecords = Record<string, { filter: string | null }>;

interface Findable {
  lists: readonly { id: string; icon: string | null; description: string }[];
  filters: readonly { id: string; name: string; rules: { tags?: string[] } }[];
}

/**
 * Whether the list `id` is a showcase project, and if so its saved filter (null: none left).
 * Projects added before the `showcases` setting are known by their untouched description.
 */
export function findShowcase(
  view: Findable,
  records: ShowcaseRecords,
  id: string,
): { filter: string | null } | null {
  const filterThere = (f: string | null) => (f && view.filters.some((x) => x.id === f) ? f : null);
  const record = records[id];
  if (record) return { filter: filterThere(record.filter) };
  const list = view.lists.find((l) => l.id === id);
  const texts = Object.values(showcaseContent);
  const untouched =
    texts.some((t) => t['project.body'] === list?.description) ||
    legacyProjectBodies.includes(list?.description ?? '');
  if (!list || list.icon !== 'lucide:sparkles' || !untouched) return null;
  const filter = view.filters.find(
    (f) =>
      (texts.some((t) => t.filter === f.name) || legacyFilterNames.includes(f.name)) &&
      ['tour', 'showcase'].includes(f.rules.tags?.join() ?? ''),
  );
  return { filter: filter?.id ?? null };
}

/**
 * What ending the tour of project `id` trashes: its area (the project's area when it's named like
 * the project, as addShowcase makes it and foldAreas makes one of a tour from before areas) with
 * every list in it, else the project and the lists inside it (a tour not folded yet). A project
 * moved into another area, or renamed apart from its area, takes only itself.
 */
export function showcaseLists<
  L extends { id: string; name: string; parent: string | null; kind: 'list' | 'area' },
>(lists: readonly L[], id: string): string[] {
  const project = lists.find((l) => l.id === id);
  if (!project) return [];
  const area = lists.find(
    (l) => l.id === project.parent && l.kind === 'area' && l.name === project.name,
  );
  const top = area?.id ?? project.id;
  const inside = (at: string): string[] =>
    lists.filter((l) => l.parent === at).flatMap((l) => [l.id, ...inside(l.id)]);
  return [...new Set([top, project.id, ...inside(top)])];
}
