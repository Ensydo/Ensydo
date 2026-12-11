import { describe, expect, it } from 'vitest';
import { injectLater, laterFiles } from './later-files.ts';

const M = 'node_modules/.pnpm/mermaid@12.2.0/node_modules/mermaid/dist';

describe('later-files', () => {
  // The app's start, a diagram part that imports Mermaid lazily, Mermaid with a diagram type it
  // loads lazily, a dependency only Mermaid uses, and one it shares with the app (DOMPurify).
  const manifest = {
    'src/routes/+layout.svelte': { file: '_app/immutable/nodes/0.js', imports: ['shared'] },
    'src/lib/diagram-render.ts': {
      file: '_app/immutable/chunks/render.js',
      imports: ['purify'],
      dynamicImports: [`${M}/mermaid.core.mjs`],
    },
    purify: { file: '_app/immutable/chunks/purify.js' },
    shared: { file: '_app/immutable/chunks/shared.js' },
    [`${M}/mermaid.core.mjs`]: {
      file: '_app/immutable/chunks/core.js',
      imports: ['purify', 'd3', 'shared'],
      dynamicImports: [`${M}/chunks/flowDiagram.mjs`],
      css: ['_app/immutable/assets/core.css'],
    },
    [`${M}/chunks/flowDiagram.mjs`]: { file: '_app/immutable/chunks/flow.js', imports: ['d3'] },
    d3: { file: '_app/immutable/chunks/d3.js' },
    'node_modules/.pnpm/@mermaid-js+parser@1.0.0/node_modules/@mermaid-js/parser/dist/x.mjs': {
      file: '_app/immutable/chunks/parser.js',
    },
  };

  it("lists the files only Mermaid needs, not what the app's own code shares with it", () => {
    expect(laterFiles(manifest).sort()).toEqual(
      [
        '/_app/immutable/assets/core.css',
        '/_app/immutable/chunks/core.js',
        '/_app/immutable/chunks/d3.js',
        '/_app/immutable/chunks/flow.js',
        '/_app/immutable/chunks/parser.js',
      ].sort(),
    );
  });

  it('lists the drawing editor’s chunks too, not what the previews that load it share (XHNK3oSe)', () => {
    const R = 'node_modules/.pnpm/react-dom@19.3.1/node_modules/react-dom/client.js';
    const drawing = {
      ...manifest,
      'src/lib/previews.ts': {
        file: '_app/immutable/chunks/previews.js',
        imports: ['shared'],
        dynamicImports: ['src/lib/drawing/island.ts'],
      },
      'src/lib/drawing/island.ts': {
        file: '_app/immutable/chunks/island.js',
        imports: [R, 'shared'],
        css: ['_app/immutable/assets/island.css'],
      },
      [R]: { file: '_app/immutable/chunks/react.js' },
    };
    const files = laterFiles(drawing);
    expect(files).toEqual(
      expect.arrayContaining([
        '/_app/immutable/chunks/island.js',
        '/_app/immutable/assets/island.css',
        '/_app/immutable/chunks/react.js',
      ]),
    );
    expect(files).not.toContain('/_app/immutable/chunks/previews.js');
    expect(files).not.toContain('/_app/immutable/chunks/shared.js');
  });

  it("says so when there's no Mermaid in the build (renamed or moved)", () => {
    expect(() => laterFiles({ a: { file: 'a.js' } })).toThrow(/no Mermaid/);
  });

  it('writes the list into the built worker in place of its placeholder', () => {
    const files = ['/_app/immutable/chunks/a.js'];
    const out = injectLater('const L=`__LATER_FILES__`;x(L)', files);
    expect(out).not.toContain('__LATER_FILES__');
    const literal = /const L=(.*);x/.exec(out)![1]!;
    expect(JSON.parse(JSON.parse(literal) as string)).toEqual(files);
    expect(injectLater(`a('__LATER_FILES__')`, [])).toBe(`a("[]")`);
    expect(() => injectLater('nothing here', files)).toThrow(/exactly once/);
    expect(() => injectLater(`"__LATER_FILES__" '__LATER_FILES__'`, files)).toThrow();
  });
});
