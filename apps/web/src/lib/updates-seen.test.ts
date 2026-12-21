import { formatHlc, type HistoryEvent, type LocalRecord } from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOOK_MS, Look, eventSeen, lookedMarks, seenSnapshot } from './updates-seen';

const LIST = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-000000000100';
const MIN = 60_000;
const T0 = Date.parse('2026-10-27T08:00:00Z');
const hlc = (wall: number) => formatHlc({ wall, counter: 0, device: 'aa' });

function rec(id: string, payload: unknown, seq: number, spaceId = LIST): LocalRecord {
  return {
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload: payload as LocalRecord['payload'],
    seq,
    dirty: false,
    rev: 0,
  } as LocalRecord;
}
const lookedRec = (seq: number, at: number) =>
  rec('looked-1', { type: 'looked', schema: 1, t: hlc(at), fields: { space: LIST, seq } }, 9, 'me');
const ev = (at: number): HistoryEvent => ({
  key: `e${at}`,
  at,
  by: 'ann',
  list: LIST,
  item: TASK,
  kind: 'created',
});

describe('For you: seen or new', () => {
  it('an event whose record is at or before the mark is seen', () => {
    const records = [rec(TASK, null, 5), lookedRec(5, T0)];
    const s = seenSnapshot(records, new Map([[LIST, 5]]));
    expect(eventSeen(ev(T0 + MIN), s)).toBe(true);
  });

  it('a record changed after the mark: its older events stay seen, the new one is new', () => {
    const records = [rec(TASK, null, 8), lookedRec(5, T0)];
    const s = seenSnapshot(records, new Map([[LIST, 5]]));
    expect(eventSeen(ev(T0 - 10 * MIN), s)).toBe(true);
    expect(eventSeen(ev(T0 + 10 * MIN), s)).toBe(false);
  });

  it('nothing seen yet: everything is new', () => {
    const s = seenSnapshot([rec(TASK, null, 3)], new Map());
    expect(eventSeen(ev(T0), s)).toBe(false);
  });

  it('the mark’s field stamp counts over the record’s', () => {
    const p = { type: 'looked', schema: 1, t: hlc(T0 - 60 * MIN), ts: { seq: hlc(T0) } };
    const records = [
      rec(TASK, null, 8),
      rec('looked-1', { ...p, fields: { space: LIST, seq: 5 } }, 9),
    ];
    const s = seenSnapshot(records, new Map([[LIST, 5]]));
    expect(eventSeen(ev(T0 - MIN), s)).toBe(true);
  });
});

describe('For you: looked marks', () => {
  it('seen marks (the app used elsewhere) don’t make news old here: only looked ones do', () => {
    const seen = { type: 'seen', schema: 1, t: hlc(T0), fields: { space: LIST, seq: 5 } };
    const s = seenSnapshot([rec(TASK, null, 5), rec('seen-1', seen, 9, 'me')], new Map());
    expect(eventSeen(ev(T0 - MIN), s)).toBe(false);
  });

  it('cover the spaces of what New shows, at this device’s positions; no others', () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    const byId = new Map([[TASK, rec(TASK, null, 5)]]);
    const gone = { ...ev(T0), key: 'g', item: 'gone', list: OTHER };
    expect(lookedMarks([ev(T0), gone], byId, { [LIST]: 12, [OTHER]: 3, x: 9 })).toEqual({
      [LIST]: 12,
      [OTHER]: 3,
    });
    expect(lookedMarks([], byId, { [LIST]: 12 })).toEqual({});
  });
});

describe('For you: when New counts as looked at', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('not when it opens: after a few seconds in view', () => {
    const look = vi.fn();
    const l = new Look(look);
    l.show();
    expect(look).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LOOK_MS - 1);
    expect(look).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(look).toHaveBeenCalledTimes(1);
    // Staying on it doesn't look again (a screen nobody watches), leaving does.
    vi.advanceTimersByTime(10 * LOOK_MS);
    expect(look).toHaveBeenCalledTimes(1);
    l.hide();
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('or when it’s left before that, once', () => {
    const look = vi.fn();
    const l = new Look(look);
    l.show();
    vi.advanceTimersByTime(500);
    l.hide();
    l.hide();
    expect(look).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LOOK_MS);
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('hidden and shown again: the delay starts over', () => {
    const look = vi.fn();
    const l = new Look(look);
    l.show();
    l.hide();
    l.show();
    l.show();
    vi.advanceTimersByTime(LOOK_MS - 1);
    expect(look).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(look).toHaveBeenCalledTimes(2);
  });
});
