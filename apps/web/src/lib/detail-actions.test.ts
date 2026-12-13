import { describe, expect, it } from 'vitest';
import { DEFAULT_DETAIL_ACTIONS, detailActions, toggleDetailAction } from './detail-actions';

describe('detail actions', () => {
  it('keeps the row order and a newer app’s names', () => {
    const on = toggleDetailAction(['due', 'checklist', 'attach', 'later'], 'priority', true);
    expect(on).toEqual(['due', 'priority', 'checklist', 'attach', 'later']);
    expect(toggleDetailAction(on, 'deadline', true)).toEqual([
      'due',
      'deadline',
      'priority',
      'checklist',
      'attach',
      'later',
    ]);
    expect(toggleDetailAction(on, 'due', false)).toEqual([
      'priority',
      'checklist',
      'attach',
      'later',
    ]);
  });
  it('has no Move to: the place in the row opens it (fIfRS3I6)', () => {
    expect(DEFAULT_DETAIL_ACTIONS).toEqual(['due', 'checklist']);
    expect([...detailActions(['due', 'move'])]).toEqual(['due']);
  });
  it('ignores names it doesn’t know', () => {
    expect([...detailActions(['attach', 'later'])]).toEqual(['attach']);
  });
});
