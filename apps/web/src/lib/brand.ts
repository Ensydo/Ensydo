/**
 * Ensydo's brand colours, defined once (dlAvQPPt;
 * the gradient is the app icon's).
 * Everything else derives from these: the Ensydo accent's primary colour, its hover and brand text
 * (lib/tints.ts writes them into routes/tints.css), the dark theme's versions, and the gradient of
 * the mark (the phone's +, the sidebar's New task, the first-sync spinner) as `--brand-from`,
 * `--brand-to` and `--brand-gradient`, and the gradient as a label's colour (`--brand-label`,
 * `--brand-label-from`, `--brand-label-to`: Support Ensydo). Change a value here and run `pnpm tints`; the website's
 * `--brand-*` (apps/site/src/styles/tokens.css) mirror them.
 */

/** The source: light theme */
export const BRAND = {
  /** The gradient's first colour, at the top left corner */
  from: '#0275e2',
  /** Its last colour, at the bottom right corner */
  to: '#14f5c6',
  /**
   * Corner to corner on any box, whatever its shape: the first colour in
   * the top left corner, the last in the bottom right. (A fixed 135deg meets the corners only on
   * squares.) SVG marks draw it with gradientUnits="objectBoundingBox", 0,0 → 1,1.
   */
  direction: 'to bottom right',
  /** The first colour holds this far, %, then blends into the last */
  fromStop: 10,
  /** Mixed in oklch, so the middle doesn't go grey or muddy */
  interp: 'oklch',
  /** The solid: primary buttons */
  solid: '#0275e2',
  /** Labels and icons on the solid and on the gradient */
  on: '#ffffff',
  /**
   * The gradient as a label's colour on the page (Support Ensydo): its two colours at these oklch
   * lightnesses, [first, last], so it reads on the page's white or dark grey
   */
  labelL: { light: [0.51, 0.62], dark: [0.74, 0.82] },
  /** Brand text (links, labels in the brand colour): the solid at this oklch lightness */
  textL: 0.52,
  /** The same on the dark theme's cards: the solid's hue and chroma at this lightness (4.5:1 on every dark background, A1) */
  textLDark: 0.7,
  /** A primary button under the pointer: the solid this much darker (oklch L), light / dark */
  hoverL: { light: -0.04, dark: -0.035 },
  /** The dark theme: the gradient's stops and the solid this much darker (oklch L) */
  darkShift: -0.05,
} as const;

export type Theme = 'light' | 'dark';

/** What one theme draws the brand with: 8-bit sRGB hex colours */
export interface BrandTheme {
  from: string;
  to: string;
  solid: string;
  hover: string;
  text: string;
  on: string;
  gradient: string;
  /** The gradient as a label's colour, left to right (text clipped to it) */
  label: string;
  /** Its two colours (an icon's SVG gradient) */
  labelFrom: string;
  labelTo: string;
}

// --- Colour maths: sRGB hex <-> oklch, chroma lowered to fit sRGB (as the brand lab does) --------

type Oklch = { l: number; c: number; h: number };
type Rgb = [number, number, number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function hexToOklch(hex: string): Oklch {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255)) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function linear({ l, c, h }: Oklch): Rgb {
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

const fits = (rgb: Rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

export function oklchToHex(p: Oklch): string {
  const l = Math.min(1, Math.max(0, p.l));
  let rgb = linear({ ...p, l });
  if (!fits(rgb)) {
    let [lo, hi] = [0, p.c];
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      if (fits(linear({ l, c: mid, h: p.h }))) lo = mid;
      else hi = mid;
    }
    rgb = linear({ l, c: lo, h: p.h });
  }
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** A colour this much lighter (or darker) in oklch L, same chroma and hue */
export const addL = (hex: string, d: number) => {
  const x = hexToOklch(hex);
  return oklchToHex({ ...x, l: x.l + d });
};
const setL = (hex: string, l: number) => oklchToHex({ ...hexToOklch(hex), l });

// --- The brand per theme ----------------------------------------------------------------------

export function gradientCss(from: string, to: string): string {
  return `linear-gradient(${BRAND.direction} in ${BRAND.interp}, ${from} ${BRAND.fromStop}%, ${to})`;
}

/** The brand as a theme draws it */
export function brand(theme: Theme): BrandTheme {
  const shift = (hex: string) => (theme === 'dark' ? addL(hex, BRAND.darkShift) : hex);
  const from = shift(BRAND.from);
  const to = shift(BRAND.to);
  const solid = shift(BRAND.solid);
  const [fromL, toL] = BRAND.labelL[theme];
  const labelFrom = setL(BRAND.from, fromL);
  const labelTo = setL(BRAND.to, toL);
  return {
    from,
    to,
    solid,
    hover: addL(solid, BRAND.hoverL[theme]),
    // Light: the solid darkened to read on the page. Dark: the light solid at a lightness that
    // reads on every dark background's cards (the dark solid is a step deeper, for white labels).
    // Both 4.5:1 or more on each background colour (A1).
    text: setL(BRAND.solid, theme === 'light' ? BRAND.textL : BRAND.textLDark),
    on: BRAND.on,
    gradient: gradientCss(from, to),
    label: `linear-gradient(to right in ${BRAND.interp}, ${labelFrom}, ${labelTo})`,
    labelFrom,
    labelTo,
  };
}
