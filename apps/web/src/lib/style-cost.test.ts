import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every .svelte, .ts and .css file under src/ */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'paraglide' ? [] : sources(path);
    return /\.(svelte|ts|css)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('style cost', () => {
  // Tailwind turns `group-has-*` / `peer-has-*` into `:is(:where(.group):has(…) *)`. Chrome can't
  // narrow that down: any focus change, `data-state` flip or inserted input then restyles every
  // element of the page (~1000 here), several times while a sheet opens (VomMiCqf,
  // docs/decisions.md). shadcn-svelte's components bring them along; take them out.
  it('uses no group-has or peer-has variants', () => {
    const src = join(import.meta.dirname, '..');
    const found = sources(src).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\b(?:group|peer)-has-[[\w]\S*/g)].map(
        (m) => `${file.slice(src.length + 1)}: ${m[0]}`,
      ),
    );
    expect(found).toEqual([]);
  });

  // `focus:**:x` becomes `:is(.focus\:\*\*\:x:focus *)`: wrapped in :is(), Chrome can't skip it
  // by its class, so it tried it on every element of every restyle, walking up to <html> each time
  // (A1iihzSy, docs/performance.md). `focus:[&_*]:x` is the same without the :is().
  it('uses no ** variant after a state', () => {
    const src = join(import.meta.dirname, '..');
    const found = sources(src).flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(
          /\b[\w-]*(?:focus|hover|active|open)[\w-]*:\*\*:\S*/g,
        ),
      ].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });

  // A sibling rule that ends in `*` (`.tiptap > * + *`, Tailwind's `peer-hover:` = `:is(:where(.peer):hover
  // ~ *)`) puts every element in its reach: Chrome scheduled a whole-subtree restyle of the list for
  // each row whose attributes changed, ~650 elements per forced restyle while a task opened in place
  // on a phone (meGiPFrQ). Use `> :not(:first-child)` or a class on the sibling.
  it('uses no sibling rule ending in *', () => {
    const src = join(import.meta.dirname, '..');
    const found = sources(src).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const css = file.endsWith('.css')
        ? [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[+~]\s*\*(?![*/])/g)]
        : [];
      const variants = [...text.matchAll(/\bpeer-hover[\w/-]*:\S*|\[&\s*[+~]\s*\*\]/g)];
      return [...css, ...variants].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`);
    });
    expect(found).toEqual([]);
  });

  // A `:has()` over a row's own parts (its title, details, description) is in every row: Chrome
  // tied each row's details to it and restyled them all on any click in the list, ~3,000 elements
  // per interaction on a 300-card board (2nbjFpRo, e2e-perf/big-list-cost.spec.ts). Mark the row
  // with an attribute from its own state instead (TaskRow's `data-described`).
  it('uses no :has() over a row’s parts', () => {
    const src = join(import.meta.dirname, '..');
    const found = sources(src).flatMap((file) =>
      [
        ...readFileSync(file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .matchAll(/:has\([^)]*task-(?:description|meta|title)[^)]*\)/g),
      ].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });

  // Chrome keeps one list of what any `:hover` (`:focus`, `[data-state]`…) may change below it, from
  // every rule in the app: `[&:hover>span]:` in a menu put every span under whatever's hovered in
  // its reach, and a card opening over the list (the pointer leaving the rows) restyled 731 elements
  // instead of 179 (aKZOf0oA). Give the child a class and name that: `group-hover/x:` on the child.
  it('uses no state rule ending in a tag', () => {
    const src = join(import.meta.dirname, '..');
    const TAG = '(?:span|svg|div|button|li|a)';
    const STATE =
      '(?:hover|focus[\\w-]*|active|data-(?:open|highlighted|\\[(?:state|highlighted)[^\\]]*\\]))';
    const found = sources(src).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const css = file.endsWith('.css')
        ? [
            ...text
              .replace(/\/\*[\s\S]*?\*\//g, '')
              .matchAll(new RegExp(`:hover(?:\\s*>\\s*|\\s+)${TAG}(?=\\s*[,{])`, 'g')),
          ]
        : [];
      const variants = text.matchAll(
        new RegExp(`\\[&:(?:hover|focus)[>_]${TAG}\\]:\\S*|${STATE}:\\[&[>_]${TAG}\\]:\\S*`, 'g'),
      );
      return [...css, ...variants].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`);
    });
    expect(found).toEqual([]);
  });

  // A `:has()` that looks through a whole list, scroller or the app is searched again on every
  // restyle: three of them took a fifth of all selector matching while matching nothing (aKZOf0oA).
  // Mark the element with an attribute from its own state instead.
  it('uses no :has() over a list, a scroller or the app', () => {
    const src = join(import.meta.dirname, '..');
    const wide =
      /\[(?:data-add-rows|data-fade|data-slot='sidebar-wrapper')\](?::not\()?:has\(\s*[^>\s+]/g;
    const found = sources(src)
      // (The labs' own styles aren't in the app.)
      .filter((file) => file.endsWith('.css') && !file.includes('/components/dev/'))
      .flatMap((file) =>
        [
          ...readFileSync(file, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .matchAll(wide),
        ].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`),
      );
    expect(found).toEqual([]);
  });

  // An element the lists' rows are in with a rule of its own that has a `:has()`, `:has(> …)` too:
  // Chrome then looks through everything below it for each row that comes or goes, for every other
  // `:has()` rule in the app as well. Three such rules made a chunk of rows 14 ms to add and 12 ms
  // to take away instead of 5 and 2 (4x CPU, TvcCSzE8). Mark the element from the state it shows.
  const AROUND_ROWS =
    /(?:\[(?:data-list-pane|data-glass-scroller|data-slot='sidebar-(?:inset|wrapper)')[^\]]*\]|(?<![\w-])(?:html|body|main))(?:\[[^\]]*\]|\.[\w-]+|:not\((?!:has)[^()]*\))*(?::not\()?:has\(/g;
  it('uses no :has() on what the rows are in', () => {
    const src = join(import.meta.dirname, '..');
    const found = sources(src)
      .filter((file) => /\.(css|svelte)$/.test(file) && !file.includes('/components/dev/'))
      .flatMap((file) =>
        [
          ...readFileSync(file, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .matchAll(AROUND_ROWS),
        ].map((m) => `${file.slice(src.length + 1)}: ${m[0]}`),
      );
    expect(found).toEqual([]);
  });
});
