/**
 * What the page's thread worked for our script in a stretch of a Chrome trace
 * (e2e-motion/first-frame.ts), by the thread's own time (`tts`, `tdur`), not the clock: a busy
 * runner made a tap wait 100 to 200 ms, which counted as the app's script (ehDjr46L).
 */
export interface TraceSpan {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  /** `ts` and `dur` in the thread's own time */
  tts?: number;
  tdur?: number;
}

/** Trace events that run the page's script (each may hold others: counted once) */
const SCRIPT =
  /^(EventDispatch|FunctionCall|TimerFire|FireAnimationFrame|FireIdleCallback|RunMicrotasks|EvaluateScript|v8\.evaluateModule|ResizeObserver)$/;
/** What a script's read forces */
const FORCED = /^(UpdateLayoutTree|Layout)$/;
/** V8's collections on the page's thread, and their steps (counted only inside a script's span) */
const GC = /^(MinorGC|MajorGC|V8\.GC_.*)$/;

type Span = [from: number, to: number];

const merged = (all: Span[]): Span[] => {
  const out: Span[] = [];
  for (const s of all.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([...s]);
  }
  return out;
};

const length = (s: Span[]) => s.reduce((n, [a, b]) => n + b - a, 0);

/**
 * From the start of the event `first` to the end of `last` (µs, on the thread `on` is from), in
 * ms: `script` without what it forced and V8's collections, `forced` the style and layout it
 * forced, `gc` the collections in it outside those.
 */
export function scriptTime(on: TraceSpan[], first: TraceSpan, last: TraceSpan) {
  // (Chrome leaves the thread's time out of an event that took none of it: in real traces the
  // script and collections without it lasted 1 µs at most.)
  const timed = on.filter((e) => e.tts !== undefined);
  const until = last.ts + (last.dur ?? 0);
  const inside = timed.filter((e) => e.ts >= first.ts && e.ts + (e.dur ?? 0) <= until);
  // Without it every span would be empty, and a check of them would hold for anything.
  if (!inside.some((e) => SCRIPT.test(e.name) && e.tdur))
    throw new Error('scriptTime: the trace has no thread time');
  const start = inside.reduce((n, e) => Math.min(n, e.tts!), Infinity);
  const end = inside.reduce((n, e) => Math.max(n, e.tts! + (e.tdur ?? 0)), 0);
  const spans = (names: RegExp): Span[] =>
    timed
      .filter(
        (e) => e.ph === 'X' && names.test(e.name) && e.tts! < end && e.tts! + (e.tdur ?? 0) > start,
      )
      .map((e) => [Math.max(start, e.tts!), Math.min(end, e.tts! + (e.tdur ?? 0))]);
  const js = merged(spans(SCRIPT));
  const within = (all: Span[]) => all.filter(([a]) => js.some(([from, to]) => a >= from && a < to));
  // Style and layout inside a script's span: forced by a read (the frame's own come after it).
  const layout = within(spans(FORCED));
  const forced = length(merged(layout));
  // (One in a forced layout is the layout's.)
  const gc = length(merged([...layout, ...within(spans(GC))])) - forced;
  return { script: (length(js) - forced - gc) / 1000, forced: forced / 1000, gc: gc / 1000 };
}
