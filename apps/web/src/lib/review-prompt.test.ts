import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dayOf,
  isAllDone,
  noteAsked,
  noteProblem,
  noteTick,
  noteUse,
  readCounters,
  REVIEW_NEEDS,
  reviewAfterTick,
  reviewDecision,
  setFeedbackWaiting,
  type ReviewEnv,
  type ReviewFacts,
} from './review-prompt';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 10, 17, 12).getTime();

/** Every rule holds */
const ok: ReviewFacts = {
  playBuild: true,
  fromPlay: true,
  installedAt: NOW - 30 * DAY,
  usedDays: 10,
  ticked: 40,
  problemAt: null,
  feedbackWaiting: false,
  askedAt: null,
  online: true,
  now: NOW,
};

function fakeStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe('reviewDecision', () => {
  it('asks when every rule holds', () => {
    expect(reviewDecision(ok)).toEqual({ ask: true, because: [] });
  });

  it('asks right at each threshold', () => {
    expect(
      reviewDecision({
        ...ok,
        installedAt: NOW - REVIEW_NEEDS.installedDays * DAY,
        usedDays: REVIEW_NEEDS.usedDays,
        ticked: REVIEW_NEEDS.ticked,
        problemAt: NOW - REVIEW_NEEDS.quietDays * DAY,
        askedAt: NOW - REVIEW_NEEDS.againDays * DAY,
      }).ask,
    ).toBe(true);
  });

  it.each<[Partial<ReviewFacts>, string]>([
    [{ playBuild: false, fromPlay: false }, 'not-play-build'],
    [{ fromPlay: false }, 'not-from-play'],
    [{ installedAt: NOW - 13 * DAY }, 'installed-recently'],
    [{ installedAt: 0 }, 'installed-recently'],
    [{ usedDays: 6 }, 'used-few-days'],
    [{ ticked: 14 }, 'few-ticked'],
    [{ problemAt: NOW - 2 * DAY }, 'recent-problem'],
    [{ feedbackWaiting: true }, 'feedback-waiting'],
    [{ askedAt: NOW - 119 * DAY }, 'asked-recently'],
    [{ online: false }, 'offline'],
  ])('doesn’t ask with %o', (change, reason) => {
    expect(reviewDecision({ ...ok, ...change })).toEqual({ ask: false, because: [reason] });
  });

  it('says every reason at once', () => {
    const d = reviewDecision({ ...ok, playBuild: false, ticked: 0, online: false });
    expect(d.because).toEqual(['not-play-build', 'few-ticked', 'offline']);
  });
});

describe('isAllDone', () => {
  it('is the last open task ticked off, even while the view still shows it', () => {
    expect(isAllDone([{ id: 'a', kind: 'task' }], 'a')).toBe(true);
    expect(isAllDone([], 'a')).toBe(true);
  });

  it('is not while another task is open', () => {
    expect(
      isAllDone(
        [
          { id: 'a', kind: 'task' },
          { id: 'b', kind: 'task' },
        ],
        'a',
      ),
    ).toBe(false);
  });

  it('ignores notes (no checkbox)', () => {
    expect(isAllDone([{ id: 'n', kind: 'note' }], 'a')).toBe(true);
  });
});

describe('counters', () => {
  it('counts each day once', () => {
    const s = fakeStore();
    noteUse(NOW, s);
    noteUse(NOW + 60_000, s);
    noteUse(NOW + DAY, s);
    expect(readCounters(s)).toMatchObject({ days: 2, lastDay: dayOf(NOW + DAY) });
  });

  it('counts ticks, and the day they were on', () => {
    const s = fakeStore();
    noteTick(NOW, s);
    noteTick(NOW, s);
    expect(readCounters(s)).toMatchObject({ ticked: 2, days: 1 });
  });

  it('keeps the last problem and the last ask', () => {
    const s = fakeStore();
    noteProblem(NOW, s);
    noteAsked(NOW + 1, s);
    expect(readCounters(s)).toMatchObject({ problemAt: NOW, askedAt: NOW + 1 });
  });

  it('starts empty from nothing or from garbage', () => {
    const s = fakeStore();
    expect(readCounters(s).ticked).toBe(0);
    s.setItem('ensydo:review', '{not json');
    expect(readCounters(s)).toMatchObject({ days: 0, ticked: 0, askedAt: null });
    expect(readCounters(null).days).toBe(0);
  });

  it('the day is the local one', () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
  });
});

describe('reviewAfterTick', () => {
  let store: ReturnType<typeof fakeStore>;
  let order: string[];

  /** A device where every rule holds, but for the tick being counted */
  function env(over: Partial<ReviewEnv> = {}): ReviewEnv {
    return {
      info: async () => ({ playBuild: true, fromPlay: true, installedAt: NOW - 30 * DAY }),
      ask: vi.fn(async () => void order.push('ask')),
      afterMotion: async () => void order.push('motion ended'),
      online: () => true,
      busy: () => false,
      now: () => NOW,
      store,
      ...over,
    };
  }

  beforeEach(() => {
    store = fakeStore();
    order = [];
    store.setItem(
      'ensydo:review',
      JSON.stringify({ days: 9, lastDay: dayOf(NOW), ticked: 30, problemAt: null, askedAt: null }),
    );
    setFeedbackWaiting(() => false);
  });

  it('asks at the all-done moment, once the tick has played, and remembers it', async () => {
    const e = env();
    expect(await reviewAfterTick(true, e)).toBe(true);
    expect(order).toEqual(['motion ended', 'ask']);
    expect(readCounters(store)).toMatchObject({ askedAt: NOW, ticked: 31 });
    // The next all-done moment is within 120 days: no second ask.
    expect(await reviewAfterTick(true, e)).toBe(false);
    expect(e.ask).toHaveBeenCalledTimes(1);
  });

  it('only counts a tick that leaves tasks open', async () => {
    const e = env();
    expect(await reviewAfterTick(false, e)).toBe(false);
    expect(e.ask).not.toHaveBeenCalled();
    expect(readCounters(store).ticked).toBe(31);
  });

  it('never asks outside the Play build', async () => {
    for (const info of [
      async () => null,
      async () => ({ playBuild: false, fromPlay: false, installedAt: NOW - 30 * DAY }),
      async () => ({ playBuild: true, fromPlay: false, installedAt: NOW - 30 * DAY }),
    ]) {
      const e = env({ info });
      expect(await reviewAfterTick(true, e)).toBe(false);
      expect(e.ask).not.toHaveBeenCalled();
    }
  });

  it('not while the user types, offline, or with a feedback thread waiting', async () => {
    for (const e of [env({ busy: () => true }), env({ online: () => false })]) {
      expect(await reviewAfterTick(true, e)).toBe(false);
      expect(e.ask).not.toHaveBeenCalled();
    }
    setFeedbackWaiting(() => true);
    const e = env();
    expect(await reviewAfterTick(true, e)).toBe(false);
    expect(e.ask).not.toHaveBeenCalled();
    expect(readCounters(store).askedAt).toBeNull();
  });

  it('not after a problem in the last 3 days', async () => {
    noteProblem(NOW - DAY, store);
    const e = env();
    expect(await reviewAfterTick(true, e)).toBe(false);
    expect(e.ask).not.toHaveBeenCalled();
  });

  it('asks once for two moments at the same time', async () => {
    let release!: () => void;
    const e = env({ afterMotion: () => new Promise<void>((r) => (release = r)) });
    const first = reviewAfterTick(true, e);
    expect(await reviewAfterTick(true, e)).toBe(false);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    expect(await first).toBe(true);
    expect(e.ask).toHaveBeenCalledTimes(1);
  });

  it('never throws', async () => {
    const e = env({
      info: async () => {
        throw new Error('bridge gone');
      },
    });
    expect(await reviewAfterTick(true, e)).toBe(false);
  });
});
