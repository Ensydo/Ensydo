import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LOOKS,
  changed,
  colourTokens,
  hexToOklch,
  onAccent,
  step,
  copyBlock,
  defaults,
  load,
  overrideCss,
  oklchText,
  pageColour,
  save,
  set,
  sharedTokens,
  themeTokens,
} from './islands-tune.js';

const css = readFileSync(new URL('../../../routes/islands.css', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../../../routes/layout.css', import.meta.url), 'utf8');

/** The declarations of the first rule whose selector is exactly `selector` (and, given `key`,
 * that declares it) */
function block(source: string, selector: string, key?: string): Map<string, string> {
  let at = source.indexOf(`\n${selector} {`);
  while (key && at > -1 && !source.slice(at, source.indexOf('\n}', at)).includes(`${key}:`))
    at = source.indexOf(`\n${selector} {`, at + 1);
  expect(at, selector).toBeGreaterThan(-1);
  const body = source.slice(source.indexOf('{', at) + 1, source.indexOf('\n}', at));
  const out = new Map<string, string>();
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const colon = decl.indexOf(':');
    if (colon < 0) continue;
    out.set(
      decl.slice(0, colon).trim(),
      decl
        .slice(colon + 1)
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }
  return out;
}

/** The app's float shadow as layout.css declares it for `selector` (":root" or ".dark"), its
 * var(--shadow-raised) written out: what the tuner's shadows start from */
function floatShadow(selector: string, key = '--shadow-float') {
  return block(layout, selector, key).get(key)!;
}

describe('islands tuner', () => {
  it("starts from islands.css's own values, so an untouched tuner changes nothing", () => {
    const d = defaults();
    const light = block(css, 'html[data-islands]');
    // (The shadow is the app's, layout.css "Shadows"; the islands take it from there.)
    expect(light.get('--island-shadow')).toBe('var(--island-ring), var(--shadow-float)');
    light.set('--shadow-float', floatShadow(':root'));
    // (Its drop-shadow twin, which must draw the same: a test of layout.css too)
    light.set('--shadow-float-drop', floatShadow(':root', '--shadow-float-drop'));
    for (const [k, v] of [...themeTokens(d.light), ...sharedTokens(d)]) {
      expect(v, k).toBe(light.get(k));
    }
    expect(`${d.duration}ms`).toBe(light.get('--island-dur'));
    const dark = block(css, 'html.dark[data-islands]');
    dark.set('--shadow-float', floatShadow('.dark'));
    dark.set('--shadow-float-drop', floatShadow('.dark', '--shadow-float-drop'));
    for (const [k, v] of themeTokens(d.dark)) {
      if (dark.has(k)) expect(v, k).toBe(dark.get(k));
      // What dark doesn't declare it takes from light
      else expect(v, k).toBe(light.get(k));
    }
    expect(block(css, "html[data-islands] [data-testid='task-sheet']").get('--sheet-scrim')).toBe(
      String(d.dark.sheetScrim),
    );
    expect(
      block(css, "html[data-islands][data-glass]:not(.dark) [data-testid='task-sheet']").get(
        '--sheet-scrim',
      ),
    ).toBe(String(d.light.sheetScrim));
    const pills = block(
      css,
      "html[data-islands][data-glass-phone]:not(.dark)\n  :is([data-testid='nav-bar'], [data-list-pane] > [data-page-top] > header)",
    );
    expect(pills.get('--island-bg')).toBe(
      'color-mix(in oklab, var(--background) 78%, var(--background))',
    );
    // The base colour: layout.css's --background, light and dark
    expect(pageColour(d.light.page)).toBe(block(layout, ':root').get('--background'));
    expect(pageColour(d.dark.page)).toBe(block(layout, '.dark').get('--background'));
    expect(pills.get('--island-rim')).toBe(`inset 0 1px 0 rgb(0 0 0 / ${d.phonePill.edge})`);
    expect(changed(d)).toEqual([]);
  });

  it('writes what was tuned into both the page and the copied block', () => {
    const t = defaults();
    set(t, 'light.greyL', -0.01);
    set(t, 'light.shadows.1.blur', 12);
    set(t, 'dark.greyH', 250);
    set(t, 'dark.greyC', 0.01);
    expect(changed(t)).toEqual(['light.greyL', 'light.shadows', 'dark.greyC', 'dark.greyH']);
    for (const out of [overrideCss(t), copyBlock(t)]) {
      expect(out).toContain('--island-base: oklab(from var(--background) calc(l - 0.01) a b);');
      expect(out).toContain('0 10px 12px rgb(0 0 0 / 0.11)');
      expect(out).toContain('--island-base: oklch(from var(--background) l calc(c + 0.01) 250);');
    }
    expect(copyBlock(t)).toMatch(/^\/\* islands tuner \(fqSwRzrC\): changed light\.greyL/);
  });

  it('keeps reduced motion instant', () => {
    expect(overrideCss(defaults())).toContain(
      "html[data-islands][data-tune-islands]:not([data-motion='reduced']) {\n  --island-dur: 250ms;",
    );
  });

  it('falls back to the defaults for what isn’t saved or can’t be read', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(load(store(null))).toEqual(defaults());
    expect(load(store('{oops'))).toEqual(defaults());
    const t = load(store(JSON.stringify({ radius: 14, light: { tint: 90 } })));
    expect(t.radius).toBe(14);
    expect(t.light.tint).toBe(90);
    expect(t.light.greyL).toBe(0);
    expect(t.dark).toEqual(defaults().dark);
    // A nested value alone keeps its siblings' defaults; values of the wrong kind are dropped
    const u = load(store(JSON.stringify({ light: { page: { h: 250 }, greyH: 40, tint: 'x' } })));
    expect(u.light.page).toEqual({ ...defaults().light.page, h: 250 });
    expect(u.light.greyH).toBe(40);
    expect(u.light.tint).toBe(defaults().light.tint);
  });

  it('saves only what was changed, so new defaults reach the rest', () => {
    const t = defaults();
    set(t, 'light.page.c', 0.004);
    set(t, 'radius', 14);
    let saved = '';
    save(t, { setItem: (_k: string, v: string) => (saved = v) });
    expect(JSON.parse(saved)).toEqual({ light: { page: { c: 0.004 } }, radius: 14 });
    expect(load({ getItem: () => saved })).toEqual(t);
  });

  it('puts the base colour on the page and into the copied block', () => {
    const t = defaults();
    set(t, 'light.page', { l: 0.99, c: 0.008, h: 80 });
    expect(overrideCss(t)).toContain('--background: rgb(255 251 246);');
    expect(copyBlock(t)).toContain(':root {\n  --background: rgb(255 251 246);\n}');
  });

  it('copies only what differs from what ships', () => {
    const t = defaults();
    set(t, 'light.page', { l: 0.995, c: 0.0035, h: 85 });
    expect(copyBlock(t)).toBe(
      [
        '/* islands tuner (fqSwRzrC): changed light.page.l, light.page.c, light.page.h */',
        '/* layout.css */',
        ':root {\n  --background: rgb(254 253 251);\n}',
      ].join('\n'),
    );
    set(t, 'dark.tint', 80);
    set(t, 'phonePill.edge', 0.1);
    const out = copyBlock(t);
    expect(out).toContain('html.dark[data-islands] {\n  --island-tint: 80%;\n}');
    expect(out).toContain('/* islands.css */');
    expect(out).toContain('--island-rim: inset 0 1px 0 rgb(0 0 0 / 0.1);');
    expect(out).toContain('linear-gradient(to bottom, rgb(0 0 0 / 0.1), transparent 50%)');
    expect(out).not.toContain('--shadow-float');
    expect(copyBlock(defaults())).toBe('/* islands tuner (fqSwRzrC): nothing changed */');
  });

  it("writes a look's accent and floating shadow, and nothing of it untouched", () => {
    expect(overrideCss(defaults())).not.toMatch(/--primary|--glass-float/);
    const t = LOOKS.find((l) => l.name === 'Graphite')!.make();
    const out = overrideCss(t);
    const graphite = oklchText(hexToOklch('#23262d'));
    expect(out).toContain(`--primary: ${graphite};`);
    expect(out).toContain('--primary-foreground: #ffffff;');
    expect(out).toContain(`--primary: ${oklchText(hexToOklch('#e6e7ea'))};`);
    expect(out).toContain('--primary-foreground: #16171a;');
    expect(out).toContain('--glass-float: 0 0 0 1px rgb(0 0 0 / 0.05)');
    expect(copyBlock(t)).toContain(`--primary: ${graphite};`);
    expect(changed(t)).toEqual(
      expect.arrayContaining(['light.accent', 'dark.accent', 'floatFollows']),
    );
  });

  it("starts the colour tokens from layout.css's own, so untouched they change nothing", () => {
    const d = defaults();
    for (const [theme, sel] of [
      ['light', ':root'],
      ['dark', '.dark'],
    ] as const) {
      const shipped = block(layout, sel);
      expect(step(d[theme].card), `${theme} card`).toBe(shipped.get('--card'));
      expect(step(d[theme].popover), `${theme} popover`).toBe(shipped.get('--popover'));
      expect(step(d[theme].sb.selected), `${theme} sidebar-accent`).toBe(
        shipped.get('--sidebar-accent'),
      );
      expect(colourTokens(d, theme)).toEqual([]);
      // The hover tint mixes the accent into layout.css's own --accent
      const t = defaults();
      t[theme].accentTint = 12;
      expect(colourTokens(t, theme)).toEqual([
        ['--accent', `color-mix(in oklab, var(--primary) 12%, ${shipped.get('--accent')})`],
      ]);
    }
    const out = overrideCss(d);
    for (const s of ['--primary', '--card', '--sidebar-accent', '--ring', 'sidebar-head']) {
      expect(out, s).not.toContain(s);
    }
    expect(out).not.toMatch(
      /--islands-gap|sidebar-inset|\[data-list-pane\] \{|sidebar-menu|::before|--muted-foreground/,
    );
  });

  it('puts a tuned accent on buttons, switches, the sidebar and the focus ring', () => {
    const t = defaults();
    t.light.accent = hexToOklch('#fe9864');
    const a = oklchText(t.light.accent);
    const out = overrideCss(t);
    for (const k of ['--primary', '--sidebar-primary', '--ring', '--sidebar-ring'])
      expect(out).toContain(`${k}: ${a};`);
    // (Light orange: dark text on it)
    expect(out).toContain('--primary-foreground: #16171a;');
    expect(copyBlock(t)).toContain(`:root {\n  --primary: ${a};`);
    expect(copyBlock(t)).not.toContain('.dark {');
    t.ringFollows = false;
    expect(overrideCss(t)).not.toContain('--ring');
    // The selected sidebar row with some of the accent in it
    t.dark.sb.selectedTint = 20;
    expect(copyBlock(t)).toContain(
      '.dark {\n  --sidebar-accent: color-mix(in oklab, var(--primary) 20%, oklab(from var(--background) calc(l + 0.07) a b));',
    );
  });

  it("writes the sidebar's surface, text, edge and spacing, and the list pane's", () => {
    const t = defaults();
    t.light.sb.surface = { l: 0, c: 0 };
    t.dark.sb.text = { l: 0.98, c: 0, h: 0 };
    t.sidebarEdge = 'outline';
    t.sidebarSpace.x = 14;
    t.sidebarSpace.rowH = 36;
    t.listGap = 40;
    t.dark.pane = { l: 0.03, c: 0 };
    const live = overrideCss(t);
    const copy = copyBlock(t);
    expect(live).toContain('--island-base: var(--background) !important;');
    expect(copy).toContain(
      "html[data-islands]:not(.dark):not([data-glass-phone]) [data-slot='sidebar-container'][data-probe='sidebar'] {\n  --island-base: var(--background);",
    );
    expect(copy).toContain('--sidebar-foreground: oklch(0.98 0 0);');
    expect(copy).toContain(
      'box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--foreground) 8%, transparent);',
    );
    expect(copy).toContain(
      'box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--foreground) 10%, transparent);',
    );
    expect(copy).toMatch(/\[data-testid='sidebar-head'\] \{\n {2}padding-inline: 14px;\n\}/);
    expect(copy).toMatch(/\[data-slot='sidebar-group'\] \{\n {2}padding-inline: 14px;\n\}/);
    expect(copy).toContain('height: 36px;');
    expect(copy).not.toContain('padding-top');
    expect(copy).toContain('html[data-islands] {\n  --islands-gap: 40px;\n}');
    expect(live).toContain('--islands-gap: 40px !important;');
    expect(copy).toContain('--background: oklch(from oklch(0.265 0.006 286) calc(l + 0.03) c h);');
    expect(changed(t)).toEqual(
      expect.arrayContaining([
        'light.sb.surface',
        'dark.sb.text',
        'sidebarEdge',
        'sidebarSpace.x',
        'listGap',
        'dark.pane',
      ]),
    );
  });

  it('reads hex colours as oklch and picks readable text on an accent', () => {
    expect(hexToOklch('#ffffff')).toEqual({ l: 1, c: 0, h: 0 });
    expect(hexToOklch('#000000')).toEqual({ l: 0, c: 0, h: 0 });
    const orange = hexToOklch('#fe9864');
    expect(orange.l).toBeCloseTo(0.776, 2);
    expect(orange.h).toBeGreaterThan(40);
    expect(orange.h).toBeLessThan(55);
    expect(onAccent(hexToOklch('#171717'))).toBe('#ffffff');
    expect(onAccent(hexToOklch('#e5e5e5'))).toBe('#16171a');
    expect(onAccent(hexToOklch('#2563eb'))).toBe('#ffffff');
  });
});
