import { describe, expect, it } from 'vitest';
import { byCompletedDesc } from './compare.js';
import { crossesSections, moveToEnd, nestTargetFor, NEST_PX } from './drag.js';

describe('byCompletedDesc', () => {
  const at = (completedAt: string | null) => ({ completedAt });

  it('puts the newest first and returns 0 for equal times', () => {
    expect(byCompletedDesc(at('2026-10-02'), at('2026-10-01'))).toBeLessThan(0);
    expect(byCompletedDesc(at('2026-10-01'), at('2026-10-02'))).toBeGreaterThan(0);
    expect(byCompletedDesc(at('2026-10-01'), at('2026-10-01'))).toBe(0);
  });

  it('puts tasks without a completion last', () => {
    const sorted = [at(null), at('2026-10-01'), at('2026-10-03')].sort(byCompletedDesc);
    expect(sorted.map((t) => t.completedAt)).toEqual(['2026-10-03', '2026-10-01', null]);
  });
});

describe('nestTargetFor', () => {
  const ids = { a: ['t1', 't2', 't3'], b: ['t4'] };

  it('is the task above, once dragged far enough right', () => {
    expect(nestTargetFor(ids, 't2', NEST_PX, false)).toBe('t1');
    expect(nestTargetFor(ids, 't2', NEST_PX - 1, false)).toBeNull();
  });

  it('is nothing for the first of a group, on a board, or outside a drag', () => {
    expect(nestTargetFor(ids, 't1', 100, false)).toBeNull();
    expect(nestTargetFor(ids, 't4', 100, false)).toBeNull();
    expect(nestTargetFor(ids, 't2', 100, true)).toBeNull();
    expect(nestTargetFor(null, 't2', 100, false)).toBeNull();
  });
});

describe('moveToEnd', () => {
  it('takes the task out of its group and puts it last in the other', () => {
    expect(moveToEnd({ a: ['t1', 't2'], b: ['t3'] }, 'b', 't1')).toEqual({
      a: ['t2'],
      b: ['t3', 't1'],
    });
  });
});

describe('crossesSections', () => {
  it('names the groups a task moved between, only then', () => {
    const ids = { a: ['t1', 't2'], b: [], c: ['t3'] };
    expect(crossesSections(ids, { a: ['t2', 't1'], b: [], c: ['t3'] })).toBeNull();
    expect(crossesSections(ids, { a: ['t2'], b: ['t1'], c: ['t3'] })?.sort()).toEqual(['a', 'b']);
    expect(crossesSections(ids, { a: ['t1', 't2'], b: ['new'], c: ['t3'] })).toBeNull();
  });
});
