import { describe, expect, it } from 'vitest';
import { GRACE_MS, HOLD_MS, MOVE_PX, scrollChrome } from './scroll-chrome.js';

/** The state with fake timers: `flags` is every change of the chrome, `run()` fires the timer */
function setup(opts: { phone?: boolean } = {}) {
  const flags: boolean[] = [];
  let pending: { fn: () => void; ms: number } | null = null;
  const s = scrollChrome({
    set: (on) => flags.push(on),
    phone: () => opts.phone ?? true,
    later: (fn, ms) => (pending = { fn, ms }),
    cancel: (id) => {
      if (id === pending) pending = null;
    },
  });
  const run = () => {
    const p = pending;
    pending = null;
    p?.fn();
  };
  return { s, flags, run, wait: () => pending?.ms ?? null };
}

describe('scrollChrome', () => {
  it('fades while a finger moves the list and comes back once it rests', () => {
    const { s, flags, run } = setup();
    s.arm(true);
    s.scrolled(100);
    s.scrolled(100 + MOVE_PX);
    expect(flags).toEqual([true]);
    s.scrolled(140);
    s.arm(false);
    // (The fling goes on after the finger's up: still away)
    s.scrolled(200);
    expect(flags).toEqual([true]);
    run();
    expect(flags).toEqual([true, false]);
  });

  it("leaves a tap's jitter alone", () => {
    const { s, flags } = setup();
    s.arm(true);
    s.scrolled(100);
    s.scrolled(100 + MOVE_PX - 1);
    expect(flags).toEqual([]);
  });

  it("doesn't fade for scrolls the app makes", () => {
    const { s, flags } = setup();
    s.scrolled(0);
    s.scrolled(300);
    // A tap's click: the card opening in place scrolls next
    s.arm(true);
    s.arm(false);
    s.disarm();
    s.scrolled(360);
    s.scrolled(420);
    expect(flags).toEqual([]);
  });

  it('is disarmed once the list rests after the finger left', () => {
    const { s, flags, run } = setup();
    s.arm(true);
    s.scrolled(0);
    s.scrolled(50);
    s.arm(false);
    run();
    // (Then something else scrolls it: a jump to a section)
    s.scrolled(400);
    s.scrolled(800);
    expect(flags).toEqual([true, false]);
  });

  it('stays away while the finger is on the screen, back once it lets go and the list rests', () => {
    const { s, flags, run, wait } = setup();
    s.arm(true);
    s.scrolled(0);
    s.scrolled(50);
    // (The finger holds still: the hold runs out, still away)
    run();
    expect(flags).toEqual([true]);
    s.scrolled(52);
    run();
    expect(flags).toEqual([true]);
    s.arm(false);
    expect(wait()).toBe(HOLD_MS);
    run();
    expect(flags).toEqual([true, false]);
  });

  it('stays away when a finger catches the fling, until it lets go', () => {
    const { s, flags, run } = setup();
    s.arm(true);
    s.scrolled(0);
    s.scrolled(50);
    s.arm(false);
    s.scrolled(120);
    s.arm(true);
    run();
    expect(flags).toEqual([true]);
    s.arm(false);
    run();
    expect(flags).toEqual([true, false]);
  });

  it('only on phones', () => {
    const { s, flags } = setup({ phone: false });
    s.arm(true);
    s.scrolled(0);
    s.scrolled(200);
    expect(flags).toEqual([]);
  });

  it('comes back at once on a tap or when stopped', () => {
    const { s, flags, wait } = setup();
    s.arm(true);
    s.scrolled(0);
    s.scrolled(40);
    s.disarm();
    expect(flags).toEqual([true, false]);
    expect(wait()).toBeNull();
    s.arm(true);
    s.scrolled(40);
    s.scrolled(80);
    s.stop();
    expect(flags).toEqual([true, false, true, false]);
  });

  it("is disarmed by a touch that moved nothing (a row's swipe), after a fling's grace", () => {
    const { s, flags, run, wait } = setup();
    s.arm(true);
    s.arm(false);
    expect(wait()).toBe(GRACE_MS);
    run();
    // (Then the app scrolls: rows synced in above, a jump)
    s.scrolled(0);
    s.scrolled(300);
    expect(flags).toEqual([]);
  });

  it("counts a fling whose first scroll comes after the finger's up", () => {
    const { s, flags } = setup();
    s.arm(true);
    s.arm(false);
    s.scrolled(0);
    s.scrolled(40);
    expect(flags).toEqual([true]);
  });

  it('measures the move on the element that scrolls', () => {
    const { s, flags } = setup();
    const list = {};
    const column = {};
    s.arm(true);
    s.scrolled(500, list);
    s.scrolled(0, column);
    s.scrolled(2, column);
    expect(flags).toEqual([]);
  });
});
