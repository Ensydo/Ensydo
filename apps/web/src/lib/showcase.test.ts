import { readFileSync } from 'node:fs';
import { generateKey, MemoryStorage, SyncEngine, createList, type Transport } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { findShowcase, legacyProjectBodies, showcaseLists } from './showcase';
import addShowcase from './showcase-add';
import { showcaseContent, showcaseTouch } from './showcase-content';
import { project, type Task } from './tasks';

const userId = '00000000-0000-4000-8000-000000000001';
/** Nothing to sync with: the engine only has to write locally. */
const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

async function build(today: string, locale: 'en' | 'de' = 'en', keyboard = true) {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId,
    masterKey: await generateKey(),
  });
  await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const made = await addShowcase(engine, { today, author: userId, locale, keyboard });
  const view = project(await engine.storage.all());
  return { engine, made, view };
}

describe('the showcase project', () => {
  const today = '2026-10-18'; // a Sunday

  it('calls itself a list, and its short intro points at the banner right below it (7PC9CFC9)', () => {
    for (const [locale, banner] of [
      ['en', 'The banner below'],
      ['de', 'Das Banner darunter'],
    ] as const) {
      const t = showcaseContent[locale];
      expect(t['project.body']).toContain(banner);
      expect(t['project.body']).not.toMatch(/project|projekt|at the top|oben in dieser/i);
      expect(t['project.body'].length).toBeLessThan(320);
      expect(t['share.body']).not.toMatch(/project|projekt/i);
      // Tours added with the earlier intro are still known as tours.
      expect(legacyProjectBodies).not.toContain(t['project.body']);
    }
    expect(
      legacyProjectBodies.filter((b) => b.includes('**End the tour** at the top')),
    ).toHaveLength(1);
  });

  it('is an area of lists, the Tour list first, with sections and a saved filter', async () => {
    const { made, view } = await build(today);
    const area = view.lists.find((l) => l.id === made.area)!;
    expect(area).toMatchObject({ name: 'Tour', kind: 'area', parent: null });
    const top = view.lists.find((l) => l.id === made.project)!;
    expect(top.name).toBe('Tour');
    // No list inside a list: all of them side by side in the area, the project first.
    expect(view.lists.filter((l) => l.parent === made.project)).toEqual([]);
    const kids = view.lists
      .filter((l) => l.parent === made.area)
      .sort((a, b) => (a.order < b.order ? -1 : 1));
    expect(kids.map((l) => l.id)).toEqual(made.lists);
    expect(kids.slice(1).map((l) => l.name)).toEqual([
      'Dates & reminders',
      'Calendar',
      'Organising',
      'Notes & comments',
      'Board',
      'Keyboard & quick add',
    ]);
    expect(kids.find((l) => l.name === 'Board')!.layout).toBe('board');
    for (const l of kids) expect(l.sections.length).toBeGreaterThan(0);
    expect(view.lists.filter((l) => l.parent === null).map((l) => l.name)).toEqual([
      'Inbox',
      'Tour',
    ]);
    expect(view.filters.map((f) => f.name)).toEqual(['Tour: high priority']);
  });

  it('ends with its area and every list in it; a tour from before areas with its lists inside', async () => {
    const { made, view } = await build(today);
    expect(showcaseLists(view.lists, made.project).sort()).toEqual(
      [made.area, ...made.lists].sort(),
    );
    const lists = view.lists.map((l) => ({ ...l }));
    const at = (id: string) => lists.find((l) => l.id === id)!;
    // Moved into another area (or renamed apart from its area): only itself.
    at(made.project).parent = 'elsewhere';
    expect(showcaseLists(lists, made.project)).toEqual([made.project]);
    at(made.project).parent = made.area;
    at(made.area).name = 'Mine now';
    expect(showcaseLists(lists, made.project)).toEqual([made.project]);
    // From before areas: the lists inside the project (not folded yet).
    const old = lists
      .filter((l) => l.id !== made.area)
      .map((l) => ({
        ...l,
        parent: l.parent === made.area && l.id !== made.project ? made.project : null,
      }));
    expect(showcaseLists(old, made.project).sort()).toEqual([...made.lists].sort());
    expect(showcaseLists(lists, 'gone')).toEqual([]);
  });

  it('has no keyboard list on a touch screen, only Quick add (Pg20egZv)', async () => {
    for (const locale of ['en', 'de'] as const) {
      const { made, view } = await build(today, locale, false);
      const kids = view.lists
        .filter((l) => l.parent === made.area)
        .sort((a, b) => (a.order < b.order ? -1 : 1));
      const last = kids.at(-1)!;
      expect(last.name).toBe(locale === 'en' ? 'Quick add' : 'Schnell hinzufügen');
      expect(last.sections.map((s) => s.name)).toEqual([
        locale === 'en' ? 'Quick add' : 'Schnell hinzufügen',
      ]);
      const texts = [...view.tasks.values()].map((t) => `${t.title}\n${t.body}`).join('\n');
      expect(texts).not.toMatch(/Ctrl|Strg|⌘|Keyboard|Tastatur|Shift\+T|[Cc]lick|[Kk]lick/);
    }
    expect(Object.keys(showcaseTouch.de).sort()).toEqual(Object.keys(showcaseTouch.en).sort());
  });

  it('has dates relative to the day it is built on', async () => {
    const { view } = await build(today);
    const by = (title: string): Task => {
      const t = [...view.tasks.values()].find((x) => x.title.startsWith(title));
      if (!t) throw new Error(`No task "${title}"`);
      return t;
    };
    expect(by('Planned for today').start?.date).toBe('2026-10-18');
    expect(by('Planned for tomorrow').start?.date).toBe(addDays(today, 1));
    expect(by('Overdue').start?.date).toBe(addDays(today, -1));
    expect(by('Starts in three days').start?.date).toBe(addDays(today, 3));
    expect(by('Starts in two days').start).toEqual({ date: '2026-10-20', time: '14:00' });
    expect(by('Starts today, must').deadline?.date).toBe(addDays(today, 7));
    // The next Monday after a Sunday is the day after.
    expect(by('Repeats every Monday').start?.date).toBe('2026-10-19');
    expect(by('Repeats every Monday').repeat).toMatchObject({ freq: 'weekly', days: [1] });
    expect(by('Repeats daily').repeat).toMatchObject({ freq: 'daily', left: 5 });
    expect(by('This Evening').evening).toBe(true);
    expect(by('Someday').someday).toBe(true);
    expect(by('Anytime').start).toBeNull();
  });

  it('shows organising, notes and comments', async () => {
    const { view } = await build(today);
    const tasks = [...view.tasks.values()];
    const tagged = tasks.filter((t) => t.tags.includes('tour'));
    expect(tagged.length).toBeGreaterThan(5);
    expect(new Set(tasks.map((t) => t.priority))).toEqual(new Set([0, 1, 2, 3]));
    const trip = tasks.find((t) => t.title.startsWith('Plan a weekend'))!;
    expect(tasks.filter((t) => t.parent === trip.id)).toHaveLength(3);
    const list = tasks.find((t) => t.title.startsWith('Shopping list'))!;
    expect(list.checklistMode).toBe(true);
    expect(list.checklist.length).toBe(4);
    expect(tasks.some((t) => t.kind === 'note')).toBe(true);
    expect(tasks.some((t) => t.pinnedAt)).toBe(true);
    expect(tasks.some((t) => t.completedAt)).toBe(true);
    const talk = tasks.find((t) => t.title.startsWith('Comments keep'))!;
    expect(talk.comments.map((c) => c.body.slice(0, 8))).toEqual(['Comments', 'Mark a t']);
  });

  it('makes a second copy when added again, and has German copy for every text', async () => {
    const { engine, made } = await build(today);
    const again = await addShowcase(engine, { today, author: userId, locale: 'de' });
    const view = project(await engine.storage.all());
    // An area and a list of that name each time.
    expect(view.lists.filter((l) => l.name === 'Tour' || l.name === 'Rundgang')).toHaveLength(4);
    expect(view.lists.find((l) => l.id === again.project)!.sections[0]!.name).toBe('Hier anfangen');
    expect(made.project).not.toBe(again.project);
    expect(Object.keys(showcaseContent.de).sort()).toEqual(Object.keys(showcaseContent.en).sort());
  });

  it('is found by its record, or by its untouched description when added before records', async () => {
    const { made, view } = await build(today);
    const inbox = view.inbox!.id;
    expect(findShowcase(view, { [made.project]: { filter: made.filter } }, made.project)).toEqual({
      filter: made.filter,
    });
    // A filter gone since: none to remove.
    expect(findShowcase(view, { [made.project]: { filter: 'gone' } }, made.project)).toEqual({
      filter: null,
    });
    expect(findShowcase(view, {}, made.project)).toEqual({ filter: made.filter });
    expect(findShowcase(view, {}, inbox)).toBeNull();
    const top = view.lists.find((l) => l.id === made.project)!;
    const legacy = { ...view, lists: [{ ...top, description: legacyProjectBodies[1]! }] };
    expect(findShowcase(legacy, {}, made.project)).toEqual({ filter: made.filter });
    // Added while it was the Showcase: its old filter name and tag still count.
    const old = {
      ...legacy,
      filters: view.filters.map((f) => ({
        ...f,
        name: 'Showcase: high priority',
        rules: { ...f.rules, tags: ['showcase'] },
      })),
    };
    expect(findShowcase(old, {}, made.project)).toEqual({ filter: made.filter });
    const edited = { ...view, lists: [{ ...top, description: 'Mine now' }] };
    expect(findShowcase(edited, {}, made.project)).toBeNull();
  });
});

describe('the native apps’ tour copy', () => {
  it('says what showcase-content.ts says (the core makes the tour there, crates/ensydo-core lists/tour.json)', () => {
    const json = readFileSync(
      new URL('../../../../crates/ensydo-core/src/features/lists/tour.json', import.meta.url),
      'utf8',
    );
    expect(JSON.parse(json)).toEqual({ text: showcaseContent, touch: showcaseTouch });
  });
});
