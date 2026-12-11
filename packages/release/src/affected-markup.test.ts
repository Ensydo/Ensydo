import { describe, expect, it } from 'vitest';
import { literalChange, scanMarkup, tokenTier, utility, type Tier } from './affected-markup.ts';
import {
  elementsAt,
  parseDiff,
  select,
  type CoverageMap,
  type MapEl,
  type Repo,
} from './affected.ts';

const lines = (n: number[]) => n;
/** literalChange for one changed line (or `removed` → `added` line numbers) of two sources. */
function change(base: string, head: string, removed: number[], added: number[], css = {}) {
  const table = css as Record<string, string[]>;
  const r = literalChange(scanMarkup(base), removed, scanMarkup(head), added, (c) => table[c]);
  return r && { tier: (['paint', 'layout', 'risky'] as const)[r.tier], why: r.why };
}
const one = (base: string, head: string, css = {}) => change(base, head, [1], [1], css);

describe('literalChange', () => {
  it('reads a class change by its tokens: paint, layout or risky', () => {
    expect(one('<b class="bg-muted px-2">x</b>', '<b class="bg-accent px-2">x</b>')).toEqual({
      tier: 'paint',
      why: 'bg-muted',
    });
    expect(one('<b class="px-2">x</b>', '<b class="px-3">x</b>')?.tier).toBe('layout');
    expect(one('<b class="px-2">x</b>', '<b class="px-2 md:hidden">x</b>')).toEqual({
      tier: 'risky',
      why: 'md:hidden',
    });
    // Removing a token counts as much as adding one.
    expect(one('<b class="absolute px-2">x</b>', '<b class="px-2">x</b>')?.tier).toBe('risky');
  });

  it('reads class strings inside expressions, across lines', () => {
    const base = '<kbd\n  class={cn(\n    "bg-muted h-5 px-1",\n    className,\n  )}\n>';
    const head =
      '<kbd\n  class={cn(\n    "bg-muted h-5 px-1 leading-none",\n    className,\n  )}\n>';
    expect(change(base, head, [3], [3])).toEqual({ tier: 'layout', why: 'leading-none' });
    // The expression around it changing is code.
    expect(change(base, head.replace('className,', 'other,'), [3, 4], [3, 4])).toBeNull();
  });

  it('counts code changes as code, also literals in block tags and handlers', () => {
    expect(one('<p>{a}</p>', '<p>{b}</p>')).toBeNull();
    expect(one("{#if x === 'a'}<i></i>{/if}", "{#if x === 'b'}<i></i>{/if}")).toBeNull();
    expect(one("<i onclick={() => go('a')}></i>", "<i onclick={() => go('b')}></i>")).toBeNull();
    expect(one('<i bind:value={a}></i>', '<i bind:value={b}></i>')).toBeNull();
    // A component's props other than class are its inputs.
    expect(one('<Button variant="ghost" />', '<Button variant="outline" />')).toBeNull();
    expect(one('<Button class="px-2" />', '<Button class="px-3" />')?.tier).toBe('layout');
  });

  it('takes static text, messages and literal attributes as layout, style= and hiding ones as risky', () => {
    expect(one('<p>Hello</p>', '<p>Hi there</p>')).toEqual({ tier: 'layout', why: 'text' });
    expect(one('<p>{m.hello()}</p>', '<p>{m.hi()}</p>')).toEqual({
      tier: 'layout',
      why: 'message',
    });
    expect(one("<p>{open ? 'Close' : 'Open'}</p>", "<p>{open ? 'Shut' : 'Open'}</p>")?.tier).toBe(
      'layout',
    );
    expect(one('<i aria-label="Close"></i>', '<i aria-label="Shut"></i>')?.tier).toBe('layout');
    expect(one('<i></i>', '<i title="x"></i>')?.tier).toBe('layout');
    expect(one('<i></i>', '<i hidden></i>')?.tier).toBe('risky');
    // Attributes other than the ones that only render are behaviour (iycdHf3G review).
    for (const a of [
      'data-state="open"',
      'autofocus',
      'required',
      'aria-hidden="true"',
      'target="_blank"',
      'value="a"',
      'name="a"',
    ])
      expect([a, one('<i></i>', `<i ${a}></i>`)?.tier]).toEqual([a, 'risky']);
    expect(one('<i alt="a"></i>', '<i alt="b"></i>')?.tier).toBe('layout');
    expect(one('<i style="color: red"></i>', '<i style="color: blue"></i>')?.tier).toBe('risky');
    expect(one('<p>a</p>', '<p>a</p>  ')).toEqual({ tier: 'paint', why: 'nothing that renders' });
  });

  it('takes new plain elements as layout, interactive ones as risky', () => {
    const base = '<div>\n</div>';
    expect(change(base, '<div>\n  <span class="px-1">new</span>\n</div>', [], [2])?.tier).toBe(
      'layout',
    );
    expect(change(base, '<div>\n  <button>new</button>\n</div>', [], [2])?.tier).toBe('risky');
    expect(change(base, '<div>\n  <Thing />\n</div>', [], [2])).toBeNull();
  });

  it('ignores the script and style blocks (affected.ts reads those as code and CSS)', () => {
    const s = scanMarkup(
      '<script>\n  let a = "x";\n</script>\n<p>a</p>\n<style>\n  p { color: red }\n</style>',
    );
    expect(literalChange(s, lines([2]), s, lines([2]), () => undefined)).toEqual({
      tier: 0,
      why: 'nothing that renders',
      tokens: [],
    });
  });
});

describe('tokenTier', () => {
  const tier = (t: string, css: Record<string, string[]> = {}): Tier => tokenTier(t, (c) => css[c]);
  it('takes the utility under its variants', () => {
    expect(utility('md:hover:bg-x')).toBe('bg-x');
    expect(utility('[&_svg:not([class*=size-])]:size-3')).toBe('size-3');
    expect(utility('supports-[text-box:trim-both_cap_alphabetic]:[text-box:trim-both]')).toBe(
      '[text-box:trim-both]',
    );
    expect(utility('-translate-y-1/2')).toBe('translate-y-1/2');
    expect(utility('!px-2')).toBe('px-2');
  });

  it('knows paint, layout and risky utilities', () => {
    for (const t of [
      'bg-muted',
      'hover:bg-accent/60',
      'text-muted-foreground',
      'text-(--x)',
      'border-border',
      'border-transparent',
      'ring-2',
      'shadow-sm',
      'rounded-md',
      'outline-none',
      'fill-current',
      'cursor-pointer',
      'underline',
      '[background-color:red]',
    ])
      expect([t, tier(t)]).toEqual([t, 0]);
    for (const t of [
      'px-2',
      '-mx-1.5',
      'text-xs',
      'text-[13px]',
      'leading-none',
      'gap-1',
      'font-medium',
      'border',
      'border-t',
      'not-first:border-t',
      'divide-y',
      'h-5',
      'min-h-13',
      'flex',
      'items-center',
      'tabular-nums',
      'opacity-50',
      'truncate',
      '[text-box:trim-both_cap_alphabetic]',
    ])
      expect([t, tier(t)]).toEqual([t, 1]);
    for (const t of [
      'hidden',
      'first:hidden',
      'sr-only',
      'invisible',
      'absolute',
      'relative',
      'z-10',
      'pointer-events-none',
      'overflow-hidden',
      'opacity-0',
      'transition-opacity',
      'duration-200',
      'animate-spin',
      'group',
      'peer/menu-button',
      'h-0',
      'data-horizontal:h-0',
      '[display:none]',
      '[pointer-events:none]',
      'top-1/2',
      'top-[200vh]',
      'inset-x-4',
      '-translate-y-1/2',
      '-translate-x-full',
      'opacity-[0]',
      'opacity-[.0]',
    ])
      expect([t, tier(t)]).toEqual([t, 2]);
  });

  it('reads the app’s own classes by their CSS rules; a class no rule names is risky', () => {
    expect(tier('current-page', { 'current-page': ['background-color'] })).toBe(0);
    expect(tier('title-xl', { 'title-xl': ['font-size', 'color'] })).toBe(1);
    expect(tier('sheet', { sheet: ['position', 'color'] })).toBe(2);
    expect(tier('drag-handle')).toBe(2);
  });
});

describe('elementsAt', () => {
  const els: MapEl[] = [
    [5, 5, 9, 0, 0, 0, 0, 0],
    [6, 6, 6, 0, 0, 0, 0, 0],
    [7, 7, 7, 0, 0, 0, 0, 0],
    [8, 8, 8, 0, 0, 0, 0, 0],
  ];
  it('finds the elements on a line and the innermost one holding it', () => {
    // The span on line 6 and the div holding it (its own text can be on that line too).
    expect(elementsAt(els, 6)).toEqual([els[1], els[0]]);
    expect(elementsAt(els, 9)).toEqual([els[0]]);
    expect(elementsAt(els, 10)).toEqual([]);
  });
});

/**
 * One component, src/C.svelte, its markup rendered by every spec (hit), with its elements in the
 * map: the div (5–9) touched by one.spec, the span (6) on the page in two.spec's pixel looks and
 * three.spec's layout looks, the p (7) touched by four.spec, the component tag (10) never in the
 * DOM.
 */
const W = 'apps/web/';
const C_SVELTE = [
  '<script lang="ts">',
  '  let { x } = $props();',
  '</script>',
  '',
  '<div class="row px-2">',
  '  <span class="bg-muted text-xs">{x}</span>',
  '  <p>Hello</p>',
  "  {#if x === 'a'}<b>x</b>{/if}",
  '</div>',
  '<Comp class="p-1" />',
].join('\n');
const SPECS = ['one', 'two', 'three', 'four', 'phone-width', 'islands'].map(
  (s) => `${W}e2e/${s}.spec.ts`,
);
// sets: 0 none, 1 one, 2 two, 3 three, 4 four, 5 all four, 6 one..four + the broad ones
const MAP: CoverageMap = {
  version: 1,
  commit: 'm',
  built: '2026-11-21',
  specs: SPECS,
  sets: [[], [0], [1], [2], [3], [0, 1, 2, 3], [0, 1, 2, 3, 4, 5]],
  files: {
    [`${W}src/C.svelte`]: {
      loaded: 6,
      code: [
        [2, 2],
        [5, 10],
      ],
      top: [],
      hit: [[5, 10, 5]],
      els: [
        [5, 5, 9, 0, 5, 1, 0, 0],
        [6, 6, 6, 0, 5, 0, 2, 3],
        [7, 7, 7, 0, 5, 4, 0, 0],
        [8, 8, 8, 0, 5, 0, 0, 0],
        [10, 10, 10, 1, 0, 0, 0, 0],
      ],
    },
  },
  messages: {},
  requests: {},
};

function cRepo(head: string, spec = "test('x', () => {});"): Repo {
  const files: Record<string, string> = Object.fromEntries(SPECS.map((s) => [s, spec]));
  return {
    read: (side, path) =>
      path === `${W}src/C.svelte` ? (side === 'base' ? C_SVELTE : head) : (files[path] ?? null),
    e2eFiles: SPECS,
    messages: { base: {}, head: {} },
    toMap: (path) =>
      path.startsWith(`${W}src/`) ? Object.assign((l: number) => l, { path }) : undefined,
    importers: () => [],
    serverFiles: [],
    sources: () => new Map(),
  };
}

/** The specs picked when line `l` of C.svelte reads `to` (or, `insert`, a line goes in after it). */
function pick(l: number, to: string, insert = false, spec?: string) {
  const src = C_SVELTE.split('\n');
  if (insert) src.splice(l, 0, to);
  else src[l - 1] = to;
  const head = src.join('\n');
  const hunk = insert
    ? `@@ -${l},0 +${l + 1} @@\n+${to}`
    : `@@ -${l} +${l} @@\n-${C_SVELTE.split('\n')[l - 1]}\n+${to}`;
  const sel = select(
    parseDiff(`diff --git a/${W}src/C.svelte b/${W}src/C.svelte\n--- a\n+++ b\n${hunk}`),
    cRepo(head, spec),
    MAP,
  );
  expect(sel.all).toEqual([]);
  return [...sel.specs.keys()].map((s) => s.replace(`${W}e2e/`, '').replace('.spec.ts', '')).sort();
}

describe('select: markup-only changes by their element (iycdHf3G)', () => {
  it('a paint-only class: the specs that looked at pixels with it on the page', () => {
    expect(pick(6, '  <span class="bg-accent text-xs">{x}</span>')).toEqual(['two']);
  });

  it('a class a spec looks for: every spec that ran the line', () => {
    const spec = "test('x', async () => expect(row).toHaveClass(/bg-muted/));";
    const span = '  <span class="bg-accent text-xs">{x}</span>';
    expect(pick(6, span, false, spec)).toEqual(['four', 'one', 'three', 'two']);
  });

  it('a layout class: those that touched it or looked at pixels or layout, and the broad checks', () => {
    expect(pick(6, '  <span class="bg-muted text-sm">{x}</span>')).toEqual([
      'islands',
      'one',
      'phone-width',
      'three',
      'two',
    ]);
    // On the div: what touched the div (a click on its span touched it too).
    expect(pick(5, '<div class="row px-3">')).toEqual(['islands', 'one', 'phone-width']);
  });

  it('static text: its element’s specs (and the text rule’s)', () => {
    // With the div holding it (what touched the div: one.spec).
    expect(pick(7, '  <p>Hello there</p>')).toEqual(['four', 'islands', 'one', 'phone-width']);
  });

  it('inserted static markup: its parent’s', () => {
    expect(pick(6, '  <i class="px-1">new</i>', true)).toEqual(['islands', 'one', 'phone-width']);
  });

  it('risky classes, code and elements the DOM never carried: every spec that ran the line', () => {
    const all = ['four', 'one', 'three', 'two'];
    expect(pick(6, '  <span class="bg-muted text-xs hidden">{x}</span>')).toEqual(all);
    expect(pick(6, '  <span class="bg-muted text-xs">{x + 1}</span>')).toEqual(all);
    expect(pick(8, "  {#if x === 'b'}<b>x</b>{/if}")).toEqual(all);
    expect(pick(10, '<Comp class="p-2" />')).toEqual(all);
  });

  it('a template no spec rendered: nothing, but every spec that loaded it with an older map', () => {
    const c = MAP.files[`${W}src/C.svelte`]!;
    const unseen = c.els!.map((e) => [...e.slice(0, 4), 0, 0, 0, 0] as MapEl);
    const diff = parseDiff(
      `diff --git a/${W}src/C.svelte b/${W}src/C.svelte\n--- a\n+++ b\n@@ -4,0 +5 @@\n+<hr />`,
    );
    const head = C_SVELTE.replace('\n\n<div', '\n\n<hr />\n<div');
    const run = (file: CoverageMap['files'][string]) =>
      select(diff, cRepo(head), { ...MAP, files: { [`${W}src/C.svelte`]: file } }).specs.size;
    expect(run(c)).toBe(4);
    expect(run({ ...c, hit: [], els: unseen })).toBe(0);
    const { els: _, ...old } = c;
    expect(run({ ...old, hit: [] })).toBe(6);
  });

  it('without elements in the map (an older map): every spec that ran the line, as before', () => {
    const { els: _, ...file } = MAP.files[`${W}src/C.svelte`]!;
    const old = { ...MAP, files: { [`${W}src/C.svelte`]: file } };
    const sel = select(
      parseDiff(
        `diff --git a/${W}src/C.svelte b/${W}src/C.svelte\n--- a\n+++ b\n@@ -6 +6 @@\n-  <span class="bg-muted text-xs">{x}</span>\n+  <span class="bg-accent text-xs">{x}</span>`,
      ),
      cRepo(C_SVELTE.replace('bg-muted', 'bg-accent')),
      old,
    );
    expect(sel.specs.size).toBe(4);
  });
});
