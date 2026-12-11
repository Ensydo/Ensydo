import { m } from './i18n';

/** The palette's names (lib/colors.ts PALETTE), for labels and tooltips */
const NAMES: Record<string, () => string> = {
  red: m.color_red,
  orange: m.color_orange,
  amber: m.color_amber,
  yellow: m.color_yellow,
  lime: m.color_lime,
  green: m.color_green,
  emerald: m.color_emerald,
  teal: m.color_teal,
  cyan: m.color_cyan,
  sky: m.color_sky,
  blue: m.color_blue,
  indigo: m.color_indigo,
  violet: m.color_violet,
  purple: m.color_purple,
  magenta: m.color_magenta,
  pink: m.color_pink,
  rose: m.color_rose,
  sand: m.color_sand,
  sage: m.color_sage,
  slate: m.color_slate,
  mauve: m.color_mauve,
  gray: m.color_gray,
};

export const colorName = (name: string) => NAMES[name]?.() ?? name;
