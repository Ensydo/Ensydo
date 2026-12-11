import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BACKGROUNDS, DEFAULT_BACKGROUND } from './appearance';

/** The `--background` a rule of layout.css sets, by its selector */
function background(css: string, selector: string): string | undefined {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return undefined;
  const body = css.slice(at, css.indexOf('}', at));
  return /--background:\s*rgb\(([^)]+)\)/.exec(body)?.[1];
}

describe('backgrounds', () => {
  const css = readFileSync(new URL('../routes/layout.css', import.meta.url), 'utf8');

  // The swatches in Settings show these colours: the page must turn the same one.
  it('each one is the colour layout.css gives the page', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const b of BACKGROUNDS[theme]) {
        const selector =
          b.name === DEFAULT_BACKGROUND[theme]
            ? theme === 'light'
              ? ':root'
              : '.dark'
            : theme === 'light'
              ? `html:not(.dark)[data-light-bg='${b.name}']`
              : `html.dark[data-dark-bg='${b.name}']`;
        expect(background(css, selector), `${theme} ${b.name}`).toBe(b.rgb);
      }
    }
  });
});
