/**
 * A scroller's content fades out at an end while there's more past it (layout.css [data-fade]).
 * What sticks at its top (the add bar, a section heading: `data-sticky-top`,
 * `data-sticky-heading`) or bottom (`data-sticky-bottom`) stays clear: the fade starts past it.
 * (What sticks at its top from inside it, set from outside, the task card's stuck title: `--fade-top-stick`.)
 * A card open in place (`data-fade-keep`) at an end turns that end's fade off while it's there.
 * Measured once per frame, with every other fade's: all read, then all write (frame-batch.ts).
 */
import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { ownerOf, play, type Playing } from '#lib/motion/runtime/play.js';
import { touchOnly } from '#lib/pointer.js';
import { found } from '#lib/found.js';
import { readThenWrite } from '#lib/frame-batch.js';
import { remPx } from '#lib/root-style.js';
/** Something that follows a sticky element has slid under it: it's really stuck. (What follows
 * may come after its wrapper.) */
function slidUnder(s: HTMLElement, r: DOMRect, root: HTMLElement) {
  for (let at: Element | null = s; at && at !== root; at = at.parentElement)
    for (let n = at.nextElementSibling; n; n = n.nextElementSibling) {
      const b = n.getBoundingClientRect();
      if (b.height) return b.top < r.bottom - 1;
    }
  return false;
}

/**
 * While the sidebar's edge is dragged (SidebarHandle), every scroller beside it resizes each frame:
 * they're measured once it's let go, not each frame (most of what was left of a drag's frame on a
 * slow CPU, Z4RkW8M7).
 */
let held: Set<() => void> | null = null;
export function holdFades(on: boolean) {
  const waiting = held;
  held = on ? (held ?? new Set()) : null;
  if (!on) for (const update of waiting ?? []) update();
}

const rem = remPx;

/** What sticks at an end, or turns that end's fade off while it's there */
const AT_ENDS = ['data-sticky-top', 'data-sticky-heading', 'data-sticky-bottom', 'data-fade-keep'];

/**
 * A list of tasks: no fade at the top (it faded rows still being read). Once scrolled, an edge
 * shows under what sticks there instead (`.scroll-edge`, layout.css; /dev/edge tries the styles).
 * It lives in the list, under its headings: see below.
 *
 * The edge stays calm while the list scrolls past sections: it goes under a heading or the section
 * strip only once that has really stuck (rows slide under it: a folded or empty section's heading
 * just passes by) and stayed so for SETTLE ms, and not while the next section pushes it out. It
 * then moves over there (two edges: the old one fades out as the new one fades in), and rides
 * along as the next section pushes the heading out; back at the top, it stays. Showing and hiding
 * are a plain fade (Web Animations, slowly: MOTION.morph).
 * Interrupted, it turns around where it is.
 */
const SETTLE = 150;
export const scrollEdge = (el: HTMLElement) => scrollFade(el, { edge: true });

/**
 * A board column's: its bottom fade doesn't come on while something in it moves (`hold`, below).
 */
export const columnFade = (el: HTMLElement) => scrollFade(el, { hold: true });

export function scrollFade(el: HTMLElement, { edge = false, hold = false } = {}) {
  el.dataset.fade = '';
  /** What takes the look queued for the next frame off the queue (frame-batch.ts) */
  let frame: (() => void) | null = null;
  const lines = edge
    ? [0, 1].map(() => {
        const line = document.createElement('div');
        line.className = 'scroll-edge';
        line.setAttribute('aria-hidden', 'true');
        return line;
      })
    : [];
  // In the list, first: they stick at its top (layout.css), over the rows but under the section
  // headings and the strip, so they never cover one, wherever they are.
  el.prepend(...lines);
  const anims: (Playing | null)[] = [null, null];
  /** Shows or hides an edge: it fades in or out. */
  const turn = (i: number, on: boolean) => {
    const l = lines[i]!;
    if (l.hasAttribute('data-on') === on) return;
    const reduced = reducedMotion();
    // (From where it's drawn when it's still going the other way.)
    const now = ownerOf(l)?.playing.drawn().opacity;
    const from = now ?? (on ? 0 : 1);
    anims[i]?.cancel();
    l.toggleAttribute('data-on', on);
    anims[i] = play(l, {
      key: 'scroll-edge',
      kind: on ? 'enter' : 'leave',
      from: { ...REST, opacity: from },
      to: { ...REST, opacity: on ? 1 : 0 },
      duration: reduced ? MOTION.fade : MOTION.morph,
      delay: 0,
      curve: CURVES.out,
    });
  };
  const atEnds = found(el, AT_ENDS.map((a) => `[${a}]`).join(), { own: AT_ENDS });
  /** The edge showing, and what it's under (null: the top of the list) */
  let active = 0;
  let under: Element | null = null;
  /** What it's to go under, and since when (performance.now()) */
  let next: { under: Element | null; since: number } | null = null;
  let settle = 0;
  /** Waiting for what moves in it to end, to look again */
  let settling = false;
  const set = (name: string, on: boolean) => {
    if (on) el.setAttribute(name, '');
    else el.removeAttribute(name);
  };
  /** The custom properties last written (`write`): unchanged, not written again */
  const written = new Map<HTMLElement, Record<string, string>>();
  const write = (target: HTMLElement, prop: string, value: string) => {
    let props = written.get(target);
    if (!props) written.set(target, (props = {}));
    if (props[prop] === value) return;
    props[prop] = value;
    target.style.setProperty(prop, value);
  };
  /**
   * Reads all it needs, then returns what it writes from that (frame-batch.ts: all the page's
   * fades read, then all write, in one frame). Reading after a write, each forced a layout.
   */
  const measure = (): (() => void) | void => {
    frame = null;
    // (Only a scroll since the last look: nothing in it started moving.)
    const scrolledOnly = !changed;
    changed = false;
    // Only a scroller has more past an end. (One that isn't yet, the task card's title, has a
    // `scrollHeight` past its box while the title moves in it by a transform as the card opens:
    // the fade's mask cut the title away for most of the opening, bgw3FSTF.)
    const style = getComputedStyle(el);
    const scrolls = style.overflowY !== 'visible';
    let top = scrolls && el.scrollTop > 2;
    let bottom = scrolls && el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    if (!top && !bottom)
      return () => {
        for (const i of [0, 1]) if (lines[i]) turn(i, false);
        under = null;
        next = null;
        set('data-fade-top', false);
        set('data-fade-bottom', false);
      };
    // More past an end only while something in it moves (rows gliding by a transform reach past
    // its end: a card dragged across a short board column, pF6NgnzD): once that's done, again.
    // A board column's (`hold`) doesn't come on meanwhile, only goes: a card deleted at its
    // bottom, or a new card's place folding there, hangs below its end while it goes (g0ZFKi4A).
    // (Not asked on a frame only scrolled: scrolling starts nothing moving, and asking for every
    // animation in a long list on every scroll frame cost more than the rest of the look.)
    if (!settling && !scrolledOnly) {
      const moving = el.getAnimations({ subtree: true }).filter(
        // (Not what never ends: a spinner.)
        (a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity,
      );
      if (moving.length) {
        settling = true;
        void Promise.allSettled(moving.map((a) => a.finished)).then(() => {
          settling = false;
          update();
        });
      }
    }
    // (The top's is real while scrolled: only the bottom's comes from what hangs below.)
    if (hold && settling) bottom &&= el.hasAttribute('data-fade-bottom');
    const box = el.getBoundingClientRect();
    let topAt = 0;
    let bottomAt = 0;
    let stuck: Element | null = null;
    for (const s of atEnds.all()) {
      if (!AT_ENDS.slice(0, 3).some((a) => s.hasAttribute(a))) continue;
      const r = s.getBoundingClientRect();
      if (!r.height || r.bottom <= box.top || r.top >= box.bottom) continue;
      if (s.hasAttribute('data-sticky-bottom')) {
        bottomAt = Math.max(bottomAt, box.bottom - r.top);
        // It grows upwards as it's written in (the comment field), the scroller staying as it is.
        if (!kept.has(s)) {
          kept.add(s);
          keepRo.observe(s);
        }
      }
      // Only once it's stuck at the top, not on its way up with the rows: what follows it has
      // slid under it (a folded or empty section's heading only passes by).
      else if (r.top - box.top <= topAt + 1 && r.bottom - box.top > topAt && slidUnder(s, r, el)) {
        topAt = r.bottom - box.top;
        stuck = s;
      }
    }
    // (--fade resolves to a length: rem or px.)
    const size = style.getPropertyValue('--fade').trim();
    const fade = parseFloat(size) * (size.endsWith('rem') ? rem() : 1) || 0;
    for (const k of atEnds.all()) {
      if (!k.hasAttribute('data-fade-keep')) continue;
      // It grows and shrinks as it opens and closes, without the scroller resizing.
      if (!kept.has(k)) {
        kept.add(k);
        keepRo.observe(k);
      }
      const r = k.getBoundingClientRect();
      if (r.top < box.top + topAt + fade && r.bottom > box.top + topAt) top = false;
      if (r.bottom > box.bottom - bottomAt - fade && r.top < box.bottom - bottomAt) bottom = false;
    }
    // What the edge rides with, and whether what it's to go under is going up and away.
    const underRect = lines.length && under?.isConnected ? under.getBoundingClientRect() : null;
    const leaving = !!stuck && stuck.getBoundingClientRect().top < box.top - 1;
    // The scrollbar's strip stays out of the fade: a classic one's width; one over the content
    // (touch screens) shows at the edge while scrolling, so a few px there.
    const bar =
      el.offsetWidth -
      el.clientWidth -
      parseFloat(style.borderLeftWidth) -
      parseFloat(style.borderRightWidth);
    const [padL, padR] = [style.paddingLeft, style.paddingRight];
    return () => {
      if (!top) {
        for (const i of [0, 1]) if (lines[i]) turn(i, false);
        under = null;
        next = null;
      }
      if (lines.length) {
        // Across the padding too (layout.css), and the content's column for the styles that keep
        // to it.
        for (const l of lines) {
          write(l, '--pad-l', padL);
          write(l, '--pad-r', padR);
        }
        const place = (l: HTMLElement, at: number) => {
          const px = `${Math.round(at)}px`;
          if (l.style.top !== px) l.style.top = px;
        };
        const now = performance.now();
        if (!top) {
          // At the very top: nothing to show (a card open there turns it off too).
          for (const i of [0, 1]) turn(i, false);
        } else if (!lines[active]!.hasAttribute('data-on')) {
          // Showing up: right where it belongs.
          under = stuck;
          next = null;
          place(lines[active]!, topAt);
          turn(active, true);
        } else if (stuck === under) {
          next = null;
          place(lines[active]!, topAt);
        } else {
          if (next?.under !== stuck) next = { under: stuck, since: now };
          const at = parseFloat(lines[active]!.style.top);
          if (Math.abs(at - topAt) <= 2) {
            // Already there (it rode up with a heading to the top): no need to fade.
            under = stuck;
            next = null;
            place(lines[active]!, topAt);
          } else if (now - next.since >= SETTLE && !leaving) {
            turn(active, false);
            active = 1 - active;
            place(lines[active]!, topAt);
            turn(active, true);
            under = stuck;
            next = null;
          } else {
            // Meanwhile it rides with what it's under, while that's still at the top.
            place(lines[active]!, underRect ? Math.max(0, underRect.bottom - box.top) : 0);
            clearTimeout(settle);
            settle = window.setTimeout(update, next.since + SETTLE - now + 5);
          }
        }
        // The edge instead of the top's fade (the lab can bring the fade back).
        top &&= document.documentElement.dataset.scrollEdge === 'fade';
      }
      set('data-fade-top', top);
      set('data-fade-bottom', bottom);
      write(el, '--fade-bar', `${Math.max(bar, touchOnly() ? 6 : 0)}px`);
      // Not rounded: at a device pixel ratio above 1 half a px is a row of pixels, and text just
      // past what sticks there showed unfaded (above the comment field).
      write(el, '--fade-top-at', `${topAt}px`);
      write(el, '--fade-bottom-at', `${bottomAt}px`);
    };
  };
  /**
   * Marks it while the caret is in what sticks to its bottom (layout.css: no room kept clear for it
   * then). Not a `:has(… :focus-within)`: Chrome searched all it holds on every restyle (aKZOf0oA).
   */
  const writing = () => {
    const bar = document.activeElement?.closest('[data-sticky-bottom]');
    el.toggleAttribute('data-fade-writing', !!bar && el.contains(bar));
  };
  /** Something but a scroll asked for a look since the last one */
  let changed = true;
  const update = () => {
    changed = true;
    scrolled();
  };
  const scrolled = () => {
    if (held) held.add(update);
    else frame ??= readThenWrite(measure);
  };
  const ro = new ResizeObserver(update);
  ro.observe(el);
  const kept = new WeakSet<Element>();
  // A card open in place, as it grows or shrinks. (Not on
  // every frame of its morph, `data-folding`; once at its end.)
  const folding = (e: ResizeObserverEntry) => !!(e.target as HTMLElement).dataset.folding;
  const keepRo = new ResizeObserver((entries) => {
    if (!entries.every(folding)) update();
  });
  update();
  el.addEventListener('scroll', scrolled, { passive: true });
  // Its content changes size and number without the scroller itself resizing, and starts or
  // stops sticking to the bottom (the comment field).
  const mo = new MutationObserver(() => {
    writing();
    update();
  });
  mo.observe(el, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-sticky-bottom'],
  });
  writing();
  el.addEventListener('focusin', writing);
  el.addEventListener('focusout', writing);
  // It starts or stops being a scroller (the task card's title, by its class).
  const restyled = new MutationObserver(update);
  restyled.observe(el, { attributes: true, attributeFilter: ['class'] });
  const ended = new MutationObserver((records) => {
    if (records.some((r) => !(r.target as HTMLElement).dataset.folding)) update();
  });
  ended.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-folding'] });
  return () => {
    frame?.();
    clearTimeout(settle);
    el.removeEventListener('scroll', scrolled);
    el.removeEventListener('focusin', writing);
    el.removeEventListener('focusout', writing);
    el.removeAttribute('data-fade-writing');
    atEnds.stop();
    ro.disconnect();
    keepRo.disconnect();
    ended.disconnect();
    restyled.disconnect();
    mo.disconnect();
    for (const l of lines) l.remove();
    delete el.dataset.fade;
    el.removeAttribute('data-fade-top');
    el.removeAttribute('data-fade-bottom');
  };
}

/**
 * A row that scrolls sideways (the tag filter's chips): its content fades out at an end while
 * there's more past it (layout.css [data-side-fade]).
 */
export function sideFade(el: HTMLElement) {
  el.dataset.sideFade = '';
  let frame: (() => void) | null = null;
  const measure = () => {
    frame = null;
    // (Negative from the start in right-to-left.)
    const at = Math.abs(el.scrollLeft);
    const end = at < el.scrollWidth - el.clientWidth - 2;
    return () => {
      el.toggleAttribute('data-fade-start', at > 2);
      el.toggleAttribute('data-fade-end', end);
    };
  };
  const update = () => {
    if (held) held.add(update);
    else frame ??= readThenWrite(measure);
  };
  const ro = new ResizeObserver(update);
  ro.observe(el);
  update();
  el.addEventListener('scroll', update, { passive: true });
  // Chips come and go, and their counts change, without the row resizing.
  const mo = new MutationObserver(update);
  mo.observe(el, { childList: true, subtree: true, characterData: true });
  return () => {
    frame?.();
    el.removeEventListener('scroll', update);
    ro.disconnect();
    mo.disconnect();
    delete el.dataset.sideFade;
    el.removeAttribute('data-fade-start');
    el.removeAttribute('data-fade-end');
  };
}
