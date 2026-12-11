import { describe, expect, it } from 'vitest';
import { inject, oneWave, preloads, startFiles } from '../../dev/preload';

// A build's client manifest in miniature (keys as Vite writes them)
const manifest = {
  'node_modules/@sveltejs/kit/src/runtime/client/entry.js': {
    file: '_app/e/start.js',
    imports: ['_a'],
  },
  '.svelte-kit/generated/build/client-optimized/app.js': { file: '_app/e/app.js', imports: ['_a'] },
  '.svelte-kit/generated/build/client-optimized/nodes/0.js': {
    file: '_app/n/0.js',
    css: ['_app/x/0.css'],
  },
  '.svelte-kit/generated/build/client-optimized/nodes/2.js': {
    file: '_app/n/2.js',
    imports: ['_b'],
  },
  '.svelte-kit/generated/build/client-optimized/nodes/3.js': {
    file: '_app/n/3.js',
    imports: ['_c'],
  },
  'node_modules/libsodium-wrappers-sumo/dist/libsodium-wrappers.mjs': { file: '_app/c/sodium.js' },
  'src/lib/components/app/MainApp.svelte': {
    file: '_app/c/main.js',
    imports: ['_b', '_m'],
    css: ['_app/x/main.css'],
  },
  _a: { file: '_app/c/a.js' },
  _b: { file: '_app/c/b.js', imports: ['_a'] },
  _c: { file: '_app/c/dev-only.js' },
  _m: { file: '_app/c/m.js', css: ['_app/x/m.css'] },
};
const nodes: Record<string, string> = {
  '.svelte-kit/generated/build/client-optimized/nodes/0.js':
    'export ... "../src/routes/+layout.svelte"',
  '.svelte-kit/generated/build/client-optimized/nodes/2.js':
    'export ... "../src/routes/[...path]/+page.svelte"',
  '.svelte-kit/generated/build/client-optimized/nodes/3.js':
    'export ... "../src/routes/dev/+layout.svelte"',
};
const nodeOf = (k: string) => nodes[k] ?? '';

describe('start preloads', () => {
  it("takes the start's files with everything they import, once, and not other routes'", () => {
    const { js, css } = startFiles(manifest, nodeOf);
    expect(js.sort()).toEqual(
      [
        '_app/c/a.js',
        '_app/c/b.js',
        '_app/c/m.js',
        '_app/c/main.js',
        '_app/c/sodium.js',
        '_app/e/app.js',
        '_app/e/start.js',
        '_app/n/0.js',
        '_app/n/2.js',
      ].sort(),
    );
    expect(css.sort()).toEqual(['_app/x/0.css', '_app/x/m.css', '_app/x/main.css']);
  });

  it('names in index.html what runs before the page, not what only MainApp needs (QukMTK3k)', () => {
    const { js, css } = preloads(manifest, nodeOf);
    expect(js.sort()).toEqual(
      [
        '_app/c/a.js',
        '_app/c/b.js', // the page's too
        '_app/c/sodium.js',
        '_app/e/app.js',
        '_app/e/start.js',
        '_app/n/0.js',
        '_app/n/2.js',
      ].sort(),
    );
    expect(css).toEqual(['_app/x/0.css']);
  });

  it("passes when a start script asks for all of MainApp's files at once, fails when not", () => {
    // What Vite's preload helper writes where the page import()s MainApp
    const page = `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["../c/main.js","../c/b.js","../c/a.js","../c/m.js","../x/m.css","../x/main.css"])))=>i.map(i=>d[i]);`;
    const read = (text: string) => (f: string) => (f === '_app/n/2.js' ? text : '');
    expect(() => oneWave(manifest, nodeOf, read(page))).not.toThrow();
    expect(() => oneWave(manifest, nodeOf, read(page.replace('"../c/m.js",', '')))).toThrow(
      /m\.js/,
    );
    expect(() => oneWave(manifest, nodeOf, read('import("./main.js")'))).toThrow();
  });

  it('fails the build when a start file is no longer there', () => {
    const { 'src/lib/components/app/MainApp.svelte': _, ...rest } = manifest;
    expect(() => preloads(rest, nodeOf)).toThrow(/MainApp/);
    const { 'node_modules/libsodium-wrappers-sumo/dist/libsodium-wrappers.mjs': __, ...more } =
      manifest;
    expect(() => preloads(more, nodeOf)).toThrow(/libsodium/);
  });

  it("leaves out what the page preloads already (SvelteKit's own links)", () => {
    const html = inject('<head>\n<link href="/_app/a.js" rel="modulepreload">\n</head>', {
      js: ['_app/a.js', '_app/b.js'],
      css: [],
    });
    expect(html.match(/_app\/a\.js/g)).toHaveLength(1);
    expect(html).toContain('<link rel="modulepreload" href="/_app/b.js" />');
  });

  it('goes in the head once', () => {
    const html = inject('<html>\n  <head>\n    <title>t</title>\n  </head>\n</html>', {
      js: ['_app/a.js'],
      css: ['_app/a.css'],
    });
    expect(html).toContain(
      '<link rel="modulepreload" href="/_app/a.js" />\n    <link rel="preload" href="/_app/a.css" as="style" />\n  </head>',
    );
    expect(() => inject(html, { js: [], css: [] })).toThrow();
  });
});
