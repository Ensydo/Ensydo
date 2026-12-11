import type { Attributes, Tracer } from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameContext, LongFrame } from './telemetry-frames';

type EventEntry = {
  name: string;
  startTime: number;
  duration: number;
  processingStart: number;
  processingEnd: number;
  interactionId: number;
  target?: unknown;
};

/** The page as traceInteractions sees it, in node: Event Timing, frames, events and idle by hand */
function page() {
  let observed: ((list: { getEntries: () => unknown[] }) => void) | null = null;
  let observing: unknown;
  class FakeObserver {
    static supportedEntryTypes = ['event', 'long-animation-frame'];
    constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
      observed = cb;
    }
    observe(options: unknown) {
      observing = options;
    }
    disconnect() {
      observed = null;
    }
  }
  const docListeners = new Map<string, (e: Event) => void>();
  const winListeners = new Map<string, (e: Event) => void>();
  class FakeElement {
    isConnected = true;
    tagName = 'DIV';
    dataset: Record<string, string> = {};
    scrollTop = 0;
    rows: { getBoundingClientRect: () => { height: number } }[] = [];
    constructor(testid?: string) {
      if (testid) this.dataset.testid = testid;
    }
    closest() {
      return this.dataset.testid ? this : null;
    }
    querySelectorAll() {
      return this.rows;
    }
  }
  const scrollingElement = new FakeElement();
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    scrollingElement,
    hasFocus: () => true,
    addEventListener: (type: string, fn: (e: Event) => void) => docListeners.set(type, fn),
    removeEventListener: (type: string) => docListeners.delete(type),
  };
  let frames: ((now: number) => void)[] = [];
  let clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  let idle: (() => void)[] = [];
  vi.stubGlobal('document', doc);
  vi.stubGlobal('PerformanceObserver', FakeObserver);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('location', { pathname: '/l/abc' });
  vi.stubGlobal('addEventListener', (type: string, fn: (e: Event) => void) =>
    winListeners.set(type, fn),
  );
  vi.stubGlobal('removeEventListener', (type: string) => winListeners.delete(type));
  vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn));
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => idle.push(fn));
  return {
    doc,
    Element: FakeElement,
    scrollingElement,
    observing: () => observing,
    observed: () => observed,
    get clock() {
      return clock;
    },
    /** Time passes without a frame (ms) */
    wait(ms: number) {
      clock += ms;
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
    /** The browser telling of interactions (Event Timing) */
    events(...entries: EventEntry[]) {
      observed!({ getEntries: () => entries.map((e) => ({ entryType: 'event', ...e })) });
    },
    scroll(target: unknown = doc) {
      docListeners.get('scroll')?.({ target } as unknown as Event);
    },
    input(type: string) {
      winListeners.get(type)?.({ type } as unknown as Event);
    },
    /** The page idle: what waits for it runs (after the report's 200 ms) */
    async idle() {
      await new Promise((r) => setTimeout(r, 250));
      const run = idle;
      idle = [];
      for (const f of run) f();
    },
  };
}

function tracer() {
  const spans: { name: string; attributes: Attributes; start: number; end?: number }[] = [];
  const t = {
    startSpan(name: string, options: { startTime: number; attributes: Attributes }) {
      const span = { name, attributes: options.attributes, start: options.startTime } as {
        name: string;
        attributes: Attributes;
        start: number;
        end?: number;
      };
      spans.push(span);
      return {
        end: (at: number) => (span.end = at),
        addEvent: () => {},
      };
    },
  };
  return { spans, tracer: t as unknown as Tracer };
}

/** What traceFrames hands over: the page's attributes, the long frames it saw */
function frameContext(longFrames: LongFrame[] = []): FrameContext {
  return {
    moment: () => ({ path: '/l/abc', focused: true }),
    page: () => ({ 'ensydo.page.phone': true }),
    longFrames: (from, to) =>
      longFrames.filter((f) => f.startTime < to && f.startTime + f.duration > from),
  };
}

/** A tap: pointerdown, pointerup and click of one interaction, shown `duration` ms after */
function tap(id: number, start: number, duration: number, handlerMs = duration / 2) {
  return [
    {
      name: 'pointerdown',
      interactionId: id,
      startTime: start,
      duration: 8,
      processingStart: start + 1,
      processingEnd: start + 2,
    },
    {
      name: 'pointerup',
      interactionId: id,
      startTime: start + 10,
      duration: duration - 10,
      processingStart: start + 14,
      processingEnd: start + 15,
    },
    {
      name: 'click',
      interactionId: id,
      startTime: start + 10,
      duration: duration - 10,
      processingStart: start + 15,
      processingEnd: start + 15 + handlerMs,
    },
  ];
}

let p: ReturnType<typeof page>;
let label: typeof import('./telemetry-span');
let mod: typeof import('./telemetry-interactions');

beforeEach(async () => {
  vi.resetModules();
  p = page();
  label = await import('./telemetry-span');
  mod = await import('./telemetry-interactions');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('interactions', () => {
  it('observes Event Timing from 16 ms on, an interaction’s quick entries too', () => {
    const { tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    expect(p.observing()).toMatchObject({ type: 'event', durationThreshold: 16 });
  });

  it('names an interaction by the action its handler labelled, with its timings', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const start = p.clock;
    // The click's handler, during the interaction
    p.wait(20);
    label.actionLabel('open');
    p.wait(200);
    p.events(...tap(7, start, 180, 120));
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.name).toBe('interaction open');
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.interaction.action': 'open',
      'ensydo.interaction.event': 'pointerup',
      'ensydo.interaction.duration_ms': 170,
      'ensydo.interaction.input_delay_ms': 4,
      'ensydo.interaction.processing_ms': 1,
      'ensydo.interaction.presentation_ms': 165,
      'ensydo.interaction.events': 3,
      'ensydo.page.phone': true,
    });
    // The longest entry's: from its input to the frame that showed it
    expect(spans[0]!.end! - spans[0]!.start).toBe(170);
  });

  it('takes the handler’s own label over one of what it calls', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const start = p.clock;
    p.wait(5);
    label.actionLabel('complete-key');
    label.actionLabel('check');
    p.events(...tap(5, start, 100));
    await p.idle();
    expect(spans[0]!.name).toBe('interaction complete-key');
  });

  it('finds the label of a quick click after a slow pointerdown', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const s0 = p.clock;
    const entries = [
      {
        name: 'pointerdown',
        interactionId: 6,
        startTime: s0,
        duration: 64,
        processingStart: s0 + 1,
        processingEnd: s0 + 50,
      },
      {
        name: 'click',
        interactionId: 6,
        startTime: s0 + 80,
        duration: 24,
        processingStart: s0 + 82,
        processingEnd: s0 + 90,
      },
    ];
    p.wait(85);
    label.actionLabel('open');
    p.events(...entries);
    await p.idle();
    expect(spans[0]!.name).toBe('interaction open');
    expect(spans[0]!.attributes['ensydo.interaction.event']).toBe('pointerdown');
  });

  it('sends no interaction whose entries all came under 40 ms', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    p.events(...tap(8, p.clock, 32));
    await p.idle();
    expect(spans).toHaveLength(0);
  });

  it('tells two interactions apart under load by when their handlers ran', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const s0 = p.clock;
    // The first key's handler runs late (the main thread was busy); the second key came meanwhile.
    p.wait(100);
    label.actionLabel('complete-key');
    p.wait(100);
    label.actionLabel('open');
    const key = (id: number, start: number, from: number, to: number) => ({
      name: 'keydown',
      interactionId: id,
      startTime: start,
      duration: to - start + 16,
      processingStart: from,
      processingEnd: to,
    });
    p.events(key(1, s0, s0 + 99, s0 + 101), key(2, s0 + 50, s0 + 199, s0 + 201));
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['interaction complete-key', 'interaction open']);
  });

  it('spans a held press only from its slowest entry', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const s0 = p.clock;
    const entries = tap(3, s0, 60);
    // Held 400 ms before letting go
    for (const e of entries.slice(1)) {
      e.startTime += 400;
      e.processingStart += 400;
      e.processingEnd += 400;
    }
    p.events(...entries);
    await p.idle();
    expect(spans[0]!.end! - spans[0]!.start).toBe(50);
    expect(spans[0]!.start).toBe(performance.timeOrigin + s0 + 410);
  });

  it('takes the longest entry for the timings (the click whose handler ran long)', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const entries = tap(1, p.clock, 180, 120);
    entries[2]!.duration = 190;
    p.events(...entries);
    await p.idle();
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.interaction.event': 'click',
      'ensydo.interaction.duration_ms': 190,
      'ensydo.interaction.processing_ms': 120,
    });
  });

  it('is named by its event without a label, and a label from before it is not its', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.actionLabel('open');
    p.wait(500);
    const target = new p.Element('task-row');
    p.events({
      name: 'keydown',
      interactionId: 3,
      startTime: p.clock,
      duration: 64,
      processingStart: p.clock + 2,
      processingEnd: p.clock + 40,
      target,
    });
    await p.idle();
    expect(spans[0]!.name).toBe('interaction keydown');
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.interaction.action': '',
      'ensydo.interaction.target': 'task-row',
    });
  });

  it('leaves out what is not a tap, click or key press (interactionId 0)', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    p.events({
      name: 'pointermove',
      interactionId: 0,
      startTime: p.clock,
      duration: 120,
      processingStart: p.clock,
      processingEnd: p.clock + 100,
    });
    await p.idle();
    expect(spans).toHaveLength(0);
  });

  it('carries the long frames during it, with their scripts', async () => {
    const { spans, tracer: t } = tracer();
    const start = p.clock;
    const long: LongFrame = {
      startTime: start + 5,
      duration: 150,
      blockingDuration: 100,
      styleAndLayoutStart: 0,
      scripts: [],
    };
    const before: LongFrame = { ...long, startTime: start - 500 };
    mod.traceInteractions(t, frameContext([before, long]));
    p.events(...tap(2, start, 180));
    await p.idle();
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.interaction.long_frames.count': 1,
      'ensydo.interaction.long_frames.max_ms': 150,
    });
  });

  it('sends no interaction across a sleep (a frame of over 10 s)', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    p.events(...tap(4, p.clock, 20_000));
    await p.idle();
    expect(spans).toHaveLength(0);
  });

  it('sends at most 30 a minute', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    for (let i = 1; i <= 40; i++) p.events(...tap(i, p.clock + i * 300, 100));
    await p.idle();
    expect(spans).toHaveLength(30);
  });

  it('keeps no labels while telemetry is off, and stops observing', async () => {
    const { spans, tracer: t } = tracer();
    const stop = mod.traceInteractions(t, frameContext());
    stop();
    expect(p.observed()).toBeNull();
    // Labelling with telemetry off is a no-op
    expect(() => label.actionLabel('open')).not.toThrow();
    expect(() => label.dragLabel('drag-row', true)).not.toThrow();
    p.draw(16, 16);
    await p.idle();
    expect(spans).toHaveLength(0);
  });
});

describe('scroll and drag', () => {
  it('measures a scroll from its first scroll event to its last, with the jank', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    const list = new p.Element('task-list');
    const row = { getBoundingClientRect: () => ({ height: 40 }) };
    list.rows = [row, row];
    p.input('touchmove');
    p.scroll(list);
    // 4 frames, one of 120 ms (rows built), a scroll event with each
    for (const ms of [16, 120, 16, 17]) {
      p.draw(ms);
      p.scroll(list);
    }
    list.scrollTop = 400;
    list.rows = [row, row, row, row, row];
    // No more scroll events: it ends, its trailing frames left out
    p.draw(16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16);
    await p.idle();
    expect(spans).toHaveLength(1);
    expect(spans[0]!.name).toBe('scroll task-list');
    expect(spans[0]!.attributes).toMatchObject({
      'ensydo.gesture.kind': 'scroll',
      'ensydo.gesture.input': 'touch',
      'ensydo.gesture.frames': 4,
      'ensydo.gesture.frames_over_50ms': 1,
      'ensydo.gesture.frames_over_100ms': 1,
      'ensydo.gesture.frame_max_ms': 120,
      'ensydo.scroll.distance_px': 400,
      'ensydo.scroll.rows_into_view': 10,
      'ensydo.scroll.rows_built': 3,
      'ensydo.page.phone': true,
    });
  });

  it('calls a scroll of the page with no input before it the app’s', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    p.scroll();
    p.draw(16);
    p.scroll();
    p.draw(16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16);
    await p.idle();
    expect(spans[0]!.name).toBe('scroll page');
    expect(spans[0]!.attributes['ensydo.gesture.input']).toBe('');
  });

  it('measures a drag from its start to its drop, and names the drop’s interaction', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    p.draw(16, 16, 70, 16);
    const dropAt = p.clock;
    label.dragLabel('drop', false);
    p.draw(16);
    p.events({
      name: 'pointerup',
      interactionId: 9,
      startTime: dropAt - 1,
      duration: 90,
      processingStart: dropAt - 0.5,
      processingEnd: dropAt + 30,
    });
    await p.idle();
    const names = spans.map((s) => s.name).sort();
    expect(names).toEqual(['drag drag-row', 'interaction drop']);
    const drag = spans.find((s) => s.name === 'drag drag-row')!;
    expect(drag.attributes).toMatchObject({
      'ensydo.gesture.kind': 'drag',
      'ensydo.gesture.frames_over_50ms': 1,
      'ensydo.gesture.frames_over_100ms': 0,
    });
  });

  it('names a cancelled drag’s input, and a drop after a drag cut off', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    for (let i = 0; i < 520; i++) p.draw(16);
    const s0 = p.clock;
    label.dragLabel('drop', false);
    p.events({
      name: 'pointerup',
      interactionId: 2,
      startTime: s0 - 1,
      duration: 60,
      processingStart: s0 - 0.5,
      processingEnd: s0 + 1,
    });
    p.wait(1000);
    label.dragLabel('drag-row', true);
    p.draw(16, 16);
    const s1 = p.clock;
    label.dragLabel('drag-cancel', false);
    p.events({
      name: 'keydown',
      interactionId: 3,
      startTime: s1 - 1,
      duration: 60,
      processingStart: s1 - 0.5,
      processingEnd: s1 + 1,
    });
    p.draw(16);
    await p.idle();
    expect(spans.map((s) => s.name).sort()).toEqual([
      'drag drag-row',
      'drag drag-row',
      'interaction drag-cancel',
      'interaction drop',
    ]);
  });

  it('leaves the scrolling during a drag to the drag', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    p.scroll(new p.Element('task-list'));
    p.draw(16, 16);
    p.scroll(new p.Element('task-list'));
    label.dragLabel('drop', false);
    p.draw(16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16);
    await p.idle();
    expect(spans.map((s) => s.name)).toEqual(['drag drag-row']);
  });

  it('cuts a drag off after 8 s and says so', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    for (let i = 0; i < 520; i++) p.draw(16);
    await p.idle();
    expect(spans[0]!.attributes['ensydo.gesture.capped']).toBe(true);
  });

  it('sends no gesture drawn by a window the system throttles', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    p.draw(1000, 1000, 1000);
    label.dragLabel('drop', false);
    p.draw(1000);
    await p.idle();
    expect(spans).toHaveLength(0);
  });

  it('stops a gesture hidden meanwhile without a span', async () => {
    const { spans, tracer: t } = tracer();
    mod.traceInteractions(t, frameContext());
    label.dragLabel('drag-row', true);
    p.draw(16, 16);
    p.doc.hidden = true;
    p.draw(16);
    await p.idle();
    expect(spans).toHaveLength(0);
  });
});

describe('gestureFrames', () => {
  it('needs two frames and none across a sleep', () => {
    expect(mod.gestureFrames([100])).toBeNull();
    expect(mod.gestureFrames([0, 16, 20_000])).toBeNull();
    expect(mod.gestureFrames([0, 16, 32])).toMatchObject({ 'ensydo.gesture.frames': 2 });
  });
});
