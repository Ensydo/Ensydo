import { mergePayloads, normalize, type FieldPayload } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';

import type { Device, Person, Rec, View } from '../e2e-real-clients/device';
import { mergeIntoMoved } from '../../../packages/kernel/test/internal';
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
  const oracle = new Oracle([person], () => '0.00');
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

describe("a newer value a restored backup had under a moved task's old ID, for the real clients test", () => {
  // Run 53098125060, seed 279258 (and nightly seed 964894): two devices moved T1, and one of its
  // copies never heard of the title it got between the moves. The backup still had the original.
  const [made, moved, titled, later] = [
    '0mycm47nw002x1njkz8br1',
    '0mycm48vd003m6ap0cgf7',
    '0mycm490w001x1njkz8br1',
    '0mycm4jan002m6ap0cgf7',
  ];
  const stepOn = '0mycm490w002x1njkz8br1';
  const item = (id: string, fields: object, ts?: object, t = made) =>
    ({
      id,
      spaceId: 'list',
      seq: 1,
      dirty: false,
      payload: { type: 'item', schema: 4, t, ...(ts && { ts }), fields },
    }) as unknown as Rec;
  type Times = Record<string, string>;
  const original = (fields: object = { title: 'T1 #2' }, ts: Times = { title: titled }) =>
    item('T1', fields, ts);
  const copy = (fields: object = {}, ts: Times = {}) =>
    item('T7', { title: 'T1 #1', formerIds: ['T1'], ...fields }, { formerIds: moved, ...ts });
  const note = (at: string, t = stepOn, over = made) => ({ t, fields: { at, over } });
  const brought = (fields: object = {}, ts: Times = {}) =>
    copy(
      { title: 'T1 #2', broughtAt: { title: note(titled) }, ...fields },
      { title: stepOn, ...ts },
    );
  const view = (records: Rec[]) =>
    ({ records, spaces: [], purges: [], rescued: '' }) as unknown as View;
  const changed = (was: Rec, before: Rec[], after: Rec[], restored: Rec[] | null = []) => {
    const oracle = new Oracle([person], () => '0.00');
    oracle.look(device, view([was]));
    if (restored) {
      oracle.backupsComeBack();
      oracle.look(device, view(restored));
    }
    const held = (records: Rec[]) => [{ device, view: view(records) }];
    oracle.unchanged('Restored', held(before), held(after));
    return oracle.problems;
  };

  it('may come to a copy that had an older one', () => {
    expect(changed(original(), [copy()], [brought()])).toEqual([]);
  });

  it('as the kernel writes it', () => {
    const [to, from] = [copy(), original()].map((r) => r.payload as never);
    expect(mergeIntoMoved(to!, from!, null, () => later)).toEqual(
      normalize(brought().payload as never),
    );
  });

  it('also where the copy has something newer still by another device, a step after that', () => {
    const at = '0mycm4jan003x1njkz8br1';
    const [was, is] = [{ priority: 1 }, { broughtAt: { title: note(titled, at) }, priority: 1 }];
    const times = { priority: later };
    const after = brought(is, { ...times, title: at });
    const [to, from] = [copy(was, times), original()].map((r) => r.payload as never);
    expect(mergeIntoMoved(to!, from!, null, () => later)).toEqual(
      normalize(after.payload as never),
    );
    expect(changed(original(), [copy(was, times)], [after])).toEqual([]);
    // (Not a step after the older of the two, and not by the device of the newer.)
    const theirs = '0mycm4jan003m6ap0cgf7';
    for (const [title, wrong] of [
      [note(titled, stepOn), stepOn],
      [note(titled, theirs), theirs],
    ] as const) {
      const red = brought({ ...is, broughtAt: { title } }, { ...times, title: wrong });
      expect(changed(original(), [copy(was, times)], [red])).toHaveLength(1);
    }
  });

  it.each<[string, Rec, Rec]>([
    [
      'had none',
      copy(),
      copy(
        { priority: 3, broughtAt: { priority: note(titled, stepOn, '') } },
        { priority: stepOn },
      ),
    ],
    [
      'had one brought over before',
      copy({ priority: 1, broughtAt: { priority: note(made, moved, '') } }, { priority: moved }),
      copy({ priority: 3, broughtAt: { priority: note(titled) } }, { priority: stepOn }),
    ],
  ])('and says when what it replaced was written: a copy that %s', (_, was, is) => {
    const from = original({ title: 'T1 #1', priority: 3 }, { priority: titled });
    expect(mergeIntoMoved(was.payload as never, from.payload as never, null, () => later)).toEqual(
      normalize(is.payload as never),
    );
    expect(changed(from, [was], [is])).toEqual([]);
  });

  it.each<[string, object, string]>([
    ['says another time', { priority: 3, broughtAt: { priority: note(later) } }, stepOn],
    ['changes alone', { priority: 1, broughtAt: { priority: note(titled) } }, moved],
  ])('but not where the note of one brought over before %s', (_, fields, t) => {
    const from = original({ title: 'T1 #1', priority: 3 }, { priority: titled });
    const was = copy(
      { priority: 1, broughtAt: { priority: note(made, moved, '') } },
      { priority: moved },
    );
    const found = changed(from, [was], [copy(fields, { priority: t })]);
    expect(found.filter((p) => p.includes(': broughtAt/priority/at was'))).toHaveLength(1);
    expect(found.filter((p) => p.includes(': broughtAt/priority/over was'))).toHaveLength(1);
  });

  it('but never an older one over a newer one, whatever time it gets', () => {
    // The title the copy has is the newer, and the old one comes with a time past it
    const at = '0mycm4jan003x1njkz8br1';
    const was = copy({}, { title: later });
    for (const written of [titled, later]) {
      const after = brought({ broughtAt: { title: note(written, at) } }, { title: at });
      expect(changed(original(), [was], [after])).toHaveLength(1);
    }
    // Nor one written at the same time
    const same = copy({}, { title: titled });
    expect(changed(original(), [same], [brought()])).toHaveLength(1);
  });

  const other = '0mycm490w002m6ap0cgf7';
  const two = '0mycm490w003x1njkz8br1';
  it.each<[string, Rec[]]>([
    ['a title nobody gave it there', [brought({ title: 'T1 #3' })]],
    ['the value of an ID it never had', [brought({ formerIds: ['T5'] })]],
    ['a copy without the IDs it had', [brought({ formerIds: undefined })]],
    ['the value while the original is there', [brought(), original()]],
    [
      'a time by another device',
      [brought({ broughtAt: { title: note(titled, other) } }, { title: other })],
    ],
    ['a time two steps on', [brought({ broughtAt: { title: note(titled, two) } }, { title: two })]],
    ['no note of when it was written', [brought({ broughtAt: undefined })]],
    ['a note of another time', [brought({ broughtAt: { title: note(made) } })]],
    ['a note for another time', [brought({ broughtAt: { title: note(titled, two) } })]],
    [
      'a note of another time for what it replaced',
      [brought({ broughtAt: { title: note(titled, stepOn, moved) } })],
    ],
    [
      'a note without what it replaced',
      [brought({ broughtAt: { title: { t: stepOn, fields: { at: titled } } } })],
    ],
  ])('nor may it be %s', (_, after) => {
    const found = changed(original(), [copy()], after);
    expect(found.filter((p) => p.includes('title was'))).toHaveLength(1);
  });

  it('nor when no backup was restored', () => {
    expect(changed(original(), [copy()], [brought()], null)).toHaveLength(1);
  });

  it('nor what the restore itself wrote there', () => {
    // The original comes back with an old title and a new time, and is seen so before it goes
    const wrong = original({ title: 'T1 #1' }, { title: titled });
    const was = copy({ title: 'T1 #2' });
    const is = brought({ title: 'T1 #1' });
    expect(changed(original({ title: 'T1 #2' }, {}), [was], [is], [wrong])).toHaveLength(1);
  });

  it('nor when the copy named the ID only after the restore', () => {
    for (const formerIds of [['T5'], undefined]) {
      const found = changed(original(), [copy({ formerIds })], [brought()]);
      expect(found.filter((p) => p.includes('title was'))).toHaveLength(1);
    }
  });

  it('nor from another task', () => {
    const was = original({ title: 'T2 #1', priority: 3 }, { priority: titled });
    const is = copy({ priority: 3, broughtAt: { priority: note(titled) } }, { priority: stepOn });
    const own = original({ title: 'T1 #1', priority: 3 }, { priority: titled });
    expect(changed(own, [copy({ priority: 1 })], [is])).toEqual([]);
    expect(changed(was, [copy({ priority: 1 })], [is])).toHaveLength(1);
  });

  it('nor when the original was there before the restore', () => {
    expect(changed(original(), [copy(), original()], [brought()])).toHaveLength(1);
  });

  it.each(['body', 'parent', 'section', 'order', 'assignee', 'assignedBy'])(
    'nor for its %s, which a move sets or a merge puts together',
    (name) => {
      const was = original({ title: 'T1 #1', [name]: 'new' }, { [name]: titled });
      const is = copy({ [name]: 'new', broughtAt: { [name]: note(titled) } }, { [name]: stepOn });
      const found = changed(was, [copy({ [name]: 'old' })], [is]);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(`${name} was "old"`);
    },
  );

  it('nor for the IDs it had, or a line of its checklist', () => {
    const line = (text: string, t: string) => ({ l1: { t, fields: { text } } });
    const lines = changed(
      original({ title: 'T1 #1', checklist: line('new', titled) }, {}),
      [copy({ checklist: line('old', made) })],
      [copy({ checklist: line('new', stepOn), broughtAt: { checklist: note(titled) } })],
    );
    expect(lines).toHaveLength(1);
    const ids = changed(
      original({ title: 'T1 #1', formerIds: ['T0', 'T1'] }, { formerIds: titled }),
      [copy()],
      [
        copy(
          { formerIds: ['T0', 'T1'], broughtAt: { formerIds: note(titled) } },
          { formerIds: stepOn },
        ),
      ],
    );
    expect(ids).toHaveLength(1);
  });

  it("nor for a field of that name in a record that isn't a task", () => {
    const comment = (r: Rec) => ({ ...r, payload: { ...r.payload, type: 'comment' } }) as Rec;
    expect(changed(original(), [comment(copy())], [comment(brought())])).toHaveLength(1);
  });

  it("nor for a comment's text", () => {
    const text = (id: string, body: string, t: string, more: object = {}) =>
      ({
        ...item(id, { item: 'T7', body, ...more }, { body: t }),
        payload: {
          type: 'comment',
          schema: 4,
          t: made,
          ts: { body: t },
          fields: { item: 'T7', body, ...more },
        },
      }) as unknown as Rec;
    const to = { formerIds: ['C1'] };
    const found = changed(
      text('C1', 'c1 #2', titled),
      [text('C2', 'c1 #1', made, to)],
      [text('C2', 'c1 #2', stepOn, { ...to, broughtAt: { body: note(titled) } })],
    );
    expect(found).toHaveLength(1);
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
    const oracle = new Oracle([person], () => '0.00');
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
        "it's 1798755145871 (0myc4ddb5000w07va9s2t5); last seen in R of the list u1 on ann-phone at 0.00",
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

describe('when two devices have the same record, for the real clients test', () => {
  const [made, named, marked] = [
    '0mycjzbz00002leq14qm57',
    '0mycjzlqu0002leq14qm57',
    '0myck6ma90009m6ap0cgf7',
  ];
  type Stamped = Pick<FieldPayload, 't' | 'ts' | 'fields'>;
  const differ = (a: object, b: object) => {
    const held = [a, b].map((payload, i) => ({
      device: { name: `ann-${i}`, person } as Device,
      view: {
        records: [{ id: 'R', spaceId: 'u1', seq: 1, dirty: false, payload }],
        spaces: [],
        purges: [],
        rescued: '',
      } as unknown as View,
    }));
    const oracle = new Oracle([person], () => '0.00');
    oracle.agree(held);
    return oracle.problems;
  };

  const fields = { forRoutine: false, idKey: 'k', name: 'L1 #2', order: 'a0' };
  const list = (stamped: Partial<Stamped>, more: object = {}) => ({
    type: 'list',
    schema: 4,
    t: made,
    ts: { name: named, order: marked },
    fields,
    ...stamped,
    ...more,
  });
  // Seed 279258: the list had been the Inbox, and came back from a backup as a copy, which isn't.
  // The device that restored it went on with the times as they were put down with that field.
  const restored = list({ t: marked, ts: { forRoutine: made, idKey: made, name: named } });

  it('whichever way its times are put down', () => {
    expect(normalize(restored as unknown as FieldPayload)).toEqual(list({}));
    expect(differ(restored, list({}))).toEqual([]);
    expect(differ(list({ ts: { name: named, order: marked, inbox: marked } }), list({}))).toEqual(
      [],
    );
  });

  it.each<[string, object]>([
    ["a field's time", list({ ts: { name: marked, order: marked } })],
    ["a field's time that t stands for", list({ t: named })],
    ["a field's value", list({ fields: { ...fields, name: 'L1 #3' } })],
    ['a field it lacks', list({ fields: { forRoutine: false, idKey: 'k', name: 'L1 #2' } })],
    ['a field more, without a value', list({ fields: { ...fields, color: null } })],
    [
      'a newest time, of no field',
      list({
        t: '0myck6zzz0009m6ap0cgf7',
        ts: { forRoutine: made, idKey: made, name: named, order: marked },
      }),
    ],
    ['anything beside the fields', list({}, { schema: 5 })],
  ])('not with another: %s', (_, other) => {
    expect(differ(restored, other)).toHaveLength(1);
    expect(differ(other, restored)).toHaveLength(1);
  });

  const item = (line: Stamped, more: Record<string, unknown> = {}) => ({
    type: 'item',
    schema: 4,
    t: made,
    fields: { title: 'T1 #1', checklist: { l1: line }, ...more },
  });
  const line = { t: marked, ts: { text: made }, fields: { text: 'n1.', done: true, order: 'a0' } };
  const sameLine = { ...line, t: made, ts: { done: marked, order: marked } };

  it("nor does it matter in a checklist's line", () => {
    expect(differ(item(line), item(sameLine))).toEqual([]);
  });

  it.each<[string, object]>([
    ["a line's time", item({ ...line, ts: { text: named } })],
    ["a line's newest time, of no field", item({ ...line, ts: { text: made, x: '0myck6zzz' } })],
    ["a line's value", item({ ...line, fields: { ...line.fields, done: false } })],
    ['a value a line lacks', item({ ...line, fields: { text: 'n1.', done: true } })],
    ['a line it lacks', item(line, { checklist: {} })],
    ['a line more', item(line, { checklist: { l1: line, l2: line } })],
    ['no checklist', { ...item(line), fields: { title: 'T1 #1' } }],
  ])('but not with another: %s', (_, other) => {
    expect(differ(item(sameLine), other)).toHaveLength(1);
    expect(differ(other, item(sameLine))).toHaveLength(1);
  });
});
