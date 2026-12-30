import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const layout = readFileSync(new URL('../routes/layout.css', import.meta.url), 'utf8');

/** What `key` is declared as in the first `selector` rule that declares it */
function declared(selector: string, key: string): string {
  for (const rule of layout.split(`\n${selector} {`).slice(1)) {
    const body = rule.slice(0, rule.indexOf('\n}')).replace(/\/\*[\s\S]*?\*\//g, '');
    const value = body.split(';').find((d) => d.trim().startsWith(`${key}:`));
    if (value) return value.slice(value.indexOf(':') + 1).trim();
  }
  throw new Error(`${selector} declares no ${key}`);
}

/** Each layer's x, y, blur and colour */
const LAYER = /(-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? (rgb\([^)]*\))/g;
const layers = (value: string) =>
  [...value.matchAll(LAYER)].map(([, x, y, blur, colour]) => ({
    x: Number(x),
    y: Number(y),
    blur: Number(blur),
    colour,
  }));

describe('the float shadow', () => {
  it.each([':root', '.dark'])('draws the same as a box-shadow and as a filter (%s)', (theme) => {
    const box = layers(declared(theme, '--shadow-float'));
    const drop = layers(declared(theme, '--shadow-float-drop'));
    expect(box.length).toBeGreaterThan(0);
    // (A drop-shadow's blur is a standard deviation, a box-shadow's twice that.)
    expect(drop).toEqual(box.map((l) => ({ ...l, blur: l.blur / 2 })));
  });
});
