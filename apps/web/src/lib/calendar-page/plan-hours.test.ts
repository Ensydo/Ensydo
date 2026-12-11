import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_HOURS, planWindow } from './plan-hours';

describe('planWindow', () => {
  it('is 8:00 to 21:00 on every day without a setting', () => {
    expect(planWindow(null, '2026-12-06')).toEqual({ from: 8 * 60, to: 21 * 60 });
    expect(planWindow(null, '2026-12-09')).toEqual({ from: 8 * 60, to: 21 * 60 });
  });

  it("takes the day's own hours by its weekday, none on a day off", () => {
    const hours = [...DEFAULT_PLAN_HOURS];
    hours[0] = null; // Sunday
    hours[3] = { from: '09:30', to: '24:00' }; // Wednesday
    expect(planWindow(hours, '2026-12-06')).toBeNull();
    expect(planWindow(hours, '2026-12-09')).toEqual({ from: 9 * 60 + 30, to: 24 * 60 });
    expect(planWindow(hours, '2026-12-10')).toEqual({ from: 8 * 60, to: 21 * 60 });
  });

  it('has no hours when they end before they start', () => {
    const hours = [...DEFAULT_PLAN_HOURS];
    hours[1] = { from: '18:00', to: '09:00' };
    expect(planWindow(hours, '2026-12-07')).toBeNull();
  });
});
