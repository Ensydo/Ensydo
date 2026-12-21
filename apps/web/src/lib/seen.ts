import { markSeen, type SyncEngine } from '@ensydo/kernel';
import { marksToWrite, noteOwnMarks } from './activity';
import { isNative } from './native/platform';

/**
 * Where the user is really there, and the seen marks that follow from it (docs/decisions.md, EeMGj2fw). A visible tab nobody uses doesn't count: only input in the app does
 * (a key, a click, a touch, the wheel; not the mouse moving: browsers send moves under a still
 * pointer when the page changes), and on Android the app coming
 * to the front (the user opened it). At each such moment this device notes how far it had
 * synced each space; that position, not the time, becomes the space's seen mark, so news that
 * arrives later (or late, from a device that was offline) isn't covered by it.
 */

/** Input within this long: the user is there (a card waits for them while they aren't) */
export const PRESENT_MS = 2 * 60 * 1000;
/** Positions are noted at most this often while input goes on */
const NOTE_MS = 10_000;
/** Marks are written at most this often while the user is there, and when the app goes away */
const WRITE_MS = 60_000;

const INPUT = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export class Presence {
  /** When the user last gave input here (ms; 0: not since the app opened) */
  lastInput = 0;
  /** How far this device had synced each space at that moment */
  #at: Record<string, number> | null = null;
  #noted = 0;
  #timer: ReturnType<typeof setInterval> | undefined;
  #writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly engine: () => SyncEngine | null,
    private readonly me: () => string | undefined,
    /** The seen marks known now (the view's) */
    private readonly seen: () => ReadonlyMap<string, number>,
    /** After marks were written: sync them */
    private readonly written: () => void,
    /** The user is there again (input after none for a while) */
    private readonly back: () => void = () => {},
  ) {}

  /** Whether the user is there: the page in view and focused, with input lately. */
  present(now = Date.now()): boolean {
    return (
      document.visibilityState === 'visible' &&
      (isNative || document.hasFocus()) &&
      now - this.lastInput < PRESENT_MS
    );
  }

  start() {
    for (const type of INPUT)
      window.addEventListener(type, this.#onInput, { capture: true, passive: true });
    document.addEventListener('visibilitychange', this.#onVisible);
    window.addEventListener('pagehide', this.#onHide);
    this.#timer = setInterval(() => {
      if (this.present()) void this.flush();
    }, WRITE_MS);
    // Opened on purpose (Android: a tap on the icon or a notification).
    if (isNative && document.visibilityState === 'visible') this.input();
  }

  stop() {
    for (const type of INPUT) window.removeEventListener(type, this.#onInput, { capture: true });
    document.removeEventListener('visibilitychange', this.#onVisible);
    window.removeEventListener('pagehide', this.#onHide);
    clearInterval(this.#timer);
  }

  #onInput = (e: Event) => {
    // Untrusted events are the app's own (or a test's), not the user.
    if (e.isTrusted) this.input();
  };

  #onVisible = () => {
    if (document.visibilityState === 'visible') {
      if (isNative) this.input();
    } else void this.flush();
  };

  #onHide = () => void this.flush();

  /** The user is there now: notes how far this device has synced. */
  input(now = Date.now()) {
    const away = now - this.lastInput >= PRESENT_MS;
    this.lastInput = now;
    if (away) this.back();
    if (!away && now - this.#noted < NOTE_MS) return;
    this.#noted = now;
    const engine = this.engine();
    if (!engine) return;
    void engine.cursors().then(
      (c) => {
        this.#at = c;
        // Back after a while: written at once, so other devices drop what's on their screens.
        if (away) void this.flush();
      },
      () => {},
    );
  }

  /** Writes the seen marks the last input covers, where they move (one write at a time). */
  flush(): Promise<void> {
    this.#writing = this.#writing.then(async () => {
      const engine = this.engine();
      const me = this.me();
      if (!engine || !me || !this.#at) return;
      const marks = marksToWrite(me, this.#at, this.seen());
      if (!Object.keys(marks).length) return;
      // Before they come back through the view, so they don't clear the notices here.
      if (isNative) noteOwnMarks(me, marks);
      try {
        await markSeen(engine, marks);
        this.written();
      } catch (err) {
        console.warn('seen marks not written', err);
      }
    });
    return this.#writing;
  }
}
