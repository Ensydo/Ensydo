import { areaGroups, DEFAULT_AREA, SHARED_WITH_YOU, type AreaList } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { areaName, areaRows, usedAreaGroups } from './area-rows';

let n = 0;
function list(id: string, extra: Partial<AreaList> = {}): AreaList {
  return {
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    inbox: false,
    order: `a${String(n++).padStart(3, '0')}`,
    parent: null,
    kind: 'list',
    archivedAt: null,
    deletedAt: null,
    ...extra,
  };
}
const area = (id: string, extra: Partial<AreaList> = {}) => list(id, { kind: 'area', ...extra });
const mine = () => true;
/** Rows as text: `# area` for a heading, `<depth> name` for a list */
const shape = (rows: ReturnType<typeof areaRows>) =>
  rows.map((r) => (r.kind === 'area' ? `# ${r.key}` : `${r.depth} ${r.name}`));

describe('areaRows', () => {
  const lists = [
    list('inbox', { inbox: true }),
    area('home'),
    area('work'),
    list('chores', { parent: 'home' }),
    list('q4', { parent: 'work' }),
    // A list named like an area: a list row, never a heading
    list('work-list', { name: 'Work', parent: 'home' }),
  ];

  it("gives each area a heading and its lists a step in, in the sidebar's order", () => {
    expect(shape(areaRows(areaGroups(lists, mine)))).toEqual([
      '# home',
      '1 Chores',
      '1 Work',
      '# work',
      '1 Q4',
    ]);
  });

  it('has no headings while there is one place for lists', () => {
    const one = [area('home'), list('chores', { parent: 'home' }), list('errands')];
    expect(shape(areaRows(areaGroups(one, mine)))).toEqual(['0 Chores', '0 Errands']);
  });

  it("leaves a folded area's lists out, keeping its heading", () => {
    const rows = areaRows(areaGroups(lists, mine), (key) => key === 'home');
    expect(shape(rows)).toEqual(['# home', '# work', '1 Q4']);
  });

  it('names a deeper list from before areas by its path, under its area', () => {
    const old = [
      list('garden'),
      list('beds', { parent: 'garden' }),
      list('roses', { parent: 'beds' }),
      area('work'),
      list('q4', { parent: 'work' }),
    ];
    expect(shape(areaRows(areaGroups(old, mine)))).toEqual([
      '# garden',
      '1 Garden',
      '1 Beds',
      '1 Beds › Roses',
      '# work',
      '1 Q4',
    ]);
  });
});

describe('areaName', () => {
  it("is an area's own name, or the built-in groups' names", () => {
    const groups = areaGroups(
      [area('home', { name: 'Home' }), list('mine'), list('theirs')],
      (id) => id !== 'theirs',
      () => false,
    );
    expect(groups.map((g) => g.key)).toEqual(['home', SHARED_WITH_YOU]);
    expect(groups.map(areaName)).toEqual(['Home', 'Shared with you']);
    const none = areaGroups([list('a'), list('b')], mine);
    expect(none.map((g) => g.key)).toEqual([DEFAULT_AREA]);
    expect(areaName(none[0]!)).toBe('Personal');
  });
});

describe('usedAreaGroups', () => {
  it("keeps the used lists in their areas, archived and trashed ones too, and an area's own events", () => {
    const lists = [
      area('home'),
      area('work'),
      area('club'),
      list('chores', { parent: 'home' }),
      list('old', { parent: 'home', archivedAt: '2026-11-01' }),
      list('gone', { parent: 'work', deletedAt: '2026-11-02' }),
      list('q4', { parent: 'work' }),
      list('quiet', { parent: 'club' }),
    ];
    const groups = usedAreaGroups(lists, new Set(['old', 'gone', 'chores', 'club']), mine);
    expect(groups.map((g) => [g.key, g.lists.map((x) => x.list.id)])).toEqual([
      ['home', ['chores', 'old']],
      ['work', ['gone']],
      ['club', []],
    ]);
    // The lists themselves, as given (archived still).
    expect(groups[0]!.lists[1]!.list).toBe(lists[4]);
    expect(groups[0]!.area).toBe(lists[0]);
  });
});
