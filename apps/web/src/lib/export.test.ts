import { describe, expect, it } from 'vitest';
import { MemoryStorage, normalize, type LocalRecord } from '@ensydo/kernel';
import {
  csvField,
  CSV_COLUMNS,
  EXPORT_VERSION,
  exportAll,
  exportOneList,
  fileSafe,
  repeatText,
  toCsv,
  toJson,
  wholeList,
} from './export';
import { project } from './tasks';

const meta = { seq: 1, dirty: false, rev: 1, synced: null, pending: null };
const t = '00000000100aa';
const f = <T>(v: T) => v;

const list = (id: string, name: string, extra: object = {}): LocalRecord => ({
  id,
  spaceId: id,
  keyId: `${id}:1`,
  payload: {
    type: 'list',
    schema: 4,
    t: '00000000100aa',
    fields: {
      name: f(name),
      inbox: f(false),
      order: f('a0'),
      deletedAt: f(null),
      ...extra,
    },
  } as never,
  ...meta,
});

/** An item as opened (normalized), so a `due` from an older version reads as its start */
const item = (id: string, spaceId: string, fields: object): LocalRecord => ({
  id,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: normalize({
    type: 'item',
    schema: 4,
    t: '00000000100aa',
    fields: {
      kind: f('task'),
      title: f(id),
      body: f(''),
      completedAt: f(null),
      order: f('a0'),
      deletedAt: f(null),
      ...fields,
    },
  } as never),
  ...meta,
});

const records: LocalRecord[] = [
  list('L1', 'Work, "main"'),
  list('L2', 'Old', { deletedAt: f('2026-10-01T00:00:00Z') }),
  {
    id: 'S1',
    spaceId: 'L1',
    keyId: 'L1:1',
    payload: {
      type: 'section',
      schema: 4,
      t: '00000000100aa',
      fields: { name: f('Phase 1'), order: f('a0'), deletedAt: f(null) },
    } as never,
    ...meta,
  },
  item('T1', 'L1', {
    title: f('Write, report'),
    body: f('Line 1\nLine "2"'),
    section: f('S1'),
    // Written before the start date was called `start`
    due: f({ date: '2026-10-20', time: '09:30' }),
    deadline: f({ date: '2026-10-25', time: null }),
    repeat: f({ freq: 'weekly', interval: 2, days: [1, 3] }),
    reminders: f([-30, 0]),
    priority: f(3),
    tags: f(['a', 'b']),
    checklist: f({
      c1: { t, fields: { text: 'one', done: '2026-10-02T00:00:00Z', order: 'a0' } },
      c2: { t, fields: { text: 'two', order: 'a1' } },
    }),
    attachments: f({
      a1: {
        t,
        fields: {
          name: 'x.pdf',
          type: 'application/pdf',
          size: 12,
          key: 'SECRETKEY',
          addedAt: '2026-10-03T00:00:00Z',
        },
      },
    }),
  }),
  item('T2', 'L1', { title: f('Sub'), parent: f('T1'), order: f('a1') }),
  item('T3', 'L1', { title: f('Done'), completedAt: f('2026-10-05T00:00:00Z'), order: f('a2') }),
  item('T4', 'L1', { title: f('Gone'), deletedAt: f('2026-10-06T00:00:00Z'), order: f('a3') }),
  item('T5', 'L2', { title: f('In old list') }),
];

const view = project(records);
const now = new Date('2026-10-18T12:00:00Z');

describe('csvField', () => {
  it('quotes only when needed and doubles quotes', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField(null)).toBe('');
    expect(csvField(3)).toBe('3');
  });
});

describe('repeatText', () => {
  it('describes rules', () => {
    expect(repeatText(null)).toBe('');
    expect(repeatText({ freq: 'daily', interval: 1 })).toBe('every day');
    expect(repeatText({ freq: 'weekly', interval: 2, days: [1, 3], from: 'done' })).toBe(
      'every 2 weeks on 1,3 after completion',
    );
    expect(repeatText({ freq: 'monthly', interval: 1, day: 31, last: true })).toBe(
      'every month on the last day',
    );
  });
});

describe('fileSafe', () => {
  it('removes characters file systems dislike', () => {
    expect(fileSafe('a/b:c*?')).toBe('a b c');
    expect(fileSafe('   ')).toBe('list');
  });
});

describe('JSON export', () => {
  it('exports one list with all tasks, states and metadata but no keys', () => {
    const data = exportOneList(
      view.lists.find((l) => l.id === 'L1')!,
      now,
    );
    expect(data).toMatchObject({
      format: 'ensydo-export',
      version: EXPORT_VERSION,
      exportedAt: '2026-10-18T12:00:00.000Z',
      scope: 'list',
    });
    expect(data.habits).toBeUndefined();
    const l = data.lists[0]!;
    expect(l.sections).toEqual([{ id: 'S1', name: 'Phase 1' }]);
    expect(l.tasks.map((x) => x.id).sort()).toEqual(['T1', 'T2', 'T3', 'T4']);
    const t1 = l.tasks.find((x) => x.id === 'T1')!;
    expect(t1).toMatchObject({
      notes: 'Line 1\nLine "2"',
      section: 'S1',
      start: { date: '2026-10-20', time: '09:30' },
      priority: 3,
      tags: ['a', 'b'],
      reminders: [-30, 0],
      attachments: [
        { name: 'x.pdf', type: 'application/pdf', size: 12, addedAt: '2026-10-03T00:00:00Z' },
      ],
    });
    expect(t1.checklist.map((c) => [c.text, !!c.done])).toEqual([
      ['two', false],
      ['one', true],
    ]);
    expect(l.tasks.find((x) => x.id === 'T2')!.parent).toBe('T1');
    expect(l.tasks.find((x) => x.id === 'T3')).toMatchObject({ completed: true, trashed: false });
    expect(l.tasks.find((x) => x.id === 'T4')).toMatchObject({ completed: false, trashed: true });
    expect(toJson(data)).not.toContain('SECRETKEY');
    expect(JSON.parse(toJson(data))).toEqual(data);
  });

  it('exports an area as an area, and the lists in it with it as their parent', () => {
    const data = exportAll(
      project([
        list('A1', 'Home', { kind: f('area') }),
        list('L3', 'Groceries', { parent: f('A1') }),
      ]),
      now,
    );
    expect(data.lists.map((l) => [l.id, l.kind, l.parent])).toEqual([
      ['A1', 'area', null],
      ['L3', 'list', 'A1'],
    ]);
  });

  it("leaves out the lists made for a routine (they're no list to the user)", () => {
    const data = exportAll(
      project([
        list('L1', 'Groceries'),
        list('L2', 'Floss', { forRoutine: f(true) }),
        list('L3', 'Run', { forRoutine: f(true), deletedAt: f('2026-12-01T00:00:00.000Z') }),
      ]),
      now,
    );
    expect(data.lists.map((l) => l.id)).toEqual(['L1']);
  });

  it('exports everything including lists in the trash', () => {
    const data = exportAll(view, now);
    expect(data.scope).toBe('all');
    expect(data.lists.map((l) => l.id).sort()).toEqual(['L1', 'L2']);
    expect(data.lists.find((l) => l.id === 'L2')!.trashedAt).toBe('2026-10-01T00:00:00Z');
    expect(data.habits).toEqual([]);
  });
});

describe('wholeList', () => {
  it('has the tasks completed long ago that the view leaves out, in the list where it is', async () => {
    const old = item('T6', 'L1', {
      title: f('Done long ago'),
      completedAt: f('2026-08-01T00:00:00Z'),
      order: f('a4'),
    });
    const storage = new MemoryStorage();
    const all = [...records, old];
    await storage.modify(
      all.map((r) => r.id),
      (_, id) => all.find((r) => r.id === id),
    );
    // The workspace's view reads only what isn't cold, and has the list in a folder.
    const shown = { ...project(records).lists.find((l) => l.id === 'L1')!, parent: 'F1' };
    expect(exportOneList(shown).lists[0]!.tasks.map((t) => t.id)).not.toContain('T6');

    const whole = await wholeList(storage, shown);
    expect(exportOneList(whole).lists[0]!.tasks.map((t) => t.id)).toEqual([
      'T1',
      'T2',
      'T3',
      'T4',
      'T6',
    ]);
    expect(toCsv(whole)).toContain('Done long ago');
    expect(whole.parent).toBe('F1');
    expect(whole.name).toBe('Work, "main"');
  });
});

describe('CSV export', () => {
  const csv = toCsv(view.lists.find((l) => l.id === 'L1')!);
  const lines = csv.split('\r\n');

  it('has a header and escapes fields', () => {
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(csv).toContain('"Work, ""main"""');
    expect(csv).toContain('"Write, report"');
    expect(csv).toContain('"Line 1\nLine ""2"""');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('writes status, dates, priority and checklist', () => {
    expect(csv).toContain(',2026-10-20,09:30,2026-10-25,,"every 2 weeks on 1,3",-30 0,high,');
    expect(csv).toContain(',trashed,');
    expect(csv).toContain(',completed,2026-10-05T00:00:00Z');
    expect(csv).toContain(',high,"a, b","[ ] two\n[x] one",0,x.pdf');
  });
});

// @feature:lists.shopping
it('says a list is a shopping list, and not the cart it only shows as its icon', () => {
  const section = (id: string, fields: object): LocalRecord => ({
    ...list(id, id),
    spaceId: 'S',
    payload: {
      type: 'section',
      schema: 4,
      t,
      fields: { name: id, order: 'a0', deletedAt: null, ...fields },
    } as never,
  });
  const exported = (extra: object) => {
    const records = [
      list('S', 'Shop', extra),
      section('Dairy', { group: 'dairy' }),
      section('Party', { order: 'a1' }),
    ];
    const { icon, shopping, sections } = exportOneList(project(records).lists[0]!).lists[0]!;
    return { icon, shopping, sections };
  };
  expect(exported({ shopping: { on: true, round: 1 } })).toEqual({
    icon: null,
    shopping: true,
    sections: [
      { id: 'Dairy', name: 'Dairy', group: 'dairy' },
      { id: 'Party', name: 'Party' },
    ],
  });
  expect(exported({}).shopping).toBeUndefined();
});
