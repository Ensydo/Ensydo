import { describe, expect, it } from 'vitest';
import { DEFAULT_DETAIL_ACTIONS, detailActions, toggleDetailAction } from './detail-actions';

describe('detail actions', () => {
  it('keeps the row order and a newer app’s names', () => {
    const on = toggleDetailAction([...DEFAULT_DETAIL_ACTIONS, 'later'], 'priority', true);
    expect(on).toEqual(['due', 'priority', 'checklist', 'move', 'later']);
    expect(toggleDetailAction(on, 'deadline', true)).toEqual([
      'due',
      'deadline',
      'priority',
      'checklist',
      'move',
      'later',
    ]);
    expect(toggleDetailAction(on, 'due', false)).toEqual([
      'priority',
      'checklist',
      'move',
      'later',
    ]);
  });
  it('ignores names it doesn’t know', () => {
    expect([...detailActions(['move', 'later'])]).toEqual(['move']);
  });
});
