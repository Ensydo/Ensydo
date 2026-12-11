import { centredLayout, GAP, MIN_LIST, ROOMY_GAP } from '#lib/islands.js';

/**
 * The /dev/layout lab's desktop models (gjwzs0xU): where the sidebar island, the list and the task
 * panel go for a window, a list width and position, and a panel width, today (lib/islands.ts as on
 * main) and in the options. Plain numbers, px from the window's left.
 */

export type Model = 'today' | 'docked' | 'beside' | 'fill' | 'grow' | 'slide' | 'group';
/** Where the list sits: today's two settings, or one of the Auto rules (no setting) */
export type SnapMode = 'late' | 'fill' | 'docked' | 'attached';
export type Align = 'centre' | 'left' | 'auto-gap' | 'auto-slide' | 'auto-width' | 'auto-huge';

/** Auto (by window width): the panel width it keeps room for, so opening a task moves nothing */
export const ROOM_FOR_PANEL = 400;
/** Auto (left, centred on huge windows): from this window width on, the list sits in the middle */
export const HUGE = 1800;
/** Auto 2 (room on the left): the least room left of the sidebar island for the middle (px) */
export const MIN_GAP = 200;
/** B2: a panel you never resized takes the free room right of the list, from AUTO_MIN to AUTO_MAX */
export const AUTO_MIN = 400;
export const AUTO_MAX = 500;

export interface Input {
  /** The window's width */
  width: number;
  /** The list's width setting in px (Infinity: Full) */
  list: number;
  align: Align;
  /** The sidebar island's width */
  island: number;
  /** The task panel's width, or null: closed */
  panel: number | null;
  /** Today and Beside: the list's width beside the panel, as a drag of its left edge left it */
  beside: number | null;
  /** Auto 2: the least room left of the island for the list to sit in the middle (MIN_GAP) */
  minGap?: number;
  /** B2: the panel was never resized (its width comes from the room, AUTO_MIN to AUTO_MAX) */
  panelAuto?: boolean;
  /** B2: snap a list in the middle to the left once the panel needs that much of its width */
  snap?: boolean;
  /** B2: how much of its width a centred list gives up to the panel before the snap (px) */
  snapGive?: number;
  /**
   * B2: how the snap goes (rounds to compare):
   * - late (round 4): only once the list gave up as much width as there's room left of the
   *   island; the list's right edge and the panel stay put, the list gets its width back;
   * - fill (round 5): as soon as the list would give up width; the panel's left edge follows the
   *   list and it takes the freed room to the window's edge (its width jumps);
   * - docked (round 6): the same moment; the panel stays at the window's right edge at its width
   *   (a gap opens beside the list, closing as it widens);
   * - attached (round 7): the same moment; the panel moves with the list at its width, its right
   *   edge moves out as it widens.
   */
  snapMode?: SnapMode;
}

export interface Placed {
  island: number;
  column: number;
  list: number;
  panel: number | null;
  panelWidth: number | null;
  /** Today: the normal layout (no islands' centring: too narrow) */
  normal?: boolean;
}

export const MARGIN = 10;
export { GAP, MIN_LIST, ROOMY_GAP };

/** The panel: 320 px at least, at most 55% of the list pane (as lib/workspace/shell.svelte.ts) */
export const panelMin = 320;
export const panelMax = (i: Input) => Math.round((i.width - i.island - MARGIN) * 0.55);
const clampPanel = (i: Input, w: number) =>
  Math.round(Math.min(panelMax(i), Math.max(panelMin, w)));

function layout(i: Input, align: 'centre' | 'left', list = i.list, panel: number | null = null) {
  return centredLayout({
    width: i.width,
    list,
    island: i.island,
    panel,
    gap: GAP,
    roomy: ROOMY_GAP,
    margin: MARGIN,
    min: MIN_LIST,
    align,
  });
}

/**
 * The Auto rules, resolved to today's two places for a window:
 * - auto-gap: the middle where that leaves at least `minGap` px left of the sidebar island (a
 *   smaller strip there reads as a mistake, not as centred); at the left otherwise. Only the
 *   window and the list's width decide it, never the task panel;
 * - auto-slide: always the middle (what a task's panel does to it is `slideFirst`);
 * - auto-width: the middle while a ROOM_FOR_PANEL panel still fits right of the centred list, so
 *   opening a task moves nothing; at the left beside the island otherwise;
 * - auto-huge: at the left, in the middle from HUGE px on.
 */
export function resolveAlign(i: Input): 'centre' | 'left' {
  if (i.align === 'centre' || i.align === 'left') return i.align;
  if (i.align === 'auto-slide') return 'centre';
  if (i.align === 'auto-gap') {
    const mid = layout(i, 'centre');
    return mid && mid.island >= (i.minGap ?? MIN_GAP) ? 'centre' : 'left';
  }
  if (i.align === 'auto-huge') return i.width >= HUGE ? 'centre' : 'left';
  const at = layout(i, 'centre');
  if (!at) return 'left';
  return at.column + at.list + at.gap + ROOM_FOR_PANEL <= i.width - MARGIN ? 'centre' : 'left';
}

/** Where the islands' layout puts things with no panel (the same in every model) */
function base(i: Input) {
  return layout(i, resolveAlign(i));
}

/** The normal layout (today, too narrow for the islands): the list fills, the panel at the right */
function normal(i: Input, panel: number): Placed {
  const island = MARGIN;
  const column = island + i.island + GAP;
  const p = i.width - MARGIN - panel;
  return { island, column, list: p - GAP - column, panel: p, panelWidth: panel, normal: true };
}

/** Today: lib/islands.ts layoutFor, with the list beside the panel as its drag left it */
export function today(i: Input, listOverride?: number): Placed {
  const p = i.panel === null ? null : clampPanel(i, i.panel);
  let list = i.list;
  if (listOverride !== undefined) list = Math.min(list, listOverride);
  else if (p !== null && i.beside) list = Math.min(list, i.beside);
  const at = layout(i, resolveAlign(i), list, p);
  if (!at) return normal(i, p ?? 0);
  return { island: at.island, column: at.column, list: at.list, panel: at.panel, panelWidth: p };
}

/** Today's drag of the panel's left edge (shell.svelte.ts #resizer + islands.ts listForPanelAt) */
export function todayBeside(i: Input, panel: number, left: number): number | null {
  const widest = today({ ...i, panel }, Infinity);
  if (widest.normal) return null;
  let lo = MIN_LIST;
  let hi = widest.list;
  for (let n = 0; n < 24 && hi - lo > 0.5; n++) {
    const mid = (lo + hi) / 2;
    const at = today({ ...i, panel }, mid);
    if (!at.normal && at.panel !== null && at.panel <= left) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo);
}

/**
 * Moves the list's right edge, then the island and the list together, to the left until the list
 * ends `gap` before `right`; the list never narrower than MIN_LIST, the island never past the margin.
 * Returns how far it fell short (px).
 */
function giveRoom(p: { island: number; column: number; list: number }, right: number, gap: number) {
  let over = p.column + p.list + gap - right;
  if (over <= 0) return 0;
  const narrow = Math.min(over, p.list - MIN_LIST);
  p.list -= narrow;
  over -= narrow;
  const slide = Math.min(over, p.island - MARGIN);
  p.island -= slide;
  p.column -= slide;
  return over - slide;
}

/** As giveRoom, but the island and the list slide left first, and only then does the list narrow */
function slideRoom(
  p: { island: number; column: number; list: number },
  right: number,
  gap: number,
) {
  let over = p.column + p.list + gap - right;
  if (over <= 0) return 0;
  const slide = Math.min(over, p.island - MARGIN);
  p.island -= slide;
  p.column -= slide;
  over -= slide;
  const narrow = Math.min(over, p.list - MIN_LIST);
  p.list -= narrow;
  return over - narrow;
}

/** As giveRoom, but the list only narrows (from its right): the island and the list never move */
function narrowRoom(
  p: { island: number; column: number; list: number },
  right: number,
  gap: number,
) {
  const over = p.column + p.list + gap - right;
  if (over <= 0) return 0;
  const narrow = Math.min(over, p.list - MIN_LIST);
  p.list -= narrow;
  return over - narrow;
}

/** A: the panel docked at the window's right edge; the list gives way only where they'd meet */
export function docked(i: Input): Placed {
  const b = base(i)!;
  const p = { island: b.island, column: b.column, list: b.list };
  if (i.panel === null) return { ...p, panel: null, panelWidth: null };
  const w = Math.min(clampPanel(i, i.panel), dockedMax(i));
  const left = i.width - MARGIN - w;
  (i.align === 'auto-slide' ? slideRoom : giveRoom)(p, left, GAP);
  return { ...p, panel: left, panelWidth: w };
}

/** A: the widest the panel gets (the list at its narrowest, the island at the margin) */
export function dockedMax(i: Input) {
  return i.width - 2 * MARGIN - i.island - 2 * GAP - MIN_LIST;
}

/**
 * B: the panel right beside the list (today's look). Its left edge narrows the list from the right
 * (remembered, `beside`), the island and the list's left edge never move while it's dragged.
 */
export function beside(i: Input): Placed {
  const b = base(i)!;
  const p = {
    island: b.island,
    column: b.column,
    list: i.panel !== null && i.beside ? Math.min(b.list, i.beside) : b.list,
  };
  if (i.panel === null) return { ...p, panel: null, panelWidth: null };
  const g = b.gap;
  let w = clampPanel(i, i.panel);
  // Where it doesn't fit beside the list: the list gives way, then the group slides left
  const short = (i.align === 'auto-slide' ? slideRoom : giveRoom)(p, i.width - MARGIN - w, g);
  w -= short;
  return { ...p, panel: p.column + p.list + g, panelWidth: w };
}

/**
 * B1 Fill to the right: the panel starts right after the list and takes the free room up to the
 * window's edge (panelMin to panelMax). Its left edge narrows the list from the right (remembered,
 * as B); its stored width is only used where there's no free room.
 */
export function fill(i: Input): Placed {
  const b = base(i)!;
  const p = {
    island: b.island,
    column: b.column,
    list: i.panel !== null && i.beside ? Math.min(b.list, i.beside) : b.list,
  };
  if (i.panel === null) return { ...p, panel: null, panelWidth: null };
  const g = b.gap;
  const free = i.width - MARGIN - (p.column + p.list + g);
  let w = free >= panelMin ? Math.min(free, panelMax(i)) : clampPanel(i, i.panel);
  const short = (i.align === 'auto-slide' ? slideRoom : giveRoom)(p, i.width - MARGIN - w, g);
  w -= short;
  return { ...p, panel: p.column + p.list + g, panelWidth: Math.round(w) };
}

/**
 * B2 Drag widens to the right: the panel keeps one stored width and sits right after the list.
 * Wider than the free room, the list narrows from its right (worked out each time, never stored);
 * so dragging the left edge first pushes the right edge out to the window's edge, then eats into
 * the list, never moving it (with the list at its narrowest the panel stops growing). B3 Slide,
 * then narrow: the same, but the island and the list slide left first.
 */
export function grow(i: Input, slideFirst = false): Placed {
  let b = base(i)!;
  if (i.panel === null)
    return { island: b.island, column: b.column, list: b.list, panel: null, panelWidth: null };
  const want = (at: typeof b) => {
    if (!i.panelAuto) return clampPanel(i, i.panel!);
    const free = i.width - MARGIN - (at.column + at.list + at.gap);
    return clampPanel(i, Math.min(AUTO_MAX, Math.max(AUTO_MIN, free)));
  };
  let w = want(b);
  // Snap (B2): a centred island and list go to the left at their full width, in one step, once
  // the panel needs the list's width; `snapMode` says when exactly and where the panel goes.
  const mode = i.snapMode ?? 'attached';
  let snapped = false;
  if (!slideFirst && i.snap && b.island > MARGIN && resolveAlign(i) === 'centre') {
    const needs = b.column + b.list + b.gap + w - (i.width - MARGIN);
    const left = layout(i, 'left');
    const at = mode === 'late' ? b.island - (left?.island ?? MARGIN) : (i.snapGive ?? 0);
    if (left && (mode === 'late' ? needs >= at : needs > at)) {
      b = left;
      snapped = true;
      if (mode === 'late') w = want(b);
      if (mode === 'fill') w = Math.max(w, want(b));
    }
  }
  const p = { island: b.island, column: b.column, list: b.list };
  const order = slideFirst || i.align === 'auto-slide' ? slideRoom : narrowRoom;
  w -= order(p, i.width - MARGIN - w, b.gap);
  let x = p.column + p.list + b.gap;
  if (snapped && mode === 'fill') w = Math.max(w, i.width - MARGIN - x);
  if (snapped && mode === 'docked') x = i.width - MARGIN - w;
  return { ...p, panel: x, panelWidth: w };
}

/** C: the island, the list and the panel centred as one group (left: from the margin) */
export function group(i: Input): Placed {
  const w = i.panel === null ? null : clampPanel(i, i.panel);
  const room = i.width - 2 * MARGIN - i.island - (w === null ? 0 : w);
  // The gaps as wide as there's room for (48 px), the list as wide as its setting allows
  const fixed = Number.isFinite(i.list) ? i.list : MIN_LIST;
  const spare = room - fixed - 2 * GAP;
  const g = GAP + Math.max(0, Math.min(ROOMY_GAP - GAP, Math.floor(spare / 2)));
  const list = Math.max(MIN_LIST, Math.min(i.list, room - 2 * g));
  const total = i.island + g + list + g + (w ?? 0) - (w === null ? g : 0);
  if (w === null) {
    // No panel: as today (the list in the window's middle, where it fits)
    const b = base(i)!;
    return { island: b.island, column: b.column, list: b.list, panel: null, panelWidth: null };
  }
  const x =
    resolveAlign(i) === 'left' ? MARGIN : Math.max(MARGIN, Math.round((i.width - total) / 2));
  const column = x + i.island + g;
  return { island: x, column, list, panel: column + list + g, panelWidth: w };
}

export function place(model: Model, i: Input): Placed {
  if (model === 'docked') return docked(i);
  if (model === 'beside') return beside(i);
  if (model === 'fill') return fill(i);
  if (model === 'grow') return grow(i);
  if (model === 'slide') return grow(i, true);
  if (model === 'group') return group(i);
  return today(i);
}
