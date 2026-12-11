/**
 * The runtime's self-checks (docs/decisions/one-motion-runtime.md, point 7). In dev and
 * test builds every rule the runtime relies on is checked while it plays, and a break is reported:
 * kept in `window.__motionViolations` (the e2e fixture reads it after every test), logged with a
 * `motion-violation` prefix, and, in strict mode, thrown so the page reports an error.
 *
 * In a production build nothing is checked (`enabled` is false) and nothing is kept.
 */

export type Rule =
  /** Two systems animate one element (a raw `.animate()`, a Svelte transition, a library) */
  | 'two-systems'
  /** A plan broke a rule of plan.ts (`checkPlan`) */
  | 'plan'
  /** The first frame isn't where the element was drawn before the change */
  | 'start'
  /** The last frame isn't where the layout has it */
  | 'end'
  /** An animation outside the runtime changes a property the compositor can't play */
  | 'layout-property'
  /** A row moved in the layout with nothing animating it or around it (watchRows) */
  | 'outside'
  /** A motion played on an element no longer on the page (it goes unseen, and waits for nothing) */
  | 'detached'
  /** A z-index or other stacking change made for a motion */
  | 'stacking';

export interface Report {
  rule: Rule;
  /** What it is about: a motion key, a test id, a selector */
  what: string;
  detail: string;
  at: number;
}

const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env;

/**
 * How a page asked for the checks: `window.__motionChecks` ('report' | 'strict'), set by the e2e
 * fixture and the motion stage before the app loads (an init script: `<html>` may not exist yet),
 * or `<html data-motion-checks>` (dev tools)
 */
function asked(): string | null {
  const g = (globalThis as { __motionChecks?: string }).__motionChecks;
  if (g) return g;
  const el = globalThis.document?.documentElement;
  return el?.hasAttribute('data-motion-checks') ? el.dataset.motionChecks || 'report' : null;
}

/** Checks run in dev builds, under vitest, and wherever a page asked for them */
export function enabled() {
  if (env?.DEV || env?.MODE === 'test') return true;
  return asked() !== null;
}

/** Strict: a report throws (e2e with MOTION_CHECKS=strict) */
export function strict() {
  return asked() === 'strict';
}

type Store = { __motionViolations?: Report[] };

export function reports(): Report[] {
  const g = globalThis as Store;
  return (g.__motionViolations ??= []);
}

export function clearReports() {
  (globalThis as Store).__motionViolations = [];
}

/** At most this many are kept (a loop gone wrong mustn't fill the page's memory) */
const MAX = 200;

export function report(rule: Rule, what: string, detail: string) {
  if (!enabled()) return;
  const r: Report = { rule, what, detail, at: Math.round(globalThis.performance?.now() ?? 0) };
  const all = reports();
  if (all.length < MAX) all.push(r);
  console.error(`motion-violation ${rule} ${what}: ${detail}`);
  if (strict())
    queueMicrotask(() => {
      throw new Error(`motion-violation ${rule} ${what}: ${detail}`);
    });
}

/** Properties an animation may change per frame (motion.md: the compositor plays them) */
const ALLOWED = new Set([
  'transform',
  'translate',
  'scale',
  'rotate',
  'opacity',
  'clipPath',
  'clip-path',
  'offset',
  'easing',
  'composite',
  'computedOffset',
  // Colours are allowed too: they repaint, but don't lay out (motion.md).
  'color',
  'backgroundColor',
  'background-color',
  'borderColor',
  'border-color',
  'fill',
  'stroke',
  'boxShadow',
  'box-shadow',
  'filter',
  // Where a scale or rotate turns around: not laid out.
  'transformOrigin',
  'transform-origin',
]);

/** The properties of `keyframes` the compositor can't play without a layout (a raw `.animate()`) */
export function layoutProperties(keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
  if (!keyframes) return [];
  const names = Array.isArray(keyframes)
    ? keyframes.flatMap((k) => Object.keys(k))
    : Object.keys(keyframes);
  return [...new Set(names)].filter((n) => !ALLOWED.has(n) && !n.startsWith('--'));
}

/**
 * The rules the app keeps already: a report of one fails a motion scenario (motion:check) and an
 * e2e test with motion on (`pnpm test:e2e:motion`). `outside` and `two-systems` join when phases
 * 3 and 4 have none left (docs/decisions/one-motion-runtime.md).
 */
export const KEPT_RULES: readonly string[] = [
  'start',
  'end',
  'stacking',
  'plan',
  'detached',
  'layout-property',
];

let watching = false;
/** Set while `animateLayout` plays its declared exception */
let declared = false;

/**
 * A declared exception to "transform, opacity and clip only": an animation that has to lay the page
 * out each frame, with the reason why (`why`, for the reader: there's no other way to get the look).
 * The self-check doesn't report it; the migration map counts each place (`layoutException`), so a
 * new one is seen in review. Today: the phone bar's shadow following its card (a clip can't cut a
 * shadow, a scale would stretch its blur), the calendar's To schedule room (its width, as the
 * sidebar's) and the list's margin making room for the side panel
 * (its scrollbar and header buttons move with it).
 */
export function animateLayout(
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  options: number | KeyframeAnimationOptions,
  why: string,
): Animation {
  void why;
  declared = true;
  try {
    return el.animate(keyframes, options);
  } finally {
    declared = false;
  }
}

/**
 * Watches every `.animate()` on the page for properties that lay it out again (height, width,
 * margins, top/left…). Dev and test builds only; installed once by the runtime.
 */
export function watchAnimate() {
  if (watching || !enabled() || typeof Element === 'undefined') return;
  watching = true;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const bad = layoutProperties(keyframes);
    if (bad.length && !declared) report('layout-property', describe(this), bad.join(', '));
    return animate.call(this, keyframes, options);
  };
}

/** A short name for an element in a report */
export function describe(el: Element) {
  const h = el as HTMLElement;
  const key = h.dataset?.motionKey ?? h.dataset?.testid ?? h.dataset?.taskId;
  return key ? `${el.tagName.toLowerCase()}[${key}]` : el.tagName.toLowerCase();
}

/**
 * Watches the list's rows for moves no motion covers: a row whose place in the layout changed
 * between two frames while nothing animates it or anything around it (up to its scroller) jumped
 * on the screen (the "layout changed without a before" bugs, docs/decisions/one-motion-runtime.md). Dev and test builds with motion on only; it reads each row's offsets once a frame.
 */
export function watchRows(
  select = 'main [data-testid=task][data-task-id]',
  reduced: () => boolean = () => false,
) {
  if (!enabled() || typeof requestAnimationFrame === 'undefined') return () => {};
  const last = new WeakMap<Element, { top: number; left: number; y: number; x: number }>();
  let stop = false;
  const frame = () => {
    if (stop) return;
    if (!reduced() && !document.hidden) {
      const rows = document.querySelectorAll<HTMLElement>(select);
      // (A long list: those in sight only, near the top of the document order.)
      for (let i = 0; i < rows.length && i < 80; i++) {
        const row = rows[i]!;
        const box = row.getBoundingClientRect();
        const now = { ...offsetIn(row), y: box.top, x: box.left };
        const was = last.get(row);
        last.set(row, now);
        if (!was || !row.offsetParent) continue;
        const dy = now.top - was.top;
        const dx = now.left - was.left;
        // (Seen too: moved in its scroller's content and on the screen. Content added above it while
        // the scroll keeps it where it was, scroll anchoring, is no jump.)
        const seen = Math.abs(now.y - was.y) > 1 || Math.abs(now.x - was.x) > 1;
        const moved = seen && (Math.abs(dy) > 1 || Math.abs(dx) > 1);
        // (Out of sight it can move as it likes: nobody sees a jump there.)
        if (moved && inSight(row) && !animated(row))
          report(
            'outside',
            describe(row),
            `moved ${Math.round(dx)},${Math.round(dy)} px in the layout with no motion on it or around it`,
          );
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return () => void (stop = true);
}

/** Each element's answer to "does it scroll", read once (a row's ancestors don't change) */
const scrolls = new WeakMap<Element, boolean>();
const isScroller = (el: Element) => {
  let v = scrolls.get(el);
  if (v === undefined) scrolls.set(el, (v = /auto|scroll/.test(getComputedStyle(el).overflowY)));
  return v;
};

/**
 * Where it's laid out in its scroller's content (not where the scroll has it on the screen), both
 * ways summed up to the scroller: a row lifted out (its offset parent another one) is where it was
 */
function offsetIn(el: HTMLElement) {
  let [top, left] = [0, 0];
  for (
    let at: HTMLElement | null = el;
    at && !isScroller(at);
    at = at.offsetParent as HTMLElement | null
  ) {
    top += at.offsetTop;
    left += at.offsetLeft;
  }
  return { top, left };
}

/**
 * Where `el` is drawn (its box, transforms and all) in its scroller's content: a scroll doesn't
 * move it (what the self-checks compare across frames), a layout change or a jump does
 */
export function drawnInScroller(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  let s: Element | null = el.parentElement;
  while (s && s !== document.documentElement && !isScroller(s)) s = s.parentElement;
  if (!s || s === document.documentElement || s === document.body)
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  const sr = s.getBoundingClientRect();
  return {
    x: r.left - sr.left + s.scrollLeft,
    y: r.top - sr.top + s.scrollTop,
    w: r.width,
    h: r.height,
  };
}

/** On the screen now */
function inSight(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

/** Anything animates it or what holds it, up to its scroller (or it's lifted out, going) */
function animated(el: HTMLElement) {
  if (el.hasAttribute('data-leaving-row')) return true;
  // What it holds may be what moves (a row's content held where it was while its box shifts).
  if (el.getAnimations({ subtree: true }).some((a) => a.playState === 'running' || a.pending))
    return true;
  for (let at: HTMLElement | null = el.parentElement; at; at = at.parentElement) {
    if (at.getAnimations().some((a) => a.playState === 'running' || a.pending)) return true;
    if (isScroller(at)) break;
  }
  return false;
}
