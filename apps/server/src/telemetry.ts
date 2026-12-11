import { format } from 'node:util';
import { httpInstrumentationMiddleware } from '@hono/otel';
import {
  context,
  diag,
  DiagLogLevel,
  logs,
  metrics,
  propagation,
  SeverityNumber,
  SpanKind,
  trace,
  type Attributes,
  type Context,
  type MeterProvider as ApiMeterProvider,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HostMetrics } from '@opentelemetry/host-metrics';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchLogRecordProcessor,
  LoggerProvider,
  type LogRecordProcessor,
  type ReadWriteLogRecord,
} from '@opentelemetry/sdk-logs';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type Span,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { redact, redactIds, telemetryPath, URL_ATTRIBUTES } from '@ensydo/core/redact';
import type { MiddlewareHandler } from 'hono';
import type { TelemetryConfig } from './config';
import type { ChangeFeed } from './events';

/**
 * OpenTelemetry over OTLP/HTTP. Clients' telemetry is forwarded as it is (`forward`), so the
 * collector's token never reaches a browser. Users who opted out (`identify`) leave no spans, logs
 * or metrics, not even of what their requests cause later (wakes). URLs are sent without their
 * query (one-time login codes), tag names or IDs, logs without emails or IDs: never anything a user
 * typed (https://app.ensydo.com/t/5QemksMo), and nothing that says who is in which list, or was
 * (HS7FANsw: spans carry `user.id`).
 */
export interface Telemetry {
  config: TelemetryConfig;
  middleware: MiddlewareHandler;
  /** Marks the current request as this user's: tagged with their ID, or dropped if they opted out. */
  identify(user: { id: string; telemetry: boolean | null }): void;
  /** Drops the current request if this user opted out, without tagging it with their ID. */
  honourOptOut(user: { telemetry: boolean | null }): void;
  /** Whether a user wants telemetry (their choice, or the instance's default). */
  wants(user: { telemetry: boolean | null }): boolean;
  /**
   * Sends a client's OTLP request on to the signal's endpoint; returns its status (204 when that
   * signal has no endpoint: dropped).
   */
  forward(signal: Signal, body: string, contentType: string): Promise<number>;
  shutdown(): Promise<void>;
}

export const SIGNALS = ['traces', 'logs', 'metrics'] as const;
export type Signal = (typeof SIGNALS)[number];

/**
 * What the processors know of each trace that has spans running in this process: its requests
 * (SERVER spans) still running, whether an opted-out request is in it, and the spans and logs that
 * ended during its requests. Those are held until the last request ends, because a request only
 * learns whose it is after its first spans (the session lookup's query) have ended. Several
 * requests can share a client's trace, so one request ending mustn't let the others' spans through.
 * The trace is forgotten once none of its spans run here any more.
 */
interface TraceState {
  open: number;
  requests: Set<string>;
  optedOut: boolean;
  held: (() => void)[];
}
const traces = new Map<string, TraceState>();
/**
 * Opted-out requests' spans and every span started under one, however late it starts: a trailing
 * wake goes out 30 s after the request that caused it (wake.ts) and must not be sent either
 * (lGVHyj6d, user: "users without diagnostics never send spans or data, period").
 */
const optedOutSpans = new WeakSet<object>();

/** Marks a request's span as an opted-out user's: nothing it causes reaches the collector. */
export function markOptedOut(span: object | undefined) {
  if (!span) return;
  optedOutSpans.add(span);
  const state = traces.get((span as ReadableSpan).spanContext().traceId);
  if (state) state.optedOut = true;
}

/** Whether what runs in this context comes from an opted-out request. */
function optedOutIn(context: Context | undefined): boolean {
  const span = context && trace.getSpan(context);
  if (!span) return false;
  return optedOutSpans.has(span) || traces.get(span.spanContext().traceId)?.optedOut === true;
}

/**
 * Drops spans of opted-out requests and everything they cause; strips queries, tag names and IDs
 * from URLs (core's `telemetryPath` on its `URL_ATTRIBUTES`: `@hono/otel` sets `url.full`, with the
 * IDs in it, and `http.route`, the route's pattern as in the span's name,
 * `/api/spaces/:id/members`) and redacts exceptions.
 */
export class FilteringSpanProcessor implements SpanProcessor {
  constructor(private inner: SpanProcessor) {}
  onStart(span: Span, parent: Context) {
    const { traceId, spanId } = span.spanContext();
    let state = traces.get(traceId);
    if (!state)
      traces.set(traceId, (state = { open: 0, requests: new Set(), optedOut: false, held: [] }));
    state.open++;
    if (span.kind === SpanKind.SERVER) state.requests.add(spanId);
    if (state.optedOut || optedOutIn(parent)) {
      optedOutSpans.add(span);
      state.optedOut = true;
    }
    this.inner.onStart(span, parent);
  }
  onEnd(span: ReadableSpan) {
    const { traceId, spanId } = span.spanContext();
    const state = traces.get(traceId);
    if (!state) return; // Not started through this processor.
    state.open--;
    if (span.kind === SpanKind.SERVER) state.requests.delete(spanId);
    if (!state.optedOut && !optedOutSpans.has(span)) {
      scrub(span);
      state.held.push(() => this.inner.onEnd(span));
    }
    if (state.requests.size === 0) {
      const held = state.held;
      state.held = [];
      if (!state.optedOut) for (const send of held) send();
    }
    if (state.open === 0) traces.delete(traceId);
  }
  forceFlush() {
    return this.inner.forceFlush();
  }
  shutdown() {
    return this.inner.shutdown();
  }
}

/** Takes IDs out of a span's URLs and redacts its exceptions (the objects are still writable). */
function scrub(span: ReadableSpan) {
  const attributes = span.attributes as Attributes | undefined;
  for (const key of attributes ? URL_ATTRIBUTES : []) {
    const value = attributes![key];
    if (typeof value === 'string') attributes![key] = telemetryPath(value);
  }
  for (const event of span.events ?? []) {
    const attributes = event.attributes as Attributes | undefined;
    if (!attributes) continue;
    for (const key of ['exception.message', 'exception.stacktrace']) {
      const value = attributes[key];
      if (typeof value === 'string') attributes[key] = redact(value);
    }
  }
}

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * Metrics recorded inside an opted-out request are left out (`@hono/otel`'s request durations).
 * Only for meters whose instruments record inside the request's context.
 */
export function withoutOptedOut(provider: ApiMeterProvider): ApiMeterProvider {
  const quiet = <T extends object>(instrument: T): T =>
    new Proxy(instrument, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;
        if ((key !== 'add' && key !== 'record') || typeof value !== 'function') return value;
        return (amount: number, attributes?: Attributes, ctx: Context = context.active()) => {
          if (!optedOutIn(ctx)) (value as AnyFunction).call(target, amount, attributes, ctx);
        };
      },
    });
  return {
    getMeter(...args) {
      const meter = provider.getMeter(...args);
      return new Proxy(meter, {
        get(target, key) {
          const value = Reflect.get(target, key) as unknown;
          if (typeof value !== 'function') return value;
          if (
            typeof key === 'string' &&
            key.startsWith('create') &&
            !key.startsWith('createObservable')
          )
            return (...a: unknown[]) => quiet((value as AnyFunction).apply(target, a) as object);
          return (value as AnyFunction).bind(target);
        },
      });
    },
  };
}

/** Emails in a log line: the server knows members' emails (mail errors name the recipient). */
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;

/**
 * Drops logs written during opted-out requests and by what they cause, and takes emails and IDs
 * (core's `redactIds`) out of the others: an error's details can name a list and a user together
 * (Postgres: `Key (space_id, user_id)=(…)`). A log written during a request waits for the request
 * to end, as its spans do: the request may turn out to be an opted-out user's.
 */
export class FilteringLogProcessor implements LogRecordProcessor {
  constructor(private inner: LogRecordProcessor) {}
  onEmit(record: ReadWriteLogRecord, context?: Context) {
    const traceId = record.spanContext?.traceId;
    const state = traceId ? traces.get(traceId) : undefined;
    if (state?.optedOut || optedOutIn(context)) return;
    // Now: the record can't be changed once every processor has seen it.
    if (typeof record.body === 'string')
      record.setBody(redactIds(record.body.replace(EMAIL, '<email>')));
    if (state?.requests.size) state.held.push(() => this.inner.onEmit(record, context));
    else this.inner.onEmit(record, context);
  }
  forceFlush() {
    return this.inner.forceFlush();
  }
  shutdown() {
    return this.inner.shutdown();
  }
}

const CONSOLE_LEVELS = [
  ['debug', SeverityNumber.DEBUG, 'DEBUG'],
  ['log', SeverityNumber.INFO, 'INFO'],
  ['info', SeverityNumber.INFO, 'INFO'],
  ['warn', SeverityNumber.WARN, 'WARN'],
  ['error', SeverityNumber.ERROR, 'ERROR'],
] as const;

/** One startup line: which signals go where (host only: paths and tokens stay out of the log). */
export function describeTelemetry(config: TelemetryConfig): string {
  const parts = SIGNALS.map((signal) => {
    const url = config.endpoints[signal];
    return `${signal}=${url ? new URL(url).host : 'off'}`;
  });
  return `telemetry on (${config.serviceName}): ${parts.join(', ')}`;
}

/**
 * Open event streams as a gauge, `ensydo.sync.streams`, with `kind=app|view` (apps and read-only
 * list links). Counts only, no user or session in it. Returns what it needs to be stopped.
 */
export function observeSyncStreams(feed: ChangeFeed, provider: ApiMeterProvider = metrics) {
  const gauge = provider.getMeter('ensydo').createObservableGauge('ensydo.sync.streams', {
    description: 'Open sync event streams in this process',
    unit: '{stream}',
  });
  const callback = (result: { observe(value: number, attributes: Attributes): void }) => {
    const { app, view } = feed.streamCounts();
    result.observe(app, { kind: 'app' });
    result.observe(view, { kind: 'view' });
  };
  gauge.addCallback(callback);
  return () => gauge.removeCallback(callback);
}

export function startTelemetry(config: TelemetryConfig, version: string): Telemetry {
  // Export failures (a wrong URL or token) go to stdout only, never into the log pipeline: that
  // would try to export its own failure again.
  // The console methods are bound now, before they also feed the log pipeline (below).
  const warn = console.warn.bind(console);
  const error = console.error.bind(console);
  const say =
    (write: typeof warn) =>
    (message: string, ...args: unknown[]) =>
      write(`otel: ${message}`, ...args);
  const noop = () => {};
  diag.setLogger(
    { error: say(error), warn: say(warn), info: noop, debug: noop, verbose: noop },
    DiagLogLevel.WARN,
  );
  console.log(describeTelemetry(config));
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: config.serviceName,
    [ATTR_SERVICE_VERSION]: version,
  });
  // A signal without an endpoint isn't exported (config.ts, otlpEndpointsOf).
  const exporter = (url: string) => ({ url, headers: config.headers });
  const { traces, logs: logsUrl, metrics: metricsUrl } = config.endpoints;

  const tracerProvider = new TracerProvider({
    resource,
    spanProcessors: traces
      ? [
          new FilteringSpanProcessor(
            new BatchSpanProcessor({ exporter: new OTLPTraceExporter(exporter(traces)) }),
          ),
        ]
      : [],
  });
  // What NodeTracerProvider's register() did before SDK 3: the provider, request context across
  // awaits (spans nest, the opt-out filters find their request) and W3C trace headers.
  trace.setGlobalTracerProvider(tracerProvider);
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
    }),
  );

  const loggerProvider = new LoggerProvider({
    resource,
    processors: logsUrl
      ? [
          new FilteringLogProcessor(
            new BatchLogRecordProcessor({ exporter: new OTLPLogExporter(exporter(logsUrl)) }),
          ),
        ]
      : [],
  });
  logs.setGlobalLoggerProvider(loggerProvider);

  const meterProvider = new MeterProvider({
    resource,
    readers: metricsUrl
      ? [
          new PeriodicExportingMetricReader({
            exporter: new OTLPMetricExporter(exporter(metricsUrl)),
            exportIntervalMillis: 60_000,
          }),
        ]
      : [],
  });
  metrics.setGlobalMeterProvider(meterProvider);
  // Not `system.network`: systeminformation reads it with `execSync('ip route')` on every collect,
  // which blocks the event loop while the host holds its network lock (a Docker network being
  // created took 14 s on a CI runner and timed out a test, 8uyFfnWE).
  new HostMetrics({
    meterProvider,
    name: config.serviceName,
    metricGroups: ['system.cpu', 'system.memory', 'process.cpu', 'process.memory'],
  }).start();

  // The console stays as it is (docker logs) and also goes out as logs, inside the request's trace.
  const logger = logs.getLogger('console');
  for (const [method, severityNumber, severityText] of CONSOLE_LEVELS) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      try {
        logger.emit({ severityNumber, severityText, body: format(...args) });
      } catch {
        // Telemetry must never break logging.
      }
    };
  }

  const wants = (user: { telemetry: boolean | null }) => user.telemetry ?? config.defaultOn;

  return {
    config,
    middleware: httpInstrumentationMiddleware({
      serviceName: config.serviceName,
      serviceVersion: version,
      captureRequestHeaders: ['user-agent'],
      // Its durations are recorded in the request's context, so opted-out ones can be left out;
      // the count of running requests goes up before anyone knows whose a request is.
      meterProvider: withoutOptedOut(meterProvider),
      captureActiveRequests: false,
    }),
    wants,
    identify(user) {
      const span = trace.getActiveSpan();
      if (!span) return;
      if (wants(user)) span.setAttribute('user.id', user.id);
      else markOptedOut(span);
    },
    honourOptOut(user) {
      if (!wants(user)) markOptedOut(trace.getActiveSpan());
    },
    async forward(signal, body, contentType) {
      const url = config.endpoints[signal];
      // Nowhere to send it: dropped, as the server's own (the client needn't retry).
      if (!url) return 204;
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...config.headers, 'content-type': contentType },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      return res.status;
    },
    async shutdown() {
      await Promise.allSettled([
        tracerProvider.shutdown(),
        loggerProvider.shutdown(),
        meterProvider.shutdown(),
      ]);
    },
  };
}
