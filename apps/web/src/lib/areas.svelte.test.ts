import { describe, expect, it, vi } from 'vitest';
import { changeable } from './changeable';
import type { List } from './tasks';

// Lists' roles as of the last sync: this user may only look at `looked` and `watched`, the second
// made for someone's routine
const app = vi.hoisted(() => ({
  spaces: [
    { id: 'watched', role: 'viewer', members: 2 },
    { id: 'looked', role: 'viewer', members: 2 },
    { id: 'shared', role: 'editor', members: 2 },
  ] as {
    id: string;
    role: string;
    members: number;
  }[],
}));
vi.mock('./app.svelte', () => ({ app }));
const { groupKeys, listedList, onlyLooks, sidebarAreas, takesRoutine, targetAreas } =
  await import('./areas.svelte');

const list = (id: string, extra: Partial<List> = {}) =>
  ({
    id,
    name: id,
    inbox: false,
    forRoutine: false,
    order: id,
    parent: null,
    kind: 'list',
    archivedAt: null,
    deletedAt: null,
    ...extra,
  }) as List;

describe('lists made for a routine (2026-12-04)', () => {
  const lists = [
    list('groceries'),
    list('floss', { name: 'Floss', forRoutine: true }),
    list('watched', { forRoutine: true }),
  ];

  it('never show as a list', () => {
    expect(lists.filter(listedList).map((l) => l.id)).toEqual(['groceries']);
  });

  it('stay out of the sidebar (and Move to, the pickers: sidebarAreas)', () => {
    const shown = sidebarAreas(lists).flatMap((g) => g.lists.map((x) => x.list.id));
    expect(shown).toEqual(['groceries']);
  });
});

describe('lists only to look at (TZUZD20X)', () => {
  const lists = [list('groceries'), list('looked', { lookOnly: true }), list('shared')];
  const ids = (groups: ReturnType<typeof sidebarAreas>) =>
    groups.flatMap((g) => g.lists.map((x) => x.list.id));

  it('are in the sidebar like any list', () => {
    expect(ids(sidebarAreas(lists))).toEqual(['groceries', 'looked', 'shared']);
  });

  it('are no place to add or move anything to', () => {
    expect(ids(targetAreas(lists))).toEqual(['groceries', 'shared']);
    expect(lists.filter(changeable).map((l) => l.id)).toEqual(['groceries', 'shared']);
    expect(lists.filter(takesRoutine).map((l) => l.id)).toEqual(['groceries', 'shared']);
  });

  it('are those with the role to look; one no server knows is the user’s own', () => {
    expect(['looked', 'watched', 'shared', 'groceries'].map(onlyLooks)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("the sidebar's keys for its groups", () => {
  const g = (...keys: string[]) => keys.map((key) => ({ key }));

  it('keeps the lone group when its area is made and when a second one shows', () => {
    const keys = groupKeys();
    const [first] = keys(g('default'), false);
    expect(keys(g('personal'), false)).toEqual([first]);
    expect(keys(g('personal', 'work'), true)).toEqual([first, 'work']);
    // Wherever it's moved to, and with others gone again.
    expect(keys(g('work', 'personal'), true)).toEqual(['work', first]);
    expect(keys(g('personal'), false)).toEqual([first]);
  });

  it('gives every group its own key when headings show from the start', () => {
    expect(groupKeys()(g('personal', 'work'), true)).toEqual(['personal', 'work']);
  });
});
