/**
 * Colours of lists, tags, habits, calendars and profiles. A colour is a hue and a strength, never
 * a fixed RGB: each theme draws every hue with its own tones (lib/tints.ts → routes/tints.css), as
 * vivid as the hue gets and still readable in both (tints.test.ts checks every hue).
 *
 * Stored as a name of the palette (`blue`) or a custom hue (`hue:200`, `hue:200:soft`). Hues
 * come in steps of 5, the classes layout.css generates (`tint-h-0` … `tint-h-355`).
 */

export type Strength = 'vivid' | 'soft' | 'gray';
export interface Tint {
  hue: number;
  strength: Strength;
}

/**
 * The named colours, the picker's swatches, in the picker's order. Red … pink and gray are the
 * hues of the Tailwind colours they once were; the rest came with the vivid palette (JVRg4q4X).
 * Names are what's stored, so a name keeps its hue and strength for good.
 */
export const PALETTE: readonly { name: string; hue: number; strength: Strength }[] = [
  { name: 'red', hue: 25, strength: 'vivid' },
  { name: 'orange', hue: 50, strength: 'vivid' },
  { name: 'amber', hue: 75, strength: 'vivid' },
  { name: 'yellow', hue: 100, strength: 'vivid' },
  { name: 'lime', hue: 125, strength: 'vivid' },
  { name: 'green', hue: 145, strength: 'vivid' },
  { name: 'emerald', hue: 165, strength: 'vivid' },
  { name: 'teal', hue: 185, strength: 'vivid' },
  { name: 'cyan', hue: 210, strength: 'vivid' },
  { name: 'sky', hue: 235, strength: 'vivid' },
  { name: 'blue', hue: 255, strength: 'vivid' },
  { name: 'indigo', hue: 275, strength: 'vivid' },
  { name: 'violet', hue: 290, strength: 'vivid' },
  { name: 'purple', hue: 305, strength: 'vivid' },
  { name: 'magenta', hue: 330, strength: 'vivid' },
  { name: 'pink', hue: 350, strength: 'vivid' },
  { name: 'rose', hue: 5, strength: 'vivid' },
  { name: 'sand', hue: 75, strength: 'soft' },
  { name: 'sage', hue: 145, strength: 'soft' },
  { name: 'slate', hue: 235, strength: 'soft' },
  { name: 'mauve', hue: 320, strength: 'soft' },
  { name: 'gray', hue: 285, strength: 'gray' },
];

export const HUE_STEP = 5;
const snap = (hue: number) => {
  const h = Math.round(hue / HUE_STEP) * HUE_STEP;
  return ((h % 360) + 360) % 360;
};

/**
 * A new list's, area's or habit's colour (7JWccrgq): one of the palette's, at random, preferring
 * a hue none of `used` has yet (a custom hue counts, and a soft colour shares its vivid twin's hue),
 * else one used the fewest times. Not gray: it reads as no colour.
 */
export function freshColor(
  used: Iterable<string | null | undefined>,
  random: () => number = Math.random,
): string {
  const byHue = new Map<number, number>();
  for (const c of used) {
    const t = parseColor(c);
    if (t && t.strength !== 'gray') byHue.set(t.hue, (byHue.get(t.hue) ?? 0) + 1);
  }
  const named = PALETTE.filter((c) => c.strength !== 'gray');
  const uses = (c: (typeof named)[number]) => byHue.get(c.hue) ?? 0;
  const fewest = Math.min(...named.map(uses));
  const pick = named.filter((c) => uses(c) === fewest);
  return pick[Math.min(pick.length - 1, Math.floor(random() * pick.length))]!.name;
}

/** A custom colour as stored */
export const customColor = (hue: number, soft = false) => `hue:${snap(hue)}${soft ? ':soft' : ''}`;

/** Whether a stored colour is a custom hue rather than a name of the palette */
export const isCustomColor = (color: string | null | undefined) => !!color?.startsWith('hue:');

/** What a stored colour draws as, or null for none (or one this version doesn't know) */
export function parseColor(color: string | null | undefined): Tint | null {
  if (!color) return null;
  const named = PALETTE.find((c) => c.name === color);
  if (named) return { hue: named.hue, strength: named.strength };
  const m = /^hue:(\d{1,3})(:soft)?$/.exec(color);
  if (!m) return null;
  return { hue: snap(Number(m[1])), strength: m[2] ? 'soft' : 'vivid' };
}

/** The classes that set a colour's hue and strength for `text-tint`, `bg-tint`, … inside it */
function tintVars(color: string | null | undefined): string {
  const t = parseColor(color);
  return t ? `tint-h-${t.hue} tint-${t.strength}` : '';
}

/** Only the classes that set its hue and strength (for a `var(--color-tint)` further in); '' without one */
export const colorVars = tintVars;

const withTint = (color: string | null | undefined, classes: string) => {
  const vars = tintVars(color);
  return vars && `${classes} ${vars}`;
};

/** An icon or text in the colour; '' without one */
export const colorText = (color: string | null | undefined) => withTint(color, 'text-tint');
/** A list's headings (its sections' names): in its icon's tone, also where text takes the darker
 * ink (yellows on white; the user's wish, b35QUZiP). '' without one */
export const colorHeading = (color: string | null | undefined) =>
  withTint(color, 'text-tint tint-mark');
/**
 * A dot, bar or filled swatch in the colour (on it `text-tint-on` for icons and checks,
 * `text-tint-on-text` for letters and numbers); '' without one
 */
export const colorBg = (color: string | null | undefined) => withTint(color, 'bg-tint');
/** A tag chip's colours: its colour's, or muted without one. */
export const chipClass = (color: string | null | undefined) =>
  withTint(color, 'bg-tint/18 dark:bg-tint/22 text-tint-chip') || 'bg-muted text-muted-foreground';

/** A strong fill in the colour with text that reads 4.5:1 on it (the calendar's events and
 *  tasks); a neutral grey one without a colour */
export const solidClass = (color: string | null | undefined) =>
  withTint(color, 'bg-tint-solid text-tint-on-solid') || 'bg-neutral-solid text-white';

/** Chroma per strength; layout.css's `tint-vivid`, `tint-soft`, `tint-gray` */
export const STRENGTH: Record<Strength, number> = { vivid: 1, soft: 0.45, gray: 0.08 };

/**
 * A CSS colour for a hue as the current theme draws it, for gradients (the picker's hue slider).
 * `hue` is a multiple of HUE_STEP; each has its own lightness and chroma (tints.css).
 */
export const tintCss = (hue: number, strength: Strength = 'vivid') =>
  `oklch(var(--tint-l-${hue}) calc(var(--tint-c-${hue}) * ${STRENGTH[strength]}) ${hue})`;

/**
 * A tag's colour until one is picked: the same for a name everywhere (a hash of its key), never
 * gray, so tags tell apart at a glance.
 */
export function autoTagColor(key: string): string {
  let h = 0;
  for (const ch of key) h = (Math.imul(h, 31) + ch.codePointAt(0)!) | 0;
  return AUTO[Math.abs(h) % AUTO.length]!;
}

/**
 * Someone's colour until they pick one (people and agents alike): the same for an account on every
 * device, from its ID, else the email (an invitation), as tags get theirs (
 * not the brand colour for everyone).
 */
export const autoPersonColor = (key: string) => autoTagColor(`person:${key}`);

/** The colours tags got automatically before the palette grew, so none of them changed */
const AUTO = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'];
