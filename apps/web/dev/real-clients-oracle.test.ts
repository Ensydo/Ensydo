import { mergePayloads, type FieldPayload } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';

import type { Device, Person, Rec, View } from '../e2e-real-clients/device';
import { Oracle } from '../e2e-real-clients/oracle';

const person: Person = { name: 'ann', email: 'ann@example.test', password: '', user: 'u1' };
const device = { name: 'ann-phone', person } as Device;

const task = (id: string, fields: Record<string, unknown>) =>
  ({
    id,
    spaceId: 'list',
    seq: 1,
    dirty: false,
    payload: { type: 'item', v: 1, t: '1', fields: { title: `${id} #1`, ...fields } },
  }) as unknown as Rec;

const comment = (item: unknown) =>
  ({
    id: 'C1',
    spaceId: 'list',
    seq: 1,
    dirty: false,
    payload: { type: 'comment', v: 1, t: '1', fields: { body: 'c1 #1', item } },
  }) as unknown as Rec;

/** T1 was there, and was deleted for good */
const problems = (before: Rec[], after: Rec[], deleted = true) => {
  const oracle = new Oracle([person]);
  oracle.look(device, { records: [task('T1', {})], spaces: [] } as unknown as View);
  if (deleted) oracle.purged(task('T1', {}));
  const held = (records: Rec[]) => [{ device, view: { records, spaces: [] } as unknown as View }];
  oracle.unchanged('Restored', held(before), held(after));
  return oracle.problems;
};

/** What T1's record may not follow: before, after, the new owner */
const OTHERS: [string, Rec[], Rec[], string | null][] = [
  ['a parent that was never this one', [], [task('T9', { title: 'T1 #2' })], 'T9'],
  [
    'a parent that came back from another',
    [],
    [task('T9', { title: 'T1 #2', formerIds: ['T7'] })],
    'T9',
  ],
  ['a parent with another title', [], [task('T9', { formerIds: ['T1'] })], 'T9'],
  ['a parent that is nowhere', [], [], 'T9'],
  ['no parent', [], [task('T9', { title: 'T1 #2', formerIds: ['T1'] })], null],
  [
    'a copy while its parent is still there',
    [task('T1', {})],
    [task('T1', {}), task('T9', { title: 'T1 #2', formerIds: ['T1'] })],
    'T9',
  ],
  [
    'a task that was there before',
    [task('T9', { title: 'T1 #2', formerIds: ['T1'] })],
    [task('T9', { title: 'T1 #2', formerIds: ['T1'] })],
    'T9',
  ],
];

describe('what a restored backup may change, for the real clients test', () => {
  // Nightly seed 37338: the parent was deleted for good, the backup still had it.
  it('a subtask that outlived its parent goes back under it, whatever its new ID', () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    expect(problems([task('T2', { parent: 'T1' })], [task('T2', { parent: 'T9' }), back])).toEqual(
      [],
    );
  });

  it('but not under one nobody deleted for good', () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    const found = problems(
      [task('T2', { parent: 'T1' })],
      [task('T2', { parent: 'T9' }), back],
      false,
    );
    expect(found).toHaveLength(1);
  });

  it.each(OTHERS)('but not under %s', (_, before, after, parent) => {
    const found = problems(
      [task('T2', { parent: 'T1' }), ...before],
      [task('T2', { parent }), ...after],
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('parent was "T1"');
  });

  // Nightly seed 964893: as above, with a comment.
  it('a comment that outlived its task goes back to it, whatever its new ID', () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    expect(problems([comment('T1')], [comment('T9'), back])).toEqual([]);
  });

  it('but not to one nobody deleted for good', () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    expect(problems([comment('T1')], [comment('T9'), back], false)).toHaveLength(1);
  });

  it('nor to one in another list', () => {
    const back = { ...task('T9', { title: 'T1 #2', formerIds: ['T1'] }), spaceId: 'other' };
    expect(problems([comment('T1')], [comment('T9'), back])).toHaveLength(1);
  });

  it("a comment's other fields don't follow the task", () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    const on = (parent: string) => {
      const c = comment('T8');
      c.payload!.fields!.parent = parent;
      return c;
    };
    const found = problems([on('T1')], [on('T9'), back]);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('parent was "T1"');
  });

  it.each(OTHERS)("a comment doesn't go to %s", (_, before, after, item) => {
    const found = problems([comment('T1'), ...before], [comment(item), ...after]);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('item was "T1"');
  });

  it("a comment's text stays, also as it goes back to its task", () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    const other = comment('T9');
    other.payload!.fields!.body = 'c1 #2';
    const found = problems([comment('T1')], [other, back]);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('body was "c1 #1"');
  });

  it("a task doesn't change the task it says it's a comment on", () => {
    const back = task('T9', { title: 'T1 #2', formerIds: ['T1'] });
    const found = problems([task('T2', { item: 'T1' })], [task('T2', { item: 'T9' }), back]);
    expect(found).toHaveLength(1);
  });

  // For the log of a red like nightly seed 964894's: whose value it is now.
  it('says what a changed task had, what its other copies had, and when each was written', () => {
    const at = (r: Rec, t: string) => ({ ...r, payload: { ...r.payload!, t } });
    const copy = at(task('T8', { title: 'T3 #5' }), '7');
    const found = problems(
      [at(task('T7', { title: 'T3 #2' }), '3'), copy],
      [at(task('T7', { title: 'T3 #5' }), '7'), copy],
    );
    expect(found).toEqual([
      'Restored, ann-phone: item "T3 #2" T7: title was "T3 #2" (3), and is "T3 #5" (7)\n' +
        '  its copy T8 in the list list had "T3 #5" (7)',
    ]);
  });

  it('says what a copy last had that this device no longer has', () => {
    const was = task('T7', { title: 'T1 #2', formerIds: ['T1'] });
    const found = problems([was], [task('T7', { title: 'T1 #1', formerIds: ['T1'] })], false);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(
      '\n  its copy T1, no longer here, last had "T1 #1" (1) in the list list',
    );
  });
});

describe('which of two values stays, for the real clients test', () => {
  const record = (type: string, fields: Record<string, unknown>, t: string) =>
    ({
      id: 'R',
      spaceId: 'u1',
      seq: 1,
      dirty: false,
      payload: { type, v: 1, t, fields },
    }) as unknown as Rec;
  const view = (r: Rec) => ({ records: [r], spaces: [], purges: [], rescued: '' }) as View;
  /** Both were seen, one after the other, and `kept` is what's there at the end */
  const found = (seen: Rec[], kept: Rec) => {
    const oracle = new Oracle([person]);
    for (const r of seen) oracle.look(device, view(r));
    return oracle.check([{ device, view: view(kept) }]);
  };
  // Nightly seed 343744: two devices of the owner noted when somebody was gone. One took the time
  // first (…871) and wrote it last, the other in between (…882). The later time is right.
  const [first, larger] = [
    record('inviteTimes', { goneAt: 1798755145871 }, '0myc4ddb5000w07va9s2t5'),
    record('inviteTimes', { goneAt: 1798755145882 }, '0myc4dday00344rkm0ruoh'),
  ];

  it('as the merge has it', () => {
    const [a, b] = [first, larger].map((r) => r.payload as unknown as FieldPayload);
    expect(mergePayloads(a!, b!).fields).toEqual({ goneAt: 1798755145882 });
    expect(mergePayloads(b!, a!).fields).toEqual({ goneAt: 1798755145882 });
  });

  it.each([
    ['first', [larger, first]],
    ['last', [first, larger]],
  ])('the larger one where the merge keeps that, seen %s, though written earlier', (_, seen) => {
    expect(found(seen, larger)).toEqual([]);
  });

  it.each([
    ['first', [larger, first]],
    ['last', [first, larger]],
  ])('but not the smaller one, though written later (the larger one seen %s)', (_, seen) => {
    expect(found(seen, first)).toEqual([
      'inviteTimes R: lost goneAt = 1798755145882 (0myc4dday00344rkm0ruoh, ann-phone), ' +
        "it's 1798755145871 (0myc4ddb5000w07va9s2t5)",
    ]);
  });

  it('nor none at all', () => {
    expect(found([larger], record('inviteTimes', {}, '0myc4ddb5'))).toHaveLength(1);
  });

  // As the merge has it: only numbers have a larger one.
  it.each([
    ['a text', 'later', 'sooner'],
    ['nothing', null, 5],
    ['a number over a text', 5, 'later'],
  ])('and the newest one where one of them is no number: %s', (_, now, before) => {
    const [older, newer] = [
      record('inviteTimes', { goneAt: before }, '1'),
      record('inviteTimes', { goneAt: now }, '2'),
    ];
    const merged = mergePayloads(
      older.payload as unknown as FieldPayload,
      newer.payload as unknown as FieldPayload,
    );
    expect(merged.fields).toEqual({ goneAt: now });
    expect(found([older, newer], newer)).toEqual([]);
    expect(found([older, newer], older)).toHaveLength(1);
  });

  it('and the newest one everywhere else, larger or not', () => {
    const [older, newer] = [record('list', { order: 9 }, '1'), record('list', { order: 3 }, '2')];
    expect(found([older, newer], newer)).toEqual([]);
    expect(found([older, newer], older)).toHaveLength(1);
  });
});
