/**
 * What a motion costs the main thread, from a Chrome trace of it (s4KzDBsE, EgLKdD4K): for any
 * stretch of a motion-lab scenario (an action, a drag, several), the frames the page drew and the
 * main thread's work in them, split by kind (our script, style, layout, paint, compositing), the
 * animations Chrome couldn't hand to the compositor, and the longest tasks with what they were.
 *
 * Wall-clock milliseconds on a loaded box say little; a spec compares them with a reference
 * measured in the same page and the same run (`cost.spec`), and counts what doesn't depend on the
 * box's speed (paints, layouts, main-thread animations).
 *
 * ```ts
 * const cost = await frameCost(stage, async () => { await stage.act('open'); await stage.settled(); });
 * console.log(costLine('open', cost));
 * ```
 */
import type { Browser } from '@playwright/test';
import type { Stage } from './stage';

type TraceEvent = {
  name: string;
  cat: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  id2?: { local?: string };
  args?: {
    tileData?: { tileId?: { id_ref?: string }; layerId?: number };
    name?: string;
    data?: Record<string, unknown> & {
      type?: string;
      functionName?: string;
      url?: string;
      lineNumber?: number;
      compositeFailed?: number;
      unsupportedProperties?: string[];
      animationName?: string;
      id?: string;
    };
    beginData?: { stackTrace?: unknown };
    elementCount?: number;
  };
};

/** The main thread's work by kind, ms */
export interface Breakdown {
  script: number;
  style: number;
  layout: number;
  paint: number;
  composite: number;
  gc: number;
  other: number;
}

/**
 * An animation Chrome didn't hand to the compositor: its property (`?` for a Web Animation of
 * several, or of one Chrome doesn't name), its element, and Chrome's reason (its
 * `CompositorAnimations::FailureReason` bits)
 */
export interface MainAnimation {
  property: string;
  node: string;
  reason: number;
}

/** Chrome's reason for an animation of an element not drawn (hidden, or opacity 0): no cost */
const UNSEEN = 1 << 17;

/**
 * Layout on purpose, declared (`animateLayout`, docs/motion.md "Declared exceptions"): the ride's
 * title letter spacing (kG4tUG1J), whenever its row's title is another width
 */
const DECLARED = new Set(['letter-spacing']);
/**
 * Paint-only state changes the docs keep in CSS (docs/motion.md "CSS state transitions stay CSS":
 * colours), and SVG strokes drawn on (the check-off's tick and time ring: an approved design, and
 * no compositor draws a stroke)
 */
const PAINT_ONLY =
  /^(color|background-color|fill|stroke|outline-color|border-(top|right|bottom|left)-color|stroke-dashoffset)$/;

/**
 * Those of `c`'s main-thread animations that cost frames: not those of elements nobody sees, nor
 * `visibility` (a switch, not a motion), nor declared layout exceptions, nor paint-only colours and strokes
 */
export const drawnOnMain = (c: FrameCost) =>
  c.mainAnimations.filter(
    (a) =>
      !(a.reason & UNSEEN) &&
      a.property !== 'visibility' &&
      !DECLARED.has(a.property) &&
      !a.property.split(' ').every((p) => PAINT_ONLY.test(p)),
  );

export interface FrameCost {
  /** Gaps between the page's frames (rAF), ms, in order */
  frames: number[];
  /** The longest gap, ms */
  longest: number;
  /** Frames over 1.5 vsync (25 ms at 60 Hz) */
  long: number;
  /** All of the main thread's tasks in the stretch, ms, and by kind */
  busy: number;
  by: Breakdown;
  /** Counts that don't depend on the box's speed */
  layouts: number;
  paints: number;
  /** Paints in the middle half between the first and the last (none when the compositor plays it) */
  midPaints: number;
  /** Area painted, in screen px (each Paint's layer clip), summed */
  painted: number;
  /**
   * The most times one tile of a layer was drawn (rastered) in the stretch. A layer drawn once and
   * moved by the compositor draws each tile once; a clip-path played on the compositor draws its
   * mask again on every frame (jlmcOMlQ: the phone card's morph, 5–17 times a tile), which a
   * phone's GPU can't keep up with at 120 Hz.
   */
  redrawn: number;
  /** Animations Chrome played on the main thread (not composited) */
  mainAnimations: MainAnimation[];
  /** The five longest tasks: ms, and their biggest parts */
  tasks: { ms: number; at: number; top: string }[];
  /** Off the main thread, ms: the compositor, raster workers, the GPU process */
  offMain: Record<string, number>;
  /** How long the stretch took, ms */
  span: number;
}

const SCRIPT = new Set([
  'FunctionCall',
  'EvaluateScript',
  'EventDispatch',
  'TimerFire',
  'FireAnimationFrame',
  'FireIdleCallback',
  'v8.compile',
  'v8.callFunction',
  'RunMicrotasks',
  'V8.Execute',
  'ParseHTML',
]);
const STYLE = new Set(['UpdateLayoutTree', 'RecalculateStyles', 'ScheduleStyleRecalculation']);
const LAYOUT = new Set(['Layout']);
const PAINT = new Set(['Paint', 'PrePaint', 'PaintImage', 'RasterTask', 'Decode Image']);
const COMPOSITE = new Set([
  'Layerize',
  'UpdateLayer',
  'Commit',
  'CompositeLayers',
  'UpdateLayerTree',
]);
const GC = new Set([
  'MinorGC',
  'MajorGC',
  'V8.GCScavenger',
  'V8.GCFinalizeMC',
  'BlinkGC.AtomicPhase',
]);

function kind(name: string): keyof Breakdown | null {
  if (SCRIPT.has(name)) return 'script';
  if (STYLE.has(name)) return 'style';
  if (LAYOUT.has(name)) return 'layout';
  if (PAINT.has(name)) return 'paint';
  if (COMPOSITE.has(name)) return 'composite';
  if (GC.has(name)) return 'gc';
  return null;
}

/**
 * Self time per kind inside [ts, ts+dur] of one thread's complete events (`X`), nested by time:
 * each event's time minus its children's.
 */
function selfTimes(events: TraceEvent[]): Map<TraceEvent, number> {
  const sorted = [...events].sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
  const self = new Map<TraceEvent, number>();
  const stack: TraceEvent[] = [];
  for (const e of sorted) {
    while (stack.length && stack.at(-1)!.ts + (stack.at(-1)!.dur ?? 0) <= e.ts) stack.pop();
    const parent = stack.at(-1);
    if (parent) self.set(parent, (self.get(parent) ?? 0) - (e.dur ?? 0));
    self.set(e, (self.get(e) ?? 0) + (e.dur ?? 0));
    stack.push(e);
  }
  return self;
}

/** Plays `run` (an action, a drag) under a trace and returns what it cost the main thread */
export async function frameCost(
  stage: Stage,
  run: () => Promise<unknown>,
  browser: Browser | null = stage.page.context().browser(),
): Promise<FrameCost> {
  const { page } = stage;
  if (!browser) throw new Error('frameCost: no browser to trace in');
  const frames = await stage.watch(() => performance.now());
  await browser.startTracing(page, {
    categories: [
      'devtools.timeline',
      'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.frame',
      'blink.animations',
      'v8',
    ],
  });
  const marks = await page.evaluate(() => performance.now());
  await run();
  const end = await page.evaluate(() => performance.now());
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const times = (await frames()).filter((t) => t >= marks && t <= end);
  const gaps = times.slice(1).map((t, i) => t - times[i]!);

  const events = trace.traceEvents;
  const main = events.find(
    (e) => e.name === 'thread_name' && e.ph === 'M' && e.args?.name === 'CrRendererMain',
  );
  // The page's renderer: the one whose main thread ran our frames (most FireAnimationFrame).
  const renderers = events.filter(
    (e) => e.name === 'thread_name' && e.ph === 'M' && e.args?.name === 'CrRendererMain',
  );
  const busiest = renderers
    .map((r) => ({
      r,
      n: events.filter((e) => e.pid === r.pid && e.tid === r.tid && e.name === 'FireAnimationFrame')
        .length,
    }))
    .sort((a, b) => b.n - a.n)[0]?.r;
  const thread = busiest ?? main;
  if (!thread) throw new Error('frameCost: no renderer main thread in the trace');
  const on = events.filter(
    (e) => e.pid === thread.pid && e.tid === thread.tid && e.ph === 'X' && e.dur !== undefined,
  );
  const tasks = on.filter(
    (e) => e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask',
  );
  const self = selfTimes(on);
  const by: Breakdown = { script: 0, style: 0, layout: 0, paint: 0, composite: 0, gc: 0, other: 0 };
  for (const [e, t] of self) {
    if (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') continue;
    by[kind(e.name) ?? 'other'] += t / 1000;
  }
  const busy = tasks.reduce((n, e) => n + (e.dur ?? 0), 0) / 1000;

  // The longest tasks and their heaviest named parts (a function's name and file, or the kind).
  const longest = [...tasks].sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).slice(0, 5);
  const parts = (t: TraceEvent) => {
    const inside = on.filter(
      (e) => e !== t && e.ts >= t.ts && e.ts + (e.dur ?? 0) <= t.ts + (t.dur ?? 0),
    );
    const sum = new Map<string, number>();
    for (const e of inside) {
      const d = e.args?.data;
      const label =
        e.name === 'FunctionCall' && d?.functionName
          ? `fn ${d.functionName}@${String(d.url ?? '')
              .split('/')
              .pop()}:${String(d.lineNumber ?? '')}`
          : e.name === 'EventDispatch'
            ? `event ${d?.type ?? ''}`
            : e.name === 'TimerFire'
              ? 'timer'
              : e.name;
      sum.set(label, (sum.get(label) ?? 0) + (self.get(e) ?? 0) / 1000);
    }
    const restyled = inside
      .filter((e) => e.name === 'UpdateLayoutTree')
      .reduce((n, e) => n + Number(e.args?.elementCount ?? e.args?.data?.elementCount ?? 0), 0);

    return (
      (restyled ? `${restyled} restyled; ` : '') +
      [...sum]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([k, v]) => `${k} ${v.toFixed(1)}`)
        .join(', ')
    );
  };

  const paintEvents = on.filter((e) => e.name === 'Paint');
  // In the middle half between the first paint and the last: a motion the compositor plays
  // paints as it starts and as it ends, one the main thread plays on every frame between.
  const first = paintEvents[0]?.ts ?? 0;
  const last = paintEvents.at(-1)?.ts ?? 0;
  const midPaints = paintEvents.filter(
    (e) => e.ts > first + (last - first) / 4 && e.ts < last - (last - first) / 4,
  ).length;
  const painted = paintEvents.reduce((n, e) => {
    const clip = e.args?.data?.clip as number[] | undefined;
    if (!clip || clip.length < 8) return n;
    const xs = [clip[0]!, clip[2]!, clip[4]!, clip[6]!];
    const ys = [clip[1]!, clip[3]!, clip[5]!, clip[7]!];
    return n + (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  }, 0);

  // Tiles drawn again and again (raster workers: by the tile, in the page's renderer).
  const perTile = new Map<string, number>();
  for (const e of events) {
    if (e.name !== 'RasterTask' || e.ph !== 'X' || e.pid !== thread.pid) continue;
    if (e.ts < (tasks[0]?.ts ?? 0)) continue;
    // (By its layer too: Chrome hands a gone tile's address to a new one.)
    const td = e.args?.tileData;
    const id = td?.tileId?.id_ref && `${td.layerId}:${td.tileId.id_ref}`;
    if (id) perTile.set(id, (perTile.get(id) ?? 0) + 1);
  }
  const redrawn = Math.max(0, ...perTile.values());

  // Each animation's begin event names it (its property, its element); the failure events
  // that say it went to the main thread carry the same id. That id is an address Chrome hands
  // out again once an animation is gone: a failure belongs to the latest begin with its id
  // (and process) before it, not to any (that named the wrong element, EgLKdD4K's gate fix).
  const begun = new Map<string, TraceEvent>();
  const seen = new Set<string>();
  const mainAnimations: MainAnimation[] = [];
  const byTime = events.filter((e) => e.name === 'Animation').sort((a, b) => a.ts - b.ts);
  for (const e of byTime) {
    const id = e.id2?.local ? `${e.pid}:${e.id2.local}` : null;
    if (e.ph === 'b' && id) begun.set(id, e);
    if (!e.args?.data?.compositeFailed) continue;
    const b = id ? begun.get(id)?.args?.data : undefined;
    // (Its tag and first classes: ids are made per run, `bits-c134`)
    const node = String(b?.nodeName ?? '?')
      .replace(/ id='[^']*'/, '')
      // (Not Svelte's scoping class: it changes with its component's CSS)
      .replace(
        / class='([^']*)'/,
        (_, c: string) =>
          `.${c
            .split(' ')
            .filter((k) => !k.startsWith('svelte-'))
            .slice(0, 3)
            .join('.')}`,
      )
      .slice(0, 60);
    const property =
      (e.args.data.unsupportedProperties ?? []).join(' ') || String(b?.displayName || '?');
    const a = { property, node, reason: e.args.data.compositeFailed };
    const key = JSON.stringify(a);
    if (seen.has(key)) continue;
    seen.add(key);
    mainAnimations.push(a);
  }

  // Off the main thread: the renderer's compositor and raster threads, the GPU process.
  const threadNames = new Map<string, string>();
  for (const e of events)
    if (e.name === 'thread_name' && e.ph === 'M')
      threadNames.set(`${e.pid}:${e.tid}`, e.args?.name ?? '');
  const offMain: Record<string, number> = {};
  const t0 = tasks[0]?.ts ?? 0;
  for (const e of events) {
    if (e.ph !== 'X' || (e.name !== 'RunTask' && e.name !== 'ThreadControllerImpl::RunTask'))
      continue;
    if (e.ts < t0) continue;
    const n = threadNames.get(`${e.pid}:${e.tid}`) ?? '';
    const k = /^CrGpuMain|^VizCompositorThread/.test(n)
      ? 'gpu'
      : /^Compositor$/.test(n) && e.pid === thread.pid
        ? 'compositor'
        : /TileWorker|Raster/.test(n)
          ? 'raster'
          : null;
    if (k) offMain[k] = (offMain[k] ?? 0) + (e.dur ?? 0) / 1000;
  }

  return {
    offMain,
    frames: gaps,
    longest: Math.max(0, ...gaps),
    long: gaps.filter((g) => g > 25).length,
    busy,
    by,
    layouts: on.filter((e) => e.name === 'Layout').length,
    paints: paintEvents.length,
    midPaints,
    painted,
    redrawn,
    mainAnimations,
    tasks: longest.map((t) => ({
      ms: (t.dur ?? 0) / 1000,
      at: (t.ts - (tasks[0]?.ts ?? t.ts)) / 1000,
      top: parts(t),
    })),
    span: end - marks,
  };
}

/**
 * Until no animation runs (polled every 100 ms, so it costs the frames nothing: the stage's own
 * `settled()` samples every element every frame, ~10 ms a frame at 4×), then 200 ms more
 */
export async function quiet(stage: Stage) {
  // (An endless animation on the stage would never let this end: it times out after 30 s.)
  // (Not a countdown's ring, `data-not-motion`: it runs until what it counts down has gone by
  // itself, and the next step finds nothing to do.)
  // (What a gesture starts may begin a frame or two after it: a Back's popstate.)
  await stage.page.waitForTimeout(150);
  await stage.page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some(
          (a) =>
            a.playState === 'running' &&
            a.timeline instanceof DocumentTimeline &&
            !(a.effect as KeyframeEffect | null)?.target?.closest('[data-not-motion]'),
        ),
    null,
    { polling: 100, timeout: 30_000 },
  );
  await stage.page.waitForTimeout(200);
}

/** One line per stretch, for logs and the task */
export function costLine(name: string, c: FrameCost) {
  const r = (n: number) => n.toFixed(0);
  return [
    `${name}: ${r(c.span)} ms, ${c.frames.length} frames, longest ${r(c.longest)} ms, ${c.long} over 25 ms`,
    `  main thread ${r(c.busy)} ms: script ${r(c.by.script)}, style ${r(c.by.style)}, layout ${r(c.by.layout)} (${c.layouts}×), paint ${r(c.by.paint)} (${c.paints}×, ${c.midPaints} midway, a tile drawn up to ${c.redrawn}×), composite ${r(c.by.composite)}, gc ${r(c.by.gc)}, other ${r(c.by.other)}`,
    `  off it: ${Object.entries(c.offMain)
      .map(([k, v]) => `${k} ${r(v)}`)
      .join(', ')}`,
    ...(c.mainAnimations.length
      ? [
          `  on the main thread: ${c.mainAnimations.map((a) => `${a.property} on ${a.node} (${a.reason})`).join('; ')}`,
        ]
      : []),
    ...c.tasks.slice(0, 3).map((t) => `  task ${t.ms.toFixed(1)} ms at +${r(t.at)}: ${t.top}`),
  ].join('\n');
}
