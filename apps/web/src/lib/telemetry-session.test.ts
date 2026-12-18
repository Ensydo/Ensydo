import type { Tracer } from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopWindowMessage } from './native/desktop';
import { HIDDEN_WORTH_MS, SAMPLE_EVERY_MS, traceSession } from './telemetry-session';

function tracer() {
  const spans: {
    name: string;
    start: number;
    end?: number;
    attributes: Record<string, unknown>;
  }[] = [];
  const t = {
    startSpan: (name: string, o: { startTime: number; attributes: Record<string, unknown> }) => {
      const span = { name, start: o.startTime, attributes: o.attributes } as (typeof spans)[number];
      spans.push(span);
      return { end: (at: number) => (span.end = at) };
    },
  } as unknown as Tracer;
  return { t, spans };
}

let listeners: Map<string, () => void>;
const doc = {
  hidden: false,
  addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
  removeEventListener: (type: string) => listeners.delete(type),
  getElementsByTagName: () => ({ length: 3500 }),
  querySelectorAll: () => ({ length: 120 }),
  querySelector: () => ({}),
};

const zero = () => ({ pages: 0, empty: 0, records: 0, applyMs: 0, applyMaxMs: 0 });

beforeEach(() => {
  vi.useFakeTimers();
  listeners = new Map();
  doc.hidden = false;
  vi.stubGlobal('document', doc);
  vi.stubGlobal('location', { pathname: '/l/abc' });
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('page sample (HZ2LTWiP)', () => {
  it("every 10 minutes: the page's size, the heap, what sync pulled and the frames timed, then zeroed", async () => {
    vi.stubGlobal('performance', {
      ...performance,
      now: () => Date.now(),
      timeOrigin: 0,
      memory: {
        usedJSHeapSize: 80 << 20,
        totalJSHeapSize: 100 << 20,
        jsHeapSizeLimit: 4096 * 1048576,
      },
    });
    const { t, spans } = tracer();
    const engine = { pulled: zero() };
    const gaps = { frames: 300, over50: 4, over100: 1 };
    const s = traceSession(t, { engine: () => engine, gaps, desktop: null });
    Object.assign(engine.pulled, {
      pages: 6,
      empty: 5,
      records: 12,
      applyMs: 40.4,
      applyMaxMs: 31.6,
    });
    // In the background for 2 minutes of the 10
    vi.advanceTimersByTime(60_000);
    doc.hidden = true;
    listeners.get('visibilitychange')!();
    vi.advanceTimersByTime(120_000);
    doc.hidden = false;
    listeners.get('visibilitychange')!();
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS - 180_000 + 1);

    expect(spans).toHaveLength(1);
    expect(spans[0]!.name).toBe('page sample');
    expect(spans[0]!.end! - spans[0]!.start).toBeGreaterThanOrEqual(SAMPLE_EVERY_MS);
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.sample.hidden_ms': 120_000,
      'ensydo.page.elements': 3500,
      'ensydo.page.rows': 120,
      'ensydo.page.board': true,
      'ensydo.memory.heap_used_mb': 80,
      'ensydo.memory.heap_total_mb': 100,
      'ensydo.memory.heap_limit_mb': 4096,
      'ensydo.sync.pulls': 6,
      'ensydo.sync.pulls_empty': 5,
      'ensydo.sync.records': 12,
      'ensydo.frames.timed': 300,
      'ensydo.frames.over_50ms': 4,
      'ensydo.frames.over_100ms': 1,
      'url.path': '/l/:id',
    });
    // Out of sight meanwhile: a merge frozen there would count the freeze, so no times.
    expect(spans[0]!.attributes).not.toHaveProperty('ensydo.sync.apply_ms');
    expect(spans[0]!.attributes).not.toHaveProperty('ensydo.sync.apply_max_ms');
    // Each sample counts its own 10 minutes.
    expect(engine.pulled).toEqual(zero());
    expect(gaps).toEqual({ frames: 0, over50: 0, over100: 0 });
    Object.assign(engine.pulled, { applyMs: 40.4, applyMaxMs: 31.6 });
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS);
    expect(spans[1]!.attributes).toMatchObject({
      'ensydo.sync.pulls': 0,
      'ensydo.sync.apply_ms': 40,
      'ensydo.sync.apply_max_ms': 32,
    });
    expect(spans[1]!.attributes['ensydo.frames.timed']).toBeUndefined();
    expect(spans[1]!.attributes['ensydo.sample.hidden_ms']).toBe(0);

    s.stop();
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS);
    expect(spans).toHaveLength(2);
    expect(listeners.size).toBe(0);
  });

  it("counts sync only from its start: pulls before telemetry was on are not this sample's", async () => {
    vi.stubGlobal('performance', { ...performance, now: () => Date.now(), timeOrigin: 0 });
    const { t, spans } = tracer();
    const engine = {
      pulled: { pages: 900, empty: 880, records: 40, applyMs: 300, applyMaxMs: 90 },
    };
    const s = traceSession(t, {
      engine: () => engine,
      gaps: { frames: 0, over50: 0, over100: 0 },
      desktop: null,
    });
    engine.pulled.pages++;
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS + 1);
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.sync.pulls': 1,
      'ensydo.sync.records': 0,
    });
    s.stop();
  });

  it('leaves the heap out where the browser has no performance.memory (Safari, Firefox)', async () => {
    vi.stubGlobal('performance', { ...performance, now: () => Date.now(), timeOrigin: 0 });
    const { t, spans } = tracer();
    const s = traceSession(t, {
      engine: () => null,
      gaps: { frames: 0, over50: 0, over100: 0 },
      desktop: null,
    });
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS + 1);
    expect(Object.keys(spans[0]!.attributes).filter((k) => /memory|sync|frames/.test(k))).toEqual(
      [],
    );
    s.stop();
  });
});

describe('the desktop window (HZ2LTWiP)', () => {
  it("says the window's state, and the CPU of a time out of sight worth sending", async () => {
    vi.stubGlobal('performance', { ...performance, now: () => Date.now(), timeOrigin: 0 });
    const { t, spans } = tracer();
    let tell: ((m: DesktopWindowMessage) => void) | null = null;
    const unlisten = vi.fn();
    const s = traceSession(t, {
      engine: () => null,
      gaps: { frames: 0, over50: 0, over100: 0 },
      desktop: {
        windowState: async () => ({ shown: true, focused: true, minimized: false }),
        onWindowState: (cb) => {
          tell = cb;
          return unlisten;
        },
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.window()).toEqual({
      'ensydo.window.shown': true,
      'ensydo.window.focused': true,
      'ensydo.window.minimized': false,
    });
    const shown = { shown: true, focused: true, minimized: false };
    // Out of sight for a moment only: not sent
    tell!({ state: shown, hidden: { ms: HIDDEN_WORTH_MS - 1, cpuMs: 10, cpu: { tab: 10 } } });
    tell!({ state: { ...shown, focused: false }, hidden: undefined });
    expect(s.window()['ensydo.window.focused']).toBe(false);
    tell!({
      state: shown,
      hidden: { ms: 3_600_000, cpuMs: 72_000, cpu: { tab: 60_000, gpu: 9_000, browser: 3_000 } },
    });
    expect(spans.map((x) => [x.name, x.end! - x.start])).toEqual([['desktop hidden', 3_600_000]]);
    expect(spans[0]!.attributes).toEqual({
      'ensydo.hidden.ms': 3_600_000,
      'ensydo.hidden.cpu_ms': 72_000,
      'ensydo.hidden.cpu_percent': 2,
      'ensydo.hidden.cpu_tab_ms': 60_000,
      'ensydo.hidden.cpu_gpu_ms': 9_000,
      'ensydo.hidden.cpu_browser_ms': 3_000,
    });
    // The page sample carries the window's state.
    await vi.advanceTimersByTimeAsync(SAMPLE_EVERY_MS + 1);
    expect(spans[1]!.attributes).toMatchObject({ 'ensydo.window.shown': true });
    s.stop();
    expect(unlisten).toHaveBeenCalledOnce();
  });
});
