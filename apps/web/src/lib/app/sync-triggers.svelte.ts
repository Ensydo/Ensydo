import { isBundled } from '../native/platform';
import { readSSE } from '../native/events';

import { SyncPoll, type StreamEvent } from './sync-poll';
import type { Unanswered } from './unanswered';

const SYNC_DEBOUNCE_MS = 800;
/** Pauses before opening a stream EventSource gave up on, like readSSE's retries */
export const REOPEN_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

/**
 * What makes the app sync besides its own edits: a debounce after local changes, the server
 * saying another device pushed (server-sent events), the app coming back to the foreground or
 * online, and the service worker asking. Polling is only the fallback while the stream is down
 * or a sync failed (sync-poll.ts).
 */
export class SyncTriggers {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private poll: SyncPoll | null = null;
  private events: { close(): void } | null = null;
  private reopenTimer: ReturnType<typeof setTimeout> | undefined;
  /** Streams in a row EventSource gave up on before one said "ready" */
  private refused = 0;

  constructor(
    /** Syncs; false when it failed (it's tried again a while later) */
    private readonly sync: () => Promise<boolean>,
    private readonly focusTask: (id: string) => Promise<void>,
    /** Activity history waits on the device a while; going away sends it along */
    private readonly flushHistory: () => Promise<boolean> = async () => false,
    /** Opens a view by name ('today': the overdue nudge tapped, push.ts) */
    private readonly openView: (view: string) => void = () => {},
    /** The sync's pull without an answer yet: given up when it hangs as the network comes back */
    private readonly unanswered: () => Unanswered | null = () => null,
  ) {}

  /** Call after every local change: syncs shortly after the edits stop. */
  changed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), SYNC_DEBOUNCE_MS);
  }

  private run() {
    return this.poll ? this.poll.run() : this.sync();
  }

  /** `live`: the server's "sync" events too (not in local mode: there's no server). */
  start({ live = true } = {}) {
    this.poll?.stop();
    this.poll = new SyncPoll(this.sync, () => this.listen(), undefined, undefined, this.unanswered);
    this.poll.visible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onOnline);
    if (live) this.listen();
    navigator.serviceWorker?.addEventListener('message', this.onWorkerMessage);
  }

  stop() {
    clearTimeout(this.timer);
    this.poll?.stop();
    this.poll = null;
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onOnline);
    this.events?.close();
    this.events = null;
    clearTimeout(this.reopenTimer);
    this.reopenTimer = undefined;
    navigator.serviceWorker?.removeEventListener('message', this.onWorkerMessage);
  }

  private onVisible = () => {
    const shown = document.visibilityState === 'visible';
    this.poll?.visible(shown);
    if (!shown) {
      // Hidden may be the last chance (the tab closes, Android freezes the app).
      void this.flushHistory().then((held) => {
        if (held) void this.run();
      });
    }
  };

  private onOnline = () => this.poll?.online();

  private onWorkerMessage = (e: MessageEvent) => {
    const msg = e.data as { type?: string; taskId?: string; view?: string } | null;
    if (msg?.type === 'focus' && msg.taskId) void this.focusTask(msg.taskId);
    if (msg?.type === 'focus' && msg.view) this.openView(msg.view);
    if (msg?.type === 'sync') void this.run();
  };

  /**
   * The server says "sync" when another device pushed something, so changes show up within a
   * second or two, and pings every 25 s. Every (re)connect syncs once to catch up on what was
   * missed; while it's down (or silent), SyncPoll polls.
   */
  private listen() {
    this.events?.close();
    clearTimeout(this.reopenTimer);
    this.reopenTimer = undefined;
    const poll = this.poll;
    const onEvent = (type: string) => {
      if (type === 'ready') this.refused = 0;
      if (type === 'ready' || type === 'sync' || type === 'ping') poll?.heard(type as StreamEvent);
    };
    // EventSource can't send the app's token, so the app reads the stream with fetch.
    if (isBundled) {
      this.events = readSSE('/api/sync/events', onEvent, () => poll?.down());
      return;
    }
    const events = new EventSource('/api/sync/events');
    for (const type of ['ready', 'sync', 'ping'])
      events.addEventListener(type, () => onEvent(type));
    // It reconnects by itself after a dropped connection (and says "ready" again); polling
    // covers the gap. An answer that isn't a stream (a 502 while the server restarts for a
    // deploy) makes it give up for good: then a new one, or the app only polled, every 2 min at
    // last, until a reload (770coNuj).
    events.addEventListener('error', () => {
      poll?.down();
      if (events.readyState !== EventSource.CLOSED || this.events !== events) return;
      const wait = REOPEN_MS[Math.min(this.refused++, REOPEN_MS.length - 1)];
      clearTimeout(this.reopenTimer);
      this.reopenTimer = setTimeout(() => {
        if (this.events === events) this.listen();
      }, wait);
    });
    this.events = events;
  }
}
