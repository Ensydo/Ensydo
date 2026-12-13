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
});
