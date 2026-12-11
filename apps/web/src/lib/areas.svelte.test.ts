import { describe, expect, it, vi } from 'vitest';
import type { List } from './tasks';

// Lists' roles as of the last sync: `watched` is someone's routine this user only watches
const app = vi.hoisted(() => ({
  spaces: [{ id: 'watched', role: 'viewer', members: 2 }] as {
    id: string;
    role: string;
    members: number;
  }[],
}));
vi.mock('./app.svelte', () => ({ app }));
const { listedList, sidebarAreas } = await import('./areas.svelte');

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
    list('watched'),
  ];

  it('never show as a list, nor do lists the user only watches', () => {
    expect(lists.filter(listedList).map((l) => l.id)).toEqual(['groceries']);
  });

  it('stay out of the sidebar (and Move to, the pickers: sidebarAreas)', () => {
    const shown = sidebarAreas(lists).flatMap((g) => g.lists.map((x) => x.list.id));
    expect(shown).toEqual(['groceries']);
  });
});
