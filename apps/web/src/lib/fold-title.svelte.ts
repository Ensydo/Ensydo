import { reducedMotion } from './motion.svelte.js';

/** The scroll over which the folded line comes in (px): about the title's last line */
const FOLD_SPAN = 24;

/**
 * Phones, a task open in place (qqQIPupP, B): its title scrolls with what the card holds; once it's
 * out of sight under the line that sticks to the card's top, that line shows the title (`shown`).
 * Never while the title is being written in: it's what's being looked at. A tap on the line goes
 * back up to the title (`top`).
 */
export function foldTitle() {
  let scroller: HTMLElement | null = null;
  let title: HTMLElement | null = null;
  let past = $state(false);
  let writing = $state(false);

  /** How far in the line is, 0 to 1: it follows the scroll, as the finger moves it */
  let progress = $state(0);

  /**
   * Over the 24 px its last line takes to scroll out of sight at the top, the line comes in, and
   * goes back the same way: fully in as the title is gone (hBvJP1vi, the user's pick C). The title
   * is always in sight, as itself or as the line; it came 28 px late before, on a fade of its own.
   */
  const check = () => {
    if (!scroller || !title) return;
    // (Where its bottom is in what scrolls, from the screen: the title's offsetParent isn't the
    // scroller.)
    const bottom =
      title.getBoundingClientRect().bottom -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    progress = Math.min(1, Math.max(0, (scroller.scrollTop - (bottom - FOLD_SPAN)) / FOLD_SPAN));
    past = progress > 0;
  };

  return {
    get shown() {
      return past && !writing;
    },
    /** How far in the line is (0–1) while shown: its place and opacity follow the scroll */
    get progress() {
      return progress;
    },
    /** On the card's scroller */
    scroller(el: HTMLElement) {
      scroller = el;
      el.addEventListener('scroll', check, { passive: true });
      const ro = new ResizeObserver(check);
      ro.observe(el);
      return () => {
        el.removeEventListener('scroll', check);
        ro.disconnect();
        if (scroller === el) scroller = null;
        past = false;
        progress = 0;
      };
    },
    /** On what holds the title */
    title(el: HTMLElement) {
      title = el;
      const focus = () => (writing = el.contains(document.activeElement));
      const ro = new ResizeObserver(check);
      ro.observe(el);
      const blur = () => queueMicrotask(focus);
      el.addEventListener('focusin', focus);
      el.addEventListener('focusout', blur);
      return () => {
        ro.disconnect();
        el.removeEventListener('focusin', focus);
        el.removeEventListener('focusout', blur);
        if (title === el) title = null;
        writing = false;
      };
    },
    /** Back up to the title */
    top() {
      // (Nothing else moves the card's scroller meanwhile: the browser's smooth scroll may.)
      scroller?.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
    },
  };
}
