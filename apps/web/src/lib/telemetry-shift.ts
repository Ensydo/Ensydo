/**
 * Names what moved in a layout shift for the `layout shift` span (./telemetry-otel.ts), in place
 * of web-vitals' own selector: that one is built from Tailwind classes and cut at 100 characters,
 * so it mostly said `div` or `main.flex.flex-1…` (P8JJ7Ad3).
 *
 * Only what our markup says about an element's role: the tag, `data-testid` and `data-slot`
 * values, and the names (never the values) of other `data-*` markers. No classes, ids, text or
 * marker values: those can carry what a user typed (telemetry rules, 5QemksMo). Record IDs in test
 * IDs (`habit-list-<list ID>`) go as `id`: next to the user's ID they'd say who is in which list
 * (HS7FANsw).
 */

import { flips as recorded, type DetailsFlip } from './details-flips';

/** The part of an Element this reads, so tests can pass plain objects. */
export interface ShiftElement {
  readonly nodeType: number;
  readonly tagName: string;
  readonly parentElement: ShiftElement | null;
  readonly attributes: ArrayLike<{ readonly name: string; readonly value: string }>;
  getAttribute(name: string): string | null;
}

/** Elements from the shifted one up */
const DEPTH = 4;
/** An attribute's own value only when it's one of ours: lowercase words, numbers and dashes */
const PLAIN = /^[a-z][a-z0-9-]{0,47}$/;
/** `data-*` names that say what state an element is in, not what it is */
const STATE = new Set([
  'data-open',
  'data-closed',
  'data-state',
  'data-disabled',
  'data-selected',
  'data-active',
  'data-checked',
  'data-dragging',
  'data-over',
  'data-on',
  'data-side',
  'data-size',
  'data-variant',
  'data-orientation',
  'data-horizontal',
  'data-vertical',
  'data-inset',
  'data-placeholder',
  'data-highlighted',
  'data-focused',
  'data-sveltekit-reload',
  'data-testid',
  'data-slot',
]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** An element's test ID with the record IDs in it as `id` */
const testidOf = (el: ShiftElement) => el.getAttribute('data-testid')?.replace(UUID, 'id') ?? null;

/** Markers per element */
const MARKERS = 2;
/** Longest target sent */
const MAX = 240;

/** One element: `tag#testid[data-slot=x][data-marker]` */
export function describe(el: ShiftElement): string {
  let out = el.tagName.toLowerCase();
  const testid = testidOf(el);
  if (testid !== null) out += PLAIN.test(testid) ? `#${testid}` : '[data-testid]';
  const slot = el.getAttribute('data-slot');
  if (slot !== null && PLAIN.test(slot)) out += `[data-slot=${slot}]`;
  let markers = 0;
  for (let i = 0; i < el.attributes.length && markers < MARKERS; i++) {
    const { name } = el.attributes[i]!;
    if (!name.startsWith('data-') || STATE.has(name) || !PLAIN.test(name)) continue;
    out += `[${name}]`;
    markers++;
  }
  return out;
}

/** True for an element the path can stop at: it names a component by itself */
function anchors(el: ShiftElement): boolean {
  const testid = testidOf(el);
  return testid !== null && PLAIN.test(testid);
}

/**
 * The shifted node and a few ancestors, outermost first (`main[data-list-pane] > div#task-row >
 * div`), up to the first one with a test id or DEPTH elements. A text node counts as its parent.
 * web-vitals' `generateTarget`.
 */
export function shiftTarget(node: unknown): string | undefined {
  let el = node as ShiftElement | null | undefined;
  if (el && el.nodeType !== 1) el = el.parentElement;
  if (!el || el.nodeType !== 1) return undefined;
  const parts: string[] = [];
  for (; el && parts.length < DEPTH; el = el.parentElement) {
    parts.unshift(describe(el));
    if (anchors(el)) break;
  }
  const path = parts.join(' > ');
  return path.length <= MAX ? path : `…${path.slice(path.length - MAX + 1)}`;
}

/** What a shift's source rects had, rounded to px */
export interface ShiftRect {
  readonly top: number;
  readonly height: number;
  readonly left?: number;
  readonly width?: number;
}

/**
 * The largest source's top and height before and after, and how many sources the shift had, as
 * span attributes: "moved down 120 px" (top changed) reads apart from "grew" (height changed).
 */
export function shiftAttributes(
  sources: readonly unknown[] | undefined,
  largest: { previousRect?: ShiftRect; currentRect?: ShiftRect } | undefined,
): Record<string, number> {
  const out: Record<string, number> = { 'ensydo.shift.sources': sources?.length ?? 0 };
  const from = largest?.previousRect;
  const to = largest?.currentRect;
  if (from && to) {
    out['ensydo.shift.top_from'] = Math.round(from.top);
    out['ensydo.shift.top_to'] = Math.round(to.top);
    out['ensydo.shift.height_from'] = Math.round(from.height);
    out['ensydo.shift.height_to'] = Math.round(to.height);
  }
  return out;
}

/** A layout shift's source as the browser reports it (LayoutShiftAttribution) */
export interface ShiftSource {
  readonly node?: unknown;
  readonly previousRect?: ShiftRect;
  readonly currentRect?: ShiftRect;
}

/**
 * Every source of a shift, not only the largest: `<target> y 1266→1140 h 195→321` each, in the
 * browser's order (it reports up to five). The largest alone said a section came into sight, but
 * not what above it pushed it there (q5y6n5wj). A node gone from the page by the time the shift is
 * sent shows as `?`.
 */
export function shiftSources(sources: readonly ShiftSource[] | undefined): string[] {
  return (sources ?? []).map((s) => {
    const from = s.previousRect;
    const to = s.currentRect;
    let rects = '';
    if (from && to) {
      const r = (n: number | undefined) => Math.round(n ?? 0);
      // Sideways only when it moved so (a list's column beside the sidebar, Mc7wo5Wj).
      if (r(from.left) !== r(to.left)) rects += ` x ${r(from.left)}→${r(to.left)}`;
      if (r(from.width) !== r(to.width)) rects += ` w ${r(from.width)}→${r(to.width)}`;
      rects += ` y ${r(from.top)}→${r(to.top)} h ${r(from.height)}→${r(to.height)}`;
    }
    return `${shiftTarget(s.node) ?? '?'}${rects}`;
  });
}

/**
 * Rows whose details moved beside their title or below it near a shift (details-flips.ts), as
 * short strings for the `layout shift` span (SPtWxS4Y).
 */
/** Our own words only (test IDs, tag names), record IDs as `id`; anything else as `?` */
const plain = (s: string | undefined) =>
  (s ?? '')
    .replace(UUID, 'id')
    .split(' ')
    .map((w) => (/^[a-z][a-z0-9-]{0,47}$/.test(w) || w === '' ? w : '?'))
    .join(' ');

/** The flips within `ms` of `at` (a layout shift's time), as short strings */
export function flipsNear(
  at: number,
  ms = 500,
  flips: readonly DetailsFlip[] = recorded,
): string[] {
  const r = (n: number | undefined) => (n === undefined ? '?' : Math.round(n));
  return flips
    .filter((f) => Math.abs(f.at - at) <= ms)
    .map(
      (f) =>
        `${r(f.at - at)}ms ${f.to} (${plain(f.why)})` +
        (f.section ? ` section ${f.section.misfits}/${f.section.of}` : '') +
        ` w ${r(f.w)} free ${r(f.free)} need ${r(f.need)} lines ${r(f.lines)} width ${r(f.width)}` +
        (f.parts ? ` [${plain(f.parts)}]` : ''),
    );
}
