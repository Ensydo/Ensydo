import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_MS, activityCards, HOLD_MAX_MS, type ActivityCard } from './activity-card.svelte';

const card = (key: string, title = key): ActivityCard => ({
  key,
  by: { userId: 'ann', email: 'ann@example.test' },
  title,
  body: 'Groceries',
  to: { listId: 'l1' },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  activityCards.dismiss();
});
afterEach(() => {
  activityCards.dismiss();
  vi.useRealTimers();
});

describe('activityCards', () => {
  it('shows one card at a time, for a while', () => {
    activityCards.show(card('a'));
    const first = activityCards.shown!;
    expect(first.title).toBe('a');
    activityCards.show(card('b'));
    expect(activityCards.shown!.key).toBe('b');
    expect(activityCards.shown!.id).not.toBe(first.id);
    vi.advanceTimersByTime(ACTIVITY_MS / 2);
    expect(activityCards.elapsed()).toBeCloseTo(0.5, 1);
    vi.advanceTimersByTime(ACTIVITY_MS / 2);
    expect(activityCards.shown).toBeNull();
  });

  it('updates the card with the same key in place, its time starting over only when asked', () => {
    activityCards.show(card('a', 'one comment'));
    const id = activityCards.shown!.id;
    vi.advanceTimersByTime(ACTIVITY_MS - 1000);
    activityCards.update(card('a', 'two comments'));
    expect(activityCards.shown).toMatchObject({ id, round: 0, title: 'two comments' });
    activityCards.update(card('a', 'three comments'), true);
    expect(activityCards.shown).toMatchObject({ id, round: 1 });
    vi.advanceTimersByTime(ACTIVITY_MS - 1000);
    expect(activityCards.shown).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(activityCards.shown).toBeNull();
    // Another key: a new card.
    activityCards.show(card('a'));
    activityCards.update(card('b'));
    expect(activityCards.shown!.key).toBe('b');
  });

  it('holds while the pointer or the focus is on it, and goes on from where it was', () => {
    activityCards.show(card('a'));
    vi.advanceTimersByTime(ACTIVITY_MS / 4);
    activityCards.hold('pointer', true);
    activityCards.hold('focus', true);
    activityCards.hold('focus', true);
    vi.advanceTimersByTime(ACTIVITY_MS * 2);
    expect(activityCards.shown).not.toBeNull();
    expect(activityCards.elapsed()).toBeCloseTo(0.25, 1);
    activityCards.hold('pointer', false);
    vi.advanceTimersByTime(ACTIVITY_MS);
    expect(activityCards.shown).not.toBeNull();
    activityCards.hold('focus', false);
    vi.advanceTimersByTime((ACTIVITY_MS * 3) / 4 - 10);
    expect(activityCards.shown).not.toBeNull();
    vi.advanceTimersByTime(20);
    expect(activityCards.shown).toBeNull();
    expect(activityCards.holds.size).toBe(0);
  });

  it('holds for HOLD_MAX_MS at most, all its holds together, then runs out', () => {
    activityCards.show(card('a'));
    vi.advanceTimersByTime(ACTIVITY_MS / 2);
    activityCards.hold('pointer', true);
    vi.advanceTimersByTime(HOLD_MAX_MS / 2);
    activityCards.hold('pointer', false);
    activityCards.hold('focus', true);
    vi.advanceTimersByTime(HOLD_MAX_MS / 2 - 10);
    expect(activityCards.held).toBe(true);
    // 30 s held: its time runs on from where it stood, though focus is still in it.
    vi.advanceTimersByTime(20);
    expect(activityCards.held).toBe(false);
    expect(activityCards.elapsed()).toBeCloseTo(0.5, 1);
    activityCards.hold('pointer', true);
    expect(activityCards.held).toBe(false);
    vi.advanceTimersByTime(ACTIVITY_MS / 2);
    expect(activityCards.shown).toBeNull();
  });

  it('gives a new card, or one whose time starts over, a whole hold again', () => {
    activityCards.show(card('a'));
    activityCards.hold('pointer', true);
    vi.advanceTimersByTime(HOLD_MAX_MS);
    expect(activityCards.held).toBe(false);
    activityCards.update(card('a', 'more'), true);
    expect(activityCards.held).toBe(true);
    vi.advanceTimersByTime(HOLD_MAX_MS - 10);
    expect(activityCards.shown).not.toBeNull();
    activityCards.dismiss();
    activityCards.show(card('b'));
    activityCards.hold('pointer', true);
    vi.advanceTimersByTime(HOLD_MAX_MS - 10);
    expect(activityCards.held).toBe(true);
    expect(activityCards.shown).not.toBeNull();
  });
});
