/**
 * The native Android app's theme, generated from the web app's CSS (YAFjltcK): one source of
 * truth for the design tokens, no hand-copied values.
 *
 *   pnpm tokens:android          writes app/src/main/java/com/ensydo/nativeapp/ui/tokens/Tokens.kt
 *   pnpm tokens:android:check    exits 1, naming the tokens that changed, when the file is stale
 *
 * How: the CSS the web app loads (apps/web/src/routes/*.css, in +layout.svelte's order) is
 * compiled with Tailwind v4 (@tailwindcss/node, so @import and @theme resolve) and loaded into
 * headless Chromium (Playwright). Chromium does the maths: every value is read back with
 * getComputedStyle on probe elements, colours are converted to 8-bit sRGB by painting them on a
 * canvas (oklch, color-mix, var() chains and alpha included), lengths and times come out as px
 * and seconds. Only the token *names* come from the source text; a name that doesn't resolve
 * fails the run, nothing falls back to a default.
 *
 * Needs the web app's dependencies (pnpm install) and Playwright's Chromium (CI's Playwright
 * image; locally `pnpm --filter @ensydo/web exec playwright install chromium`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bezier,
  COMMAND,
  diff,
  ms,
  px,
  render,
  TINT_FIELDS,
  type Model,
  type ShadowLayer,
  type TintTone,
} from './kotlin.ts';

const root = resolve(import.meta.dirname, '../../../..');
const routes = join(root, 'apps/web/src/routes');
const OUT = join(
  root,
  'apps/android/native/app/src/main/java/com/ensydo/nativeapp/ui/tokens/Tokens.kt',
);

// The web app's own dependencies: this folder has none of its own.
const web = createRequire(join(root, 'apps/web/package.json'));
const tailwind = createRequire(web.resolve('@tailwindcss/vite'))('@tailwindcss/node') as {
  compile: (
    css: string,
    opts: { base: string; onDependency: (p: string) => void },
  ) => Promise<{ build: (candidates: string[]) => string }>;
};
const { chromium } = web('@playwright/test') as typeof import('@playwright/test');

// -- What to read ------------------------------------------------------------------------------

/** Settings › Appearance's per-device choices (lib/appearance.ts `Density`, `TextSize`). */
const DENSITIES = ['compact', 'normal', 'roomy'];
const TEXT_SIZES = ['xsmall', 'small', 'normal', 'large', 'xlarge'];
/** The shadows of layout.css "Shadows" that mean something in Kotlin (not the drop-shadow filter). */
const SHADOWS = ['raised', 'float', 'float-up'];

const read = (f: string) => readFileSync(join(routes, f), 'utf8');

/** The files the app imports, in its order (+layout.svelte). */
function cssFiles(): string[] {
  const files = [...read('+layout.svelte').matchAll(/import '\.\/([\w-]+\.css)'/g)].map(
    (m) => m[1]!,
  );
  if (!files.includes('layout.css')) throw new Error('+layout.svelte no longer imports layout.css');
  return files;
}

/** The text of every file layout.css pulls in or the app loads, to find the names. */
function sources(files: string[]): string {
  return [...new Set([...files, 'tints.css', 'kit.css'])].map(read).join('\n');
}

function names(src: string, prefix: string, skip: (n: string) => boolean = () => false): string[] {
  const re = new RegExp(`(?<![\\w-])--${prefix}-([a-z0-9]+(?:-[a-z0-9]+)*)\\s*:`, 'g');
  return [...new Set([...src.matchAll(re)].map((m) => m[1]!))].filter((n) => !skip(n));
}

// -- The browser -------------------------------------------------------------------------------

/** Runs in the page (no imports, no types the stripper would leave behind). */
function inPage(arg: {
  classes: Record<string, { css: string; props: string[]; pointer?: string; body?: string }>;
  hues: number[];
  strengths: string[];
  selectors: string[];
  fields: readonly string[];
  tintClasses: Record<string, string>;
  shadows: string[];
  textSizes: string[];
  backgrounds: { light: string[]; dark: string[] };
}) {
  const html = document.documentElement;
  const holder = document.createElement('div');
  const probe = document.createElement('div');
  const probe2 = document.createElement('div');
  holder.append(probe);
  document.body.append(holder, probe2);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  const bytes = (color: string): number[] => {
    const read = (prior: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = prior;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const a = read('#000000');
    const b = read('#ffffff');
    if (a.join() !== b.join()) throw new Error(`the canvas can't read the colour ${color}`);
    return a;
  };
  // A computed colour as 0xAARRGGBB: the colour at full opacity (relative colour syntax keeps
  // the unpremultiplied channels the canvas would round away at low alpha), and the alpha.
  const argb = (computed: string): number => {
    probe2.style.color = `rgb(from ${computed} r g b / 1)`;
    const [r, g, b] = bytes(getComputedStyle(probe2).color);
    probe2.style.color = `rgb(from ${computed} calc(alpha * 255) 0 0 / 1)`;
    const a = bytes(getComputedStyle(probe2).color)[0]!;
    return ((a << 24) | (r! << 16) | (g! << 8) | b!) >>> 0;
  };

  // A custom property as a colour, or null when it isn't one (invalid as a colour, so the
  // probe inherits its parent's: told apart by two different parents).
  const colorOf = (name: string): number | null => {
    const read = (parent: string) => {
      holder.style.color = parent;
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    const a = read('rgb(1, 2, 3)');
    const b = read('rgb(4, 5, 6)');
    return a === b ? argb(a) : null;
  };

  const declared: string[] = [];
  const ROOTS = new Set([':root', ':host', '.dark', 'html', 'html.dark']);
  // Declarations after a nested rule (Tailwind's @supports fallbacks for color-mix) come as
  // CSSNestedDeclarations of their own: so the parent's selector decides, down the nesting.
  const walk = (rules: CSSRuleList, ok: boolean) => {
    for (const r of rules) {
      const own =
        r instanceof CSSStyleRule
          ? r.selectorText
              .split(',')
              .every((s) => ROOTS.has(s.trim()) || arg.selectors.includes(s.trim()))
          : ok;
      if (r instanceof CSSStyleRule || r.constructor.name === 'CSSNestedDeclarations') {
        if (own)
          for (const p of (r as CSSStyleRule).style)
            if (p.startsWith('--') && !declared.includes(p)) declared.push(p);
      }
      if ('cssRules' in r)
        walk((r as CSSGroupingRule).cssRules, r instanceof CSSStyleRule ? own : ok);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules, false);

  const read = (theme: 'light' | 'dark') => {
    html.classList.toggle('dark', theme === 'dark');
    const colors: Record<string, number | null> = {};
    for (const p of declared) colors[p.slice(2)] = colorOf(p);
    return colors;
  };
  const light = read('light');
  const dark = read('dark');
  // Settings › Appearance › Page colour (synced): each one but the default, as
  // html[data-light-bg] / html[data-dark-bg] sets it in its theme.
  const pages: Record<'light' | 'dark', Record<string, Record<string, number | null>>> = {
    light: {},
    dark: {},
  };
  for (const theme of ['light', 'dark'] as const) {
    const attr = theme === 'light' ? 'lightBg' : 'darkBg';
    for (const name of arg.backgrounds[theme]) {
      html.dataset[attr] = name;
      pages[theme][name] = read(theme);
      delete html.dataset[attr];
    }
  }

  // List colours: one element per hue and strength, one class per tone.
  const tint = (theme: 'light' | 'dark') => {
    html.classList.toggle('dark', theme === 'dark');
    const out: Record<string, Record<string, number>[]> = {};
    for (const s of arg.strengths) {
      out[s] = arg.hues.map((h) => {
        const el = document.createElement('div');
        el.className = `tint-h-${h} tint-${s}`;
        const tones: Record<string, number> = {};
        for (const f of arg.fields) {
          const t = document.createElement('div');
          t.className = arg.tintClasses[f]!;
          el.append(t);
        }
        document.body.append(el);
        arg.fields.forEach((f, i) => {
          const t = el.children[i] as HTMLElement;
          const cs = getComputedStyle(t);
          tones[f] = argb(f === 'fill' || f === 'solid' ? cs.backgroundColor : cs.color);
        });
        el.remove();
        return tones;
      });
    }
    return out;
  };
  const tl = tint('light');
  const td = tint('dark');

  // Lengths, times and curves: one element per class, its properties read back. The pointer
  // attribute is set for the ones that depend on it.
  html.classList.remove('dark');
  const styles: Record<string, string> = {};
  for (const [key, spec] of Object.entries(arg.classes)) {
    if (spec.pointer) html.dataset.pointer = spec.pointer;
    document.body.style.lineHeight = spec.body ?? '';
    const el = document.createElement('div');
    el.className = spec.css;
    document.body.append(el);
    const cs = getComputedStyle(el);
    for (const p of spec.props) styles[`${key}|${p}`] = cs.getPropertyValue(p);
    el.remove();
    html.dataset.pointer = 'mouse';
  }
  document.body.style.lineHeight = '';
  // Shadows and the veil's two numbers: box-shadow is computed per layer (colour, offsets, blur,
  // spread); the veil's are plain custom properties, read as written.
  const shadows: Record<string, Record<string, string>> = { light: {}, dark: {} };
  const veil: Record<string, string> = {};
  for (const theme of ['light', 'dark'] as const) {
    html.classList.toggle('dark', theme === 'dark');
    for (const n of arg.shadows) {
      probe2.style.boxShadow = `var(--shadow-${n})`;
      shadows[theme]![n] = getComputedStyle(probe2).boxShadow;
    }
    veil[`darken-${theme}`] = getComputedStyle(html).getPropertyValue('--veil-darken').trim();
  }
  veil.rows = getComputedStyle(html).getPropertyValue('--recede-rows').trim();
  html.classList.remove('dark');
  // Settings › Appearance, per device: the root font size per text size ('normal' is no attribute).
  const rootText: Record<string, string> = {};
  for (const t of arg.textSizes) {
    if (t !== 'normal') html.dataset.text = t;
    rootText[t] = getComputedStyle(html).fontSize;
    delete html.dataset.text;
  }
  return {
    shadows,
    veil,
    rootText,
    colors: { declared, light, dark },
    pages,
    tints: { light: tl, dark: td },
    styles,
    gamutP3: matchMedia('(color-gamut: p3)').matches,
  };
}

/**
 * The Chromium of the repo's pinned Playwright when it's installed (CI's image); else the system
 * Chrome (CHROME_BIN / CHROME_PATH), whose rounding may differ in the last bit: `--check` allows
 * for that (kotlin.ts `within`).
 */
async function launch() {
  try {
    return await chromium.launch();
  } catch (err) {
    const exe = process.env.CHROME_BIN || process.env.CHROME_PATH;
    if (!exe) throw err;
    console.log(`Playwright's Chromium isn't installed; using ${exe}`);
    return await chromium.launch({ executablePath: exe });
  }
}

// -- The model ---------------------------------------------------------------------------------

async function build(): Promise<Model> {
  const files = cssFiles();
  const src = sources(files);
  const layout = read('layout.css');

  const text = names(src, 'text', (n) => n === 'k' || n.includes('--'));
  const radius = names(layout, 'radius');
  const eases = names(src, 'ease');
  const motions = names(src, 'motion');
  const controls = [...src.matchAll(/(?<![\w-])--spacing-control(?:-([a-z]+))?\s*:/g)].map(
    (m) => m[1] ?? '',
  );
  const hues = names(read('tints.css'), 'tint-l')
    .map(Number)
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => a - b);
  const weights = ['light', 'normal', 'medium', 'semibold', 'bold'];
  const strengths = ['vivid', 'soft', 'gray'];
  for (const [what, list] of Object.entries({ text, radius, eases, motions, controls, hues }))
    if (!list.length) throw new Error(`no ${what} tokens found in the CSS: has it moved?`);
  if (new Set(controls).size !== controls.length) throw new Error('duplicate --spacing-control-*');

  const tintClasses: Record<string, string> = {
    fill: 'bg-tint',
    ink: 'text-tint',
    chip: 'text-tint-chip',
    solid: 'bg-tint-solid',
    on: 'text-tint-on',
    onText: 'text-tint-on-text',
    onSolid: 'text-tint-on-solid',
  };
  const classes: Record<string, { css: string; props: string[]; pointer?: string; body?: string }> =
    {};
  const used: string[] = ['w-1'];
  const add = (key: string, css: string, props: string[], pointer?: string, body?: string) => {
    classes[key] = { css, props, pointer, body };
    for (const c of css.split(' ')) if (!used.includes(c)) used.push(c);
  };
  add('spacing', 'w-1', ['width']);
  for (const n of text) {
    add(`text-${n}`, `text-${n}`, ['font-size', 'line-height']);
    // The same with an inherited line height of 2 (a number: it scales with the size): a size
    // whose line height moves with it has none of its own (the app's preflight sets 1.5).
    add(`inherit:text-${n}`, `text-${n}`, ['line-height'], undefined, '2');
  }
  for (const n of weights) add(`font-${n}`, `font-${n}`, ['font-weight']);
  for (const n of ['', ...radius]) {
    const c = n ? `rounded-${n}` : 'rounded';
    // Tailwind's bare `rounded` is --radius-sm; the base --radius is read through rounded-lg.
    if (n) add(c, c, ['border-top-left-radius']);
  }
  for (const n of controls) {
    const c = `h-control${n ? `-${n}` : ''}`;
    add(`touch:${c}`, c, ['height'], 'touch');
    add(`mouse:${c}`, c, ['height'], 'mouse');
  }
  for (const n of eases) add(`ease-${n}`, `ease-${n}`, ['transition-timing-function']);
  for (const n of motions) add(`motion-${n}`, '', ['transition-duration']);
  // The base corner and the motion durations are custom properties, not utilities: elements
  // whose inline style reads them are set up below by their own classes.
  const compiled: string[] = [];
  for (const f of files) {
    const c = await tailwind.compile(read(f), { base: routes, onDependency: () => {} });
    compiled.push(
      c.build(
        f === 'layout.css'
          ? [
              ...used,
              ...Object.values(tintClasses),
              ...strengths.map((s) => `tint-${s}`),
              ...hues.map((h) => `tint-h-${h}`),
            ]
          : [],
      ),
    );
  }
  const css = compiled.join('\n');
  for (const c of used) {
    // Every regex metacharacter escaped (backslash included), so a utility's name is matched literally.
    const esc = c.replace(/[\\^$.*+?()[\]{}|:/]/g, '\\$&');
    if (!new RegExp(`\\.${esc}(?![\\w-])`).test(css))
      throw new Error(`Tailwind has no utility ${c}: a token was renamed or removed in the CSS`);
  }

  // The page colours (appearance.ts BACKGROUNDS, DEFAULT_BACKGROUND): the default has no rule in
  // layout.css, each other one an html[data-light-bg] / html[data-dark-bg] rule.
  const appearance = readFileSync(join(root, 'apps/web/src/lib/appearance.ts'), 'utf8');
  const defaults = /DEFAULT_BACKGROUND = \{ light: '(\w+)', dark: '(\w+)' \}/.exec(appearance);
  if (!defaults)
    throw new Error("appearance.ts no longer has DEFAULT_BACKGROUND = { light: '…', dark: '…' }");
  const backgrounds = {
    light: {
      default: defaults[1]!,
      others: [...layout.matchAll(/html:not\(\.dark\)\[data-light-bg='(\w+)'\]/g)].map(
        (m) => m[1]!,
      ),
    },
    dark: {
      default: defaults[2]!,
      others: [...layout.matchAll(/html\.dark\[data-dark-bg='(\w+)'\]/g)].map((m) => m[1]!),
    },
  };
  const named = /BACKGROUNDS = \{([\s\S]*?)\n\} as const/.exec(appearance)?.[1] ?? '';
  for (const theme of ['light', 'dark'] as const) {
    const block = new RegExp(`${theme}: \\[([\\s\\S]*?)\\]`).exec(named)?.[1] ?? '';
    const names = [...block.matchAll(/name: '(\w+)'/g)].map((m) => m[1]!);
    const ours = [backgrounds[theme].default, ...backgrounds[theme].others];
    if (!names.length || names.sort().join() !== [...ours].sort().join())
      throw new Error(
        `appearance.ts BACKGROUNDS.${theme} (${names.join(', ')}) and layout.css's rules with the default (${ours.join(', ')}) differ`,
      );
  }

  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(
      `<!doctype html><html lang="en" data-accent="ensydo" data-motion="full" data-pointer="mouse" data-glass><head><meta charset="utf-8"><style>${css}</style></head><body data-cards></body></html>`,
    );
    // The motion durations and the base corner are plain custom properties: a probe each.
    await page.evaluate(
      ({ motions }) => {
        const style = document.createElement('style');
        style.textContent =
          `.p-base-radius{border-top-left-radius:var(--radius)}` +
          `.p-primary-label{font-weight:var(--primary-label-weight)}` +
          motions.map((n) => `.p-motion-${n}{transition-duration:var(--motion-${n})}`).join('');
        document.head.append(style);
      },
      { motions },
    );
    for (const n of motions) classes[`motion-${n}`]!.css = `p-motion-${n}`;
    classes['primary-label-weight'] = { css: 'p-primary-label', props: ['font-weight'] };
    classes['radius'] = { css: 'p-base-radius', props: ['border-top-left-radius'] };

    const got = (await page.evaluate(inPage, {
      classes,
      hues,
      strengths,
      selectors: [
        ":root[data-accent='ensydo']",
        "[data-accent='ensydo']",
        ".dark[data-accent='ensydo']",
        ".dark [data-accent='ensydo']",
        // A board's cards (View options › Cards): the body is one, so its colours resolve.
        '[data-cards]',
        '.dark [data-cards]',
      ],
      fields: TINT_FIELDS,
      tintClasses,
      shadows: SHADOWS,
      textSizes: TEXT_SIZES,
      backgrounds: { light: backgrounds.light.others, dark: backgrounds.dark.others },
    })) as unknown as {
      shadows: Record<'light' | 'dark', Record<string, string>>;
      veil: Record<string, string>;
      rootText: Record<string, string>;
      colors: {
        declared: string[];
        light: Record<string, number | null>;
        dark: Record<string, number | null>;
      };
      pages: Record<'light' | 'dark', Record<string, Record<string, number | null>>>;
      tints: Record<'light' | 'dark', Record<string, Record<string, number>[]>>;
      styles: Record<string, string>;
      gamutP3: boolean;
    };
    // A task row's padding per density, at a phone's width (wider, the desktop's rows) and the
    // 16px root. 'normal' is no attribute.
    await page.setViewportSize({ width: 412, height: 900 });
    const rowPadding = await page.evaluate((densities: string[]) => {
      const html = document.documentElement;
      const probe = document.createElement('div');
      probe.style.paddingTop = 'var(--task-row-pt)';
      probe.style.paddingBottom = 'var(--task-row-pb)';
      document.body.append(probe);
      const out: Record<string, [string, string]> = {};
      for (const d of densities) {
        if (d !== 'normal') html.dataset.density = d;
        const cs = getComputedStyle(probe);
        out[d] = [cs.paddingTop, cs.paddingBottom];
        delete html.dataset.density;
      }
      probe.remove();
      return out;
    }, DENSITIES);
    if (got.gamutP3)
      throw new Error(
        'this Chromium reports color-gamut: p3, where tints.css uses its wider chroma: run it where the display is sRGB (headless)',
      );

    // Colours: the names both themes resolve, minus the per-hue tint numbers (the tint tables).
    const perHue = /^tint-(?:[a-z-]+-)?\d+$/;
    const colorNames: string[] = [];
    const skipped: string[] = [];
    for (const n of Object.keys(got.colors.light)) {
      const l = got.colors.light[n];
      const d = got.colors.dark[n];
      if (perHue.test(n) || n.startsWith('color-') || n.startsWith('tw-')) continue;
      if ((l === null) !== (d === null))
        throw new Error(`--${n} is a colour in one theme and not in the other`);
      if (l === null) skipped.push(n);
      else colorNames.push(n);
    }
    const expected =
      `background foreground card card-foreground popover popover-foreground primary primary-foreground primary-text secondary muted muted-foreground accent border input ring destructive success warning info today inbox view-today view-upcoming view-anytime view-someday view-assigned view-start view-notes subtle-foreground fill-quiet outline state state-foreground selection link highlight destructive-soft scrim segment-on`.split(
        ' ',
      );
    const missing = expected.filter((n) => !colorNames.includes(n));
    if (missing.length) throw new Error(`colour tokens that didn't resolve: ${missing.join(', ')}`);

    const style = (key: string, prop: string): string => {
      const v = got.styles[`${key}|${prop}`];
      if (v === undefined || v === '') throw new Error(`no ${prop} for ${key}`);
      return v;
    };
    const record = <T>(list: string[], f: (n: string) => T): Record<string, T> =>
      Object.fromEntries(list.map((n) => [n, f(n)]));

    const textSizes = record(
      text.map((n) => `text-${n}`),
      (n) => px(style(n, 'font-size')),
    );
    const lineHeights: Record<string, number> = {};
    for (const n of text) {
      const v = style(`text-${n}`, 'line-height');
      if (v !== 'normal' && v === style(`inherit:text-${n}`, 'line-height'))
        lineHeights[`text-${n}`] = px(v);
    }
    for (const n of SHADOWS)
      if (!new RegExp(`--shadow-${n}\\s*:`).test(layout))
        throw new Error(`--shadow-${n} is no longer defined in layout.css`);
    const shadowLayers = (css: string): ShadowLayer[] => {
      // Computed: `rgba(0, 0, 0, 0.12) 0px 1px 2px 0px, rgba(…) 0px 10px 20px 0px`
      const layers = [
        ...css.matchAll(
          /rgba?\(([^)]*)\)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+(-?[\d.]+)px/g,
        ),
      ].map((m) => {
        const [r, g, b, a = '1'] = m[1]!.split(',').map((s) => Number(s.trim()));
        return {
          x: Number(m[2]),
          y: Number(m[3]),
          blur: Number(m[4]),
          spread: Number(m[5]),
          color: (((Math.round(a! * 255) << 24) | (r! << 16) | (g! << 8) | b!) >>> 0) as number,
        };
      });
      if (!layers.length || css.includes('inset')) throw new Error(`can't read the shadow: ${css}`);
      return layers;
    };
    const percent = (v: string | undefined): number => {
      const n = parseFloat(v ?? '');
      if (!(n > 0)) throw new Error(`the veil's --veil-darken / --recede-rows is ${v}`);
      return v!.endsWith('%') ? n / 100 : n;
    };
    for (const d of DENSITIES.filter((d) => d !== 'normal'))
      if (!layout.includes(`html[data-density='${d}']`))
        throw new Error(`layout.css no longer has html[data-density='${d}']`);
    for (const t of TEXT_SIZES.filter((t) => t !== 'normal'))
      if (!layout.includes(`html[data-text='${t}']`))
        throw new Error(`layout.css no longer has html[data-text='${t}']`);
    const motion = await import(
      pathToFileURL(join(root, 'apps/web/src/lib/motion/tokens.ts')).href
    );
    const controlList = controls.map((n) => `control${n ? `-${n}` : ''}`);
    const model: Model = {
      shadows: {
        light: Object.fromEntries(SHADOWS.map((n) => [n, shadowLayers(got.shadows.light[n]!)])),
        dark: Object.fromEntries(SHADOWS.map((n) => [n, shadowLayers(got.shadows.dark[n]!)])),
      },
      veil: {
        darkenLight: percent(got.veil['darken-light']),
        darkenDark: percent(got.veil['darken-dark']),
        rows: percent(got.veil.rows),
      },
      motionDurations: {
        ...motion.MOTION,
        ...Object.fromEntries(Object.entries(motion.DONE_MS).map(([k, v]) => [`done-${k}`, v])),
        unfold: motion.UNFOLD_MS,
      },
      motionEasings: Object.fromEntries(
        Object.entries(motion.EASE as Record<string, string>).map(([k, v]) => [
          `ease-${k}`,
          bezier(v),
        ]),
      ),
      rowPadding: Object.fromEntries(
        DENSITIES.map((d) => [d, rowPadding[d]!.map(px) as [number, number]]),
      ),
      textScale: Object.fromEntries(TEXT_SIZES.map((t) => [t, px(got.rootText[t]!) / 16])),
      colorNames,
      light: Object.fromEntries(colorNames.map((n) => [n, got.colors.light[n]!])),
      dark: Object.fromEntries(colorNames.map((n) => [n, got.colors.dark[n]!])),
      pages: Object.fromEntries(
        (['light', 'dark'] as const).map((theme) => [
          theme,
          {
            default: backgrounds[theme].default,
            others: Object.fromEntries(
              backgrounds[theme].others.map((name) => {
                const all = got.pages[theme][name]!;
                const base = got.colors[theme];
                // Only what the page colour changes (the page and what's mixed from it).
                const changed = colorNames.filter((n) => all[n] !== base[n]);
                if (!changed.includes('background'))
                  throw new Error(`the ${theme} page colour ${name} doesn't change --background`);
                return [name, Object.fromEntries(changed.map((n) => [n, all[n]!]))];
              }),
            ),
          },
        ]),
      ) as Model['pages'],
      hues,
      strengths,
      tints: { light: tones(got.tints.light), dark: tones(got.tints.dark) },
      textSizes,
      lineHeights,
      weights: record([...weights.map((n) => `font-${n}`), 'primary-label-weight'], (n) =>
        Number(style(n, 'font-weight')),
      ),
      spacing: { spacing: px(style('spacing', 'width')) / 1 },
      controlsTouch: Object.fromEntries(
        controlList.map((n) => [n, px(style(`touch:h-${n}`, 'height'))]),
      ),
      controlsMouse: Object.fromEntries(
        controlList.map((n) => [n, px(style(`mouse:h-${n}`, 'height'))]),
      ),
      radii: {
        radius: px(style('radius', 'border-top-left-radius')),
        ...record(
          radius.map((n) => `radius-${n}`),
          (n) => px(style(`rounded-${n.slice(7)}`, 'border-top-left-radius')),
        ),
      },
      durations: record(
        motions.map((n) => `motion-${n}`),
        (n) => ms(style(n, 'transition-duration')),
      ),
      easings: record(
        eases.map((n) => `ease-${n}`),
        (n) => bezier(style(n, 'transition-timing-function')),
      ),
    };
    // A zero where a size is expected is a token the CSS no longer defines.
    for (const [group, vals] of Object.entries({
      textSizes: model.textSizes,
      radii: model.radii,
      controlsTouch: model.controlsTouch,
      controlsMouse: model.controlsMouse,
      durations: model.durations,
      spacing: model.spacing,
    }))
      for (const [n, v] of Object.entries(vals))
        if (!(v > 0)) throw new Error(`${group}.${n} resolved to ${v}: is the token defined?`);
    if (skipped.length)
      console.log(
        `${skipped.length} custom properties are not colours (lengths, times, shadows, layers): left out`,
      );
    return model;
  } finally {
    await browser.close();
  }
}

function tones(by: Record<string, Record<string, number>[]>): Record<string, TintTone[]> {
  return Object.fromEntries(
    Object.entries(by).map(([s, list]) => [s, list.map((t) => t as unknown as TintTone)]),
  );
}

// -- Main --------------------------------------------------------------------------------------

async function main(argv: string[]): Promise<number> {
  const check = argv.includes('--check');
  const fresh = render(await build());
  const rel = OUT.slice(root.length + 1);
  if (check) {
    if (!existsSync(OUT)) {
      console.error(`${rel} doesn't exist. Run \`${COMMAND}\` and commit it.`);
      return 1;
    }
    const lines = diff(readFileSync(OUT, 'utf8'), fresh);
    if (!lines.length) {
      console.log(`${rel} is up to date with apps/web/src/routes/*.css`);
      return 0;
    }
    console.error(
      `${rel} no longer matches apps/web/src/routes/*.css (${lines.length} difference${lines.length === 1 ? '' : 's'}):`,
    );
    for (const l of lines.slice(0, 60)) console.error(l);
    if (lines.length > 60) console.error(`  … and ${lines.length - 60} more`);
    console.error(
      `\nThe Android theme is generated from the web's CSS tokens. Run \`${COMMAND}\` and commit the result.`,
    );
    return 1;
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, fresh);
  console.log(`wrote ${rel}`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
