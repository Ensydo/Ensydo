/**
 * The islands tuner (/dev/islands-tune, fqSwRzrC): the islands' material as numbers the user tunes
 * over the real app, written back as the very tokens islands.css declares (`--island-*`,
 * `--sheet-scrim`, the light phone pills' white). Its defaults are islands.css's values
 * (islands-tune.test.ts reads the file and compares), so an untouched tuner changes nothing.
 *
 * While the tuner is on, <html data-tune-islands> and one <style> with the same selectors made a
 * notch stronger carry the values; nothing else in the app changes.
 */

import { SIDEBAR_MIN } from '#lib/sidebar-width.js';

export interface Shadow {
  x: number;
  y: number;
  blur: number;
  spread: number;
  /** #rrggbb */
  color: string;
  alpha: number;
}

/** A colour in oklch */
export interface Oklch {
  l: number;
  c: number;
  /** Degrees */
  h: number;
}

/** What differs between light and dark */
export interface ThemeTune {
  /** The base colour (layout.css --background): the page, and every background follows it */
  page: Oklch;
  /** The grey: the page colour's oklch lightness plus this (light 0: the page's own colour) */
  greyL: number;
  /** Added to the page colour's oklch chroma (0: the page's own, grey on a grey page) */
  greyC: number;
  /** The grey's hue in degrees, or null for the page's own */
  greyH: number | null;
  /** How much of the grey is mixed over the page (solid, no blur), % */
  tint: number;
  shadows: Shadow[];
  /** The hairline ring round the outside (islands.css --island-ring; spread = its width) */
  ring: Shadow;
  /** The inner highlight along the top edge */
  rimTop: Shadow;
  /** The inner outline all round (spread = its width) */
  rimRing: Shadow;
  /** The phone task sheet's shade under it, 0–1 */
  sheetScrim: number;
  /**
   * The accent (layout.css --primary, and --sidebar-primary with it: default buttons, checked
   * boxes and switches, the phone's +) in place of the one picked in Settings, or null for that one
   */
  accent: Oklch | null;
  /** How much of the accent tints the hover/highlight grey (layout.css --accent), %; 0: grey */
  accentTint: number;
  /** Cards and popovers (layout.css --card, --popover): steps from the base colour */
  card: Offset;
  popover: Offset;
  /** The sidebar's colours (sidebar-tune) */
  sb: SidebarColours;
  /** The list pane's own background (desktop), a step from the page's, or null: on the page */
  pane: Offset | null;
}

/** A step from the base colour: oklch lightness and chroma added to --background's */
export interface Offset {
  l: number;
  c: number;
}

export interface SidebarColours {
  /** Its surface: a step from the page (0/0: the page's own colour), or null: the islands' grey */
  surface: Offset | null;
  /** Its text (--sidebar-foreground) and muted text (--muted-foreground inside it); null: shipped */
  text: Oklch | null;
  muted: Oklch | null;
  /** The selected and hovered row's fill (layout.css --sidebar-accent): a step from the base */
  selected: Offset;
  /** How much of the accent is mixed into that fill, % */
  selectedTint: number;
  /** A row under the pointer (--sidebar-hover): its own step from the base, or null: as selected (ships half the selected step) */
  hover: Offset | null;
  /** The outline's strength for the Outline edges: the text colour at this %, over the surface */
  line: number;
}

/**
 * Quick sidebar surfaces to compare (both themes; lightness steps from the page): as it ships, the
 * page's own colour, a step darker (recessed) and, in dark, a step lighter (raised, what floats)
 */
export const SIDEBAR_SURFACES: { name: string; light: Offset | null; dark: Offset | null }[] = [
  { name: 'Islands grey (ships)', light: null, dark: null },
  { name: 'Same as page', light: { l: 0, c: 0 }, dark: { l: 0, c: 0 } },
  { name: 'Recessed (darker)', light: { l: -0.025, c: 0 }, dark: { l: -0.02, c: 0 } },
  { name: 'Raised (lighter in dark)', light: { l: 0, c: 0 }, dark: { l: 0.025, c: 0 } },
];

/** The sidebar island's edge: as it ships (rim + shadow), shadow only, an outline, both, none */
export type SidebarEdge = 'shipped' | 'shadow' | 'outline' | 'both' | 'none';
export const SIDEBAR_EDGES: { id: SidebarEdge; name: string }[] = [
  { id: 'shipped', name: 'Rim and shadow (as it ships)' },
  { id: 'shadow', name: 'Shadow only' },
  { id: 'outline', name: 'Outline only' },
  { id: 'both', name: 'Outline and shadow' },
  { id: 'none', name: 'None (flat)' },
];

/** The sidebar's spacing, px (desktop; the shipped values at a 17 px root) */
export interface SidebarSpace {
  /** Left and right: the head's and every group's side padding (12) */
  x: number;
  /** Above the head (12) */
  top: number;
  /** Below the New row at its foot (12) */
  bottom: number;
  /** Each group's top and bottom padding (12) */
  groupY: number;
  /** The gap between blocks (Inbox, views, lists: 12) */
  blockGap: number;
  /** A row's height (32), its side padding (9) and the gap between rows (2) */
  rowH: number;
  rowX: number;
  rowGap: number;
  /** Tasks · Habits · Calendar: a segment's height (32; the switcher is 6 px taller) */
  toolH: number;
}

export interface Tune {
  light: ThemeTune;
  dark: ThemeTune;
  /** Corners of islands, px */
  radius: number;
  /** Corners of pills (999: fully round), px */
  pillRadius: number;
  /** From the window's edges, px */
  inset: number;
  /** The header pill and the "to the top" button coming and going, ms */
  duration: number;
  /** Phones in light: the nav pill and the list header pill (the base colour, frosted) */
  phonePill: { edge: number };
  /** The focus ring (--ring, --sidebar-ring) follows a tuned accent, or keeps its grey */
  ringFollows: boolean;
  /** The sidebar island's edge (desktop) */
  sidebarEdge: SidebarEdge;
  sidebarSpace: SidebarSpace;
  /**
   * Between the sidebar island and the list's column, px (lib/islands.ts GAP and ROOMY_GAP: at
   * least `listGap`, as much as `listRoomy` where the window has the room)
   */
  listGap: number;
  listRoomy: number;
  /** The sidebar's narrowest width, px (lib/sidebar-width.ts SIDEBAR_MIN) */
  sidebarMin: number;
  /** Floating cards and menus (glass.css --glass-float) take the islands' shadow too */
  floatFollows: boolean;
  /**
   * The desktop layout (layout-tune.css, html[data-tune-layout]): the islands as they ship, Air
   * with a Rail (no island surfaces, hairlines) or Sheets with a Rail (flat opaque sheets)
   */
  layout: Layout;
  /** Text: as it ships (near-black), or the site's navy ink in light and crisp white in dark */
  ink: 'shipped' | 'navy';
  /** A hairline between the sidebar and the list (Air) */
  sideLine: LineRun;
  /** Sheets in dark mode: their outlines as in light, softer, or none (tones only) */
  darkEdge: DarkEdge;
}

export type DarkEdge = 'line' | 'soft' | 'none';
export const DARK_EDGES: { id: DarkEdge; name: string }[] = [
  { id: 'line', name: 'Outlined (as in light)' },
  { id: 'soft', name: 'Soft outline' },
  { id: 'none', name: 'None, tones only' },
];

export type Layout = 'islands' | 'air' | 'sheets' | 'flush';
/** A hairline from the window's top to its bottom, 12 px short of both, between the app icon's row
   and the rail's foot, or none */
export type LineRun = 'full' | 'almost' | 'part' | 'off';
export const LINE_RUNS: { id: LineRun; name: string }[] = [
  { id: 'full', name: 'All the way' },
  { id: 'almost', name: 'Almost all the way' },
  { id: 'part', name: 'Partly (below the icon)' },
  { id: 'off', name: 'Off' },
];
export const LAYOUTS: { id: Layout; name: string; note: string }[] = [
  { id: 'islands', name: 'Islands', note: 'As it ships: floating frosted islands.' },
  {
    id: 'air',
    name: 'Air with a Rail',
    note: 'No island surfaces: the rail and the lists sit on the page, hairlines between them; the open task panel is the one folded sheet.',
  },
  {
    id: 'sheets',
    name: 'Sheets with a Rail',
    note: 'Flat opaque sheets side by side: navigation and list, one hairline each; boards scroll inside the list sheet; the task panel is a lifted, folded sheet (over a board, it floats).',
  },
  {
    id: 'flush',
    name: 'Flush and docked',
    note: 'The sidebar sits on the page, no surface. List and open task share one sheet with one soft shadow, split by a hairline; the task docks into the sheet and folds its corner (over a board, it floats). Open tasks in the side panel (Settings) to see it docked.',
  },
];

/**
 * What picking a layout sets, so it looks like its mockup (fresh-looks artifact, ApGiMySv: round 2's
 * "Air with a Rail" and "Sheets with a Rail"): their page colours, 14 px corners, the grey
 * selection, navy ink. Everything stays tunable after.
 */
export function applyLayout(t: Tune, layout: Layout) {
  t.layout = layout;
  if (layout === 'islands') return;
  t.radius = 14;
  t.ink = 'navy';
  // (The mockups' accent: ink, not blue: the selected row and checked boxes go quiet)
  t.light.accent = hexToOklch('#1f2e5b');
  t.dark.accent = hexToOklch('#e6e7ea');
  if (layout === 'air') {
    // #fcfcfd / #0c0c0e
    t.light.page = { l: 0.991, c: 0.0013, h: 286 };
    t.dark.page = { l: 0.155, c: 0.003, h: 286 };
  } else {
    // The sheets white on a desk a step darker (#eef0f3); in dark the page is the desk (#09090b)
    t.light.page = { l: 1, c: 0, h: 0 };
    t.dark.page = { l: 0.142, c: 0.004, h: 286 };
  }
}

/** As routes/layout.css and SidebarHead ship them */
const SHIPPED_SPACE: SidebarSpace = Object.freeze({
  x: 12,
  top: 12,
  bottom: 12,
  groupY: 12,
  blockGap: 12,
  rowH: 32,
  rowX: 9,
  rowGap: 2,
  toolH: 32,
});

const black = (x: number, y: number, blur: number, spread: number, alpha: number): Shadow => ({
  x,
  y,
  blur,
  spread,
  color: '#000000',
  alpha,
});
const white = (y: number, spread: number, alpha: number): Shadow => ({
  x: 0,
  y,
  blur: 0,
  spread,
  color: '#ffffff',
  alpha,
});

/** islands.css as it ships */
export function defaults(): Tune {
  return {
    light: {
      page: { l: 1, c: 0, h: 0 },
      greyL: 0,
      greyC: 0,
      greyH: null,
      tint: 70,
      shadows: [black(0, 1, 2, 0, 0.12), black(0, 10, 20, 0, 0.11)],
      ring: black(0, 0, 0, 0.5, 0.07),
      rimTop: white(1, 0, 0.55),
      rimRing: white(0, 1, 0.22),
      sheetScrim: 0.15,
      accent: null,
      accentTint: 0,
      card: { l: 0, c: 0 },
      popover: { l: 0, c: 0 },
      sb: {
        surface: null,
        text: null,
        muted: null,
        selected: { l: -0.074, c: 0 },
        selectedTint: 0,
        hover: { l: -0.025, c: 0 },
        line: 8,
      },
      pane: null,
    },
    dark: {
      page: { l: 0.265, c: 0.006, h: 286 },
      greyL: 0,
      greyC: 0,
      greyH: null,
      tint: 78,
      shadows: [black(0, 1, 2, 0, 0.45), black(0, 10, 24, 0, 0.27)],
      ring: black(0, 0, 0, 0.5, 0),
      rimTop: white(1, 0, 0.04),
      rimRing: white(0, 1, 0.03),
      sheetScrim: 0.4,
      accent: null,
      accentTint: 0,
      card: { l: 0.04, c: 0 },
      popover: { l: 0.04, c: 0 },
      sb: {
        surface: null,
        text: null,
        muted: null,
        selected: { l: 0.07, c: 0 },
        selectedTint: 0,
        hover: { l: 0.035, c: 0 },
        line: 10,
      },
      pane: null,
    },
    radius: 18,
    pillRadius: 14,
    inset: 10,
    duration: 250,
    phonePill: { edge: 0.07 },
    ringFollows: true,
    sidebarEdge: 'shipped',
    sidebarSpace: { ...SHIPPED_SPACE },
    listGap: 24,
    listRoomy: 48,
    sidebarMin: SIDEBAR_MIN,
    floatFollows: false,
    layout: 'islands',
    ink: 'shipped',
    sideLine: 'off',
    darkEdge: 'none',
  };
}

const ring = (alpha: number, color = '#000000'): Shadow => ({
  x: 0,
  y: 0,
  blur: 0,
  spread: 1,
  color,
  alpha,
});
const noRim = () => ({ rimTop: white(1, 0, 0), rimRing: white(0, 1, 0) });

/**
 * Shadow presets ("a variant of graphite that has a bit more shadow, not
 * quite as it ships but in between"): from Graphite's faint lift to the shipped deep shadow, light
 * and dark together. In dark every one but the shipped draws a single edge, a 7 % hairline inside
 * the surface, and no top highlight or outer ring: the rim, the ring and the top highlight stacked
 * up read as bright lines along the top and bottom of every island and the phone's pill.
 */
const darkHairline = () => ({ rimTop: white(1, 0, 0), rimRing: white(0, 1, 0.07) });
export const SHADOWS: {
  name: string;
  note: string;
  light: Shadow[];
  dark: Shadow[];
  darkRim?: { rimTop: Shadow; rimRing: Shadow };
}[] = [
  {
    name: '1 Graphite',
    note: 'A hairline and a faint lift (Graphite as it was).',
    light: [ring(0.05), black(0, 1, 3, 0, 0.05), black(0, 8, 20, -14, 0.12)],
    dark: [black(0, 2, 6, 0, 0.35)],
  },
  {
    name: '2',
    note: 'Graphite with a slightly fuller close shadow.',
    light: [ring(0.05), black(0, 1, 3, 0, 0.06), black(0, 6, 16, -6, 0.1)],
    dark: [black(0, 1, 2, 0, 0.3), black(0, 3, 10, -2, 0.4)],
  },
  {
    name: '3',
    note: 'Graphite lifted a little off the page.',
    light: [ring(0.05), black(0, 1, 3, 0, 0.06), black(0, 8, 24, -8, 0.12)],
    dark: [black(0, 1, 2, 0, 0.32), black(0, 6, 18, -4, 0.45)],
  },
  {
    name: '4',
    note: 'Two soft layers: close and far.',
    light: [
      ring(0.055),
      black(0, 1, 3, 0, 0.06),
      black(0, 4, 12, -2, 0.08),
      black(0, 12, 32, -12, 0.12),
    ],
    dark: [black(0, 1, 2, 0, 0.35), black(0, 4, 12, -2, 0.4), black(0, 12, 32, -10, 0.45)],
  },
  {
    name: '5 Midway',
    note: 'Halfway between Graphite and the shipped shadow.',
    light: [
      black(0, 0, 1, 0, 0.1),
      black(0, 1, 3, 0, 0.06),
      black(0, 6, 18, -4, 0.1),
      black(0, 14, 38, -10, 0.1),
    ],
    dark: [black(0, 0, 1, 0, 0.4), black(0, 1, 2, 0, 0.35), black(0, 10, 28, -8, 0.5)],
  },
  {
    name: '6',
    note: 'Deeper and softer: islands float clearly.',
    light: [
      black(0, 0, 1, 0, 0.12),
      black(0, 1, 4, 0, 0.07),
      black(0, 8, 24, -6, 0.12),
      black(0, 20, 50, -16, 0.13),
    ],
    dark: [black(0, 0, 1, 0, 0.45), black(0, 1, 3, 0, 0.35), black(0, 12, 32, -8, 0.55)],
  },
  {
    name: '7',
    note: 'Nearly the shipped shadow, a touch lighter.',
    light: [
      black(0, 0, 1, 0, 0.14),
      black(0, 1, 4, 0, 0.07),
      black(0, 6, 20, -4, 0.1),
      black(0, 16, 44, -10, 0.11),
    ],
    dark: [black(0, 0, 1, 0, 0.5), black(0, 1, 2, 0, 0.35), black(0, 12, 32, -8, 0.55)],
  },
  {
    name: '8 As it ships',
    note: 'The shipped shadow (and in dark its rim: top highlight and ring).',
    light: defaults().light.shadows,
    dark: defaults().dark.shadows,
    darkRim: { rimTop: defaults().dark.rimTop, rimRing: defaults().dark.rimRing },
  },
];
export function applyShadow(t: Tune, i: number) {
  const p = SHADOWS[i]!;
  t.light.shadows = structuredClone(p.light);
  t.dark.shadows = structuredClone(p.dark);
  Object.assign(t.dark, structuredClone(p.darkRim ?? darkHairline()));
}

/**
 * Whole looks to start from (the "Lighter islands" exploration, JsZUHcBp): shadow and accent
 * together. Neutrals stay neutral; values can be tuned further from there.
 */
export const LOOKS: { name: string; note: string; make: () => Tune }[] = [
  { name: 'As it ships', note: "Today's islands, deep shadow, your accent.", make: defaults },
  {
    name: 'Hairline',
    note: 'A hairline and a 1 px contact shadow; navy accent.',
    make: () => {
      const t = defaults();
      t.light.page = { l: 1, c: 0, h: 0 };
      t.light.shadows = [ring(0.07, '#0f172a'), black(0, 1, 2, 0, 0.05)];
      t.dark.shadows = [ring(0.07, '#ffffff'), black(0, 1, 2, 0, 0.4)];
      t.light.accent = hexToOklch('#1f2e5b');
      t.dark.accent = hexToOklch('#a7b4e0');
      t.floatFollows = true;
      return t;
    },
  },
  {
    name: 'Graphite',
    note: 'A faint lift, graphite ink as the accent.',
    make: () => {
      const t = defaults();
      t.light.page = { l: 1, c: 0, h: 0 };
      applyShadow(t, 0);
      t.light.accent = hexToOklch('#23262d');
      t.dark.accent = hexToOklch('#e6e7ea');
      t.floatFollows = true;
      return t;
    },
  },
  {
    name: 'Graphite, contrast dark',
    note: 'Graphite with a near-black page in dark: islands a clear step lighter, no rims.',
    make: () => {
      const t = LOOKS[2]!.make();
      t.dark.page = { l: 0.145, c: 0.004, h: 270 };
      t.dark.greyL = 0.06;
      t.dark.tint = 100;
      Object.assign(t.dark, noRim());
      t.dark.shadows = [ring(0.07, '#ffffff')];
      return t;
    },
  },
  {
    name: 'Flat on grey',
    note: 'No shadow: white islands on a pale cool grey (dark: a step lighter than the page).',
    make: () => {
      const t = defaults();
      t.light.page = { l: 0.968, c: 0.003, h: 265 };
      t.light.greyL = 0.032;
      t.light.tint = 100;
      t.light.shadows = [];
      Object.assign(t.light, noRim());
      t.dark.page = { l: 0.175, c: 0.005, h: 270 };
      t.dark.greyL = 0.05;
      t.dark.tint = 100;
      t.dark.shadows = [];
      Object.assign(t.dark, noRim());
      t.light.accent = hexToOklch('#23262d');
      t.dark.accent = hexToOklch('#e6e7ea');
      t.floatFollows = true;
      return t;
    },
  },
];

/**
 * Accents to pick from (null: the one chosen in Settings): today's near-black, the brand's two
 * gradient colours (#fe9864 → #e07073, the phone's +), and a few hues, each a shade that reads in
 * its theme
 */
const accents = (list: [string, string | null][]) =>
  list.map(([name, hex]) => ({ name, accent: hex ? hexToOklch(hex) : null }));
export const ACCENTS: Record<'light' | 'dark', { name: string; accent: Oklch | null }[]> = {
  light: accents([
    ['Yours', null],
    ['Black', '#171717'],
    ['Graphite', '#23262d'],
    ['Slate', '#475569'],
    ['Navy', '#1f2e5b'],
    ['Brand orange', '#fe9864'],
    ['Brand coral', '#e07073'],
    ['Deep orange', '#c2410c'],
    ['Blue', '#2563eb'],
    ['Green', '#15803d'],
    ['Violet', '#7c3aed'],
  ]),
  dark: accents([
    ['Yours', null],
    ['White', '#e5e5e5'],
    ['Graphite', '#e6e7ea'],
    ['Slate', '#cbd5e1'],
    ['Navy', '#a7b4e0'],
    ['Brand orange', '#f08a58'],
    ['Brand coral', '#c95f66'],
    ['Deep orange', '#fd8c52'],
    ['Blue', '#60a5fa'],
    ['Green', '#4ade80'],
    ['Violet', '#a78bfa'],
  ]),
};

/** #rrggbb as oklch (lightness 0–1, chroma, hue in degrees), rounded the way the tuner writes */
export function hexToOklch(hex: string): Oklch {
  const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = C < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: Math.round(L * 1000) / 1000, c: Math.round(C * 1000) / 1000, h: Math.round(H) };
}

/** The relative luminance (WCAG) of an oklch colour */
function luminance(p: Oklch): number {
  const A = p.c * Math.cos((p.h * Math.PI) / 180);
  const B = p.c * Math.sin((p.h * Math.PI) / 180);
  const l = (p.l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (p.l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (p.l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const r = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const b = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Black or white text on an accent, whichever has more contrast */
export function onAccent(p: Oklch): string {
  const y = luminance(p);
  return (y + 0.05) / 0.05 > 1.05 / (y + 0.05) ? '#16171a' : '#ffffff';
}

/** Base colours to start from, per theme */
export const PAGE_PRESETS: Record<'light' | 'dark', { name: string; page: Oklch }[]> = {
  light: [
    { name: 'White', page: { l: 1, c: 0, h: 0 } },
    { name: 'Neutral', page: { l: 0.99, c: 0, h: 0 } },
    { name: 'Pale grey', page: { l: 0.975, c: 0, h: 0 } },
    { name: 'Cool grey', page: { l: 0.968, c: 0.003, h: 265 } },
    { name: 'Mist', page: { l: 0.955, c: 0.006, h: 250 } },
    { name: 'Warm', page: { l: 0.995, c: 0.0035, h: 85 } },
    { name: 'Warmer', page: { l: 0.99, c: 0.008, h: 80 } },
    { name: 'Cool', page: { l: 0.995, c: 0.004, h: 250 } },
    { name: 'Cooler', page: { l: 0.99, c: 0.008, h: 250 } },
  ],
  dark: [
    { name: 'Black', page: { l: 0.11, c: 0, h: 0 } },
    { name: 'Near-black', page: { l: 0.145, c: 0.004, h: 270 } },
    { name: 'Graphite', page: { l: 0.175, c: 0.005, h: 270 } },
    { name: 'Charcoal', page: { l: 0.2, c: 0, h: 0 } },
    { name: 'Neutral', page: { l: 0.23, c: 0, h: 0 } },
    { name: 'Cool', page: { l: 0.23, c: 0.006, h: 286 } },
    { name: 'Cooler', page: { l: 0.23, c: 0.014, h: 270 } },
    { name: 'Warm', page: { l: 0.23, c: 0.006, h: 60 } },
    { name: 'Warmer', page: { l: 0.23, c: 0.012, h: 60 } },
  ],
};

/** A number as CSS writes it: no float noise, no trailing zeros */
export function num(n: number): string {
  return String(Math.round(n * 10000) / 10000);
}
const px = (n: number) => (n === 0 ? '0' : `${num(n)}px`);

function rgb(color: string, alpha: number): string {
  const n = parseInt(color.slice(1), 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${num(alpha)})`;
}

function shadow(s: Shadow, inset = false): string {
  const parts = [px(s.x), px(s.y)];
  if (s.blur || s.spread || inset) parts.push(px(s.blur));
  if (s.spread) parts.push(px(s.spread));
  return `${inset ? 'inset ' : ''}${parts.join(' ')} ${rgb(s.color, s.alpha)}`;
}

/** A tuned colour as oklch text (accents) */
export const oklchText = (p: Oklch) => `oklch(${num(p.l)} ${num(p.c)} ${num(p.h)})`;

/** The base colour as layout.css writes it: the tuned oklch rounded to whole 8-bit sRGB steps. A
 *  page colour between two steps is drawn rounded in GPU-painted layers and unrounded on empty
 *  page, and a desktop colour pipeline (HDR, ICC, 10-bit) shows the difference as faint boxes
 *. */
export function pageColour(p: Oklch) {
  const h = (p.h * Math.PI) / 180;
  const a = p.c * Math.cos(h);
  const b = p.c * Math.sin(h);
  const l = (p.l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (p.l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (p.l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const step = (x: number) => {
    const v = Math.min(1, Math.max(0, x));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  };
  return `rgb(${linear.map(step).join(' ')})`;
}

const offset = (channel: string, d: number) =>
  d === 0 ? channel : `calc(${channel} ${d < 0 ? '-' : '+'} ${num(Math.abs(d))})`;

/** The custom properties of one theme, in islands.css's order and spelling */
export function themeTokens(t: ThemeTune): [string, string][] {
  // The page's own hue written out: `h` from a near-grey comes out red in Chrome and Brave
  const hue = num(t.greyH ?? t.page.h);
  return [
    ['--island-tint', `${num(t.tint)}%`],
    [
      '--island-base',
      // (Untouched: the page's own colour, as islands.css writes it in light)
      t.greyL === 0 && t.greyC === 0 && t.greyH === null
        ? 'var(--background)'
        : t.greyC === 0 && t.greyH === null
          ? `oklab(from var(--background) ${offset('l', t.greyL)} a b)`
          : `oklch(from var(--background) ${offset('l', t.greyL)} ${offset('c', t.greyC)} ${hue})`,
    ],
    ['--shadow-float', t.shadows.length ? t.shadows.map((s) => shadow(s)).join(', ') : 'none'],
    // The same as drop-shadows (layout.css "Shadows": half the blur; a spread is lost)
    [
      '--shadow-float-drop',
      t.shadows.length
        ? t.shadows
            .map(
              (s) =>
                `drop-shadow(${px(s.x)} ${px(s.y)} ${px(s.blur / 2)} ${rgb(s.color, s.alpha)})`,
            )
            .join(' ')
        : 'none',
    ],
    ['--island-rim', `${shadow(t.rimTop, true)}, ${shadow(t.rimRing, true)}`],
    // (Its copy for cut surfaces in motion, --island-edge-drop, stays as islands.css has it)
    ['--island-ring', shadow(t.ring)],
  ];
}

export function sharedTokens(t: Tune): [string, string][] {
  return [
    ['--island-r', px(t.radius)],
    ['--island-pill-r', px(t.pillRadius)],
    ['--island-inset', px(t.inset)],
  ];
}

const decls = (tokens: [string, string][], indent = '  ') =>
  tokens.map(([k, v]) => `${indent}${k}: ${v};`).join('\n');

const PHONE_PILLS = ":is([data-testid='nav-bar'], [data-list-pane] > [data-page-top] > header)";
const PILL_EDGE = "[data-testid='nav-bar']:not([data-card]) .pill-edge";

/** The phone pills' and sheet's rules, under `root` (an html selector for light) */
function lightPhone(t: Tune, root: string, imp = ''): string {
  const a = t.phonePill.edge;
  return [
    `${root}[data-glass-phone]:not(.dark)\n  ${PHONE_PILLS} {`,
    `  --island-bg: color-mix(in oklab, var(--background) 78%, var(--background))${imp};`,
    `  --island-rim: inset 0 1px 0 ${rgb('#000000', a)}${imp};`,
    '}',
    `${root}[data-glass-phone]:not(.dark)\n  ${PILL_EDGE} {`,
    `  background: linear-gradient(to bottom, ${rgb('#000000', a)}, transparent 50%) !important;`,
    '}',
  ].join('\n');
}

const TUNED = 'html[data-islands][data-tune-islands]';

/** The <style> the tuner puts on the page: islands.css's own selectors, a notch stronger */
export function overrideCss(t: Tune): string {
  return [
    `${TUNED}:not(.dark) {\n${decls([['--background', pageColour(t.light.page)], ...themeTokens(t.light), ...colourTokens(t, 'light')])}\n}`,
    `html.dark[data-islands][data-tune-islands] {\n${decls([['--background', pageColour(t.dark.page)], ...themeTokens(t.dark), ...colourTokens(t, 'dark')])}\n}`,
    `${TUNED} {\n${decls(sharedTokens(t))}\n}`,
    `${TUNED}:not([data-motion='reduced']) {\n  --island-dur: ${num(t.duration)}ms;\n}`,
    `${TUNED} [data-testid='task-sheet'] {\n  --sheet-scrim: ${num(t.dark.sheetScrim)};\n}`,
    `${TUNED}[data-glass]:not(.dark) [data-testid='task-sheet'] {\n  --sheet-scrim: ${num(t.light.sheetScrim)};\n}`,
    lightPhone(t, TUNED),
    ...lookCss(t, TUNED, ' !important'),
  ].join('\n');
}

/** A step from the base colour, as layout.css writes its greys (0/0: the base colour itself) */
export const step = (o: Offset) =>
  o.l === 0 && o.c === 0
    ? 'var(--background)'
    : o.c === 0
      ? // oklab, not oklch: Brave drops the hue of `oklch(from … c h)` and a near-grey turns brown
        `oklab(from var(--background) ${offset('l', o.l)} a b)`
      : `oklch(from var(--background) ${offset('l', o.l)} ${offset('c', o.c)} h)`;
const oklch = oklchText;
const mixAccent = (pct: number, over: string) =>
  pct ? `color-mix(in oklab, var(--primary) ${num(pct)}%, ${over})` : over;
/** layout.css's own --accent (the hover/highlight grey), which accentTint mixes the accent into */
const SHIPPED_ACCENT = { light: { l: -0.027, c: 0 }, dark: { l: 0.07, c: 0 } };

/**
 * layout.css's colour tokens the tuner changes, for one theme (:root / .dark), as layout.css
 * writes them: only those that differ from what ships (the accent is Settings' unless tuned)
 */
export function colourTokens(t: Tune, theme: 'light' | 'dark'): [string, string][] {
  const th = t[theme];
  const sb = th.sb;
  const all: [string, string][] = [
    ['--card', step(th.card)],
    ['--popover', step(th.popover)],
    ['--sidebar-accent', mixAccent(sb.selectedTint, step(sb.selected))],
  ];
  all.push(['--sidebar-hover', sb.hover ? step(sb.hover) : 'var(--sidebar-accent)']);
  if (th.accentTint) all.push(['--accent', mixAccent(th.accentTint, step(SHIPPED_ACCENT[theme]))]);
  if (th.accent) {
    const a = oklch(th.accent);
    const fg = onAccent(th.accent);
    all.push(
      ['--primary', a],
      // (Text in the accent: the tuned colour itself, not the default accent's darker text shade)
      ['--primary-text', a],
      ['--primary-foreground', fg],
      ['--sidebar-primary', a],
      ['--sidebar-primary-foreground', fg],
    );
    if (t.ringFollows) all.push(['--ring', a], ['--sidebar-ring', a]);
  }
  const shipped = defaults()[theme];
  const was = new Map<string, string>([
    ['--card', step(shipped.card)],
    ['--popover', step(shipped.popover)],
    ['--sidebar-accent', step(shipped.sb.selected)],
    ['--sidebar-hover', shipped.sb.hover ? step(shipped.sb.hover) : 'var(--sidebar-accent)'],
  ]);
  return all.filter(([k, v]) => was.get(k) !== v);
}

/** The desktop sidebar island, and the phone's sidebar drawer */
const SIDEBAR = "[data-slot='sidebar-container'][data-probe='sidebar']";
const DRAWER = "[data-slot='sidebar'][data-mobile]";

/**
 * The new rules the tuner writes (nothing in the app's CSS has them yet): the sidebar's surface,
 * text, edge and spacing, the list pane's background and its room from the sidebar, the accent's
 * text colour, the floating shadow. Under `root` (an html selector with [data-islands]); `imp`
 * makes the live ones beat islands.css's own !important.
 */
function lookCss(t: Tune, root: string, imp = ''): string[] {
  const out: string[] = [];
  const rule = (sel: string, d: [string, string | number][]) =>
    d.length && out.push(`${sel} {\n${d.map(([k, v]) => `  ${k}: ${v}${imp};`).join('\n')}\n}`);
  const desk = (theme: 'light' | 'dark' | null) =>
    `${root}${theme === 'light' ? ':not(.dark)' : theme === 'dark' ? '.dark' : ''}:not([data-glass-phone])`;
  for (const theme of ['light', 'dark'] as const) {
    const th = t[theme];
    const sb = th.sb;
    const sel = theme === 'light' ? `${root}:not(.dark)` : `${root}.dark`;
    if (sb.surface) {
      rule(`${desk(theme)} ${SIDEBAR}`, [
        ['--island-base', step(sb.surface)],
        [
          '--island-bg',
          'color-mix(in oklab, var(--island-base) var(--island-tint), var(--background))',
        ],
      ]);
      rule(`${sel} ${DRAWER}`, [['--sidebar', step(sb.surface)]]);
    }
    const ink: [string, string][] = [];
    if (sb.text)
      for (const k of ['--sidebar-foreground', '--sidebar-accent-foreground', '--foreground'])
        ink.push([k, oklch(sb.text)]);
    if (sb.muted) ink.push(['--muted-foreground', oklch(sb.muted)]);
    rule(`${sel} :is(${SIDEBAR}, ${DRAWER})`, ink);
    if (th.pane) {
      // (Its own base colour, so what's drawn in the page's colour inside it, sticky headings and
      // the header, follows)
      const bg = `oklch(from ${oklch(th.page)} ${offset('l', th.pane.l)} ${offset('c', th.pane.c)} h)`;
      rule(`${desk(theme)} [data-list-pane]`, [
        ['--background', bg],
        ['background', 'var(--background)'],
        ['border-radius', 'var(--island-r)'],
      ]);
    }
  }
  const edge = t.sidebarEdge;
  if (edge !== 'shipped') {
    const line = (th: ThemeTune) =>
      `inset 0 0 0 1px color-mix(in oklab, var(--foreground) ${num(th.sb.line)}%, transparent)`;
    for (const theme of ['light', 'dark'] as const) {
      const sh = [
        edge === 'outline' || edge === 'both' ? line(t[theme]) : '',
        edge === 'shadow' || edge === 'both' ? 'var(--island-shadow)' : '',
      ].filter(Boolean);
      rule(`${desk(theme)} ${SIDEBAR}::before`, [['box-shadow', sh.join(', ') || 'none']]);
    }
  }
  const sp = t.sidebarSpace;
  const d = SHIPPED_SPACE;
  const at = `${desk(null)} ${SIDEBAR}`;
  const pick = (pairs: [string, keyof SidebarSpace][]) =>
    pairs.filter(([, k]) => sp[k] !== d[k]).map(([p, k]): [string, string] => [p, px(sp[k])]);
  rule(
    `${at} [data-testid='sidebar-head']`,
    pick([
      ['padding-inline', 'x'],
      ['padding-top', 'top'],
    ]),
  );
  rule(`${at} [data-slot='sidebar-group']`, pick([['padding-inline', 'x']]));
  rule(
    `${at} [data-slot='sidebar-group']:not([data-testid='sidebar-new-row'])`,
    pick([['padding-block', 'groupY']]),
  );
  rule(`${at} [data-testid='sidebar-new-row']`, pick([['padding-bottom', 'bottom']]));
  rule(`${at} [data-sidebar-gap]`, pick([['height', 'blockGap']]));
  rule(
    `${at} [data-sidebar='menu-button']:not([data-size='sm'], [data-size='lg'])`,
    pick([
      ['height', 'rowH'],
      ['padding-inline', 'rowX'],
    ]),
  );
  rule(`${at} [data-slot='sidebar-menu']`, pick([['gap', 'rowGap']]));
  rule(`${at} [data-testid='tools'] [data-tool-link]`, pick([['height', 'toolH']]));
  rule(
    root,
    [
      ['--islands-gap', t.listGap, 24],
      ['--islands-roomy-gap', t.listRoomy, 48],
    ]
      .filter(([, v, d]) => v !== d)
      .map(([k, v]): [string, string] => [k as string, px(v as number)]),
  );
  if (t.ink === 'navy') {
    const fg = (c: string): [string, string][] =>
      [
        '--foreground',
        '--card-foreground',
        '--popover-foreground',
        '--sidebar-foreground',
        '--accent-foreground',
        '--sidebar-accent-foreground',
      ].map((k) => [k, c]);
    rule(`${root}:not(.dark)`, [...fg('#1f2e5b'), ['--muted-foreground', '#6b7083']]);
    rule(`${root}.dark`, [...fg('#f5f5f7'), ['--muted-foreground', '#a1a1aa']]);
  }
  if (t.floatFollows) {
    const shadows = (th: ThemeTune) =>
      th.shadows.length ? th.shadows.map((s) => shadow(s)).join(', ') : 'none';
    rule(`${root}:not(.dark)`, [['--glass-float', shadows(t.light)]]);
    rule(`${root}.dark`, [['--glass-float', shadows(t.dark)]]);
  }
  return out;
}

/** Paths of what differs from the defaults, e.g. `light.greyL`, `dark.shadows` */
export function changed(t: Tune): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) {
      for (const k of Object.keys(b)) {
        walk(
          (a as Record<string, unknown>)[k],
          (b as Record<string, unknown>)[k],
          path ? `${path}.${k}` : k,
        );
      }
    } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(path);
  };
  walk(t, defaults(), '');
  return out;
}

/** Every rule the tuner's values write, in the files that hold them, as they write them */
function rules(t: Tune): { file: string; selector: string; decls: [string, string][] }[] {
  const edge = rgb('#000000', t.phonePill.edge);
  return [
    {
      file: 'layout.css',
      selector: ':root',
      decls: [['--background', pageColour(t.light.page)], ...colourTokens(t, 'light')],
    },
    {
      file: 'layout.css',
      selector: '.dark',
      decls: [['--background', pageColour(t.dark.page)], ...colourTokens(t, 'dark')],
    },
    {
      file: 'islands.css',
      selector: 'html[data-islands]',
      decls: [
        ...themeTokens(t.light),
        ...sharedTokens(t),
        ['--island-dur', `${num(t.duration)}ms`],
      ],
    },
    { file: 'islands.css', selector: 'html.dark[data-islands]', decls: themeTokens(t.dark) },
    {
      file: 'islands.css',
      selector: "html[data-islands] [data-testid='task-sheet']",
      decls: [['--sheet-scrim', num(t.dark.sheetScrim)]],
    },
    {
      file: 'islands.css',
      selector: "html[data-islands][data-glass]:not(.dark) [data-testid='task-sheet']",
      decls: [['--sheet-scrim', num(t.light.sheetScrim)]],
    },
    {
      file: 'islands.css',
      selector: `html[data-islands][data-glass-phone]:not(.dark)\n  ${PHONE_PILLS}`,
      decls: [['--island-rim', `inset 0 1px 0 ${edge}`]],
    },
    {
      file: 'islands.css',
      selector: `html[data-islands][data-glass-phone]:not(.dark)\n  ${PILL_EDGE}`,
      decls: [['background', `linear-gradient(to bottom, ${edge}, transparent 50%) !important`]],
    },
  ];
}

/**
 * What "Copy values" gives: only the declarations that differ from what ships, in the rules and
 * files that hold them, as those files write them
 */
export function copyBlock(t: Tune): string {
  const diff = changed(t);
  const shipped = rules(defaults());
  const out = [
    `/* islands tuner (fqSwRzrC): ${diff.length ? `changed ${diff.join(', ')}` : 'nothing changed'} */`,
  ];
  let file = '';
  for (const [i, rule] of rules(t).entries()) {
    const was = new Map(shipped[i]!.decls);
    const decls = rule.decls.filter(([k, v]) => was.get(k) !== v);
    if (!decls.length) continue;
    if (rule.file !== file) out.push(`/* ${(file = rule.file)} */`);
    out.push(`${rule.selector} {\n${decls.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`);
  }
  if (t.sidebarMin !== SIDEBAR_MIN)
    out.push(`/* lib/sidebar-width.ts */\nexport const SIDEBAR_MIN = ${t.sidebarMin};`);
  const look = lookCss(t, 'html[data-islands]');
  if (look.length)
    out.push('/* sidebar, list pane, ink, floating shadow (new rules: islands.css) */', ...look);
  return out.join('\n');
}

export const FLAG = 'ensydo:islands-tune';
/** (-2: only what was changed is saved, so new defaults reach the rest; the first version saved
   every value. -3: the accent is oklch, no longer #rrggbb) */
const VALUES = 'ensydo:islands-tune-values-3';

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** `saved` over `base`, key by key: only keys `base` has, arrays and other values whole */
function merge<T>(base: T, saved: unknown): T {
  if (!isObject(base) || !isObject(saved)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(base)) {
    if (!(k in saved)) continue;
    const b = base[k];
    const v = saved[k];
    if (isObject(b)) out[k] = merge(b, v);
    else if (
      Array.isArray(b) ? Array.isArray(v) : v === null || b === null || typeof v === typeof b
    )
      out[k] = v;
  }
  return out as T;
}

/** Saved values over the defaults (anything missing or broken falls back to the default) */
export function load(storage: Pick<Storage, 'getItem'> = localStorage): Tune {
  try {
    return merge(defaults(), JSON.parse(storage.getItem(VALUES) ?? 'null'));
  } catch {
    return defaults();
  }
}

/** Only what differs from the defaults, so a new default reaches whatever wasn't tuned */
export function sparse(t: Tune): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const path of changed(t)) {
    const keys = path.split('.');
    const last = keys.pop()!;
    let at = out;
    for (const k of keys) at = (at[k] ??= {}) as Record<string, unknown>;
    at[last] = get(t, path);
  }
  return out;
}

export function save(t: Tune, storage: Pick<Storage, 'setItem'> = localStorage) {
  storage.setItem(VALUES, JSON.stringify(sparse(t)));
}

/** Read a value at a dotted path (`light.shadows.2.blur`) */
export function get(t: Tune, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], t);
}

/** Write a value at a dotted path, in place */
export function set(t: Tune, path: string, value: unknown) {
  const keys = path.split('.');
  const last = keys.pop()!;
  const parent = keys.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], t);
  (parent as Record<string, unknown>)[last] = value;
}
