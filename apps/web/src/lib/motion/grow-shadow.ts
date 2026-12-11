/**
 * The shadow of a card while it's cut (a clip-path grows or shrinks it, and the cut takes its own
 * box-shadow): a stand-in layer under it, a surface of its colour cut and moved as it is, under
 * --island-drop: the float shadow as drop-shadows, which draw it exactly (layout.css "Shadows"),
 * and the islands' edge (islands.css --island-edge-drop: the light ring, the dark top highlight),
 * which the clip cuts from the card too. /dev/style can switch it to `none` (no shadow while it
 * moves, the real one fades in
 * once it's whole) to compare (ensydo:grow-shadow).
 */
import { MOTION } from './tokens';

export type GrowShadow = 'drop' | 'none';
export const GROW_SHADOW_KEY = 'ensydo:grow-shadow';

export function growShadowMode(): GrowShadow {
  try {
    if (localStorage.getItem(GROW_SHADOW_KEY) === 'none') return 'none';
  } catch {
    // Storage blocked: the default
  }
  return 'drop';
}

type Box = { left: number; top: number; width: number; height: number };
/** One keyframe of a stand-in: a cut (`inset(…)`) and a move, as the card's */
type Frame = { clipPath?: string; translate?: string; offset?: number | null; easing?: string };

export type StandIn = {
  layer: HTMLElement;
  surface: HTMLElement;
  /**
   * With `fade`: the shadow on a layer of its own under `surface` (a surface of the same colour
   * under the drop-shadow, `surface` covering it), so its strength fades by that layer's opacity,
   * which the compositor plays. Animating the drop-shadow's colour (what the card's ride did) is a
   * filter Chrome plays on the main thread, every frame of every open and close (s4KzDBsE).
   * Null with no shadow (mode none).
   */
  cast: { layer: HTMLElement; surface: HTMLElement } | null;
  /** Puts it where one keyframe has it, without motion */
  set(frame: Frame): void;
  /** Takes it away; `card` (mode none): its real shadow fades in */
  remove(card?: HTMLElement | null): void;
};

const DROP = 'filter:var(--island-drop, var(--shadow-float-drop))';

/**
 * A stand-in under `before` (inserted before it), its surface over `U` in `background`.
 * `fade`: its shadow on a layer of its own (`cast`) whose opacity is its strength.
 */
export function standIn(
  before: Element,
  U: Box,
  background: string,
  { fade = false } = {},
): StandIn {
  const mode = growShadowMode();
  const layer = document.createElement('div');
  const surfaceAt = () => {
    const s = document.createElement('div');
    s.style.cssText = `position:absolute;left:${U.left}px;top:${U.top}px;width:${U.width}px;height:${U.height}px`;
    s.style.background = background;
    return s;
  };
  let cast: StandIn['cast'] = null;
  if (fade && mode === 'drop') {
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:39';
    const castLayer = document.createElement('div');
    castLayer.style.cssText = `position:absolute;inset:0;${DROP}`;
    castLayer.dataset.standCast = '';
    cast = { layer: castLayer, surface: surfaceAt() };
    castLayer.append(cast.surface);
    layer.append(castLayer);
  } else
    layer.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:39${mode === 'drop' ? `;${DROP}` : ''}`;
  const surface = surfaceAt();
  layer.append(surface);
  before.before(layer);
  return {
    layer,
    surface,
    cast,
    set(f) {
      for (const s of [surface, cast?.surface]) {
        if (!s) continue;
        if (f.clipPath) s.style.clipPath = f.clipPath;
        if (f.translate) s.style.translate = f.translate;
      }
    },
    remove(card) {
      layer.remove();
      if (mode === 'none' && card)
        // motion-exception: a paint-only fade of the card's own shadow, which play() has no channel for
        card.animate(
          [{ boxShadow: '0 0 #0000' }, { boxShadow: 'var(--island-shadow, var(--shadow-float))' }],
          {
            duration: MOTION.fade,
            easing: 'ease-out',
          },
        );
    },
  };
}
