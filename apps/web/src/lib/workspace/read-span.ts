import { tick } from 'svelte';
import type { LocalRecord } from '@ensydo/core';
import { spanSinkOn, traceSpan } from '#lib/telemetry-span.js';

/**
 * A "data read" span per read of the local data (LocalData's read loop) that took a frame or
 * more: why it ran, how many records, and where its time went (the database, opening the records,
 * merging them in, the view builder, Svelte drawing it, the rows' glide). Telemetry only saw this
 * as an unnamed Dexie callback (Ec2snmeh). Counts and timings only: never IDs, titles or anything
 * else of what's in the records (they're end-to-end encrypted).
 */

/**
 * What a read was for: the first one (`boot`), changes from elsewhere (`storagemutated`: a sync,
 * another tab, the CLI), what the later pass read (`later`), background work waiting for it
 * (`awaited`: the sync's reminders), something on screen waiting for it (`wanted`: an edit's
 * read-back, older tasks, a link to a task), after a failed one (`retry`), changes come while
 * the page was in the back/forward cache (`bfcache`).
 */
export type ReadReason =
  'boot' | 'storagemutated' | 'later' | 'awaited' | 'wanted' | 'retry' | 'bfcache';

/** Reads cheaper than this (ms of work, waits left out) aren't sent: most are a row or two */
export const READ_SPAN_MIN_MS = 16;
/** At most this many a minute, like long frames (telemetry-frames) */
export const READ_SPANS_PER_MINUTE = 20;

type Phase = 'idb' | 'held' | 'merge' | 'build';

/** Where the time of one read went (ms) and what it read (counts) */
export class ReadSpan {
  readonly began = performance.now();
  #at = this.began;
  readonly ms = {
    idb: 0,
    decrypt: 0,
    held: 0,
    merge: 0,
    build: 0,
    flipMeasure: 0,
    show: 0,
    render: 0,
    flipPlay: 0,
  };
  /** Records asked for by ID (what changed, cold ones, comments) */
  ids = 0;
  /** Records the database gave back */
  records = 0;
  /** Of those, the same as the view had (seq, rev and dirty alike: a write that changed nothing) */
  unchanged = 0;
  /** What went to the view builder */
  changed = 0;
  removed = 0;
  whole = false;
  viewChanged = false;
  /** Records in the view after it */
  total = 0;
  readonly #opened: () => number;
  readonly #openedAt: number;
  /** Of what the storage opened since, what earlier laps took (as decrypt or not) */
  #booked = 0;

  constructor(
    readonly reason: ReadReason,
    /** Pass of the read loop (0: the first; more: changes came while it read) */
    readonly pass: number,
    /** ms the storage spent opening (decrypting) records so far (DexieStorage.openMs) */
    opened: () => number,
  ) {
    this.#opened = opened;
    this.#openedAt = opened();
  }

  /** The time since the last lap went to `phase` */
  lap(phase: Phase) {
    const now = performance.now();
    this.ms[phase] += now - this.#at;
    this.#at = now;
  }

  /**
   * The database part is done (it gave back `records`, of `ids` asked for): of its time, what
   * opening the records took is `decrypt`.
   */
  read(records = 0, ids = 0) {
    const now = performance.now();
    const lap = now - this.#at;
    this.#at = now;
    // (At most the lap: the storage may have opened others' records meanwhile, the later pass's.)
    const opened = this.#opened() - this.#openedAt;
    const decrypt = Math.min(lap, opened - this.#booked);
    this.#booked = opened;
    this.ms.decrypt += decrypt;
    this.ms.idb += lap - decrypt;
    this.records += records;
    this.ids += ids;
  }

  /** The records read by these IDs, and of them how many are as the view `had` them */
  compare(
    ids: string[],
    got: (LocalRecord | undefined)[],
    had: (id: string) => LocalRecord | undefined,
  ) {
    this.read(0, ids.length);
    got.forEach((rec, i) => {
      if (!rec) return;
      this.records++;
      const was = had(ids[i]!);
      if (was && was.seq === rec.seq && was.rev === rec.rev && was.dirty === rec.dirty)
        this.unchanged++;
    });
  }

  /** `pause` (a paged read's wait for the page) as waiting, not as the database's time */
  pause(pause: () => Promise<void>) {
    return async () => {
      this.lap('idb');
      await pause();
      this.lap('held');
    };
  }

  /** The view builder is done: it got `changed` and `removed`, the view has `total` records */
  built(changed: number, removed: number, total: number, viewChanged: boolean) {
    this.lap('build');
    Object.assign(this, { changed, removed, total, viewChanged });
  }

  /** Nothing to show: sent as it is */
  end(total: number, gate: ReadSpanGate) {
    this.lap('merge');
    this.total = total;
    gate.send(this);
  }

  /** Main-thread work and database time, the motion wait left out (what the cap looks at) */
  get work() {
    const { held: _held, ...rest } = this.ms;
    return Object.values(rest).reduce((a, b) => a + b, 0);
  }

  /**
   * Shows what it read (`show`; through `flip`, flipRows, when rows may glide), then sends it once
   * drawn and playing. flipRows measures the rows before it calls `show`, and plays their glide
   * after the next tick, where Svelte has drawn it: a tick asked for before it is the drawing, one
   * after it the glide.
   */
  show(show: () => void, flip: ((update: () => void) => void) | null, gate: ReadSpanGate) {
    const called = performance.now();
    let shownAt = called;
    let drawnAt = called;
    void tick().then(() => {
      drawnAt = performance.now();
      this.ms.render = drawnAt - shownAt;
    });
    const update = () => {
      const began = performance.now();
      this.ms.flipMeasure = began - called;
      show();
      shownAt = performance.now();
      this.ms.show = shownAt - began;
    };
    if (flip) flip(update);
    else update();
    void tick().then(() => {
      this.ms.flipPlay = performance.now() - drawnAt;
      gate.send(this);
    });
  }

  attributes(): Record<string, number | string | boolean> {
    const ms = (n: number) => Math.round(n * 10) / 10;
    return {
      'ensydo.read.reason': this.reason,
      'ensydo.read.pass': this.pass,
      'ensydo.read.whole': this.whole,
      'ensydo.read.ids': this.ids,
      'ensydo.read.records': this.records,
      'ensydo.read.unchanged': this.unchanged,
      'ensydo.read.changed': this.changed,
      'ensydo.read.removed': this.removed,
      'ensydo.read.total': this.total,
      'ensydo.read.view_changed': this.viewChanged,
      'ensydo.read.idb_ms': ms(this.ms.idb),
      'ensydo.read.decrypt_ms': ms(this.ms.decrypt),
      'ensydo.read.held_ms': ms(this.ms.held),
      'ensydo.read.merge_ms': ms(this.ms.merge),
      'ensydo.read.build_ms': ms(this.ms.build),
      'ensydo.read.flip_measure_ms': ms(this.ms.flipMeasure),
      'ensydo.read.show_ms': ms(this.ms.show),
      'ensydo.read.render_ms': ms(this.ms.render),
      'ensydo.read.flip_play_ms': ms(this.ms.flipPlay),
      'ensydo.read.work_ms': ms(this.work),
      'ensydo.read.hidden': globalThis.document?.hidden ?? false,
    };
  }
}

/** Sends the reads worth it: a frame or more of work, at most so many a minute */
export class ReadSpanGate {
  #minute = -Infinity;
  #sent = 0;

  constructor(
    private readonly send_: (span: ReadSpan) => void = (span) =>
      traceSpan('data read', performance.timeOrigin + span.began, span.attributes()),
  ) {}

  /** A span for this read, or null when nothing would be sent (diagnostics off) */
  start(reason: ReadReason, pass: number, opened: () => number): ReadSpan | null {
    return spanSinkOn() ? new ReadSpan(reason, pass, opened) : null;
  }

  send(span: ReadSpan, now = performance.now()) {
    if (span.work < READ_SPAN_MIN_MS) return;
    if (now - this.#minute >= 60_000) {
      this.#minute = now;
      this.#sent = 0;
    }
    if (this.#sent >= READ_SPANS_PER_MINUTE) return;
    this.#sent++;
    // (Telemetry never fails a read.)
    try {
      this.send_(span);
    } catch {
      // Nothing to do: the span is lost.
    }
  }
}
