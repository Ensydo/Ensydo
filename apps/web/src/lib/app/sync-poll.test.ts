import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKOFF_MS,
  CATCH_UP_SPREAD_MS,
  HIDDEN_SYNC_MS,
  ONLINE_ANSWER_MS,
  ONLINE_MS,
  ONLINE_RETRY_MS,
  SHORT_CUT_MS,
  STALE_MS,
  SyncPoll,
} from './sync-poll';
import { Unanswered } from './unanswered';

/** A poll whose syncs are counted and answer `ok` */
function setup(random = 0.5) {
  const state = { ok: true, syncs: 0, reconnects: 0 };
  const poll = new SyncPoll(
    async () => {
      state.syncs++;
      return state.ok;
    },
    () => state.reconnects++,
    undefined,
    () => random,
  );
  return { poll, state };
}

/** Lets the sync promises settle and the next timer be set */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('SyncPoll', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls nothing while the stream is up and pinging', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    expect(state.syncs).toBe(1); // the catch-up on connecting
    for (let i = 0; i < 40; i++) {
      await vi.advanceTimersByTimeAsync(25_000);
      poll.heard('ping');
    }
    expect(state.syncs).toBe(1);
  });

  it('syncs on every "sync" event, and once more for one that came while it ran', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    poll.heard('sync');
    poll.heard('sync');
    await settle();
    expect(state.syncs).toBe(2);
    poll.heard('sync');
    await settle();
    expect(state.syncs).toBe(3);
  });

  it('polls with a growing pause while the stream is down, and stops once it is back', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.down();
    expect(poll.delay).toBe(BACKOFF_MS[0]);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    expect(state.syncs).toBe(2);
    expect(poll.delay).toBe(BACKOFF_MS[1]);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[1]);
    expect(state.syncs).toBe(3);
    expect(poll.delay).toBe(BACKOFF_MS[2]);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[2]);
    expect(state.syncs).toBe(4);
    // Capped at the last step.
    expect(poll.delay).toBe(BACKOFF_MS.at(-1));

    // Reconnected: it catches up once, then no more polls.
    poll.heard('ready');
    await settle();
    expect(state.syncs).toBe(5);
    expect(poll.delay).toBe(STALE_MS);
  });

  it('polls before the stream ever came up', async () => {
    const { poll, state } = setup();
    poll.visible(true);
    await settle();
    expect(state.syncs).toBe(1);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    expect(state.syncs).toBe(2);
  });

  it('back online while a sync runs that then fails: syncs at once, and only once', async () => {
    const gate = Promise.withResolvers<boolean>();
    let syncs = 0;
    const poll = new SyncPoll(
      () => (++syncs === 1 ? gate.promise : Promise.resolve(false)),
      undefined,
      undefined,
      () => 0.5,
    );
    void poll.run();
    poll.online();
    gate.resolve(false);
    await settle();
    expect(syncs).toBe(2);
    // That one failed as well: soon again, not at once.
    expect(poll.delay).toBe(ONLINE_RETRY_MS);
    poll.stop();
  });

  describe('back online while a pull hangs (VPnHgBvN)', () => {
    /** A poll whose syncs each wait for a pull of their own: answered by `answer`, or cut */
    function hanging() {
      const log: string[] = [];
      const state = { leaving: false, answer: () => {} };
      let out: Unanswered | null = null;
      const poll = new SyncPoll(
        async () => {
          const n = log.push('asked') - 1;
          const limit = new AbortController();
          const request = (out = new Unanswered(limit.signal));
          const ok = await new Promise<boolean>((done) => {
            state.answer = () => {
              request.over();
              done(true);
            };
            request.signal.addEventListener('abort', () => done(false));
          });
          log[n] = ok ? 'answered' : 'cut';
          if (out === request) out = null;
          return ok;
        },
        undefined,
        undefined,
        () => 0.5,
        () => (state.leaving ? null : out),
      );
      return { poll, log, state };
    }

    it('gives up that pull, and the next sync runs at once', async () => {
      const { poll, log, state } = hanging();
      void poll.run();
      poll.online();
      await vi.advanceTimersByTimeAsync(ONLINE_ANSWER_MS);
      expect(log).toEqual(['cut', 'asked']);
      // The next sync's own pull is left alone, however long it takes.
      await vi.advanceTimersByTimeAsync(20 * ONLINE_ANSWER_MS);
      expect(log).toEqual(['cut', 'asked']);
      state.answer();
      await settle();
      expect(log).toEqual(['cut', 'answered']);
      poll.stop();
    });

    it('leaves one alone whose answer begins in time', async () => {
      const { poll, log, state } = hanging();
      void poll.run();
      poll.online();
      await vi.advanceTimersByTimeAsync(ONLINE_ANSWER_MS - 1);
      state.answer();
      await vi.advanceTimersByTimeAsync(20 * ONLINE_ANSWER_MS);
      // The second is the sync asked for on coming back online.
      expect(log).toEqual(['answered', 'asked']);
      poll.stop();
    });

    it('back online twice in quick succession: one cut, counted from the first', async () => {
      const { poll, log } = hanging();
      void poll.run();
      poll.online();
      await vi.advanceTimersByTimeAsync(ONLINE_ANSWER_MS - 1);
      poll.online();
      await vi.advanceTimersByTimeAsync(1);
      expect(log).toEqual(['cut', 'asked']);
      await vi.advanceTimersByTimeAsync(20 * ONLINE_ANSWER_MS);
      expect(log).toEqual(['cut', 'asked']);
      poll.stop();
    });

    it('leaves it to a log-out that begins meanwhile, and to a poll that stopped', async () => {
      for (const end of ['leaving', 'stop'] as const) {
        const { poll, log, state } = hanging();
        void poll.run();
        poll.online();
        await vi.advanceTimersByTimeAsync(ONLINE_ANSWER_MS - 1);
        if (end === 'leaving') state.leaving = true;
        else poll.stop();
        await vi.advanceTimersByTimeAsync(20 * ONLINE_ANSWER_MS);
        expect(log, end).toEqual(['asked']);
        poll.stop();
      }
    });
  });

  it('takes a silent stream for dead: reconnects it and polls until it is heard again', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    await vi.advanceTimersByTimeAsync(STALE_MS);
    expect(state.reconnects).toBe(1);
    expect(poll.live).toBe(false);
    expect(state.syncs).toBe(2);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    expect(state.syncs).toBe(3);
  });

  it('retries a failed sync with a growing pause, even with the stream up', async () => {
    const { poll, state } = setup();
    state.ok = false;
    poll.heard('ready');
    await settle();
    expect(poll.delay).toBe(BACKOFF_MS[0]);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    poll.heard('ping');
    expect(state.syncs).toBe(2);
    expect(poll.delay).toBe(BACKOFF_MS[1]);
    state.ok = true;
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[1]);
    expect(state.syncs).toBe(3);
    // Worked: back to only watching the stream.
    poll.heard('ping');
    expect(poll.delay).toBe(STALE_MS);
  });

  it("the stream's pings don't put a retry off, however long the pause", async () => {
    // The longest pauses: 45 s, 90 s, 180 s, and a ping every 25 s
    const { poll, state } = setup(1);
    state.ok = false;
    poll.heard('ready');
    await settle();
    for (const pause of BACKOFF_MS) {
      const before = state.syncs;
      for (let t = 0; t < pause * 1.5; t += 5_000) {
        expect(state.syncs).toBe(before);
        if (t && t % 25_000 === 0) poll.heard('ping');
        await vi.advanceTimersByTimeAsync(5_000);
      }
      expect(state.syncs).toBe(before + 1);
    }
  });

  it('back online, a sync that fails is soon tried again, for a while', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    state.ok = false;
    poll.online();
    await settle();
    expect(poll.delay).toBe(ONLINE_RETRY_MS);
    await vi.advanceTimersByTimeAsync(ONLINE_MS);
    expect(state.syncs).toBe(2 + ONLINE_MS / ONLINE_RETRY_MS);
    // Still nothing: the usual pauses, from the first.
    expect(poll.delay).toBe(BACKOFF_MS[0]);
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    expect(poll.delay).toBe(BACKOFF_MS[1]);
  });

  it('a short cut’s catch-up and a retry run at the earlier of the two', async () => {
    for (const [random, first] of [
      // The catch-up at 27 s, the retry at 4.2 s; the catch-up at 0 s, the retry at 1.5 s
      [0.9, Math.round(ONLINE_RETRY_MS * 1.4)],
      [0, 0],
    ] as const) {
      const { poll, state } = setup(random);
      poll.heard('ready');
      await settle();
      state.ok = false;
      poll.online();
      await settle();
      poll.down();
      poll.heard('ready');
      expect(poll.delay).toBe(first);
      state.ok = true;
      await vi.advanceTimersByTimeAsync(first);
      expect(state.syncs).toBe(3);
      // One sync for both
      await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS);
      expect(state.syncs).toBe(3);
      poll.stop();
    }
  });

  it('a clock set back neither puts a retry off nor keeps the quick ones going', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    state.ok = false;
    poll.online();
    await settle();
    vi.setSystemTime(Date.now() - 3_600_000);
    for (let t = 0; t < 8; t++) {
      await vi.advanceTimersByTimeAsync(25_000);
      poll.heard('ping');
    }
    // Tried again, and at the usual pauses, not every 3 s.
    expect(state.syncs).toBeGreaterThanOrEqual(3);
    expect(state.syncs).toBeLessThan(6);
  });

  it('a sync that throws counts as failed', async () => {
    const poll = new SyncPoll(
      () => Promise.reject(new Error('boom')),
      undefined,
      undefined,
      () => 0.5,
    );
    await poll.run();
    await settle();
    expect(poll.delay).toBe(BACKOFF_MS[0]);
  });

  it('runs nothing while hidden, and catches up when shown again', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.down();
    poll.visible(false);
    expect(poll.delay).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(state.syncs).toBe(1);
    poll.visible(true);
    await settle();
    expect(state.syncs).toBe(2);
  });

  it('hidden, takes a burst of "sync" events as one pull a minute later (uATG0TKz)', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.visible(false);
    // An agent's CLI writing task after task: an event every few seconds.
    for (let i = 0; i < 10; i++) {
      poll.heard('sync');
      await vi.advanceTimersByTimeAsync(4_000);
    }
    expect(state.syncs).toBe(1);
    await vi.advanceTimersByTimeAsync(HIDDEN_SYNC_MS - 40_000);
    expect(state.syncs).toBe(2);
    // Nothing more held: nothing runs, not even the stream's watch.
    expect(poll.delay).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(state.syncs).toBe(2);
    // The next one waits its minute again, counted from that event.
    poll.heard('sync');
    expect(poll.delay).toBe(HIDDEN_SYNC_MS);
  });

  it('hidden, a "sync" event during a pull is held for the next minute, not pulled right after', async () => {
    let finish = () => {};
    let syncs = 0;
    const poll = new SyncPoll(() => {
      syncs++;
      return new Promise<boolean>((done) => (finish = () => done(true)));
    });
    poll.heard('ready');
    poll.visible(false);
    poll.heard('sync');
    finish();
    await settle();
    expect(syncs).toBe(1);
    expect(poll.delay).toBe(HIDDEN_SYNC_MS);
    await vi.advanceTimersByTimeAsync(HIDDEN_SYNC_MS);
    expect(syncs).toBe(2);
  });

  it('shown again while a pull is held: syncs at once, and drops the held one', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.visible(false);
    poll.heard('sync');
    await vi.advanceTimersByTimeAsync(10_000);
    poll.visible(true);
    await settle();
    expect(state.syncs).toBe(2);
    // The held one's moment passes (before the stream's watch would take silence for dead).
    await vi.advanceTimersByTimeAsync(HIDDEN_SYNC_MS - 15_000);
    expect(state.syncs).toBe(2);
    // Shown, "sync" events pull at once as before.
    poll.heard('sync');
    await settle();
    expect(state.syncs).toBe(3);
  });

  it('hidden, still catches up after a short cut (a deploy), within the spread', async () => {
    const { poll, state } = setup(0.5);
    poll.heard('ready');
    await settle();
    poll.visible(false);
    poll.down();
    await vi.advanceTimersByTimeAsync(10_000);
    poll.heard('ready');
    expect(poll.delay).toBe(CATCH_UP_SPREAD_MS / 2);
    await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS);
    expect(state.syncs).toBe(2);
  });

  it('hidden, retries a held pull that failed, with the growing pause', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.visible(false);
    state.ok = false;
    poll.heard('sync');
    await vi.advanceTimersByTimeAsync(HIDDEN_SYNC_MS);
    expect(state.syncs).toBe(2);
    expect(poll.delay).toBe(BACKOFF_MS[0]);
    state.ok = true;
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
    expect(state.syncs).toBe(3);
    // Worked: nothing more while hidden.
    expect(poll.delay).toBeNull();
  });

  it('a local edit while hidden takes the held pull along', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.visible(false);
    poll.heard('sync');
    await poll.run();
    await settle();
    expect(state.syncs).toBe(2);
    expect(poll.delay).toBeNull();
  });

  it('shown again after a long freeze: the quiet stream is reconnected', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.visible(false);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    poll.visible(true);
    await settle();
    expect(state.reconnects).toBe(1);
    expect(state.syncs).toBe(2);
    expect(poll.delay).toBe(BACKOFF_MS[0]);
  });

  it('back online: syncs, and reconnects a stream gone quiet', async () => {
    const { poll, state } = setup();
    poll.heard('ready');
    await settle();
    poll.online();
    await settle();
    expect(state.syncs).toBe(2);
    expect(state.reconnects).toBe(0);
    vi.setSystemTime(Date.now() + STALE_MS);
    poll.online();
    await settle();
    expect(state.reconnects).toBe(1);
  });

  it('stopped: no more syncs or timers', async () => {
    const { poll, state } = setup();
    poll.down();
    poll.visible(true);
    await settle();
    poll.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await poll.run();
    expect(state.syncs).toBe(1);
    expect(poll.delay).toBeNull();
  });

  describe('after a short cut (a server restart)', () => {
    /** Connected and caught up, then cut and back within seconds, as a deploy does */
    async function reconnected(random?: number) {
      const ctx = setup(random);
      ctx.poll.heard('ready');
      await settle();
      await vi.advanceTimersByTimeAsync(20_000);
      ctx.poll.heard('ping');
      ctx.poll.down();
      await vi.advanceTimersByTimeAsync(5_000);
      ctx.poll.heard('ready');
      await settle();
      expect(ctx.state.syncs).toBe(1);
      return ctx;
    }

    it('catches up at a random moment within 30 s, not at once', async () => {
      for (const random of [0.001, 0.5, 0.999]) {
        const { poll, state } = await reconnected(random);
        const wait = Math.floor(random * CATCH_UP_SPREAD_MS);
        expect(poll.delay).toBe(wait);
        await vi.advanceTimersByTimeAsync(wait - 1);
        expect(state.syncs).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(state.syncs).toBe(2);
        // Back to watching the live stream, no more syncs.
        await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS);
        expect(state.syncs).toBe(2);
        poll.stop();
      }
    });

    it.each([
      ['a local edit', (poll: SyncPoll) => void poll.run()],
      ['a "sync" event', (poll: SyncPoll) => poll.heard('sync')],
      ['the app shown again', (poll: SyncPoll) => poll.visible(true)],
      ['back online', (poll: SyncPoll) => poll.online()],
    ])('%s during the wait syncs at once, in its place', async (_, trigger) => {
      const { poll, state } = await reconnected(0.9);
      await vi.advanceTimersByTimeAsync(1_000);
      trigger(poll);
      await settle();
      expect(state.syncs).toBe(2);
      await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS);
      expect(state.syncs).toBe(2);
    });

    it('a second reconnect during the wait keeps its moment', async () => {
      const { poll, state } = await reconnected(0.5);
      await vi.advanceTimersByTimeAsync(10_000);
      poll.down();
      poll.heard('ready');
      await settle();
      expect(poll.delay).toBe(CATCH_UP_SPREAD_MS / 2 - 10_000);
      await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS / 2 - 10_000);
      expect(state.syncs).toBe(2);
    });
  });

  it('after a long cut (asleep, offline) catches up at once', async () => {
    const { poll, state } = setup(0.9);
    poll.heard('ready');
    await settle();
    poll.visible(false);
    poll.down();
    // Hidden: no polls meanwhile. Nothing heard for longer than a short cut.
    await vi.advanceTimersByTimeAsync(SHORT_CUT_MS);
    expect(state.syncs).toBe(1);
    poll.heard('ready');
    await settle();
    expect(state.syncs).toBe(2);
  });

  it('the first connect catches up at once', async () => {
    const { poll, state } = setup(0.9);
    poll.heard('ready');
    await settle();
    expect(state.syncs).toBe(1);
  });

  it('spreads the polls of apps cut at the same moment over ±50 %', async () => {
    const delays: (number | null)[] = [];
    for (const random of [0, 0.25, 0.999]) {
      const { poll } = setup(random);
      poll.heard('ready');
      await settle();
      poll.down();
      delays.push(poll.delay);
      poll.stop();
    }
    expect(delays).toEqual([
      BACKOFF_MS[0] / 2,
      BACKOFF_MS[0] * 0.75,
      Math.round(BACKOFF_MS[0] * 1.499),
    ]);
  });

  it('a local edit while a sync runs drops the catch-up after a short cut', async () => {
    let finish = () => {};
    let syncs = 0;
    const poll = new SyncPoll(
      () => {
        syncs++;
        return syncs === 2
          ? new Promise<boolean>((r) => (finish = () => r(true)))
          : Promise.resolve(true);
      },
      undefined,
      undefined,
      () => 0.9,
    );
    poll.heard('ready');
    await settle();
    void poll.run(); // the second sync: hangs while the stream drops and comes back
    await settle();
    poll.down();
    poll.heard('ready');
    void poll.run(); // an edit while it runs: follows it, and catches up
    finish();
    await settle();
    expect(syncs).toBe(3);
    await vi.advanceTimersByTimeAsync(CATCH_UP_SPREAD_MS);
    expect(syncs).toBe(3);
  });
});
