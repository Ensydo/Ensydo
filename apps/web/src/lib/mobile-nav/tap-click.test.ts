import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_MS, swallowTapClick } from './tap-click.js';

/** A mouse event at (x, y), as the browser sends it after a tap */
function mouse(type: string, x: number, y: number) {
  const e = new Event(type, { cancelable: true, bubbles: true });
  Object.assign(e, { clientX: x, clientY: y });
  return e;
}

describe('swallowTapClick', () => {
  let on: EventTarget;
  beforeEach(() => {
    vi.useFakeTimers();
    on = new EventTarget();
  });
  afterEach(() => vi.useRealTimers());

  it("swallows the tap's click where the finger lifted, once", () => {
    swallowTapClick(100, 700, on);
    const click = mouse('click', 104, 698);
    on.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const next = mouse('click', 104, 698);
    on.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });

  it('keeps the focus from moving with its mousedown', () => {
    swallowTapClick(100, 700, on);
    const down = mouse('mousedown', 100, 700);
    on.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('lets a click elsewhere through', () => {
    swallowTapClick(100, 700, on);
    const click = mouse('click', 300, 200);
    on.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  // zm7bSIdc: on a slow phone the click came ~350 ms after the lift, past the 300 ms this
  // waited; it reached the new card's Save, where + was, and the card closed at once.
  it("still swallows a click that comes late, after the lift's work", () => {
    swallowTapClick(100, 700, on);
    vi.advanceTimersByTime(400);
    const click = mouse('click', 100, 700);
    on.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('ends at the next press: its click is a tap', () => {
    swallowTapClick(100, 700, on);
    on.dispatchEvent(new Event('pointerdown'));
    const down = mouse('mousedown', 100, 700);
    const click = mouse('click', 100, 700);
    on.dispatchEvent(down);
    on.dispatchEvent(click);
    expect(down.defaultPrevented).toBe(false);
    expect(click.defaultPrevented).toBe(false);
  });

  it('ends when no click came for a while', () => {
    swallowTapClick(100, 700, on);
    vi.advanceTimersByTime(LAST_MS);
    const click = mouse('click', 100, 700);
    on.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });
});
