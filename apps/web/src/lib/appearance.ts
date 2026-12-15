import { m } from './i18n';
import { syncThemeColor } from './theme';

/* eslint-disable ensydo-style/tokens -- a colour palette (data) */

/**
 * Accent colours (lib/tints.ts makes their values; a swatch takes them from `data-accent`).
 * Synced: the user's look on every device. Ensydo's brand colour is the default (no choice made
 * yet); null is the neutral black and white, picked on purpose.
 */
export const DEFAULT_ACCENT = 'ensydo';
/**
 * Whether you pick the accent in Settings › Appearance. Off: Ensydo's brand colour for everyone,
 * whatever accent is stored ("only brand color, we might bring it back in
 * the future"). The stored choice stays, so turning this on brings each person's pick back.
 */
export const ACCENT_PICKER = false;
export const ACCENTS = [
  {
    name: null,
    label: () => m.accent_default(),
    swatch: 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900',
  },
  { name: 'ensydo', label: () => m.accent_ensydo(), swatch: 'bg-primary text-primary-foreground' },
  { name: 'blue', label: () => m.accent_blue(), swatch: 'bg-primary text-primary-foreground' },
  { name: 'green', label: () => m.accent_green(), swatch: 'bg-primary text-primary-foreground' },
  { name: 'orange', label: () => m.accent_orange(), swatch: 'bg-primary text-primary-foreground' },
  { name: 'rose', label: () => m.accent_rose(), swatch: 'bg-primary text-primary-foreground' },
  { name: 'violet', label: () => m.accent_violet(), swatch: 'bg-primary text-primary-foreground' },
] as const;

/**
 * The page colour, one for light and one for dark (synced). Only today's hue in other strengths:
 * light from plain white to warmer whites (hue 85, more colour), dark from the darker graphite to
 * lighter ones (hue 286, same colour, lighter). Every surface follows it (layout.css: cards,
 * menus, greys, the islands are steps from `--background`), which `html[data-light-bg]` and
 * `html[data-dark-bg]` set there. `rgb` is the exact 8-bit colour layout.css writes (why exact:
 * layout.css's `--background`); grey text stays at 4.5:1 or more on each.
 */
export const BACKGROUNDS = {
  light: [
    { name: 'white', label: () => m.background_white(), rgb: '255 255 255' },
    { name: 'paper', label: () => m.background_paper(), rgb: '254 253 251' },
    { name: 'ivory', label: () => m.background_ivory(), rgb: '254 251 245' },
  ],
  dark: [
    { name: 'graphite', label: () => m.background_graphite(), rgb: '23 23 26' },
    { name: 'charcoal', label: () => m.background_charcoal(), rgb: '30 30 33' },
    { name: 'ash', label: () => m.background_ash(), rgb: '37 37 40' },
  ],
} as const;
export const DEFAULT_BACKGROUND = { light: 'white', dark: 'ash' } as const;
/** A background swatch's outline (white shows on white, black on black) and its tick: that theme's text */
export const BACKGROUND_SWATCH = {
  light: 'border-black/15 text-zinc-900',
  dark: 'border-white/20 text-zinc-100',
} as const;

/**
 * Animations, per device: as the system asks (reduced motion or not), or off here, which is the
 * same as the system's reduced motion (things fade or just change, nothing slides).
 */
export type Animations = 'system' | 'off';

/**
 * Sets `<html data-motion>`, 'reduced' or 'full', which reducedMotion() and layout.css read.
 * app.html does the same before the app starts and again when the system's setting changes.
 */
export function applyMotion(animations: Animations) {
  const reduced = animations === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.dataset.motion = reduced ? 'reduced' : 'full';
}

/** Per device, like the theme: they depend on the screen. */
export type Density = 'compact' | 'normal' | 'roomy';
export type TextSize = 'xsmall' | 'small' | 'normal' | 'large' | 'xlarge';

/** Desktop: a list's width, in rem so it grows with the text (null: the whole pane) */
export type ListWidth = 'narrow' | 'normal' | 'wide' | 'full';
export const LIST_WIDTHS: Record<ListWidth, string | null> = {
  narrow: '40rem',
  normal: '47.5rem',
  wide: '60rem',
  full: null,
};

/**
 * Desktop: where a list's column sits (View options › More, IcS9gLDL): in the middle of the room
 * between the sidebar and the task panel (or the window's edge), or right after the sidebar
 */
export type ListAlign = 'centre' | 'left';

const ACCENT_KEY = 'ensydo:accent';

/**
 * Sets the accent, density and text size on <html> (layout.css styles them). The accent is
 * cached on the device so the inline script in app.html can apply it before the app starts.
 */
export function applyAppearance(a: {
  accent?: string | null;
  density?: Density;
  textSize?: TextSize;
  background?: { light: string; dark: string };
}) {
  const html = document.documentElement;
  if (a.background) {
    // (The defaults have no rules in layout.css; the synced prefs keep the copy app.html reads.)
    html.dataset.lightBg = a.background.light;
    html.dataset.darkBg = a.background.dark;
    syncThemeColor();
  }
  if (a.accent !== undefined) {
    // No rules for "neutral" in layout.css: the base colours stay.
    const accent = ACCENT_PICKER ? (a.accent ?? 'neutral') : DEFAULT_ACCENT;
    html.dataset.accent = accent;
    try {
      localStorage.setItem(ACCENT_KEY, accent);
    } catch {
      // Not cached; applied again once the settings record is read.
    }
  }
  if (a.density) html.dataset.density = a.density;
  if (a.textSize) html.dataset.text = a.textSize;
}
