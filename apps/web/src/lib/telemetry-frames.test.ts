import type { Tracer } from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Entry = {
  startTime: number;
  duration: number;
  blockingDuration?: number;
  scripts?: { duration: number; sourceFunctionName?: string }[];
};

/**
 * The page as traceFrames sees it, in node: a Chromium that has LoAF (or, `loaf: false`, Safari),
 * frames and idle by hand
 */
function page({ loaf = true } = {}) {
  const listeners = new Map<string, (e: Event) => void>();
  /** The window's */
  const inputs = new Map<string, (e: Event) => void>();
  let observed: ((list: { getEntries: () => unknown[] }) => void) | null = null;
  class FakeObserver {
    static supportedEntryTypes = loaf ? ['long-animation-frame'] : [];
    constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
      observed = cb;
    }
    observe() {}
    disconnect() {}
  }
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: { dataset: {} },
    hasFocus: () => true,
    addEventListener: (type: string, fn: (e: Event) => void) => listeners.set(type, fn),
    removeEventListener: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementsByTagName: () => [],
  };
  /** A Web Animation as far as traceFrames looks: running until `finish` */
  const animations: { playState: string; pending: boolean }[] = [];
  class FakeElement {
    isConnected = true;
    /** What the browser has running on it (a CSS animation's lookup) */
    running: unknown[] = [];
    getAnimations() {
      return this.running;
    }
    tagName = 'DIV';
    dataset = {};
    closest() {
      return null;
    }
    animate(..._args: unknown[]) {
      const a = {
        playState: 'running',
        pending: false,
        effect: { getComputedTiming: () => ({ endTime: 300 }) },
      };
      animations.push(a);
      return a;
    }
  }
  class FakeTransitionEvent {
    constructor(
      public type: string,
      public target: unknown,
      public propertyName: string,
    ) {}
  }
  class FakeAnimationEvent {
    constructor(
      public type: string,
      public target: unknown,
      public animationName: string,
    ) {}
  }
  let frames: ((now: number) => void)[] = [];
  // The page's clock: frames and performance.now() go together
  let clock = performance.now();
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  let idle: (() => void)[] = [];
  vi.stubGlobal('document', doc);
  vi.stubGlobal('PerformanceObserver', FakeObserver);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('TransitionEvent', FakeTransitionEvent);
  vi.stubGlobal('AnimationEvent', FakeAnimationEvent);
  vi.stubGlobal('location', { pathname: '/l/abc' });
  vi.stubGlobal('innerWidth', 412);
  vi.stubGlobal('innerHeight', 915);
  vi.stubGlobal('addEventListener', (type: string, fn: (e: Event) => void) => inputs.set(type, fn));
  vi.stubGlobal('removeEventListener', (type: string) => inputs.delete(type));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn));
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => idle.push(fn));
  return {
    doc,
    Element: FakeElement,
    animations,
    /** The browser telling of long animation frames */
    longFrames(...entries: Entry[]) {
      observed!({
        getEntries: () =>
          entries.map((e) => ({
            name: 'long-animation-frame',
            entryType: 'long-animation-frame',
            blockingDuration: e.duration - 50,
            styleAndLayoutStart: 0,
            ...e,
            scripts: (e.scripts ?? []).map((s) => ({
              invoker: 'x',
              invokerType: 'event-listener',
              sourceURL: '',
              sourceCharPosition: 0,
              forcedStyleAndLayoutDuration: 0,
              sourceFunctionName: '',
              ...s,
            })),
          })),
      });
    },
    /** Frames drawn this long after the one before (ms) */
    draw(...intervals: number[]) {
      for (const i of intervals) {
        clock += i;
        const run = frames;
        frames = [];
        for (const f of run) f(clock);
      }
    },
    transition: (type: string, target: unknown, name: string) =>
      new FakeTransitionEvent(type, target, name),
    animation: (type: string, target: unknown, name: string) =>
      new FakeAnimationEvent(type, target, name),
    /** The page idle: what waits for it runs (after the report's 200 ms) */
    async idle() {
      await new Promise((r) => setTimeout(r, 250));
      const run = idle;
      idle = [];
      for (const f of run) f();
    },
    fire: (type: string, event?: unknown) => listeners.get(type)?.(event as Event),
    /** An input to the window, now */
    input: (type: string) => inputs.get(type)?.({ type, timeStamp: clock } as Event),
    inputs,
  };
}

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
      return {
        end: (at: number) => (span.end = at),
        addEvent: () => {},
      };
    },
  } as unknown as Tracer;
  return { t, spans };
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('long frame spans (a0A0osC8)', () => {
  it('sends a long frame, not one the computer slept through', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const now = performance.now();
    p.longFrames({ startTime: now - 400, duration: 168 });
    // A laptop waking: one "frame" of 12.8 h (seen in the frame spans)
    p.longFrames({ startTime: now - 46_090_706, duration: 46_090_706 });
    await p.idle();
    expect(spans.map((s) => [s.name, Math.round(s.end! - s.start)])).toEqual([['long frame', 168]]);
    stop();
  });

  it('sends none while the page was in the background or frozen', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const before = performance.now();
    // Frozen (Page Lifecycle) and back, without ever being hidden
    p.fire('resume');
    p.longFrames({ startTime: before - 10, duration: 300 });
    await p.idle();
    expect(spans).toEqual([]);
    // A frame after it counts again.
    p.draw(5);
    p.longFrames({ startTime: performance.now(), duration: 150 });
    await p.idle();
    expect(spans).toHaveLength(1);
    stop();
  });
});

describe('frames that were not the app’s work (xa2buxQK)', () => {
  it('drops a throttled window’s frames: nothing blocked, no script', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const now = performance.now();
    // An Electron window behind others, drawn at ~1 fps
    p.longFrames({ startTime: now - 2000, duration: 990, blockingDuration: 0 });
    // A long frame of rendering alone, which blocked input: the app's
    p.longFrames({ startTime: now - 900, duration: 180, blockingDuration: 130 });
    await p.idle();
    expect(spans.map((s) => Math.round(s.end! - s.start))).toEqual([180]);
    stop();
  });

  it('drops script entries that ran across a sleep', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const now = performance.now();
    p.longFrames({
      startTime: now - 500,
      duration: 200,
      blockingDuration: 150,
      scripts: [
        { duration: 180, sourceFunctionName: 'render' },
        // Its clock ran on while the computer slept
        { duration: 60_000, sourceFunctionName: 'woke' },
      ],
    });
    // Nothing left of it but such a script: not a frame of the app's
    p.longFrames({
      startTime: now - 200,
      duration: 150,
      blockingDuration: 0,
      scripts: [{ duration: 30_000, sourceFunctionName: 'woke' }],
    });
    await p.idle();
    expect(spans).toHaveLength(1);
    const scripts = spans[0]!.attributes['ensydo.long_frame.scripts'] as string[];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain('render');
    stop();
  });

  it('says whether the window had the focus', async () => {
    const p = page();
    p.doc.hasFocus = () => false;
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    p.longFrames({ startTime: performance.now() - 300, duration: 150 });
    await p.idle();
    expect(spans[0]!.attributes['ensydo.page.focused']).toBe(false);
    stop();
  });

  it('builds spans when the page is idle, not in the observer', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    p.longFrames({ startTime: performance.now() - 300, duration: 150 });
    expect(spans).toEqual([]);
    await p.idle();
    expect(spans).toHaveLength(1);
    stop();
  });
});

describe('motion spans (xa2buxQK)', () => {
  it('names a runtime motion by the name play() gives it', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    new p.Element().animate([], { duration: 300, motion: 'sheet-in' } as KeyframeAnimationOptions);
    p.draw(16, 17, 16);
    p.animations[0]!.playState = 'finished';
    p.draw(17);
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['motion sheet-in']);
    stop();
  });

  it('names one keyed by its tag (motionIn on a plain element) by where it is', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    new p.Element().animate([], { duration: 300, motion: 'DIV' } as KeyframeAnimationOptions);
    p.draw(16, 17);
    p.animations[0]!.playState = 'finished';
    p.draw(17);
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['motion animate div']);
    stop();
  });

  it('counts frames over 50 and 100 ms, whatever the refresh rate', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    new p.Element().animate([], {});
    p.draw(7, 7, 18, 7, 60, 7, 120, 7);
    p.animations[0]!.playState = 'finished';
    p.draw(7);
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.attributes['ensydo.motion.frames_over_50ms']).toBe(2);
    expect(spans[0]!.attributes['ensydo.motion.frames_over_100ms']).toBe(1);
    stop();
  });

  it('sends no motion a throttled window drew at a frame a second', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    new p.Element().animate([], {});
    p.draw(900, 1000, 16, 1000);
    p.animations[0]!.playState = 'finished';
    p.draw(1000);
    await p.idle();
    expect(spans).toEqual([]);
    stop();
  });

  it('follows a CSS transition by its events, retargeted or not', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const el = new p.Element();
    const ev = (type: string) => p.transition(type, el, 'transform');
    p.fire('transitionrun', ev('transitionrun'));
    p.draw(16, 16);
    // Retargeted: the new one runs and the old one is cancelled in the same frame
    p.fire('transitionrun', ev('transitionrun'));
    p.fire('transitioncancel', ev('transitioncancel'));
    p.draw(16, 16);
    expect(spans).toEqual([]);
    p.fire('transitionend', ev('transitionend'));
    p.draw(16);
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['motion transition transform div']);
    expect(spans[0]!.attributes['ensydo.motion.animations']).toBe(1);
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBe(4);
    stop();
  });

  it('leaves out a repeating CSS animation', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const el = new p.Element();
    const ev = (type: string) => p.animation(type, el, 'pulse');
    p.fire('animationstart', ev('animationstart'));
    p.draw(16, 16);
    p.fire('animationiteration', ev('animationiteration'));
    p.draw(16);
    await p.idle();
    expect(spans).toEqual([]);
    stop();
  });
});

describe('CSS motions by their events, and what holds an episode open (xa2buxQK)', () => {
  async function setUp() {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    const el = new p.Element();
    const tr = (type: string) => p.fire(type, p.transition(type, el, 'transform'));
    const an = (type: string) => p.fire(type, p.animation(type, el, 'pulse'));
    return { p, spans, stop, el, tr, an };
  }

  it('takes a cancel just before the new run (retargeting) for one motion', async () => {
    const { p, spans, stop, tr } = await setUp();
    tr('transitionrun');
    p.draw(16, 16);
    tr('transitioncancel');
    tr('transitionrun');
    p.draw(16, 16);
    tr('transitionend');
    p.draw(16);
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBe(4);
    stop();
  });

  it('ends a transition cancelled in a later frame', async () => {
    const { p, spans, stop, tr } = await setUp();
    tr('transitionrun');
    p.draw(16, 16);
    tr('transitioncancel');
    p.draw(16);
    await p.idle();
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBe(2);
    stop();
  });

  it('ends one whose element left the page (no event reaches the document)', async () => {
    const { p, spans, stop, tr, el } = await setUp();
    tr('transitionrun');
    p.draw(16, 16);
    el.isConnected = false;
    p.draw(16);
    await p.idle();
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBe(2);
    stop();
  });

  it('ends a CSS animation stopped without an event (Chrome has no animationcancel)', async () => {
    const { p, spans, stop, an } = await setUp();
    an('animationstart');
    // Its class went at 500 ms: nothing tells, the browser runs no animation on it any more
    p.draw(...Array<number>(70).fill(16));
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.attributes['ensydo.motion.capped']).toBeUndefined();
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBeLessThan(70);
    stop();
  });

  it('leaves out a pulse found out by the browser before it repeats', async () => {
    const { p, spans, stop, an, el } = await setUp();
    el.running = [
      {
        animationName: 'pulse',
        playState: 'running',
        effect: { getComputedTiming: () => ({ endTime: Infinity }) },
      },
    ];
    an('animationstart');
    p.draw(...Array<number>(70).fill(16));
    await p.idle();
    expect(spans).toEqual([]);
    stop();
  });

  it('counts a motion’s frames only up to its end, with a pulse alongside', async () => {
    const { p, spans, stop, an } = await setUp();
    an('animationstart');
    new p.Element().animate([], {});
    p.draw(16, 16, 16);
    p.animations[0]!.playState = 'finished';
    p.draw(16, 16, 16, 16);
    an('animationiteration');
    p.draw(16);
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.attributes['ensydo.motion.frames']).toBe(3);
    stop();
  });

  it('sends nothing once stopped, also what waited for idle', async () => {
    const { p, spans, stop } = await setUp();
    new p.Element().animate([], {});
    p.draw(16, 16);
    p.animations[0]!.playState = 'finished';
    p.draw(16);
    p.longFrames({ startTime: performance.now() - 300, duration: 150 });
    stop();
    await p.idle();
    expect(spans).toEqual([]);
  });

  it('reports without requestIdleCallback (Safari)', async () => {
    const p = page();
    vi.stubGlobal('requestIdleCallback', undefined);
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    new p.Element().animate([], {});
    p.draw(16, 16);
    p.animations[0]!.playState = 'finished';
    p.draw(16);
    await new Promise((r) => setTimeout(r, 250));
    expect(spans).toHaveLength(1);
    stop();
  });

  it('leaves out the page counts when the page changed before they were taken', async () => {
    const p = page();
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const stop = traceFrames(t);
    p.longFrames({ startTime: performance.now() - 300, duration: 150 });
    vi.stubGlobal('location', { pathname: '/l/other' });
    await p.idle();
    expect(spans[0]!.attributes['url.path']).toBeDefined();
    expect(spans[0]!.attributes).not.toHaveProperty('ensydo.page.rows');
    stop();
  });
});

describe('frames timed after input, without Long Animation Frames (iOS Safari, HZ2LTWiP)', () => {
  it('sends a long frame after a tap, counts the frames, and stops a moment after the input', async () => {
    const p = page({ loaf: false });
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const gaps = { frames: 0, over50: 0, over100: 0 };
    const stop = traceFrames(t, { gaps, page: () => ({ 'ensydo.window.shown': true }) });
    // Nothing timed before any input: no frame loop runs.
    p.draw(16, 16);
    expect(gaps.frames).toBe(0);
    p.input('pointerdown');
    // The tap's answer took 180 ms to paint, then smooth frames, one hitch of 70 ms; another input
    // meanwhile starts no second frame loop.
    p.draw(180, 16);
    p.input('pointerup');
    p.draw(70, 16);
    await p.idle();
    expect(gaps).toEqual({ frames: 4, over50: 2, over100: 1 });
    expect(spans.map((s) => [s.name, Math.round(s.end! - s.start)])).toEqual([['long frame', 180]]);
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.long_frame.source': 'raf',
      'ensydo.long_frame.max_ms': 180,
      'ensydo.window.shown': true,
    });
    // A second after the input the loop stops: frames aren't timed.
    p.draw(...Array<number>(70).fill(16));
    const timed = gaps.frames;
    p.draw(16, 16, 16);
    expect(gaps.frames).toBe(timed);
    stop();
    expect(['pointerdown', 'keydown', 'scroll'].filter((k) => p.inputs.has(k))).toEqual([]);
  });

  it('leaves frames during a motion to its span, and times nothing with LoAF there', async () => {
    const p = page({ loaf: false });
    const { traceFrames } = await import('./telemetry-frames');
    const { t, spans } = tracer();
    const gaps = { frames: 0, over50: 0, over100: 0 };
    const stop = traceFrames(t, { gaps });
    const el = new p.Element();
    p.input('keydown');
    el.animate([], { duration: 300 });
    p.draw(16, 150, 16);
    p.animations[0]!.playState = 'finished';
    p.draw(16);
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['motion animate div']);
    expect(gaps.over100).toBe(1);
    stop();

    const chromium = page();
    const traced = (await import('./telemetry-frames')).traceFrames(tracer().t, { gaps });
    expect(['pointerdown', 'keydown', 'scroll'].filter((k) => chromium.inputs.has(k))).toEqual([]);
    traced();
  });
});
