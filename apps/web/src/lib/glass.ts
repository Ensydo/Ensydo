/**
 * The app's glass (BqWFNxPe, /dev/glass lab): the website's
 * see-through top bar on the app's surfaces. The look is `routes/glass.css`; this keeps the marks
 * and sizes it needs up to date as the app changes (another view, the header's height, the
 * scroll), and turns it on (`<html data-glass>`) once they're in.
 *
 * The header is laid over the view, which runs up under it: each view's scroller is pulled up
 * under what's above it (the header, Updates' tabs, the calendar's toolbar and day row: all
 * glass) and padded by as much, so its content starts where it did and scrolls on under them.
 * What sticks in it (section headings, the section strip, the calendar's days) sticks below them,
 * on the same glass. No hairline under it: the app's short scroll edge fades into the list below.
 */

import { onSettle } from '#lib/layout-settle.js';
import { found } from '#lib/found.js';
import { readThenWrite } from '#lib/frame-batch.js';
import { ROWS_REST_MS, onlyRows } from '#lib/row-mutations.js';

/** The view's scroller in the list pane: the one the header is laid over */
const VIEW_SCROLLERS = [
  ':scope > main > .overflow-y-auto',
  ':scope > main > div > [data-testid=habits]',
  ':scope > main [data-testid=calendar-grid] > .overflow-y-auto',
  ':scope > main [data-cal-body] > .overflow-y-auto',
  ':scope > main [data-testid=board]',
].join(', ');

/** What sticks at a view's top, in its scroller (not inside a task open in place) */
const STICKY =
  ':is([data-sticky-heading], [data-sticky-top], .sticky.top-0):not([data-place-card] *, .scroll-edge)';
/** The attributes STICKY asks about: the element's own, and of what it's in */
const STICKY_BY = {
  own: ['data-sticky-heading', 'data-sticky-top', 'class'],
  around: ['data-place-card'],
};

/**
 * How far a scroller's view starts below its top: under the glass header the scroller runs up
 * behind it and is padded by as much (its scroll padding), so what's above that line is out of
 * sight. 0 without the glass.
 */
export function viewInset(scroller: Element): number {
  return parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
}

/** Rounded to 1/100 px, as CSS */
const px = (v: number) => `${Math.round(v * 100) / 100}px`;

/**
 * A sticky heading against the glass's lower edge (`line`, the viewport y below the header and
 * what's laid over the view; `at`, its own `top`): stuck there or pushed up past it by the next
 * one. `cut`: how much of its top has gone above where it sticks (clipped, so it slides under the
 * header instead of showing crisp over it); `below`: how far it reaches under the line (the glass
 * reaches down under it). Nothing sticks in a view at its top.
 */
export function stuckAt(
  box: { top: number; bottom: number; at: number },
  line: number,
  scrolled: boolean,
): { stuck: boolean; cut: number; below: number } {
  const height = box.bottom - box.top;
  if (!scrolled || height <= 0) return { stuck: false, cut: 0, below: 0 };
  const over = line + box.at - box.top;
  const stuck = box.top < line + box.at + 1.5 && box.bottom > line + 0.5;
  return {
    stuck,
    cut: over > 0.5 ? Math.min(over, height) : 0,
    below: stuck ? box.bottom - line : 0,
  };
}

/**
 * How far the glass at the top runs on past the list's right end: to the inset's, under the
 * desktop's task panel (one band, no step where the list stops).
 */
export function beyondList(pane: { right: number }, inset: { right: number } | null): number {
  return inset ? Math.max(0, inset.right - pane.right) : 0;
}

/** How much room a view leaves past the phone's nav pill's top, below its last row (in px) */
export const NAV_ROOM_GAP = 48;

/** How much room a view leaves past the top of + (which floats above the pill's right end) */
export const PLUS_ROOM_GAP = 12;

/**
 * The room a phone's view keeps under its last row: from the window's bottom up to the nav pill's
 * top, the Undo card over it (Undo, a note; UndoCard) included, and `NAV_ROOM_GAP` more (pi19zwsK);
 * at least up to + (floating above the pill's right end, eL4NR16K) and `PLUS_ROOM_GAP` more, so
 * the last row's right end comes out from under it. The nav's own box, not the pill's: the pill
 * sinks (a transform) while a card is open in place, and the room stays as it was (+'s lift is its
 * layout offset, which no transform moves). Without `undo`: the Undo card left out.
 */
export function navRoom(nav: HTMLElement, windowHeight: number, undo = true): number {
  const shelf =
    (undo && nav.querySelector<HTMLElement>('[data-testid=undo-dock]')?.offsetHeight) || 0;
  const plus = nav.querySelector<HTMLElement>('.pill-fab-slot');
  // (Hidden with the batch bar: no room for it)
  const lift = plus?.offsetHeight ? Math.max(0, -plus.offsetTop) : 0;
  const below = Math.max(0, windowHeight - nav.getBoundingClientRect().top);
  return Math.max(below + shelf + NAV_ROOM_GAP, lift ? below + lift + PLUS_ROOM_GAP : 0);
}

/** How far `el` is scaled on the screen (1 when it isn't, or isn't there) */
function scaleOf(el: HTMLElement | null): number {
  const h = el?.offsetHeight;
  const k = h ? el.getBoundingClientRect().height / h : 1;
  return k > 0.01 ? k : 1;
}

/** The glass on the app's document; returns what turns it off again. */
export function wearGlass(doc: Document): () => void {
  const win = doc.defaultView!;
  const root = doc.documentElement;
  let frame = 0;
  const marked = new Set<HTMLElement>();
  /** The desktop board running on under the sidebar */
  let extended: HTMLElement | null = null;
  /** The list pane holding the sizes */
  let sized: HTMLElement | null = null;
  const clearSizes = () => {
    for (const name of ['--glass-head', '--glass-pr', '--glass-under', '--glass-scrolled'])
      sized?.style.removeProperty(name);
    sized?.removeAttribute('data-glass-rest');
  };
  /** Sticky things cut off where they stick (pushed up under the header) */
  const cut = new Set<HTMLElement>();

  /** A style property, written only when it changes: a write on <html>, even of the same value,
      restyled the whole page (every measure, on every scroll frame and DOM change). */
  const put = (el: HTMLElement, name: string, value: string) => {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  };
  /** An attribute on or off, written only when it changes */
  const flag = (el: Element, name: string, on: boolean) => {
    if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on);
  };

  const mark = (el: HTMLElement, name: string) => {
    if (!el.hasAttribute(name)) el.setAttribute(name, '');
    marked.add(el);
  };

  /** In-flow boxes before `el` in its parent, with their height */
  const before = (el: Element) => {
    const out: HTMLElement[] = [];
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) {
      if (!(s instanceof win.HTMLElement)) continue;
      const cs = win.getComputedStyle(s);
      if (cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none') continue;
      if (s.getBoundingClientRect().height < 0.5) continue;
      out.push(s);
    }
    return out;
  };

  /** What the last measure found: the view's pane and scroller, and the glass's lower line */
  let view: {
    pane: HTMLElement;
    scroller: HTMLElement | null;
    k: number;
    line: number;
    pull: number;
  } | null = null;

  /**
   * What changes as the view scrolls, off what the last measure found: the sticky headings cut and
   * stuck, how far the glass reaches down, whether it's drawn at all. A scroll of the view needs
   * only this (a list gliding to make a new card's room: every frame of it; 4yqDa6nV).
   */
  let sticky: { of: HTMLElement; found: ReturnType<typeof found<HTMLElement>> } | null = null;
  const stickyIn = (scroller: HTMLElement) => {
    if (sticky?.of !== scroller) {
      sticky?.found.stop();
      sticky = { of: scroller, found: found(scroller, STICKY, STICKY_BY) };
    }
    return sticky.found.all();
  };
  const scrolledPart = (): (() => void) => {
    if (!view) return () => {};
    const { pane, scroller, k, line, pull } = view;
    let stuckBottom = 0;
    let scrolled = false;
    let top = 0;
    // All read, then all written: a write before the next heading's read forced a layout for each
    // (lmpxz4Nw).
    const at: { s: HTMLElement; st: ReturnType<typeof stuckAt> }[] = [];
    if (scroller) {
      top = scroller.scrollTop;
      scrolled = top > 0.5;
      // A heading (or the strip, the pinned filters) stuck under the glass, or pushed up by the
      // next one: the glass reaches down under it. It lies on the glass
      // (over it, crisp), so what of it has gone above where it sticks is cut off there, as it
      // slides under the header; else it showed crisp over the header.
      for (const s of stickyIn(scroller)) {
        const r = s.getBoundingClientRect();
        const own = parseFloat(win.getComputedStyle(s).top) || 0;
        const st = stuckAt({ top: r.top / k, bottom: r.bottom / k, at: own }, line, scrolled);
        at.push({ s, st });
        if (st.stuck) stuckBottom = Math.max(stuckBottom, st.below);
      }
    }
    return () =>
      writeScrolled(pane, scroller, at, pull + stuckBottom, scrolled, stuckBottom !== 0, top);
  };
  const writeScrolled = (
    pane: HTMLElement,
    scroller: HTMLElement | null,
    at: { s: HTMLElement; st: ReturnType<typeof stuckAt> }[],
    under: number,
    scrolled: boolean,
    stuck: boolean,
    top: number,
  ) => {
    for (const { s, st } of at) {
      if (st.cut > 0) {
        put(s, 'clip-path', `inset(${px(st.cut)} 0 0 0)`);
        cut.add(s);
      } else if (cut.delete(s)) s.style.removeProperty('clip-path');
      flag(s, 'data-glass-stuck', st.stuck);
    }
    put(pane, '--glass-under', px(under));
    // The view at its top, nothing stuck: nothing is under the glass, so it isn't drawn at all
    // (glass.css). Its tint over the page's own colour came out a step off it, a band a shade
    // darker behind the title with nothing beneath it (tT9Stil8).
    flag(pane, 'data-glass-rest', !!scroller && !scrolled && !stuck);
    // The glass's soft lower edge goes as far below the view's start as it's scrolled (its fade at
    // most, glass.css): at the top nothing of the view is under it. (Up to 2 rem only: no write in
    // every frame of a long scroll.) Without a scroller, as far as it fades.
    put(pane, '--glass-scrolled', px(scroller ? Math.min(top, 32) : 32));
  };

  const measure = () => {
    frame = 0;
    whole = false;
    const pane = doc.querySelector<HTMLElement>('[data-list-pane]');
    const top = pane?.querySelector<HTMLElement>(':scope > [data-page-top]') ?? null;
    flag(root, 'data-glass-phone', !!doc.querySelector('[data-testid=nav-bar]'));
    // (Also while it has stepped aside on a phone, a task open in place: the list keeps its
    // padding, as the app's own header-away does at the list's top.)
    // Sizes as laid out, in the pane's own pixels: a phone's list steps back (scaled) under a
    // task's card, and the padding read off its scaled header shrank with it, the list's rows
    // moving under the card.
    const k = scaleOf(pane);
    const head = (top?.getBoundingClientRect().height ?? 0) / k;
    // (Sizes on the pane, where they're read, not on <html>: a change there restyled the whole
    // page, every frame of a sidebar drag or a heading sticking.)
    if (pane && pane !== sized) {
      clearSizes();
      sized = pane;
    }
    if (pane) put(pane, '--glass-head', px(head));
    // Beside the desktop's task panel the list stops short of the window: the glass at the top
    // runs on to the inset's end, under the panel (one band, no step where the list ends).
    const inset = pane?.closest('[data-slot=sidebar-inset]');
    if (pane)
      put(
        pane,
        '--glass-pr',
        px(beyondList(pane.getBoundingClientRect(), inset?.getBoundingClientRect() ?? null)),
      );
    const scroller = pane?.querySelector<HTMLElement>(VIEW_SCROLLERS) ?? null;
    // What's above the scroller in the pane, up to <main>: laid over it as glass.
    const chrome: HTMLElement[] = [];
    if (scroller && pane) {
      const main = pane.querySelector(':scope > main');
      for (
        let at: Element | null = scroller;
        at && at !== main && at !== pane;
        at = at.parentElement
      )
        chrome.push(...before(at));
    }
    for (const el of [...marked])
      if (el !== scroller && !chrome.includes(el)) {
        el.removeAttribute('data-glass-scroller');
        el.removeAttribute('data-glass-chrome');
        el.style.removeProperty('--glass-pad');
        el.style.removeProperty('--glass-pb');
        el.style.removeProperty('--nav-room');
        marked.delete(el);
      }
    let pull = 0;
    for (const c of chrome) {
      mark(c, 'data-glass-chrome');
      pull += c.getBoundingClientRect().height / k;
    }
    // (Chrome's height as laid out: it's measured with the scroller pulled up already, which
    // doesn't move it.)
    if (scroller) {
      mark(scroller, 'data-glass-scroller');
      put(scroller, '--glass-pad', px(head + pull));
      // Phones: the room under the view's last row reaches past the nav pill's top, the Undo card
      // (Undo) included, by a little more (pi19zwsK), so the last task can be scrolled up into
      // sight above it. (The views' bottom padding reads it: max-sm:pb-nav-room.)
      // Not less while the list is at its end: Undo's card leaving would pull every row down at
      // once, a layout shift no tap asked for. The room shrinks back at a later measure, once the
      // list is scrolled away from its end.
      const nav = doc.querySelector<HTMLElement>('nav[data-fabs]');
      if (nav) {
        const room = navRoom(nav, win.innerHeight);
        const was = parseFloat(scroller.style.getPropertyValue('--nav-room')) || 0;
        const atEnd =
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < was - room + 1;
        if (room >= was || !atEnd) put(scroller, '--nav-room', px(room));
      } else scroller.style.removeProperty('--nav-room');
      put(scroller, '--glass-pb', win.getComputedStyle(scroller).paddingBottom);
    }
    view = pane
      ? {
          pane,
          scroller,
          k,
          line: scroller ? scroller.getBoundingClientRect().top / k + head + pull : 0,
          pull,
        }
      : null;
    scrolledPart()();
    // A board on the desktop: how far it runs on to the left, under the sidebar (its own padding
    // read before it's marked). Not on a phone, also one that was a desktop a moment ago.
    const board = root.hasAttribute('data-glass-phone')
      ? null
      : (pane?.querySelector<HTMLElement>('[data-testid=board]') ?? null);
    if (extended && extended !== board) {
      extended.removeAttribute('data-glass-ext');
      extended.style.removeProperty('--glass-board-pad');
      extended.style.removeProperty('--glass-ext');
      extended = null;
    }
    if (board && !extended) {
      put(board, '--glass-board-pad', win.getComputedStyle(board).paddingInlineStart);
      board.setAttribute('data-glass-ext', '');
      extended = board;
    }
    if (board && inset) put(board, '--glass-ext', px(inset.getBoundingClientRect().left));
    // What glass.css would otherwise ask with :has() (a :has() on <html> restyled the whole page
    // on any change inside it): the board's pane and its card, the desktop sidebar there.
    for (const el of [pane, inset]) if (el) flag(el, 'data-glass-board', !!board);
    watch(top, chrome);
    // On only once the numbers are in: the header laid over a scroller without its padding put
    // the first rows under it for a frame.
    flag(root, 'data-glass', true);
  };

  /** The next frame measures all again, not only what a scroll changes */
  let whole = false;
  const next = () => {
    frame = 0;
    if (whole) measure();
    else scrolledPart()();
  };
  const schedule = () => {
    whole = true;
    scrollFrame?.();
    scrollFrame = null;
    frame ||= win.requestAnimationFrame(next);
  };
  /**
   * A scroll's part, in the frame every scroll fade reads in (frame-batch.ts): its reads with
   * theirs, its writes after (a lab's frame: on its own).
   */
  let scrollFrame: (() => void) | null = null;
  const scrolledNext = () => {
    if (frame) return;
    if (win !== globalThis.window) {
      frame = win.requestAnimationFrame(next);
      return;
    }
    scrollFrame ??= readThenWrite(() => {
      scrollFrame = null;
      return scrolledPart();
    });
  };
  /**
   * A scroll in the view (its scroller, a board's column): only what that changes, next frame.
   * Scrollers outside the view's pane (a task's card and its title, a menu, the sidebar) don't move
   * the glass: they asked for a whole measure on every frame they scrolled, a new task's card's
   * opening included (4yqDa6nV).
   */
  const onScroll = (e: Event) => {
    const t = e.target;
    if (view?.scroller?.isConnected && t instanceof win.Node && view.scroller.contains(t)) {
      scrolledNext();
      return;
    }
    if (t instanceof win.Element && view?.pane.isConnected && !view.pane.contains(t)) return;
    schedule();
  };
  /** Right away, before the frame paints: a view that came in (a list opened, a deep link) is laid
      out with the glass's numbers from its first frame, not moved a frame later. */
  const now = () => {
    win.cancelAnimationFrame(frame);
    scrollFrame?.();
    scrollFrame = null;
    measure();
  };

  // Sizes: the header's, the chrome's (fonts loading, the window resizing, a title wrapping).
  const ro = new win.ResizeObserver(now);
  let watched: Element[] = [];
  const watch = (top: Element | null, chrome: Element[]) => {
    const now = [top, ...chrome].filter((e): e is Element => !!e);
    if (now.length === watched.length && now.every((e, i) => e === watched[i])) return;
    ro.disconnect();
    for (const e of now) ro.observe(e);
    watched = now;
  };
  // Another view, a list's rows coming in: measured in the frame's own update, after layout and
  // before it paints (a ResizeObserver's first note of what it starts observing), not right in
  // the event that changed the page: there it forced the restyle of all the app had just changed
  // into the tap (open-cost: 1,600 elements in a tap that opens a task).
  const kick = new win.ResizeObserver(() => {
    kick.disconnect();
    // Only a list's rows changed: that moves its sticky headings, and nothing else measured here.
    // (The rest once the scroll that brings them rests: the room Undo left at a list's end.)
    if (rowsOnly && view?.pane.isConnected && view.scroller?.isConnected) {
      scrolledPart()();
      clearTimeout(rest);
      rest = setTimeout(schedule, ROWS_REST_MS);
    } else now();
    rowsOnly = true;
  });
  let rest: ReturnType<typeof setTimeout> | undefined;
  /** What changed since the last note was only a list's rows */
  let rowsOnly = true;
  // A view that has just come in (its scroller not marked yet) right away, though: a link to a task
  // far down scrolls there in the app's own frame callback, before that note, and the room under
  // the header coming after it moved the rows.
  const mo = new win.MutationObserver((records) => {
    rowsOnly &&= records.every(onlyRows);
    const scroller = doc.querySelector('[data-list-pane]')?.querySelector(VIEW_SCROLLERS);
    if (scroller && !scroller.hasAttribute('data-glass-scroller')) return now();
    kick.disconnect();
    kick.observe(root);
  });
  mo.observe(doc.body, { childList: true, subtree: true });
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  win.addEventListener('resize', schedule);
  const unsettle = onSettle(now);
  measure();

  return () => {
    unsettle();
    win.cancelAnimationFrame(frame);
    scrollFrame?.();
    clearTimeout(rest);
    ro.disconnect();
    kick.disconnect();
    mo.disconnect();
    sticky?.found.stop();
    doc.removeEventListener('scroll', onScroll, { capture: true });
    win.removeEventListener('resize', schedule);
    for (const el of marked) {
      el.removeAttribute('data-glass-scroller');
      el.removeAttribute('data-glass-chrome');
    }
    extended?.removeAttribute('data-glass-ext');
    extended?.style.removeProperty('--glass-board-pad');
    extended?.style.removeProperty('--glass-ext');
    clearSizes();
    for (const el of cut) el.style.removeProperty('clip-path');
    for (const el of doc.querySelectorAll('[data-glass-stuck]'))
      el.removeAttribute('data-glass-stuck');
    root.removeAttribute('data-glass');
    for (const el of doc.querySelectorAll('[data-glass-board]'))
      el.removeAttribute('data-glass-board');
  };
}
