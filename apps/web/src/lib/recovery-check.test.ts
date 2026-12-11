import { describe, expect, it } from 'vitest';
import { checked, due, dueAt, later, madeNew, startFrom } from './recovery-check';

const DAY = 24 * 60 * 60 * 1000;
const t0 = Date.parse('2026-01-01T00:00:00Z');

describe('recovery key check schedule', () => {
  it('waits until it knows when the key was made', () => {
    expect(dueAt({})).toBeNull();
    expect(due({}, t0 + 1000 * DAY)).toBe(false);
  });

  it('starts once, and asks two weeks after', () => {
    const seen = startFrom({ other: 'x' }, t0)!;
    expect(seen.other).toBe('x');
    expect(startFrom(seen, t0 + DAY)).toBeNull();
    expect(due(seen, t0 + 14 * DAY - 1)).toBe(false);
    expect(due(seen, t0 + 14 * DAY)).toBe(true);
  });

  it('asks after two months, then every six months, from each right answer', () => {
    let seen = startFrom({}, t0)!;
    const first = t0 + 20 * DAY;
    seen = checked(seen, first);
    expect(dueAt(seen)).toBe(first + 60 * DAY);
    const second = first + 61 * DAY;
    seen = checked(seen, second);
    expect(dueAt(seen)).toBe(second + 182 * DAY);
    const third = second + 200 * DAY;
    seen = checked(seen, third);
    expect(dueAt(seen)).toBe(third + 182 * DAY);
  });

  it('asks again a week after Not now, and a right answer ends the wait', () => {
    let seen = startFrom({}, t0)!;
    const asked = t0 + 15 * DAY;
    seen = later(seen, asked);
    expect(due(seen, asked + 7 * DAY - 1)).toBe(false);
    expect(due(seen, asked + 7 * DAY)).toBe(true);
    seen = checked(seen, asked + 8 * DAY);
    expect(dueAt(seen)).toBe(asked + 8 * DAY + 60 * DAY);
  });

  it('starts over with a new key', () => {
    let seen = checked(checked(startFrom({}, t0)!, t0 + 20 * DAY), t0 + 90 * DAY);
    seen = later(seen, t0 + 300 * DAY);
    const made = t0 + 301 * DAY;
    seen = madeNew(seen, made);
    expect(dueAt(seen)).toBe(made + 14 * DAY);
  });

  it('reads damaged values as missing', () => {
    expect(dueAt({ 'recovery-since': 'nope' })).toBeNull();
    const since = new Date(t0).toISOString();
    expect(dueAt({ 'recovery-since': since, 'recovery-checks': 'x' })).toBe(t0 + 14 * DAY);
  });
});
