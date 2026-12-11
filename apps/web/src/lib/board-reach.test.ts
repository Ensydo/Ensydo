import { describe, expect, it } from 'vitest';
import { phoneReach } from './board-reach';

/** A 390 px board scrolled to `scrollLeft`, its content `scrollWidth` wide */
const board = (scrollLeft: number, scrollWidth = 2000) =>
  ({
    scrollLeft,
    scrollWidth,
    clientWidth: 390,
    getBoundingClientRect: () => ({ left: 0 }),
  }) as unknown as HTMLElement;

describe('phoneReach', () => {
  it('reaches as far as the column will be from the edges once scrolled to it', () => {
    // A middle column 330 wide at 1000 in the content, the board not scrolled to it yet.
    expect(phoneReach(board(0), { left: 1000, width: 330 })).toEqual({ left: 30, right: 30 });
    // Scrolled to it: the same.
    expect(phoneReach(board(970), { left: 30, width: 330 })).toEqual({ left: 30, right: 30 });
  });

  it('the first and last columns as far as the board goes', () => {
    expect(phoneReach(board(0), { left: 12, width: 330 })).toEqual({ left: 12, right: 48 });
    expect(phoneReach(board(0), { left: 1650, width: 330 })).toEqual({ left: 40, right: 20 });
  });
});
