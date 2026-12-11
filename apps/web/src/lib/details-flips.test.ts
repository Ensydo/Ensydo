import { beforeEach, describe, expect, it } from 'vitest';
import { clearFlips, recordFlip } from './details-flips';
import { flipsNear } from './telemetry-shift';

describe('flipsNear', () => {
  beforeEach(clearFlips);

  it('lists the flips around a shift, with why and the numbers it decided on', () => {
    recordFlip({
      at: 1000,
      to: 'beside',
      why: 'content task-due',
      w: 45.4,
      free: 61.2,
      need: 53,
      lines: 1,
      width: 270,
      parts: 'task-due task-subtasks',
    });
    recordFlip({ at: 1900, to: 'below', why: 'group', section: { misfits: 3, of: 5 } });
    expect(flipsNear(1020)).toEqual([
      '-20ms beside (content task-due) w 45 free 61 need 53 lines 1 width 270 [task-due task-subtasks]',
    ]);
    expect(flipsNear(1900, 0)).toEqual([
      '0ms below (group) section 3/5 w ? free ? need ? lines ? width ?',
    ]);
  });

  it('sends no record IDs or text: only our own words', () => {
    recordFlip({
      at: 0,
      to: 'below',
      why: 'content habit-list-0b6c6a2e-7b55-4c1e-9a4b-1f2e3d4c5b6a',
      parts: 'span Buy-Milk! task-due',
    });
    expect(flipsNear(0)[0]).toContain('(content habit-list-id)');
    expect(flipsNear(0)[0]).toContain('[span ? task-due]');
  });

  it('keeps the last 20', () => {
    for (let i = 0; i < 30; i++) recordFlip({ at: i, to: 'below', why: 'resize' });
    expect(flipsNear(15, 100)).toHaveLength(20);
  });
});
