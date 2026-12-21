import { version } from '$app/env';
import { context, metrics, propagation, trace, type Meter, type Tracer } from '@opentelemetry/api';
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { DocumentLoadInstrumentation } from '@opentelemetry/instrumentation-document-load';
import { FetchInstrumentation } from '@opentelemetry/instrumentation-fetch';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, StackContextManager, TracerProvider } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { telemetryPath } from '@ensydo/kernel/redact';
import { randomUuid } from '@ensydo/kernel/uuid';
import { onFCP, onINP, onLCP, onTTFB, type Metric } from 'web-vitals';
import { onCLS, type CLSMetricWithAttribution } from 'web-vitals/attribution';
import { app } from './app.svelte';
import { desktop } from './native/desktop';
import { appPlatform, isBundled, serverUrl, token } from './native/platform';
import { traceFrames, type FrameGaps } from './telemetry-frames';
import { traceSession } from './telemetry-session';
import { traceInteractions } from './telemetry-interactions';
import { flipsNear, shiftAttributes, shiftSources, shiftTarget } from './telemetry-shift';
import { metricExporter, sharedPause, traceExporter } from './telemetry-export';
import { ScrubbingSpanProcessor, UNTRACED_URLS } from './telemetry-scrub';
import { native } from './native/bridge';
import { VAULT_MEASURE, type StartTimes } from './native/vault-timing';
import { firstShown, hiddenSince } from './visibility';
import { START_MARKS, startSpan, startVersion } from './telemetry-start';
import { buildRelease } from './telemetry-release';

/** The OpenTelemetry SDK, loaded by ./telemetry only when telemetry is on. */
export interface Running {
  stop(): Promise<void>;
  /** One finished span of the app's own (./telemetry's `traceSpan`) */
  span(name: string, start: number, attributes: Record<string, number | string | boolean>): void;
}

/** A page's CLS from which its largest shift is sent as a span ('good' ends at 0.1) */
const CLS_WORTH_A_LOOK = 0.05;

/**
 * One "app start" span per page load, from the navigation to the first screen with tasks painted,
 * with the start's steps as events (telemetry-start's startSpan); and its length as a histogram,
 * for starts all in the foreground. Only for starts that opened without asking anything (no login
 * or unlock screen in between). Once per page load: a page coming back (from the background,
 * bfcache) isn't a start.
 */
/** startVersion of this page load */
let newVersion: boolean | null | undefined;
/** This page load's start went out: telemetry started again (diagnostics off and on, another
 * login) finds the same buffered marks, and isn't a start */
let startSent = false;

function traceStart(tracer: Tracer, meter: Meter): () => void {
  const histogram = meter.createHistogram('app.start.painted', { unit: 'ms' });
  // Once per page load (telemetry may be started again, after a login), before painted: another
  // tab of a newer build may start meanwhile.
  if (newVersion === undefined) newVersion = startVersion(version, localStorage);
  if (startSent) return () => {};
  const observer = new PerformanceObserver((list) => {
    const painted = list.getEntriesByName('ensydo:painted')[0] as PerformanceMark | undefined;
    if (!painted) return;
    observer.disconnect();
    // The Android app's native start, asked only now: no plugin call on the start's path. Not
    // waited for long: the start goes out without it.
    const late = new Promise<null>((ok) => setTimeout(() => ok(null), 2000));
    void Promise.race([native.startTimes(), late]).then((times) => sendStart(painted, times));
  });
  // Stopped meanwhile (diagnostics off, a login): this one sends nothing, a new one may.
  let stopped = false;
  const sendStart = (painted: PerformanceMark, times: StartTimes | null) => {
    if (stopped || startSent) return;
    const marks = START_MARKS.flatMap(
      (name) => performance.getEntriesByName(name, 'mark') as PerformanceMark[],
    );
    const start = startSpan(marks, painted, {
      nav: performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined,
      hidden: hiddenSince(0),
      shown: firstShown(),
      newVersion: newVersion ?? null,
      sw: !!navigator.serviceWorker?.controller,
      vault: performance.getEntriesByName(VAULT_MEASURE, 'measure'),
      launch: times ? { times, timeOrigin: performance.timeOrigin } : undefined,
    });
    if (!start) return;
    startSent = true;
    const at = (ms: number) => performance.timeOrigin + ms;
    const span = tracer.startSpan('app start', {
      startTime: at(0),
      attributes: start.attributes,
    });
    for (const e of start.events) span.addEvent(e.name, at(e.at));
    span.end(at(start.end));
    // How fast the app starts: in the foreground only.
    if (start.foreground)
      histogram.record(start.end, {
        'ensydo.platform': appPlatform(),
      });
  };
  observer.observe({ type: 'mark', buffered: true });
  return () => {
    stopped = true;
    observer.disconnect();
  };
}

/** This page load's release (asked once: telemetry may start again, after a login) */
let release: Promise<string | undefined> | undefined;

export function start(userId: string): Running {
  const base = `${serverUrl()}/api/telemetry/v1`;
  // In the app, the server is another origin and wants the session's Bearer token. One pause for
  // both signals and all tabs: a refused export stops them all for a while (./telemetry-export).
  const pause = sharedPause();
  const options = (signal: string) => ({
    url: `${base}/${signal}`,
    headers: (): Record<string, string> => {
      const t = token();
      return t ? { authorization: `Bearer ${t}` } : {};
    },
    pause,
    leaving: () => document.visibilityState === 'hidden',
  });
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: 'ensydo-web',
    // The build's time (SvelteKit's version), and the release it's from: baked in (Android,
    // desktop), or the server's once it answers on the web (the exports wait; ./telemetry-release).
    [ATTR_SERVICE_VERSION]: version,
    'ensydo.release': __APP_TAG__ || (isBundled ? undefined : (release ??= buildRelease(version))),
    'session.id': randomUuid(),
    'user.id': userId,
    'ensydo.platform': appPlatform(),
    'user_agent.original': navigator.userAgent,
    // What the device has to draw with (deviceMemory: Chromium only, rounded)
    'device.cpu_cores': navigator.hardwareConcurrency,
    'device.memory_gb': (navigator as { deviceMemory?: number }).deviceMemory,
    'device.pixel_ratio': devicePixelRatio,
    'device.screen': `${screen.width}x${screen.height}`,
    'browser.brave': 'brave' in navigator,
  });

  const tracerProvider = new TracerProvider({
    resource,
    spanProcessors: [
      new ScrubbingSpanProcessor(
        new BatchSpanProcessor({
          exporter: traceExporter(options('traces')),
          // Fewer, bigger exports: a start's spans in one or two.
          scheduledDelayMillis: 10_000,
        }),
        [...new Set([location.origin, new URL(serverUrl() || location.origin).origin])],
      ),
    ],
  });
  // What WebTracerProvider's register() did before SDK 3 (stop() undoes all three).
  trace.setGlobalTracerProvider(tracerProvider);
  context.setGlobalContextManager(new StackContextManager().enable());
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
    }),
  );

  const meterProvider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: metricExporter(options('metrics')),
        exportIntervalMillis: 60_000,
      }),
    ],
  });
  metrics.setGlobalMeterProvider(meterProvider);

  const api = serverUrl() || location.origin;
  const unregister = registerInstrumentations({
    tracerProvider,
    meterProvider,
    instrumentations: [
      new DocumentLoadInstrumentation(),
      new FetchInstrumentation({
        // The app's traces continue on the server.
        propagateTraceHeaderCorsUrls: [
          new RegExp(`^${api.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/api/`),
        ],
        ignoreUrls: UNTRACED_URLS,
        clearTimingResources: true,
      }),
    ],
  });

  // Core Web Vitals, as one histogram per metric (ms; CLS without a unit).
  const meter = meterProvider.getMeter('ensydo-web');
  const vitals = new Map<string, ReturnType<typeof meter.createHistogram>>();
  const record = (metric: Metric) => {
    let histogram = vitals.get(metric.name);
    if (!histogram) {
      histogram = meter.createHistogram(`web_vitals.${metric.name.toLowerCase()}`, {
        unit: metric.name === 'CLS' ? '1' : 'ms',
      });
      vitals.set(metric.name, histogram);
    }
    histogram.record(metric.value, {
      'web_vitals.rating': metric.rating,
      'url.path': telemetryPath(location.pathname),
      'ensydo.page.phone': !matchMedia('(min-width: 768px)').matches,
    });
  };
  // Layout shifts worth fixing: what moved most, when and how much, as a span of their own.
  const tracer = tracerProvider.getTracer('ensydo-web');
  onCLS(
    (metric: CLSMetricWithAttribution) => {
      record(metric);
      const a = metric.attribution;
      if (metric.value < CLS_WORTH_A_LOOK || a.largestShiftTime === undefined) return;
      const at = performance.timeOrigin + a.largestShiftTime;
      tracer
        .startSpan('layout shift', {
          startTime: at,
          attributes: {
            'web_vitals.cls': Math.round(metric.value * 1000) / 1000,
            'web_vitals.rating': metric.rating,
            'ensydo.shift.target': a.largestShiftTarget ?? '',
            'ensydo.shift.value': Math.round((a.largestShiftValue ?? 0) * 1000) / 1000,
            'ensydo.shift.at_ms': Math.round(a.largestShiftTime),
            'ensydo.shift.load_state': a.loadState ?? '',
            ...shiftAttributes(a.largestShiftEntry?.sources, a.largestShiftSource),
            // Every source, so what pushed the largest one shows too (q5y6n5wj).
            'ensydo.shift.moved': JSON.stringify(shiftSources(a.largestShiftEntry?.sources)),
            // Rows whose details moved beside their title or below it around then, and why
            // (SPtWxS4Y: one row's went up beside it at an Android start's first paint).
            'ensydo.shift.details': JSON.stringify(flipsNear(a.largestShiftTime)),
            'ensydo.page.phone': !matchMedia('(min-width: 768px)').matches,
            'ensydo.page.viewport': `${innerWidth}x${innerHeight}`,
            'url.path': telemetryPath(location.pathname),
          },
        })
        .end(at);
    },
    { generateTarget: shiftTarget },
  );
  onFCP(record);
  onINP(record);
  onLCP(record);
  onTTFB(record);

  const stopStart = traceStart(tracerProvider.getTracer('ensydo-web'), meter);
  const gaps: FrameGaps = { frames: 0, over50: 0, over100: 0 };
  const session = traceSession(tracer, { engine: () => app.engine, gaps, desktop });
  // Interactions, scrolls and drags too (telemetry-interactions.ts), sharing its long frames
  const stopFrames = traceFrames(tracer, {
    page: session.window,
    gaps,
    alongside: (frames) => traceInteractions(tracer, frames),
  });

  // Leaving the page: send what's waiting (fetch keepalive).
  const flush = () => {
    if (document.visibilityState !== 'hidden') return;
    void Promise.allSettled([tracerProvider.forceFlush(), meterProvider.forceFlush()]);
  };
  document.addEventListener('visibilitychange', flush);

  return {
    span(name, start, attributes) {
      tracer.startSpan(name, { startTime: start, attributes }).end();
    },
    async stop() {
      document.removeEventListener('visibilitychange', flush);
      stopStart();
      stopFrames();
      session.stop();
      unregister();
      await Promise.allSettled([tracerProvider.shutdown(), meterProvider.shutdown()]);
      metrics.disable();
      trace.disable();
      propagation.disable();
      context.disable();
    },
  };
}
