import {
  createArea,
  createItem,
  createList,
  createSection,
  generateKey,
  MemoryStorage,
  SyncEngine,
  type Transport,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { chosen, conflicts, importPasted, importTickTick, splitEmoji } from './import';
import { importTodoist } from './todoist-import';
import type { TodoistList } from './todoist';
import { parsePasted } from './pasted';
import { project, type View } from './tasks';
import type { TickTickList, TickTickTask } from './ticktick';

const userId = '00000000-0000-4000-8000-000000000001';
const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

async function engine() {
  return SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId,
    masterKey: await generateKey(),
  });
}

const viewOf = async (e: SyncEngine) => project(await e.storage.all());

function task(key: string, extra: Partial<TickTickTask> = {}): TickTickTask {
  return {
    key,
    parentKey: null,
    kind: 'task',
    title: key,
    body: '',
    completedAt: null,
    cancelled: false,
    start: null,
    reminders: [],
    repeat: null,
    priority: 0,
    tags: [],
    section: null,
    checklist: null,
    order: 0,
    pinnedAt: null,
    ...extra,
  };
}

const list = (name: string, tasks: TickTickTask[], extra: Partial<TickTickList> = {}) => ({
  name,
  folder: null,
  sections: [],
  tasks,
  ...extra,
});

const tasksIn = (view: View, listName: string) => {
  const l = view.lists.find((x) => x.name === listName)!;
  return [...view.tasks.values()]
    .filter((t) => t.listId === l.id)
    .sort((a, b) => (a.order < b.order ? -1 : 1));
};

describe('conflicts', () => {
  it('names the backup’s folders an area here has and lists a list here has, ignoring case', () => {
    const view = {
      lists: [{ name: 'Work ', kind: 'area' }, { name: 'home' }],
    } as unknown as View;
    expect(
      conflicts(
        [
          list('Home', [], { folder: 'work' }),
          list('Errands', [], { folder: 'Work' }),
          list('Garden', []),
        ],
        view,
      ),
    ).toEqual([
      // The last spelling found names it.
      { key: 'folder:work', name: 'Work', kind: 'folder' },
      { key: 'home', name: 'Home', kind: 'list' },
    ]);
    expect(conflicts([list('Garden', [])], view)).toEqual([]);
  });
});

describe('importTickTick', () => {
  it('makes an area per folder with its lists, sections and tasks in TickTick’s order', async () => {
    const e = await engine();
    const counts = await importTickTick(
      e,
      [
        list(
          'Groceries',
          [
            task('b', { order: 2, section: 'Fruit', priority: 3, tags: ['food'] }),
            task('a', { order: 1, kind: 'note', body: 'A note' }),
            task('c', { order: 3, completedAt: '2026-10-01T10:00:00.000Z', cancelled: true }),
          ],
          { folder: 'Home', sections: ['Fruit', 'Veg'] },
        ),
        list('Chores', [task('d')], { folder: 'Home' }),
      ],
      await viewOf(e),
      new Set(),
    );
    // Areas aren't lists to count.
    expect(counts).toEqual({ lists: 2, tasks: 4 });

    const view = await viewOf(e);
    const home = view.lists.find((l) => l.name === 'Home')!;
    expect(home.kind).toBe('area');
    expect(tasksIn(view, 'Home')).toEqual([]);
    const groceries = view.lists.find((l) => l.name === 'Groceries')!;
    expect(groceries.parent).toBe(home.id);
    expect(view.lists.find((l) => l.name === 'Chores')!.parent).toBe(home.id);
    expect(groceries.sections.map((s) => s.name)).toEqual(['Fruit', 'Veg']);

    const [a, b, c] = tasksIn(view, 'Groceries');
    expect(a).toMatchObject({ title: 'a', kind: 'note', body: 'A note' });
    expect(b).toMatchObject({
      title: 'b',
      priority: 3,
      tags: ['food'],
      section: groceries.sections[0]!.id,
    });
    expect(c).toMatchObject({ title: 'c', cancelled: true });
    expect(c!.completedAt).not.toBeNull();
  });

  it('leaves lists without a folder without an area (they show in the first one)', async () => {
    const e = await engine();
    const counts = await importTickTick(
      e,
      [
        list('Groceries', [task('a')], { folder: 'Home' }),
        list('Chores', [task('b')], { folder: 'Home' }),
        list('Loose', [task('c')]),
      ],
      await viewOf(e),
      new Set(),
    );
    // Areas aren't lists to count.
    expect(counts).toEqual({ lists: 3, tasks: 3 });
    const view = await viewOf(e);
    const home = view.lists.find((l) => l.name === 'Home')!;
    expect(home.kind).toBe('area');
    expect(view.lists.filter((l) => l.parent === home.id).map((l) => l.name)).toEqual([
      'Groceries',
      'Chores',
    ]);
    expect(view.lists.find((l) => l.name === 'Loose')!.parent).toBeNull();
    expect(tasksIn(view, 'Home')).toEqual([]);
  });

  it('merges a folder into an area and a list into a list, names alike', async () => {
    // Areas and lists may have the same names: one never matches the other.
    const e = await engine();
    const listHome = await createList(e, { name: 'Home', order: 'a0' });
    const areaHome = await createArea(e, { name: 'Home', order: 'a1' });
    const backup = [list('Home', [task('a')], { folder: 'Home' })];
    expect(conflicts(backup, await viewOf(e))).toEqual([
      { key: 'folder:home', name: 'Home', kind: 'folder' },
      { key: 'home', name: 'Home', kind: 'list' },
    ]);
    // Only the folder merged: into the area; the list "Home" is a new one in it.
    await importTickTick(e, backup, await viewOf(e), new Set(['folder:home']));
    let view = await viewOf(e);
    const made = view.lists.filter(
      (l) => l.name === 'Home' && l.id !== listHome && l.id !== areaHome,
    );
    expect(made.map((l) => [l.kind, l.parent])).toEqual([['list', areaHome]]);
    // Both merged: the folder into the area, the list into the list here.
    await importTickTick(e, backup, await viewOf(e), new Set(['folder:home', 'home']));
    view = await viewOf(e);
    expect(view.lists.filter((l) => l.name === 'Home')).toHaveLength(3);
    expect(view.tasks.size).toBe(2);
    expect([...view.tasks.values()].some((t) => t.listId === areaHome)).toBe(false);
    // A list named like the folder isn't the folder's: only an area is.
    const e2 = await engine();
    await createList(e2, { name: 'Home', order: 'a0' });
    expect(conflicts(backup, await viewOf(e2))).toEqual([
      { key: 'home', name: 'Home', kind: 'list' },
    ]);
  });

  it('puts subtasks under their parents, whatever order they come in', async () => {
    const e = await engine();
    await importTickTick(
      e,
      [
        list('Trip', [
          task('child', { parentKey: 'parent', order: 1 }),
          task('grandchild', { parentKey: 'child', order: 0 }),
          task('parent', { order: 2 }),
          // Its parent isn't in the backup: a task on its own.
          task('orphan', { parentKey: 'gone', order: 3 }),
        ]),
      ],
      await viewOf(e),
      new Set(),
    );
    const view = await viewOf(e);
    const by = (title: string) => tasksIn(view, 'Trip').find((t) => t.title === title)!;
    expect(by('parent').parent).toBeNull();
    expect(by('child').parent).toBe(by('parent').id);
    expect(by('grandchild').parent).toBe(by('child').id);
    expect(by('orphan').parent).toBeNull();
  });

  it('still imports tasks whose parents form a loop', async () => {
    const e = await engine();
    const counts = await importTickTick(
      e,
      [list('Loop', [task('x', { parentKey: 'y' }), task('y', { parentKey: 'x' })])],
      await viewOf(e),
      new Set(),
    );
    expect(counts.tasks).toBe(2);
    expect(
      tasksIn(await viewOf(e), 'Loop')
        .map((t) => t.title)
        .sort(),
    ).toEqual(['x', 'y']);
  });

  it('turns checklists into checklist lines, done ones done', async () => {
    const e = await engine();
    await importTickTick(
      e,
      [
        list('Packing', [
          task('bag', {
            checklist: [
              { text: 'Socks', done: true },
              { text: 'Toothbrush', done: false },
            ],
          }),
        ]),
      ],
      await viewOf(e),
      new Set(),
    );
    const [bag] = tasksIn(await viewOf(e), 'Packing');
    expect(bag!.checklistMode).toBe(true);
    const lines = Object.fromEntries(bag!.checklist.map((l) => [l.text, !!l.done]));
    expect(lines).toEqual({ Socks: true, Toothbrush: false });
  });

  it('adds to a list here when its name is merged, after its own tasks and sections', async () => {
    const e = await engine();
    const work = await createList(e, { name: 'Work', order: 'a0' });
    const section = await createSection(e, work, { name: 'Later', order: 'a0' });
    await createItem(e, work, { title: 'Mine', order: 'a5' });
    const before = await viewOf(e);

    const counts = await importTickTick(
      e,
      [
        list('work', [task('Theirs', { section: 'later' }), task('Other', { section: 'New' })], {
          sections: ['Later', 'New'],
        }),
      ],
      before,
      new Set(['work']),
    );
    expect(counts).toEqual({ lists: 0, tasks: 2 });
    const view = await viewOf(e);
    expect(view.lists.filter((l) => l.name.toLowerCase() === 'work')).toHaveLength(1);
    const w = view.lists.find((l) => l.id === work)!;
    expect(w.sections.map((s) => s.name)).toEqual(['Later', 'New']);
    const titles = tasksIn(view, 'Work').map((t) => t.title);
    expect(titles[0]).toBe('Mine');
    expect(titles.slice(1).sort()).toEqual(['Other', 'Theirs']);
    expect(tasksIn(view, 'Work').find((t) => t.title === 'Theirs')!.section).toBe(section);
  });

  it('makes a second list of the same name when it isn’t merged', async () => {
    const e = await engine();
    await createList(e, { name: 'Work', order: 'a0' });
    const counts = await importTickTick(
      e,
      [list('Work', [task('t')], { folder: 'work' })],
      await viewOf(e),
      new Set(),
    );
    // The folder is an area: not a list to count.
    expect(counts.lists).toBe(1);
    const view = await viewOf(e);
    expect(view.lists.map((l) => l.name.toLowerCase()).filter((n) => n === 'work')).toHaveLength(3);
    // The new lists come after the ones here.
    expect(view.lists.filter((l) => l.parent === null)[0]!.order).toBe('a0');
  });

  it('puts a merged folder’s new lists into the area here', async () => {
    const e = await engine();
    const home = await createArea(e, { name: 'Home', order: 'a0' });
    await importTickTick(
      e,
      [list('Garden', [], { folder: 'Home' })],
      await viewOf(e),
      new Set(['folder:home']),
    );
    const view = await viewOf(e);
    expect(view.lists.find((l) => l.name === 'Garden')!.parent).toBe(home);
    expect(view.lists.filter((l) => l.name === 'Home')).toHaveLength(1);
  });

  it('puts archived lists in the archive, inside their folder', async () => {
    const e = await engine();
    const here = await createList(e, { name: 'Work', order: 'a0' });
    await importTickTick(
      e,
      [
        list('Old trip', [task('a')], { folder: 'Travel', archived: true }),
        list('Garden', [task('b')], { folder: 'Home' }),
        list('2019', [task('c')], { folder: 'Home', archived: true }),
        list('Loose', [task('d')], { archived: true }),
        // Its name is merged, but archived wins: a list of its own in the archive.
        list('Work', [task('e')], { archived: true }),
      ],
      await viewOf(e),
      new Set(['work']),
    );
    const view = await viewOf(e);
    const names = (ls: { name: string }[]) => ls.map((l) => l.name).sort();
    // A folder of only archived lists goes with them; Home keeps its open Garden.
    expect(names(view.archivedLists)).toEqual(['2019', 'Loose', 'Old trip', 'Travel', 'Work']);
    expect(names(view.lists)).toEqual(['Garden', 'Home', 'Work']);
    const all = [...view.lists, ...view.archivedLists];
    const id = (n: string) => all.find((l) => l.name === n)!.id;
    expect(all.find((l) => l.name === '2019')!.parent).toBe(id('Home'));
    expect(all.find((l) => l.name === 'Old trip')!.parent).toBe(id('Travel'));
    expect(view.lists.find((l) => l.name === 'Work')!.id).toBe(here);
    expect(tasksIn(view, 'Work')).toEqual([]);
  });

  it('gives a list or folder its leading emoji as the icon, and matches names without it', async () => {
    const e = await engine();
    const here = await createList(e, { name: 'Groceries', order: 'a0' });
    await importTickTick(
      e,
      [
        list('🏖️ Trip', [task('a')], { folder: '🏠 Home' }),
        list('🛒Groceries', [task('b')]),
        list('Plain', [task('c')]),
      ],
      await viewOf(e),
      new Set(['groceries']),
    );
    const view = await viewOf(e);
    const byName = (n: string) => view.lists.find((l) => l.name === n)!;
    expect(byName('Trip').icon).toBe('emoji:🏖️');
    expect(byName('Home')).toMatchObject({ kind: 'area', icon: 'emoji:🏠' });
    expect(byName('Plain').icon).toBeNull();
    // "🛒Groceries" is the Groceries here: merged, left as it was.
    expect(view.lists.filter((l) => l.name === 'Groceries').map((l) => l.id)).toEqual([here]);
    expect(byName('Groceries').icon ?? null).toBeNull();
  });

  it('tells how many tasks it has made after each one', async () => {
    const e = await engine();
    const heard: number[] = [];
    const result = await importTickTick(
      e,
      [list('A', [task('a'), task('b', { parentKey: 'a' })]), list('B', [task('c')])],
      await viewOf(e),
      new Set(),
      (n) => heard.push(n),
    );
    expect(heard).toEqual([1, 2, 3]);
    expect(result.tasks).toBe(3);
  });
});

describe('emoji icons and progress in the other imports', () => {
  it('Todoist: a project’s leading emoji is its icon; one count over all projects', async () => {
    const e = await engine();
    const project = (key: string, name: string, tasks: TickTickTask[]): TodoistList => ({
      ...list(name, tasks),
      key,
      parentKey: null,
      inbox: false,
      description: '',
      board: false,
      comments: [],
    });
    const heard: number[] = [];
    await importTodoist(
      e,
      [project('p1', '📚 Reading', [task('a'), task('b')]), project('p2', 'Errands', [task('c')])],
      await viewOf(e),
      new Set(),
      userId,
      (n) => heard.push(n),
    );
    const view = await viewOf(e);
    expect(view.lists.find((l) => l.name === 'Reading')!.icon).toBe('emoji:📚');
    expect(view.lists.find((l) => l.name === 'Errands')!.icon).toBeNull();
    expect(heard).toEqual([1, 2, 3]);
  });

  it('pasted text: a new list’s leading emoji is its icon', async () => {
    const e = await engine();
    await importPasted(e, list('✈️ Trip', [task('a')]), await viewOf(e), null, null);
    const view = await viewOf(e);
    expect(view.lists.find((l) => l.name === 'Trip')!.icon).toBe('emoji:✈️');
  });

  it('keeps an emoji in section names: "⭐ Later" and "Later" are two sections', async () => {
    const e = await engine();
    await importTickTick(
      e,
      [
        list('Plans', [task('a', { section: '⭐ Later' }), task('b', { section: 'Later' })], {
          sections: ['⭐ Later', 'Later'],
        }),
      ],
      await viewOf(e),
      new Set(),
    );
    const view = await viewOf(e);
    expect(view.lists.find((l) => l.name === 'Plans')!.sections.map((x) => x.name)).toEqual([
      '⭐ Later',
      'Later',
    ]);
  });
});

describe('splitEmoji', () => {
  it.each([
    ['🛒 Groceries', 'Groceries', 'emoji:🛒'],
    ['🛒Groceries', 'Groceries', 'emoji:🛒'],
    ['  📚  Reading ', 'Reading', 'emoji:📚'],
    // A text symbol made emoji, a ZWJ sequence, a skin tone, a flag, a keycap
    ['❤️ Family', 'Family', 'emoji:❤️'],
    ['👩‍💻 Work', 'Work', 'emoji:👩‍💻'],
    ['👍🏽 Done', 'Done', 'emoji:👍🏽'],
    ['🇩🇪 Germany', 'Germany', 'emoji:🇩🇪'],
    ['1️⃣ First', 'First', 'emoji:1️⃣'],
    // Only the first emoji: the rest stays in the name
    ['🎉🎂 Party', '🎂 Party', 'emoji:🎉'],
  ])('%s → %s with its emoji', (input, name, icon) => {
    expect(splitEmoji(input)).toEqual({ name, icon });
  });

  it.each(['Groceries', 'Groceries 🛒', '2026 Taxes', '© Notes', '™ Brand', '# Ideas', ''])(
    'leaves %j as it is',
    (input) => {
      expect(splitEmoji(input)).toEqual({ name: input.trim(), icon: null });
    },
  );

  it('keeps an emoji-only name as its name, without the icon (it would show twice)', () => {
    expect(splitEmoji(' 🛒 ')).toEqual({ name: '🛒', icon: null });
  });
});

describe('chosen', () => {
  it('leaves omitted lists out and marks archived ones, keep by default', () => {
    const lists = [
      list('A', []),
      list('B', []),
      list('C', [], { archived: true }),
      list('D', [], { archived: true }),
    ];
    expect(chosen(lists, ['keep', 'omit', 'archive']).map((l) => [l.name, l.archived])).toEqual([
      ['A', false],
      ['C', true],
      // No choice given: kept, as the user hasn't archived it
      ['D', false],
    ]);
  });
});

describe('importPasted', () => {
  const now = new Date(2026, 9, 11, 10, 0);
  const text = `# Trip
## Before
- [ ] Pack
  - [x] Adapter
- [ ] Call the hotel tomorrow 9am #travel
## There
- Tram 28 tonight {fri}`;

  it('makes a new list with the sections, subtasks, dates and the automatic reminder', async () => {
    const e = await engine();
    await createList(e, { name: 'Work', order: 'a0' });
    const counts = await importPasted(e, parsePasted(text, now, 'en'), await viewOf(e), null, 15);
    expect(counts).toEqual({ lists: 1, tasks: 4 });
    const view = await viewOf(e);
    const trip = view.lists.find((l) => l.name === 'Trip')!;
    expect(trip.order > 'a0').toBe(true);
    expect(trip.sections.map((s) => s.name)).toEqual(['Before', 'There']);
    const by = (title: string) => tasksIn(view, 'Trip').find((t) => t.title === title)!;
    expect(by('Adapter').parent).toBe(by('Pack').id);
    expect(by('Adapter').completedAt).not.toBeNull();
    expect(by('Call the hotel')).toMatchObject({
      start: { date: '2026-10-12', time: '09:00' },
      reminders: [15],
      tags: ['travel'],
      section: trip.sections[0]!.id,
    });
    expect(by('Pack').reminders).toEqual([]);
    expect(by('Tram 28')).toMatchObject({
      evening: true,
      deadline: { date: '2026-10-16' },
      section: trip.sections[1]!.id,
    });
  });

  it('adds to a list here, after its tasks, using its sections with the same names', async () => {
    const e = await engine();
    const trip = await createList(e, { name: 'Holiday', order: 'a0' });
    const before = await createSection(e, trip, { name: 'before', order: 'a0' });
    await createItem(e, trip, { title: 'Mine', order: 'a5' });
    const counts = await importPasted(e, parsePasted(text, now, 'en'), await viewOf(e), trip, null);
    expect(counts).toEqual({ lists: 0, tasks: 4 });
    const view = await viewOf(e);
    expect(view.lists.map((l) => l.name)).not.toContain('Trip');
    const tasks = tasksIn(view, 'Holiday');
    expect(tasks[0]!.title).toBe('Mine');
    expect(tasks.find((t) => t.title === 'Pack')!.section).toBe(before);
    expect(view.lists.find((l) => l.id === trip)!.sections.map((s) => s.name)).toEqual([
      'before',
      'There',
    ]);
  });
});
