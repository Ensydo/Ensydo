/**
 * What an interaction costs before its first frame (y8zXnYox): from the input that starts it (a
 * tap, a key, Back) to the end of the first frame the page draws after it, the elements the browser
 * restyled and the elements the app built, and whether a motion has begun by then.
 *
 * Counted, not timed: a loaded runner's milliseconds say little, but a tap that restyles 1500
 * elements and builds 400 is slow on every phone (a Galaxy S23 spent ~15–25 ms per 50 ms of it
 * at 4× here). `first-frame.spec.ts` holds each interaction to a budget of these counts.
 *
 * ```ts
 * const c = await firstFrame(stage, 'open');
 * console.log(firstFrameLine('open', c)); // open: 412 restyled (3×), 96 built, …
 * ```
 *
 * `why: true` also traces Chrome's style invalidations: what made it restyle what (for finding
 * the cause, not for checks: it slows the page down).
 */
import { wasmWrapper } from '../src/lib/motion-lab/scale-verdict';
import type { MotionAction } from '../src/lib/motion-lab/scenarios';
import type { Stage } from './stage';

type TraceEvent = {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  id?: string;
  args?: {
    elementCount?: number;
    data?: Record<string, unknown> & {
      type?: string;
      elementCount?: number;
      message?: string;
      nodeName?: string;
      reason?: string;
      invalidationList?: { classes?: string[]; attribute?: string; id?: string }[];
    };
  };
};

export interface FirstFrame {
  /** Elements restyled from the input to the end of the first frame after it */
  restyled: number;
  /** Style recalculations in that time */
  restyles: number;
  /** Layouts in that time */
  layouts: number;
  /** Elements the app added to the page in that time (each added subtree counted whole) */
  built: number;
  /** Whether the interaction started an animation or a CSS transition (within 60 frames; of `within`'s) */
  moving: boolean;
  /** The frame after its last input that drew that animation's start (1: the first) */
  frames: number;
  /** Whether what it animates is drawn (not `visibility: hidden`, not display none) */
  visible: boolean;
  /** From the input to the end of that frame, ms (at the throttled CPU; for logs only) */
  ms: number;
  /**
   * The page's own script in that time, ms (at the throttled CPU): event handlers, timers, frame
   * callbacks, microtasks, less the style and layout they forced (`forced`). What the tap's own
   * code costs before anything moves (vqIA5OV6). (An event's dispatch holds the browser's own
   * default actions too, a focus: a few ms.)
   */
  script: number;
  /** Style and layout our script forced (read before the frame), ms */
  forced: number;
  /**
   * With `profile`: where that script's time went, from the CPU profile's samples: each
   * function's own time (`self`) and with what it called (`total`), the most first, ms
   */
  top?: { self: [string, number][]; total: [string, number][] };
  /**
   * With `profile`: every function's time with what it called, ms, keyed by where it is
   * (`name@file:line:column`, so a minified build's functions stay apart): what the scale budget
   * compares
   */
  fns?: Record<string, number>;
  /** With `why`: the most frequent reasons Chrome gave for restyling, with how often */
  why?: [string, number][];
}

/** Input events that start an interaction (a tap, a click, a key, Back) */
const INPUT = new Set([
  'touchstart',
  'touchend',
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'keydown',
  'keyup',
  'popstate',
]);

/** Does `action` with real input and counts what it costs before its first frame */
export async function firstFrame(
  stage: Stage,
  action: MotionAction,
  {
    why = false,
    within,
    profile = false,
  }: {
    why?: boolean;
    /** Samples the CPU too, for `top` (a little slower) */
    profile?: boolean;
    /** The motion is an animation of this or of what's in it (a selector); else any */
    within?: string;
  } = {},
): Promise<FirstFrame> {
  const { page } = stage;
  const browser = page.context().browser();
  if (!browser) throw new Error('firstFrame: no browser to trace in');
  // In the page: every subtree the app adds, counted (a console.timeStamp the trace keeps, so it
  // can be placed in time); the input; and the motion's first animation (`play()` makes every
  // one with `Element.animate`, docs/motion.md), marked as it's made, its frame counted. Nothing
  // here reads styles or layout before that frame is drawn (`getAnimations()` would restyle).
  await page.evaluate(
    ({ types, within }) => {
      type FF = {
        moving?: boolean;
        frames: number;
        visible: boolean;
        done: boolean;
        off: () => void;
      };
      const w = window as unknown as { __ff?: FF };
      w.__ff?.off();
      const observer = new MutationObserver((records) => {
        let n = 0;
        for (const r of records)
          for (const node of r.addedNodes)
            if (node instanceof Element) n += 1 + node.getElementsByTagName('*').length;
        if (n) console.timeStamp(`ff-built ${n}`);
      });
      observer.observe(document, { childList: true, subtree: true });
      let stopped = false;
      let started = false;
      /** Frames since the latest input (counted at each frame's callbacks) */
      let tick = 0;
      /** In a frame's callbacks (rAF, ResizeObserver): what's made there, that frame draws */
      let inFrame = false;
      let moved: { el: Element; tick: number } | null = null;
      /** Whether it shows has been read (`visible`) */
      let seen = false;
      const ff: FF = {
        moving: undefined,
        frames: 0,
        visible: false,
        done: false,
        off: () => {
          stopped = true;
          observer.disconnect();
          Element.prototype.animate = animate;
          removeEventListener('transitionrun', transition, { capture: true });
          for (const t of types) removeEventListener(t, input, { capture: true });
          navigation.removeEventListener('navigate', traverse);
        },
      };
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (
        this: Element,
        ...args: Parameters<Element['animate']>
      ) {
        if (started && !moved && (!within || this.closest(within))) {
          console.timeStamp('ff-moving');
          moved = { el: this, tick };
          ff.frames = inFrame ? Math.max(1, tick) : tick + 1;
        }
        return animate.apply(this, args);
      };
      // A CSS transition of what moves (a BottomSheet's slide, gKHkGl2Q): its transform or
      // opacity, on `within` itself (or a sheet), not a button's colour inside it. Its
      // `transitionrun` comes in a frame's own update, before that frame's callbacks: counted as
      // that frame's when the tap made it (a style read in the tap, as BottomSheet's open does); one
      // the frame's own style makes is reported a frame late.
      const transition = (e: Event) => {
        const el = e.target;
        if (!started || moved || !(el instanceof Element)) return;
        const { propertyName } = e as TransitionEvent;
        if (propertyName !== 'transform' && propertyName !== 'opacity') return;
        if (!el.matches(within ?? '[data-sheet]')) return;
        console.timeStamp('ff-moving');
        moved = { el, tick: tick + 1 };
        ff.frames = tick + 1;
      };
      addEventListener('transitionrun', transition, { capture: true });
      const frame = () =>
        requestAnimationFrame(() => {
          if (stopped) return;
          tick++;
          inFrame = true;
          setTimeout(() => (inFrame = false));
          // Whether it shows, once its own frame is drawn: frames later a busy machine's sheet had
          // slid away and was gone (phone-list-habit, xDzlhfj8). (Restyles from here aren't counted.)
          if (moved && !seen && tick >= ff.frames) {
            seen = true;
            const { el } = moved;
            setTimeout(() => (ff.visible = el.checkVisibility({ visibilityProperty: true })));
          }
          // Two frames past the motion's (drawn by then), or 60 without one: done.
          if (moved ? tick >= moved.tick + 3 : tick > 60)
            return setTimeout(() => {
              ff.moving = !!moved;
              ff.done = true;
            });
          frame();
        });
      function input() {
        // (In the trace: where the interaction starts, and its last input.)
        console.timeStamp('ff-input');
        if (!moved) tick = 0;
        if (!started) frame();
        started = true;
      }
      for (const t of types) addEventListener(t, input, { capture: true });
      // Back and Forward: the page's own popstate listeners, there before ours, run before ours
      // does (in the order they were added, capture or not), and one that starts the motion
      // there (the card closing on Back) would be over before the input was seen. A traversal's
      // `navigate` comes before its popstate.
      const traverse = (e: NavigateEvent) => {
        if (e.navigationType === 'traverse' && types.includes('popstate')) input();
      };
      navigation.addEventListener('navigate', traverse);
      w.__ff = ff;
    },
    { types: [...INPUT], within: within ?? null },
  );

  await browser.startTracing(page, {
    categories: [
      'devtools.timeline',
      'disabled-by-default-devtools.timeline',
      ...(why
        ? [
            'disabled-by-default-devtools.timeline.invalidationTracking',
            'disabled-by-default-devtools.timeline.stack',
          ]
        : []),
      ...(profile ? ['v8.execute', 'disabled-by-default-v8.cpu_profiler'] : []),
    ],
  });
  await stage.act(action);
  // Until two frames past the motion's first (or 60 without one).
  await page.waitForFunction(
    () => (window as unknown as { __ff: { done: boolean } }).__ff.done,
    null,
    { polling: 50, timeout: 30_000 },
  );
  const { moving, frames, visible } = await page.evaluate(() => {
    const w = window as unknown as {
      __ff?: { moving: boolean; frames: number; visible: boolean; off: () => void };
    };
    const { moving, frames, visible } = w.__ff!;
    w.__ff!.off();
    delete w.__ff;
    return { moving, frames, visible };
  });
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };

  const events = trace.traceEvents;
  const inputs = events.filter(
    (e) => e.name === 'TimeStamp' && e.args?.data?.message === 'ff-input',
  );
  if (!inputs.length) throw new Error(`firstFrame ${action}: no input in the trace`);
  // The page's main thread: the one the input went to.
  const { pid, tid } = inputs[0]!;
  const on = events.filter((e) => e.pid === pid && e.tid === tid);
  const start = inputs[0]!.ts;
  const lastAt = inputs.at(-1)!.ts;
  const movingAt = events.find(
    (e) => e.name === 'TimeStamp' && e.args?.data?.message === 'ff-moving',
  )?.ts;
  // The frame that drew the motion's start: the first after it was seen (with none, the first
  // after the input). Its Paint, or with nothing to paint, its commit.
  const after = movingAt ?? lastAt;
  const drawn = on
    .filter((e) => (e.name === 'Paint' || e.name === 'Commit') && e.ts > after)
    .sort((a, b) => a.ts - b.ts)[0];
  if (!drawn) throw new Error(`firstFrame ${action}: no frame drawn after the input`);
  const end = drawn.ts + (drawn.dur ?? 0);
  const inside = (e: TraceEvent) => e.ts >= start && e.ts <= end;

  const restyles = on.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X' && inside(e));
  const restyled = restyles.reduce(
    (n, e) => n + Number(e.args?.elementCount ?? e.args?.data?.elementCount ?? 0),
    0,
  );
  const built = on
    .filter((e) => e.name === 'TimeStamp' && inside(e))
    .map((e) => /^ff-built (\d+)$/.exec(String(e.args?.data?.message ?? ''))?.[1])
    .reduce((n, m) => n + Number(m ?? 0), 0);
  const layouts = on.filter((e) => e.name === 'Layout' && e.ph === 'X' && inside(e)).length;

  let reasons: [string, number][] | undefined;
  if (why) {
    const count = new Map<string, number>();
    for (const e of on) {
      if (!inside(e)) continue;
      const d = e.args?.data;
      if (!d) continue;
      if (
        e.name === 'StyleRecalcInvalidationTracking' ||
        e.name === 'StyleInvalidatorInvalidationTracking'
      ) {
        const what = (d.invalidationList ?? [])
          .map((i) => i.attribute ?? (i.classes ? `.${i.classes.join('.')}` : (i.id ?? '')))
          .join(' ');
        const node = String(d.nodeName ?? '?')
          .replace(/ id='[^']*'/, '')
          .slice(0, 50);
        const k = `${String(d.reason ?? e.name)} ${what} @ ${node}`;
        count.set(k, (count.get(k) ?? 0) + 1);
      }
    }
    reasons = [...count].sort((a, b) => b[1] - a[1]).slice(0, 12);
    // And each restyle of many: how many, and what forced it (a script's read) or the frame's own,
    // with what marked most of it since the restyle before (gKHkGl2Q).
    let since = start;
    for (const e of restyles) {
      const n = Number(e.args?.elementCount ?? e.args?.data?.elementCount ?? 0);
      const from = since;
      since = e.ts + (e.dur ?? 0);
      if (n < 8) continue;
      const marked = new Map<string, number>();
      for (const f of on) {
        if (f.ts < from || f.ts > e.ts + (e.dur ?? 0)) continue;
        if (
          f.name !== 'StyleInvalidatorInvalidationTracking' &&
          f.name !== 'StyleRecalcInvalidationTracking'
        )
          continue;
        const d = f.args?.data;
        if (!d || d.reason === 'Related style rule') continue;
        const what = (d.invalidationList ?? [])
          .map(
            (i) =>
              i.attribute ?? (i.classes ? `.${i.classes.slice(0, 2).join('.')}` : (i.id ?? '')),
          )
          .join(' ');
        const k = `${String(d.reason ?? f.name)} ${what}`.slice(0, 110);
        marked.set(k, (marked.get(k) ?? 0) + 1);
      }
      const top = [...marked]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, m]) => `${m}× ${k}`)
        .join(' | ');
      const stack = (
        (
          e.args as {
            beginData?: {
              stackTrace?: { functionName: string; url: string; lineNumber: number }[];
            };
          }
        )?.beginData?.stackTrace ?? []
      )
        .slice(0, 4)
        .map(
          (f) =>
            `${f.functionName || '?'}@${f.url.split('/').pop()?.split('?')[0]}:${f.lineNumber}`,
        )
        .join(' < ');
      // (Else the script it ran in: the innermost function call around it)
      const around = on
        .filter(
          (f) =>
            f.name === 'FunctionCall' && f.ts <= e.ts && f.ts + (f.dur ?? 0) >= e.ts + (e.dur ?? 0),
        )
        .sort((a, b) => b.ts - a.ts)[0]?.args?.data;
      const fn = around
        ? `in ${String(around.functionName || '?')}@${
            String(around.url ?? '')
              .split('/')
              .pop()
              ?.split('?')[0]
          }:${String(around.lineNumber ?? '')}`
        : '(frame)';
      reasons.push([
        `restyle +${((e.ts - start) / 1000).toFixed(0)} ms ${stack || fn}${top ? `\n        marked by ${top}` : ''}`,
        n,
      ]);
    }
  }

  const { script, forced } = scriptTime(on, start, end);
  return {
    restyled,
    restyles: restyles.length,
    layouts,
    built,
    moving,
    frames,
    visible,
    ms: (end - start) / 1000,
    script,
    forced,
    ...(profile ? profiled(events, pid, tid, start, end) : {}),
    ...(reasons ? { why: reasons } : {}),
  };
}

/** Trace events that run the page's script (each may hold others: counted once) */
const SCRIPT = new Set([
  'EventDispatch',
  'FunctionCall',
  'TimerFire',
  'FireAnimationFrame',
  'FireIdleCallback',
  'RunMicrotasks',
  'EvaluateScript',
  'v8.evaluateModule',
  'ResizeObserver',
]);

/** Merged [from, to] spans of `events` clipped to [start, end], µs */
function spans(events: TraceEvent[], start: number, end: number): [number, number][] {
  const all = events
    .filter((e) => e.ph === 'X' && e.dur && e.ts < end && e.ts + e.dur > start)
    .map((e): [number, number] => [Math.max(start, e.ts), Math.min(end, e.ts + e.dur!)])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const s of all) {
    const last = merged.at(-1);
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  return merged;
}

const length = (s: [number, number][]) => s.reduce((n, [a, b]) => n + b - a, 0);

/** Our script's time between `start` and `end` and the style and layout it forced, ms */
function scriptTime(on: TraceEvent[], start: number, end: number) {
  const js = spans(
    on.filter((e) => SCRIPT.has(e.name)),
    start,
    end,
  );
  // Style and layout inside a script's span: forced by a read (the frame's own come after it).
  const inside = on.filter(
    (e) =>
      (e.name === 'UpdateLayoutTree' || e.name === 'Layout') &&
      js.some(([a, b]) => e.ts >= a && e.ts < b),
  );
  const forced = length(spans(inside, start, end));
  return { script: (length(js) - forced) / 1000, forced: forced / 1000 };
}

type ProfileNode = {
  id: number;
  parent?: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber?: number };
};

/** A function's name for the log: `name@file:line` (the file without its hash's noise) */
function frameName({ functionName, url, lineNumber }: ProfileNode['callFrame']) {
  const wrapper = wasmWrapper(functionName);
  if (wrapper) return wrapper;
  if (!url) return functionName || '(anonymous)';
  const file = url.split('/').pop()?.split('?')[0] ?? url;
  return `${functionName || '(anonymous)'}@${file}:${lineNumber + 1}`;
}

/** Runtime entries that aren't a function of ours */
const NOT_OURS = new Set(['(root)', '(program)', '(idle)']);
/**
 * Svelte's runtime and other frames every update passes through: left out of `total`, where
 * they'd fill the list (their own time still counts in `self`)
 */
const PLUMBING =
  /^(run_all|run_micro_tasks|flush\w*|#process|update_\w+|destroy_\w+|create_\w+|execute_\w+|untrack|tick|handle_event_propagation|batch\w*|internal_set|set|get|mark_reactions|schedule_effect|Batch\.\w+|branch|block|component)$/;

/**
 * Self and total time per function between `start` and `end`, from the CPU profile the trace
 * holds for the page's main thread (`disabled-by-default-v8.cpu_profiler`: a Profile event, then
 * ProfileChunks of nodes and samples with their time deltas)
 */
function profiled(events: TraceEvent[], pid: number, tid: number, start: number, end: number) {
  const nodes = new Map<number, ProfileNode>();
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  const fns = new Map<string, number>();
  for (const head of events.filter((e) => e.name === 'Profile' && e.pid === pid && e.tid === tid)) {
    let t = Number((head.args?.data as { startTime?: number } | undefined)?.startTime ?? head.ts);
    let last: number | undefined;
    for (const chunk of events.filter(
      (e) => e.name === 'ProfileChunk' && e.pid === pid && e.id === head.id,
    )) {
      const d = chunk.args?.data as
        | {
            cpuProfile?: { nodes?: ProfileNode[]; samples?: number[] };
            timeDeltas?: number[];
          }
        | undefined;
      for (const n of d?.cpuProfile?.nodes ?? []) nodes.set(n.id, n);
      const samples = d?.cpuProfile?.samples ?? [];
      const deltas = d?.timeDeltas ?? [];
      for (const [i, sample] of samples.entries()) {
        t += deltas[i] ?? 0;
        // (Each sample stands for the time until the next one.)
        if (last !== undefined && t > start && t <= end) {
          const dt = t - Math.max(start, t - (deltas[i] ?? 0));
          const leaf = nodes.get(last);
          if (leaf) {
            const name = frameName(leaf.callFrame);
            self.set(name, (self.get(name) ?? 0) + dt);
            const seen = new Set<string>();
            const seenAt = new Set<string>();
            for (let n: ProfileNode | undefined = leaf; n; n = nodes.get(n.parent ?? -1)) {
              const k = frameName(n.callFrame);
              const fn = n.callFrame.functionName;
              const at = wasmWrapper(fn) ?? `${k}:${(n.callFrame.columnNumber ?? 0) + 1}`;
              if (!NOT_OURS.has(fn) && !seenAt.has(at)) {
                seenAt.add(at);
                fns.set(at, (fns.get(at) ?? 0) + dt);
              }
              if (NOT_OURS.has(fn) || (fn && PLUMBING.test(fn)) || seen.has(k)) continue;
              seen.add(k);
              total.set(k, (total.get(k) ?? 0) + dt);
            }
          }
        }
        last = sample;
      }
    }
  }
  const top = (m: Map<string, number>) =>
    [...m]
      .filter(([k]) => !NOT_OURS.has(k))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([k, us]): [string, number] => [k, Math.round(us / 100) / 10]);
  return {
    top: { self: top(self), total: top(total) },
    fns: Object.fromEntries([...fns].map(([k, us]) => [k, Math.round(us / 100) / 10])),
  };
}

/** One line for logs and the task */
export const firstFrameLine = (name: string, c: FirstFrame) =>
  `${name}: ${c.restyled} restyled (${c.restyles}×), ${c.built} built, ${c.layouts} layouts, ${
    c.moving ? `moving at frame ${c.frames}${c.visible ? '' : ' (UNSEEN)'}` : 'NOT moving'
  }, ${c.ms.toFixed(0)} ms, script ${c.script.toFixed(0)} ms (+${c.forced.toFixed(0)} forced)` +
  (c.top
    ? `\n    total: ${c.top.total.map(([k, ms]) => `${k} ${ms}`).join(', ')}` +
      `\n    self: ${c.top.self.map(([k, ms]) => `${k} ${ms}`).join(', ')}`
    : '') +
  (c.why ? `\n${c.why.map(([k, n]) => `    ${n}× ${k}`).join('\n')}` : '');
