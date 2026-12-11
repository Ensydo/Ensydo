import { describe, expect, it } from 'vitest';
import { tapped, withTaps } from './habit-taps.svelte';
import type { Habit } from './tasks';

const TODAY = '2026-11-16';
const YESTERDAY = '2026-11-15';

let n = 0;
/** A habit counted 3 times a day, done once today and skipped yesterday (as stored) */
function habit(): Habit {
  const goal = { per: 'day', count: 3 } as const;
  return {
    id: `h${++n}`,
    name: 'Drink water',
    goal,
    data: {
      goal,
      startDate: '2026-11-01',
      checkins: { [TODAY]: { count: 1, skipped: false }, [YESTERDAY]: { count: 0, skipped: true } },
    },
  } as unknown as Habit;
}

describe('withTaps (RB30etuU)', () => {
  it('is the stored habit itself while nothing of it is on its way', () => {
    const h = habit();
    expect(withTaps(h)).toBe(h);
    // Another habit's tap leaves it alone.
    const done = tapped('another', TODAY, { count: 1, skipped: false });
    expect(withTaps(h)).toBe(h);
    done();
  });

  it("shows a day as its newest tap sent it, the other days and the habit's parts as stored", () => {
    const h = habit();
    const first = tapped(h.id, TODAY, { count: 2, skipped: false });
    const second = tapped(h.id, TODAY, { count: 3, skipped: false });
    const shown = withTaps(h);
    expect(shown.data.checkins[TODAY]).toEqual({ count: 3, skipped: false });
    expect(shown.data.checkins[YESTERDAY]).toEqual({ count: 0, skipped: true });
    expect(shown.name).toBe('Drink water');
    expect(shown.data.goal).toBe(h.data.goal);
    // The stored habit isn't changed.
    expect(h.data.checkins[TODAY]).toEqual({ count: 1, skipped: false });
    // The first edit is back: the second still shows until it's back too.
    first();
    expect(withTaps(h).data.checkins[TODAY]?.count).toBe(3);
    second();
    expect(withTaps(h)).toBe(h);
  });

  it('a day tapped back to nothing has no entry, as stored days have none', () => {
    const h = habit();
    const done = tapped(h.id, YESTERDAY, { count: 0, skipped: false });
    expect(YESTERDAY in withTaps(h).data.checkins).toBe(false);
    done();
  });

  it('gives the same object until a tap comes or goes, also when taken again', () => {
    const h = habit();
    const a = tapped(h.id, TODAY, { count: 2, skipped: false });
    const shown = withTaps(h);
    expect(withTaps(h)).toBe(shown);
    expect(withTaps(shown)).toBe(shown);
    const b = tapped(h.id, TODAY, { count: 3, skipped: false });
    const next = withTaps(shown);
    expect(next).not.toBe(shown);
    expect(next.data.checkins[TODAY]?.count).toBe(3);
    // From the shown one too: the stored habit's days, with the taps on top.
    a();
    b();
    expect(withTaps(shown)).toBe(h);
  });

  it('letting go twice drops only its own tap', () => {
    const h = habit();
    const a = tapped(h.id, TODAY, { count: 2, skipped: false });
    tapped(h.id, YESTERDAY, { count: 3, skipped: false });
    a();
    a();
    expect(withTaps(h).data.checkins[YESTERDAY]?.count).toBe(3);
    expect(withTaps(h).data.checkins[TODAY]?.count).toBe(1);
  });
});
