import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { buildMap } from './coverage-map';
import { elementSites, siteId, sitesPreprocess } from './sites';

const SRC = [
  '<script lang="ts">',
  '  import Button from "./Button.svelte";',
  '  let { open } = $props();',
  '</script>',
  '',
  '<svelte:head><title>x</title></svelte:head>',
  '<div class="row" {...rest}>',
  '  {#if open}<span>a</span>{/if}',
  '  <Button class="px-2" onclick={() => {}}>b</Button>',
  '</div>',
  '<style>',
  '  div { color: red; }',
  '</style>',
].join('\n');

describe('element sites (iycdHf3G)', () => {
  it('finds the elements and component tags of the markup, not the head’s', () => {
    const s = elementSites(SRC, 'src/X.svelte');
    expect(s.map((x) => [x.kind, SRC.slice(x.start, x.name)])).toEqual([
      ['el', '<div'],
      ['el', '<span'],
      ['comp', '<Button'],
    ]);
    expect(SRC[s[0]!.tagEnd]).toBe('>');
    expect(SRC.slice(s[0]!.start, s[0]!.end).endsWith('</div>')).toBe(true);
    expect(s[0]!.id).toBe(siteId('src/X.svelte', s[0]!.start));
    expect(new Set(s.map((x) => x.id)).size).toBe(3);
  });

  it('tags them in the coverage build without moving a line, and the result compiles', () => {
    const out = sitesPreprocess('/r').markup({ content: SRC, filename: '/r/src/X.svelte' })!;
    const [div, span, button] = elementSites(SRC, 'src/X.svelte');
    expect(out.code.split('\n').length).toBe(SRC.split('\n').length);
    expect(out.code).toContain(`<div data-s="${div!.id}" class="row" {...rest}>`);
    expect(out.code).toContain(`<span data-s="${span!.id}">`);
    expect(out.code).toContain(`<Button data-sc-${button!.id}="" class="px-2"`);
    expect(out.code).toContain('<title>x</title>');
    expect(() => compile(out.code, { filename: 'X.svelte' })).not.toThrow();
    // Only the app's own files under src/.
    expect(
      sitesPreprocess('/r').markup({ content: SRC, filename: '/r/node_modules/x/X.svelte' }),
    ).toBeUndefined();
    expect(
      sitesPreprocess('/r').markup({ content: SRC, filename: '/elsewhere/X.svelte' }),
    ).toBeUndefined();
  });

  it('puts what the specs did with each site on the map’s elements', () => {
    const [div, span, button] = elementSites(SRC, 'src/X.svelte');
    const raw = {
      path: '/_app/x.js',
      source: 'abc',
      map: JSON.stringify({ version: 3, sources: ['../../src/X.svelte'], mappings: 'AAOA' }),
      fns: [],
      specs: {
        'a.spec.ts': [[0, 3]] as [number, number][],
        'b.spec.ts': [[0, 3]] as [number, number][],
      },
    };
    const m = buildMap(
      [raw],
      [],
      'c',
      'now',
      [
        {
          'a.spec.ts': {
            seen: [div!.id, span!.id],
            touched: [span!.id],
            pixels: [],
            geometry: [div!.id],
          },
          'b.spec.ts': { seen: [div!.id], touched: [], pixels: [div!.id], geometry: [] },
        },
      ],
      (p) => (p === 'apps/web/src/X.svelte' ? SRC : undefined),
    );
    const f = m.files['apps/web/src/X.svelte']!;
    const set = (i: number) => m.sets[i]!.map((s) => m.specs[s]!.replace('apps/web/e2e/', ''));
    expect(f.els!.map(([start, tagEnd, end, comp]) => [start, tagEnd, end, comp])).toEqual([
      [7, 7, 10, 0],
      [8, 8, 8, 0],
      [9, 9, 9, 1],
    ]);
    const [d, s, b] = f.els!;
    expect([set(d![4]), set(d![5]), set(d![6]), set(d![7])]).toEqual([
      ['a.spec.ts', 'b.spec.ts'],
      [],
      ['b.spec.ts'],
      ['a.spec.ts'],
    ]);
    expect([set(s![4]), set(s![5])]).toEqual([['a.spec.ts'], ['a.spec.ts']]);
    // The component's site never reached the DOM: nobody saw it.
    expect(set(b![4])).toEqual([]);
    void button;
  });
});
