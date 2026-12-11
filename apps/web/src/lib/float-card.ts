/**
 * The open task's card over its row (2c, https://app.ensydo.com/t/XojOEfcW, FloatTaskCard.svelte):
 * as wide as the list and not edge to edge, the same on phones and desktops. The list steps back
 * (scales down a little) around it on phones; the keyboard coming moves the card onto it.
 *
 * `max`: the card opens no taller than MAX_SHARE of the screen (PHONE_MAX_SHARE on phones); a swipe up makes it full screen, a
 * swipe down closes it (or, full screen, makes it a card again). /dev/open's tuning is set by
 * hooks.client.ts on `<html>` before the app starts, read once. How far each swipe goes: FloatTune.
 */

const root = () => (typeof document === 'undefined' ? null : document.documentElement);

/** Opens at most MAX_SHARE (phones: PHONE_MAX_SHARE) of the screen high, with the swipes to full screen and back */
export const floatMax = () => root()?.dataset.floatMax !== 'off';

/** Desktops: full screen is the side panel (the card goes there, the list makes room); else the
 * card fills the list pane */
export const floatPanel = () => root()?.dataset.floatPanel !== 'off';

/** Desktops: the list behind steps back as on phones; else it stays */
export const floatDim = () => root()?.dataset.floatDim === 'on';

/**
 * Desktops: how the open card stands out from the list without darkening it. `quiet`: the other
 * rows fade back and come forward under the pointer, still a click away; `both` (default) the same.
 * `shadow` and `none`: they don't. (The card always has the app's one float
 * shadow, layout.css "Shadows": `shadow` doesn't deepen it.)
 */
export type FloatRaise = 'none' | 'shadow' | 'quiet' | 'both';
export const floatRaise = (): FloatRaise =>
  (root()?.dataset.floatRaise as FloatRaise | undefined) ?? 'both';

/** How much of the window's height a card opens at most (with `floatMax`): desktops */
export const MAX_SHARE = 0.5;
/** …and phones, where a card has less room to show what it holds (qBxNA89g) */
export const PHONE_MAX_SHARE = 0.6;

/**
 * The swipes between full screen, the card and closed: the lab's "Swipes". `decide` picks how a
 * swipe let go decides where it goes (lib/float-swipe.ts); each way reads its own numbers.
 */
export type FloatTune = {
  decide: import('./float-swipe').FloatDecider;
  // `share` (shares of the way, speeds in px/ms):
  /** A card dragged up this share of the way to the top goes full screen (the side panel) */
  up: number;
  /** A card dragged down this share of its height closes */
  down: number;
  /** Full screen dragged down this share of the way to where the card rests becomes a card */
  minimize: number;
  /** Full screen dragged down this share of the screen closes */
  fullClose: number;
  /** Let go faster than this, it goes on that way… */
  flick: number;
  /** …once past this share of the way */
  flickMin: number;
  /** Full screen flicked down faster than this closes (slower flicks make it a card) */
  flickClose: number;
  // `momentum`:
  /** How much of its speed it keeps each ms as it slows down (UIScrollView: 0.998, fast 0.99) */
  rate: number;
  // `material`:
  /** It hides past this share of its height below where it rests… */
  hideAt: number;
  /** …looking this far ahead (s) at the speed it was let go */
  hideFriction: number;
  // `vaul` (px/ms over the whole drag):
  vaulFlick: number;
  vaulHard: number;
  /** A card dragged down this share of its height closes */
  vaulClose: number;
  // All of them:
  /** A drag that starts this near its top (px) moves the card up even where its text could
   * scroll */
  grab: number;
  /** The card's text scrolls first; the card moves at the text's top or end, from its title or
   * its bottom row. Off: the card moves wherever it's dragged (full screen scrolls either way). */
  scrollFirst: boolean;
  /** A tick under the finger as a drag crosses where it would go somewhere else */
  buzz: boolean;
  /** Every one of its animations takes this many times the app's duration (the user found 1×
   * too quick) */
  pace: number;
  /** Boards: the card fits its task up to MAX_SHARE (PHONE_MAX_SHARE), but is at least this share of the screen
   * high */
  boardMin: number;
  /** The card, swiped up anywhere (its text too): full screen first, the text scrolls there */
  upEnlarges: boolean;
  /** …and flung on up past full screen, the text goes on scrolling, slowing down */
  upMomentum: boolean;
};
export const FLOAT_TUNE: FloatTune = {
  decide: 'material',
  up: 0.4,
  down: 0.4,
  minimize: 0.4,
  fullClose: 0.65,
  flick: 1.2,
  flickMin: 0.12,
  flickClose: 2,
  rate: 0.99,
  hideAt: 0.5,
  hideFriction: 0.1,
  vaulFlick: 0.4,
  vaulHard: 2,
  vaulClose: 0.25,
  grab: 60,
  scrollFirst: true,
  buzz: true,
  pace: 1.5,
  boardMin: 0.3,
  upEnlarges: true,
  upMomentum: true,
};

/** Read at each drag: the lab changes them while its stage runs (`<html data-float-tune>`, JSON) */
export function floatTune(): FloatTune {
  try {
    return { ...FLOAT_TUNE, ...(JSON.parse(root()?.dataset.floatTune ?? '{}') as object) };
  } catch {
    return FLOAT_TUNE;
  }
}

/** Where a drag would land, sent on `window` as it goes (`float-drag`) for the lab to show */
export type FloatLanding = 'full' | 'panel' | 'card' | 'closed';
export type FloatDrag = {
  from: 'card' | 'full';
  /** px, + down */
  dy: number;
  /** px/ms, + down */
  v: number;
  to: FloatLanding;
  /** Why it goes there (FloatDecision.why) */
  why: string;
  /** Let go */
  done: boolean;
};
