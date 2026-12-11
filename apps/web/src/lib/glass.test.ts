import { describe, expect, it } from 'vitest';
import { beyondList, stuckAt } from './glass.js';

describe('stuckAt', () => {
  // The glass ends at y = 100; headings stick with top: 0, 30 px tall.
  const line = 100;

  it('leaves a heading alone while the view is at its top', () => {
    expect(stuckAt({ top: 100, bottom: 130, at: 0 }, line, false)).toEqual({
      stuck: false,
      cut: 0,
      below: 0,
    });
  });

  it('counts a heading stuck at the line, the glass reaching under it', () => {
    expect(stuckAt({ top: 100, bottom: 130, at: 0 }, line, true)).toEqual({
      stuck: true,
      cut: 0,
      below: 30,
    });
  });

  it('cuts off what a heading pushed up by the next one has above the line', () => {
    expect(stuckAt({ top: 88, bottom: 118, at: 0 }, line, true)).toEqual({
      stuck: true,
      cut: 12,
      below: 18,
    });
  });

  it('cuts all of a heading pushed above the line, no longer stuck', () => {
    expect(stuckAt({ top: 50, bottom: 80, at: 0 }, line, true)).toEqual({
      stuck: false,
      cut: 30,
      below: 0,
    });
  });

  it('leaves a heading further down the list alone', () => {
    expect(stuckAt({ top: 300, bottom: 330, at: 0 }, line, true)).toEqual({
      stuck: false,
      cut: 0,
      below: 0,
    });
  });

  it('sticks below the line by its own top offset', () => {
    // Stuck 36 px below the glass (under another sticky row).
    expect(stuckAt({ top: 136, bottom: 166, at: 36 }, line, true)).toMatchObject({
      stuck: true,
      cut: 0,
      below: 66,
    });
  });

  it('ignores sub-pixel overlap', () => {
    expect(stuckAt({ top: 99.7, bottom: 129.7, at: 0 }, line, true).cut).toBe(0);
    expect(stuckAt({ top: 70, bottom: 100.3, at: 0 }, line, true).stuck).toBe(false);
  });

  it('skips an empty box', () => {
    expect(stuckAt({ top: 100, bottom: 100, at: 0 }, line, true).stuck).toBe(false);
  });
});

describe('beyondList', () => {
  it('runs the glass on to the inset’s end, under the task panel', () => {
    expect(beyondList({ right: 1000 }, { right: 1400 })).toBe(400);
  });

  it('never runs back into the list', () => {
    expect(beyondList({ right: 1000 }, { right: 990 })).toBe(0);
    expect(beyondList({ right: 1000 }, null)).toBe(0);
  });
});
