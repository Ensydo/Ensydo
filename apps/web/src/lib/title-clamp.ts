import type { Attachment } from 'svelte/attachments';
import { screenRows } from './first-rows.js';
import { whenNear } from './near.js';
import { rowNotDrawn } from './rows-window.svelte.js';

/**
 * A row's title cut after `lines` lines (the view option; 0 never cuts). The title and its details
 * are one paragraph, the details right after its last word (TaskRow), so clamping the paragraph
 * would cut the details instead. Only a title longer than that is cut: the paragraph gets
 * `data-clamped`, its title becomes a clamped block and the details take a line of their own below
 * it. Measured whenever the paragraph changes size, before the frame is painted.
 */
export function clampTitle(lines: number): Attachment<HTMLElement> {
  return (paragraph) => {
    if (!lines) return;
    checks.set(paragraph, () => check(paragraph, lines));
    limits.set(paragraph, lines);
    paragraph.setAttribute('data-clamp', '');
    // (All the titles it reports checked together: measured all, then cut all, `checkAll`.)
    observer ??= new ResizeObserver((entries) => {
      checkAll(entries.map((e) => e.target as HTMLElement).filter(drawnNow));
    });
    observer.observe(paragraph);
    // A row about to be measured for a motion (`clampSoon`): cut before the frame, not a frame later.
    if (paragraph.closest('[data-clamp-now]')) clampSoon(paragraph.closest('[data-clamp-now]')!);
    // (Not one in a chunk that came as the list scrolled, before it's drawn: the observer reports
    // it once the browser lays it out, rowNotDrawn.) List rows too when the app started at a
    // task's link (`/t/…`) and is still there: the list starts scrolled to it, and a cut the
    // observer makes after the first layout moved the rows in sight (link-start.spec, once phone
    // titles were 16 px).
    else if ((paragraph.closest('[data-board-card]') || linkOpen()) && !rowNotDrawn(paragraph)) {
      if (!attached.size) queueMicrotask(checkAttached);
      attached.add(paragraph);
    }
    return () => {
      observer?.unobserve(paragraph);
      waiting.get(paragraph)?.();
      waiting.delete(paragraph);
      attached.delete(paragraph);
      checks.delete(paragraph);
      paragraph.removeAttribute('data-clamp');
      paragraph.removeAttribute('data-clamped');
    };
  };
}

/**
 * The app started at a task's link (`/t/<code>`) and is still there: the list is placed at it from
 * its first frame. Not a task opened later (the address changes as it opens): rows built then are
 * cut by the observer, as on any start.
 */
const startPath = typeof location !== 'undefined' ? location.pathname : '';
const linkOpen = () => /\/t\/[^/]+/.test(startPath) && location.pathname === startPath;

const checks = new WeakMap<Element, () => void>();

/** Titles waiting for their row to be drawn (`drawnNow`), and how to stop waiting */
const waiting = new Map<Element, () => void>();
/**
 * Whether a title the observer reports is cut now (true), or once its row is drawn when it's in a
 * chunk that came as the list scrolled (rowNotDrawn): the observer reports rows the browser skips
 * too, and measuring their lines laid them out (0oEBKe3X).
 */
function drawnNow(paragraph: HTMLElement) {
  if (waiting.has(paragraph)) return false;
  const row = rowNotDrawn(paragraph);
  if (!row) return true;
  waiting.set(
    paragraph,
    whenNear(row, () => {
      waiting.delete(paragraph);
      checks.get(paragraph)?.();
    }),
  );
  return false;
}

/**
 * A board card's title, attached since the last check: cut together with the others once the
 * cards around it are built (measured all, then cut all: one layout), not by the observer. Its
 * report comes after the frame's first layout, and Chrome counts the cut that follows in the same
 * frame as a layout shift though the whole title was never drawn (~0.15 on every start of a board
 * with long titles, M05ZDUji). Not for list rows on an ordinary start: measuring them now lays out
 * the ones content-visibility would skip (~50 ms on a phone's start), and they show no such shift;
 * only when a task's link opens the list scrolled to it (`linkOpen`).
 */
const attached = new Set<Element>();
function checkAttached() {
  const all = nearOpenRow([...attached]);
  attached.clear();
  // All measured, then all cut: one layout, not one per title.
  const long = all.filter((paragraph) => {
    const title = paragraph.querySelector<HTMLElement>('[data-testid=task-title]');
    const lines = limits.get(paragraph);
    return (
      !!title && !!lines && !paragraph.hasAttribute('data-clamped') && lineCount(title) > lines
    );
  });
  for (const paragraph of long) paragraph.setAttribute('data-clamped', '');
}
const limits = new WeakMap<Element, number>();

/**
 * Of the titles attached at a task link's start (in the order they're on the page), the board
 * cards and the list rows around the open task's row: from a screen above it to two below (it may
 * sit low on the screen, below its card). The list's other rows, out of sight, are cut by the
 * observer once the browser draws them, as on any start: measured now, the rows above the task,
 * all built (SectionListView `toOpen`), were laid out though content-visibility skips them, ~130 ms
 * at 160 rows on a desktop (KXZ00b95). One cut out of sight above doesn't move what's in sight
 * (the browser's scroll anchoring).
 */
function nearOpenRow(all: Element[]): Element[] {
  return nearOpen(
    all,
    (paragraph) => !!paragraph.closest('[data-board-card]'),
    // The open task's row in the list (not one in a card or another pane over it)
    (paragraph) => !!paragraph.closest('main [data-selected]:not([data-float-card] *)'),
    screenRows(),
  );
}

/**
 * nearOpenRow's choice: the cards, and the rows from `screen` before the open one to `2 × screen`
 * after it; all of them when none is open.
 */
export function nearOpen<T>(
  all: T[],
  isCard: (item: T) => boolean,
  isOpen: (item: T) => boolean,
  screen: number,
): T[] {
  const rows = all.filter((item) => !isCard(item));
  const open = rows.findIndex(isOpen);
  if (open < 0) return all;
  // (The others: the observer watches them already.)
  const near = new Set(rows.slice(Math.max(0, open - screen), open + 2 * screen));
  return all.filter((item) => near.has(item) || isCard(item));
}

/** Rows to cut (`clampSoon`), not cut yet (`flushClamps`) */
const soon = new Set<Element>();
/**
 * The titles in `root` cut (a row about to be measured for a motion: a card closing into it,
 * lib/motion's `drawn`; measured uncut, a card closed toward a row as tall as its whole title and
 * what's below moved from there, then jumped up as the cut came), for every row that asks in this
 * task together (rows coming in one update, each
 * `drawn` by its transition): all measured, then all cut, in a microtask or when `flushClamps` is
 * called first (lib/flip.ts, before it measures). One at a time, each row's measure forced a
 * layout of the cut before it (lmpxz4Nw).
 */
export function clampSoon(root: Element) {
  if (!soon.size) queueMicrotask(flushClamps);
  soon.add(root);
}
export function flushClamps() {
  if (!soon.size) return;
  const roots = [...soon].filter((r) => r.isConnected);
  soon.clear();
  checkAll(roots.flatMap((r) => [...r.querySelectorAll<HTMLElement>('[data-clamp]')]));
}

/** `check` for many titles: all measured, then all cut (one layout, not one per title) */
function checkAll(paragraphs: HTMLElement[]) {
  if (paragraphs.length === 1) return checks.get(paragraphs[0]!)?.();
  const cut: HTMLElement[] = [];
  const again: HTMLElement[] = [];
  for (const paragraph of paragraphs) {
    const lines = limits.get(paragraph);
    const title = paragraph.querySelector<HTMLElement>('[data-testid=task-title]');
    if (!lines || !title || !checks.has(paragraph)) continue;
    if (paragraph.hasAttribute('data-clamped')) {
      // Still cut: stays so. Else it may fit now: measured whole, below.
      if (title.scrollHeight - title.clientHeight <= 1) again.push(paragraph);
    } else if (lineCount(title) > lines) cut.push(paragraph);
  }
  for (const paragraph of cut) paragraph.setAttribute('data-clamped', '');
  if (!again.length) return;
  for (const paragraph of again) paragraph.removeAttribute('data-clamped');
  const still = again.filter((paragraph) => {
    const title = paragraph.querySelector<HTMLElement>('[data-testid=task-title]')!;
    return lineCount(title) > limits.get(paragraph)!;
  });
  for (const paragraph of still) paragraph.setAttribute('data-clamped', '');
}
let observer: ResizeObserver | undefined;

function check(paragraph: HTMLElement, lines: number) {
  const title = paragraph.querySelector<HTMLElement>('[data-testid=task-title]');
  if (!title) return;
  if (paragraph.hasAttribute('data-clamped')) {
    // Still cut: stays so. Else it fits now (wider, or a shorter title): measure it whole.
    if (title.scrollHeight - title.clientHeight > 1) return;
    paragraph.removeAttribute('data-clamped');
  }
  if (lineCount(title) > lines) paragraph.setAttribute('data-clamped', '');
}

/**
 * The lines an element takes: an inline one has a box per line it's on; a block (the title while
 * the details are on a line of their own, lib/details-place.ts) is as tall as its lines.
 */
export function lineCount(el: HTMLElement): number {
  const style = getComputedStyle(el);
  if (style.display !== 'inline') {
    const lh = parseFloat(style.lineHeight);
    return lh ? Math.round(el.getBoundingClientRect().height / lh) : 1;
  }
  const tops = new Set<number>();
  for (const r of el.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
  return tops.size;
}
