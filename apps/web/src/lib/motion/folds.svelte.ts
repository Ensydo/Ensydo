/**
 * Folds: a block folding open or shut (foldBlock, foldAround) and the card's edge following it.
 * Split out of motion.svelte.ts, which re-exports what the app uses.
 */
import type { TransitionConfig } from 'svelte/transition';
import { slowed } from '#lib/animation-speed.js';
import { labeled, labelMotion } from '#lib/motion-label.js';
import { reducedMotion, MOTION } from './tokens';
import { holdPosition } from './layers.svelte';
import { liftOut, flushLifts, revealRow, coverRow } from './rows.svelte';
import { appLeaves } from './runtime/app-leaves';
import { CURVES, REST } from './runtime/plan';
import { ownerOf, play, settleOwn, transformOf } from './runtime/play';
import { glideScroll } from '#lib/scroll-motion.svelte.js';

/**
 * What follows `el` up to the list that scrolls: its siblings after it, and its parents'. In a card
 * (a new task's in place, or a task's over its row: up to its edge), past the card's own scrollers
 * too: what's in a card folding changes the card's height,
 * so its bottom row and the rows below it in the list move as well (they jumped,
 * qS7e3aLy). (A scroller that does scroll keeps its height: what follows
 * it doesn't move, and isn't moved.)
 */
export function after(el: HTMLElement) {
  const found: HTMLElement[] = [];
  const card = el.closest<HTMLElement>('[data-place-card], [data-float-card]');
  for (let node: HTMLElement | null = el; node?.parentElement; node = node.parentElement) {
    const p: HTMLElement = node.parentElement;
    let past = false;
    for (const sib of Array.from(p.children)) {
      if (sib === node) past = true;
      else if (past && sib instanceof HTMLElement && !sib.hasAttribute('data-leaving-row'))
        found.push(sib);
    }
    // (A task's card over its row is over the list, not in it: nothing past it moves.)
    if (p === document.body || p.hasAttribute('data-float-card')) break;
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && !(card?.contains(p) && p !== card))
      break;
  }
  return found;
}

/** A card in place whose edge follows a fold in it (`cardEdge`) */
interface CardEdge {
  /** The blocks folding that it follows */
  blocks: Element[];
  /** Its own animations on the card (what else plays on it means the card's own motion) */
  animations: Animation[];
  /** How far the card is seen from its layout now: px (taller: more) */
  off: () => number;
  /** Whether it has only just started (nothing moved yet) */
  fresh: () => boolean;
  /** How tall it's seen now (its box held at the taller height, less its clip), px */
  seen: () => number;
  /** Its height in its layout, where its edge ends, px */
  to: number;
  /** Lets go of the card (laid out as it is) */
  end: () => void;
}
const cardEdges = new WeakMap<HTMLElement, CardEdge>();

/**
 * A card in place whose edge follows a fold in it now (`cardEdge`: its box held at the taller of
 * its heights, a clip showing what's seen): how tall it's seen, the height its layout has, and
 * letting go of it (laid out as it is). Null: none. Something else that glides the card's own
 * height (FloatTaskCard's) leaves it to that one, or takes it over from what's seen.
 */
export function foldingEdge(card: HTMLElement) {
  const e = cardEdges.get(card);
  return e ? { seen: e.seen(), to: e.to, end: e.end } : null;
}
/** Blocks folding now, by `foldAround`, until it ends */
const foldingBlocks = new WeakSet<Element>();

/**
 * Before `block` in a card in place folds, with an earlier fold's edge still on its way: how far
 * the card is seen from its layout (taller: more), to start the new edge from there, and the
 * blocks that edge follows; that one let go of (the card laid out as it is). A block that holds
 * the earlier one's, folding in the same moment, takes its place: it's measured with it (a line
 * ticked just before Completed unfolds folds in too, inside it; counted twice, the card started
 * 60 px too tall). (null: nothing on its way.)
 */
function cardEdgeNow(card: HTMLElement, block: Element) {
  const running = cardEdges.get(card);
  if (!running) return null;
  const inside = running.fresh() && running.blocks.every((b) => b !== block && block.contains(b));
  const off = inside ? 0 : running.off();
  running.end();
  return { off, blocks: inside ? [block] : [...running.blocks, block] };
}

/**
 * A card in place `from` px tall, now `to` px in its layout (something in it folded open or away):
 * its edge glides there with what follows the fold (`foldAround`), as one. Its box holds the taller
 * of the two (what follows it in the list laid out as if it were `to` tall, by a margin) and a clip
 * shows what's seen of it; its shadow, which the clip would cut, is drawn by a layer behind it,
 * scaled from the old height to the new. Clip and scale are played by the compositor.
 */
function cardEdge(card: HTMLElement, from: number, to: number, blocks: Element[]) {
  if (Math.abs(from - to) < 0.5 || reducedMotion()) return;
  // (Opening or closing: its own motion draws its edge.)
  const mine = cardEdges.get(card)?.animations ?? [];
  if (card.getAnimations().some((a) => !mine.includes(a) && a.playState === 'running')) return;
  const parent = card.parentElement;
  if (!parent) return;
  const style = getComputedStyle(card);
  const radius = parseFloat(style.borderTopLeftRadius) || 0;
  const held = Math.max(from, to);
  const margin = parseFloat(style.marginBottom) || 0;
  if (held > to) {
    card.style.minHeight = `${held}px`;
    card.style.marginBottom = `${margin - (held - to)}px`;
  }
  const clip = (h: number) => ({ top: 0, right: 0, bottom: held - h, left: 0, r: radius });
  // Rests at its new edge (`pose`) until `end` lets go, with the card at its own height.
  const edge = play(
    card,
    {
      key: 'card-edge',
      kind: 'pose',
      from: { ...REST, clip: clip(from) },
      to: { ...REST, clip: clip(to) },
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    },
    { name: 'card-edge' },
  );
  let shadow: HTMLElement | null = null;
  let release = () => {};
  // (Over its shadow: unless it's above the page already, a task's card over its row.)
  const raised = !card.style.zIndex && style.zIndex === 'auto';
  if (style.boxShadow !== 'none') {
    release = holdPosition(parent);
    const r = card.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    shadow = document.createElement('div');
    shadow.setAttribute('aria-hidden', 'true');
    shadow.style.cssText = `position:absolute;pointer-events:none;margin:0;transform-origin:top;will-change:transform`;
    Object.assign(shadow.style, {
      left: `${r.left - pr.left - parent.clientLeft}px`,
      top: `${r.top - pr.top - parent.clientTop}px`,
      width: `${r.width}px`,
      height: `${to}px`,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
    });
    if (!raised && style.zIndex !== 'auto') shadow.style.zIndex = style.zIndex;
    parent.insertBefore(shadow, card);
    // Over its shadow
    if (raised) {
      if (style.position === 'static') card.style.position = 'relative';
      card.style.zIndex = '1';
    }
    card.style.boxShadow = 'none';
    play(
      shadow,
      {
        key: 'card-edge-shadow',
        kind: 'enter',
        from: { ...REST, sy: from / to },
        to: REST,
        duration: MOTION.move,
        delay: 0,
        curve: CURVES.out,
      },
      { via: 'translate', name: 'card-edge-shadow' },
    );
  }
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    if (cardEdges.get(card) === self) cardEdges.delete(card);
    settleOwn(card, edge);
    for (const prop of ['min-height', 'margin-bottom', 'box-shadow'])
      card.style.removeProperty(prop);
    if (shadow) {
      shadow.remove();
      if (raised) {
        card.style.removeProperty('z-index');
        card.style.removeProperty('position');
      }
      release();
    }
  };
  const self: CardEdge = {
    blocks,
    animations: edge.animations,
    // (What's still to go: the clip's cut now, less where it ends.)
    off: () => held - to - (edge.drawn().clip?.bottom ?? held - to),
    fresh: () => edge.time() < 34,
    seen: () => held - (edge.drawn().clip?.bottom ?? held - to),
    to,
    end,
  };
  cardEdges.set(card, self);
  void edge.finished.then((done) => done && end());
}

/**
 * The block itself, uncovered from its top (folding open) or covered from its bottom (away, lifted
 * out where it was): the rows' own reveal and cover, through the motion runtime (from where it's
 * drawn when a fold turns back). Svelte only waits for it.
 */
function foldSelf(node: HTMLElement, out: boolean): TransitionConfig {
  const label = out ? 'fold-cover' : 'fold-reveal';
  if (out) coverRow(node, node.getBoundingClientRect().height, label);
  else revealRow(node);
  return labeled(node, label, { duration: slowed(MOTION.move) });
}

/**
 * A block folding away near the end of a list scrolled to (nearly) its end: without it the list
 * would be shorter than its scroll, and the browser would clamp the scroll at once, as it's
 * lifted out and again as it goes, so everything jumped down (a new task's card thrown away at
 * the list's end, ZxXsCbuv: motion:check `new`, `phone-fab-hold`). The list keeps that room at
 * its end while it glides back by as much, then lets it go.
 */
function holdListEnd(node: HTMLElement) {
  let list: HTMLElement | null = null;
  for (let p = node.parentElement; p; p = p.parentElement)
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) {
      list = p;
      break;
    }
  if (!list) return;
  const s = getComputedStyle(node);
  const size =
    node.offsetHeight + (parseFloat(s.marginTop) || 0) + (parseFloat(s.marginBottom) || 0);
  const excess = list.scrollTop - (list.scrollHeight - size - list.clientHeight);
  if (!(excess >= 0.5)) return;
  const pad = list.style.paddingBottom;
  list.style.paddingBottom = `${(parseFloat(getComputedStyle(list).paddingBottom) || 0) + excess}px`;
  const scroller = list;
  void glideScroll(scroller, { top: scroller.scrollTop - excess }).finally(() => {
    scroller.style.paddingBottom = pad;
  });
}

/**
 * A block folding open (`out` false) or away: what follows it glides from where it's drawn to
 * where it is now (a local FLIP), the block itself is uncovered or covered (`foldSelf`). Only what's
 * on the screen moves. Through the motion runtime: a follower already gliding (an earlier fold, a
 * FLIP) goes on from where it's seen, so blocks folding in the same frame add up by themselves
 * (`_together` is kept for its callers; 2glhgme7). `still`: what came in its place in the same
 * update (a new task's row, its mark going): there at once, not gliding over from past the block.
 */
export function foldAround(
  node: HTMLElement,
  out: boolean,
  _together = false,
  still: Element | null = null,
): TransitionConfig {
  const card = node.closest<HTMLElement>('[data-place-card], [data-float-card]');
  if (card) {
    // Inside a block of the card that's folding itself (a line just ticked, coming with Completed
    // as it unfolds): that one moves what follows and the card's edge.
    for (let p = node.parentElement; p && p !== card; p = p.parentElement)
      if (foldingBlocks.has(p)) return foldSelf(node, out);
    foldingBlocks.add(node);
    setTimeout(() => foldingBlocks.delete(node), slowed(MOTION.move));
  }
  // (An earlier fold's edge let go of first: what's measured here is the layout.)
  const running = card && cardEdgeNow(card, node);
  const followers = after(node).filter((f) => !still?.contains(f) && !f.contains(still));
  const tops = () => followers.map((f) => f.getBoundingClientRect().top);
  const height = () => card?.getBoundingClientRect().height ?? 0;
  let before: number[];
  let from: number;
  if (out) {
    // (Where they were drawn: before what came in its place, which is laid out already.)
    const came = still instanceof HTMLElement ? still : null;
    const display = came?.style.display ?? '';
    if (came) came.style.display = 'none';
    before = tops();
    from = height();
    if (came) came.style.display = display;
    stopFollowing(followers);
    // (Not a block inside a card: the card's edge moves what follows it.)
    if (!card || card === node) holdListEnd(node);
    const restore = liftOut(node);
    node.addEventListener('outroend', restore, { once: true });
    // (Reversed, as `transition:`: back without an `outroend`.)
    node.addEventListener('introstart', restore, { once: true });
    // (Out of the layout now, for what follows to be measured without it.)
    flushLifts();
  } else {
    // Where they're seen without it (once, at the start).
    const display = node.style.display;
    node.style.display = 'none';
    before = tops();
    from = height();
    stopFollowing(followers);
    node.style.display = display;
  }
  const now = tops();
  if (card) cardEdge(card, from + (running?.off ?? 0), height(), running?.blocks ?? [node]);
  const view = { top: 0, bottom: innerHeight };
  followers.forEach((f, i) => {
    const dy = before[i]! - now[i]!;
    const h = f.offsetHeight;
    if (!(Math.abs(dy) >= 0.5)) return;
    if (now[i]! + h < view.top || Math.min(now[i]!, before[i]!) > view.bottom) return;
    labelMotion(f, 'fold-follow');
    play(
      f,
      {
        key: 'fold-follow',
        kind: 'move',
        from: { ...REST, ty: dy },
        to: REST,
        duration: MOTION.move,
        delay: 0,
        curve: CURVES.out,
      },
      { keep: false, name: 'fold-follow' },
    );
  });
  return foldSelf(node, out);
}

/**
 * What moves what follows stopped (it's measured in the layout, glided anew from where it's
 * drawn). Not what only fades or clips it: the calendar's cross-fading copy follows a folding
 * block too, and its fade cut off dropped the old days at once (phone-calendar-plan-3day).
 */
function stopFollowing(followers: HTMLElement[]) {
  for (const f of followers) {
    const o = ownerOf(f);
    if (o && transformOf(o.track.from) !== transformOf(o.track.to)) o.playing.cancel();
  }
}

// Not reactive, like `moving`.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const movingLines = new Set<string>();
let lineMovedAt = -Infinity;
/** A checklist line ticked (or unticked): it folds away and unfolds under Completed (or back). */
export function markLine(id: string) {
  movingLines.add(id);
  lineMovedAt = performance.now();
  setTimeout(() => movingLines.delete(id), 1500);
}
/** How long a ticked line stays in place, ticked, before it moves */
export const LINE_PAUSE_MS = 300;
/**
 * A checklist line's transition (global, as its list changes): folds only when it was just
 * ticked. Without `id`: the Completed heading, when any line just moved.
 */
export function lineMotion(node: Element, id?: string, options?: { direction?: string }) {
  // (Without parameters, Svelte passes an empty object.)
  const moved =
    typeof id === 'string' ? movingLines.has(id) : performance.now() - lineMovedAt < 1500;
  if (!moved || appLeaves() || reducedMotion()) return { duration: 0 };
  // Together: the line folding away from one part and the one unfolding in the other start in the
  // same frame, so what follows both (the rest of the card) takes both offsets, which cancel out:
  // it stays where it is. (Alone, the second replaced the first's and the rest of the card dipped
  // a line and slid back.)
  clipLines(node);
  return labeled(
    node,
    'checklist-line',
    foldAround(node as HTMLElement, options?.direction === 'out', true),
  );
}

/** Checklists whose lines are moving, by how many */
const clipping = new WeakMap<HTMLElement, number>();
/**
 * While a line moves, its checklist is clipped at its bottom (with room for focus rings): the
 * Completed lines glide up carrying the arriving line's room (clipped, not drawn yet) past the
 * checklist's end, which made the card's scroller overflow for a moment (a scrollbar flashing on
 * a laptop's classic scrollbars, the card scrolling).
 */
function clipLines(node: Element) {
  const list = node.closest<HTMLElement>('[data-checklist]');
  if (!list) return;
  const n = clipping.get(list) ?? 0;
  clipping.set(list, n + 1);
  if (!n) list.style.overflowY = 'clip';
  setTimeout(
    () => {
      const left = (clipping.get(list) ?? 1) - 1;
      clipping.set(list, left);
      if (!left) list.style.overflowY = '';
    },
    slowed(MOTION.move) + 50,
  );
}

/**
 * A block that folds open or away (a list's sublists, the board's Completed, the schedule,
 * archived habits): its height and opacity, so what's below slides. Use as local `in:` and `out:`
 * on the `{#if}` that folds, not `transition:`: Svelte tells that one's function no direction
 * ('both'), so a block folding away was measured as if it came (the checklist's Completed, its
 * card and the rows below jumped at the end, qS7e3aLy).
 */
/** A notice coming or going above the list: as `foldBlock`. */
export function noticeMotion(node: Element, _params?: unknown, options?: { direction?: string }) {
  if (reducedMotion()) return { duration: 0 };
  return foldAround(node as HTMLElement, options?.direction === 'out');
}

/** `still`: as foldAround's */
export function foldBlock(
  node: Element,
  params?: { still?: Element | null } | null,
  options?: { direction?: string },
) {
  if (appLeaves() || reducedMotion()) return { duration: 0 };
  return foldAround(node as HTMLElement, options?.direction === 'out', false, params?.still);
}

/** As `foldBlock`, for blocks that fold in the same frame (a drag's empty groups, GroupDrop) */
export function foldTogether(node: Element, _params?: unknown, options?: { direction?: string }) {
  if (appLeaves() || reducedMotion()) return { duration: 0 };
  return foldAround(node as HTMLElement, options?.direction === 'out', true);
}
