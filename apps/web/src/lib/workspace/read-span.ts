import { tick } from 'svelte';
import type { LocalRecord } from '@ensydo/kernel';
import { telemetryPath } from '@ensydo/kernel/redact';
import { spanSinkOn, traceSpan } from '#lib/telemetry-span.js';
import { hiddenSince } from '#lib/visibility.js';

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

/**
 * What asked for the cold tasks (LocalData.loadCold), when a read brings them: all of them is the
 * costliest read there is (~21k records on a big account).
 */
export type ColdBy =
  'search' | 'calendar' | 'older' | 'tag-rename' | 'tag-remove' | 'link' | 'done-view';

/** Reads cheaper than this (ms of work, waits left out) aren't sent: most are a row or two */
export const READ_SPAN_MIN_MS = 16;
/** At most this many a minute, like long frames (telemetry-frames) */
export const READ_SPANS_PER_MINUTE = 20;

type Phase = 'idb' | 'held' | 'merge' | 'build';

/**
 * The reads under way and those of the last RECENT_MS (worth a span, sent or not): what a long
 * frame or a slow input names as the work that ran in it (`readsDuring`, telemetry-frames). Long
 * frames credit a read's work to Dexie's IndexedDB callback, which runs it: the read says what it
 * was. A read is in from its start (one in steps runs for seconds), its pauses left out.
 */
const recent: { span: ReadSpan; end: number }[] = [];
const RECENT_MS = 30_000;
/** A read under way this long never ended (it failed): forgotten */
const STUCK_MS = 120_000;
const RECENT_MAX = 50;

function forget(now: number) {
  for (let i = recent.length - 1; i >= 0; i--) {
    const r = recent[i]!;
    if (now - r.end > RECENT_MS || (r.end === Infinity && now - r.span.began > STUCK_MS))
      recent.splice(i, 1);
  }
  while (recent.length > RECENT_MAX) recent.shift();
}

/** The reads that worked between `from` and `to` (performance.now() ms), costliest first */
export function readsDuring(from: number, to: number, max = 3): string[] {
  return recent
    .filter((r) => r.span.workedDuring(from, Math.min(to, r.end)))
    .sort((a, b) => b.span.work - a.span.work)
    .slice(0, max)
    .map((r) => r.span.label());
}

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
  /** What asked for the cold tasks it read (loadCold) */
  coldBy: ColdBy | undefined;
  /** Times it gave the page its turn (a read in steps) */
  steps = 0;
  /** Its pauses (from, to): no work of its then */
  readonly #pauses: [number, number][] = [];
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

  /**
   * `pause` (a stepped read's wait for the page) as waiting, not as work; the time before it went
   * to `phase` (the database's: what opening records took of it is `decrypt`, as `read`).
   */
  pause(pause: () => Promise<void>, phase: Phase = 'idb') {
    return async () => {
      if (phase === 'idb') this.read();
      else this.lap(phase);
      this.steps++;
      const from = performance.now();
      try {
        await pause();
      } finally {
        this.#pauses.push([from, performance.now()]);
      }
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

  /** Whether it worked between `from` and `to`: began before `to`, not paused all that time */
  workedDuring(from: number, to: number): boolean {
    if (this.began >= to || from >= to) return false;
    let at = Math.max(from, this.began);
    for (const [a, b] of this.#pauses) {
      if (b <= at) continue;
      if (a > at) return true;
      at = b;
      if (at >= to) return false;
    }
    return at < to;
  }

  /** In a word or two, for the long frames it ran in (`readsDuring`): counts and times only */
  label(): string {
    const r = Math.round;
    const by = this.coldBy ? `/${this.coldBy}` : '';
    const { idb, decrypt, build, render } = this.ms;
    return (
      `${this.reason}${by} ${r(this.work)}ms: ${this.records} read, ${this.changed} changed, ` +
      `idb ${r(idb)} decrypt ${r(decrypt)} build ${r(build)} render ${r(render)}` +
      (this.steps ? `, ${this.steps} steps` : '')
    );
  }

  /** The page it was read for: where, how many rows and elements (counted when sent) */
  page(): Record<string, number | string | boolean> {
    const doc = globalThis.document;
    if (!doc) return {};
    return {
      'url.path': telemetryPath(location.pathname),
      'ensydo.page.rows': doc.querySelectorAll('main [data-task-id]').length,
      'ensydo.page.elements': doc.getElementsByTagName('*').length,
      'ensydo.page.board': !!doc.querySelector('main [data-testid=board]'),
    };
  }

  attributes(): Record<string, number | string | boolean> {
    const ms = (n: number) => Math.round(n * 10) / 10;
    return {
      ...this.page(),
      ...(this.coldBy ? { 'ensydo.read.cold_by': this.coldBy } : {}),
      'ensydo.read.steps': this.steps,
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
    if (!spanSinkOn()) return null;
    const span = new ReadSpan(reason, pass, opened);
    forget(span.began);
    recent.push({ span, end: Infinity });
    return span;
  }

  send(span: ReadSpan, now = performance.now()) {
    const kept = recent.find((r) => r.span === span);
    // Out of sight or frozen meanwhile: its times include the freeze (12.6 s on Android phones)
    const hidden = typeof document !== 'undefined' && hiddenSince(span.began);
    if (span.work < READ_SPAN_MIN_MS || hidden) {
      if (kept) recent.splice(recent.indexOf(kept), 1);
      return;
    }
    if (kept) kept.end = now;
    else recent.push({ span, end: now });
    forget(now);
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
