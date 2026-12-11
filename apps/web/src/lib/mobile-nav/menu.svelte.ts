import { afterPaint } from '#lib/gradually.svelte.js';
import { actionLabel } from '#lib/telemetry-span.js';
import { EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { CURVES, REST, type Curve } from '#lib/motion/runtime/plan.js';
import { ownerOf, play, type Playing } from '#lib/motion/runtime/play.js';
import { flushSync, tick as settle } from 'svelte';
import { innerWidth } from 'svelte/reactivity/window';
import { tick, press as pressTick } from '#lib/haptics.js';
import { tips } from '#lib/tips.svelte.js';
import { navItemAt, type NavLine } from '#lib/nav-bands.js';
import { letGoSpeed, onSheetRise, settleSheet, track, type DragSamples } from '#lib/sheet.js';
import type { Shape } from '#lib/bar-motion.svelte.js';
import { DRAG_PX } from './add-drag.svelte.js';
import type { NavItems } from './items.svelte.js';
import { curveOfCss, type PillSurface } from './pill.svelte.js';

/**
 * The bar's cards: Browse (`places`), Search (`go`, the list's sections in it too) and a slot's
 * places (`slot`, a bar place held, Search too).
 */
export type Menu = 'go' | 'places' | 'slot' | 'cell';

/**
 * The list header's View (a button beside its ⋯, as on the desktop): a normal
 * sheet, not a card of the bar (IcyrKPKB). MobileNav shows it (ViewSheet).
 */
export const viewSheet = $state({ open: false });

/**
 * The cards' timing (KC1gRcmG, from the user's nav-pill mockup): the card takes 260 ms both ways
 * on a curve that keeps moving to the end (EASE.sheet put most of a close into its first two
 * frames). Its items ride with the card's top edge and fade in at once, in 160 ms: delayed, the
 * card stood empty while it moved most (60 % in 40 ms). From another card its items fade out
 * first, in MOTION.fade.
 */
/** A card's top following its content (`refit`), and its items riding with it */
const REFIT_EASE = EASE.inOut;

export const MENU = {
  ms: 260,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  fade: 160,
  /** The card's corners, rounder than a sheet's */
  radius: 26,
  /** The card's margin to the screen's edges, each side */
  margin: 12,
  /**
   * Opening, the card is as wide as it'll be by this share of `ms` (over +, while its items are
   * still fading in), then only rises: else it seemed to come in from the left too (qAzRdl9g)
   */
  widthBy: 0.15,
} as const;

/**
 * The phone bar's cards (MobileNav): opening and closing them (the surface grows into the card and
 * shrinks back, the items riding with its top edge), and the finger sliding up from a button onto
 * an item (held at a box's edge, it scrolls).
 */
export function navMenu(p: {
  items: NavItems;
  /** The bar's surface (made after the menu: read when used) */
  readonly surface: PillSurface;
  /** + is being dragged: the buttons take no press */
  readonly dragging: boolean;
}) {
  const { items } = p;
  const cardCurve = curveOfCss(MENU.easing);
  /** The items' fade-out as the card closes: late, gone once it's the pill again */
  const closeCurve = curveOfCss('cubic-bezier(0.55, 0, 0.85, 0.35)');
  /** An element's opacity fade from `from` to `to` (a pose: it stays as it ends) */
  const fade = (el: HTMLElement, from: number, to: number, ms: number, curve: Curve) =>
    play(
      el,
      {
        key: 'nav-content',
        kind: 'pose',
        from: { ...REST, opacity: from },
        to: { ...REST, opacity: to },
        duration: ms,
        delay: 0,
        curve,
      },
      { name: 'nav-content' },
    );
  /** The menu open (null: none, though the bar may still be shrinking back) */
  let open = $state<Menu | null>(null);
  /** The menu whose items are in the card: it stays while the card shrinks away */
  let shown = $state<Menu | null>(null);
  let contentEl = $state<HTMLElement>();
  /** The card's items, in a layer that rides with its top edge (`slide`) */
  let slideEl = $state<HTMLElement>();
  /** Where the items' layer is now, mid-slide too (px down from its place) */
  function slidY() {
    const t = slideEl ? getComputedStyle(slideEl).translate : 'none';
    return t === 'none' ? 0 : parseFloat(t.split(' ')[1] ?? '0') || 0;
  }
  /**
   * The items ride with the card's top edge as it grows (from `fromY` px down, the
   * card's height when it opens from the pill) and as it shrinks, on the card's own time and
   * curve, so they move with the card instead of the edge sweeping over them (the mockup's feel).
   */
  function slide(toY: number, fromY = slidY(), ms: number = MENU.ms, curve: Curve = cardCurve) {
    if (!slideEl) return;
    ownerOf(slideEl)?.playing.cancel();
    if (reducedMotion() || fromY === toY) return void (slideEl.style.translate = '');
    // (A pose: it stays where it ends, the card shut or open.)
    play(
      slideEl,
      {
        key: 'nav-slide',
        kind: 'pose',
        from: { ...REST, ty: fromY },
        to: { ...REST, ty: toY },
        duration: ms,
        delay: 0,
        curve,
      },
      // (By `translate`, as on main: Chrome left a `transform` of it to the main thread, menu-cost.)
      { name: 'nav-slide', via: 'translate' },
    );
  }
  /** The card shown (the others are kept built, hidden: MobileNavMenu's `built`) */
  const shownCard = () =>
    contentEl?.querySelector<HTMLElement>(`[data-nav-card="${shown}"]`) ?? undefined;
  /** Places' column (the places and lists), a box that scrolls */
  let listsEl = $state<HTMLElement>();
  /** The card: the screen's width less a margin each side */
  const cardW = $derived((innerWidth.current ?? 400) - 2 * MENU.margin);
  /** Where the card's content sits: its left edge from the bar's, the bar's width (cardShape) */
  let cardAt = $state<{ dl: number; bar: number } | null>(null);
  let fadeOut: Playing | null = null;
  /** The items fading in as the card grows (all at once: they no longer rise one by one) */
  let fadeIn: Playing | null = null;
  /** The items' opacity as shown now (also mid-fade), to fade on from there */
  const shownOpacity = (el: HTMLElement | undefined) =>
    el ? Number(getComputedStyle(el).opacity) : 0;
  /**
   * Closed for a sheet an item opens (Search, you, Settings): the shade stays until the sheet's starts to come,
   * then crossfades into it. Else the page showed bare between the two (YNMvJjmV).
   */
  let handing = $state(false);
  /** The last close handed the shade over (its fade is the sheet's) */
  let handed = $state(false);
  let stopHanding: (() => void) | null = null;
  function handOver() {
    stopHanding?.();
    handing = handed = true;
    const done = () => {
      stopHanding = null;
      cancel();
      clearTimeout(timer);
      handing = false;
    };
    const cancel = onSheetRise(done);
    // No sheet after all.
    const timer = setTimeout(done, 1500);
    stopHanding = done;
  }

  async function openMenu(which: Menu) {
    actionLabel(which === 'slot' || which === 'cell' ? 'slot-hold' : `menu-${which}`);
    if (open === which) return;
    stopHanding?.();
    handed = false;
    items.here = which === 'go' ? items.sectionAtTop() : null;
    hover = null;
    // (A cell's picker is Browse's own: back from it, Browse is as it was)
    if (which !== 'places' && which !== 'cell') {
      tall = false;
      settling++;
      unhold();
    }
    open = which;
    // From the other menu: its items fade first (the card stays), then these fade in.
    if (shown && shown !== which && contentEl && !fadeOut) {
      const from = shownOpacity(contentEl);
      fadeIn?.cancel();
      const swap = fade(contentEl, from, 0, MOTION.fade, CURVES.out);
      fadeOut = swap;
      await swap.finished;
      if (open !== which) return;
    }
    // (From nothing, or where a close or the swap left them.)
    const from = shownOpacity(contentEl);
    const fresh = !shown;
    shown = which;
    fadeOut?.cancel();
    fadeOut = null;
    await settle();
    if (open !== which || !contentEl || !p.surface.barEl) return;
    // The items fade in quickly, all together, as the card uncovers them: on the card's own clip
    // alone they'd snap in when it's already there (from the other menu).
    if (from < 1) fadeIn = fade(contentEl, from, 1, MENU.fade * (1 - from), CURVES.out);
    // (From the pill the items start a card's height down; from another menu, or a close that
    // hadn't ended, where they are.)
    slide(0, fresh ? contentEl.offsetHeight : slidY());
    // (Its width over + in the first moments, then straight up: qAzRdl9g)
    const shape = cardShape()!;
    // (Browse's half: where a drag from tall rests on the way down, Cf39MnzJ)
    if (which === 'places' && !tall) halfTop = shape.t;
    p.surface.morphClip(shape, MENU.ms, undefined, undefined, MENU.easing, MENU.widthBy);
  }
  /** The open card's shape around the bar: as high as its items, the screen's width less margins */
  function cardShape(): Shape | null {
    if (!contentEl || !p.surface.barEl) return null;
    // (Centred on the screen, not the bar: with + beside the pill, /dev/pill-plus, the bar is off
    // centre and the card grows more to its right.)
    const bar = p.surface.barEl;
    const dl = bar.getBoundingClientRect().left - (window.innerWidth - cardW) / 2;
    const dr = cardW - bar.offsetWidth - dl;
    cardAt = { dl, bar: bar.offsetWidth };
    return p.surface.shapeFrom({
      top: `${-contentEl.offsetHeight}px`,
      left: `${-dl}px`,
      right: `${-dr}px`,
      borderRadius: `${MENU.radius}px`,
    });
  }
  /** Closes the open card (`ms`: quicker after a flick down) */
  function closeMenu(ms: number = MENU.ms) {
    if (!open) return;
    open = null;
    hover = null;
    press = null;
    stopEdge();
    // The items stay while the card shrinks over them (its clip covers them) and fade with it,
    // late, gone once it's the pill again. (A quick 160 ms fade left an empty card collapsing.)
    const content = contentEl;
    // (Back to its first height once it's gone: in the close's first frame the lists' box shrank
    // under the items, which jumped down by as much, n16jmtsq.)
    const gone = () => {
      if (open) return;
      shown = null;
      tall = false;
      unhold();
    };
    const from = shownOpacity(content);
    fadeIn?.cancel();
    fadeIn = null;
    if (content)
      fadeOut = fade(
        content,
        from,
        0,
        reducedMotion() ? MENU.fade : ms,
        reducedMotion() ? CURVES.out : closeCurve,
      );
    if (reducedMotion() && fadeOut) {
      void fadeOut.finished.then((done) => done && p.surface.morphTo(p.surface.pill(), 0, gone));
      return;
    }
    if (content) slide(content.offsetHeight, slidY(), ms);
    p.surface.morphTo(p.surface.pill(), ms, gone, MENU.easing);
  }
  /** The open card's own content grew or shrank (View's More unfolding): its top follows. */
  async function refit() {
    const menu = open;
    // (The items' box takes its new height at once, its bottom by the bar: its items ride on from
    // where they were, with the top edge, n16jmtsq. Before, Browse's items jumped up as it grew.)
    const was = contentEl?.offsetHeight ?? 0;
    await settle();
    const shape = cardShape();
    if (!menu || open !== menu || !shape || swipe?.mode === 'drag') return;
    if (menu === 'places' && !tall) halfTop = shape.t;
    if (contentEl && !reducedMotion())
      slide(0, slidY() + contentEl.offsetHeight - was, MOTION.move, curveOfCss(REFIT_EASE));
    p.surface.morphClip(shape, MOTION.move, undefined, undefined, REFIT_EASE);
  }

  /**
   * The item picked, lit at once (no fade) while its view is built: picked in a menu, another view
   * shows a frame after the tap, so the tap answers in its own frame. Built within the tap, it held
   * that frame up until the new view was there (on his phone ~150 ms for a list, ~300 ms for a
   * board; rSjV8LNi). The menu closes after that, as before: its morph is a clip, which the main
   * thread draws, and the build in the middle of it would stop it there (docs/motion.md).
   */
  let picked = $state<string | null>(null);
  /** Shows a view picked in a menu, a frame after the tap lit it (`picked`) */
  function lightThen(id: string, show: () => void) {
    if (picked) return;
    picked = id;
    void afterPaint().then(() => {
      picked = null;
      show();
    });
  }
  /**
   * `pressed`: the press that picks it buzzed already (a button tapped again), so no second one.
   * A pick is felt as the bar's own buttons are (`press`, the phone's virtual-key effect): with the
   * lighter `tick` (the keyboard's effect), Inbox and Today tapped in Browse often weren't felt
   * at all on the user's phone, though the emulator played every one (5xveSMrt).
   */
  function pick(id: string, pressed = false) {
    actionLabel('menu-pick');
    const item = items.itemById(id);
    if (item?.off) return;
    if (!pressed) pressTick();
    // (Browse's row: its card stays, showing the cell's picker or Browse again)
    if (item?.back) return item.run();
    if (item?.view)
      return lightThen(id, () => {
        closeMenu();
        item.run();
      });
    if (item?.sheet) handOver();
    closeMenu();
    item?.run();
  }

  /**
   * The card's lines, while a finger slides up from the bar (lib/nav-bands): each item, or a row
   * of them (the tools, Inbox · Today · Upcoming), where each takes its part of the width. Only
   * rows in sight in a box that scrolls (the sections, Places' lists) count.
   */
  function lines(): NavLine[] {
    const card = shownCard();
    if (!card || !open) return [];
    const boxes = [...card.querySelectorAll<HTMLElement>('[data-nav-box]')].map((el) => ({
      el,
      r: el.getBoundingClientRect(),
    }));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const found = new Map<Element, NavLine>();
    for (const el of card.querySelectorAll<HTMLElement>('[data-nav-item]')) {
      const r = el.getBoundingClientRect();
      const box = boxes.find((b) => b.el.contains(el));
      if (box && (r.bottom <= box.r.top + 4 || r.top >= box.r.bottom - 4)) continue;
      // (Chips that wrap, Search's sections: one line per row they're laid out in, picked by x)
      const row =
        el.closest('[data-nav-row]') ??
        (el.closest('[data-nav-wrap]')
          ? [...found.keys()].find(
              (k) =>
                k.parentElement === el.parentElement &&
                Math.abs(k.getBoundingClientRect().top - r.top) < 2,
            )
          : undefined) ??
        el;
      let line = found.get(row);
      if (!line) {
        const rr = row.getBoundingClientRect();
        line = { top: rr.top, bottom: rr.bottom, items: [] };
        found.set(row, line);
      }
      line.items.push({ id: el.dataset.navItem!, left: r.left, right: r.right });
    }
    return [...found.values()];
  }
  const itemAt = (x: number, y: number) => navItemAt(lines(), x, y);

  /** The item under the finger, while one slides over the menu */
  let hover = $state<string | null>(null);
  function setHover(id: string | null) {
    if (id === hover) return;
    hover = id;
    if (id) tick();
  }
  /** A press on a button: it opens its card at once, the finger may then slide up */
  let press: {
    id: number;
    which: Menu;
    x: number;
    y: number;
    moved: boolean;
    /** Its menu was open already: let go without sliding, it closes */
    closing: boolean;
  } | null = null;
  function menuDown(e: PointerEvent, which: Menu) {
    if (e.button !== 0 || p.dragging) return;
    tick();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // A synthetic press (the motion lab): nothing to capture.
    }
    const closing = open === which;
    press = { id: e.pointerId, which, x: e.clientX, y: e.clientY, moved: false, closing };
    if (!closing) void openMenu(which);
  }
  /**
   * The slot bar: a button held (a slot, Go to) opens its card as if pressed there, so the finger
   * can slide up onto an item and let go (or let go first and tap).
   */
  function holdOpen(which: Menu, e: Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>) {
    if (p.dragging) return;
    tick();
    press = { id: e.pointerId, which, x: e.clientX, y: e.clientY, moved: false, closing: false };
    void openMenu(which);
  }
  /**
   * The slot bar's Browse opens at half the screen; pushed up, it follows the finger to nearly all
   * of it (a sheet's two heights, `browseHold`). Back to half once it has closed, or pulled down.
   */
  let tall = $state(false);
  function menuMove(e: PointerEvent) {
    if (press?.id !== e.pointerId) return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
    press.moved = true;
    if (open !== press.which) return;
    edge(e.clientX, e.clientY);
    setHover(itemAt(e.clientX, e.clientY));
  }

  function menuUp(e: PointerEvent) {
    if (press?.id !== e.pointerId) return;
    const pr = press;
    press = null;
    stopEdge();
    if (hover) {
      // Slid up and let go on an item: the fast way.
      tips.learned('bar-slide');
      return pick(hover);
    }
    // Go to tapped again while it's open: Search, with the keyboard.
    if (pr.closing && !pr.moved && pr.which === 'go') return pick('search', true);
    if (pr.closing || pr.moved) closeMenu();
    // A tap, or held without sliding: the menu stays open, its items can be tapped.
  }
  function menuCancel() {
    press = null;
    hover = null;
    stopEdge();
  }

  /** Held at the top or bottom edge of a box that scrolls (the sections, the lists), it scrolls. */
  let edgeFrame = 0;
  let edgeX = 0;
  let edgeY = 0;
  function edge(x: number, y: number) {
    edgeX = x;
    edgeY = y;
    if (!edgeFrame) edgeFrame = requestAnimationFrame(edgeStep);
  }
  function edgeStep() {
    edgeFrame = 0;
    const card = shownCard();
    if (!press || !card) return;
    for (const box of card.querySelectorAll<HTMLElement>('[data-nav-box]')) {
      if (box.scrollHeight <= box.clientHeight) continue;
      const r = box.getBoundingClientRect();
      const dir =
        edgeY < r.top + 28 && edgeY > r.top - 60
          ? -1
          : edgeY > r.bottom - 28 && edgeY < r.bottom + 6
            ? 1
            : 0;
      if (!dir) continue;
      box.scrollTop += dir * 6;
      setHover(itemAt(edgeX, edgeY));
      edgeFrame = requestAnimationFrame(edgeStep);
      return;
    }
  }
  function stopEdge() {
    cancelAnimationFrame(edgeFrame);
    edgeFrame = 0;
  }

  /** The shade behind the card: it lightens as the card is pulled down */
  let scrimEl = $state<HTMLElement>();
  /**
   * A finger on the open card, pulling it down like a bottom sheet (BlcFu6D2): its top edge (and
   * the items riding with it) follows the finger; let go, it closes or springs back on the sheets'
   * rule (lib/sheet's settleSheet: a flick, or 30% of the way down). Its grip at the top says so.
   *
   * Browse (Cf39MnzJ, the user's pick A in /dev/browse-sheet): the finger owns its card between
   * half and tall too. Pushed up, the card rises under the thumb (the row touched stays under it)
   * and, once tall, the same swipe scrolls its lists; pulled down, the lists scroll back first,
   * then the card comes down. Let go, it rests tall, at half or closes (settleSheet, half being
   * its middle rest: a flick from tall stops at half). For the drag it's laid out tall, once as it
   * starts, and drawn pulled down to where it is, so the finger only moves transforms (5IJXhLzs);
   * its foot (the tools row) is held over the lists' end above the bar down to half.
   */
  let swipe: {
    /** The finger's (its touch's identifier) */
    id: number;
    x: number;
    y: number;
    mode: 'pending' | 'drag' | 'ignore';
    target: Element;
    samples: DragSamples;
    /** Pulled down this far (px) when the drag took it, and now */
    base: number;
    pulled: number;
    /** The card's shape where it rests open (Browse: tall) */
    full: Shape;
    /** Browse's drag (`browseHold`): the finger moves the card and its lists */
    browse: boolean;
    /** Browse: how far down from tall its half is (0: no half, it's as tall as it gets) */
    half: number;
    /** Browse: its lists' scroller, and how far it scrolls at most */
    lists: HTMLElement | null;
    listsMax: number;
    /** Browse: where its lists are scrolled to (kept here: read back, it'd lay out each move) */
    scroll: number;
    /** Browse: the finger is on the lists (it scrolls them too), not the grip or head */
    onLists: boolean;
    /** Browse: the last move moved the card (else its lists) */
    lastCard: boolean;
    /** Browse: the finger's last y */
    at: number;
  } | null = null;
  /** Browse's top at half (its shape's `t`), from when it last rested there */
  let halfTop = 0;
  /** Browse's foot held above the bar while dragged (`pullTo`) */
  let footHeld: HTMLElement | null = null;
  /** Browse's lists given room at their end for a drag (so their scroll stays where it was) */
  let roomEl: HTMLElement | null = null;
  /** The room given (px) */
  let room = 0;
  /** Settling after a drag: a newer one (or a touch) makes an older one's end do nothing */
  let settling = 0;
  /** Browse settling to half (laid out tall till then): a touch on it is the card's, as at half */
  let halfBound = false;
  let glideFrame = 0;
  /** Browse's lists' scroller: the sidebar column's own, else its box */
  function listsScroller() {
    const box = listsEl;
    if (!box) return null;
    return (
      [...box.querySelectorAll<HTMLElement>('[data-slot=sidebar-content]'), box].find((el) =>
        /auto|scroll/.test(getComputedStyle(el).overflowY),
      ) ?? null
    );
  }
  /** What a Browse drag leaves inline: the foot's hold and the lists' room */
  function unhold() {
    halfBound = false;
    if (footHeld) {
      ownerOf(footHeld)?.playing.cancel();
      for (const a of footHeld.getAnimations()) a.cancel();
      footHeld.style.translate = '';
      footHeld = null;
    }
    if (roomEl) {
      roomEl.style.paddingBottom = '';
      roomEl = null;
      if (listsEl) listsEl.style.height = '';
    }
  }
  /** Browse's lists thrown (let go tall, scrolling them): they glide on and slow down */
  function glide(el: HTMLElement | null, v: number) {
    cancelAnimationFrame(glideFrame);
    // (A scroll position, not one of the runtime's animations; and not a motion reduced motion
    // leaves out: every scroller's throw glides.)
    if (!el || Math.abs(v) < 0.05) return;
    const max = el.scrollHeight - el.clientHeight;
    let at = el.scrollTop;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      at = Math.max(0, Math.min(max, at + v * dt));
      el.scrollTop = at;
      v *= 0.996 ** dt;
      if (at > 0 && at < max && Math.abs(v) > 0.02) glideFrame = requestAnimationFrame(step);
    };
    glideFrame = requestAnimationFrame(step);
  }
  /** Something between the touch and the card is scrolled down (so a pull down scrolls it) */
  function scrolledBack(el: Element | null) {
    for (; el && el !== contentEl; el = el.parentElement)
      if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) return true;
    return false;
  }
  /**
   * The card drawn pulled down by `y` px, on the compositor only (5IJXhLzs): the surface's layers go
   * down by a transform (lib/mobile-nav/pill's pullBy); the items' box stays where it is (its
   * bottom is the bar's row: they go under the bar, not over it) and the items in it ride down.
   */
  function pullTo(y: number) {
    const s = swipe;
    if (!s) return;
    s.pulled = y;
    p.surface.pullBy(y);
    if (slideEl) slideEl.style.translate = `0 ${y}px`;
    // (Browse's foot stays above the bar down to half, where it sits at half.)
    if (footHeld) footHeld.style.translate = `0 ${-Math.min(y, s.half)}px`;
    if (scrimEl) {
      // (Its own fade, a CSS transition, would trail the finger. Full down to half.)
      scrimEl.style.transition = 'none';
      scrimEl.style.opacity = String(1 - Math.max(0, y - s.half) / Math.max(1, s.full.t - s.half));
    }
  }
  /**
   * A drag on Browse starts: laid out tall (once; its lists given room at their end so their
   * scroll stays as it was) and drawn pulled down to where it is now, at half or mid-settle.
   */
  function browseHold(s: NonNullable<typeof swipe>) {
    settling++;
    cancelAnimationFrame(glideFrame);
    const lists = listsScroller();
    const top = lists?.scrollTop ?? 0;
    if (!tall) {
      halfTop = s.full.t;
      tall = true;
      flushSync();
      // Scrolled further than the tall box lets them (near their end): room at their end, so
      // they stay where they were. (The box held at its tall height first: the room mustn't make
      // it taller.) Only then: the scroll indicator measures it.
      const over = lists ? top - (lists.scrollHeight - lists.clientHeight) : 0;
      if (lists && listsEl && !roomEl && over > 0) {
        listsEl.style.height = `${listsEl.offsetHeight}px`;
        room = Math.ceil(over);
        lists.style.paddingBottom = `${parseFloat(getComputedStyle(lists).paddingBottom) + room}px`;
        roomEl = lists;
      }
    }
    if (lists) lists.scrollTop = top;
    const full = cardShape();
    if (!full) {
      unhold();
      return void (s.mode = 'ignore');
    }
    const now = p.surface.shapeNow();
    s.full = full;
    s.browse = true;
    s.half = halfTop ? Math.max(0, full.t - halfTop) : 0;
    s.lists = lists;
    // (Its grip and head move the card alone; on the lists, the finger moves them too.)
    s.onLists = !!s.target.closest('[data-nav-box]');
    s.listsMax = lists
      ? Math.max(0, lists.scrollHeight - lists.clientHeight - (roomEl === lists ? room : 0))
      : 0;
    s.scroll = top;
    // (From where it is: at half, or caught mid-settle.)
    s.base = now ? Math.max(0, Math.min(full.t, full.t - now.t)) : s.half;
    footHeld = shownCard()?.querySelector<HTMLElement>('[data-nav-foot]') ?? null;
    if (footHeld) for (const a of footHeld.getAnimations()) a.cancel();
    p.surface.pullStart(full, contentEl);
    pullTo(s.base);
  }
  /** Browse dragged `dy` px (+ down): the card first going up, the lists first coming down */
  function browseMove(s: NonNullable<typeof swipe>, dy: number) {
    const l = s.lists;
    // (Its grip and head move the card alone; on the lists, the finger moves them too.)
    const own = s.onLists && !!l;
    let y = s.pulled;
    let at = s.scroll;
    if (dy < 0) {
      const grow = Math.min(-dy, y);
      y -= grow;
      if (own && -dy > grow) at = Math.min(s.listsMax, at - dy - grow);
      s.lastCard = grow > 0 || !own;
    } else {
      const back = own ? Math.min(dy, at) : 0;
      at -= back;
      y = Math.min(s.full.t, y + dy - back);
      s.lastCard = dy > back;
    }
    // (Near the lists' end: as the card grows, their last row stays at the foot, as when tall.)
    at = Math.min(at, s.listsMax + Math.min(y, s.half));
    if (l && at !== s.scroll) l.scrollTop = s.scroll = at;
    pullTo(y);
  }
  /** Browse let go: it rests tall, at half, or closes; let go tall while scrolling, the lists glide */
  function browseLetGo(s: NonNullable<typeof swipe>, v: number) {
    const y = s.pulled;
    const scrim = scrimEl;
    const shade = scrim ? Number(scrim.style.opacity || 1) : 1;
    if (scrim) scrim.style.opacity = scrim.style.transition = '';
    if (y === 0 && !s.lastCard) {
      p.surface.pullEnd();
      if (slideEl) slideEl.style.translate = '';
      unhold();
      return glide(s.lists, -v);
    }
    const points = s.half > 1 ? [0, s.half, s.full.t] : [0, s.full.t];
    const { to, ms, closes } = settleSheet(y, v, points);
    const foot = footHeld;
    const footTo = closes ? 0 : -Math.min(to, s.half);
    // (The foot from where it's held to where it rests, on the card's time: a pose, it stays.)
    if (foot && !reducedMotion()) {
      foot.style.translate = '';
      play(
        foot,
        {
          key: 'nav-foot',
          kind: 'pose',
          from: { ...REST, ty: -Math.min(y, s.half) },
          to: { ...REST, ty: footTo },
          duration: ms,
          delay: 0,
          curve: cardCurve,
        },
        { name: 'nav-foot', via: 'translate' },
      );
    } else if (foot) foot.style.translate = `0 ${footTo}px`;
    if (closes && open) {
      p.surface.pullEnd();
      closeMenu(ms);
      if (slideEl && !ownerOf(slideEl)) slideEl.style.translate = '';
      return;
    }
    if (!open) return;
    if (scrim && !reducedMotion()) {
      scrim.style.transition = 'none';
      void fade(scrim, shade, 1, ms, cardCurve).finished.then(
        (done) => done && (scrim.style.transition = ''),
      );
    }
    const l = s.lists;
    const token = ++settling;
    // (Till it's half again, a touch on it is the card's, as at half.)
    halfBound = to !== 0;
    // Tall: the lists end at its foot again (scrolled into the room at their end, they come back
    // along with the card).
    if (to === 0 && l && s.scroll > s.listsMax) {
      const from = s.scroll;
      const start = performance.now();
      // (A scroll position, not one of the runtime's animations: on the card's time and curve.)
      const step = (now: number) => {
        if (token !== settling) return;
        const k = Math.min(1, (now - start) / Math.max(1, ms));
        l.scrollTop = from + (s.listsMax - from) * cardCurve.y(k);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    const end = () => {
      if (token !== settling) return;
      // (Left for another card meanwhile: nothing of the drag stays on Browse, kept built.)
      if (open !== 'places' || to === 0) return unhold();
      // At half: laid out as half again (its lists keep their scroll), nothing held inline.
      const top = l?.scrollTop ?? 0;
      unhold();
      if (slideEl) {
        ownerOf(slideEl)?.playing.cancel();
        slideEl.style.translate = '';
      }
      tall = false;
      flushSync();
      if (l) l.scrollTop = top;
      const shape = cardShape();
      if (shape) {
        halfTop = shape.t;
        p.surface.morphClip(shape, 0);
      }
    };
    if (reducedMotion()) {
      p.surface.pullEnd();
      if (to === 0) {
        p.surface.morphClip(s.full, 0);
        if (slideEl) slideEl.style.translate = '';
      }
      return end();
    }
    // (Let go right where it rests: the items stay as they are, inline, till the end.)
    if (to !== y && slideEl) {
      slideEl.style.translate = '';
      slide(to, y, ms);
    }
    p.surface.morphClip({ ...s.full, t: s.full.t - to }, ms, end, undefined, MENU.easing);
  }
  function swipeStart(e: TouchEvent) {
    // (A second finger while one drags: the drag stays the first finger's.)
    if (swipe?.mode === 'drag') return;
    const t = e.touches[0];
    const full = cardShape();
    if (!open || e.touches.length !== 1 || !t || !full) {
      swipe = null;
      return;
    }
    // (A touch stops the lists gliding, as a scroller's does.)
    cancelAnimationFrame(glideFrame);
    swipe = {
      id: t.identifier,
      x: t.clientX,
      y: t.clientY,
      mode: 'pending',
      target: e.target as Element,
      samples: [{ t: e.timeStamp, y: t.clientY }],
      base: 0,
      pulled: 0,
      full,
      browse: false,
      half: 0,
      lists: null,
      listsMax: 0,
      onLists: false,
      scroll: 0,
      lastCard: true,
      at: t.clientY,
    };
  }
  function swipeMove(e: TouchEvent) {
    const s = swipe;
    const t = [...e.touches].find((x) => x.identifier === s?.id);
    if (!s || s.mode === 'ignore' || !t) return;
    if (!open) {
      // (Closed by something else meanwhile: it closes from where it's pulled to, its shade
      // fading from where it is.)
      if (s.mode === 'drag') {
        p.surface.pullEnd();
        if (scrimEl) scrimEl.style.opacity = scrimEl.style.transition = '';
      }
      return void (swipe = null);
    }
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (s.mode === 'pending') {
      // Outside a box that scrolls, nothing else moves: the page behind mustn't scroll.
      const inBox = !!s.target.closest('[data-nav-box]');
      // (Browse below tall: the finger moves it, its lists too, either way.)
      const owns = open === 'places' && (!tall || halfBound);
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
        if ((!inBox || owns) && e.cancelable) e.preventDefault();
        return;
      }
      // Sideways, up (the card is as high as it goes) or a box scrolled down: not a pull.
      if (Math.abs(dx) > Math.abs(dy) || (!owns && (dy < 0 || scrolledBack(s.target)))) {
        s.mode = 'ignore';
        return;
      }
      s.mode = 'drag';
      // From here, so it doesn't jump by the slop; caught mid-open, from where it is.
      s.y = s.at = t.clientY;
      if (slideEl) ownerOf(slideEl)?.playing.cancel();
      if (scrimEl) ownerOf(scrimEl)?.playing.cancel();
      // (Marked for the motion probe: what moves with the finger.)
      contentEl?.toggleAttribute('data-pulled', true);
      if (open === 'places') {
        if (e.cancelable) e.preventDefault();
        browseHold(s);
        return;
      }
      const now = p.surface.shapeNow();
      s.base = now ? Math.max(0, s.full.t - now.t) : 0;
      // Laid out open once; from here on only transforms follow the finger.
      p.surface.pullStart(s.full, contentEl);
    }
    if (e.cancelable) e.preventDefault();
    track(s.samples, e.timeStamp, t.clientY);
    if (s.browse) {
      browseMove(s, t.clientY - s.at);
      s.at = t.clientY;
      return;
    }
    pullTo(Math.min(s.full.t, Math.max(0, s.base + t.clientY - s.y)));
  }
  function swipeEnd(e: TouchEvent) {
    const s = swipe;
    // (Another finger lifted: the drag goes on.)
    if (s && ![...e.changedTouches].some((x) => x.identifier === s.id)) return;
    swipe = null;
    if (!s || s.mode !== 'drag') return;
    if (s.browse) {
      // (The let-go reads `swipe` no more: pullTo is done.)
      return browseLetGo(s, letGoSpeed(s.samples, e.timeStamp));
    }
    // Drawn by its clip again, where the finger left it (the close or the spring back starts there).
    p.surface.pullEnd();
    const { closes, ms } = settleSheet(s.pulled, letGoSpeed(s.samples, e.timeStamp), [0, s.full.t]);
    // From where the finger left them, on animations (the drag's inline places go once those
    // have taken over; the shade fades out from where it is).
    const y = s.pulled;
    const scrim = scrimEl;
    const shade = scrim ? Number(scrim.style.opacity || 1) : 1;
    // The shade's own fade again: closing, it fades out from where the finger left it.
    if (scrim) scrim.style.opacity = scrim.style.transition = '';
    if (closes && open) {
      // (Its close slides on from where the finger left it, and writes the end itself.)
      closeMenu(ms);
      if (slideEl && !ownerOf(slideEl)) slideEl.style.translate = '';
      return;
    }
    if (slideEl) slideEl.style.translate = '';
    if (scrim) {
      if (!reducedMotion()) {
        // (Its CSS transition would play the same fade a second time.)
        scrim.style.transition = 'none';
        void fade(scrim, shade, 1, ms, cardCurve).finished.then(
          (done) => done && (scrim.style.transition = ''),
        );
      }
    }
    if (!open) return;
    slide(0, y, ms);
    p.surface.morphClip(s.full, reducedMotion() ? 0 : ms, undefined, undefined, MENU.easing);
  }
  /** On the card's element: its touches can pull it down */
  function swipeable(el: HTMLElement) {
    const opts = { passive: false } as const;
    el.addEventListener('touchstart', swipeStart, opts);
    el.addEventListener('touchmove', swipeMove, opts);
    el.addEventListener('touchend', swipeEnd);
    el.addEventListener('touchcancel', swipeEnd);
    return () => {
      el.removeEventListener('touchstart', swipeStart);
      el.removeEventListener('touchmove', swipeMove);
      el.removeEventListener('touchend', swipeEnd);
      el.removeEventListener('touchcancel', swipeEnd);
    };
  }

  /** Tasks got picked with a menu open: it goes at once (the bar turns into the batch bar) */
  function dismiss() {
    unhold();
    open = null;
    shown = null;
    tall = false;
    hover = null;
    press = null;
  }

  return {
    get open() {
      return open;
    },
    get shown() {
      return shown;
    },
    get hover() {
      return hover;
    },
    get picked() {
      return picked;
    },
    get cardAt() {
      return cardAt;
    },
    get cardW() {
      return cardW;
    },
    get slideEl() {
      return slideEl;
    },
    set slideEl(el) {
      slideEl = el;
    },
    get contentEl() {
      return contentEl;
    },
    set contentEl(el) {
      contentEl = el;
    },
    get listsEl() {
      return listsEl;
    },
    set listsEl(el) {
      listsEl = el;
    },
    /** The shade is up: a menu open, or handing over to a sheet it opened */
    get shaded() {
      return open !== null || handing;
    },
    get handed() {
      return handed;
    },
    get scrimEl() {
      return scrimEl;
    },
    set scrimEl(el) {
      scrimEl = el;
    },
    get tall() {
      return tall;
    },
    swipeable,
    holdOpen,
    openMenu,
    closeMenu,
    refit,
    pick,
    menuDown,
    menuMove,
    menuUp,
    menuCancel,
    dismiss,
  };
}

export type NavMenu = ReturnType<typeof navMenu>;
