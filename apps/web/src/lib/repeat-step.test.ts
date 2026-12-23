import type { RepeatRule } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { advanceOrNull } from './repeat-step';

const daily: RepeatRule = { freq: 'daily', interval: 1 };

describe('the next occurrence', () => {
  it('is what core says, or none from a date that cannot be read', () => {
    expect(advanceOrNull('2026-10-31', daily, '2026-10-31')?.date).toBe('2026-11-01');
    expect(advanceOrNull('soon', daily, '2026-10-31')).toBeNull();
  });

  it('throws any other error on', () => {
    expect(() => advanceOrNull('2026-10-31', 'daily' as never, '2026-10-31')).toThrow();
  });
});
