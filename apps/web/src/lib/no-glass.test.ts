import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * No glass anywhere (Ir5myzEx: every surface that was glass is now solid,
 * no exception"; "I literally just want to remove the blurs"; docs/decisions/no-glass.md):
 * no blur of what's behind a surface, and the glass's and islands' colours are mixed over the page,
 * solid, not over what's behind. Checked on the source: a blur that comes back
 * anywhere, a lab included, fails here before it's pushed.
 */
const SRC = new URL('..', import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.(css|svelte|ts)$/.test(e.name) && !e.name.endsWith('.test.ts')
        ? [join(dir, e.name)]
        : [],
  );
}

describe('no glass', () => {
  const all = files(SRC).map((f) => ({ f: f.slice(SRC.length), text: readFileSync(f, 'utf8') }));

  it('blurs nothing behind a surface', () => {
    const found = all.flatMap(({ f, text }) =>
      [...text.matchAll(/backdrop-filter|backdrop-blur|backdropFilter/g)].map(
        (m) => `${f}:${text.slice(0, m.index).split('\n').length}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it('mixes every see-through colour over the page, not over what’s behind', () => {
    const found = ['routes/glass.css', 'routes/islands.css'].flatMap((f) => {
      const css = readFileSync(join(SRC, f), 'utf8');
      return [
        ...css.matchAll(/color-mix\([^;]*--(?:glass|island)-tint[^;]*?,\s*transparent\s*\)/g),
      ].map((m) => `${f}: ${m[0]}`);
    });
    expect(found).toEqual([]);
    const css = readFileSync(join(SRC, 'routes/islands.css'), 'utf8');
    const values = [...css.matchAll(/--island-bg:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) expect(v).not.toMatch(/transparent/);
  });
});
