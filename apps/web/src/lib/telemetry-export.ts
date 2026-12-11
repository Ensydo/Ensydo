/**
 * The web app's OTLP/HTTP exporters (./telemetry-otel), in place of OpenTelemetry's own: those
 * retry a refused export up to 5 times within 10 s, in every tab on its own, so a browser with
 * several tabs starting at once (an update, a restored session) answered the server's 429 with
 * bursts of up to 113 requests a minute (C1nOEEAz).
 *
 * Here an export is sent once and dropped if it fails (it's telemetry). A failure (429, 5xx, no
 * network, refused) pauses every exporter of the browser, all tabs, through localStorage: for
 * the server's Retry-After, at least BASE_PAUSE_MS, doubling with each failure in a row up to
 * MAX_PAUSE_MS. While paused, exports are dropped without a request. Each exporter sends one
 * request at a time: the next waits for its answer (and the pause it may bring); more than
 * MAX_WAITING waiting are dropped.
 */

import { ExportResultCode, type ExportResult } from '@opentelemetry/core';
import { JsonMetricsSerializer, JsonTraceSerializer } from '@opentelemetry/otlp-transformer';
import type { ResourceMetrics } from '@opentelemetry/sdk-metrics';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';

const { SUCCESS, FAILED } = ExportResultCode;

export const PAUSE_KEY = 'ensydo:telemetry-pause';
export const BASE_PAUSE_MS = 30_000;
export const MAX_PAUSE_MS = 15 * 60_000;
const MAX_WAITING = 2;
/** Browsers allow 64 KiB of keepalive bodies in flight in all */
const MAX_KEEPALIVE_BYTES = 60 * 1024;
const TIMEOUT_MS = 10_000;

/** The browser's telemetry pause, shared by its tabs */
export interface Pause {
  /** Until when nothing is sent (epoch ms; 0 for no pause) */
  until(now: number): number;
  /** One more failure in a row; `retryAfterMs`: the server's wish */
  failed(now: number, retryAfterMs?: number): void;
  succeeded(): void;
}

interface Stored {
  until: number;
  strikes: number;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The pause in `storage` (localStorage: all tabs share it); in memory if there's none */
export function sharedPause(storage: Storage | undefined = safeLocalStorage()): Pause {
  let memory: Stored = { until: 0, strikes: 0 };
  const read = (): Stored => {
    if (!storage) return memory;
    try {
      const v = JSON.parse(storage.getItem(PAUSE_KEY) ?? 'null') as Partial<Stored> | null;
      return {
        until: typeof v?.until === 'number' ? v.until : 0,
        strikes: typeof v?.strikes === 'number' ? v.strikes : 0,
      };
    } catch {
      return memory;
    }
  };
  const write = (s: Stored) => {
    memory = s;
    try {
      if (s.strikes === 0) storage?.removeItem(PAUSE_KEY);
      else storage?.setItem(PAUSE_KEY, JSON.stringify(s));
    } catch {
      // Storage full or gone: this tab still pauses (memory).
    }
  };
  return {
    until(now) {
      const s = read();
      // A clock set back mustn't pause for longer than the longest pause.
      return s.until > now + MAX_PAUSE_MS ? 0 : Math.max(s.until, memory.until);
    },
    failed(now, retryAfterMs) {
      const s = read();
      const backoff = Math.min(BASE_PAUSE_MS * 2 ** s.strikes, MAX_PAUSE_MS);
      const wait = Math.min(Math.max(backoff, retryAfterMs ?? 0), MAX_PAUSE_MS);
      write({ until: Math.max(s.until, now + wait), strikes: s.strikes + 1 });
    },
    succeeded() {
      if (read().strikes || memory.strikes) write({ until: 0, strikes: 0 });
    },
  };
}

function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** Retry-After as ms: seconds or an HTTP date */
export function retryAfterMs(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(at - now, 0);
}

export interface ExporterOptions<T> {
  url: string;
  headers: () => Promise<Record<string, string>> | Record<string, string>;
  serialize: (items: T) => Uint8Array | undefined;
  pause?: Pause;
  /** Defaults to the page's fetch before any instrumentation wrapped it (no spans of exports) */
  fetch?: typeof fetch;
  now?: () => number;
  /** Whether the page is being left: send with keepalive, so the request outlives it */
  leaving?: () => boolean;
}

let keepaliveBytes = 0;

/** The page's own fetch: FetchInstrumentation keeps it as `__original` */
function pageFetch(): typeof fetch {
  const f = globalThis.fetch as typeof fetch & { __original?: typeof fetch };
  return typeof f.__original === 'function' ? f.__original : f;
}

/** An exporter for spans (SpanExporter) or metrics (PushMetricExporter): `serialize` decides */
export class PausingExporter<T> {
  /** The exports queued or out, in order: each starts when the one before has its answer */
  private queue: Promise<void> = Promise.resolve();
  private queued = 0;
  private stopped = false;
  private readonly pause: Pause;
  private readonly now: () => number;

  constructor(private readonly o: ExporterOptions<T>) {
    this.pause = o.pause ?? sharedPause();
    this.now = o.now ?? Date.now;
  }

  private paused() {
    return this.pause.until(this.now()) > this.now();
  }

  export(items: T, done: (result: ExportResult) => void): void {
    const refuse = (why: string) => done({ code: FAILED, error: new Error(why) });
    if (this.stopped) return refuse('telemetry stopped');
    if (this.paused()) return refuse('telemetry paused');
    if (this.queued > MAX_WAITING) return refuse('telemetry busy');
    let body: Uint8Array | undefined;
    try {
      body = this.o.serialize(items);
    } catch (err) {
      return refuse(`telemetry not serializable: ${String(err)}`);
    }
    if (!body?.byteLength) return refuse('nothing to send');
    const bytes = body;
    this.queued++;
    this.queue = this.queue.then(async () => {
      try {
        // The export before may have brought a pause (here or in another tab).
        if (this.paused()) refuse('telemetry paused');
        else done(await this.send(bytes));
      } catch {
        // `done` threw: the SDK's, nothing to do here; the queue goes on.
      } finally {
        this.queued--;
      }
    });
  }

  private async send(body: Uint8Array): Promise<ExportResult> {
    const keepalive =
      (this.o.leaving?.() ?? false) && keepaliveBytes + body.byteLength <= MAX_KEEPALIVE_BYTES;
    if (keepalive) keepaliveBytes += body.byteLength;
    try {
      const url = new URL(this.o.url, globalThis.location?.href);
      const res = await (this.o.fetch ?? pageFetch())(url.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(await this.o.headers()) },
        body: body as BodyInit,
        keepalive,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        this.pause.succeeded();
        return { code: SUCCESS };
      }
      this.pause.failed(this.now(), retryAfterMs(res.headers.get('retry-after'), this.now()));
      return { code: FAILED, error: new Error(`telemetry refused: ${res.status}`) };
    } catch (err) {
      this.pause.failed(this.now());
      return { code: FAILED, error: err instanceof Error ? err : new Error(String(err)) };
    } finally {
      if (keepalive) keepaliveBytes -= body.byteLength;
    }
  }

  async forceFlush(): Promise<void> {
    await this.queue;
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    await this.forceFlush();
  }
}

type Common = Omit<ExporterOptions<never>, 'serialize'>;

/** The spans' exporter (OTLP/JSON), for a BatchSpanProcessor */
export const traceExporter = (o: Common) =>
  new PausingExporter<ReadableSpan[]>({
    ...o,
    serialize: (spans) => JsonTraceSerializer.serializeRequest(spans),
  });

/** The metrics' exporter (OTLP/JSON, cumulative), for a PeriodicExportingMetricReader */
export const metricExporter = (o: Common) =>
  new PausingExporter<ResourceMetrics>({
    ...o,
    serialize: (metrics) => JsonMetricsSerializer.serializeRequest(metrics),
  });
