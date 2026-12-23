/**
 * The islands (BOuZt1bm, uv3lhwMY): one
 * material for every floating surface, the sidebar and the task panel floating islands, the header
 * a pill once the view is scrolled. The look is `routes/islands.css`; this turns it on
 * (`<html data-islands>`) and keeps what the CSS can't know up to date as the view changes: whether
 * the view is scrolled (all or nothing, never scrubbed by the scroll), the header pill's place, the
 * "to the top" button's room beside the task panel. It builds on the glass (lib/glass.ts: the
 * header laid over the view, the view's scroller marked `data-glass-scroller`).
 */

import { STRIP } from './redesign-shell.svelte.js';
import { LIST_WIDTHS, type ListAlign, type ListWidth } from './appearance';
import { onSettle } from './layout-settle';
import { ISLAND_INSET } from './popover-margin';
import { islandsLayout } from './islands-layout.svelte';
import { prefs } from './prefs.svelte';
import { REST, curveOf } from './motion/runtime/plan';
import { play } from './motion/runtime/play';
import { EASE, MOTION, reducedMotion } from './motion.svelte';
import { ROWS_REST_MS, onlyRows } from './row-mutations';
import { readThenWrite } from './frame-batch';

/** The view's scroller, as the glass marks it */
const SCROLLER = '[data-list-pane] [data-glass-scroller]';

/** Scrolled past this (px), the header becomes a pill */
export const THRESHOLD = 10;

/**
 * Phones' header pill (FXIo1OPH): 52 px tall with
 * round ends like the nav pill (islands.css), 12 px from the window's edges, 20 px before the
 * list's icon and 10 px after the buttons (22 px to ⋯'s dots), the name 24 px: the title's own
 * size, so the title and icon only move into the pill, nothing scales ("icon and title
 * stay the same size, just inside the island").
 */
const PHONE_PILL = { height: 52, edge: 12, before: 20, after: 10, name: 24 };
/**
 * The header's row sits this much (px) below the pill's middle (i7WuftFK: content sat
 * 1-2px too high): its box is centred, but the title's capitals sat 0.8 px (phones) and
 * 0.4 px (desktops) above the middle, and the pill's top rim and the shadow under it make it look
 * lower than its box. Optical, so the same for every element of the row.
 */
export const PILL_OPTICAL_DY = 1;
/** Phones' title at its full size (PageHeader's TITLE_PX.max) */
const PHONE_TITLE_PX = 24;
/** Desktops' title in the pill: its scale (islands.css) */
const DESKTOP_TITLE_SCALE = 0.74;

/** A box: x, y, width, height */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The room between the header's pill and the tabs in it, px (their corners: the pill's less it) */
export const TABS_INSET = 4;
/** Desktops: from the title to the tabs beside it, px */
const TABS_GAP = 16;

export interface TabsInPillInput {
  phone: boolean;
  /** The header's pill, in the header's coordinates */
  pill: Box;
  /** The tabs' strip where it lies (at rest), in the header's coordinates */
  tabs: Box;
  /** Desktops: where the title ends in the pill (at its size there), and where the tools begin */
  titleEnd: number;
  toolsStart: number;
}

/**
 * Updates' and History's tabs, scrolled: the header's pill takes them in, one glass pill. Desktops: in its row, right of the title, the pill as tall as they need, while they
 * fit before the tools; else (and phones) right under its row, the pill grown down round them.
 * Where they move by, and the pill round them.
 */
export function tabsInPill(i: TabsInPillInput): { tx: number; ty: number; pill: Box } {
  const { pill: p, tabs: t } = i;
  const d = TABS_INSET;
  const x = i.titleEnd + TABS_GAP;
  if (!i.phone && x + t.w + d <= i.toolsStart) {
    const h = Math.max(p.h, t.h + 2 * d);
    const y = p.y + (p.h - h) / 2;
    // (In the row's pill they sit where the row does, a little below its middle; in a pill grown
    // round them, in its middle, concentric.)
    const oy = h === p.h ? PILL_OPTICAL_DY : 0;
    return { tx: x - t.x, ty: y + (h - t.h) / 2 + oy - t.y, pill: { x: p.x, y, w: p.w, h } };
  }
  const x0 = Math.min(p.x, t.x - d);
  const x1 = Math.max(p.x + p.w, t.x + t.w + d);
  return { tx: 0, ty: p.y + p.h - t.y, pill: { x: x0, y: p.y, w: x1 - x0, h: p.h + t.h + d } };
}

/**
 * The pill on scroll, all or nothing: on once the view is scrolled past `threshold`, off again only
 * back above `release` (below the threshold, so a view resting near it doesn't flicker).
 */
export function nextScrolled(
  scrolled: boolean,
  top: number,
  threshold = THRESHOLD,
  release = releaseOf(threshold),
): boolean {
  return scrolled ? top > release : top > threshold;
}

/** "To the bottom" (EhHzs5GI) is there while at least this many rows lie below the view */
export const MORE_ROWS = 6;

/**
 * Whether enough of the view lies below what shows for "to the bottom": `below` px of rows (the
 * scroller's bottom padding left out) against task rows of 2.75 rem: MORE_ROWS to come, and once
 * there, it goes only below one row fewer (rows far below grow from a placeholder's height as they
 * come near: at the edge it would come and go).
 */
export const moreBelow = (below: number, rem: number, shown = false) =>
  below >= (shown ? MORE_ROWS - 1 : MORE_ROWS) * 2.75 * rem;

/** Where the pill goes again: a third of the threshold, at most 8 px */
export const releaseOf = (threshold: number) => Math.min(8, Math.floor(threshold / 3));

export interface CentredInput {
  /** The window's width */
  width: number;
  /** The list's column as Settings › List width has it (Infinity: full) */
  list: number;
  /** The sidebar island (folded: the room left for the button that brings it back) */
  island: number;
  /** The task panel, if it's open */
  panel: number | null;
  /** Between the islands and the list, at least */
  gap: number;
  /** ...and at most, where the window has the room (gIxH2bSE) */
  roomy?: number;
  /** From the window's edges at least */
  margin: number;
  /** The list never narrower (below: null, the normal layout) */
  min: number;
  /** 'centre', or 'left': the list right after the island (placeLayout picks, gjwzs0xU) */
  align: 'centre' | 'left';
}

/** Where things go in the centred layout (x from the window's left), or null: too narrow */
export interface Centred {
  /**
   * 'list': the list in the window's middle; 'group': the islands and the list centred together
   * (the list as wide as it fits); 'left': the list right after the island
   */
  how: 'list' | 'group' | 'left';
  island: number;
  column: number;
  /** The list's width (Settings › List width, or less where the window has no more room) */
  list: number;
  panel: number | null;
  /** Between the islands and the list */
  gap: number;
}

/** Between the islands and the list (px), at least */
export const GAP = 24;
/**
 * ...and as much as this where the window has the room (gIxH2bSE: "more
 * spacing left and right of the actual list, if space allows"): the gaps grow before the list
 * would have to narrow
 */
export const ROOMY_GAP = 48;
/** Centred and left: the list never gets narrower than this (px); below, the normal layout */
export const MIN_LIST = 480;

/**
 * The centred layout (BOuZt1bm): the list's column in the middle of the window,
 * the sidebar island beside it at its left (a `gap` apart), the task panel at its right. When the
 * islands don't fit beside a centred list, the three are centred as a group, the list as wide as
 * the room lets it (full width: always); when it'd be narrower than `min`, null (the normal
 * layout). Left: the same, but the island at the window's margin and the list right after it.
 */
export function centredLayout(i: CentredInput): Centred | null {
  // The gaps: as wide as the room lets them be, up to `roomy`, before the list narrows (two of
  // them: island-list and list-panel, or the list and the window's right edge without a panel).
  const availAt = (gap: number) =>
    i.width - 2 * i.margin - i.island - gap - (i.panel !== null ? gap + i.panel : gap);
  const target = Number.isFinite(i.list) ? i.list : i.min;
  const spare = availAt(i.gap) - target;
  let g = i.gap + Math.max(0, Math.min((i.roomy ?? i.gap) - i.gap, Math.floor(spare / 2)));
  // Centred: never so wide that the list leaves the window's middle (the islands beside a centred
  // list would no longer fit, and the group would be centred instead): a list in the middle with
  // narrower gaps beats wider gaps beside it.
  if (i.align !== 'left' && Number.isFinite(i.list)) {
    const side = (i.width - Math.min(i.list, availAt(i.gap))) / 2 - i.margin;
    const fits = Math.floor(Math.min(side - i.island, side - (i.panel ?? 0)));
    if (fits >= i.gap) g = Math.min(g, fits);
  }
  // (No panel: the list still keeps the gap from the window's right edge.)
  const right = i.panel !== null ? g + i.panel : g;
  const avail = availAt(g);
  const list = Math.min(i.list, avail);
  if (list < i.min || list <= 0) return null;
  // (Whole pixels: a column at x.5 drew every row's text and icons between two pixels.)
  const at = (x: number, how: Centred['how']): Centred => {
    const island = Math.round(x);
    const column = island + i.island + g;
    const w = Math.floor(list);
    return {
      how,
      island,
      column,
      list: w,
      panel: i.panel !== null ? column + w + g : null,
      gap: g,
    };
  };
  if (i.align === 'left') return at(i.margin, 'left');
  const column = (i.width - list) / 2;
  const island = column - g - i.island;
  if (list === i.list && island >= i.margin && column + list + right <= i.width - i.margin)
    return at(island, 'list');
  const total = i.island + g + list + right;
  return at((i.width - total) / 2, 'group');
}

/** A task panel never resized takes the free room right of the list, this wide at least (px)... */
export const AUTO_PANEL_MIN = 400;
/** ...and at most */
export const AUTO_PANEL_MAX = 500;

export interface PlaceInput {
  /** The window's width */
  width: number;
  /** The list's width (View options › Width; Infinity: Full) */
  list: number;
  /** The sidebar island, open */
  island: number;
  /** Folded: the room left at the window's left (the icon strip), else null */
  folded: number | null;
  /**
   * The task panel, if one is open: its width as resized (null: never, auto) and its bounds;
   * `fill`: it takes all the free room right of the list (notebooks, 1Gbh2nbZ)
   */
  panel: { set: number | null; min: number; max: number; fill?: boolean } | null;
  gap: number;
  roomy?: number;
  margin: number;
  min: number;
  /** The list's column: in the middle of the room it's given, or right after the island */
  align?: ListAlign;
}

/** Where `placeLayout` puts things: as `Centred`, with the panel's width */
export interface Placed extends Omit<Centred, 'how'> {
  /** 'left': the list right after the island; 'centre': in the middle of the room it has */
  how: 'left' | 'centre';
  panelWidth: number | null;
}

/**
 * Where the list, the sidebar island and a task panel go: x from the window's left, or null where
 * the islands' layout doesn't fit (the normal layout).
 * - The island always sits at the window's left, the list right after it (
 *   the island jumping between a centred list and a board's full layout was unsettling; until then
 *   the list sat in the window's middle where there was room, gjwzs0xU). Boards and the calendar
 *   have the island there too, so it never moves between views, nor for the panel.
 * - The panel sits right after the list. Never resized, it takes the free room up to the window's
 *   edge, AUTO_PANEL_MIN to AUTO_PANEL_MAX; resized, its width. Wider than the free room, the list
 *   narrows from its right (it never slides), down to `min`.
 * - Centred (`align`, the default since IcS9gLDL): the same widths, but the
 *   panel at the window's right edge and the list in the middle of the room between the island and
 *   the panel (or the window's edge without one), the gaps kept on both sides.
 */
export function placeLayout(i: PlaceInput): Placed | null {
  const at = centredLayout({
    width: i.width,
    list: i.list,
    island: i.folded ?? i.island,
    panel: null,
    gap: i.gap,
    roomy: i.roomy,
    margin: i.margin,
    min: i.min,
    align: 'left',
  });
  if (!at) return null;
  const done = (list: number, panel: number | null): Placed => {
    if (i.align !== 'centre')
      return {
        ...at,
        how: 'left',
        list,
        panel: panel === null ? null : at.column + list + at.gap,
        panelWidth: panel,
      };
    // The room's end: the panel's left edge less the gap, or the window's less margin and gap.
    // Left of it, the list and the panel fit as placed (they did right after the island).
    const panelAt = panel === null ? null : i.width - i.margin - panel;
    const end = (panelAt ?? i.width - i.margin) - at.gap;
    // (Whole pixels, as centredLayout's)
    const column = at.column + Math.max(0, Math.floor((end - at.column - list) / 2));
    return { ...at, how: 'centre', column, list, panel: panelAt, panelWidth: panel };
  };
  if (!i.panel) return done(at.list, null);
  const p = i.panel;
  const free = i.width - i.margin - (at.column + at.list + at.gap);
  if (p.fill) return free < p.min ? null : done(at.list, Math.floor(free));
  let w = Math.round(
    Math.min(
      p.max,
      Math.max(p.min, p.set ?? Math.min(AUTO_PANEL_MAX, Math.max(AUTO_PANEL_MIN, free))),
    ),
  );
  // Wider than the free room: the list narrows from its right, then the panel stops growing
  const over = Math.max(0, w - free);
  const narrow = Math.min(over, at.list - i.min);
  w -= over - narrow;
  if (w < p.min) return null;
  return done(at.list - narrow, w);
}

/** What keeps the full layout in the list's pane: a board, the calendar */
const UNCENTRED = '[data-testid=board], [data-testid=calendar-grid], [data-cal-body]';

/**
 * Where the islands' layout puts the list, the islands and the task panel in this window (lib
 * placeLayout), or null where it doesn't apply (phones, boards, the calendar, too narrow). The
 * list's width is the view's (View options › Width: the pane's `data-list-width`). `open`: a task
 * panel is there (or an open task's card enlarged into its place).
 */
function layoutFor(doc: Document, pane: HTMLElement, open: boolean): Placed | null {
  const win = doc.defaultView!;
  const container = doc.querySelector<HTMLElement>(
    '[data-slot=sidebar-container][data-probe=sidebar]',
  );
  if (!container || pane.querySelector(UNCENTRED)) return null;
  const rootStyle = win.getComputedStyle(doc.documentElement);
  const rem = parseFloat(rootStyle.fontSize) || 16;
  // (The islands tuner, /dev/islands-tune, tries other gaps: --islands-gap, --islands-roomy-gap)
  const tuned = (name: string, base: number) =>
    parseFloat(rootStyle.getPropertyValue(name)) || base;
  const v = LIST_WIDTHS[(pane.dataset.listWidth ?? 'normal') as ListWidth];
  // A notebook (1Gbh2nbZ): a narrow column of notes right after the island, the
  // open one filling the rest
  const notebook = pane.dataset.notebook !== undefined;
  const align = notebook ? 'left' : ((pane.dataset.listAlign ?? 'centre') as ListAlign);
  const folded = !!container.closest('[data-state=collapsed]');
  const inset = pane.closest<HTMLElement>('[data-slot=sidebar-inset]');
  // The panel's bounds, as the shell's (20rem, at most 55% of the app's pane)
  const min = Math.round(20 * rem);
  const max = Math.max(min, Math.round((inset?.offsetWidth ?? win.innerWidth) * 0.55));
  return placeLayout({
    width: win.innerWidth,
    list: notebook
      ? Math.min(
          notebookColumn(islandsLayout.dragged ?? prefs.notebookWidth.current, rem),
          // (The panel keeps its least width beside it)
          Math.max(
            NOTEBOOK_MIN_REM * rem,
            win.innerWidth - 2 * MARGIN - container.offsetWidth - 2 * NOTEBOOK_GAP - min,
          ),
        )
      : v
        ? parseFloat(v) * rem
        : Infinity,
    island: container.offsetWidth - MARGIN,
    // (Folded, the sidebar keeps its icons there: lib/redesign-shell)
    folded: folded ? STRIP - MARGIN : null,
    panel: open
      ? notebook
        ? { set: null, min, max, fill: true }
        : { set: islandsLayout.dragged ?? prefs.detailWidth.current, min, max }
      : null,
    // (A notebook's column keeps almost no padding at its sides: 1Gbh2nbZ)
    gap: notebook ? NOTEBOOK_GAP : tuned('--islands-gap', GAP),
    roomy: notebook ? NOTEBOOK_GAP : tuned('--islands-roomy-gap', ROOMY_GAP),
    margin: MARGIN,
    // (A notebook's column is narrower than any list's)
    min: notebook ? Math.min(MIN_LIST, NOTEBOOK_MIN_REM * rem) : MIN_LIST,
    align,
  });
}

/** A notebook's column: the room at its sides (px; the rows' own padding comes on top) */
const NOTEBOOK_GAP = 10;
/** ...and the padding beside its rows (px; redesign.css) */
const NOTEBOOK_PAD = 6;

/** A notebook's (1Gbh2nbZ) column of notes, in rem (~380 px) */
export const NOTEBOOK_COLUMN_REM = 22.5;
/** ...and as dragged (this device): at least and at most this wide, in rem */
export const NOTEBOOK_MIN_REM = 16;
export const NOTEBOOK_MAX_REM = 32;
/** A notebook's column width in px: the dragged one (null: the usual), within its bounds */
export const notebookColumn = (set: number | null, rem: number): number =>
  Math.round(
    Math.min(
      NOTEBOOK_MAX_REM * rem,
      Math.max(NOTEBOOK_MIN_REM * rem, set ?? NOTEBOOK_COLUMN_REM * rem),
    ),
  );

/**
 * Folded without the icon strip, the sidebar would leave this much room at the window's left (px,
 * after the margin): none (layout tests)
 */
export const FOLDED_ROOM = 0;

/** The islands from the window's edges (px; islands.css --island-inset) */
const MARGIN = ISLAND_INSET;

/**
 * The task panel's left edge (px from the window's) where the islands' layout puts it, or null
 * where the layout doesn't apply: for an open task's card enlarged into the side panel
 * (FloatTaskCard), which places itself.
 */
export function centredPanelLeft(doc: Document): number | null {
  if (!doc.documentElement.hasAttribute('data-islands')) return null;
  const pane = doc.querySelector<HTMLElement>('[data-list-pane]');
  if (!pane || doc.documentElement.hasAttribute('data-glass-phone')) return null;
  return layoutFor(doc, pane, true)?.panel ?? null;
}

/** Text that hasn't changed for this long: typing paused (ms) */
const TYPING_PAUSE_MS = 250;

/** The header's pill is still coming or going this long after the view scrolled off its top (ms) */
const PILL_SETTLE_MS = 600;

/** Rounded to 1/100 px, as CSS */
const px = (v: number) => `${Math.round(v * 100) / 100}px`;

/** The islands on the app's document; returns what turns them off again. */
export function wearIslands(doc: Document): () => void {
  const win = doc.defaultView!;
  const root = doc.documentElement;
  let scrolled = false;
  /** What takes the layout scheduled for the next frame off its queue */
  let frame: (() => void) | null = null;
  /** The frame scheduled lays all out, not only what a scroll changes (`glance`) */
  let whole = false;
  /** What the last layout found that a scroll reads again */
  let seen: { scroller: HTMLElement | null; toBottom: boolean } | null = null;
  /** Lays all out once the scroll rests */
  let rest: ReturnType<typeof setTimeout> | undefined;
  /** Until when a scroll lays all out: the header's pill still moving (performance.now()) */
  let settled = 0;
  /** The header that holds the pill's sizes */
  let sized: HTMLElement | null = null;

  const flag = (el: Element, name: string, on: boolean) => {
    if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on);
  };
  /** A style property, written only when it changes (a write, even of the same value, restyles) */
  const put = (el: HTMLElement, name: string, value: string | null) => {
    if (value === null) el.style.removeProperty(name);
    else if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  };
  /** This layout moved the list's column, whose place every row inherits (`place`) */
  let replaced = false;
  const place = (el: HTMLElement, name: string, value: string | null) => {
    if ((el.style.getPropertyValue(name) || null) === value) return;
    replaced = true;
    put(el, name, value);
  };

  /** The view's scroll, read where it happened (a board's column) or off the view's scroller */
  const scrollTop = (target: EventTarget | null) => {
    const pane = doc.querySelector('[data-list-pane]');
    if (target instanceof win.HTMLElement && pane?.contains(target)) return target.scrollTop;
    return doc.querySelector<HTMLElement>(SCROLLER)?.scrollTop ?? 0;
  };

  const setScrolled = (now: boolean) => {
    if (now === scrolled) return;
    scrolled = now;
    settled = performance.now() + PILL_SETTLE_MS;
    flag(root, 'data-islands-scrolled', now);
  };

  const onScroll = (e: Event) => {
    const t = e.target;
    // (Only the view's own scrolling: not the sidebar's lists, a menu's, the panel's.)
    const pane = doc.querySelector('[data-list-pane]');
    if (t instanceof win.Node && t !== doc && !pane?.contains(t)) return;
    // Read in this frame's measure, once (scroll events come right before the frame's rAF, and
    // measure read it again anyway): read here, each scroll event after a write (this flag, a
    // card opening) brought the styles up to date again, 10 in a row opening the new-task card
    // (MGrNUS0B).
    scheduleGlance();
  };

  const IH = [
    '--ih-x',
    '--ih-w',
    '--ih-y',
    '--ih-h',
    '--ih-dy',
    '--ih-dx',
    '--ih-nw',
    '--ih-nx',
    '--ih-s',
    '--ih-tx',
  ];
  /**
   * Lays the islands out: reads, and writes what changed (each write only when it does, so on most
   * frames of a scroll none), and returns the last writes, which change every style (a flag on the
   * root) or come from what's read last (to the bottom). Scheduled, it runs in the frame every
   * scroll fade reads in (frame-batch.ts) and those writes wait until they all have read; run at
   * once (`now`), they're made at once.
   */
  const look = (): (() => void) => {
    frame = null;
    whole = false;
    clearTimeout(rest);
    const phone = root.hasAttribute('data-glass-phone');
    const pane = doc.querySelector<HTMLElement>('[data-list-pane]');
    const top = pane?.querySelector<HTMLElement>(':scope > [data-page-top]') ?? null;
    const header = top?.querySelector<HTMLElement>(':scope > header') ?? null;
    // The view's scroll, also after a view changed under it (a new list starts at its top)
    setScrolled(nextScrolled(scrolled, scrollTop(null)));
    flag(root, 'data-islands-noheader', !!pane && !header);
    if (sized && sized !== header) {
      for (const name of IH) sized.style.removeProperty(name);
      sized = null;
    }
    const hole = header ? headerPill(header, phone) : undefined;
    // Phones: the status bar's fade leaves the header pill out (islands.css: it reaches 18 px
    // into it, and washed out its top edge, 9yDDL6H6)
    const fade = fades[0]!;
    for (const [name, v] of [
      ['--pill-x', hole?.x],
      ['--pill-y', hole?.y],
      ['--pill-w', hole?.w],
      ['--pill-h', hole?.h],
    ] as const)
      put(fade, name, v === undefined ? null : px(v));
    const panel = doc.querySelector<HTMLElement>('[data-testid=detail-panel]');
    replaced = false;
    const at = centred(pane, panel, phone);
    // The "to the top" and "to the bottom" stack: at the list's right end (centred and left), else
    // clear of the task panel, where that lies over the pane (a board)
    if (pane && !at) {
      const over =
        panel && panel.offsetWidth > 0
          ? Math.max(0, pane.getBoundingClientRect().right - panel.getBoundingClientRect().left)
          : 0;
      put(pane, '--islands-totop-r', px(over));
    }
    // "To the bottom" (EhHzs5GI): where the view has it (not on a board, whose columns scroll, nor
    // in the calendar), while enough lies below, and not while Undo or the batch bar is up (wide,
    // in a narrow pane they reach its corner)
    const scroller = pane?.querySelector<HTMLElement>('[data-glass-scroller]') ?? null;
    seen = {
      scroller,
      toBottom:
        !!scroller &&
        !!pane!.querySelector('[data-islands-to-bottom]') &&
        !doc.querySelector('[data-testid=undo-dock], [data-batch-bar]'),
    };
    // The column moved, so every row's style is out of date: how much lies below is read in the
    // next frame, when this one has brought them up to date anyway. Read here, it styled the whole
    // page once more.
    if (replaced && seen.toBottom) return scheduleGlance;
    return flagMore();
  };
  /** Reads whether enough lies below, and returns the write */
  const flagMore = () => {
    let more = false;
    if (seen?.scroller && seen.toBottom) {
      const { scroller } = seen;
      const cs = win.getComputedStyle(scroller);
      const rem = parseFloat(win.getComputedStyle(root).fontSize) || 16;
      more = moreBelow(
        scroller.scrollHeight -
          scroller.scrollTop -
          scroller.clientHeight -
          parseFloat(cs.paddingBottom),
        rem,
        root.hasAttribute('data-islands-more'),
      );
    }
    return () => {
      // (Last: a flag on the root dirties every style, read above while still clean)
      flag(root, 'data-islands-more', more);
    };
  };
  /**
   * What a scroll changes, and rows coming in or going as the list scrolls: whether the view is at
   * its top and how much lies below. Where the islands go doesn't: laying them out looks through
   * the whole page several times, which took a third of a scroll's work in a list of thousands
   * (TvcCSzE8). All of it when the view left its top or came back, while the pill moves there,
   * and once the scroll rests.
   */
  const glance = (): (() => void) => {
    const scroller = seen?.scroller;
    if (whole || !scroller?.isConnected || performance.now() < settled) return look();
    if (nextScrolled(scrolled, scroller.scrollTop) !== scrolled) return look();
    frame = null;
    clearTimeout(rest);
    rest = setTimeout(schedule, ROWS_REST_MS);
    return flagMore();
  };
  /** Lays them out now, what was scheduled with it */
  const measure = () => {
    frame?.();
    look()();
  };

  /** The panes the centred layout moved, to put back */
  let moved: { pane: HTMLElement; inset: HTMLElement } | null = null;
  const unmove = () => {
    if (!moved) return;
    for (const name of ['--gs', '--ge', '--ic-end', '--islands-totop-r'])
      moved.pane.style.removeProperty(name);
    moved.inset.style.removeProperty('--ic-panel');
    moved.inset.style.removeProperty('--ic-panel-end');
    moved = null;
  };
  /** What the layout was last laid out with (null: not yet) */
  let placedWith: { open: boolean; folded: boolean; dragged: number | null } | null = null;
  /** Where the island was last placed (--ic-island), null: where the layout didn't apply */
  let islandAt: string | null = null;
  const container = () =>
    doc.querySelector<HTMLElement>('[data-slot=sidebar-container][data-probe=sidebar]');
  let instantFrame = 0;
  let held: HTMLElement[] = [];
  /** Glides again (islands.css, instant) */
  const release = () => {
    win.cancelAnimationFrame(instantFrame);
    flag(root, 'data-islands-instant', false);
    for (const el of held) el.style.removeProperty('transition');
    held = [];
  };
  /** The island in its new place without its glides, in this frame (islands.css) */
  const instant = () => {
    release();
    flag(root, 'data-islands-instant', true);
    // (The container's and its inside's transitions are the app's Tailwind `!` utilities:
    // !important in a layer, which beats islands.css's. Inline, important, beats both.)
    const c = container();
    held = [c, c?.querySelector<HTMLElement>(':scope > [data-slot=sidebar-inner]')].filter(
      (el): el is HTMLElement => !!el,
    );
    for (const el of held) el.style.setProperty('transition', 'none', 'important');
    // (Back once the new place is drawn: two frames, as this may run outside a frame's callbacks)
    instantFrame = win.requestAnimationFrame(() => {
      instantFrame = win.requestAnimationFrame(release);
    });
  };

  /**
   * The list right after the island at the window's left, or centred in the room up to the task
   * panel or the window's edge (placeLayout, View options › Alignment, IcS9gLDL). The sidebar keeps its room
   * in the window's flow (so the app's pane keeps its width); the panel goes beside the list's
   * column. The list's pane still spans the window to its right edge (or the panel's left), so its
   * scrollbar is there: the column's place comes from its padding, start
   * and end apart (--gs, --ge, which every part of the pane pads with). Lists and views only:
   * boards and the calendar keep the full layout (the island at the same place).
   */
  const centred = (pane: HTMLElement | null, panel: HTMLElement | null, phone: boolean) => {
    const inset = pane?.closest<HTMLElement>('[data-slot=sidebar-inset]') ?? null;
    // A task panel: the app's side panel, or an open task's card enlarged into its place
    // (FloatTaskCard: it has the pane make room for it)
    // A panel on its way out (inert) gives its room back at once: it slides out as the list's sheet
    // widens, one glide (islands.css, redesign.css; weirdly staggered)
    const leaving = !!panel?.inert;
    const open =
      (!!panel && panel.offsetWidth > 0 && !leaving) ||
      (!!pane && parseFloat(pane.style.marginInlineEnd) > 0);
    const on = !phone && !!pane && !!inset;
    const at = on ? layoutFor(doc, pane!, open) : null;
    // (The panel's width, also while none is open: what one opening gets)
    const sized = on && !open ? layoutFor(doc, pane!, true) : at;
    const width = sized?.panelWidth ?? null;
    if (islandsLayout.panelWidth !== width) islandsLayout.panelWidth = width;
    const was = islandsLayout.centred;
    // What moved it: a task panel opening or closing (or its edge dragged) and the sidebar's fold
    // glide. Anything else (a window
    // resized, a board or the calendar shown) puts them in place at once, the island's surface and
    // what's on it alike (zCKn9V13: its surface glided by its own transition while its contents
    // and the rail jumped).
    const folded = !!container()?.closest('[data-state=collapsed]');
    const dragged = islandsLayout.dragged;
    const opened = placedWith !== null && placedWith.open !== open;
    // (Not with a tool switch, Tasks ↔ Routines or the calendar: the page just shows, its panel
    // coming or going with it, MainApp's html[data-tool-switch].)
    const switching = root.dataset.toolSwitch !== undefined;
    const glides =
      !switching &&
      placedWith !== null &&
      (placedWith.open !== open || placedWith.folded !== folded || placedWith.dragged !== dragged);
    placedWith = { open, folded, dragged };
    const island = at ? px(at.island) : null;
    if (!glides && islandAt !== island) instant();
    islandAt = island;
    if (was !== (at?.how ?? null)) islandsLayout.centred = at?.how ?? null;
    if (islandsLayout.column !== (at?.column ?? null)) islandsLayout.column = at?.column ?? null;
    flag(root, 'data-islands-centred', !!at);
    // (Left as it is where the layout doesn't apply, a board: nothing reads it without the flag,
    // and everything on the page inherits it, so each write restyled the whole page.)
    if (island !== null) put(root, '--ic-island', island);
    if (!at || !pane || !inset) {
      islandsLayout.panelToEdge = null;
      unmove();
      return null;
    }
    // Centred, a task panel opening or closing moves the list to the middle of the room it leaves:
    // the list glides there beside the panel's own glide (IcS9gLDL). (Its title measured before.)
    const title = pane.querySelector('h1') ?? pane;
    const slide =
      opened &&
      !switching &&
      moved?.pane === pane &&
      at.how === 'centre' &&
      was === 'centre' &&
      !reducedMotion()
        ? title.getBoundingClientRect().left
        : null;
    if (moved && moved.pane !== pane) unmove();
    moved = { pane, inset };
    // (Layout offsets: the pane and its card glide with transforms while the sidebar folds.)
    const left = inset.offsetLeft;
    const end = left + inset.offsetWidth;
    // The pane's end: just left of the panel, or the window's (the inset's) edge
    const right = at.panel !== null ? at.panel - MARGIN : end;
    const rem = parseFloat(win.getComputedStyle(root).fontSize) || 16;
    const scroller = pane.querySelector<HTMLElement>('[data-glass-scroller]');
    // (The scrollbar's gutter, kept on both edges)
    const sb = scroller ? (scroller.offsetWidth - scroller.clientWidth) / 2 : 0;
    // (A notebook: the rows' own inset only, the scroller's padding is redesign.css's)
    const book = pane.dataset.notebook !== undefined;
    place(
      pane,
      '--gs',
      px(book ? NOTEBOOK_PAD - 0.5 * rem : Math.max(0, at.column - left - sb - 0.5 * rem)),
    );
    place(
      pane,
      '--ge',
      px(
        book
          ? NOTEBOOK_PAD - 0.5 * rem
          : Math.max(0, right - sb - 0.5 * rem - (at.column + at.list)),
      ),
    );
    put(pane, '--ic-end', px(end - right));
    put(pane, '--islands-totop-r', px(right - (at.column + at.list) - 1.25 * rem));
    put(inset, '--ic-panel', at.panel !== null ? px(at.panel - left) : null);
    islandsLayout.panelToEdge = at.panel !== null ? end - at.panel : null;
    // (Where the panel ends: the islands tuner's Flush and docked sheet stops there)
    put(
      inset,
      '--ic-panel-end',
      at.panel !== null && at.panelWidth ? px(at.panel - left + at.panelWidth) : null,
    );
    // (Measured as laid out now; not through settle(), which would lay the islands out again.)
    const dx = slide === null ? 0 : slide - title.getBoundingClientRect().left;
    if (Math.abs(dx) >= 0.5)
      // By `translate` onto what holds it, taken over from where it's drawn if it's gliding still.
      play(
        pane,
        {
          key: 'islands-slide',
          kind: 'move',
          from: { ...REST, tx: dx },
          to: REST,
          duration: MOTION.panel,
          delay: 0,
          curve: curveOf(EASE.inOut),
        },
        { via: 'translate', onto: true, name: 'islands-slide' },
      );
    return at;
  };

  /**
   * The header pill: around the header's row (title and tools), near the top. Phones: where it is
   * on the screen, once it's shown.
   */
  const headerPill = (
    header: HTMLElement,
    phone: boolean,
  ): { x: number; y: number; w: number; h: number } | undefined => {
    // (Not what wraps onto a line of its own: Today's date, a board's description; nor the
    // section's row under the pill on phones.)
    const kids = [...header.children].filter(
      (c): c is HTMLElement =>
        c instanceof win.HTMLElement &&
        c.offsetWidth > 0 &&
        !c.classList.contains('basis-full') &&
        // (Phones: the section's row under the pill's, placed by islands.css)
        !c.hasAttribute('data-islands-section'),
    );
    const titleBlock = kids.find((k) => k.querySelector('h1'));
    const h1 = titleBlock?.querySelector<HTMLElement>('h1');
    if (!titleBlock || !h1) return;
    sized = header;
    // (Layout offsets, not boxes: what's moved into the pill is transformed.)
    // (Phones: the pill 12 px from the screen's edges, though the header's icon sits further in,
    // on the rows' checkboxes, and its buttons further out.)
    const kidsRight = Math.max(...kids.map((k) => k.offsetLeft + k.offsetWidth));
    const left = phone ? PHONE_PILL.edge : Math.min(...kids.map((k) => k.offsetLeft));
    const right = phone ? header.offsetWidth - PHONE_PILL.edge : kidsRight;
    const rowTop = titleBlock.offsetTop;
    const rowH = titleBlock.offsetHeight;
    const height = phone ? PHONE_PILL.height : 46;
    // (Phones: below the status bar, where the page top's padding puts the header: islands.css.)
    const bar = phone ? parseFloat(win.getComputedStyle(header.parentElement!).paddingTop) || 0 : 0;
    const y = phone ? 6 + bar : 10;
    // (Phones: the row spans the screen, 8 px from its edges: the pill is that wide.)
    const pad = phone ? 0 : 10;
    const dy = y + height / 2 + PILL_OPTICAL_DY - (header.offsetTop + rowTop + rowH / 2);
    // Phones: the list's icon and the name (with its section ▾) and ⋯, the name 18 px, the title
    // 18 px inside the pill, the buttons 8 px from its end. (All laid out in the header: it's
    // their offsetParent.)
    const inner = h1.parentElement as HTMLElement;
    const dx = phone ? left + PHONE_PILL.before - titleBlock.offsetLeft : 0;
    const tx = phone ? right - PHONE_PILL.after - kidsRight : 0;
    // (Of the title's full size, PageHeader's TITLE_PX.max: one fitted smaller stays a little
    // smaller. Not of its size now: fitTitle refits it as the name's room changes here.)
    const scale = PHONE_PILL.name / PHONE_TITLE_PX;
    // Phones: the room the button leaves and the smaller size give goes to the name, so it isn't
    // cut off earlier than at rest: its right edge stays where the title's was (and moves in with
    // the buttons).
    if (phone) {
      const end = titleBlock.offsetLeft + titleBlock.offsetWidth + tx;
      const at = titleBlock.offsetLeft + dx + (inner.offsetLeft - titleBlock.offsetLeft) * scale;
      put(header, '--ih-nw', px((end - at) / scale));
      // Where the name starts in the pill: the section's row under it lines up there (C3b). (Its
      // offset from the title block's own when that's its offsetParent, as it is.)
      const nameIn =
        inner.offsetParent === titleBlock
          ? inner.offsetLeft
          : inner.offsetLeft - titleBlock.offsetLeft;
      put(header, '--ih-nx', px(titleBlock.offsetLeft + dx + nameIn * scale));
      put(header, '--ih-s', String(Math.round(scale * 1000) / 1000));
      put(header, '--ih-tx', px(tx));
    } else {
      put(header, '--ih-nw', null);
      put(header, '--ih-nx', null);
      put(header, '--ih-s', null);
      put(header, '--ih-tx', null);
    }
    for (const k of kids)
      flag(
        k,
        'data-islands-tool',
        phone && k !== titleBlock && !k.matches('[data-slot=sidebar-trigger]'),
      );
    put(header, '--ih-x', px(left - pad));
    put(header, '--ih-w', px(right - left + 2 * pad));
    put(header, '--ih-y', px(y - header.offsetTop));
    put(header, '--ih-h', px(height));
    put(header, '--ih-dy', px(dy));
    put(header, '--ih-dx', px(dx));
    flag(titleBlock, 'data-islands-title', true);
    flag(inner, 'data-islands-name', true);
    placeTabs(header, phone, titleBlock, kids, {
      x: left - pad,
      y,
      w: right - left + 2 * pad,
      h: height,
    });
    if (!phone || !(header.offsetParent instanceof win.HTMLElement)) return;
    // (The page top isn't moved; the header is, and the pill counter to it: offsets.)
    const base = header.offsetParent.getBoundingClientRect();
    return {
      x: base.left + header.offsetLeft + left - pad,
      y: base.top + y,
      w: right - left + 2 * pad,
      h: height,
    };
  };

  /** The pane whose tabs were placed (islands.css --it-*), and their strip, watched */
  let tabbed: HTMLElement | null = null;
  let strip: HTMLElement | null = null;
  const IT = ['--it-tx', '--it-ty', '--it-x', '--it-y', '--it-w', '--it-h'];
  const unplaceTabs = () => {
    for (const name of IT) tabbed?.style.removeProperty(name);
    tabbed = null;
  };
  /**
   * Updates' and History's tabs (MainPane's [data-islands-tabs]) into the header's pill once
   * scrolled (tabsInPill): their move and the pill round them, on the pane (the header's pill and
   * the tabs both read them).
   */
  const placeTabs = (
    header: HTMLElement,
    phone: boolean,
    titleBlock: HTMLElement,
    kids: HTMLElement[],
    pill: Box,
  ) => {
    const pane = header.closest<HTMLElement>('[data-list-pane]');
    const list =
      pane?.querySelector<HTMLElement>(
        ':scope > main > [data-islands-tabs] [data-slot=tabs-list]',
      ) ?? null;
    if (list !== strip) {
      if (strip) ro.unobserve(strip);
      if (list) ro.observe(list);
      strip = list;
    }
    if (tabbed && (tabbed !== pane || !list)) unplaceTabs();
    if (!pane || !list) return;
    // Layout offsets in the pane (what's moved is transformed), then in the header's coordinates
    const within = (el: HTMLElement) => {
      let x = 0;
      let y = 0;
      for (
        let e: HTMLElement | null = el;
        e && e !== pane;
        e = e.offsetParent as HTMLElement | null
      ) {
        x += e.offsetLeft;
        y += e.offsetTop;
      }
      return { x, y };
    };
    const h = within(header);
    const l = within(list);
    // (The pill's y is the page top's, the header's parent: in the header's, less its offset.)
    const box = { ...pill, y: pill.y - header.offsetTop };
    // Desktops: the title's end in the pill. Its block takes the row: its icon's and its text's
    // end, from the screen at its size there now, back to its size at rest, then the pill's.
    let titleEnd = 0;
    if (!phone) {
      const at = titleBlock.getBoundingClientRect();
      const now = at.width / titleBlock.offsetWidth || 1;
      let end = titleBlock.querySelector('svg')?.getBoundingClientRect().right ?? at.left;
      const range = doc.createRange();
      const walk = doc.createTreeWalker(titleBlock, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent?.trim()) continue;
        range.selectNodeContents(n);
        end = Math.max(end, range.getBoundingClientRect().right);
      }
      titleEnd = titleBlock.offsetLeft + ((end - at.left) / now) * DESKTOP_TITLE_SCALE;
    }
    const tools = kids.filter((k) => k !== titleBlock && k.offsetLeft > titleBlock.offsetLeft);
    const at = tabsInPill({
      phone,
      pill: box,
      tabs: { x: l.x - h.x, y: l.y - h.y, w: list.offsetWidth, h: list.offsetHeight },
      titleEnd,
      toolsStart: Math.min(box.x + box.w, ...tools.map((k) => k.offsetLeft)),
    });
    tabbed = pane;
    put(pane, '--it-tx', px(at.tx));
    put(pane, '--it-ty', px(at.ty));
    put(pane, '--it-x', px(at.pill.x));
    put(pane, '--it-y', px(at.pill.y));
    put(pane, '--it-w', px(at.pill.w));
    put(pane, '--it-h', px(at.pill.h));
  };

  /** Next frame: what a scroll changes, or all if something else asks for it by then */
  const scheduleGlance = () => {
    // (The app's own window; a lab's frame has its own frames.)
    if (win === globalThis.window) frame ??= readThenWrite(glance);
    else if (!frame) {
      const id = win.requestAnimationFrame(() => glance()());
      frame = () => win.cancelAnimationFrame(id);
    }
  };
  const schedule = () => {
    whole = true;
    scheduleGlance();
  };
  // Phones: the page fading into the status bar and the navigation bar (islands.css)
  const fades = (['top', 'bottom'] as const).map((edge) => {
    const el = doc.createElement('div');
    el.dataset.islandsFade = edge;
    el.setAttribute('aria-hidden', 'true');
    doc.body.append(el);
    return el;
  });
  const ro = new win.ResizeObserver(schedule);
  ro.observe(root);
  // A new list pane (the app's start, another view): laid out before it's first drawn, not in the
  // next frame, which a busy start held back up to seconds while the list showed in the window's
  // middle, then jumped ~300 px to the island, out from under a link's task card (Mc7wo5Wj).
  let lastPane: Element | null = doc.querySelector('[data-list-pane]');
  // The pane's width and place (View options, another view's: Routines are wider than a list): a
  // change is laid out at once too, or the first frame of the view showed it at the old width
  // (Routines' cards in two columns, then three). And its kind: a list after a board has its column
  // elsewhere, which every row inherits, so in the next frame all of them were styled a second time.
  const sizeOf = (pane: Element | null) => {
    const d = (pane as HTMLElement | null)?.dataset;
    return d ? `${d.listWidth} ${d.listAlign} ${!!pane!.querySelector(UNCENTRED)}` : '';
  };
  let lastSize = sizeOf(lastPane);
  // Attributes: only the task panel's inert and the pane's width (inert comes and goes elsewhere
  // too, rows in a long list as it scrolls: each laid the page out again, frames went blank)
  const ours = (r: MutationRecord) =>
    r.type !== 'attributes' ||
    (r.attributeName === 'inert'
      ? (r.target as HTMLElement).dataset?.testid === 'detail-panel'
      : (r.target as HTMLElement).hasAttribute?.('data-list-pane'));
  // Typing: each key changes the text, and laying out reads the page from top to bottom (a list of
  // hundreds of rows, on every key). The editor may have grown a line, so once it pauses.
  const typed = (r: MutationRecord) =>
    !!(r.target instanceof win.Element ? r.target : r.target.parentElement)?.closest(
      '[contenteditable=true]',
    );
  let pause: ReturnType<typeof setTimeout> | undefined;
  const mo = new win.MutationObserver((records) => {
    if (!records.some(ours)) return;
    if (records.every((r) => !ours(r) || typed(r))) {
      clearTimeout(pause);
      pause = setTimeout(schedule, TYPING_PAUSE_MS);
      return;
    }
    // (The islands aren't in a list's rows, nor anything they're placed by.)
    if (records.every((r) => !ours(r) || onlyRows(r))) return scheduleGlance();
    const pane = doc.querySelector('[data-list-pane]');
    const size = sizeOf(pane);
    if (pane === lastPane && size === lastSize) return schedule();
    lastPane = pane;
    lastSize = size;
    measure();
  });
  mo.observe(doc.body, {
    childList: true,
    subtree: true,
    characterData: true,
    // (A task panel going: Svelte makes it inert as it starts to leave)
    attributes: true,
    attributeFilter: ['inert', 'data-list-width', 'data-list-align'],
  });
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  win.addEventListener('resize', schedule);
  // A FLIP measuring where things went (the pane's glide as the sidebar folds, chrome-motion)
  // sees the centred layout's new place, not the old one a frame longer (it jumped 66 px).
  const unsettle = onSettle(measure);
  flag(root, 'data-islands', true);
  // (In the next frame: after the app has drawn what changed, a dragged panel's width.)
  islandsLayout.relayout = schedule;
  islandsLayout.relayoutNow = measure;
  measure();

  return () => {
    unsettle();
    frame?.();
    release();
    ro.disconnect();
    mo.disconnect();
    clearTimeout(pause);
    clearTimeout(rest);
    unplaceTabs();
    doc.removeEventListener('scroll', onScroll, { capture: true });
    win.removeEventListener('resize', schedule);
    for (const el of fades) el.remove();
    unmove();
    islandsLayout.centred = null;
    islandsLayout.column = null;
    islandsLayout.panelWidth = null;
    islandsLayout.panelToEdge = null;
    islandsLayout.relayout = () => {};
    islandsLayout.relayoutNow = () => {};
    for (const name of [...root.attributes].map((a) => a.name))
      if (name.startsWith('data-islands')) root.removeAttribute(name);
    for (const el of doc.querySelectorAll(
      '[data-islands-title], [data-islands-name], [data-islands-tool]',
    )) {
      el.removeAttribute('data-islands-title');
      el.removeAttribute('data-islands-name');
      el.removeAttribute('data-islands-tool');
    }
  };
}
