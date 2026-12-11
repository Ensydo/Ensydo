import { describe, expect, it } from 'vitest';
import { daysPan, maxShift, tableDays } from './routines-days';

describe('tableDays', () => {
  const rem = 16;
  it('Auto: as many as fit beside the names, 5 to 14', () => {
    expect(tableDays('auto', 360, rem)).toEqual({ days: 5, shown: 5 });
    expect(tableDays('auto', 176 + 8 * 32, rem)).toEqual({ days: 8, shown: 8 });
    expect(tableDays('auto', 2000, rem)).toEqual({ days: 14, shown: 14 });
    // Not measured yet
    expect(tableDays('auto', 0, rem)).toEqual({ days: 5, shown: 5 });
  });

  it('a number: that many, those that don’t fit in a window', () => {
    expect(tableDays('30', 2000, rem)).toEqual({ days: 30, shown: 30 });
    expect(tableDays('30', 412, rem)).toEqual({ days: 30, shown: 7 });
    expect(tableDays('7', 2000, rem)).toEqual({ days: 7, shown: 7 });
    expect(tableDays('14', 360, rem)).toEqual({ days: 14, shown: 5 });
    // One this build doesn't know: Auto.
    expect(tableDays('9' as never, 2000, rem)).toEqual({ days: 14, shown: 14 });
  });

  it('moves as far as the columns that don’t fit', () => {
    expect(maxShift({ days: 30, shown: 7 }, rem)).toBe(23 * 32);
    expect(maxShift({ days: 7, shown: 7 }, rem)).toBe(0);
  });
});

describe('daysPan', () => {
  /** A day in a window, and the grid the pan is on: plain event targets with what it reads */
  function setUp(max = 320, focusVisible = true) {
    let shift = 0;
    const grid = new EventTarget() as unknown as HTMLElement;
    const win = { getBoundingClientRect: () => ({ left: 100, right: 300 }) };
    const day = {
      closest: (s: string) => (s === '[data-days-window]' ? win : null),
      matches: () => focusVisible,
      getBoundingClientRect: () => ({ left: 60, right: 88 }),
    };
    const off = daysPan(
      () => ({ shift, max }),
      (x) => (shift = x),
    )(grid);
    const fire = (type: string, fields: Record<string, unknown> = {}) => {
      const { target = day, ...rest } = fields;
      const e = Object.assign(new Event(type, { cancelable: true }), rest);
      Object.defineProperty(e, 'target', { value: target });
      grid.dispatchEvent(e);
      return e;
    };
    return { fire, shift: () => shift, off };
  }
  const touch = (x: number, y = 0) => ({
    pointerId: 1,
    pointerType: 'touch',
    clientX: x,
    clientY: y,
  });

  it('a sideways wheel moves the days, a vertical one leaves them to the page', () => {
    const t = setUp();
    const e = t.fire('wheel', { deltaX: -50, deltaY: 0, deltaMode: 0 });
    expect(t.shift()).toBe(50);
    expect(e.defaultPrevented).toBe(true);
    expect(t.fire('wheel', { deltaX: 0, deltaY: 80, deltaMode: 0 }).defaultPrevented).toBe(false);
    expect(t.shift()).toBe(50);
    // Shift + wheel goes sideways; never past either end.
    t.fire('wheel', { deltaX: 0, deltaY: -1000, shiftKey: true, deltaMode: 0 });
    expect(t.shift()).toBe(320);
    t.fire('wheel', { deltaX: 1000, deltaY: 0, deltaMode: 0 });
    expect(t.shift()).toBe(0);
  });

  it('nothing to move: the wheel stays the page’s', () => {
    const t = setUp(0);
    expect(t.fire('wheel', { deltaX: -50, deltaY: 0, deltaMode: 0 }).defaultPrevented).toBe(false);
  });

  it('a finger moves them past a few px sideways; its click is not a tap, a later one is', async () => {
    const t = setUp();
    t.fire('pointerdown', touch(150));
    t.fire('pointermove', touch(155));
    expect(t.shift()).toBe(0);
    t.fire('pointermove', touch(200));
    expect(t.shift()).toBe(50);
    t.fire('pointerup', touch(200));
    expect(t.fire('click').defaultPrevented).toBe(true);
    // A click with no pointer (Enter on a day) after the swipe is a tap.
    await new Promise((r) => setTimeout(r));
    expect(t.fire('click').defaultPrevented).toBe(false);
  });

  it('a swipe that goes more down than sideways is the page’s scroll', () => {
    const t = setUp();
    t.fire('pointerdown', touch(150, 0));
    t.fire('pointermove', touch(165, 40));
    t.fire('pointerup', touch(165, 40));
    expect(t.shift()).toBe(0);
    expect(t.fire('click').defaultPrevented).toBe(false);
  });

  it('a day reached by the keyboard comes into view; a clicked one stays put', () => {
    setUp(320, false).fire('focusin');
    const t = setUp();
    t.fire('focusin');
    expect(t.shift()).toBe(40);
  });
});
