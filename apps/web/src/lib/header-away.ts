import { MOTION, reducedMotion } from './motion.svelte.js';
import { CURVES, REST, type Frame } from './motion/runtime/plan.js';
import { play, settle as rest, type Playing } from './motion/runtime/play.js';

/**
 * Phones: while a task is open in place (or a new task's card in its list), the page's header
 * slides away and the list takes its room, so the card can use the screen (qqQIPupP). The header
 * goes out of the layout at once (`data-away`: over the list, routes/layout.css) and slides up;
 * the list's scroll makes up for its moving up, so nothing in it moves on the screen; where the
 * list can't scroll back that far (at its top), its padding makes up the rest. Coming back, the
 * header slides in over the list first (`data-back`) and takes its place in the layout once it's
 * there (what's then under it was covered by it already), the scroll making up again.
 *
 * The slide is a Web Animation from where it's drawn: turned around midway, it goes back from
 * there over the whole duration (a CSS transition shortens its way back, and the header jumped).
 *
 * <main> under it moves in the layout each time (up as the header goes, down as it's back), which
 * Chrome counts as a layout shift though nothing moves on the screen (bH3dsoti, up to 0.8 when a
 * card closes by Back). So it's held where it was drawn by a `translate` for a frame (a layout
 * move a transform makes up for isn't a shift), and the next frame the translate goes while the
 * list's scroll makes up for it (neither transforms nor scrolling are shifts).
 */
export function headerAway(top: HTMLElement) {
  let state: 'in' | 'away' | 'back' = 'in';
  /** The list it was taken from, and the padding added to it, in px */
  let taken: { list: HTMLElement; pad: number } | null = null;
  let slid: Playing | null = null;
  /** The frame after a layout change, which lets go of <main>'s hold (see above) */
  let hold: { frame: number; release: () => void } | null = null;

  const scroller = () =>
    top.parentElement?.querySelector<HTMLElement>(':scope > main > .overflow-y-auto') ?? null;
  const main = () => top.parentElement?.querySelector<HTMLElement>(':scope > main') ?? null;

  /**
   * Changes the layout by `change` with <main> held where it's drawn for a frame, then `release`
   * (main let go, the list's scroll making up for it), with how far `change` moved <main> up (0
   * when it wasn't held). Another change meanwhile releases first.
   */
  function held(change: () => void, release: (letGo: () => void, by: number) => void) {
    flush();
    const m = main();
    const before = m?.getBoundingClientRect().top ?? 0;
    change();
    const by = m ? before - m.getBoundingClientRect().top : 0;
    const letGo = () => m?.style.removeProperty('translate');
    if (!m || Math.abs(by) < 0.01 || typeof requestAnimationFrame !== 'function') {
      release(() => {}, 0);
      return;
    }
    m.style.translate = `0 ${by}px`;
    const done = () => {
      if (hold?.release !== done) return;
      hold = null;
      release(letGo, by);
    };
    // (Two frames: called from an animation's end, the next one's callbacks run before this
    // frame is drawn.)
    hold = {
      frame: requestAnimationFrame(() => {
        if (hold?.release === done) hold.frame = requestAnimationFrame(done);
      }),
      release: done,
    };
  }
  function flush() {
    if (!hold) return;
    cancelAnimationFrame(hold.frame);
    hold.release();
  }
  /** Where the list's content starts on the screen (its scroll and added padding counted) */
  const contentTop = (list: HTMLElement) =>
    list.getBoundingClientRect().top +
    parseFloat(getComputedStyle(list).paddingTop) -
    list.scrollTop;

  /** Changes the layout by `change`, the list's scroll keeping its content where it is */
  function still(list: HTMLElement | null, change: () => void): number {
    if (!list?.isConnected) {
      change();
      return 0;
    }
    const before = contentTop(list);
    change();
    const by = contentTop(list) - before;
    const from = list.scrollTop;
    list.scrollTop = from + by;
    return by - (list.scrollTop - from);
  }

  /** Where it's drawn, while it slides */
  function drawn(): Frame | null {
    return slid ? slid.drawn() : null;
  }

  /**
   * Slides it to `away` or back in, from `at` (where it was drawn before its state changed) or
   * from the other end; `done` once it's there. (Its rest while away, in layout.css, is a
   * `translate` and an opacity of its own: the slide plays by `transform` over them, so they're
   * held off while it plays, and take over again, drawn the same, as it ends.)
   */
  function slide(away: boolean, at: Frame | null, done?: () => void) {
    const reduced = reducedMotion();
    const gone: Frame = { ...REST, ty: -top.offsetHeight, opacity: 0 };
    let from = at ?? (away ? REST : gone);
    let to = away ? gone : REST;
    // (Reduced motion: only a fade.)
    if (reduced) {
      from = { ...REST, opacity: from.opacity };
      to = { ...REST, opacity: to.opacity };
    }
    slid?.cancel();
    slid = null;
    top.style.translate = 'none';
    const p = play(top, {
      key: 'header-away',
      kind: away ? 'leave' : 'move',
      from,
      to,
      duration: MOTION.morph,
      delay: 0,
      curve: CURVES.inOut,
    });
    slid = p;
    void p.finished.then((finished) => {
      if (!finished || slid !== p) return;
      slid = null;
      rest(top);
      top.style.removeProperty('translate');
      done?.();
    });
  }

  function away() {
    if (state === 'away') return;
    // Sliding in again, not yet in the layout: it only turns around.
    if (state === 'back') {
      state = 'away';
      const at = drawn();
      delete top.dataset.back;
      top.dataset.away = '';
      slide(true, at);
      return;
    }
    state = 'away';
    // How far the list can scroll back is taken now, as the header goes, not as <main> is let go:
    // the card opening scrolls the list in between (to show it whole), and that scroll is the
    // card's to undo as it closes. Taken from the scroll then, it went into the padding instead,
    // and the card closed 15 px short of its row (motion:check phone-move-section, C0ZA2bwR).
    const room = scroller()?.scrollTop ?? 0;
    held(
      () => (top.dataset.away = ''),
      (letGo, by) => {
        const list = scroller();
        if (!list) return void (taken = null);
        const from = parseFloat(getComputedStyle(list).paddingTop);
        const early = Math.max(0, by - room);
        const left = still(list, () => {
          letGo();
          if (early > 0.01) list.style.paddingTop = `${from + early}px`;
        });
        // (At the list's top: the rest by padding, the content then starts where it was.)
        const pad = early + Math.max(0, -left);
        if (pad > 0.01) list.style.paddingTop = `${from + pad}px`;
        taken = { list, pad: pad > 0.01 ? pad : 0 };
      },
    );
    slide(true, null);
  }

  function back() {
    if (state !== 'away') return;
    state = 'back';
    const at = drawn();
    top.dataset.back = '';
    delete top.dataset.away;
    slide(false, at, settle);
  }

  /** Back in the layout, once it has slid in */
  function settle() {
    if (state !== 'back') return;
    state = 'in';
    held(
      () => delete top.dataset.back,
      (letGo) => {
        const list = taken?.list.isConnected ? taken.list : scroller();
        const pad = taken?.list === list ? taken.pad : 0;
        taken = null;
        still(list, () => {
          letGo();
          if (list && pad) list.style.removeProperty('padding-top');
        });
      },
    );
  }

  return {
    set(on: boolean) {
      if (on) away();
      else back();
    },
    destroy() {
      if (hold) cancelAnimationFrame(hold.frame);
      hold = null;
      main()?.style.removeProperty('translate');
      slid?.cancel();
      slid = null;
      top.style.removeProperty('translate');
      delete top.dataset.away;
      delete top.dataset.back;
      if (taken?.pad) taken.list.style.removeProperty('padding-top');
      taken = null;
    },
  };
}
