import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addL, BRAND, brand, gradientCss, hexToOklch } from './brand';
import { STRENGTH, type Strength } from './colors';
import {
  ACCENT_HUES,
  accentTone,
  contrast,
  DARK,
  FAINT,
  GROUND,
  HUES,
  tintsCss,
  tones,
  WHITE,
} from './tints';

describe('tints.css', () => {
  it('is up to date (run `pnpm tints` after changing lib/tints.ts)', () => {
    const file = readFileSync(new URL('../routes/tints.css', import.meta.url), 'utf8');
    expect(file === tintsCss()).toBe(true);
  });
});

describe('every hue stays readable', () => {
  for (const theme of ['light', 'dark'] as const)
    for (const strength of Object.keys(STRENGTH) as Strength[])
      it(`${theme}, ${strength}`, () => {
        const s = STRENGTH[strength];
        for (const h of HUES) {
          const t = tones(h, theme);
          const fill = [t.fill.l, t.fill.c * s, h] as const;
          const ink = [t.ink.l, t.ink.c * s, h] as const;
          // A chip's text; a check or icon on a filled swatch (2:1), letters on it (3:1)
          expect(contrast([...ink], GROUND[theme]), `chip ${h}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(t.on === 'white' ? WHITE : DARK, [...fill]), `on ${h}`).toBeGreaterThan(
            2,
          );
          expect(
            contrast(t.onText === 'white' ? WHITE : DARK, [...fill]),
            `on text ${h}`,
          ).toBeGreaterThan(2.75);
          // Text in the colour: its fill, or on white its ink where the fill is too faint
          const faint =
            theme === 'light' && contrast([t.fill.l, t.fill.c, h], GROUND.light) < FAINT;
          const text = contrast(faint ? [...ink] : [...fill], GROUND[theme]);
          expect(text, `text ${h}`).toBeGreaterThanOrEqual(theme === 'light' ? 2 : 4.4);
        }
      });
});

describe('white or near black on a fill', () => {
  it('marks take white from 2:1, text from 3:1, each theme on its own fill', () => {
    // Teal (185): white icons in light mode (2.5:1), near black in dark mode (its fill is lighter)
    expect([tones(185, 'light').on, tones(185, 'dark').on]).toEqual(['white', 'dark']);
    // Letters on it stay near black in both (under 3:1)
    expect([tones(185, 'light').onText, tones(185, 'dark').onText]).toEqual(['dark', 'dark']);
    // Yellow: near black for both; blue: white for both
    expect([tones(100, 'light').on, tones(100, 'light').onText]).toEqual(['dark', 'dark']);
    expect([tones(255, 'dark').on, tones(255, 'dark').onText]).toEqual(['white', 'white']);
  });
});

describe('accent colours', () => {
  it('put a white button label at 4.5:1 or better in dark (blue was 3.35:1)', () => {
    for (const hue of Object.values(ACCENT_HUES)) {
      const { fill, on } = accentTone(hue, 'dark');
      if (on === 'white')
        expect(contrast(WHITE, [fill.l, fill.c, hue]), `${hue}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keep the bright tone for the focus ring in dark', () => {
    const blue = accentTone(ACCENT_HUES.blue, 'dark');
    expect(blue.ring.l).toBeGreaterThan(blue.fill.l);
  });
});

describe('the brand (lib/brand.ts)', () => {
  const css = tintsCss().split('\n');
  const rule = (start: string) => css.find((l) => l.startsWith(start)) ?? '';

  it('is where the Ensydo accent and the mark take their colours from', () => {
    for (const theme of ['light', 'dark'] as const) {
      const b = brand(theme);
      const accent = rule(
        theme === 'dark' ? ".dark[data-accent='ensydo']" : ":root[data-accent='ensydo']",
      );
      for (const v of [
        `--primary: ${b.solid};`,
        `--primary-hover: ${b.hover};`,
        `--primary-text: ${b.text};`,
      ])
        expect(accent, theme).toContain(v);
      expect(accent).toContain(`--primary-foreground: ${BRAND.on};`);
      const mark = rule(theme === 'dark' ? '.dark { --brand-from' : ':root { --brand-from');
      expect(mark, theme).toContain(`--brand-gradient: ${gradientCss(b.from, b.to)};`);
      expect(mark, theme).toContain(
        `--brand-label: ${b.label}; --brand-label-from: ${b.labelFrom}; --brand-label-to: ${b.labelTo};`,
      );
    }
  });

  it('draws light as defined and dark a step deeper', () => {
    const [light, dark] = [brand('light'), brand('dark')];
    expect([light.from, light.to, light.solid]).toEqual([BRAND.from, BRAND.to, BRAND.solid]);
    expect([dark.from, dark.to, dark.solid]).toEqual(
      [BRAND.from, BRAND.to, BRAND.solid].map((c) => addL(c, BRAND.darkShift)),
    );
  });

  it('keeps brand text readable on the page (4.5:1)', () => {
    for (const theme of ['light', 'dark'] as const) {
      const t = hexToOklch(brand(theme).text);
      expect(contrast([t.l, t.c, t.h], GROUND[theme]), theme).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the gradient label readable on the page: its first colour 4.5:1, its last 3:1', () => {
    // The label starts in the first colour and only its far end reaches the last (user,
    // 2026-12-09: the brand's colours on the page's surface, picked at a little under 4.5:1 there)
    for (const theme of ['light', 'dark'] as const) {
      const b = brand(theme);
      const [from, to] = [b.labelFrom, b.labelTo].map((c) => {
        const o = hexToOklch(c);
        return contrast([o.l, o.c, o.h], GROUND[theme]);
      });
      expect(from, theme).toBeGreaterThanOrEqual(4.5);
      expect(to, theme).toBeGreaterThanOrEqual(3);
    }
  });

  it("gives Support Ensydo's look (kit.css brand-label) only brand colours, none picked by hand", () => {
    const kit = readFileSync(new URL('../routes/kit.css', import.meta.url), 'utf8');
    const block = /@utility brand-label \{[\s\S]*?\n\}/.exec(kit)?.[0] ?? '';
    expect(block).toContain('var(--brand-label)');
    expect(block).toContain('var(--brand-label-from)');
    expect(block.match(/oklch\(|rgb\(|hsl\(|#[0-9a-f]{3,8}\b/gi)).toBeNull();
    // Besides the brand's, only the page's own surface and ink (its hover)
    expect(block.match(/var\(--(?!brand-|background\)|foreground\))[\w-]+\)/g)).toBeNull();
  });

  it('leaves the focus ring to the state ink in every accent', () => {
    expect(css.filter((l) => l.includes('[data-accent=') && l.includes('--ring:'))).toEqual([]);
  });
});

describe("the website's brand colours (apps/site tokens.css)", () => {
  it('mirror lib/brand.ts, light and dark', () => {
    const css = readFileSync(
      new URL('../../../site/src/styles/tokens.css', import.meta.url),
      'utf8',
    );
    const [light, dark] = css.split(":root[data-theme='dark']");
    const value = (block: string, name: string) =>
      new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block!)?.[1]?.toLowerCase();
    for (const [block, theme] of [
      [light, 'light'],
      [dark, 'dark'],
    ] as const) {
      const b = brand(theme);
      expect(
        [value(block!, '--brand-from'), value(block!, '--brand-to'), value(block!, '--brand-text')],
        theme,
      ).toEqual([b.from, b.to, b.text]);
    }
  });
});
