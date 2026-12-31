import { describe, expect, it } from 'vitest';
import { named } from './named';

describe('named', () => {
  it('says what the control is for', () => {
    expect(named('Mark as done', 'Buy milk')).toBe('Mark as done: Buy milk');
  });
  it('is what it does alone while the row has no name', () => {
    expect(named('Mark as done', '  ')).toBe('Mark as done');
    expect(named('List menu', undefined)).toBe('List menu');
  });
});
