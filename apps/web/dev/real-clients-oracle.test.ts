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
