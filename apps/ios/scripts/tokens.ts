/**
 * The iOS app's colours, type, corners, sizes and motion: the native Android app's. Tokens.kt is
 * what `pnpm tokens:android` makes from the web's CSS (apps/android/native/tokens/generate.ts);
 * the names its screens use and the few values the CSS has no token for are in ui/Theme.kt.
 *
 *   node apps/ios/scripts/tokens.ts            writes Ensydo/Look/Tokens.swift
 *   node apps/ios/scripts/tokens.ts --check    exits 1 when it's stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const KOTLIN = 'apps/android/native/app/src/main/java/com/ensydo/nativeapp/ui/tokens/Tokens.kt';
const OUT = 'apps/ios/Ensydo/Look/Tokens.swift';

const THEME = 'apps/android/native/app/src/main/java/com/ensydo/nativeapp/ui/Theme.kt';

const kotlin = readFileSync(join(root, KOTLIN), 'utf8');
const theme = readFileSync(join(root, THEME), 'utf8');

/** The text of the top-level declaration that starts with `head`. */
function block(head: string): string {
  const from = kotlin.indexOf(head);
  if (from < 0) throw new Error(`${KOTLIN} has no "${head}"`);
  return kotlin.slice(from, kotlin.indexOf('\n)', from) + 1 || undefined);
}

function color(body: string, name: string): string {
  const hex = new RegExp(`^ {2}${name} = Color\\(0x([0-9A-F]{8})\\)`, 'm').exec(body)?.[1];
  if (!hex) throw new Error(`no colour ${name}`);
  return `0x${hex}`;
}

/** A theme's tints of one strength: hue → its `fill`. */
function tints(theme: string, strength: string): Map<number, string> {
  const object = kotlin.slice(kotlin.indexOf(`object ${theme}Tints {`));
  const map = object.slice(object.indexOf(`val ${strength} = mapOf(`));
  const rows = map.slice(0, map.indexOf('\n  )'));
  return new Map(
    [...rows.matchAll(/^ {4}(\d+) to TintTone\(Color\(0x([0-9A-F]{8})\)/gm)].map((m) => [
      Number(m[1]),
      `0x${m[2]}`,
    ]),
  );
}

/** The `val`s of `object name { … }`, comments dropped: name → what's right of the `=`. */
function object(source: string, name: string): Map<string, string> {
  const head = new RegExp(`^( *)object ${name} \\{\\n`, 'm').exec(source);
  if (!head) throw new Error(`no object ${name}`);
  const from = head.index + head[0].length;
  const body = source.slice(from, source.indexOf(`\n${head[1]}}`, from));
  return new Map(
    [...body.matchAll(/^ *(?:const )?val (\w+)(?:: \w+)? = (.+)$/gm)].map((m) => [m[1]!, m[2]!]),
  );
}

const tokens = new Map(
  [
    ...['TextSizes', 'LineHeights', 'FontWeights', 'Radii', 'Durations', 'Easings'],
    ...['MotionDurations', 'MotionEasings'],
  ].map((name) => [name, object(kotlin, name)]),
);

/** A value as written in Kotlin, a token's name followed to its literal. */
function literal(value: string): string {
  const ref = /^(\w+)\.(\w+)$/.exec(value);
  const found = ref && tokens.get(ref[1]!)?.get(ref[2]!);
  if (ref && tokens.has(ref[1]!) && !found) throw new Error(`no token ${value}`);
  return found || value;
}

function number(value: string): string {
  const n = /^(-?[\d.]+)(?:\.sp|\.dp|f)?$/.exec(literal(value))?.[1];
  if (!n) throw new Error(`not a number: ${value}`);
  return n;
}

function curve(value: string): string {
  const points = /^CubicBezierEasing\((.+)\)$/.exec(literal(value))?.[1]!.split(', ').map(number);
  if (points?.length !== 4) throw new Error(`not a curve: ${value}`);
  return `UnitCurve.bezier(startControlPoint: UnitPoint(x: ${points[0]}, y: ${points[1]}), endControlPoint: UnitPoint(x: ${points[2]}, y: ${points[3]}))`;
}

/** SwiftUI has no weight between these; the title's 650 is semibold. */
function weight(value: string): string {
  const n = Number(/^FontWeight\((\d+)\)$/.exec(literal(value))?.[1]);
  const name = { 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 650: 'semibold' }[n];
  if (!name && n !== 700) throw new Error(`no weight for ${value}`);
  return `.${name ?? 'bold'}`;
}

/** `s(size, line, weight, spacing)` of Theme.kt's Type, maybe with tabular figures. */
function type(value: string): string {
  const call = /^s\((.+?)\)(\.copy\(fontFeatureSettings = "tnum"\))?$/.exec(value);
  if (!call) throw new Error(`not a type style: ${value}`);
  const [size, line, heavy = 'FontWeights.fontNormal', spacing = '0f'] = call[1]!.split(', ');
  return `TypeStyle(size: ${number(size!)}, line: ${number(line!)}, weight: ${weight(heavy)}, tracking: ${number(spacing)}, tabular: ${!!call[2]})`;
}

/** The pages of a theme, its default first: name → its colours, those it doesn't change left out. */
function pages(map: string): [string, string][] {
  return [...block(`val ${map}: Map<String, EnsydoColors> = mapOf(`).matchAll(/"(\w+)" to (\w+)/g)].map(
    ([, name, colors]) => [name!, block(`val ${colors} = `)],
  );
}

const light = block('val LightColors = EnsydoColors(');
const dark = block('val DarkColors = EnsydoColors(');
const lightPages = pages('LightPages');
const darkPages = pages('DarkPages');

/** `name` on each of a theme's pages. */
function on(pages: [string, string][], usual: string, name: string): string[] {
  const own = new RegExp(`^ {2}${name} = Color\\(`, 'm');
  return pages.map(([, body]) => color(own.test(body) ? body : usual, name));
}

/** A colour for light and dark; where a page changes it, for each page too. */
function tone(name: string, inLight = name, inDark = name): string {
  const l = on(lightPages, light, inLight);
  const d = on(darkPages, dark, inDark);
  if (new Set([...l, '']).size === 2 && new Set([...d, '']).size === 2)
    return `  static let ${name} = Color(light: ${l[0]}, dark: ${d[0]})`;
  return [
    `  static var ${name}: Color { ${name}Tones.now }`,
    `  private static let ${name}Tones = PageTones(`,
    `    light: [${l.join(', ')}], dark: [${d.join(', ')}])`,
  ].join('\n');
}
const lines = [
  '// Generated by apps/ios/scripts/tokens.ts from the native Android app’s Tokens.kt (the web’s CSS).',
  '// Don’t edit.',
  '',
  'import SwiftUI',
  '',
  '/// The colours by the web’s names, each following light and dark.',
  'enum Tone {',
  ...[...light.matchAll(/^ {2}(\w+) = Color\(/gm)].map(([, c]) => tone(c!)),
  '  /// Under groups of rows, which are a step lighter than it.',
  tone('ground', 'cardsColumn', 'background'),
  '}',
  '',
  '/// The colours a page can have (Settings › Appearance), the default first.',
  'extension PageColor {',
  ...(
    [
      ['light', lightPages, light],
      ['dark', darkPages, dark],
    ] as const
  ).flatMap(([name, of, usual]) => [
    `  static let ${name} = [`,
    ...of.map(
      ([page], i) =>
        `    PageColor(name: "${page}", fill: ${on(of, usual, 'background')[i]}, edge: ${on(of, usual, 'border')[i]}, ink: ${on(of, usual, 'foreground')[i]}),`,
    ),
    '  ]',
  ]),
  '}',
  '',
  '/// List colours by hue (0, 5 … 355): what `hue:<n>` and the palette’s names stand for.',
  'enum Tints {',
];
for (const strength of ['vivid', 'soft', 'gray']) {
  const l = tints('Light', strength);
  const d = tints('Dark', strength);
  if (l.size !== 72 || d.size !== 72) throw new Error(`${strength}: ${l.size}, ${d.size} hues`);
  lines.push(`  static let ${strength}: [Int: (light: UInt32, dark: UInt32)] = [`);
  for (const [hue, fill] of l) lines.push(`    ${hue}: (${fill}, ${d.get(hue)}),`);
  lines.push('  ]');
}
lines.push('}');

function constants(doc: string, name: string, of: string, values: Iterable<[string, string]>) {
  lines.push('', `/// ${doc}`, `enum ${name} {`);
  for (const [key, value] of values) lines.push(`  static let ${key}${of} = ${value}`);
  lines.push('}');
}
const each = (values: Map<string, string>, as: (value: string) => string) =>
  [...values].map(([key, value]): [string, string] => [key, as(value)]);
const seconds = (value: string) => String(Number(number(value)) / 1000);

constants(
  'Type by the Android app’s names (`.type(Typography.row)`, Look/Type.swift): points at the default text size.',
  'Typography',
  '',
  each(object(theme, 'Type'), type),
);
constants('Corners.', 'Corner', ': CGFloat', each(object(theme, 'radius'), number));
constants(
  'Control heights for a finger.',
  'ControlSize',
  ': CGFloat',
  each(object(kotlin, 'ControlsTouch'), number),
);
constants(
  'A task row’s padding above and below, by density.',
  'RowPadding',
  ': CGFloat',
  each(object(kotlin, 'RowDensity'), number),
);
constants(
  'How long things move, in seconds.',
  'Seconds',
  ': Double',
  each(object(theme, 'duration'), seconds),
);
constants(
  'Motion’s curves.',
  'Curve',
  '',
  each(object(theme, 'Ease'), curve).map(([name, value]) => {
    const lower = name[0]!.toLowerCase() + name.slice(1);
    return [lower === 'in' ? '`in`' : lower, value];
  }),
);
lines.push('');

const text = lines.join('\n');
if (process.argv.includes('--check')) {
  if (readFileSync(join(root, OUT), 'utf8') !== text) {
    console.error(`${OUT} is stale: node apps/ios/scripts/tokens.ts`);
    process.exit(1);
  }
} else {
  writeFileSync(join(root, OUT), text);
}
