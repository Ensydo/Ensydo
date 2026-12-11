/**
 * Compositor layers a card's motion draws with: held positions and kept layers.
 * Split out of motion.svelte.ts.
 */

/**
 * Elements made `position: relative` for what's laid out absolutely in them (rows lifted out, a
 * card closing, a card's edge and background layers), and how many hold each: it's put back only
 * when the last lets go. Each kept its own before, and one card's opening ended by putting back
 * the list it shared with a card still closing there, whose box then stood 100 px up and left for
 * the rest of its closing (https://app.ensydo.com/t/0s9XKDiv).
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
export const positionHolds = new Map<HTMLElement, { n: number; set: boolean }>();
/** Makes `el` positioned while held (`static`: whether it is now, if read already); lets go once */
export function holdPosition(el: HTMLElement, isStatic?: boolean): () => void {
  let hold = positionHolds.get(el);
  if (!hold) {
    const set = isStatic ?? getComputedStyle(el).position === 'static';
    if (set) el.style.position = 'relative';
    hold = { n: 0, set };
    positionHolds.set(el, hold);
  }
  hold.n++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--hold.n > 0 || positionHolds.get(el) !== hold) return;
    positionHolds.delete(el);
    if (hold.set) el.style.removeProperty('position');
  };
}

/**
 * Phones: the parts of a card in place that its motion moves keep a layer of their own for as long
 * as the card is there, as the card itself does (layout.css, `[data-place-card][data-phone]`). As
 * the motion ended, Chrome folded their layers back into the card's and drew all of it again (the
 * whole card, its text included): a phone showed that frame before it was drawn, the card
 * empty, the shade through it (wIUz2uPa; docs/motion.md, "Layers that end with the
 * motion can leave a blank frame"). e2e-motion/card-frames.spec.ts (also on the emulator)
 * checks that no layer of the card goes as its motion ends.
 */
export function keepLayers(
  node: HTMLElement,
  parts: Iterable<HTMLElement | null | undefined>,
  /** A phone's card over its row (FloatTaskCard: its title and checkbox ride up with it, D2q51B1W) */
  float = false,
) {
  if (!float && !node.matches('[data-place-card][data-phone]')) return;
  for (const el of parts)
    if (el && el !== node && node.contains(el)) {
      el.style.willChange = 'transform';
      // (Let go of while a sheet covers the card: layout.css, `html[data-sheets]`.)
      el.dataset.keptLayer = '';
    }
}
