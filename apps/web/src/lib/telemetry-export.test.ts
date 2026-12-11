import { resourceFromAttributes } from '@opentelemetry/resources';
import type { ResourceMetrics } from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_PAUSE_MS,
  MAX_PAUSE_MS,
  metricExporter,
  PAUSE_KEY,
  retryAfterMs,
  traceExporter,
} from './telemetry-export';

/** A few finished spans, as a BatchSpanProcessor hands them to its exporter */
function spans(n = 3): ReadableSpan[] {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
  });
  const tracer = provider.getTracer('test');
  for (let i = 0; i < n; i++) tracer.startSpan(`span ${i}`).end();
  return memory.getFinishedSpans();
}

const metrics = (): ResourceMetrics => ({
  resource: resourceFromAttributes({ 'service.name': 'ensydo-web' }),
  scopeMetrics: [],
});

/** localStorage, shared by the "tabs" (exporters) of one test */
function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    items,
  };
}

/**
 * The server: answers with `answer` (a status, or a function of the request's number), counts
 * requests and 429s.
 */
function server(answer: number | ((n: number) => number), retryAfter?: string) {
  const s = { requests: 0, refused: 0 };
  const fetch = vi.fn(async () => {
    const status = typeof answer === 'number' ? answer : answer(s.requests);
    s.requests++;
    if (status === 429) s.refused++;
    return new Response(status === 204 ? null : '', {
      status,
      headers: status === 429 && retryAfter ? { 'retry-after': retryAfter } : {},
    });
  });
  vi.stubGlobal('fetch', fetch);
  return s;
}

const URL_ = 'https://app.ensydo.test/api/telemetry/v1';
const tab = () => traceExporter({ url: `${URL_}/traces`, headers: () => ({}) });

/** One export, run to its end: any retries it schedules included */
async function exportOnce(exporter: ReturnType<typeof tab>, items = spans()) {
  let result: { code: number } | undefined;
  exporter.export(items, (r) => (result = r));
  await vi.advanceTimersByTimeAsync(20_000);
  return result;
}

describe('telemetry exporter (C1nOEEAz)', () => {
  let store: ReturnType<typeof storage>;
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-16T22:42:20Z') });
    store = storage();
    vi.stubGlobal('localStorage', store);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends a span batch once and reports success', async () => {
    const s = server(204);
    expect((await exportOnce(tab()))?.code).toBe(0);
    expect(s.requests).toBe(1);
  });

  it('answers a 429 with one request, not a retry loop, and drops the batch', async () => {
    const s = server(429);
    expect((await exportOnce(tab()))?.code).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.requests).toBe(1);
  });

  it('sends nothing while paused, then again once Retry-After has passed', async () => {
    const s = server((n) => (n === 0 ? 429 : 204), '120');
    const exporter = tab();
    await exportOnce(exporter);
    // 20 s in (exportOnce), then every 20 s up to 100 s: all dropped without a request.
    for (let i = 0; i < 4; i++) expect((await exportOnce(exporter))?.code).toBe(1);
    expect(s.requests).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await exportOnce(exporter))?.code).toBe(0);
    expect(s.requests).toBe(2);
  });

  it('backs off longer after each failure in a row, up to a cap, and resets on success', async () => {
    let status = 503;
    const s = server(() => status);
    const exporter = tab();
    const pauses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = s.requests;
      const at = Date.now();
      exporter.export(spans(), () => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(s.requests).toBe(before + 1);
      const until = JSON.parse(store.getItem(PAUSE_KEY)!).until as number;
      pauses.push(until - at);
      await vi.advanceTimersByTimeAsync(until - Date.now());
    }
    expect(pauses.slice(0, 3)).toEqual([BASE_PAUSE_MS, 2 * BASE_PAUSE_MS, 4 * BASE_PAUSE_MS]);
    for (let i = 1; i < pauses.length; i++)
      expect(pauses[i]).toBeGreaterThanOrEqual(pauses[i - 1]!);
    expect(Math.max(...pauses)).toBe(MAX_PAUSE_MS);
    status = 204;
    exporter.export(spans(), () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getItem(PAUSE_KEY)).toBeNull();
    status = 503;
    exporter.export(spans(), () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(store.getItem(PAUSE_KEY)!).until - Date.now()).toBe(BASE_PAUSE_MS);
  });

  it('a 429 in one tab pauses the other tabs and the metrics too', async () => {
    const s = server(429, '60');
    await exportOnce(tab());
    expect(s.requests).toBe(1);
    await exportOnce(tab());
    const m = metricExporter({ url: `${URL_}/metrics`, headers: () => ({}) });
    let code: number | undefined;
    m.export(metrics(), (r) => (code = r.code));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(code).toBe(1);
    expect(s.requests).toBe(1);
  });

  it('many tabs starting at once over a server budget: the server sees a bounded burst', async () => {
    // 9 tabs, each exporting a batch every 2 s for a minute, against the
    // server's 60 a minute; past it every request is refused.
    const s = server((n) => (n < 60 ? 204 : 429));
    const tabs = Array.from({ length: 9 }, tab);
    for (let round = 0; round < 30; round++) {
      for (const t of tabs) t.export(spans(1), () => {});
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect(s.requests).toBeLessThanOrEqual(60 + tabs.length);
    expect(s.refused).toBeLessThanOrEqual(tabs.length);
  });

  it('a reload storm of 6 tabs answered with 429 makes at most one request per tab', async () => {
    const s = server(429);
    const tabs = Array.from({ length: 6 }, tab);
    for (let batch = 0; batch < 3; batch++) for (const t of tabs) t.export(spans(), () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.requests).toBeLessThanOrEqual(6);
  });

  it('sends with keepalive only while the page is being left', async () => {
    const s = server(204);
    let leaving = false;
    const exporter = traceExporter({
      url: `${URL_}/traces`,
      headers: () => ({}),
      leaving: () => leaving,
    });
    await exportOnce(exporter);
    leaving = true;
    await exportOnce(exporter);
    const calls = vi.mocked(fetch).mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([, init]) => init.keepalive)).toEqual([false, true]);
    expect(s.requests).toBe(2);
  });

  it('reads Retry-After as seconds or a date', () => {
    const now = Date.parse('2026-11-16T22:42:20Z');
    expect(retryAfterMs('30', now)).toBe(30_000);
    expect(retryAfterMs('Mon, 16 Nov 2026 22:43:20 GMT', now)).toBe(60_000);
    expect(retryAfterMs('soon', now)).toBeUndefined();
    expect(retryAfterMs(null, now)).toBeUndefined();
  });
});
