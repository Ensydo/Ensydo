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

/** T1 was there, and was deleted for good */
const problems = (before: Rec[], after: Rec[], deleted = true) => {
  const oracle = new Oracle([person]);
  oracle.look(device, { records: [task('T1', {})], spaces: [] } as unknown as View);
  if (deleted) oracle.purged(task('T1', {}));
  const held = (records: Rec[]) => [{ device, view: { records, spaces: [] } as unknown as View }];
  oracle.unchanged('Restored', held(before), held(after));
  return oracle.problems;
};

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

  it.each([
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
  ])('but not under %s', (_, before, after, parent) => {
    const found = problems(
      [task('T2', { parent: 'T1' }), ...before],
      [task('T2', { parent }), ...after],
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('parent was "T1"');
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
