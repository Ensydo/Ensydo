import { describe, expect, it } from 'vitest';
import { SNOOZES, snooze } from './tip-snooze';

describe('snooze', () => {
  it('counts a tip put away without Got it, and calls it seen only after the last snooze', () => {
    let counts: Record<string, number> = { other: 1 };
    for (let i = 1; i <= SNOOZES; i++) {
      const r = snooze(counts, 'add-drag');
      expect(r.seen).toBe(false);
      expect(r.counts['add-drag']).toBe(i);
      counts = r.counts;
    }
    const last = snooze(counts, 'add-drag');
    expect(last.seen).toBe(true);
    expect(last.counts).toEqual({ other: 1 });
  });

  it('leaves the input alone', () => {
    const counts = { swipe: 1 };
    snooze(counts, 'swipe');
    expect(counts).toEqual({ swipe: 1 });
  });
});
