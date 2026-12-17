/**
 * The pure parts of the Android theme generator (generate.ts): names, number and colour
 * formatting, the Kotlin file's text and the diff of two such files. No browser, no files.
 */

/** A CSS custom property's name as a Kotlin one: `muted-foreground` → `mutedForeground`, `text-2xl` → `text2xl`. */
export function camel(name: string): string {
  const out = name
    .replace(/^-+/, '')
    .split('-')
    .filter(Boolean)
    .map((part, i) => (i === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
    .join('');
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(out)) throw new Error(`no Kotlin name for ${name}`);
  return out;
}

/** 0xAARRGGBB as the Kotlin literal `Color(0xAARRGGBB)`. */
export function colorLiteral(argb: number): string {
  if (!Number.isInteger(argb) || argb < 0 || argb > 0xffffffff)
    throw new Error(`bad colour ${argb}`);
  return `Color(0x${argb.toString(16).toUpperCase().padStart(8, '0')})`;
}

/** A number as Kotlin writes it after `.dp` / `.sp`: 12 or 12.5, never 12.000000001. */
export function num(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`bad number ${n}`);
  const r = Math.round(n * 1000) / 1000;
  return String(r);
}

/** A computed length (`12.5px`) in px. */
export function px(value: string): number {
  const m = /^(-?\d*\.?\d+(?:e-?\d+)?)px$/.exec(value.trim());
  if (!m) throw new Error(`not a length in px: ${value}`);
  return Number(m[1]);
}

/** A computed time (`0.12s`, `120ms`) in whole milliseconds. */
export function ms(value: string): number {
  const m = /^(-?\d*\.?\d+(?:e-?\d+)?)(ms|s)$/.exec(value.trim());
  if (!m) throw new Error(`not a time: ${value}`);
  return Math.round(Number(m[1]) * (m[2] === 's' ? 1000 : 1));
}

/** A computed `cubic-bezier(a, b, c, d)` as its four numbers. */
export function bezier(value: string): [number, number, number, number] {
  const m = /^cubic-bezier\(([^)]*)\)$/.exec(value.trim());
  const parts = m ? m[1]!.split(',').map((s) => Number(s.trim())) : [];
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)))
    throw new Error(`not a cubic-bezier(): ${value}`);
  return parts as [number, number, number, number];
}

/** One hue's tones of a list colour in one theme and strength. */
export interface TintTone {
  fill: number;
  ink: number;
  chip: number;
  solid: number;
  on: number;
  onText: number;
  onSolid: number;
}
export const TINT_FIELDS = ['fill', 'ink', 'chip', 'solid', 'on', 'onText', 'onSolid'] as const;

export interface ShadowLayer {
  x: number;
  y: number;
  blur: number;
  spread: number;
  /** 0xAARRGGBB */
  color: number;
}

export interface Model {
  /** `float` → its layers, per theme (layout.css "Shadows") */
  shadows: { light: Record<string, ShadowLayer[]>; dark: Record<string, ShadowLayer[]> };
  /** The phone list's veil: how much the page darkens (per theme) and how much of the rows shows */
  veil: { darkenLight: number; darkenDark: number; rows: number };
  /** lib/motion/tokens.ts: MOTION, DONE_MS (as `done-wash`…) and UNFOLD_MS, in ms */
  motionDurations: Record<string, number>;
  /** lib/motion/tokens.ts EASE: `out` → its four numbers */
  motionEasings: Record<string, [number, number, number, number]>;
  /** CSS name (`muted-foreground`) → 0xAARRGGBB, in the CSS's order */
  colorNames: string[];
  light: Record<string, number>;
  dark: Record<string, number>;
  /**
   * The page colours (Settings › Appearance, synced; html[data-light-bg] / [data-dark-bg]): per
   * theme the default's name and, for each other one, the colours it changes.
   */
  pages: Record<
    'light' | 'dark',
    { default: string; others: Record<string, Record<string, number>> }
  >;
  /** Strengths (`vivid`, `soft`, `gray`) → hue → tones, per theme */
  hues: number[];
  strengths: string[];
  tints: { light: Record<string, TintTone[]>; dark: Record<string, TintTone[]> };
  /** `text-xs` → px */
  textSizes: Record<string, number>;
  /** `text-xs` → px, only those with a line height of their own */
  lineHeights: Record<string, number>;
  /** `font-medium` → 500 */
  weights: Record<string, number>;
  /** `spacing` → px */
  spacing: Record<string, number>;
  controlsTouch: Record<string, number>;
  controlsMouse: Record<string, number>;
  radii: Record<string, number>;
  /** `motion-fade` → ms */
  durations: Record<string, number>;
  /** `ease-out` → its four numbers */
  easings: Record<string, [number, number, number, number]>;
  /** html[data-density]: `compact` → a task row's padding [above, below] in px (at the 16px root) */
  rowPadding: Record<string, [number, number]>;
  /** html[data-text]: `xsmall` → the root font size over the default 16px */
  textScale: Record<string, number>;
}

export const COMMAND = 'pnpm tokens:android';
export const SCRIPT = 'apps/android/native/tokens/generate.ts';

/** The header's note on how the values were read: what's on <html> and what's left out. */
const NOTES = [
  'Resolved in headless Chromium from the CSS Tailwind compiles from routes/layout.css (which imports',
  'tints.css and kit.css), glass.css, islands.css, redesign.css and press.css, as the app loads them,',
  'for the default look only: <html data-accent="ensydo" data-motion="full" data-pointer="mouse" data-glass>',
  '(the controls also with data-pointer="touch"), light as it is and dark with class="dark". No',
  'data-islands or data-glass, so no other accent; data-light-bg and data-dark-bg only for the page colours;',
  'data-density and data-text only for RowDensity and TextScale. Colours are final sRGB with alpha (oklch, color-mix and',
  'var() chains resolved); lengths are px at the 16px root (dp and sp); a list colour is written for',
  'every hue (the `tint-h-*` classes) and strength (`tint-vivid`, `tint-soft`, `tint-gray`).',
  'Left out because they mean nothing in Kotlin: z-index layers, the drop-shadow filters, recipes (@utility), the',
  'attribute-scoped tokens (islands, glass) apart from RowDensity and TextScale, the font family, and the lengths that',
  'are not part of the type scale, corners, controls and spacing.',
];

function section(title: string): string {
  return `// ${'-'.repeat(2)} ${title} ${'-'.repeat(Math.max(3, 96 - title.length - 7))}`;
}

function sorted<T>(o: Record<string, T>): [string, T][] {
  return Object.entries(o);
}

/** The Kotlin file for a model. One token per line, so a diff names what changed. */
export function render(m: Model): string {
  const out: string[] = [];
  const w = (s = '') => out.push(s);
  w(`// Generated by ${SCRIPT} from apps/web/src/routes/*.css. Don't edit; run ${COMMAND}.`);
  w('//');
  for (const l of NOTES) w(`// ${l}`);
  w();
  w('@file:Suppress("unused")');
  w();
  w('package com.ensydo.nativeapp.ui.tokens');
  w();
  w('import androidx.compose.animation.core.CubicBezierEasing');
  w('import androidx.compose.ui.graphics.Color');
  w('import androidx.compose.ui.text.font.FontWeight');
  w('import androidx.compose.ui.unit.Dp');
  w('import androidx.compose.ui.unit.dp');
  w('import androidx.compose.ui.unit.sp');
  w();

  w(section('Colours'));
  w();
  w('data class EnsydoColors(');
  for (const n of m.colorNames) w(`  val ${camel(n)}: Color,`);
  w(')');
  w();
  for (const [obj, vals] of [
    ['LightColors', m.light],
    ['DarkColors', m.dark],
  ] as const) {
    w(`val ${obj} = EnsydoColors(`);
    for (const n of m.colorNames) w(`  ${camel(n)} = ${colorLiteral(vals[n]!)},`);
    w(')');
    w();
  }

  w(section('Page colours (Settings › Appearance: html[data-light-bg], html[data-dark-bg])'));
  w();
  for (const [theme, base] of [
    ['light', 'LightColors'],
    ['dark', 'DarkColors'],
  ] as const) {
    const { default: name, others } = m.pages[theme];
    const obj = (n: string) =>
      `${base.slice(0, -'Colors'.length)}${camel(n)[0]!.toUpperCase()}${camel(n).slice(1)}Colors`;
    for (const [n, colors] of Object.entries(others)) {
      w(`val ${obj(n)} = ${base}.copy(`);
      for (const [c, v] of Object.entries(colors)) w(`  ${camel(c)} = ${colorLiteral(v)},`);
      w(')');
      w();
    }
    w(
      `/** The ${theme} page colours by name (appearance.ts BACKGROUNDS), the default (${name}) first. */`,
    );
    w(`val ${base.slice(0, -'Colors'.length)}Pages: Map<String, EnsydoColors> = mapOf(`);
    w(`  "${name}" to ${base},`);
    for (const n of Object.keys(others)) w(`  "${n}" to ${obj(n)},`);
    w(')');
    w();
  }

  w(section('List colours (tint-h-<hue> with tint-vivid, tint-soft or tint-gray)'));
  w();
  w(
    "/** One hue's tones: `fill` (bg-tint), `ink` (text-tint), `chip` (text-tint-chip), `solid` (bg-tint-solid), and the colours on them. */",
  );
  w('data class TintTone(');
  for (const f of TINT_FIELDS) w(`  val ${f}: Color,`);
  w(')');
  w();
  for (const [obj, theme] of [
    ['LightTints', m.tints.light],
    ['DarkTints', m.tints.dark],
  ] as const) {
    w(`object ${obj} {`);
    for (const s of m.strengths) {
      w(`  /** By hue (0, 5 … 355). */`);
      w(`  val ${s} = mapOf(`);
      m.hues.forEach((h, i) => {
        const t = theme[s]![i]!;
        w(`    ${h} to TintTone(${TINT_FIELDS.map((f) => colorLiteral(t[f])).join(', ')}),`);
      });
      w('  )');
    }
    w('}');
    w();
  }

  w(section('Type scale (sp at the 16px root)'));
  w();
  w('object TextSizes {');
  for (const [n, v] of sorted(m.textSizes)) w(`  val ${camel(n)} = ${num(v)}.sp`);
  w('}');
  w();
  w("/** Only the sizes with a line height of their own; the others take their element's. */");
  w('object LineHeights {');
  for (const [n, v] of sorted(m.lineHeights)) w(`  val ${camel(n)} = ${num(v)}.sp`);
  w('}');
  w();
  w('object FontWeights {');
  for (const [n, v] of sorted(m.weights)) w(`  val ${camel(n)} = FontWeight(${v})`);
  w('}');
  w();

  w(section('Spacing and control sizes (dp)'));
  w();
  w('object Spacing {');
  for (const [n, v] of sorted(m.spacing)) w(`  val ${camel(n)} = ${num(v)}.dp`);
  w('}');
  w();
  for (const [obj, vals, note] of [
    ['ControlsTouch', m.controlsTouch, "html[data-pointer='touch']: finger-sized."],
    ['ControlsMouse', m.controlsMouse, "html[data-pointer='mouse']: dense."],
  ] as const) {
    w(`/** ${note} */`);
    w(`object ${obj} {`);
    for (const [n, v] of sorted(vals)) w(`  val ${camel(n)} = ${num(v)}.dp`);
    w('}');
    w();
  }

  w(section('Settings › Appearance (html[data-density], html[data-text])'));
  w();
  w("/** A task row's padding above and below (--task-row-pt, --task-row-pb) per density. */");
  w('object RowDensity {');
  for (const [n, [top, bottom]] of sorted(m.rowPadding)) {
    w(`  val ${camel(n)}Top = ${num(top)}.dp`);
    w(`  val ${camel(n)}Bottom = ${num(bottom)}.dp`);
  }
  w('}');
  w();
  w(
    '/** The root font size per text size, over the default 16px: everything in rem scales by it. */',
  );
  w('object TextScale {');
  for (const [n, v] of sorted(m.textScale)) w(`  const val ${camel(n)} = ${num(v)}f`);
  w('}');
  w();

  w(section('Corners (dp)'));
  w();
  w('object Radii {');
  for (const [n, v] of sorted(m.radii)) w(`  val ${camel(n)} = ${num(v)}.dp`);
  w('}');
  w();

  w(section('Motion'));
  w();
  w('/** Milliseconds. */');
  w('object Durations {');
  for (const [n, v] of sorted(m.durations)) w(`  const val ${camel(n)} = ${v}`);
  w('}');
  w();
  w('object Easings {');
  for (const [n, v] of sorted(m.easings))
    w(`  val ${camel(n)} = CubicBezierEasing(${v.map((x) => `${num(x)}f`).join(', ')})`);
  w('}');
  w();
  w(
    "/** lib/motion/tokens.ts (MOTION, DONE_MS, UNFOLD_MS), the web's own source of the durations. Milliseconds. */",
  );
  w('object MotionDurations {');
  for (const [n, v] of sorted(m.motionDurations)) w(`  const val ${camel(n)} = ${v}`);
  w('}');
  w();
  w('/** lib/motion/tokens.ts EASE. */');
  w('object MotionEasings {');
  for (const [n, v] of sorted(m.motionEasings))
    w(`  val ${camel(n)} = CubicBezierEasing(${v.map((x) => `${num(x)}f`).join(', ')})`);
  w('}');
  w();

  w(section('Shadows (layout.css "Shadows"), the box-shadow layers'));
  w();
  w('data class ShadowToken(val x: Dp, val y: Dp, val blur: Dp, val spread: Dp, val color: Color)');
  w();
  for (const [obj, by] of [
    ['LightShadows', m.shadows.light],
    ['DarkShadows', m.shadows.dark],
  ] as const) {
    w(`object ${obj} {`);
    for (const [n, layers] of sorted(by)) {
      layers.forEach((l, i) =>
        w(
          `  val ${camel(n)}${i + 1} = ShadowToken(${num(l.x)}.dp, ${num(l.y)}.dp, ${num(l.blur)}.dp, ${num(l.spread)}.dp, ${colorLiteral(l.color)})`,
        ),
      );
      w(`  val ${camel(n)} = listOf(${layers.map((_, i) => `${camel(n)}${i + 1}`).join(', ')})`);
    }
    w('}');
    w();
  }

  w(section("The phone list's veil (layout.css .row-veil)"));
  w();
  w(
    '/** Black over the list: the page darkened by `darken` at `1 - rows` (what shows of the rows). */',
  );
  w('object Veil {');
  w(`  const val darkenLight = ${num(m.veil.darkenLight)}f`);
  w(`  const val darkenDark = ${num(m.veil.darkenDark)}f`);
  w(`  const val rows = ${num(m.veil.rows)}f`);
  w('}');
  return out.join('\n') + '\n';
}

/**
 * The tokens of a generated file by a key that names them (`LightColors.primary`,
 * `LightTints.vivid.45`), so two files can be compared token by token.
 */
export function entries(kotlin: string): Map<string, string> {
  const map = new Map<string, string>();
  const stack: string[] = [];
  for (const raw of kotlin.split('\n')) {
    const t = raw.trim();
    if (!t || t.startsWith('//') || t.startsWith('/**') || t.startsWith('@file')) continue;
    if (t.startsWith('package ') || t.startsWith('import ')) continue;
    if (/[({]$/.test(t)) {
      const name = /^(?:data class|object|val)\s+(\w+)/.exec(t)?.[1];
      stack.push(name ?? '?');
    } else if (/^[)}]/.test(t)) {
      stack.pop();
    } else {
      const m = /^(?:(?:const )?val\s+)?(\w+)\s*(?:=|:|to)\s*(.*?),?$/.exec(t);
      if (m) map.set([...stack, m[1]!].join('.'), m[2]!);
    }
  }
  return map;
}

/** What `--check` lets through: engine rounding, not a changed token. */
export const COLOR_TOLERANCE = 1;
export const NUMBER_TOLERANCE = 0.01;

const LITERAL = /0x[0-9A-Fa-f]{8}|-?\d+(?:\.\d+)?/g;

/**
 * Whether two token values are the same up to rounding: the same text around the same literals,
 * each colour within ±1 per 8-bit channel (alpha too), each other number within 0.01.
 */
export function within(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.replace(LITERAL, '#') !== b.replace(LITERAL, '#')) return false;
  const x = a.match(LITERAL)!;
  const y = b.match(LITERAL)!;
  return x.every((p, i) => {
    const q = y[i]!;
    if (p.startsWith('0x') !== q.startsWith('0x')) return false;
    if (!p.startsWith('0x')) return Math.abs(Number(p) - Number(q)) <= NUMBER_TOLERANCE;
    const u = parseInt(p.slice(2), 16);
    const v = parseInt(q.slice(2), 16);
    return [0, 8, 16, 24].every(
      (sh) => Math.abs(((u >>> sh) & 255) - ((v >>> sh) & 255)) <= COLOR_TOLERANCE,
    );
  });
}

/**
 * What differs between the committed file and a fresh one, a line per token. Values within
 * rounding of each other (`within`) don't count: another Chromium may round a colour or a curve
 * differently, and that must not block main. Writing always writes the exact values.
 */
export function diff(committed: string, fresh: string): string[] {
  const a = entries(committed);
  const b = entries(fresh);
  const lines: string[] = [];
  let exact = true;
  for (const [k, v] of b) {
    if (!a.has(k)) lines.push(`  added    ${k} = ${v}`);
    else if (a.get(k) !== v) {
      exact = false;
      if (!within(a.get(k)!, v)) lines.push(`  changed  ${k}: ${a.get(k)} -> ${v}`);
    }
  }
  for (const [k, v] of a) if (!b.has(k)) lines.push(`  removed  ${k} = ${v}`);
  if (!lines.length && exact && committed !== fresh)
    lines.push('  (only the header, imports or layout differ: no token changed)');
  return lines;
}
