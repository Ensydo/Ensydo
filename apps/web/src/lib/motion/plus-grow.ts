/**
 * On phones, a new task's card grows out of the + (`fab-add`) that was tapped to add it: a
 * container transform. The tap is recorded by mobile-nav/plus-tap.ts; FloatTaskCard plays this.
 *
 * Motion contract:
 * - One element is there from start to end: the card itself (FloatTaskCard), at its final layout
 *   from the first frame. What's seen of it is a window (a clip with round corners, moved with a
 *   translate) that goes from the +'s box and its round corners to the card's box and corners.
 *   Compositor only: the card's transform and px clip, the + face's opacity.
 * - The + face (the button's own fill and glyph, copied) lies over the card's content inside the
 *   window and fades out as the window grows, so the card's surface and content come in from
 *   under it. The + itself is hidden from the first frame (the face is it), and shown again in the
 *   frame the card shrinks back into it, at the same box (closing without saving).
 * - Its shadow: a stand-in under it, cut and moved the same (grow-shadow.ts).
 * - Open: MOTION.sheet + 80 on the sheet curve (FloatTaskCard's ride); back into the +: the same
 *   time on the morph curve (inOut), as a card closing into its row. A relayout meanwhile (the
 *   keyboard) plays on from the window drawn then.
 * - Reduced motion: the card opens and closes as it does without the + (FloatTaskCard).
 * - Its edges move by the clip and the translate at once, against docs/motion.md's rule: the
 *   window has to travel from the + (below the card) up to the card, and a clip alone can't show
 *   what's outside the card's box. Both play on one element with the same timing and curve;
 *   while the window is small (where a frame's lag between them would show most) the + face
 *   covers the card inside it.
 */
import type { Box, PlusTap } from '#lib/mobile-nav/plus-tap.js';
import { standIn, type StandIn } from './grow-shadow';
import { play, settleOwn, type Playing } from './runtime/play';
import { CURVES, REST, type Curve, type Frame } from './runtime/plan';
import { MOTION } from './tokens';

/** How long the card takes to grow out of the + (and back into it), ms */
const PLUS_GROW_MS = MOTION.sheet + 80;

/** A window onto the card: its box (viewport px) and corner radius */
type Window = Box & { r: number };

const num = (v: string) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * The card's frame (translate and clip on its layout box `R`) that shows `win` of it: a window of
 * the window's size, cut from the card where it's nearest to the window (its corner nearest the
 * +), moved onto it. `R` itself is the card whole, at rest but cut to its corners `cardR`.
 */
export function windowFrame(R: Box, win: Window): Frame {
  const w = Math.min(win.width, R.width);
  const h = Math.min(win.height, R.height);
  const ax = clamp(win.left - R.left, 0, R.width - w);
  const ay = clamp(win.top - R.top, 0, R.height - h);
  return {
    ...REST,
    tx: win.left - R.left - ax,
    ty: win.top - R.top - ay,
    clip: { top: ay, left: ax, right: R.width - ax - w, bottom: R.height - ay - h, r: win.r },
  };
}

/** The window a frame on `R` shows (windowFrame's inverse) */
export function frameWindow(R: Box, f: Frame): Window {
  const c = f.clip ?? { top: 0, left: 0, right: 0, bottom: 0, r: 0 };
  return {
    left: R.left + f.tx + c.left,
    top: R.top + f.ty + c.top,
    width: R.width - c.left - c.right,
    height: R.height - c.top - c.bottom,
    r: c.r,
  };
}

/** The + face over the card: the button's fill and glyph, its glyph in the middle of `at` */
function face(card: HTMLElement, plus: HTMLElement, at: { x: number; y: number }) {
  const cs = getComputedStyle(plus);
  const el = document.createElement('div');
  el.dataset.plusGhost = '';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:absolute;inset:0;z-index:60;pointer-events:none';
  el.style.backgroundColor = cs.backgroundColor;
  el.style.backgroundImage = cs.backgroundImage;
  el.style.color = cs.color;
  const glyph = plus.querySelector('svg')?.cloneNode(true) as SVGElement | undefined;
  if (glyph) {
    const g = plus.querySelector('svg')!.getBoundingClientRect();
    glyph.style.cssText = `position:absolute;left:${at.x - g.width / 2}px;top:${at.y - g.height / 2}px;width:${g.width}px;height:${g.height}px`;
    el.append(glyph);
  }
  card.append(el);
  return el;
}

interface PlusGrowing {
  /** Where the card's window is drawn now (viewport px) */
  drawn(): Window;
  /** The + face's opacity drawn now */
  face(): number;
  /** ms it has left */
  left(): number;
  /** Stops where it is, nothing taken away (a new motion takes over from `drawn`) */
  stop(): void;
  finished: Promise<boolean>;
}

/**
 * Plays the card's window from `from` to `to` (one of them its box `R`, laid out now), the +
 * face fading out (`toPlus` false) or in. `faceFrom`: the face's opacity to start from.
 */
function playWindow(
  el: HTMLElement,
  plus: HTMLElement,
  o: {
    /** 'card': the card whole, at its corners `cardR` */
    from: Window | 'card';
    to: Window | 'card';
    cardR: number;
    duration: number;
    curve: Curve;
    toPlus: boolean;
    faceFrom?: number;
    surface: string;
  },
): PlusGrowing {
  // Its layout box (a phone's card is fixed, placed by its left and top), whatever is drawn now
  const r = el.getBoundingClientRect();
  const R: Box = {
    left: num(el.style.left) ?? r.left,
    top: num(el.style.top) ?? r.top,
    width: el.offsetWidth,
    height: el.offsetHeight,
  };
  const whole = { ...R, r: o.cardR };
  const from = windowFrame(R, o.from === 'card' ? whole : o.from);
  const to = windowFrame(R, o.to === 'card' ? whole : o.to);
  const plusWin = o.toPlus ? to : from;
  const c = plusWin.clip!;
  const ghost = face(el, plus, {
    x: c.left + (R.width - c.left - c.right) / 2,
    y: c.top + (R.height - c.top - c.bottom) / 2,
  });
  const shade: StandIn = standIn(el, R, o.surface);
  const track = (key: string, a: Frame, b: Frame) => ({
    key,
    kind: 'pose' as const,
    from: a,
    to: b,
    duration: o.duration,
    delay: 0,
    curve: o.curve,
  });
  const parts: Playing[] = [el, shade.surface].map((t) =>
    play(t, track('plus-grow', from, to), { keep: false, name: 'plus-grow' }),
  );
  const f0 = o.faceFrom ?? (o.toPlus ? 0 : 1);
  const faceTrack = {
    ...track('plus-face', { ...REST, opacity: f0 }, { ...REST, opacity: o.toPlus ? 1 : 0 }),
    curve: CURVES.linear,
    // Out: the + holds a moment, then the card comes in from under it by half way. In: over the
    // second half, whole a little before the end (the + in its place then).
    opacityStops: (o.toPlus
      ? [
          [0.4, f0],
          [0.8, 1],
        ]
      : [
          [0.15, f0],
          [0.5, 0],
        ]) as [number, number][],
  };
  const fading = play(ghost, faceTrack, { keep: false, name: 'plus-face' });
  let stopped = false;
  const cleanUp = () => {
    shade.remove(el);
    ghost.remove();
  };
  const finished = Promise.all([...parts, fading].map((p) => p.finished)).then((all) => {
    if (stopped) return false;
    if (o.toPlus) {
      // Into the +: it shows in this frame, at the face's box, and the caller takes the card
      // (the face with it) away in the same one. Its shadow's stand-in goes now.
      shade.remove();
      showPlus(plus);
      return all.every(Boolean);
    }
    // Whole: the card at rest (its end clip, its own corners, taken off).
    cleanUp();
    settleOwn(el, parts[0]!);
    return all.every(Boolean);
  });
  return {
    drawn: () => frameWindow(R, parts[0]!.drawn()),
    face: () => fading.drawn().opacity,
    left: () => Math.max(0, o.duration - parts[0]!.time()),
    stop() {
      if (stopped) return;
      stopped = true;
      for (const p of [...parts, fading]) p.cancel();
      cleanUp();
    },
    finished,
  };
}

/** The + shown again (the card grew out of it, or went back into it) */
function showPlus(plus: HTMLElement | null | undefined) {
  if (!plus) return;
  plus.style.visibility = '';
  delete plus.dataset.plusOnCard;
}
/**
 * The + hidden: its face on the card is it now. Its shadow, a layer of its own under the bar
 * (MobileNav's `.plus-shadow`), goes with it by `data-plus-on-card`: left there, it sank away with
 * the bar under no + (8eKCER2Q).
 */
function hidePlus(plus: HTMLElement) {
  plus.style.visibility = 'hidden';
  plus.dataset.plusOnCard = '';
}

/**
 * The + can take the card back: still on the page, laid out, its box on the screen (it may be
 * stepping aside for the card meanwhile: the bar comes back as the card goes).
 */
function plusThere(t: PlusTap) {
  if (!t.el.isConnected || !t.el.getClientRects().length) return false;
  const { left, top, width, height } = t.box;
  return left >= 0 && top >= 0 && left + width <= innerWidth && top + height <= innerHeight;
}

/** Where a growing card was drawn when it stopped: its window and the + face's opacity */
type Grown = { win: Window; face: number };

/**
 * A new task's card (`el`, FloatTaskCard) that grows out of the + tapped: its motions, with the
 * card's corners `cardR`, its surface's colour and durations at the card's pace (`ms`).
 */
export function plusCard(
  tap: PlusTap,
  o: { cardR: number; surface: (el: HTMLElement) => string; ms: (n: number) => number },
) {
  let growing: PlusGrowing | null = null;
  const grow = (
    el: HTMLElement,
    g: { from: Window; duration: number; curve: Curve; faceFrom?: number },
  ) => {
    const p = playWindow(el, tap.el, {
      ...g,
      to: 'card',
      cardR: o.cardR,
      toPlus: false,
      surface: o.surface(el),
    });
    growing = p;
    void p.finished.then(() => {
      if (growing === p) growing = null;
    });
  };
  return {
    /** Out of the + as it's drawn now (still pressed, or sinking with the bar), the + hidden */
    open(el: HTMLElement) {
      const d = tap.drawn ?? tap.el.getBoundingClientRect();
      const from = d.width
        ? { left: d.left, top: d.top, width: d.width, height: d.height }
        : tap.box;
      hidePlus(tap.el);
      grow(el, {
        from: { ...from, r: (tap.r * from.width) / tap.box.width },
        duration: o.ms(PLUS_GROW_MS),
        curve: CURVES.sheet,
      });
    },
    /** Whether it's still growing */
    get growing() {
      return growing !== null;
    },
    /**
     * Its place changed while it grows (the keyboard; `move` lays it out there): it grows on from
     * the window drawn now, taking no less than what it had left
     */
    regrow(el: HTMLElement, move: () => void, duration: number, curve: Curve) {
      const g = growing;
      if (!g) return move();
      const from = g.drawn();
      const faceFrom = g.face();
      const left = g.left();
      g.stop();
      move();
      grow(el, { from, faceFrom, duration: Math.max(left, duration), curve });
    },
    /** Stops growing where it is (the card back at rest): where it was drawn, if it was growing */
    stop(): Grown | null {
      const g = growing;
      growing = null;
      if (!g) return null;
      const at = { win: g.drawn(), face: g.face() };
      g.stop();
      return at;
    },
    /** The + shown again */
    show() {
      showPlus(tap.el);
    },
    /** Whether the + is there to take the card back */
    there: () => plusThere(tap),
    /**
     * Back into the +, from where it was drawn growing (`grown`), where a finger let it go (its
     * `translate`), or whole. The + shows in its last frame.
     */
    async close(el: HTMLElement, grown: Grown | null) {
      const t = num(el.style.translate.split(' ')[1] ?? '') ?? 0;
      el.style.translate = '';
      const from: Window | 'card' =
        grown?.win ??
        (t
          ? {
              left: parseFloat(el.style.left),
              top: parseFloat(el.style.top) + t,
              width: el.offsetWidth,
              height: el.offsetHeight,
              r: o.cardR,
            }
          : 'card');
      await playWindow(el, tap.el, {
        from,
        to: { ...tap.box, r: tap.r },
        cardR: o.cardR,
        duration: o.ms(PLUS_GROW_MS),
        curve: CURVES.inOut,
        toPlus: true,
        faceFrom: grown?.face ?? 0,
        surface: o.surface(el),
      }).finished;
    },
  };
}
export type PlusCard = ReturnType<typeof plusCard>;
