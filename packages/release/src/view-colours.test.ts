import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * The built-in views (Inbox, Today, Upcoming, Notes…) have one colour each, in every app
 * (WTXPwQcz): kit.css's `--view-*` and `--inbox`. Here is what holds the others to it: a platform
 * whose value drifts, or that draws a view's icon in a colour of its own, fails.
 */
const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const ANDROID = 'apps/android/native/app/src/main/java/com/ensydo/nativeapp';
const IOS = 'apps/ios/Ensydo';
const WATCH = 'apps/android/android/wear/src/main/java/com/ensydo/wear/MainActivity.kt';

const kit = read('apps/web/src/routes/kit.css');
const tailwind = readFileSync(
  createRequire(join(root, 'apps/web/package.json')).resolve('tailwindcss/theme.css'),
  'utf8',
);

/** The views with a colour, from kit.css: `today` → `viewToday`, the apps' name for it. */
const VIEWS = [...new Set([...kit.matchAll(/^ {2}--view-(\w+):/gm)].map((m) => m[1]!))];
const tokenOf = (view: string) =>
  view === 'inbox' ? 'inbox' : `view${view[0]!.toUpperCase()}${view.slice(1)}`;

type Theme = 'light' | 'dark';

/** A custom property's `oklch(…)` in a theme, its `var()`s followed. */
function oklch(name: string, theme: Theme): [number, number, number] {
  const dark = kit.indexOf('\n.dark {');
  const own = (css: string) => new RegExp(`^ {2}--${name}: (.+);$`, 'm').exec(css)?.[1];
  const value =
    (theme === 'dark' ? own(kit.slice(dark, kit.indexOf('\n}', dark))) : undefined) ??
    own(kit.slice(0, dark)) ??
    own(tailwind);
  if (!value) throw new Error(`no --${name}`);
  const other = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  if (other) return oklch(other, theme);
  const [, l, percent, c, h] = /^oklch\(([\d.]+)(%?) ([\d.]+) ([\d.]+)\)$/.exec(value) ?? [];
  if (!l) throw new Error(`--${name} is no oklch(): ${value}`);
  return [Number(l) / (percent ? 100 : 1), Number(c), Number(h)];
}

/** As the browser shows it: sRGB, each channel cut to what a screen has. */
function rgb([l, c, h]: [number, number, number]): number[] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  });
}

/** `RRGGBB` as its channels, and whether it's the web's (one step off is rounding). */
function expectSame(where: string, hex: string | undefined, view: string, theme: Theme) {
  const web = rgb(oklch(view === 'inbox' ? 'inbox' : `view-${view}`, theme));
  const app = hex?.match(/../g)?.map((x) => Number.parseInt(x, 16));
  const same = app?.every((x, i) => Math.abs(x - web[i]!) <= 1) ?? false;
  expect(same, `${where}: ${view}, ${theme}, is ${app}, the web's is ${web}`).toBe(true);
}

function sources(dir: string, ending: string): { path: string; text: string }[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(ending))
    .map((f) => ({ path: f, text: read(join(dir, f)) }));
}

test('the views with a colour are the ones known here', () => {
  // A new one: colour it in every app too (this list, Theme.kt `view`, Parts.swift `view`).
  expect(VIEWS).toEqual(['today', 'upcoming', 'anytime', 'someday', 'assigned', 'start', 'notes']);
});

describe.each(['inbox', ...VIEWS])('%s', (view) => {
  const token = tokenOf(view);

  test('the Android app and the iPhone app have the web’s colour, light and dark', () => {
    const kotlin = [
      ...read(`${ANDROID}/ui/tokens/Tokens.kt`).matchAll(
        new RegExp(`^ {2}${token} = Color\\(0xFF(\\w{6})\\)`, 'gm'),
      ),
    ].map((m) => m[1]);
    expect(kotlin, `${token} in Tokens.kt, light then dark`).toHaveLength(2);
    expectSame('Android', kotlin[0], view, 'light');
    expectSame('Android', kotlin[1], view, 'dark');

    const swift = new RegExp(
      `^ {2}static let ${token} = Color\\(light: 0xFF(\\w{6}), dark: 0xFF(\\w{6})\\)$`,
      'm',
    ).exec(read(`${IOS}/Look/Tokens.swift`));
    expectSame('iPhone', swift?.[1], view, 'light');
    expectSame('iPhone', swift?.[2], view, 'dark');
  });
});

test('the web names a view’s colour only through kit.css', () => {
  const lists = read('apps/web/src/lib/lists.ts');
  const map = lists.slice(lists.indexOf('VIEW_COLOURS'), lists.indexOf('\n};'));
  expect(
    Object.fromEntries([...map.matchAll(/^ {2}(\w+): '([^']+)'/gm)].map((m) => [m[1], m[2]])),
  ).toEqual(Object.fromEntries(VIEWS.map((v) => [v, `text-view-${v}`])));

  // The sidebar: its full colour, and at rest a soft tint of the same hue.
  const sidebar = read('apps/web/src/routes/redesign.css');
  const rules = [
    ...sidebar.matchAll(/&( \[data-view-id='(\w+)'\]| li\[data-inbox\]) \{([^}]*)\}/g),
  ];
  const hues = new Map<string, string>();
  for (const [, , id, body] of rules) {
    const hue = /--rd-view-h: (\d+)/.exec(body!)?.[1];
    if (hue) hues.set(id ?? 'inbox', hue);
    const colour = /--rd-view: ([^;]+);/.exec(body!)?.[1];
    if (id && colour) expect(colour).toBe(`var(--view-${id})`);
  }
  expect([...hues.keys()].sort()).toEqual([
    'anytime',
    'assigned',
    'inbox',
    'notes',
    'today',
    'upcoming',
  ]);
  for (const [view, hue] of hues) {
    const own = oklch(view === 'inbox' ? 'inbox' : `view-${view}`, 'light')[2];
    expect(Math.abs(own - Number(hue)), `${view}'s hue at rest (${hue}, ${own})`).toBeLessThan(10);
  }
});

test('the watch titles its pages in the app’s dark colours', () => {
  const watch = read(WATCH);
  for (const view of ['inbox', 'today', 'upcoming']) {
    const name = `View${view[0]!.toUpperCase()}${view.slice(1)}`;
    const hex = new RegExp(`^private val ${name} = Color\\(0xFF(\\w{6})\\)$`, 'm').exec(watch)?.[1];
    expectSame('Watch', hex, view, 'dark');
    expect(watch).toContain(`Page.${view.toUpperCase()} -> ${name}`);
  }
});

// The one function each app takes a view's colour from.
test.each([
  ['Android', `${ANDROID}/ui/Theme.kt`, (v: string) => `"${v}" -> t.${tokenOf(v)}`],
  ['iPhone', `${IOS}/Look/Parts.swift`, (v: string) => `case "${v}": Tone.${tokenOf(v)}`],
])('%s: every view it can show has its colour', (_, file, line) => {
  // (Get started's page is the web's alone.)
  for (const view of VIEWS.filter((v) => v !== 'start')) expect(read(file)).toContain(line(view));
});

/** Which view an icon stands for where a page or a row is drawn, by its name in each app. */
const KOTLIN_ICONS: Record<string, string> = {
  Inbox: 'inbox',
  CalendarCheck: 'today',
  CalendarRange: 'upcoming',
  Layers: 'anytime',
  Sofa: 'someday',
  UserRoundCheck: 'assigned',
  NotebookText: 'notes',
};
const SWIFT_ICONS: Record<string, string> = {
  calendarCheck: 'today',
  calendarRange: 'upcoming',
  area: 'anytime',
  someday: 'someday',
  assigned: 'assigned',
  description: 'notes',
};

test('Android: every page’s header and every row draws its view’s icon in its colour', () => {
  const wrong: string[] = [];
  const seen = new Set<string>();
  const head = new RegExp(
    String.raw`PageHead\((?:[^()]|\([^()]*\))*?LucidePaths\.(${Object.keys(KOTLIN_ICONS).join('|')}),\s*([^\n,]+)`,
    'g',
  );
  for (const { path, text } of sources(ANDROID, '.kt')) {
    for (const [, icon, colour] of text.matchAll(head)) {
      const view = KOTLIN_ICONS[icon!]!;
      seen.add(view);
      const right = view === 'inbox' ? ['.inbox'] : [`.view("${view}")`, '.view(kind.key)'];
      if (
        !right.some((r) =>
          new RegExp(`^(?:c|LocalColors\\.current)${r.replace(/[.()]/g, '\\$&')}`).test(colour!),
        )
      )
        wrong.push(`${path}: ${icon} in ${colour}`);
    }
    if (/inbox\)? (?:-> )?c\.info\b/.test(text)) wrong.push(`${path}: the Inbox in \`info\``);
  }
  // (The scan still finds the headers it is for.)
  expect([...seen].sort()).toEqual(['inbox', ...VIEWS.filter((v) => v !== 'start')].sort());

  const rows = read(`${ANDROID}/ui/BrowseRows.kt`);
  for (const part of ['smartRows', 'viewRows']) {
    const from = rows.indexOf(`private val ${part}`);
    if (!/mono \?: c\.view\(/.test(rows.slice(from, rows.indexOf('\n}\n', from))))
      wrong.push(`BrowseRows.kt: ${part}`);
  }
  if (!read(`${ANDROID}/ui/BarPlaces.kt`).includes('mono ?: c.view(choice.value)'))
    wrong.push('BarPlaces.kt: PlaceMark');
  expect(wrong).toEqual([]);
});

test('iPhone: every page’s header and every row draws its view’s icon in its colour', () => {
  const wrong: string[] = [];
  const seen = new Set<string>();
  const glyph = new RegExp(
    String.raw`Glyph\((?:tabs == nil \? \.calendar : )?\.(${Object.keys(SWIFT_ICONS).join('|')}), \d+\)\s*\.foregroundStyle\(([^\n]*)`,
    'g',
  );
  for (const { path, text } of sources(`${IOS}/Screens`, '.swift')) {
    // The screens that draw views; elsewhere the same glyphs mean other things.
    if (
      !/^(?:Browse|Favourites|Gathered|Today|Upcoming|Calendar|CalendarDays)View\.swift$/.test(path)
    )
      continue;
    for (const [, icon, colour] of text.matchAll(glyph)) {
      const view = SWIFT_ICONS[icon!]!;
      // Browse's New menu: an area to make, not Anytime.
      if (path === 'BrowseView.swift' && icon === 'area') continue;
      seen.add(view);
      if (!colour!.startsWith(`Tone.view("${view}")`) && !colour!.startsWith('Tone.view(value)'))
        wrong.push(`${path}: ${icon} in ${colour}`);
    }
  }
  expect([...seen].sort()).toEqual(VIEWS.filter((v) => v !== 'start').sort());
  expect(wrong).toEqual([]);

  // Where the icon is a variable: Browse's Today and Upcoming, and search's recent places.
  const browse = read(`${IOS}/Screens/BrowseView.swift`);
  const smart = browse.slice(browse.indexOf('ForEach(browse.smart)'));
  expect(/Glyph\(icon, \d+\)\.foregroundStyle\(([^\n]*)\)/.exec(smart)?.[1]).toBe(
    'Tone.view(smart.view)',
  );
  const search = read(`${IOS}/Screens/SearchView.swift`);
  expect(search).toMatch(
    /func built\([^\n]*\n[^}]*?Glyph\(icon, 18\)\.foregroundStyle\(Tone\.view\(view\)\)/,
  );
  for (const [icon, view] of [
    ['calendarCheck', 'today'],
    ['calendarRange', 'upcoming'],
    ['assigned', 'assigned'],
  ])
    expect(search).toContain(`.${icon}, "${view}")`);
});
