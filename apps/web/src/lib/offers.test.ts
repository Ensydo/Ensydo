import { beforeEach, describe, expect, it } from 'vitest';
import { feedback } from './feedback.svelte';
import { CLOSES, newStart, offer, readOffer } from './offers';

const store = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as Storage;

const make = (key: string, ran: string[] = []) => ({
  key,
  message: key,
  action: { label: 'Go', run: () => void ran.push(key) },
});

beforeEach(() => {
  store.clear();
  newStart();
  for (const n of feedback.notices) feedback.clear(n.key);
});

describe('offer', () => {
  it('shows one offer a start', () => {
    expect(offer(make('a'))).toBe(true);
    expect(offer(make('b'))).toBe(false);
    expect(feedback.notices.map((n) => n.key)).toEqual(['a']);
    newStart();
    expect(offer(make('b'))).toBe(true);
  });

  it('counts as answered only once its action is taken, not once shown', () => {
    const ran: string[] = [];
    offer(make('a', ran));
    newStart();
    // Shown, not answered (a reload): again.
    expect(offer(make('a', ran))).toBe(true);
    void feedback.notices[0]!.action!.run();
    expect(ran).toEqual(['a']);
    expect(readOffer('a').answered).toBe(true);
    newStart();
    expect(offer(make('a', ran))).toBe(false);
  });

  it('takes ✕ as not now, and stops showing after a few', () => {
    for (let i = 0; i < CLOSES; i++) {
      newStart();
      expect(offer(make('a'))).toBe(true);
      feedback.notices.find((n) => n.key === 'a')!.onclose!();
    }
    newStart();
    expect(offer(make('a'))).toBe(false);
    expect(readOffer('a')).toEqual({ closed: CLOSES, answered: false });
  });

  it('gives an offer shown under the old once-a-device flag one more chance', () => {
    store.set('ensydo:android-offered', '1');
    expect(readOffer('android', 'ensydo:android-offered')).toEqual({ closed: 1, answered: false });
    expect(offer(make('android'), { legacy: 'ensydo:android-offered' })).toBe(true);
    feedback.notices[0]!.onclose!();
    newStart();
    expect(offer(make('android'), { legacy: 'ensydo:android-offered' })).toBe(false);
  });
});

describe('the donate request (TtOIKumj)', () => {
  it("doesn't come in a start another offer showed in", async () => {
    const { askForSupport } = await import('./support');
    expect(offer(make('recovery-check'))).toBe(true);
    expect(askForSupport('https://example.com', () => {})).toBe(false);
    expect(feedback.notices.map((n) => n.key)).toEqual(['recovery-check']);
    newStart();
    feedback.clear('recovery-check');
    expect(askForSupport('https://example.com', () => {})).toBe(true);
    expect(offer(make('recovery-check'))).toBe(false);
  });
});
