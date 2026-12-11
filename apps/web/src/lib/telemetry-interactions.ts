import type { Attributes, Tracer } from '@opentelemetry/api';
import { setLabelSink } from './telemetry-span';
import {
  longFrameAttributes,
  MAX_FRAME_MS,
  percentile,
  THROTTLED_MEDIAN_MS,
  whenIdle,
  where,
  type FrameContext,
  type Moment,
} from './telemetry-frames';
import { hiddenSince } from './visibility';

/**
 * How long the user waited for what they did (LRngvoPK), loaded with telemetry-otel.ts, only when
 * telemetry is on:
 *
 * - `interaction <action>`: one span per tap, click or key press whose next frame came
 *   INTERACTION_MS or more after it (Event Timing: Chromium, the Android WebView, Electron), with
 *   its input delay, our handlers' time and the time to the frame that showed it, named by the app
 *   action that ran (telemetry-span.ts; else the event's type).
 * - `scroll <where>` and `drag <name>`: the frames while a list scrolls or something is dragged,
 *   with those over 50 and 100 ms and, for a scroll, how far it went and how many rows came into
 *   view and were built meanwhile.
 *
 * Each with the long frames meanwhile (which script, how much forced layout) and the page's
 * attributes, like the motions' (telemetry-frames.ts). Counts, times and names only: never what
 * was typed or which key, never content. Queries: docs/performance.md.
 */

/** Interactions whose next frame came this long after them are reported (ms) */
export const INTERACTION_MS = 40;
/**
 * Event Timing's lowest threshold: an interaction's other entries (a quick pointerdown before a
 * slow click) come too, so the handler that labelled it is found among them (ms)
 */
const OBSERVED_MS = 16;
/** At most this many `interaction` spans a minute */
const INTERACTIONS_PER_MINUTE = 30;
/** At most this many `scroll`/`drag` spans a minute */
const GESTURES_PER_MINUTE = 12;
/** A scroll ends when no scroll event came for this long (ms) */
export const SCROLL_IDLE_MS = 150;
/** A scroll or drag running longer is cut off here (the long frames are kept ~10 s) */
export const MAX_GESTURE_MS = 8000;
/** Frames this long are counted: a stutter anyone sees, at any refresh rate (ms) */
const HITCHES_MS = [50, 100] as const;
/** The input a scroll followed, if it came this shortly before (ms) */
const INPUT_MS = 1000;

/** An Event Timing entry (lib.dom lacks interactionId in older versions) */
type EventEntry = PerformanceEntry & {
  processingStart: number;
  processingEnd: number;
  interactionId?: number;
  target?: Node | null;
};

type Gesture = {
  kind: 'scroll' | 'drag';
  name: string;
  start: number;
  /** The last scroll event (a scroll ends SCROLL_IDLE_MS after it) */
  last: number;
  frames: number[];
  ended: boolean;
  /** What the user did just before: wheel, touch, key or pointer ('' none: the app scrolled) */
  input: string;
  scroller?: Element;
  top?: number;
  rows?: number;
};

const ROWS = '[data-task-id]';

/** One interaction's attributes, from its Event Timing entries (all of one interactionId) */
export function interactionAttributes(entries: EventEntry[], action: string | undefined) {
  let longest = entries[0]!;
  for (const e of entries) if (e.duration > longest.duration) longest = e;
  const target = entries.find((e) => e.target)?.target;
  return {
    'ensydo.interaction.action': action ?? '',
    'ensydo.interaction.event': longest.name,
    'ensydo.interaction.target': target instanceof Element ? where(target) : '',
    'ensydo.interaction.duration_ms': Math.round(longest.duration),
    'ensydo.interaction.input_delay_ms': Math.round(longest.processingStart - longest.startTime),
    'ensydo.interaction.processing_ms': Math.round(longest.processingEnd - longest.processingStart),
    'ensydo.interaction.presentation_ms': Math.round(
      longest.startTime + longest.duration - longest.processingEnd,
    ),
    'ensydo.interaction.events': entries.length,
  } satisfies Attributes;
}

/** A scroll's or drag's frame attributes, or null for frames not worth sending */
export function gestureFrames(frames: number[]): Attributes | null {
  const intervals: number[] = [];
  for (let i = 1; i < frames.length; i++) intervals.push(frames[i]! - frames[i - 1]!);
  if (!intervals.length || intervals.some((i) => i > MAX_FRAME_MS)) return null;
  const sorted = [...intervals].sort((a, b) => a - b);
  // A window the system throttles (xa2buxQK), not the app
  if (percentile(sorted, 0.5) > THROTTLED_MEDIAN_MS) return null;
  return {
    'ensydo.gesture.frames': intervals.length,
    'ensydo.gesture.frame_p50_ms': Math.round(percentile(sorted, 0.5) * 10) / 10,
    'ensydo.gesture.frame_p95_ms': Math.round(percentile(sorted, 0.95) * 10) / 10,
    'ensydo.gesture.frame_max_ms': Math.round(sorted[sorted.length - 1]!),
    ...Object.fromEntries(
      HITCHES_MS.map((ms) => [
        `ensydo.gesture.frames_over_${ms}ms`,
        intervals.filter((i) => i > ms).length,
      ]),
    ),
  };
}

export function traceInteractions(tracer: Tracer, context: FrameContext): () => void {
  const at = (ms: number) => performance.timeOrigin + ms;
  let stopped = false;
  /** The actions labelled lately (telemetry-span.ts) */
  const labels: { name: string; at: number }[] = [];
  let lastInput = { type: '', at: -Infinity };
  let scroll: Gesture | null = null;
  let drag: Gesture | null = null;
  const interactionSpans: number[] = [];
  const gestureSpans: number[] = [];

  const allowed = (sent: number[], perMinute: number) => {
    const now = performance.now();
    const recent = sent.filter((t) => now - t < 60_000);
    sent.length = 0;
    sent.push(...recent);
    if (recent.length >= perMinute) return false;
    sent.push(now);
    return true;
  };

  function begin(kind: Gesture['kind'], name: string): Gesture {
    const now = performance.now();
    const g: Gesture = {
      kind,
      name,
      start: now,
      last: now,
      frames: [],
      ended: false,
      input: now - lastInput.at < INPUT_MS ? lastInput.type : '',
    };
    const frame = (t: number) => {
      if (stopped) return;
      // Hidden meanwhile: no frames to report
      if (document.hidden) return end(g);
      g.frames.push(t);
      if (g.kind === 'scroll' && t - g.last > SCROLL_IDLE_MS) g.ended = true;
      const capped = t - g.start >= MAX_GESTURE_MS;
      if (!g.ended && !capped) return void requestAnimationFrame(frame);
      end(g, capped);
    };
    requestAnimationFrame(frame);
    return g;
  }

  function end(g: Gesture, capped = false) {
    if (g.kind === 'scroll' && scroll === g) scroll = null;
    if (g.kind === 'drag' && drag === g) drag = null;
    if (document.hidden) return;
    const m = context.moment();
    // The long frames' entries come a moment after the frames.
    setTimeout(() => whenIdle(() => reportGesture(g, capped, m)), 200);
  }

  function reportGesture(g: Gesture, capped: boolean, m: Moment) {
    if (stopped || hiddenSince(g.start)) return;
    // A scroll: up to the first frame after its last scroll event (not the wait for its end)
    const upTo = g.kind === 'scroll' ? g.frames.findIndex((f) => f > g.last) : -1;
    if (upTo >= 0) g.frames = g.frames.slice(0, upTo + 1);
    const frames = gestureFrames(g.frames);
    if (!frames || !allowed(gestureSpans, GESTURES_PER_MINUTE)) return;
    const endAt = g.frames[g.frames.length - 1]!;
    const attributes: Attributes = {
      'ensydo.gesture.kind': g.kind,
      'ensydo.gesture.name': g.name,
      'ensydo.gesture.input': g.input,
      ...frames,
      ...(capped ? { 'ensydo.gesture.capped': true } : {}),
      ...(g.scroller ? scrolled(g) : {}),
      ...longFrameAttributes(context.longFrames(g.start, endAt), 'ensydo.gesture.long_frames'),
      ...context.page(m),
    };
    tracer.startSpan(`${g.kind} ${g.name}`, { startTime: at(g.start), attributes }).end(at(endAt));
  }

  /** How far a scroll went, and the rows that came into view and were built meanwhile (idle) */
  function scrolled(g: Gesture): Attributes {
    const el = g.scroller!;
    // (Another scroll began meanwhile: where it is now isn't where this one ended.)
    if (!el.isConnected || (scroll && scroll !== g)) return {};
    const distance = Math.abs(el.scrollTop - g.top!);
    const rows = el.querySelectorAll(ROWS);
    const row = rows[0]?.getBoundingClientRect().height;
    return {
      'ensydo.scroll.distance_px': Math.round(distance),
      ...(row
        ? {
            'ensydo.scroll.rows_into_view': Math.round(distance / row),
            'ensydo.scroll.rows_built': Math.max(0, rows.length - g.rows!),
          }
        : {}),
    };
  }

  const label = (name: string) => {
    labels.push({ name, at: performance.now() });
    if (labels.length > 20) labels.shift();
  };
  setLabelSink((name, on) => {
    if (on === undefined) return label(name);
    if (drag) drag.ended = true;
    if (on) drag = begin('drag', name);
    // The drop (or cancel) is an interaction of its own, even after a drag cut off
    else label(name);
  });

  const inputs: [string, string][] = [
    ['wheel', 'wheel'],
    ['touchmove', 'touch'],
    ['keydown', 'key'],
    ['pointerdown', 'pointer'],
  ];
  const input = (event: Event) => {
    lastInput = {
      type: inputs.find(([t]) => t === event.type)?.[1] ?? '',
      at: performance.now(),
    };
  };
  const options = { capture: true, passive: true };
  for (const [type] of inputs) addEventListener(type, input, options);

  const scrolledBy = (event: Event) => {
    // (dnd-kit scrolling during a drag: part of the drag's episode)
    if (stopped || document.hidden || drag) return;
    if (scroll) {
      scroll.last = performance.now();
      return;
    }
    const target = event.target;
    const el = target instanceof Element ? target : document.scrollingElement;
    if (!el) return;
    scroll = begin('scroll', target instanceof Element ? where(el) : 'page');
    scroll.scroller = el;
    // (Read where the scroll begins: the scroll event runs before the frame's layout anyway.)
    scroll.top = el.scrollTop;
    scroll.rows = el.querySelectorAll(ROWS).length;
  };
  document.addEventListener('scroll', scrolledBy, options);

  // Event Timing: the entries of one interaction (pointerdown, pointerup, click) come together,
  // after the frame that showed it.
  let observer: PerformanceObserver | undefined;
  if (PerformanceObserver.supportedEntryTypes?.includes('event')) {
    const pending = new Map<number, EventEntry[]>();
    let flushAt: Moment | null = null;
    const flush = () => {
      const m = flushAt!;
      flushAt = null;
      const all = [...pending.values()];
      pending.clear();
      if (stopped) return;
      const page = context.page(m);
      for (const entries of all) reportInteraction(entries, page);
    };
    observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as EventEntry[]) {
        // (0: not a tap, click or key press, e.g. a pointermove)
        if (!e.interactionId) continue;
        const group = pending.get(e.interactionId);
        if (group) group.push(e);
        else pending.set(e.interactionId, [e]);
      }
      if (pending.size && !flushAt) {
        flushAt = context.moment();
        // (The long frames' entries come a moment after.)
        setTimeout(() => whenIdle(flush), 200);
      }
    });
    observer.observe({
      type: 'event',
      buffered: false,
      durationThreshold: OBSERVED_MS,
    } as PerformanceObserverInit);
  }

  function reportInteraction(entries: EventEntry[], page: Attributes) {
    const longest = entries.reduce((a, b) => (b.duration > a.duration ? b : a));
    if (longest.duration < INTERACTION_MS) return;
    // The span: the longest entry, from its input to the frame that showed it (not a press held)
    const start = longest.startTime;
    const shown = start + longest.duration;
    if (longest.duration > MAX_FRAME_MS || hiddenSince(start)) return;
    if (!allowed(interactionSpans, INTERACTIONS_PER_MINUTE)) return;
    const action = actionOf(entries)?.name;
    const attributes: Attributes = {
      ...interactionAttributes(entries, action),
      ...longFrameAttributes(context.longFrames(start, shown), 'ensydo.interaction.long_frames'),
      ...page,
    };
    tracer
      .startSpan(`interaction ${action ?? longest.name}`, { startTime: at(start), attributes })
      .end(at(shown));
  }

  /**
   * The action a handler of this input labelled: the first one set while its handlers ran (what
   * the handler calls may label too: the C key's `toggle`). Else one set by a timer between its
   * input and the frame that showed it (a long press's menu). Under load the next input can come
   * while this one waits, so its handlers' times tell them apart, not the inputs'.
   */
  function actionOf(entries: EventEntry[]) {
    const ran = (t: number) =>
      entries.some((e) => t >= e.processingStart - 1 && t <= e.processingEnd + 1);
    const start = Math.min(...entries.map((e) => e.startTime));
    const shown = Math.max(...entries.map((e) => e.startTime + e.duration));
    return labels.find((l) => ran(l.at)) ?? labels.find((l) => l.at >= start && l.at <= shown);
  }

  return () => {
    stopped = true;
    setLabelSink(null);
    observer?.disconnect();
    document.removeEventListener('scroll', scrolledBy, options);
    for (const [type] of inputs) removeEventListener(type, input, options);
  };
}
