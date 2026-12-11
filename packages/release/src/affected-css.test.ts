import { describe, expect, it } from 'vitest';
import {
  changedItems,
  cssSelect,
  needs,
  nest,
  parseCss,
  type CssChange,
  type CssItem,
  type CssWorld,
} from './affected-css.ts';

const brief = (items: CssItem[]) =>
  items.map((x) =>
    [x.kind, x.context.join(' | '), x.selector, x.name, x.kind === 'decl' ? x.value : x.prelude]
      .filter(Boolean)
      .join(' ¦ '),
  );

describe('parseCss', () => {
  it('reads rules, nesting, groups and Tailwind’s at-rules', () => {
    const items = parseCss(`/* a { b: c } */
@import 'tailwindcss';
@custom-variant dark (&:is(.dark *));
:root { --x: 1px; }
.a, .b {
  color: red;
  &:hover { color: blue }
  > .c { margin: 0 }
  @media (min-width: 768px) { padding: 1px; }
}
@layer base { body { margin: 0; } }
@theme inline { --color-row: var(--row); }
@utility tint-h-* { --h: --value(integer); }
@keyframes spin { to { rotate: 1turn; } }
@source inline('tint-{0..5}');
.d { background: url("a;b{c}.png") }`);
    expect(brief(items)).toEqual([
      "statement ¦ @import ¦ 'tailwindcss'",
      'statement ¦ @custom-variant ¦ dark (&:is(.dark *))',
      'decl ¦ :root ¦ --x ¦ 1px',
      'decl ¦ .a, .b ¦ color ¦ red',
      'decl ¦ :is(.a, .b):hover ¦ color ¦ blue',
      'decl ¦ :is(.a, .b) > .c ¦ margin ¦ 0',
      'decl ¦ @media (min-width: 768px) ¦ .a, .b ¦ padding ¦ 1px',
      'decl ¦ @layer base ¦ body ¦ margin ¦ 0',
      'decl ¦ @theme inline ¦ :root ¦ --color-row ¦ var(--row)',
      'decl ¦ @utility tint-h-* ¦ .tint-h-* ¦ --h ¦ --value(integer)',
      'block ¦ @keyframes ¦ spin',
      "statement ¦ @source ¦ inline('tint-{0..5}')",
      'decl ¦ .d ¦ background ¦ url("a;b{c}.png")',
    ]);
  });

  it('fails on what it can’t read', () => {
    for (const bad of [
      '.a { color: red',
      '.a { color: red } }',
      '/* open',
      'color: red;',
      '.a { (b }',
    ])
      expect(() => parseCss(bad), bad).toThrow();
  });

  it('puts a parent selector in for & or as the ancestor', () => {
    expect(nest('&.on, .x &', '.a')).toBe('.a.on, .x .a');
    expect(nest('& + &', 'ul li')).toBe(':is(ul li) + :is(ul li)');
    expect(nest('.c', '.a, .b')).toBe(':is(.a, .b) .c');
  });
});

describe('needs', () => {
  it('names what an element needs: every compound, one of an :is(), nothing for :not or tags', () => {
    expect(needs('html[data-islands] [data-float-card]:not([data-on-board]) > svg')).toEqual({
      and: [
        { tok: { kind: 'attr', name: 'data-islands' } },
        { tok: { kind: 'attr', name: 'data-float-card' } },
      ],
    });
    expect(needs(":is([data-slot='menu-item'], .b)::after, #c")).toEqual({
      or: [
        {
          or: [
            { tok: { kind: 'attr', name: 'data-slot', value: 'menu-item' } },
            { tok: { kind: 'class', name: 'b' } },
          ],
        },
        { tok: { kind: 'id', name: 'c' } },
      ],
    });
    // A partial value (^=) names the attribute only; :has() names what's inside.
    expect(needs("[data-x^='a']:has(> .y)")).toEqual({
      and: [{ tok: { kind: 'attr', name: 'data-x' } }, { tok: { kind: 'class', name: 'y' } }],
    });
    for (const s of ['body', ':root', 'html', '*', 'button:hover', 'a, .b'])
      expect(needs(s), s).toBe('any');
    expect(needs('.tint-h-*')).toEqual({ tok: { kind: 'class', name: 'tint-h-*' } });
  });
});

describe('changedItems', () => {
  const at = (src: string) => parseCss(src);
  it('finds changed values, added and removed declarations, a changed selector', () => {
    expect(
      brief(
        changedItems(
          at('.a { color: red; margin: 0 } .b { top: 0 }'),
          at('.a { color: blue; margin: 0 } .c { top: 0 }'),
        ),
      ),
    ).toEqual(['decl ¦ .a ¦ color ¦ blue', 'decl ¦ .b ¦ top ¦ 0', 'decl ¦ .c ¦ top ¦ 0']);
  });
  it('ignores comments and formatting, not a rule moved below another (the cascade)', () => {
    expect(
      changedItems(
        at('.a { color: red }\n.b { color: blue }'),
        at('/* x */ .a {\n  color:  red;\n}\n.b{color:blue}'),
      ),
    ).toEqual([]);
    expect(
      brief(
        changedItems(
          at('.a { color: red }\n.b { color: blue }'),
          at('.b { color: blue }\n.a { color: red }'),
        ),
      ),
    ).toHaveLength(1);
  });
});

describe('parseCss and needs: the odd corners', () => {
  it('reads escapes in strings and selectors, fails on unbalanced brackets and open at-rules', () => {
    expect(brief(parseCss(`.a { content: "x\\"}" } .b\\:c { color: red }`))).toEqual([
      'decl ¦ .a ¦ content ¦ "x\\"}"',
      'decl ¦ .b\\:c ¦ color ¦ red',
    ]);
    expect(needs('.b\\:c')).toEqual({ tok: { kind: 'class', name: 'b:c' } });
    for (const bad of [
      '.a { content: "x }',
      '.a] { color: red }',
      '@font-face { src: x',
      '.a { 1x: y }',
    ])
      expect(() => parseCss(bad), bad).toThrow();
  });

  it('reads odd selectors as needing nothing it can name', () => {
    // An attribute it can't read, an empty id, a namespace, a pseudo-element with arguments.
    for (const s of ['[data-x="a" i z]', '#', 'svg|rect', '::part(x)', ':nth-child(2n of .a)'])
      expect(needs(s), s).toBe('any');
    expect(needs("[data-x~='on'], [data-y|='en']")).toEqual({
      or: [
        { tok: { kind: 'attr', name: 'data-x', value: 'on' } },
        { tok: { kind: 'attr', name: 'data-y' } },
      ],
    });
  });

  it('finds the rules that moved among many', () => {
    const at = (names: string[]) => parseCss(names.map((n) => `.${n} { color: red }`).join('\n'));
    const moved = changedItems(
      at(['a', 'b', 'c', 'd', 'e', 'f']),
      at(['b', 'c', 'a', 'd', 'f', 'e']),
    );
    // .a moved after c; of e and f one moved (either keeps the rest in order).
    expect(moved).toHaveLength(2);
    expect(moved.map((x) => x.selector)).toContain('.a');
  });
});

/**
 * cssSelect against a world of four specs (0–3; 0 and 1 look at styles), without a repo:
 * - A.svelte gives `.pill`, `data-row`, `data-slot="menu-item"`, `#top` (spec 0)
 * - B.svelte gives `.tint-h-5` and uses `bg-(--glow)`, `p-(--gap)` (spec 1)
 * - c.ts gives `data-row` by dataset, reads `--read` (spec 2)
 * - D.svelte plays `spin` inline, uses `--kind` (spec 3)
 * - layout.css is imported by +layout (every spec), imports tints.css; drawing.css by draw.ts (3)
 */
describe('cssSelect', () => {
  const S = 'apps/web/src/';
  const ran: Record<string, number[]> = {
    [`${S}A.svelte`]: [0],
    [`${S}B.svelte`]: [1],
    [`${S}c.ts`]: [2],
    [`${S}D.svelte`]: [3],
  };
  const loaded: Record<string, number[]> = {
    [`${S}routes/+layout.svelte`]: [0, 1, 2, 3],
    [`${S}draw.ts`]: [3],
  };
  const app: Record<string, string> = {
    [`${S}A.svelte`]:
      '<div class="pill" data-row id="top" data-slot="menu-item">x</div>\n<p data-other="v">',
    [`${S}B.svelte`]: '<i class="tint-h-5 bg-(--glow) p-(--gap) text-glow"></i>',
    [`${S}c.ts`]:
      "export const f = (el) => { el.dataset.row = ''; return getComputedStyle(el).getPropertyValue('--read'); };",
    [`${S}D.svelte`]: '<b style="animation: spin 1s; width: var(--kind)"></b>',
    [`${S}routes/+layout.svelte`]: "<script>import './layout.css';</script>",
    [`${S}draw.ts`]: "import './drawing.css';",
  };
  const base: Record<string, string> = {
    [`${S}routes/layout.css`]: "@import './tints.css';\n.x { color: red }",
    [`${S}routes/tints.css`]: '.y { color: red }',
    [`${S}drawing.css`]: '.excalidraw { color: red }',
  };
  const world = (css: Record<string, string>, over: Partial<CssWorld> = {}): CssWorld => ({
    css: new Map(
      [...new Set([...Object.keys(base), ...Object.keys(css)])].map((p) => [
        p,
        { base: base[p] ?? null, head: p in css ? css[p]! : (base[p] ?? null) },
      ]),
    ),
    sources: new Map(Object.entries(app).map(([p, t]) => [p, { base: t, head: t }])),
    ran: (p, _lines, headOnly) => (headOnly ? 'all' : new Set(ran[p] ?? [])),
    loaded: (p) => new Set(loaded[p] ?? []),
    total: 4,
    looks: new Set([0, 1]),
    ...over,
  });
  const run = (
    path: string,
    head: string,
    over: Partial<CssWorld> = {},
    status: CssChange['status'] = 'M',
  ) => {
    const p = `${S}${path}`;
    const sel = cssSelect(
      [{ path: p, oldPath: status === 'A' ? '' : p, status }],
      world({ [p]: head }, over),
    );
    return {
      all: sel.all,
      specs: [...sel.specs.keys()].sort(),
      names: [...sel.names.keys()].sort(),
    };
  };
  const tints = (css: string, over: Partial<CssWorld> = {}) => run('routes/tints.css', css, over);

  it('places classes, ids, data- attributes (set in markup or by dataset), whole values, prefixes', () => {
    expect(tints('.y { color: red } .pill { margin: 0 }')).toEqual({
      all: [],
      specs: [0],
      names: [],
    });
    expect(tints('.y { color: red } #top { margin: 0 }').specs).toEqual([0]);
    expect(tints('.y { color: red } [data-row] { margin: 0 }')).toMatchObject({
      specs: [0, 2],
      names: ['data-row'],
    });
    expect(tints(".y { color: red } [data-slot='menu-item'] { margin: 0 }")).toMatchObject({
      specs: [0],
      names: ['menu-item'],
    });
    // A value named nowhere: where the attribute is set.
    expect(tints(".y { color: red } [data-row='a-b'] { margin: 0 }").specs).toEqual([0, 2]);
    expect(tints('.y { color: red } @utility tint-h-* { margin: 0 }').specs).toEqual([1]);
    // One of a list; one of an :is() a spec ran, the other nobody.
    expect(tints('.y { color: red } .pill, #top { margin: 0 }').specs).toEqual([0]);
    expect(tints('.y { color: red } :is(.pill, .tint-h-5) .z { margin: 0 }').specs).toEqual([0, 1]);
    // A mention only on the head side: what its file's pages ran (here: can't tell).
    expect(
      run('routes/tints.css', '.y { color: red } .fresh { margin: 0 }', {
        sources: new Map([[`${S}N.svelte`, { base: '', head: '<i class="fresh">' }]]),
      }).all,
    ).toHaveLength(1);
  });

  it('can’t place a library’s class or attribute, an aria- one, one nothing sets', () => {
    for (const sel of [
      '.excalidraw',
      '[data-state]',
      '[aria-expanded]',
      '.nowhere',
      '[data-unset]',
    ])
      expect(tints(`.y { color: red } ${sel} { margin: 0 }`).all[0], sel).toMatch(
        /its selector reaches every page/,
      );
  });

  it('keeps a sheet a module imports to that module’s pages, one @imported to its importer’s', () => {
    expect(run('drawing.css', '.excalidraw { color: blue }').specs).toEqual([3]);
    // tints.css comes through layout.css, which +layout loads everywhere: no narrowing.
    expect(tints('.y { color: red } .excalidraw { color: blue }').all).toHaveLength(1);
    // Imported by nothing: everywhere.
    expect(run('lone.css', '.pill { margin: 1px }', {}, 'A').specs).toEqual([0]);
    expect(run('lone.css', '.excalidraw { margin: 1px }', {}, 'A').all).toHaveLength(1);
  });

  it('follows custom properties to their users, paint only to the specs that look', () => {
    // --glow is a background (paint): of B's spec, 1 looks.
    expect(tints('.y { color: red } :root { --glow: red }')).toMatchObject({
      specs: [1],
      names: [],
    });
    // --gap is a size; --kind a width in a style attribute; --read is read by code.
    expect(tints('.y { color: red } :root { --gap: 1px }').specs).toEqual([1]);
    expect(tints('.y { color: red } :root { --kind: 1px }').specs).toEqual([3]);
    expect(tints('.y { color: red } :root { --read: red }').specs).toEqual([2]);
    // Through another property (only under .pill, where B isn't: nothing), and @property.
    expect(tints('.y { color: red } :root { --base: red; --glow: var(--base) }').specs).toEqual([
      1,
    ]);
    expect(
      tints('.y { color: red } :root { --base: red } .pill { --glow: var(--base) }').specs,
    ).toEqual([]);
    expect(tints('.y { color: red } @property --kind { syntax: "*" }').specs).toEqual([3]);
    // Tailwind's and libraries' properties have users we don't read.
    expect(tints('.y { color: red } :root { --tw-x: 1 }').all[0]).toMatch(/its users reach/);
    expect(tints('.y { color: red } @property --bits-x { syntax: "*" }').all[0]).toMatch(
      /its users reach/,
    );
  });

  it('follows a property into the theme: colours paint, other namespaces can’t be placed', () => {
    const theme = '\n@theme inline { --color-glow: var(--hue); }';
    // bg-(--glow) and a `-glow` utility in B; one spec of it looks.
    expect(tints(`.y { color: red } :root { --hue: red }${theme}`).specs).toEqual([1]);
    expect(
      tints(`.y { color: red } :root { --hue: red }\n@theme { --breakpoint-x: var(--hue); }`).all,
    ).toHaveLength(1);
    expect(
      tints(`.y { color: red } :root { --hue: red }\n@theme { --weird: var(--hue); }`).all,
    ).toHaveLength(1);
  });

  it('follows keyframes to their users, @apply to its rule; other at-rules run everything', () => {
    expect(tints('.y { color: red } @keyframes spin { to { rotate: 1turn } }')).toMatchObject({
      specs: [3],
      names: [],
    });
    expect(
      tints('.y { color: red } @-webkit-keyframes spin { to { rotate: 1turn } }').specs,
    ).toEqual([3]);
    expect(tints('.y { color: red } .pill { @apply mt-1; }').specs).toEqual([0]);
    for (const extra of [
      '@font-face { font-family: x }',
      '@layer a;',
      '@theme { --color-x: red; }',
    ])
      expect(tints(`.y { color: red } ${extra}`).all[0], extra).toMatch(/directive/);
  });

  it('runs the whole suite past 80 % of the specs, for a sheet it can’t read or find', () => {
    expect(
      tints('.y { color: red } .pill, .tint-h-5, [data-row] { margin: 0 } #top { margin: 1px }')
        .all,
    ).toEqual([]);
    expect(
      tints('.y { color: red } .pill, .tint-h-5, [data-row], .x [style] { margin: 0 }', {
        total: 3,
      }).all,
    ).toEqual(['global CSS: its changed rules reach 3 of 3 specs']);
    expect(tints('.y { color: red').all[0]).toMatch(/can’t read its rules/);
    const gone = cssSelect(
      [{ path: `${S}gone.css`, oldPath: `${S}gone.css`, status: 'D' }],
      world({}),
    );
    expect(gone.all).toEqual([
      'global CSS: apps/web/src/gone.css: can’t read its rules (not found)',
    ]);
  });

  it('reads a deleted and a renamed sheet', () => {
    const w = world({});
    w.css.set(`${S}old.css`, { base: '.pill { margin: 0 }', head: null });
    expect([
      ...cssSelect([{ path: `${S}old.css`, oldPath: `${S}old.css`, status: 'D' }], w).specs.keys(),
    ]).toEqual([0]);
    w.css.set(`${S}new.css`, { base: null, head: '.pill { margin: 1px }' });
    expect([
      ...cssSelect([{ path: `${S}new.css`, oldPath: `${S}old.css`, status: 'R' }], w).specs.keys(),
    ]).toEqual([0]);
  });
});
