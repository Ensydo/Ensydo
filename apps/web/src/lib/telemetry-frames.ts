import type { Attributes, Tracer } from '@opentelemetry/api';
import { telemetryPath } from '@ensydo/kernel/redact';
import { animationRate } from './animation-speed';
import { motionRecord, type MotionRecord } from './motion-label';
import { readsDuring } from './workspace/read-span';
import { hiddenSince } from './visibility';
import { MD_UP } from '#lib/breakpoints.js';

/**
 * How smooth the animations are, measured where they run (loaded with telemetry-otel.ts, only
 * when telemetry is on). While any animation runs, every frame's time is taken; when they're all
 * over, one `motion <name>` span says how many frames were drawn and dropped, how long the
 * slowest took, what our per-frame code took (motion-label.ts), and the Long Animation Frames in
 * that time (Chromium: which script ran, how much of it was forced style and layout). Long frames
 * with no animation running are spans of their own (`long frame`). Nothing about the content: names
 * of animations and elements, counts and times. Queries: docs/performance.md.
 *
 * What it costs the page itself stays out of the frames it measures: CSS transitions and
 * animations are followed by their events, not `getAnimations()` (a style update, ~27 ms a call
 * on a board; only a CSS animation running past CSS_ANIMATION_CHECK_MS is looked up on its
 * element), and the page's counts and the spans are made when the page is idle.
 */

/** A frame this long or longer is reported on its own when nothing animates (ms) */
const LONG_FRAME_MS = 100;
/** At most this many `long frame` spans a minute */
const LONG_FRAMES_PER_MINUTE = 20;
/** An animation running longer is cut off here (one that loops, a drag) */
const MAX_EPISODE_MS = 5000;
/**
 * A frame longer than this wasn't the app's: the computer slept or the page was frozen meanwhile
 * (a laptop waking sent one of 12.8 h, a0A0osC8). Neither it nor a motion around it is sent.
 */
export const MAX_FRAME_MS = 10_000;
/**
 * A motion whose frames take this long in the middle wasn't drawn by a busy app but by a window
 * the system throttles (an Electron window behind others draws ~1 fps, `document.hidden` false):
 * not sent (xa2buxQK).
 */
export const THROTTLED_MEDIAN_MS = 100;
/**
 * A CSS animation still running after this long is looked up once (every this often): Chrome sends
 * no `animationcancel`, so one stopped by a class going would seem to run on (ms).
 */
const CSS_ANIMATION_CHECK_MS = 1000;
/** Frames this long are counted per motion: a stutter anyone sees, at any refresh rate (ms) */
const HITCHES_MS = [50, 100] as const;
/**
 * Without Long Animation Frames (Safari, Firefox), frames are timed for this long after each input
 * (a tap, a key, a scroll): what follows input is what anyone notices, and a frame loop running
 * all the time would keep the page awake (ms).
 */
const WATCH_AFTER_INPUT_MS = 1000;
const INPUTS = ['pointerdown', 'pointerup', 'keydown', 'wheel', 'scroll', 'touchmove'];

/** Frames timed without Long Animation Frames since the last read (telemetry-session.ts) */
export type FrameGaps = { frames: number; over50: number; over100: number };

export interface TraceFramesOptions {
  /** More of the page's attributes, cheap to take at the moment (the desktop window's state) */
  page?: () => Attributes;
  /** Counted into while frames are timed without Long Animation Frames */
  gaps?: FrameGaps;
  /** What measures alongside (telemetry-interactions.ts), with what it shares; its stop */
  alongside?: (context: FrameContext) => () => void;
}

/** Long Animation Frame entries (lib.dom doesn't know them yet) */
type ScriptTiming = PerformanceEntry & {
  invoker: string;
  invokerType: string;
  sourceURL: string;
  sourceFunctionName: string;
  sourceCharPosition: number;
  forcedStyleAndLayoutDuration: number;
  pauseDuration: number;
};
type LongFrameEntry = PerformanceEntry & {
  blockingDuration: number;
  styleAndLayoutStart: number;
  scripts: ScriptTiming[];
};
/** A long frame as kept: its script entries those that ran in it (`longFrame`) */
export type LongFrame = {
  startTime: number;
  duration: number;
  blockingDuration: number;
  styleAndLayoutStart: number;
  scripts: ScriptTiming[];
};

/**
 * A Long Animation Frame entry as it's kept, or null for one that wasn't the app's work: a window
 * the system throttles draws frames of a second with no script and nothing blocked (2,020 of
 * 2,075 Electron long frames, xa2buxQK). A script entry longer than the frame blocked (+ the 50 ms
 * a task may take unblocked) ran across a sleep or a freeze: dropped.
 */
export function longFrame(f: LongFrameEntry): LongFrame | null {
  const scripts = f.scripts.filter((s) => s.duration <= f.blockingDuration + 50);
  if (f.blockingDuration === 0 && !scripts.length) return null;
  return {
    startTime: f.startTime,
    duration: f.duration,
    blockingDuration: f.blockingDuration,
    styleAndLayoutStart: f.styleAndLayoutStart,
    scripts,
  };
}

/** An animation seen: from when it started to the first frame it wasn't running any more */
type Tracked = {
  running: () => boolean;
  label: string;
  record?: MotionRecord;
  start: number;
  end?: number;
  /** A CSS animation that repeats (a pulse): not a motion that ends, left out of the report */
  endless?: boolean;
};

/** A CSS transition or animation, followed by its events */
type CssTracked = Tracked & { ended: boolean; startedIn: number };

type Episode = {
  start: number;
  tracked: Tracked[];
  seen: Set<Animation>;
  /** The CSS transitions and animations by element and property or name */
  css: Map<Element, Map<string, CssTracked>>;
  frames: number[];
};

/** Where in the page an element is, by the names it has (data-testid, data-slot, its tag) */
export function where(el: Element): string {
  const named = el.closest('[data-testid], [data-slot], [data-sidebar]') as HTMLElement | null;
  const name = named
    ? (named.dataset.testid ?? named.dataset.slot ?? `sidebar-${named.dataset.sidebar}`)
    : el.tagName.toLowerCase();
  return named && named !== el ? `${name}>${el.tagName.toLowerCase()}` : name;
}

/** Hover and focus feedback: colours, shadows, outlines. Not what we're after. */
const FEEDBACK = /color|shadow|outline|fill|stroke|text-decoration|^border/;

const basename = (url: string) => url.split('?')[0]!.split('/').pop() ?? '';

function script(s: ScriptTiming) {
  const fn = s.sourceFunctionName ? ` ${s.sourceFunctionName}` : '';
  const at = s.sourceURL ? ` ${basename(s.sourceURL)}:${s.sourceCharPosition}` : '';
  // A script's invoker is its URL (another site's, an extension's): its file name only.
  const invoker = /^[a-z-]+:\/\//.test(s.invoker) ? basename(s.invoker) : s.invoker;
  return `${s.invokerType} ${invoker}${fn}${at} ${Math.round(s.duration)}ms (layout ${Math.round(s.forcedStyleAndLayoutDuration)}ms)`;
}

/** What a set of long frames comes to */
export function longFrameAttributes(frames: LongFrame[], prefix: string): Attributes {
  if (!frames.length) return { [`${prefix}.count`]: 0 };
  let blocking = 0;
  let forced = 0;
  let render = 0;
  let max = 0;
  const scripts: ScriptTiming[] = [];
  for (const f of frames) {
    blocking += f.blockingDuration;
    max = Math.max(max, f.duration);
    // Style and layout of the frame's rendering (not forced by a script)
    if (f.styleAndLayoutStart) render += f.startTime + f.duration - f.styleAndLayoutStart;
    for (const s of f.scripts) {
      forced += s.forcedStyleAndLayoutDuration;
      scripts.push(s);
    }
  }
  scripts.sort((a, b) => b.duration - a.duration);
  // The local data's reads that ran in them: their scripts name only Dexie's callback (read-span)
  const reads = [
    ...new Set(frames.flatMap((f) => readsDuring(f.startTime, f.startTime + f.duration))),
  ].slice(0, 3);
  return {
    ...(reads.length ? { [`${prefix}.reads`]: reads } : {}),
    [`${prefix}.count`]: frames.length,
    [`${prefix}.max_ms`]: Math.round(max),
    [`${prefix}.blocking_ms`]: Math.round(blocking),
    [`${prefix}.forced_layout_ms`]: Math.round(forced),
    [`${prefix}.render_layout_ms`]: Math.round(render),
    [`${prefix}.scripts`]: scripts.slice(0, 5).map(script),
  };
}

/** What's taken at the moment itself (cheap): the rest of the page's attributes wait for idle */
export type Moment = { path: string; focused: boolean; more?: Attributes };

/** Runs `fn` when the page is idle (or after `timeout` ms at the latest) */
export const whenIdle = (fn: () => void) =>
  typeof requestIdleCallback === 'function'
    ? requestIdleCallback(fn, { timeout: 1000 })
    : setTimeout(fn, 0);

export const percentile = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]! : 0;

/**
 * What traceFrames shares with what measures alongside it (telemetry-interactions.ts): the page's
 * attributes, the moment's own, and the long frames seen lately (the last ~10 s).
 */
export type FrameContext = {
  moment: () => Moment;
  page: (m: Moment) => Attributes;
  longFrames: (from: number, to: number) => LongFrame[];
};

export function traceFrames(tracer: Tracer, opts: TraceFramesOptions = {}): () => void {
  const at = (ms: number) => performance.timeOrigin + ms;
  const moment = (): Moment => ({
    path: location.pathname,
    focused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
    more: opts.page?.(),
  });
  let episode: Episode | null = null;
  /** Frame intervals seen lately: the shortest tenth is the display's frame time */
  const recent: number[] = [];
  let longFrames: LongFrame[] = [];
  let longFrameSpans: number[] = [];
  let stopped = false;
  /** Frames seen by `frame` (a CSS transition cancelled and run again in one is retargeted) */
  let frameNo = 0;

  // (Read on resize, not inside the observers: `innerWidth` there can force a layout.)
  let viewport = `${innerWidth}x${innerHeight}`;
  const resized = () => (viewport = `${innerWidth}x${innerHeight}`);
  addEventListener('resize', resized);
  const wide = matchMedia(MD_UP);

  /** The page around the animation: how much there is to lay out (counted when idle) */
  function pageAttributes(m: Moment): Attributes {
    // (Gone to another page meanwhile: its counts would be the next page's.)
    const same = location.pathname === m.path;
    return {
      ...(same
        ? {
            'ensydo.page.rows': document.querySelectorAll('main [data-task-id]').length,
            'ensydo.page.elements': document.getElementsByTagName('*').length,
            'ensydo.page.board': !!document.querySelector('main [data-testid=board]'),
          }
        : {}),
      'ensydo.page.viewport': viewport,
      'ensydo.page.phone': !wide.matches,
      // The window had the focus (an unfocused desktop window may be drawn slower, xa2buxQK)
      'ensydo.page.focused': m.focused,
      'url.path': telemetryPath(m.path),
      // Settings → Developer → Calm animations (calm.ts): to compare with and without
      'ensydo.calm': document.documentElement.dataset.calm === 'on',
      ...m.more,
    };
  }

  /** The display's frame time (16.7 ms at 60 Hz, 8.3 at 120) */
  function frameTime() {
    if (recent.length < 20) return 1000 / 60;
    return Math.max(
      4,
      percentile(
        [...recent].sort((a, b) => a - b),
        0.1,
      ),
    );
  }

  const active = () => !stopped && animationRate() === 1 && !document.hidden;

  /** A Web Animation (ours, Svelte's): followed by its play state */
  function track(animation: Animation, label: string, record?: MotionRecord) {
    if (!active()) return;
    const end = animation.effect?.getComputedTiming().endTime;
    // Endless (a pulse, a loop): no end to wait for.
    if (typeof end !== 'number' || !Number.isFinite(end) || end <= 0) return;
    const e = open();
    if (e.seen.has(animation)) return;
    e.seen.add(animation);
    e.tracked.push({
      running: () => animation.playState === 'running' || animation.pending,
      label,
      record,
      start: performance.now(),
    });
  }

  function open(): Episode {
    if (!episode) {
      episode = {
        start: performance.now(),
        tracked: [],
        seen: new Set(),
        css: new Map(),
        frames: [],
      };
      requestAnimationFrame(frame);
    }
    return episode;
  }

  function frame(now: number) {
    const e = episode;
    if (!e || stopped) return;
    frameNo++;
    // Hidden meanwhile (another app, the screen off): not a frame time to report
    if (document.hidden) {
      episode = null;
      return;
    }
    e.frames.push(now);
    let running = false;
    for (const t of e.tracked) {
      if (t.end !== undefined) continue;
      if (t.running()) running = true;
      else t.end = now;
    }
    if (running && now - e.start < MAX_EPISODE_MS) {
      requestAnimationFrame(frame);
      return;
    }
    episode = null;
    const m = moment();
    // The long frames' entries come a moment after the frames.
    setTimeout(() => whenIdle(() => report(e, now, running, m)), 200);
  }

  function report(e: Episode, episodeEnd: number, cappedAt: boolean, m: Moment) {
    if (stopped) return;
    // Frames stop in the background: an episode that saw it measured the wait, not the motion.
    if (hiddenSince(e.start)) return;
    const intervals: number[] = [];
    const tracked = e.tracked.filter((t) => !t.endless);
    if (!tracked.length) return;
    // Up to the frame the last motion ended in: a pulse alongside (endless, found out by its first
    // repeat) held the episode open after it.
    const end = Math.max(...tracked.map((t) => t.end ?? episodeEnd));
    const capped = cappedAt && end === episodeEnd;
    const frames = e.frames.filter((f) => f <= end);
    e.frames = frames;
    for (let i = 1; i < frames.length; i++) intervals.push(frames[i]! - frames[i - 1]!);
    if (!intervals.length) return;
    if (intervals.some((i) => i > MAX_FRAME_MS)) return;
    const sorted = [...intervals].sort((a, b) => a - b);
    if (percentile(sorted, 0.5) > THROTTLED_MEDIAN_MS) return;
    for (const i of intervals) recent.push(i);
    recent.splice(0, Math.max(0, recent.length - 600));
    const budget = frameTime();
    // Dropped counts the screen refreshes missed, not frames: one 500 ms frame at 60 Hz is a frame
    // and 29 dropped, so a motion that starts with a long frame (its layout) can drop more than it
    // draws (row-slide does). `smooth` is the share of refreshes that got a frame.
    const drops = (i: number) => Math.max(0, Math.round(i / budget) - 1);
    let dropped = 0;
    for (const i of intervals) dropped += drops(i);
    // Per name: the frames while one of that name ran, those dropped, the slowest.
    const names = new Map<string, { count: number; windows: [number, number][] }>();
    for (const t of tracked) {
      const n = names.get(t.label) ?? { count: 0, windows: [] };
      n.count++;
      n.windows.push([t.start, t.end ?? end]);
      names.set(t.label, n);
    }
    const byName = [...names].map(([label, n]) => {
      let frames = 0;
      let lost = 0;
      let max = 0;
      for (let i = 1; i < e.frames.length; i++) {
        const [from, to] = [e.frames[i - 1]!, e.frames[i]!];
        if (!n.windows.some(([s, f]) => to > s && from < f)) continue;
        frames++;
        lost += drops(to - from);
        max = Math.max(max, to - from);
      }
      const times = n.count > 1 ? ` ×${n.count}` : '';
      return `${label}${times}: ${frames} frames, ${lost} dropped, slowest ${Math.round(max)}ms`;
    });
    // Named after ours whose frames took the most (motion-label.ts), or else the first that ran.
    let named = tracked[0]!;
    for (const t of tracked)
      if (t.record && (!named.record || t.record.tickMs > named.record.tickMs)) named = t;
    const name = named.label;
    const records = new Set(tracked.flatMap((t) => (t.record ? [t.record] : [])));
    let tickMs = 0;
    let tickMax = 0;
    let ticks = 0;
    for (const r of records) {
      tickMs += r.tickMs;
      tickMax = Math.max(tickMax, r.tickMaxMs);
      ticks += r.ticks;
    }
    const inside = longFrames.filter(
      (f) => f.startTime < end && f.startTime + f.duration > e.start,
    );
    const attributes: Attributes = {
      'ensydo.motion.name': name,
      'ensydo.motion.names': byName,
      'ensydo.motion.animations': tracked.length,
      'ensydo.motion.frames': intervals.length,
      'ensydo.motion.dropped': dropped,
      'ensydo.motion.smooth':
        Math.round((intervals.length / (intervals.length + dropped)) * 100) / 100,
      'ensydo.motion.frame_budget_ms': Math.round(budget * 10) / 10,
      'ensydo.motion.frame_p50_ms': Math.round(percentile(sorted, 0.5) * 10) / 10,
      'ensydo.motion.frame_p95_ms': Math.round(percentile(sorted, 0.95) * 10) / 10,
      'ensydo.motion.frame_max_ms': Math.round(sorted[sorted.length - 1]!),
      // Stutters anyone sees: at 144 Hz a 17 ms frame is a dropped refresh already, not a hitch.
      ...Object.fromEntries(
        HITCHES_MS.map((ms) => [
          `ensydo.motion.frames_over_${ms}ms`,
          intervals.filter((i) => i > ms).length,
        ]),
      ),
      ...(ticks
        ? {
            'ensydo.motion.tick_frames': ticks,
            'ensydo.motion.tick_ms': Math.round(tickMs * 10) / 10,
            'ensydo.motion.tick_max_ms': Math.round(tickMax * 10) / 10,
          }
        : {}),
      ...longFrameAttributes(inside, 'ensydo.motion.long_frames'),
      // Still running after MAX_EPISODE_MS: cut off there, so its length isn't the motion's.
      ...(capped ? { 'ensydo.motion.capped': true } : {}),
      ...pageAttributes(m),
    };
    const span = tracer.startSpan(`motion ${name}`, {
      startTime: at(e.start),
      attributes,
    });
    for (const f of inside)
      span.addEvent('long frame', { duration_ms: Math.round(f.duration) }, at(f.startTime));
    span.end(at(end));
  }

  // Svelte transitions, FLIP and the rest of our Web Animations
  const animate = Element.prototype.animate;
  const patched = function (this: Element, ...args: Parameters<typeof animate>) {
    const a = animate.apply(this, args);
    try {
      // The motion runtime's name for it (play.ts passes it in the options), else a name given
      // with motion-label.ts, else the element's. (motionIn/motionOut name an element without a
      // `data-slot` by its tag: where it is says more.)
      const motion = (args[1] as { motion?: unknown } | undefined)?.motion;
      const record = motionRecord(this);
      if (typeof motion === 'string' && motion !== this.tagName) track(a, motion, record);
      else track(a, record?.label ?? `animate ${where(this)}`, record);
    } catch {
      // Measuring must never break an animation.
    }
    return a;
  };
  Element.prototype.animate = patched;

  // CSS transitions and animations, from their events: from `transitionrun`/`animationstart` to
  // their end or cancel (or the element leaving the page, which sends neither to the document).
  // Looking them up among the page's animations instead (`getAnimations()`) forces a style update
  // in the frame it measures (~27 ms a call, xa2buxQK).
  const cssEvent = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const transition = typeof TransitionEvent !== 'undefined' && event instanceof TransitionEvent;
    const name = transition
      ? event.propertyName
      : typeof AnimationEvent !== 'undefined' && event instanceof AnimationEvent
        ? event.animationName
        : '';
    if (transition && FEEDBACK.test(name)) return null;
    return { target, key: `${transition ? 't' : 'a'} ${name}`, transition, name };
  };
  const started = (event: Event) => {
    if (!active()) return;
    const css = cssEvent(event);
    if (!css) return;
    const e = open();
    let byKey = e.css.get(css.target);
    if (!byKey) e.css.set(css.target, (byKey = new Map()));
    const was = byKey.get(css.key);
    if (was && was.end === undefined) {
      // Run again (retargeted, its cancel comes in the same frame) or restarted: the same motion
      was.ended = false;
      was.startedIn = frameNo;
      return;
    }
    const record = motionRecord(css.target);
    const kind = css.transition ? 'transition' : 'animation';
    const target = css.target;
    let checked = performance.now();
    const t: CssTracked = {
      label: record?.label ?? `${kind} ${css.name} ${where(target)}`,
      record,
      start: performance.now(),
      ended: false,
      startedIn: frameNo,
      running: () => {
        if (t.ended || !target.isConnected) return false;
        if (css.transition || performance.now() - checked < CSS_ANIMATION_CHECK_MS) return true;
        // Still running, by the browser (it may have been stopped without an event, or repeat)
        checked = performance.now();
        const a = target
          .getAnimations?.()
          .find((x) => (x as CSSAnimation).animationName === css.name);
        if (!a || a.playState !== 'running') return false;
        const endTime = a.effect?.getComputedTiming().endTime;
        if (typeof endTime === 'number' && Number.isFinite(endTime)) return true;
        t.endless = true;
        return false;
      },
    };
    byKey.set(css.key, t);
    e.tracked.push(t);
  };
  const ended = (event: Event) => {
    const css = episode && cssEvent(event);
    if (!css) return;
    const t = episode!.css.get(css.target)?.get(css.key);
    if (!t) return;
    // A cancel in the frame it ran again in is its retargeting, not its end.
    if (event.type.endsWith('cancel') && t.startedIn === frameNo) return;
    t.ended = true;
  };
  const iterated = (event: Event) => {
    const css = episode && cssEvent(event);
    const t = css && episode!.css.get(css.target)?.get(css.key);
    if (!t) return;
    t.endless = true;
    t.ended = true;
  };
  const css: [string, (event: Event) => void][] = [
    ['transitionrun', started],
    ['animationstart', started],
    ['transitionend', ended],
    ['transitioncancel', ended],
    ['animationend', ended],
    ['animationcancel', ended],
    ['animationiteration', iterated],
  ];
  for (const [type, fn] of css) document.addEventListener(type, fn, true);

  /** Long frames with nothing animating, sent as spans once the page is idle */
  let toSend: { start: number; duration: number; attributes: Attributes }[] = [];
  let sendAt: Moment | null = null;
  const send = () => {
    const frames = toSend;
    const m = sendAt!;
    toSend = [];
    sendAt = null;
    if (stopped) return;
    const page = pageAttributes(m);
    for (const f of frames)
      tracer
        .startSpan('long frame', {
          startTime: at(f.start),
          attributes: { ...f.attributes, ...page },
        })
        .end(at(f.start + f.duration));
  };
  /** A long frame with nothing animating, to send (false: over the minute's spans) */
  const longFrameSpan = (start: number, duration: number, attributes: () => Attributes) => {
    const now = performance.now();
    longFrameSpans = longFrameSpans.filter((t) => now - t < 60_000);
    if (longFrameSpans.length >= LONG_FRAMES_PER_MINUTE) return false;
    longFrameSpans.push(now);
    toSend.push({ start, duration, attributes: attributes() });
    if (!sendAt) {
      sendAt = moment();
      whenIdle(send);
    }
    return true;
  };

  // Long Animation Frames (Chromium): kept for the animations' reports; long ones with nothing
  // animating are reported on their own.
  let observer: PerformanceObserver | undefined;
  /** Without them: frames timed after input (the input handlers below) */
  let stopWatching = () => {};
  if (PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
    observer = new PerformanceObserver((list) => {
      const now = performance.now();
      const entries = (list.getEntries() as LongFrameEntry[]).flatMap((f) => longFrame(f) ?? []);
      // (Kept for an episode's report, which waits for idle a moment after its last frame.)
      longFrames = longFrames.filter((f) => now - f.startTime < MAX_EPISODE_MS + 5000);
      longFrames.push(...entries);
      for (const f of entries) {
        if (f.duration < LONG_FRAME_MS || episode || animationRate() !== 1) continue;
        // Slept or frozen through it (a waking laptop), or in the background meanwhile
        if (f.duration > MAX_FRAME_MS || hiddenSince(f.startTime)) continue;
        const sent = longFrameSpan(f.startTime, f.duration, () => ({
          ...longFrameAttributes([f], 'ensydo.long_frame'),
          'ensydo.long_frame.source': 'loaf',
        }));
        if (!sent) break;
      }
    });
    observer.observe({ type: 'long-animation-frame', buffered: false });
  } else {
    // Safari (iOS above all) and Firefox: the time between frames after an input, from the input
    // on, so the frame that answered it counts too. A gap of LONG_FRAME_MS or more with nothing
    // animating is a `long frame` span (source `raf`: no scripts or blocking known).
    let watchUntil = 0;
    /** The last frame's time (or the input's), 0 while not watching */
    let last = 0;
    const watch = (now: number) => {
      if (stopped || document.hidden) {
        last = 0;
        return;
      }
      // (The input came in the frame that's starting now: its time is after the frame's.)
      const gap = Math.max(0, now - last);
      const g = opts.gaps;
      if (g && gap <= MAX_FRAME_MS) {
        g.frames++;
        if (gap > 50) g.over50++;
        if (gap > 100) g.over100++;
      }
      if (
        gap >= LONG_FRAME_MS &&
        gap <= MAX_FRAME_MS &&
        !episode &&
        animationRate() === 1 &&
        !hiddenSince(last)
      )
        longFrameSpan(last, gap, () => ({
          'ensydo.long_frame.count': 1,
          'ensydo.long_frame.max_ms': Math.round(gap),
          'ensydo.long_frame.source': 'raf',
        }));
      if (now < watchUntil) {
        last = now;
        requestAnimationFrame(watch);
      } else last = 0;
    };
    const input = (event: Event) => {
      if (!active()) return;
      watchUntil = performance.now() + WATCH_AFTER_INPUT_MS;
      if (last) return;
      last = Math.min(event.timeStamp || performance.now(), performance.now());
      requestAnimationFrame(watch);
    };
    const options = { capture: true, passive: true };
    for (const type of INPUTS) addEventListener(type, input, options);
    stopWatching = () => {
      for (const type of INPUTS) removeEventListener(type, input, options);
    };
  }
  const stopAlongside = opts.alongside?.({
    moment,
    page: pageAttributes,
    longFrames: (from, to) =>
      longFrames.filter((f) => f.startTime < to && f.startTime + f.duration > from),
  });

  return () => {
    stopped = true;
    stopAlongside?.();
    observer?.disconnect();
    stopWatching();
    removeEventListener('resize', resized);
    for (const [type, fn] of css) document.removeEventListener(type, fn, true);
    // With another patch on top (animation-speed.ts), ours stays in the chain, measuring nothing.
    if (Element.prototype.animate === patched) Element.prototype.animate = animate;
  };
}
