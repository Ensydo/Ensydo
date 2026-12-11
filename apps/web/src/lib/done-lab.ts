/**
 * How checking off a task and lighting up a row look, as /dev/done tries them: each choice is an
 * attribute on the page's <html> (data-done-in, data-done-out, data-done-pop, data-flash) and each
 * number a CSS variable that layout.css reads, its fallbacks the app's look. The times also set how
 * long a checked task waits before it moves and how long a row stays lit (motion.svelte.ts).
 */

import { DONE_MS } from '#lib/motion/tokens.js';

export interface Choice {
  id: string;
  name: string;
  note: string;
}

export const DONE_IN: Choice[] = [
  { id: 'sweep', name: 'Sweep', note: 'A wash sweeps in from the left. Before.' },
  { id: 'fade', name: 'Fade', note: 'The wash fades in over the whole row at once.' },
  {
    id: 'ripple',
    name: 'Ripple',
    note: 'The wash grows as a circle out of the checkbox. The app’s.',
  },
  { id: 'strike', name: 'Strike', note: 'No wash: the title dims and a line strikes through it.' },
  { id: 'dim', name: 'Dim', note: 'No wash: the title only dims.' },
  { id: 'none', name: 'Nothing', note: 'Only the tick in the checkbox.' },
];

export const DONE_OUT: Choice[] = [
  { id: 'wipe', name: 'Wipe', note: 'Wiped away from left to right. Before.' },
  { id: 'fade', name: 'Fade', note: 'Fades out where it is. The app’s.' },
  { id: 'slide', name: 'Slide', note: 'Slides off to the right as it fades.' },
  { id: 'shrink', name: 'Shrink', note: 'Shrinks a little as it fades.' },
  { id: 'none', name: 'Nothing', note: 'Stays as it is until the gap closes.' },
];

export const FLASH: Choice[] = [
  { id: 'fade', name: 'Fade', note: 'Lit at once, held, then fading out. Before.' },
  { id: 'rise', name: 'Rise', note: 'Fades in, then out: softer, no sudden start. The app’s.' },
  { id: 'pulse', name: 'Pulse', note: 'Blinks twice.' },
  { id: 'ring', name: 'Ring', note: 'An outline around the row, barely filled.' },
  { id: 'bar', name: 'Bar', note: 'A bar on the left edge with the fill.' },
  { id: 'sweep', name: 'Sweep', note: 'A band of light passes over the row once.' },
  { id: 'none', name: 'Nothing', note: 'Not lit at all.' },
];

export const COLORS = [
  { id: 'accent', name: 'Accent', css: 'var(--primary)' },
  { id: 'green', name: 'Green', css: 'oklch(0.7 0.17 150)' },
  { id: 'amber', name: 'Amber', css: 'oklch(0.8 0.15 80)' },
  { id: 'neutral', name: 'Grey', css: 'var(--foreground)' },
] as const;

export interface Knob {
  key: keyof NumberValues;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: 'ms' | '%';
}

interface NumberValues {
  wash: number;
  hold: number;
  exit: number;
  tint: number;
  flashMs: number;
  flashHold: number;
  flashTint: number;
}

export interface Values extends NumberValues {
  doneIn: string;
  doneOut: string;
  pop: boolean;
  doneColor: string;
  flash: string;
  flashColor: string;
}

export const DONE_KNOBS: Knob[] = [
  { key: 'wash', label: 'Coming in', min: 0, max: 1000, step: 25, unit: 'ms' },
  { key: 'hold', label: 'Held', min: 0, max: 2000, step: 50, unit: 'ms' },
  { key: 'exit', label: 'Going', min: 0, max: 1000, step: 25, unit: 'ms' },
  { key: 'tint', label: 'Wash strength', min: 4, max: 40, step: 1, unit: '%' },
];

export const FLASH_KNOBS: Knob[] = [
  { key: 'flashMs', label: 'Duration', min: 300, max: 4000, step: 50, unit: 'ms' },
  { key: 'flashHold', label: 'Held at full (Fade)', min: 0, max: 80, step: 5, unit: '%' },
  { key: 'flashTint', label: 'Strength', min: 4, max: 40, step: 1, unit: '%' },
];

/** The app's look (600 ms in all, 2q5Zvvqh) */
export const DEFAULTS: Values = {
  doneIn: 'ripple',
  doneOut: 'fade',
  pop: true,
  doneColor: 'accent',
  ...DONE_MS,
  tint: 16,
  flash: 'rise',
  flashColor: 'accent',
  flashMs: 1000,
  flashHold: 25,
  flashTint: 15,
};

export const PRESETS: Record<string, Partial<Values>> = {
  "App's": {},
  Before: {
    doneIn: 'sweep',
    doneOut: 'wipe',
    pop: false,
    wash: 400,
    hold: 300,
    exit: 400,
    flash: 'fade',
    flashMs: 1600,
  },
  Quick: { doneIn: 'fade', wash: 150, hold: 150, exit: 200, flashMs: 700 },
  'Strike through': {
    doneIn: 'strike',
    doneOut: 'fade',
    wash: 300,
    hold: 600,
    exit: 300,
  },
  Calm: {
    doneIn: 'fade',
    doneOut: 'fade',
    doneColor: 'green',
    wash: 500,
    hold: 500,
    exit: 500,
    tint: 12,
    flashMs: 2200,
  },
  Ring: { flash: 'ring', flashMs: 1400 },
};

export const withPreset = (name: string): Values => ({ ...DEFAULTS, ...PRESETS[name] });

const colorCss = (id: string) => COLORS.find((c) => c.id === id)?.css ?? 'var(--primary)';

/** Puts the values on a page (the stage's <html>). */
export function apply(root: HTMLElement, v: Values) {
  root.dataset.doneIn = v.doneIn;
  root.dataset.doneOut = v.doneOut;
  root.dataset.donePop = v.pop ? 'on' : 'off';
  root.dataset.flash = v.flash;
  const vars: Record<string, string> = {
    '--done-wash-ms': `${v.wash}ms`,
    '--done-hold-ms': `${v.hold}ms`,
    '--done-exit-ms': `${v.exit}ms`,
    '--done-tint': `${v.tint}%`,
    '--done-color': colorCss(v.doneColor),
    '--flash-ms': `${v.flashMs}ms`,
    '--flash-hold': `${v.flashHold / 100}`,
    '--flash-tint': `${v.flashTint}%`,
    '--flash-color': colorCss(v.flashColor),
  };
  for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val);
}

/** What differs from the app's, one line each, to paste into a task */
export function changes(v: Values): string {
  const lines = (Object.keys(DEFAULTS) as (keyof Values)[])
    .filter((k) => v[k] !== DEFAULTS[k])
    .map((k) => `${k}: ${String(v[k])}`);
  return lines.length ? lines.join('\n') : "Same as the app's";
}
