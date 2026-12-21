import type { Attributes, Tracer } from '@opentelemetry/api';
import type { PullStats } from '@ensydo/kernel';
import { telemetryPath } from '@ensydo/kernel/redact';
import type { DesktopBridge, DesktopWindowMessage } from './native/desktop';
import type { FrameGaps } from './telemetry-frames';
import { hiddenSince } from './visibility';

/**
 * What a long-open page is like over time (HZ2LTWiP; loaded with telemetry-otel.ts, only when
 * telemetry is on): every SAMPLE_EVERY_MS one `page sample` span over that time, with how big the
 * page and the JS heap are (boards sit at ~3,500 elements: growth shows), what sync pulled and what
 * storing it took, the frames timed after input where there are no Long Animation Frames
 * (telemetry-frames.ts), and in the desktop app its window's state. The desktop app also says how
 * much CPU it used while its window was out of sight: a `desktop hidden` span. Counts, sizes and
 * times only. Queries: docs/performance.md.
 */

export const SAMPLE_EVERY_MS = 10 * 60_000;
/** A time out of sight shorter than this isn't sent (ms) */
export const HIDDEN_WORTH_MS = 60_000;

export interface SessionSources {
  /** The sync engine now, if there is one (its counts are read and zeroed) */
  engine: () => { pulled: PullStats } | null;
  /** Counted by telemetry-frames.ts (read and zeroed) */
  gaps: FrameGaps;
  /** The desktop app's bridge (native/desktop.ts), null elsewhere */
  desktop: Pick<DesktopBridge, 'windowState' | 'onWindowState'> | null;
}

/** Chromium's `performance.memory` (also the Android WebView and Electron) */
type Memory = { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };

const mb = (bytes: number) => Math.round(bytes / 1048576);

const whenIdle = (fn: () => void) =>
  typeof requestIdleCallback === 'function'
    ? requestIdleCallback(fn, { timeout: 5000 })
    : setTimeout(fn, 0);

export function traceSession(
  tracer: Tracer,
  sources: SessionSources,
): { window: () => Attributes; stop: () => void } {
  const at = (ms: number) => performance.timeOrigin + ms;
  let stopped = false;
  let windowAttributes: Attributes = {};
  const zeroPulled = (p: PullStats | undefined) =>
    p && Object.assign(p, { pages: 0, empty: 0, records: 0, applyMs: 0, applyMaxMs: 0 });
  // Counted since the engine was made: the first sample covers only its own 10 minutes (telemetry
  // turned on later, or started again).
  zeroPulled(sources.engine()?.pulled);

  // How long the page was in the background, this sample's time
  let from = performance.now();
  let hiddenMs = 0;
  let hiddenAt: number | null = document.hidden ? from : null;
  const visibility = () => {
    const now = performance.now();
    if (document.hidden) hiddenAt ??= now;
    else if (hiddenAt !== null) {
      hiddenMs += now - hiddenAt;
      hiddenAt = null;
    }
  };
  document.addEventListener('visibilitychange', visibility);

  function sample() {
    if (stopped) return;
    const now = performance.now();
    if (hiddenAt !== null) {
      hiddenMs += now - hiddenAt;
      hiddenAt = now;
    }
    const attributes: Attributes = {
      'ensydo.sample.page_minutes': Math.round(now / 60_000),
      'ensydo.sample.hidden_ms': Math.round(hiddenMs),
      'ensydo.page.hidden': document.hidden,
      'ensydo.page.elements': document.getElementsByTagName('*').length,
      'ensydo.page.rows': document.querySelectorAll('main [data-task-id]').length,
      'ensydo.page.board': !!document.querySelector('main [data-testid=board]'),
      'url.path': telemetryPath(location.pathname),
      ...windowAttributes,
    };
    const memory = (performance as { memory?: Memory }).memory;
    if (memory?.jsHeapSizeLimit) {
      attributes['ensydo.memory.heap_used_mb'] = mb(memory.usedJSHeapSize);
      attributes['ensydo.memory.heap_total_mb'] = mb(memory.totalJSHeapSize);
      attributes['ensydo.memory.heap_limit_mb'] = mb(memory.jsHeapSizeLimit);
    }
    const p = sources.engine()?.pulled;
    if (p) {
      attributes['ensydo.sync.pulls'] = p.pages;
      attributes['ensydo.sync.pulls_empty'] = p.empty;
      attributes['ensydo.sync.records'] = p.records;
      // Out of sight or frozen meanwhile: a merge the system froze counts the freeze (up to
      // 860 s on Android phones), so no times then, only counts.
      if (!hiddenMs && hiddenAt === null && !hiddenSince(from)) {
        attributes['ensydo.sync.apply_ms'] = Math.round(p.applyMs);
        attributes['ensydo.sync.apply_max_ms'] = Math.round(p.applyMaxMs);
      }
      zeroPulled(p);
    }
    const g = sources.gaps;
    if (g.frames) {
      attributes['ensydo.frames.timed'] = g.frames;
      attributes['ensydo.frames.over_50ms'] = g.over50;
      attributes['ensydo.frames.over_100ms'] = g.over100;
      Object.assign(g, { frames: 0, over50: 0, over100: 0 });
    }
    tracer.startSpan('page sample', { startTime: at(from), attributes }).end(at(now));
    from = now;
    hiddenMs = 0;
  }
  const timer = setInterval(() => whenIdle(sample), SAMPLE_EVERY_MS);

  // The desktop app's window
  const desktop = sources.desktop;
  const setWindow = (s: DesktopWindowMessage['state']) => {
    windowAttributes = {
      'ensydo.window.shown': s.shown,
      'ensydo.window.focused': s.focused,
      'ensydo.window.minimized': s.minimized,
    };
  };
  const unlisten = desktop?.onWindowState?.((message) => {
    if (stopped) return;
    setWindow(message.state);
    const h = message.hidden;
    if (!h || h.ms < HIDDEN_WORTH_MS) return;
    const end = Date.now();
    tracer
      .startSpan('desktop hidden', {
        startTime: end - h.ms,
        attributes: {
          'ensydo.hidden.ms': Math.round(h.ms),
          'ensydo.hidden.cpu_ms': Math.round(h.cpuMs),
          // Of one core, on average
          'ensydo.hidden.cpu_percent': Math.round((h.cpuMs / h.ms) * 1000) / 10,
          ...Object.fromEntries(
            Object.entries(h.cpu).map(([kind, ms]) => [
              `ensydo.hidden.cpu_${kind}_ms`,
              Math.round(ms),
            ]),
          ),
        },
      })
      .end(end);
  });
  void desktop
    ?.windowState?.()
    .then((s) => {
      // (A change that came meanwhile is newer.)
      if (s && !stopped && !Object.keys(windowAttributes).length) setWindow(s);
    })
    .catch(() => {});

  return {
    window: () => windowAttributes,
    stop() {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      unlisten?.();
    },
  };
}
