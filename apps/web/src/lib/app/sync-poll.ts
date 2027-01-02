/**
 * When the app syncs on its own, besides its own edits. The server's event stream says "sync"
 * when another device pushed, so while it's up nothing is polled. Polling (with a growing pause)
 * is only the fallback: while the stream is down, and after a sync that failed, until one
 * works. Nothing may be missed across a dropped stream, so every (re)connect syncs once to catch
 * up, and so does the app coming back to the foreground. Nothing runs in the background.
 *
 * A short cut is what a server restart (a deploy) does to every open app at once: their catch-ups
 * would all land in the same second and time out (NFhvZO7l: hundreds of apps at once, a minute of failed
 * pulls). After one the catch-up waits a random 0–30 s; the user's own edits, a "sync" event, the
 * app shown again or back online sync at once anyway, and take the wait's place. After a long
 * cut (the laptop slept, offline) the app catches up at once.
 *
 * Hidden (a background tab, the desktop app in the tray) it takes other devices' changes at most
 * once a minute: a burst of "sync" events (an agent's CLI writing task after task) is one pull,
 * not dozens nobody sees (uATG0TKz: a hidden desktop app pulled hundreds of times an hour). Shown
 * again, it catches up at once.
 */

import type { Unanswered } from './unanswered';

/** Pauses between polls while the stream is down, and between retries after a failed sync */
export const BACKOFF_MS = [30_000, 60_000, 120_000] as const;
/**
 * Right after coming back online the first requests often still fail (the browser says so before
 * the network carries anything): those syncs are tried again after this, for ONLINE_MS.
 */
export const ONLINE_RETRY_MS = 3_000;
export const ONLINE_MS = 30_000;
/** Back online, how long a request from before may still wait for its answer to begin. */
export const ONLINE_ANSWER_MS = 3_000;
/** The server pings every 25 s: nothing heard for this long means the stream died silently. */
export const STALE_MS = 60_000;
/** Heard from up to this long before a reconnect: a short cut, whose catch-up is spread out */
export const SHORT_CUT_MS = 120_000;
/** The longest wait for the catch-up after a short cut */
export const CATCH_UP_SPREAD_MS = 30_000;
/** Hidden, a "sync" event waits up to this long, and the ones meanwhile ride along */
export const HIDDEN_SYNC_MS = 60_000;

export type StreamEvent = 'ready' | 'sync' | 'ping';

export class SyncPoll {
  /** The stream is connected and has been heard from lately */
  #live = false;
  #lastHeard = 0;
  #visible = true;
  /** The last sync failed */
  #failed = false;
  /** The usual pauses taken after failed syncs in a row (not the quick ones back online) */
  #pauses = 0;
  /** When the sync after a failed one runs; set once, so the stream's pings don't put it off */
  #retryAt = 0;
  /** When the device was last back online */
  #onlineAt = -Infinity;
  /** Polls in a row while the stream was down */
  #polls = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;
  #again = false;
  /** Back online while a sync ran: that one may fail on the old network, the next runs at once. */
  #backOnline = false;
  #stopped = false;
  /** When the spread-out catch-up after a short cut runs; null: none waiting */
  #catchUpAt: number | null = null;
  /** Hidden: when the pull for the "sync" events held meanwhile runs; null: none held */
  #heldAt: number | null = null;
  /** The request that hung as the network came back, and the wait before it's given up */
  #hung: Unanswered | null = null;
  #givingUp: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** Syncs; false when it failed (offline, server error) */
    private readonly sync: () => Promise<boolean>,
    /** The stream went quiet: drop it and connect anew */
    private readonly reconnect: () => void = () => {},
    private readonly now: () => number = Date.now,
    /** In [0, 1): where in CATCH_UP_SPREAD_MS this app's catch-up lands */
    private readonly random: () => number = Math.random,
    /** The sync's request the server hasn't answered yet, if it may be given up */
    private readonly unanswered: () => Unanswered | null = () => null,
  ) {}

  get live() {
    return this.#live;
  }

  /** The next timer's delay, null without one (for tests) */
  delay: number | null = null;

  /** Something the stream sent. */
  heard(event: StreamEvent) {
    const last = this.#lastHeard;
    this.#lastHeard = this.now();
    if (!this.#live) {
      this.#live = true;
      this.#polls = 0;
    }
    // A (re)connect: whatever was pushed while it was down (or before it first came up, while
    // the start's sync ran) only shows up with a sync. After a short cut it waits a little.
    if (event === 'ready' && last && this.#lastHeard - last < SHORT_CUT_MS) {
      this.#catchUpAt ??= this.#lastHeard + Math.floor(this.random() * CATCH_UP_SPREAD_MS);
      this.#schedule();
    } else if (event === 'ready') this.run();
    else if (event === 'sync') this.#take();
    else this.#schedule();
  }

  /** Another device pushed: sync now, or hidden, once the minute is up. */
  #take() {
    if (this.#visible) return void this.run();
    this.#heldAt ??= this.now() + HIDDEN_SYNC_MS;
    this.#schedule();
  }

  /** The stream dropped (it reconnects by itself) */
  down() {
    if (!this.#live) return;
    this.#live = false;
    this.#schedule();
  }

  /** The page was shown (sync to catch up) or hidden (only held "sync" events run). */
  visible(shown: boolean) {
    this.#visible = shown;
    if (!shown) return this.#schedule();
    if (this.#live && this.now() - this.#lastHeard >= STALE_MS) this.#stale();
    this.run();
  }

  /** Back online: the stream may have died with the old network. */
  online() {
    if (this.#live && this.now() - this.#lastHeard >= STALE_MS) this.#stale();
    this.#onlineAt = this.now();
    this.#pauses = 0;
    this.#backOnline = !!this.#running;
    this.#giveUpSoon();
    this.run();
  }

  /**
   * What was asked over the lost network may never be answered, and the sync would wait for it until
   * its time limit: that one request (not what the sync asks after it) is given up, unless its answer
   * begins in ONLINE_ANSWER_MS.
   */
  #giveUpSoon() {
    const request = this.unanswered();
    if (!request || request === this.#hung) return;
    this.#hung = request;
    clearTimeout(this.#givingUp);
    this.#givingUp = setTimeout(() => {
      // Asked again: answered meanwhile, or a log-out began, whose sync is waited for.
      if (this.unanswered() === request) request.cut();
    }, ONLINE_ANSWER_MS);
  }

  /** Syncs now; one asked for while another runs follows it, once. */
  run(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.delay = null;
    this.#catchUpAt = null;
    this.#heldAt = null;
    const run = (async () => {
      do {
        this.#again = false;
        this.#backOnline = false;
        // This sync catches up too, and takes what was held.
        this.#catchUpAt = null;
        this.#heldAt = null;
        let ok: boolean;
        try {
          ok = await this.sync();
        } catch {
          ok = false;
        }
        this.#failed = !ok;
        if (ok) this.#pauses = 0;
        else this.#retryAt = this.now() + this.#retryIn();
      } while (this.#again && !this.#stopped && (!this.#failed || this.#backOnline));
    })();
    this.#running = run;
    void run.finally(() => {
      this.#running = null;
      this.#schedule();
    });
    return run;
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#givingUp);
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.delay = null;
  }

  #stale() {
    this.#live = false;
    this.reconnect();
  }

  /** Spread ±50 %: apps cut by the same restart don't poll in the same second either. */
  #spread = (ms: number) => Math.round(ms * (0.5 + this.random()));
  #step = (n: number) => this.#spread(BACKOFF_MS[n] ?? BACKOFF_MS[2]);

  #retryIn() {
    const age = this.now() - this.#onlineAt;
    if (age >= 0 && age < ONLINE_MS) return this.#spread(ONLINE_RETRY_MS);
    return this.#step(this.#pauses++);
  }

  /**
   * The one timer: the catch-up after a short cut, a retry, a poll while the stream is down, or
   * the watch on a live stream. Hidden: no polls and no watch, only the catch-up, retries and the
   * pull for held "sync" events.
   */
  #schedule() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.delay = null;
    if (this.#stopped || this.#running) return;
    // (The clock was set back: no retry is further off than the longest pause.)
    this.#retryAt = Math.min(this.#retryAt, this.now() + BACKOFF_MS[2] * 1.5);
    let delay: number;
    let poll: boolean;
    // Both are a sync: the earlier one does for the other.
    const next = Math.min(this.#catchUpAt ?? Infinity, this.#failed ? this.#retryAt : Infinity);
    if (next < Infinity) [delay, poll] = [Math.max(0, next - this.now()), true];
    else if (!this.#visible) [delay, poll] = [Infinity, true];
    else if (!this.#live) [delay, poll] = [this.#step(this.#polls), true];
    else [delay, poll] = [Math.max(0, this.#lastHeard + STALE_MS - this.now()), false];
    if (!this.#visible && this.#heldAt !== null) {
      const held = Math.max(0, this.#heldAt - this.now());
      if (held <= delay) [delay, poll] = [held, true];
    }
    if (delay === Infinity) return;
    this.delay = delay;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.delay = null;
      if (poll) {
        if (!this.#live && this.#visible) this.#polls++;
        void this.run();
      } else if (this.now() - this.#lastHeard >= STALE_MS) {
        // Silence: poll from now on until the stream is heard from again.
        this.#stale();
        void this.run();
      } else this.#schedule();
    }, delay);
  }
}
