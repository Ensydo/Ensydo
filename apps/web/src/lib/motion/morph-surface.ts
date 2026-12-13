/**
 * The phone card's surface and shadow while it grows to full screen or shrinks back (morph.ts
 * `moves`, jlmcOMlQ), drawn so every frame is a move of layers drawn once: no clip-path (its mask
 * is drawn again on every frame, a full screen's on a phone) and no drop-shadow filter (blurred
 * again on every frame).
 *
 * - `surface`, laid out on the full-screen box, round-cornered and clipping: moved down to the
 *   card's top edge and narrowed (scaled across, a few %) to its sides;
 * - `inner` in it, the card's colour and corners: moved up so its bottom edge is the card's
 *   bottom. Cut by `surface` at the top, it is the card's box with all four corners round;
 * - `shade`, a box of the card's size with the card's own shadow (transparent: a box-shadow isn't
 *   drawn under its box), moved and stretched onto the card's box as it fades out.
 */
type Box = { left: number; top: number; width: number; height: number };

export type MorphSurface = {
  layer: HTMLElement;
  surface: HTMLElement;
  inner: HTMLElement;
  shade: HTMLElement;
  remove(): void;
};

/** The card's own shadow (as it rests: FloatTaskCard's, the islands' ring included) */
const SHADOW = 'var(--island-shadow, var(--shadow-float))';

export function morphSurface(
  before: Element,
  C: Box,
  F: Box,
  { background, radius }: { background: string; radius: number },
): MorphSurface {
  const box = (b: Box) =>
    `position:absolute;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;transform-origin:0 0;will-change:transform`;
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:39';
  const shade = document.createElement('div');
  shade.style.cssText = `${box(C)};border-radius:${radius}px;box-shadow:${SHADOW}`;
  shade.dataset.morphShadow = '';
  const surface = document.createElement('div');
  surface.style.cssText = `${box(F)};overflow:clip;border-radius:${radius}px`;
  const inner = document.createElement('div');
  // (Clipping: what's drawn in it, a band at its bottom, has its round corners too.)
  inner.style.cssText = `position:absolute;inset:0;overflow:clip;border-radius:${radius}px;will-change:transform`;
  inner.style.background = background;
  surface.append(inner);
  layer.dataset.morphLayer = '';
  layer.append(shade, surface);
  before.before(layer);
  return { layer, surface, inner, shade, remove: () => layer.remove() };
}
