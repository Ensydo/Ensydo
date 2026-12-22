import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prepared: unknown[] = [];
vi.mock('@ensydo/kernel', () => ({ prepareSearch: (t: unknown) => prepared.push(t) }));
const { inIdlePieces, prepareSearchIdle } = await import('./search-warm');

// Idle callbacks run when the test says the page is idle (with `left` ms in the idle period);
// frames when it draws one.
let idles: ((d: { timeRemaining(): number }) => void)[] = [];
let frames: (() => void)[] = [];
const idleMoment = (left = 50) => {
  const start = now;
  for (const f of idles.splice(0)) f({ timeRemaining: () => Math.max(0, left - (now - start)) });
};
const draw = () => {
  for (const f of frames.splice(0)) f();
};
// The page's input listeners.
const listeners = new Map<string, Set<() => void>>();
const input = (type: string) => {
  for (const fn of listeners.get(type) ?? []) fn();
};
const listening = () => [...listeners.values()].some((s) => s.size > 0);
let pending = false;
// A clock each item moves on by 1 ms: SLICE_MS (4) lets 4 items through per piece.
let now = 0;
const each = vi.fn((_item: number) => (now += 1));
const items = (n: number) => Array.from({ length: n }, (_, i) => i);

beforeEach(() => {
  idles = [];
  frames = [];
  listeners.clear();
  prepared.length = 0;
  now = 0;
  pending = false;
  each.mockReset();
  each.mockImplementation(() => (now += 1));
  vi.stubGlobal('requestIdleCallback', (f: (typeof idles)[number]) => idles.push(f));
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('addEventListener', (type: string, fn: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  });
  vi.stubGlobal('removeEventListener', (type: string, fn: () => void) =>
    listeners.get(type)?.delete(fn),
  );
  vi.stubGlobal('window', { requestIdleCallback });
  vi.stubGlobal('navigator', { scheduling: { isInputPending: () => pending } });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('inIdlePieces (xFxHrKkQ)', () => {
  it('goes through every item, a piece of at most 4 ms per idle moment, then lets go', () => {
    inIdlePieces(items(10), each);
    idleMoment(1000);
    expect(each).toHaveBeenCalledTimes(4);
    idleMoment(1000);
    expect(each).toHaveBeenCalledTimes(8);
    idleMoment(1000);
    expect(each.mock.calls.map(([i]) => i)).toEqual(items(10));
    expect(idles).toEqual([]);
    expect(listening()).toBe(false);
  });

  it('keeps within the idle moment: one item at least, then no more past its end', () => {
    inIdlePieces(items(10), each);
    idleMoment(2); // 2 ms left
    expect(each).toHaveBeenCalledTimes(2);
    idleMoment(0);
    expect(each).toHaveBeenCalledTimes(3);
  });

  // (The nightly's scale check: at 20 000 tasks, pieces ran between a key and its first frame.)
  it('runs no piece between an input and its first frame', async () => {
    // (Each look at the clock is 1 ms on: any piece stops after a few tasks.)
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 1));
    prepareSearchIdle(Array.from({ length: 40 }, (_, id) => ({ id })) as never);
    idleMoment(1000);
    const first = prepared.length;
    expect(first).toBeGreaterThan(0);
    // A key, and an idle moment before its frame.
    input('keydown');
    idleMoment(1000);
    expect(prepared.length, 'nothing in the key’s window').toBe(first);
    // The key's frame is drawn: the next idle moment goes on.
    draw();
    idleMoment(1000);
    expect(prepared.length).toBeGreaterThan(first);
  });

  // (The nightly's scale check of a check-off: pieces ran while its tick showed, zQK6zDIE.)
  it('with `quiet`, goes on only once there was no input for that long', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      inIdlePieces(items(10), each, undefined, 1500);
      idleMoment(1000);
      expect(each).toHaveBeenCalledTimes(4);
      input('pointerdown');
      idleMoment(1000);
      // The frames the tap shows, idle between them.
      for (let i = 0; i < 40; i++) {
        draw();
        idleMoment(10);
        vi.advanceTimersByTime(16);
      }
      expect(each, 'nothing while the tap plays').toHaveBeenCalledTimes(4);
      // Another tap meanwhile: from that one.
      input('pointerdown');
      vi.advanceTimersByTime(1000);
      idleMoment(1000);
      expect(each, 'nothing after the second tap').toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(1500);
      idleMoment(1000);
      expect(each).toHaveBeenCalledTimes(8);
      idleMoment(1000);
      expect(each).toHaveBeenCalledTimes(10);
      // Cancelled while it waits: never again.
      const cancel = inIdlePieces(items(10), each, undefined, 1500);
      input('keydown');
      idleMoment(1000);
      cancel();
      vi.advanceTimersByTime(5000);
      idleMoment(1000);
      expect(each).toHaveBeenCalledTimes(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops a piece as soon as an input waits', () => {
    each.mockImplementation(() => {
      now += 1;
      if (each.mock.calls.length === 2) pending = true;
      return now;
    });
    inIdlePieces(items(10), each);
    idleMoment(1000);
    expect(each).toHaveBeenCalledTimes(2);
  });

  it('builds the list in a piece of its own, once, not when called', () => {
    const list = vi.fn(() => items(6));
    inIdlePieces(list, each);
    expect(list).not.toHaveBeenCalled();
    idleMoment(1000);
    expect(list).toHaveBeenCalledTimes(1);
    expect(each).not.toHaveBeenCalled();
    idleMoment(1000);
    idleMoment(1000);
    expect(list).toHaveBeenCalledTimes(1);
    expect(each).toHaveBeenCalledTimes(6);
  });

  it('stops once it is no longer wanted, or cancelled, and lets go of the inputs', () => {
    let wanted = true;
    inIdlePieces(items(10), each, () => wanted);
    idleMoment(1000);
    wanted = false;
    idleMoment(1000);
    expect(each).toHaveBeenCalledTimes(4);
    expect(listening()).toBe(false);

    each.mockClear();
    const cancel = inIdlePieces(items(10), each);
    cancel();
    idleMoment(1000);
    expect(each).not.toHaveBeenCalled();
    expect(listening()).toBe(false);
  });

  it('copes with nothing to do', () => {
    inIdlePieces([], each);
    idleMoment(1000);
    expect(each).not.toHaveBeenCalled();
    expect(listening()).toBe(false);
  });
});

describe('prepareSearchIdle', () => {
  it('a later call takes over from an earlier one', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => 0); // everything in one piece
    prepareSearchIdle([{ id: 'old' }] as never);
    idleMoment(1000);
    prepareSearchIdle([{ id: 'new' }] as never);
    idleMoment(1000);
    idleMoment(1000);
    expect(prepared).toEqual([{ id: 'old' }, { id: 'new' }]);
    prepared.length = 0;
    prepareSearchIdle(() => [{ id: 'a' }, { id: 'b' }] as never);
    prepareSearchIdle([{ id: 'c' }] as never);
    idleMoment(1000);
    idleMoment(1000);
    expect(prepared).toEqual([{ id: 'c' }]);
    expect(listening()).toBe(false);
  });
});
