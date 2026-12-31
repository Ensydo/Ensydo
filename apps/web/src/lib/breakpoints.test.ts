import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * Every width the layout changes at is in rem (bOl5nuCD): with a larger text size in the browser a
 * px query and Tailwind's rem ones disagree, and the page is half phone, half desktop.
 */
const SRC = new URL('..', import.meta.url).pathname;
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.(css|svelte|ts)$/.test(e.name) && !e.name.endsWith('.test.ts')
        ? [join(dir, e.name)]
        : [],
  );

it('asks for the window’s width in rem, not px', () => {
  const px = /\((?:(?:min|max)-width:|width [<>]=?)\s*\d+px\)/g;
  const found = files(SRC)
    .filter((f) => !f.includes('/routes/dev/'))
    .flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return [...text.matchAll(px)].map(
        (m) => `${f.slice(SRC.length)}:${text.slice(0, m.index).split('\n').length} ${m[0]}`,
      );
    });
  expect(found).toEqual([]);
});
