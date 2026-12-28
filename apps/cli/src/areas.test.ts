import { describe, expect, it } from 'vitest';
import { DEFAULT_AREA, SHARED_WITH_YOU, type LocalRecord, type SpaceInfo } from '@ensydo/kernel';
import {
  findArea,
  findList,
  findListOrArea,
  formatList,
  formatTask,
  project,
  shortId,
  shownLists,
  taskJson,
} from './view';

const t = '00000000100aa';
let n = 0;

/** A list record (an area with kind 'area'); `parent` is the shared parent set on the list */
function list(
  id: string,
  name: string,
  extra: { kind?: 'area'; parent?: string; inbox?: boolean } = {},
): LocalRecord {
  return {
    id,
    spaceId: id,
    keyId: `${id}:1`,
    payload: {
      type: 'list',
      schema: 4,
      t,
      fields: {
        name,
        inbox: !!extra.inbox,
        order: `a${String(n++).padStart(3, '0')}`,
        deletedAt: null,
        ...(extra.kind ? { kind: extra.kind } : {}),
        ...(extra.parent ? { parent: extra.parent } : {}),
      },
    },
    seq: 1,
    dirty: false,
    rev: 0,
    synced: null,
    pending: null,
  } as LocalRecord;
}

/** This user's own placement of a list (in their personal space) */
function placed(listId: string, parent: string): LocalRecord {
  return {
    id: `placement-${listId}`,
    spaceId: 'personal',
    keyId: 'personal:1',
    payload: { type: 'placement', schema: 4, t, fields: { list: listId, parent } },
    seq: 1,
    dirty: false,
    rev: 0,
    synced: null,
    pending: null,
  } as LocalRecord;
}

function task(id: string, listId: string, title: string): LocalRecord {
  return {
    id,
    spaceId: listId,
    keyId: `${listId}:1`,
    payload: {
      type: 'item',
      schema: 4,
      t,
      fields: { kind: 'task', title, body: '', completedAt: null, order: 'a0', deletedAt: null },
    },
    seq: 1,
    dirty: false,
    rev: 0,
    synced: null,
    pending: null,
  } as LocalRecord;
}

const space = (id: string, role: string, members: number) =>
  ({ id, kind: 'list', role, members }) as SpaceInfo;

// IDs look like the app's (UUIDs), so the ID-prefix lookups don't match names by chance.
const id = (k: number) => `0190a1b2-c3d4-7e5f-8a9b-${String(k).padStart(12, '0')}`;
const INBOX = id(1);
const HOME = id(2); // an area
const WORK = id(3); // a shared area
const ERRANDS = id(4); // an empty area
const GROCERIES = id(5);
const HOME_LIST = id(6); // a list named "Home", in Work
const LOOSE = id(7); // no area: shows in the first one of the user's own
const PLANS_HOME = id(8);
const PLANS_WORK = id(9);
const THEIRS = id(10); // shared with this user alone

function view() {
  const records = [
    list(INBOX, 'Inbox', { inbox: true }),
    list(HOME, 'Home', { kind: 'area' }),
    list(WORK, 'Work', { kind: 'area' }),
    list(ERRANDS, 'Errands', { kind: 'area' }),
    list(GROCERIES, 'Groceries'),
    placed(GROCERIES, HOME),
    list(HOME_LIST, 'Home', { parent: WORK }),
    list(LOOSE, 'Loose'),
    list(PLANS_HOME, 'Plans'),
    placed(PLANS_HOME, HOME),
    list(PLANS_WORK, 'Plans', { parent: WORK }),
    list(THEIRS, 'Theirs'),
    task(id(100), HOME_LIST, 'Fix the roof'),
  ];
  return project(records, [
    space(WORK, 'owner', 2),
    space(HOME_LIST, 'owner', 2),
    space(PLANS_WORK, 'owner', 2),
    space(THEIRS, 'editor', 2),
  ]);
}

describe('areas in the CLI', () => {
  it('knows each list’s area as the app shows it: shared, placed, the first area, Shared with you', () => {
    const v = view();
    const place = (x: string) => {
      const l = v.lists.find((l) => l.id === x)!;
      return [l.kind, l.area, l.areaName];
    };
    expect(place(HOME)).toEqual(['area', null, null]);
    expect(place(INBOX)).toEqual(['list', null, null]);
    expect(place(GROCERIES)).toEqual(['list', HOME, 'Home']);
    expect(place(HOME_LIST)).toEqual(['list', WORK, 'Work']);
    // No area: in the user's first own area that isn't shared.
    expect(place(LOOSE)).toEqual(['list', HOME, 'Home']);
    expect(place(THEIRS)).toEqual(['list', null, 'Shared with you']);
    // The sidebar's order: the Inbox, then each area's lists; never an area.
    expect(shownLists(v).map((l) => l.name)).toEqual([
      'Inbox',
      'Groceries',
      'Loose',
      'Plans',
      'Home',
      'Plans',
      'Theirs',
    ]);
  });

  it('never takes an area for a task’s list: a list and an area of one name are no clash', () => {
    const v = view();
    expect(findList(v, 'home').id).toBe(HOME_LIST);
    expect(findList(v, 'Groceries').id).toBe(GROCERIES);
    expect(() => findList(v, 'Work')).toThrow('Work is an area; its lists: Home, Plans');
    expect(() => findList(v, 'errands')).toThrow(
      'Errands is an area with no lists yet (make one: ensydo list add <name> --area "Errands")',
    );
    // By ID too: an area's ID isn't a list's.
    expect(() => findList(v, shortId(HOME))).toThrow('Home is an area; its lists:');
    expect(() => findList(v, 'Nothing')).toThrow('No list "Nothing"');
  });

  it('tells lists of one name apart by their area', () => {
    const v = view();
    expect(() => findList(v, 'plans')).toThrow(
      '"plans" is 2 lists (Home › Plans, Work › Plans): give its area too, as "Home › Plans", or its ID',
    );
    expect(findList(v, 'Work › Plans').id).toBe(PLANS_WORK);
    expect(findList(v, 'home/plans').id).toBe(PLANS_HOME);
    expect(findList(v, 'Plans', 'work').id).toBe(PLANS_WORK);
    expect(() => findList(v, 'Groceries', 'Work')).toThrow('No list "Groceries" in Work');
  });

  it('finds areas, the built-in groups too, and says when a name is a list', () => {
    const v = view();
    expect(findArea(v, 'home').area?.id).toBe(HOME);
    expect(findArea(v, 'Shared with you').key).toBe(SHARED_WITH_YOU);
    expect(findArea(v, 'work').lists.map((x) => x.list.id)).toEqual([HOME_LIST, PLANS_WORK]);
    expect(() => findArea(v, 'groceries')).toThrow(
      "Groceries is a list, not an area (it's in Home)",
    );
    expect(() => findArea(v, 'Garden')).toThrow(
      'No area "Garden" (areas: Home, Work, Errands, Shared with you)',
    );

    // Before the user has an area: their lists are in "Personal", as in the app.
    const flat = project([list(INBOX, 'Inbox', { inbox: true }), list(LOOSE, 'Loose')], []);
    expect(findArea(flat, 'personal').key).toBe(DEFAULT_AREA);
    expect(flat.lists.find((l) => l.id === LOOSE)!.areaName).toBe('Personal');
  });

  it('shares a list or an area; a name that is both needs the ID', () => {
    const v = view();
    expect(findListOrArea(v, 'Work').id).toBe(WORK);
    expect(findListOrArea(v, 'groceries').id).toBe(GROCERIES);
    expect(() => findListOrArea(v, 'Home')).toThrow(
      '"Home" is an area and a list: give its ID (ensydo lists shows them)',
    );
    expect(findListOrArea(v, shortId(HOME)).id).toBe(HOME);
  });

  it('names the area where a list or task is printed, once there are several', () => {
    const v = view();
    const roof = v.tasks.find((x) => x.title === 'Fix the roof')!;
    const l = v.lists.find((x) => x.id === HOME_LIST)!;
    expect(formatList(v, l, [roof])[0]).toBe('Work › Home  (shared, 2 members)');
    expect(formatTask(v, roof)).toContain('area:     Work');
    expect(taskJson(v, roof)).toMatchObject({ list: 'Home', area: 'Work' });

    // One place for lists: no area in the name (the app hides its heading then).
    const flat = project(
      [list(INBOX, 'Inbox', { inbox: true }), list(LOOSE, 'Loose'), task(id(101), LOOSE, 'x')],
      [],
    );
    const loose = flat.lists.find((x) => x.id === LOOSE)!;
    expect(formatList(flat, loose, flat.tasks)[0]).toBe('Loose');
    expect(formatTask(flat, flat.tasks[0]!).join('\n')).not.toContain('area:');
  });
});
