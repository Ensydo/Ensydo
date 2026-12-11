/**
 * The tones every hue is drawn with (lib/colors.ts), per theme: each hue near the lightness where
 * it is most colourful (yellow and green light, blue and purple deep), at all the chroma the
 * screen shows there, like Apple's system colours (approach B of the colour lab, JVRg4q4X).
 *
 * The numbers are computed here and written to `routes/tints.css` by `pnpm tints`
 * (scripts/tints.ts); tints.test.ts fails when the file is out of date.
 */

import { brand } from './brand.ts';

export type Theme = 'light' | 'dark';
export type Gamut = 'srgb' | 'p3';
type Lch = [number, number, number];

/** OKLCH lightness and chroma (the hue is the colour's) */
export interface Tone {
  l: number;
  c: number;
}

/** What a hue draws as in a theme */
export interface HueTones {
  /** Dots, bars, icons, section names, filled swatches (`--color-tint`) */
  fill: Tone;
  /** Text on a chip, and text in a fill too faint to read on white (`--color-tint-chip`) */
  ink: Tone;
  /** Marks on the fill: icons, checks (`--color-tint-on`): white or near black, from 2:1 */
  on: 'white' | 'dark';
  /** Text on the fill: letters, numbers (`--color-tint-on-text`): the same, from 3:1 */
  onText: 'white' | 'dark';
  /** A strong fill for text to sit on (the calendar's events, `--color-tint-solid`): the fill,
   *  deepened until its text reads SOLID_NEED */
  solid: Tone;
  /** Text on the solid (`--color-tint-on-solid`) */
  onSolid: 'white' | 'dark';
}

// --- Colour maths: OKLCH → linear sRGB / Display P3, gamut, WCAG contrast -----------------------

function toLinearSrgb([l, c, h]: Lch): Lch {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

/** Linear sRGB → linear Display P3 */
function toLinearP3([r, g, b]: Lch): Lch {
  return [
    0.8224621 * r + 0.177538 * g,
    0.0331941 * r + 0.9668058 * g,
    0.0170827 * r + 0.0723974 * g + 0.9105199 * b,
  ];
}

const fits = (lch: Lch, gamut: Gamut) => {
  const rgb = gamut === 'p3' ? toLinearP3(toLinearSrgb(lch)) : toLinearSrgb(lch);
  return rgb.every((v) => v >= -0.0001 && v <= 1.0001);
};

/** The most chroma a hue has at a lightness and still fits the gamut */
export function maxChroma(l: number, h: number, gamut: Gamut = 'srgb'): number {
  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits([l, mid, h], gamut)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The lightness at which a hue holds the most chroma (its cusp) */
function cusp(h: number, gamut: Gamut): number {
  let best = 0.5;
  let most = 0;
  for (let l = 0.3; l <= 0.97; l += 0.01) {
    const c = maxChroma(l, h, gamut);
    if (c > most) [most, best] = [c, l];
  }
  return best;
}

/** WCAG relative luminance, sRGB (chroma lowered until it fits, as a browser maps it) */
function luminance([l, c, h]: Lch): number {
  const rgb = toLinearSrgb([l, Math.min(c, maxChroma(l, h)), h]);
  const [r, g, b] = rgb.map((v) => Math.min(1, Math.max(0, v))) as Lch;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Lch, b: Lch): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** The list pane's ground (layout.css `--background`) */
export const GROUND: Record<Theme, Lch> = { light: [1, 0, 0], dark: [0.215, 0.006, 286] };
export const WHITE: Lch = [1, 0, 0];
export const DARK: Lch = [0.2, 0.01, 286];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * White on a fill once it reaches `need` (or does better than near black). Marks take white from
 * 2:1, text from 3:1 (white on teal; glyph-contrast comparison page). Each
 * theme decides on its own fill, so a colour can take white in light and near black in dark.
 */
export const MARK_NEED = 2;
export const TEXT_NEED = 3;
const onFill = (fill: Tone, h: number, need: number): 'white' | 'dark' =>
  contrast(WHITE, [fill.l, fill.c, h]) >= Math.min(need, contrast(DARK, [fill.l, fill.c, h]))
    ? 'white'
    : 'dark';

/** The most chroma at `l`, times `share`, at most `cap` */
const full = (l: number, h: number, gamut: Gamut, share = 0.97, cap = 0.33): Tone => ({
  l,
  c: round(Math.min(cap, maxChroma(l, h, gamut) * share)),
});

/** How strong a chip's ground is (`bg-tint/18`, dark `bg-tint/22`; colors.ts chipClass) */
export const CHIP_BG: Record<Theme, number> = { light: 0.18, dark: 0.22 };

/** The darkest/lightest ink that still reads 4.5:1 on its chip, as vivid as that allows */
function readableInk(h: number, theme: Theme, gamut: Gamut): Tone {
  // The chip's ground: the pane, with a margin for the colour tinting it.
  const need = 4.5 + CHIP_BG[theme] * 6;
  const steps =
    theme === 'light'
      ? [0.6, 0.58, 0.56, 0.54, 0.52, 0.5, 0.48, 0.46, 0.44, 0.42, 0.4]
      : [0.78, 0.8, 0.82, 0.84, 0.86, 0.88, 0.9];
  for (const l of steps) {
    const ink = full(l, h, gamut, 0.95, theme === 'light' ? 0.3 : 0.18);
    if (contrast([ink.l, ink.c, h], GROUND[theme]) >= need) return ink;
  }
  return full(steps.at(-1)!, h, gamut, 0.95);
}

/** How much of a yellow a hue is: 1 around 100, falling off to 0 at 50 and 150 */
function yellowness(h: number): number {
  const d = Math.abs(((h - 100 + 540) % 360) - 180);
  return d >= 50 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / 50);
}

/**
 * The lightest a fill may be: yellows (amber to lime) go up to where they look yellow ("Sunny"),
 * the rest stop short, so they stay deep enough to read.
 */
const LIGHTEST: Record<Theme, { rest: number; yellow: number }> = {
  light: { rest: 0.7, yellow: 0.9 },
  dark: { rest: 0.8, yellow: 0.92 },
};

/** Below this contrast against the light pane, a fill is too faint for text */
export const FAINT = 2;

/** Text on a solid fill: WCAG AA for small text (a calendar event's title) */
export const SOLID_NEED = 4.5;
/** How much of the most chroma a solid has (user 2026-12-03: "a biiit less vibrant") */
export const SOLID_CHROMA = 0.8;
/** How much deeper than its fill a solid may get for white text; past that it takes near black
 *  (dark: more, so greens stay deep on the dark page rather than glare) */
export const SOLID_DEEPEN: Record<Theme, number> = { light: 0.2, dark: 0.27 };
/**
 * The fill with text that reads SOLID_NEED on it: white on the fill made deeper until white does,
 * or near black on a light fill that would have to get too dark for white (yellows).
 */
function solidTone(
  fill: Tone,
  h: number,
  theme: Theme,
  gamut: Gamut,
): { solid: Tone; onSolid: 'white' | 'dark' } {
  // A step calmer than the fill: whole blocks of the most colour the screen has were loud
  const at = (l: number): Tone => ({
    l,
    c: round(full(l, h, gamut).c * SOLID_CHROMA),
  });
  const start = at(fill.l);
  let solid = start;
  while (
    contrast(WHITE, [solid.l, solid.c, h]) < SOLID_NEED &&
    solid.l > fill.l - SOLID_DEEPEN[theme]
  )
    solid = at(round(solid.l - 0.01));
  if (contrast(WHITE, [solid.l, solid.c, h]) >= SOLID_NEED) return { solid, onSolid: 'white' };
  solid = start;
  while (contrast(DARK, [solid.l, solid.c, h]) < SOLID_NEED && solid.l < 0.95)
    solid = at(round(solid.l + 0.01));
  return { solid, onSolid: 'dark' };
}

/** What a hue draws as in a theme */
export function tones(h: number, theme: Theme, gamut: Gamut = 'srgb'): HueTones {
  const { rest, yellow } = LIGHTEST[theme];
  const hi = rest + (yellow - rest) * yellowness(h);
  const l = clamp(cusp(h, gamut), theme === 'light' ? 0.52 : 0.64, hi);
  const fill = full(round(l), h, gamut);
  return {
    fill,
    ink: readableInk(h, theme, gamut),
    on: onFill(fill, h, MARK_NEED),
    onText: onFill(fill, h, TEXT_NEED),
    ...solidTone(fill, h, theme, gamut),
  };
}

/** An OKLCH colour as "#rrggbb" in sRGB, its chroma lowered until it fits */
export function lchHex([l, c, h]: Lch): string {
  const rgb = toLinearSrgb([l, Math.min(c, maxChroma(l, h)), h]);
  const encode = (v: number) => {
    const x = Math.min(1, Math.max(0, v));
    const s = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(s * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${rgb.map(encode).join('')}`;
}

const inks = new Map<string, string>();
/**
 * A hue's ink (its readable text tone) as "#rrggbb", for what native code draws: an Android
 * notification's accent, which must read on the light and the dark shade (yS5JGtyB).
 */
export function inkHex(h: number, theme: Theme, share = 1): string {
  const key = `${h} ${theme} ${share}`;
  let hex = inks.get(key);
  if (!hex) {
    const ink = readableInk(h, theme, 'srgb');
    inks.set(key, (hex = lchHex([ink.l, ink.c * share, h])));
  }
  return hex;
}

/** The hues the app has classes for (`tint-h-*`) */
export const HUES = Array.from({ length: 72 }, (_, i) => i * 5);

/** The accents (lib/appearance.ts) and their hues */
export const ACCENT_HUES = { blue: 262, green: 163, orange: 41, rose: 17, violet: 293 } as const;

/**
 * Ensydo's own accent, the default: the brand (lib/brand.ts) as it is, white labels on its solid,
 * a darker shade for text in the accent (`text-primary-text`), and its own hover.
 */
export const BRAND_ACCENT = { light: brand('light'), dark: brand('dark') } as const;

/** White button text on a dark theme's primary: WCAG AA for text (sign-in review) */
export const BUTTON_NEED = 4.5;

/**
 * An accent's primary colour: its hue at a lightness white reads on (light), bright (dark). A
 * dark fill that takes white text is darkened until the text reads 4.5:1 (a button's label, not
 * a tag's dot: 3.35:1 for blue was too faint); its focus ring keeps the bright tone.
 */
export function accentTone(hue: number, theme: Theme) {
  const bright = full(theme === 'light' ? 0.56 : clamp(cusp(hue, 'srgb'), 0.64, 0.8), hue, 'srgb');
  const on = onFill(bright, hue, TEXT_NEED);
  let fill = bright;
  if (theme === 'dark' && on === 'white')
    while (contrast(WHITE, [fill.l, fill.c, hue]) < BUTTON_NEED && fill.l > 0.4)
      fill = full(round(fill.l - 0.01), hue, 'srgb');
  // (Its foreground is a button's text.)
  return { fill, on, ring: bright };
}

// --- The stylesheet ----------------------------------------------------------------------------

const oklch = (t: Tone, h: number) => `oklch(${round(t.l)} ${round(t.c)} ${h})`;
const ON = { white: 'oklch(0.99 0 0)', dark: 'oklch(0.2 0.01 286)' };

/** Every hue's numbers for a theme, as variables on the root (`--tint-l-<hue>`, …) */
function rootVars(theme: Theme, gamut: Gamut, withOn: boolean): string {
  return HUES.map((h) => {
    const t = tones(h, theme, gamut);
    let v = `--tint-l-${h}:${t.fill.l};--tint-c-${h}:${t.fill.c};`;
    v += `--tint-chip-l-${h}:${t.ink.l};--tint-chip-c-${h}:${t.ink.c};`;
    if (withOn && t.on === 'dark') v += `--tint-on-${h}:${ON.dark};`;
    if (withOn && t.onText === 'dark') v += `--tint-on-text-${h}:${ON.dark};`;
    if (withOn) v += `--tint-solid-l-${h}:${t.solid.l};--tint-solid-c-${h}:${t.solid.c};`;
    if (withOn && t.onSolid === 'dark') v += `--tint-on-solid-${h}:${ON.dark};`;
    return v;
  }).join('\n  ');
}

/** routes/tints.css */
export function tintsCss(): string {
  const out = [
    '/* Generated by `pnpm tints` from src/lib/tints.ts: do not edit. */',
    '',
    '/* Every hue’s tones per theme; a `tint-h-<hue>` class picks its own (layout.css). */',
    `:root {\n  ${rootVars('light', 'srgb', true)}\n}`,
    `.dark {\n  ${rootVars('dark', 'srgb', true)}\n}`,
    '/* Screens that show Display P3 (most phones, Macs) get its wider chroma */',
    '@media (color-gamut: p3) {',
    `  :root {\n  ${rootVars('light', 'p3', false)}\n  }`,
    `  .dark {\n  ${rootVars('dark', 'p3', false)}\n  }`,
    '}',
    '',
    HUES.map(
      (h) =>
        `.tint-h-${h} { --tint-l: var(--tint-l-${h}); --tint-c: var(--tint-c-${h}); ` +
        `--tint-chip-l: var(--tint-chip-l-${h}); --tint-chip-c: var(--tint-chip-c-${h}); ` +
        `--tint-on: var(--tint-on-${h}, ${ON.white}); ` +
        `--tint-on-text: var(--tint-on-text-${h}, ${ON.white}); ` +
        `--tint-solid-l: var(--tint-solid-l-${h}); --tint-solid-c: var(--tint-solid-c-${h}); ` +
        `--tint-on-solid: var(--tint-on-solid-${h}, ${ON.white}); }`,
    ).join('\n'),
    '',
    '/* Yellows are too faint on white for text: there text takes the ink tone (icons, dots and',
    '   checks stay bright), and filled marks get a thin rim of it. */',
  ];
  const faint: number[] = [];
  for (const h of HUES) {
    const t = tones(h, 'light');
    if (contrast([t.fill.l, t.fill.c, h], GROUND.light) >= FAINT) continue;
    faint.push(h);
    const ink = `${round(t.ink.l)} calc(${round(t.ink.c)} * var(--tint-s, 1)) ${h}`;
    out.push(
      `html:not(.dark) .tint-h-${h}.text-tint:not(svg, .tint-mark) { color: oklch(${ink}); }`,
      `html:not(.dark) .tint-h-${h}.bg-tint { outline: 1px solid oklch(${ink} / 0.4); outline-offset: -1px; }`,
    );
  }
  out.push(
    '',
    "/* Marks drawn in currentColor that aren't text (a habit's check, its done days, pies): the",
    '   bright fill like the icons, also inside text that took the ink (`tint-mark`). */',
    `html:not(.dark) :is(${faint.map((h) => `.tint-h-${h}`).join(', ')}).text-tint .tint-mark {`,
    '  color: oklch(var(--tint-l) calc(var(--tint-c) * var(--tint-s, 1)) var(--tint-h, 0));',
    '}',
  );
  out.push('', '/* Accent colours (src/lib/appearance.ts): the primary colour, light and dark */');
  for (const theme of ['light', 'dark'] as const)
    for (const [name, hue] of Object.entries(ACCENT_HUES)) {
      const { fill, on, ring } = accentTone(hue, theme);
      const css = oklch(fill, hue);
      // On <html>, and on Settings' swatch of each accent. `:root` outranks layout.css's
      // neutral `:root { --primary }`, which comes later and would win a tie.
      const at = `[data-accent='${name}']`;
      const sel = theme === 'dark' ? `.dark${at}, .dark ${at}` : `:root${at}, ${at}`;
      // Text in the accent keeps the bright tone: only the fill under white text is darker. (No
      // --ring: the focus ring is the state ink in every accent, kit.css.)
      const bright = oklch(ring, hue);
      out.push(
        `${sel} { --primary: ${css}; --primary-text: ${bright}; --primary-foreground: ${ON[on]}; ` +
          `--sidebar-primary: ${css}; }`,
      );
    }
  for (const theme of ['light', 'dark'] as const) {
    const b = BRAND_ACCENT[theme];
    const at = `[data-accent='ensydo']`;
    const sel = theme === 'dark' ? `.dark${at}, .dark ${at}` : `:root${at}, ${at}`;
    out.push(
      `${sel} { --primary: ${b.solid}; --primary-hover: ${b.hover}; --primary-text: ${b.text}; ` +
        `--primary-foreground: ${b.on}; --sidebar-primary: ${b.solid}; ` +
        `--sidebar-primary-foreground: ${b.on}; }`,
    );
  }
  out.push(
    '',
    '/* The brand (src/lib/brand.ts), the same in every accent: the mark’s gradient (the phone’s +,',
    '   the sidebar’s New task, the first-sync spinner), what is drawn on it, and the gradient as a',
    "   label's colour on the page (Support Ensydo). */",
  );
  for (const theme of ['light', 'dark'] as const) {
    const b = brand(theme);
    out.push(
      `${theme === 'dark' ? '.dark' : ':root'} { --brand-from: ${b.from}; --brand-to: ${b.to}; ` +
        `--brand-solid: ${b.solid}; --brand-on: ${b.on}; --brand-gradient: ${b.gradient}; ` +
        `--brand-label: ${b.label}; --brand-label-from: ${b.labelFrom}; --brand-label-to: ${b.labelTo}; }`,
    );
  }
  return out.join('\n') + '\n';
}
