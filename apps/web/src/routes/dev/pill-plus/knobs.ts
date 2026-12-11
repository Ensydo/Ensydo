/**
 * The Pill plus lab's sliders (/dev/pill-plus, qmIbds9u): each is a CSS variable MobileNav reads
 * in Pill plus mode, its default the fallback there, so an untouched lab shows the bar as built.
 */

export interface Knob {
  /** The CSS variable */
  name: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** The unit written into the variable ('' for a plain number) */
  unit: string;
  /** The unit shown beside the value, when it isn't the written one */
  shown?: string;
  /** What the top of the range means instead of a number ("fill") */
  top?: string;
  value: number;
}

export interface KnobGroup {
  title: string;
  knobs: Knob[];
}

export const GROUPS: KnobGroup[] = [
  {
    title: 'Pill',
    knobs: [
      {
        name: '--pill-side-h',
        label: 'Button height',
        min: 36,
        max: 84,
        step: 1,
        unit: 'px',
        value: 56,
      },
      {
        name: '--pill-pad',
        label: 'Padding top and bottom',
        min: 0,
        max: 14,
        step: 1,
        unit: 'px',
        value: 5,
      },
      {
        name: '--pp-pad-x',
        label: 'Padding at the ends',
        min: 0,
        max: 24,
        step: 1,
        unit: 'px',
        value: 5,
      },
      {
        name: '--pill-side-w',
        label: 'Button width (fill: the pill spans the screen)',
        min: 40,
        max: 100,
        step: 1,
        unit: 'px',
        top: 'fill',
        value: 100,
      },
      {
        name: '--pill-gap',
        label: 'Space between buttons (below 0: they overlap, icons closer)',
        min: -60,
        max: 16,
        step: 1,
        unit: 'px',
        value: -8,
      },
      {
        name: '--pp-edge',
        label: 'Space to the screen’s edges',
        min: 0,
        max: 32,
        step: 1,
        unit: 'px',
        value: 22,
      },
      {
        name: '--pill-bottom',
        label: 'Space to the bottom',
        min: 4,
        max: 56,
        step: 1,
        unit: 'px',
        value: 22,
      },
    ],
  },
  {
    title: 'Icons and names',
    knobs: [
      { name: '--pill-icon', label: 'Icon size', min: 16, max: 32, step: 1, unit: 'px', value: 26 },
      {
        name: '--pill-label',
        label: 'Name size',
        min: 8,
        max: 15,
        step: 0.5,
        unit: 'px',
        value: 11,
      },
      {
        name: '--pill-label-weight',
        label: 'Name weight',
        min: 400,
        max: 700,
        step: 100,
        unit: '',
        value: 500,
      },
      {
        name: '--pill-label-gap',
        label: 'Icon to name',
        min: 0,
        max: 10,
        step: 1,
        unit: 'px',
        value: 1,
      },
    ],
  },
  {
    title: '+ (always a circle)',
    knobs: [
      {
        name: '--pp-plus-size',
        label: 'Size',
        min: 32,
        max: 84,
        step: 1,
        unit: 'px',
        value: 60,
      },
      {
        name: '--pp-plus-gap',
        label: 'Space to the pill',
        min: 0,
        max: 28,
        step: 1,
        unit: 'px',
        value: 12,
      },
      {
        name: '--pill-fab-icon',
        label: 'Icon size',
        min: 16,
        max: 40,
        step: 1,
        unit: 'px',
        value: 30,
      },
      {
        name: '--pill-fab-stroke',
        label: 'Icon stroke',
        min: 1.5,
        max: 3.5,
        step: 0.25,
        unit: '',
        value: 2.5,
      },
    ],
  },
  {
    title: 'Shadow (the pill and + alike)',
    knobs: [
      {
        name: '--pp-sh-k',
        label: 'Strength',
        min: 0,
        max: 2.5,
        step: 0.1,
        unit: '',
        shown: '×',
        value: 0.8,
      },
      { name: '--pp-sh-y', label: 'Distance', min: 0, max: 24, step: 1, unit: 'px', value: 8 },
      {
        name: '--pp-sh-blur',
        label: 'Softness',
        min: 4,
        max: 48,
        step: 1,
        unit: 'px',
        value: 24,
      },
    ],
  },
  {
    title: '+’s shadow (1× and 0%: the pill’s)',
    knobs: [
      {
        name: '--pp-plus-sh',
        label: 'Strength',
        min: 0,
        max: 3,
        step: 0.1,
        unit: '',
        shown: '×',
        value: 3.5,
      },
      {
        name: '--pp-plus-sh-tint',
        label: 'Tint towards the brand colour',
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        value: 60,
      },
    ],
  },
  {
    title: 'Outline (the pill and + alike)',
    knobs: [
      {
        name: '--pp-outline',
        label: 'Hairline strength (0: none)',
        min: 0,
        max: 40,
        step: 1,
        unit: '%',
        value: 6,
      },
    ],
  },
  {
    title: 'Where you are',
    knobs: [
      {
        name: '--pp-inset',
        label: 'Inset from its button',
        min: 0,
        max: 10,
        step: 1,
        unit: 'px',
        value: 0,
      },
      {
        name: '--pp-tint',
        label: 'Strength (dark: twice)',
        min: 0,
        max: 40,
        step: 1,
        unit: '%',
        value: 5,
      },
      {
        name: '--pp-ring',
        label: 'Ring strength',
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        value: 0,
      },
      { name: '--pp-ring-w', label: 'Ring width', min: 0, max: 3, step: 0.5, unit: 'px', value: 0 },
      {
        name: '--pp-slide-ms',
        label: 'Slide time',
        min: 120,
        max: 800,
        step: 10,
        unit: '',
        shown: 'ms',
        value: 350,
      },
      {
        name: '--pp-stretch',
        label: 'Stretch on the way (0: none)',
        min: 0,
        max: 1,
        step: 0.05,
        unit: '',
        value: 0.55,
      },
    ],
  },
];

export const KNOBS: Knob[] = GROUPS.flatMap((g) => g.knobs);
export type Values = Record<string, number>;
export const DEFAULTS: Values = Object.fromEntries(KNOBS.map((k) => [k.name, k.value]));

/** A stored set, only the knobs that still exist, the rest default */
export function parse(raw: string): Values {
  const got = JSON.parse(raw) as Values;
  return Object.fromEntries(
    KNOBS.map((k) => [k.name, typeof got[k.name] === 'number' ? got[k.name]! : k.value]),
  );
}

/** A knob's value as shown */
export const shown = (k: Knob, v: number) =>
  k.top && v >= k.max ? k.top : `${v}${k.shown ?? k.unit}`;

/** The highlight's colours: the CSS colour behind `--pp-hl` */
export const COLOURS = {
  brand: { label: 'Brand', css: 'var(--brand-solid)' },
  grey: { label: 'Grey', css: 'var(--foreground)' },
  blue: { label: 'Blue', css: 'oklch(0.62 0.17 255)' },
} as const;
export type Colour = keyof typeof COLOURS;
export const isColour = (c: unknown): c is Colour => typeof c === 'string' && c in COLOURS;

/**
 * The +'s styles (the plus is the most important element: calm but
 * emphasized): its fill, icon colour, a ring inside its edge, one round it. Picking one also sets
 * the +'s shadow sliders (`values`), which stay free to tune after.
 */
export interface PlusStyle {
  label: string;
  desc: string;
  vars: Record<string, string>;
  values: Values;
}
const brandMix = (pc: number, base = 'var(--popover)') =>
  `color-mix(in oklab, var(--brand-solid) ${pc}%, ${base})`;
export const PLUS_STYLES = {
  solid: {
    label: 'Solid',
    desc: 'The brand colour, a white +; the pill’s shadow.',
    vars: {},
    values: { '--pp-plus-sh': 1, '--pp-plus-sh-tint': 0 },
  },
  glow: {
    label: 'Soft glow',
    desc: 'Solid, its shadow deeper and in its own colour: it floats a little higher than the pill.',
    vars: {},
    values: { '--pp-plus-sh': 2.5, '--pp-plus-sh-tint': 60 },
  },
  muted: {
    label: 'Muted',
    desc: 'The brand colour toned down towards grey: still the strongest thing on screen, less loud.',
    vars: { '--pp-plus-bg': brandMix(72, 'oklch(0.5 0 0)') },
    values: { '--pp-plus-sh': 1.4, '--pp-plus-sh-tint': 25 },
  },
  ink: {
    label: 'Ink',
    desc: 'The text’s colour (near black; near white in dark), the + in the page’s: calm, the most contrast.',
    vars: {
      '--pp-plus-bg': 'color-mix(in oklab, var(--foreground) 92%, var(--popover))',
      '--pp-plus-ink': 'var(--background)',
    },
    values: { '--pp-plus-sh': 1.5, '--pp-plus-sh-tint': 0 },
  },
  tinted: {
    label: 'Tinted',
    desc: 'The pill’s material washed with the brand, a brand + and a soft brand ring: the calmest.',
    vars: {
      '--pp-plus-bg': brandMix(16),
      '--pp-plus-ink': 'var(--brand-solid)',
      '--pp-plus-ring-w': '1.5px',
      '--pp-plus-ring': 'color-mix(in oklab, var(--brand-solid) 35%, transparent)',
    },
    values: { '--pp-plus-sh': 1, '--pp-plus-sh-tint': 30 },
  },
  ringed: {
    label: 'Ringed',
    desc: 'The pill’s white with a brand ring and a brand +: the same material as the pill, marked.',
    vars: {
      '--pp-plus-bg': 'var(--popover)',
      '--pp-plus-ink': 'var(--brand-solid)',
      '--pp-plus-ring-w': '2.5px',
      '--pp-plus-ring': 'var(--brand-solid)',
    },
    values: { '--pp-plus-sh': 1, '--pp-plus-sh-tint': 0 },
  },
  bold: {
    label: 'Bold',
    desc: 'The brand colour a shade deeper, its shadow deeper and in its own colour: solid, the first thing you see.',
    vars: { '--pp-plus-bg': 'color-mix(in oklab, var(--brand-solid) 86%, black)' },
    values: { '--pp-plus-sh': 2.4, '--pp-plus-sh-tint': 70 },
  },
  lifted: {
    label: 'Lifted',
    desc: 'Solid, a touch bigger than the pill is tall, on a long soft shadow in its colour: it sits above the bar.',
    vars: {},
    values: { '--pp-plus-sh': 2.8, '--pp-plus-sh-tint': 55, '--pp-plus-size': 70 },
  },
  target: {
    label: 'Target',
    desc: 'Solid inside a thin gap of the page’s colour and a full brand ring: marked out, still one colour.',
    vars: {
      '--pp-plus-outer': '0 0 0 2.5px var(--background), 0 0 0 4px var(--brand-solid)',
    },
    values: { '--pp-plus-sh': 1.4, '--pp-plus-sh-tint': 40 },
  },
  halo: {
    label: 'Halo',
    desc: 'Solid inside a thin gap of the page’s colour and a faint brand ring: set apart, not louder.',
    vars: {
      '--pp-plus-outer':
        '0 0 0 3px var(--background), 0 0 0 4.5px color-mix(in oklab, var(--brand-solid) 40%, transparent)',
    },
    values: { '--pp-plus-sh': 1.2, '--pp-plus-sh-tint': 40 },
  },
} satisfies Record<string, PlusStyle>;
export type PlusKey = keyof typeof PLUS_STYLES;
export const isPlusKey = (k: unknown): k is PlusKey => typeof k === 'string' && k in PLUS_STYLES;
/** Every style variable, so switching styles clears the last one's */
const PLUS_VARS = [
  '--pp-plus-bg',
  '--pp-plus-ink',
  '--pp-plus-ring-w',
  '--pp-plus-ring',
  '--pp-plus-outer',
];

/** The variables as CSS text (every knob, the highlight's colour, the +'s style; '' = unset) */
export function cssVars(
  v: Values,
  colour: Colour,
  plus: PlusKey = 'solid',
): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(
    KNOBS.map((k) => [k.name, `${v[k.name]}${k.unit}`]),
  );
  // Button width at "fill": the buttons share the screen's width; else each its width, the pill
  // as wide as they are.
  const fill = v['--pill-side-w']! >= 100;
  out['--pill-side-w'] = fill ? '62px' : `${v['--pill-side-w']}px`;
  out['--pp-grow'] = fill ? '1' : '0';
  out['--pp-hl'] = COLOURS[colour].css;
  const style: Record<string, string> = PLUS_STYLES[plus].vars;
  for (const name of PLUS_VARS) out[name] = style[name] ?? '';
  // Below 0 between buttons: no gap, they overlap by as much (MobileNav pads the ends by as much
  // again). Filling the screen the pill keeps its width: every button, and its light, gets wider
  // and their centres draw together by a quarter of the overlap.
  const gap = v['--pill-gap']!;
  out['--pill-gap'] = `${Math.max(0, gap)}px`;
  out['--pp-squeeze'] = `${Math.min(0, gap)}px`;
  out['--pp-pill-w'] = fill ? '100%' : 'fit-content';
  return out;
}

/** What's changed, as lines to copy */
export function summary(v: Values, colour: Colour, plus: PlusKey = 'glow'): string {
  const lines = KNOBS.filter((k) => v[k.name] !== k.value).map(
    (k) => `${k.label}: ${shown(k, k.value)} → ${shown(k, v[k.name]!)}`,
  );
  if (colour !== 'grey') lines.push(`Highlight colour: Grey → ${COLOURS[colour].label}`);
  if (plus !== 'glow') lines.unshift(`+ style: ${PLUS_STYLES[plus].label}`);
  return lines.length ? lines.join('\n') : 'As built';
}

export interface Preset {
  name: string;
  values: Values;
  colour: Colour;
  plus?: PlusKey;
}

/** What the bar was before Your pick 2 shipped: the base of the earlier picks */
const WAS: Values = {
  ...DEFAULTS,
  '--pill-side-h': 60,
  '--pill-pad': 4,
  '--pp-pad-x': 4,
  '--pill-gap': 0,
  '--pill-bottom': 28,
  '--pill-label-gap': 3,
  '--pp-plus-gap': 8,
  '--pill-fab-icon': 30,
  '--pill-fab-stroke': 2.75,
  '--pp-sh-k': 1,
  '--pp-sh-y': 10,
  '--pp-sh-blur': 20,
  '--pp-plus-sh': 1,
  '--pp-plus-sh-tint': 0,
  '--pp-outline': 10,
  '--pp-tint': 13,
  '--pp-ring': 45,
  '--pp-ring-w': 1,
  '--pp-slide-ms': 340,
};

/** Your pick 2, the base of the looks below */
const PICK_2: Values = {
  ...WAS,
  '--pill-side-h': 50,
  '--pill-pad': 5,
  '--pp-pad-x': 5,
  '--pill-gap': -6,
  '--pill-bottom': 24,
  '--pill-label-gap': 1,
  '--pp-plus-gap': 12,
  '--pill-fab-icon': 34,
  '--pill-fab-stroke': 2.5,
  '--pp-outline': 5,
  '--pp-tint': 6,
  '--pp-ring': 5,
  '--pp-ring-w': 0.5,
  '--pp-slide-ms': 500,
};
/**
 * Whole looks for the pill and + (cleaner or more professional, the +
 * solid and standing out more): each from Your pick 2, its + style's shadow included.
 */
const look = (plus: PlusKey, changes: Values): Preset => ({
  name: '',
  values: { ...PICK_2, ...PLUS_STYLES[plus].values, ...changes },
  colour: 'grey',
  plus,
});
const LOOKS: Preset[] = [
  {
    ...look('bold', {
      '--pp-outline': 6,
      '--pp-ring': 0,
      '--pp-ring-w': 0,
      '--pp-tint': 5,
      '--pp-sh-k': 0.8,
      '--pp-sh-y': 8,
      '--pp-sh-blur': 24,
    }),
    name: 'Clean',
  },
  {
    ...look('bold', {
      '--pp-outline': 12,
      '--pp-tint': 7,
      '--pp-ring': 10,
      '--pp-sh-k': 0.5,
      '--pp-sh-y': 4,
      '--pp-sh-blur': 12,
      '--pill-side-h': 48,
      '--pill-pad': 4,
      '--pp-pad-x': 4,
    }),
    name: 'Crisp',
  },
  {
    ...look('lifted', {
      '--pp-outline': 0,
      '--pp-ring': 0,
      '--pp-ring-w': 0,
      '--pp-sh-k': 1.3,
      '--pp-sh-y': 14,
      '--pp-sh-blur': 36,
    }),
    name: 'Floating',
  },
  {
    ...look('target', {
      '--pp-outline': 8,
      '--pp-ring': 0,
      '--pp-ring-w': 0,
      '--pp-sh-k': 0.35,
      '--pp-sh-y': 2,
      '--pp-sh-blur': 8,
    }),
    name: 'Quiet',
  },
  {
    ...look('bold', {
      '--pill-side-h': 44,
      '--pill-icon': 22,
      '--pill-label': 10.5,
      '--pill-gap': -4,
      '--pp-plus-gap': 10,
      '--pill-fab-icon': 30,
      '--pp-ring': 0,
      '--pp-ring-w': 0,
    }),
    name: 'Compact',
  },
];

/** Saved looks: what's built, and the picks */
export const PRESETS: Preset[] = [
  { name: 'As built', values: DEFAULTS, colour: 'grey', plus: 'glow' },
  {
    name: 'Your pick 1',
    values: {
      ...WAS,
      '--pill-side-h': 48,
      '--pill-bottom': 24,
      '--pp-ring': 0,
      '--pp-ring-w': 0,
      '--pp-slide-ms': 500,
    },
    colour: 'brand',
  },
  {
    name: 'Your pick 2',
    values: {
      ...WAS,
      '--pill-side-h': 50,
      '--pill-pad': 5,
      '--pp-pad-x': 5,
      '--pill-gap': -6,
      '--pill-bottom': 24,
      '--pill-label-gap': 1,
      '--pp-plus-gap': 12,
      '--pill-fab-icon': 34,
      '--pill-fab-stroke': 2.5,
      '--pp-plus-sh': 2,
      '--pp-plus-sh-tint': 0,
      '--pp-outline': 5,
      '--pp-tint': 6,
      '--pp-ring': 5,
      '--pp-ring-w': 0.5,
      '--pp-slide-ms': 500,
    },
    colour: 'grey',
    plus: 'glow',
  },
  ...LOOKS,
];
