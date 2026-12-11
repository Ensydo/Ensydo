import { describe, expect, it } from 'vitest';
import { screenshotDay } from './screenshot-day';

describe('screenshotDay', () => {
  it('is the next mid-month Wednesday at 10:00, whatever day the run starts on', () => {
    const start = new Date(2026, 0, 1);
    for (let i = 0; i < 2 * 366; i++) {
      const today = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const day = new Date(screenshotDay(today));
      expect(day.getDay()).toBe(3);
      expect(day.getDate()).toBeGreaterThanOrEqual(12);
      expect(day.getDate()).toBeLessThanOrEqual(18);
      expect(day.getHours()).toBe(10);
      const ahead = (day.getTime() - today.getTime()) / 86_400_000;
      expect(ahead).toBeGreaterThanOrEqual(0);
      expect(ahead).toBeLessThan(36);
    }
  });

  it('turns the run that went red (Saturday 31 Oct 2026) into Wednesday 18 Nov', () => {
    expect(screenshotDay(new Date(2026, 9, 31, 20))).toBe('2026-11-18T10:00');
    expect(screenshotDay(new Date(2026, 10, 18, 9))).toBe('2026-11-18T10:00');
    expect(screenshotDay(new Date(2026, 10, 19, 9))).toBe('2026-12-16T10:00');
  });
});
