import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalRecord } from '@ensydo/kernel';
import { setSpanSink } from '#lib/telemetry-span.js';
import {
  READ_SPAN_MIN_MS,
  READ_SPANS_PER_MINUTE,
  ReadSpan,
  ReadSpanGate,
  readsDuring,
} from './read-span.js';

/** performance.now() as the test sets it */
let clock = 0;
const advance = (ms: number) => void (clock += ms);

afterEach(() => {
  vi.restoreAllMocks();
  setSpanSink(null);
});

function setUp() {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  let openMs = 0;
  const sent: ReadSpan[] = [];
  const gate = new ReadSpanGate((s) => sent.push(s));
  const open = (ms: number) => void (openMs += ms);
  return { gate, sent, open, opened: () => openMs };
}

describe('ReadSpan', () => {
  it('splits a read into database, decrypt, held, merge and build time', () => {
    const { open, opened } = setUp();
    open(7); // opened by an earlier read: not this one's
    const span = new ReadSpan('storagemutated', 0, opened);
    advance(10);
    open(4);
    span.read();
    advance(100);
    span.lap('held');
    advance(3);
    span.lap('merge');
    advance(2);
    open(1);
    span.read();
    advance(5);
    span.lap('build');
    expect(span.ms).toMatchObject({ idb: 7, decrypt: 5, held: 100, merge: 3, build: 5 });
    // The motion wait is no work.
    expect(span.work).toBe(20);
  });

  it('books no more decrypt than the database lap took (others opened records meanwhile)', () => {
    const { open, opened } = setUp();
    const span = new ReadSpan('storagemutated', 0, opened);
    advance(3);
    open(10);
    span.read();
    expect(span.ms).toMatchObject({ idb: 0, decrypt: 3 });
  });

  it('counts a paged read’s pauses as waiting, not as work', async () => {
    const { opened } = setUp();
    const span = new ReadSpan('storagemutated', 0, opened);
    advance(4);
    await span.pause(async () => advance(50))();
    advance(2);
    span.read();
    expect(span.ms).toMatchObject({ idb: 6, held: 50 });
    expect(span.work).toBe(6);
    expect(span.steps).toBe(1);
  });

  it('books the time before a pause to its phase: decrypt out of the database’s, or build', async () => {
    const { open, opened } = setUp();
    const span = new ReadSpan('wanted', 0, opened);
    advance(10);
    open(8);
    await span.pause(async () => advance(30))();
    expect(span.ms).toMatchObject({ idb: 2, decrypt: 8, held: 30 });
    advance(12);
    await span.pause(async () => advance(30), 'build')();
    expect(span.ms).toMatchObject({ build: 12, held: 60 });
    expect(span.steps).toBe(2);
    expect(span.work).toBe(22);
  });

  it('sends counts, timings and the reason only: nothing of the records', () => {
    const { opened } = setUp();
    const span = new ReadSpan('wanted', 1, opened);
    Object.assign(span, { ids: 3, records: 2, unchanged: 1, changed: 1, total: 40 });
    const attributes = span.attributes();
    expect(attributes).toMatchObject({
      'ensydo.read.reason': 'wanted',
      'ensydo.read.pass': 1,
      'ensydo.read.ids': 3,
      'ensydo.read.records': 2,
      'ensydo.read.unchanged': 1,
      'ensydo.read.view_changed': false,
    });
    for (const [key, value] of Object.entries(attributes)) {
      expect(key).toMatch(
        /^(ensydo\.read\.[a-z_]+|ensydo\.page\.(rows|elements|board)|url\.path)$/,
      );
      if (typeof value === 'string')
        expect(['ensydo.read.reason', 'ensydo.read.cold_by', 'url.path']).toContain(key);
    }
  });

  it('says what asked for the older tasks it read, and how many steps it took', () => {
    const { opened } = setUp();
    const span = new ReadSpan('wanted', 0, opened);
    expect(span.attributes()).not.toHaveProperty('ensydo.read.cold_by');
    span.coldBy = 'search';
    span.steps = 4;
    expect(span.attributes()).toMatchObject({
      'ensydo.read.cold_by': 'search',
      'ensydo.read.steps': 4,
    });
  });

  it('counts what came back as the view had it', () => {
    const { opened } = setUp();
    const span = new ReadSpan('storagemutated', 0, opened);
    const rec = (id: string, rev: number) => ({ id, rev, seq: 4, dirty: false }) as LocalRecord;
    const had = new Map([
      ['a', rec('a', 1)],
      ['b', rec('b', 1)],
    ]);
    span.compare(
      ['a', 'b', 'c', 'gone'],
      [rec('a', 1), rec('b', 2), rec('c', 1), undefined],
      (id) => had.get(id),
    );
    expect(span).toMatchObject({ ids: 4, records: 3, unchanged: 1 });
  });

  it('times the glide: rows measured, shown, drawn, played, then sent', async () => {
    const { gate, sent, opened } = setUp();
    const span = new ReadSpan('storagemutated', 0, opened);
    span.ms.build = 20;
    const log: string[] = [];
    // As flipRows does: measures, updates, and plays after the next tick.
    const flip = (update: () => void) => {
      advance(6);
      update();
      void tick().then(() => {
        log.push('play');
        advance(4);
      });
    };
    span.show(
      () => {
        log.push('show');
        advance(2);
      },
      flip,
      gate,
    );
    advance(9); // Svelte drawing it, before the tick
    expect(sent).toEqual([]);
    await vi.waitFor(() => expect(sent).toEqual([span]));
    expect(log).toEqual(['show', 'play']);
    expect(span.ms).toMatchObject({ flipMeasure: 6, show: 2, render: 9, flipPlay: 4 });
    expect(span.attributes()['ensydo.read.work_ms']).toBe(41);
  });

  it('times a read shown without a glide up to the next tick', async () => {
    const { gate, sent, opened } = setUp();
    const span = new ReadSpan('awaited', 0, opened);
    advance(20);
    span.lap('build');
    span.show(() => advance(3), null, gate);
    advance(5);
    await vi.waitFor(() => expect(sent).toEqual([span]));
    expect(span.ms).toMatchObject({ flipMeasure: 0, show: 3, render: 5, flipPlay: 0 });
  });
});

describe('readsDuring', () => {
  it('names the reads that ran in a time, costliest first, as counts and times', () => {
    const { gate, opened } = setUp();
    clock = 100_000;
    const read = (reason: 'later' | 'wanted', ms: number, records: number) => {
      const span = new ReadSpan(reason, 0, opened);
      advance(ms);
      span.read(records);
      span.built(records, 0, 900, true);
      gate.send(span);
      return span;
    };
    read('later', 40, 250);
    advance(500);
    read('wanted', 1200, 21_000);
    advance(10);
    read('later', 5, 3); // too cheap: not kept
    const all = readsDuring(100_000, clock);
    expect(all).toHaveLength(2);
    expect(all[0]).toMatch(/^wanted 1200ms: 21000 read, 21000 changed, idb 1200 /);
    expect(all[1]).toMatch(/^later 40ms/);
    // Only those that overlap
    expect(readsDuring(100_045, 100_500)).toEqual([]);
    expect(readsDuring(100_600, 100_700)).toHaveLength(1);
    // Forgotten after half a minute
    advance(31_000);
    read('later', 20, 1);
    expect(readsDuring(100_000, 101_800)).toEqual([]);
  });
});

describe('readsDuring, a read under way', () => {
  it('names a read in steps while it runs, not in its pauses, and drops a cheap one', async () => {
    const { gate, opened } = setUp();
    setSpanSink(() => {});
    clock = 200_000;
    const span = gate.start('later', 0, opened)!;
    advance(50);
    span.read(100);
    expect(readsDuring(200_000, 200_050)).toEqual([expect.stringMatching(/^later 50ms/)]);
    // Paused from 200,050 to 200,550: a long frame then wasn't its work.
    await span.pause(async () => advance(500), 'build')();
    expect(readsDuring(200_100, 200_500)).toEqual([]);
    advance(20);
    span.lap('build');
    expect(readsDuring(200_400, 200_560)).toHaveLength(1);
    gate.send(span);
    expect(readsDuring(200_000, 300_000)).toEqual([expect.stringMatching(/^later 70ms.*1 steps$/)]);
    const cheap = gate.start('wanted', 0, opened)!;
    advance(5);
    expect(readsDuring(clock - 5, clock)).toHaveLength(1);
    gate.send(cheap);
    expect(readsDuring(clock - 5, clock)).toEqual([]);
  });
});

describe('ReadSpanGate', () => {
  it('sends only reads of a frame or more, and so many a minute', () => {
    const { gate, sent, opened } = setUp();
    const read = (ms: number) => {
      const span = new ReadSpan('storagemutated', 0, opened);
      span.ms.build = ms;
      gate.send(span, clock);
    };
    read(READ_SPAN_MIN_MS - 1);
    expect(sent).toHaveLength(0);
    for (let i = 0; i < READ_SPANS_PER_MINUTE + 5; i++) read(READ_SPAN_MIN_MS);
    expect(sent).toHaveLength(READ_SPANS_PER_MINUTE);
    advance(60_000);
    read(50);
    expect(sent).toHaveLength(READ_SPANS_PER_MINUTE + 1);
  });

  it('never lets a failing sink fail the read', () => {
    const { opened } = setUp();
    const gate = new ReadSpanGate(() => {
      throw new Error('exporter gone');
    });
    const span = new ReadSpan('boot', 0, opened);
    span.ms.build = 30;
    expect(() => gate.send(span)).not.toThrow();
  });

  it('makes no span while telemetry is off', () => {
    const { opened } = setUp();
    const gate = new ReadSpanGate();
    expect(gate.start('boot', 0, opened)).toBeNull();
    const spans: unknown[] = [];
    setSpanSink((name, start, attributes) => spans.push({ name, start, attributes }));
    const span = gate.start('boot', 0, opened)!;
    span.ms.build = 30;
    gate.send(span);
    expect(spans).toEqual([
      expect.objectContaining({
        name: 'data read',
        start: performance.timeOrigin + 1000,
        attributes: expect.objectContaining({ 'ensydo.read.reason': 'boot' }),
      }),
    ]);
  });
});
