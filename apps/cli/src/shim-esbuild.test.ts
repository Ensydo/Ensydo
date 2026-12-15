/**
 * The shim's esbuild form (crates/ensydo-wasm/shim/esbuild.ts, the CLI's build) and the resolve guard Vitest needs
 * (plugin.ts). No WASM needed: the stand-ins are read from the bundle's text.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { shimEsbuild } from '../../../crates/ensydo-wasm/shim/esbuild.ts';
import { coreSrc, shim } from '../../../crates/ensydo-wasm/shim/plugin.ts';

const dir = mkdtempSync(join(tmpdir(), 'shim-esbuild-'));
const write = (name: string, text: string) => {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
};
const core = (name: string) => JSON.stringify(resolve(coreSrc, name));
const runtime = write(
  'runtime.ts',
  `import { formatHlc } from ${core('hlc.ts')};
export const RUNTIME_MARK = formatHlc;
export const port = (_m: string, _n: string, real: unknown) => real;`,
);

/** The bundle of `entry`'s code, with the shim over it. */
async function bundle(code: string, keepTs: (importer: string) => boolean = () => false) {
  const entry = write(`entry-${Math.random().toString(36).slice(2)}.ts`, code);
  const out = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    logLevel: 'silent',
    plugins: [shimEsbuild({ runtime, keepTs })],
  });
  return out.outputFiles[0]!.text;
}

describe('the shim for esbuild', () => {
  it('swaps a core module imported from outside the core for its stand-in', async () => {
    const text = await bundle(
      `import { formatHlc } from ${core('hlc.ts')}; console.log(formatHlc);`,
    );
    expect(text).toContain('$shim$formatHlc');
    expect(text).toContain('// ensydo-shim:hlc.ts');
    // No path of the machine it was built on.
    expect(text).not.toContain(coreSrc);
  });

  it("gives a stand-in's `export … from` the stand-ins of the modules it names", async () => {
    const text = await bundle(`import { newId } from ${core('ids.ts')}; console.log(newId);`);
    expect(text).toContain('$shim$newId');
    expect(text).toContain('// ensydo-shim:uuid.ts');
  });

  it('takes the real module through the `ensydo-real:` prefix', async () => {
    const text = await bundle(
      `import { formatHlc } from 'ensydo-real:${resolve(coreSrc, 'hlc.ts')}'; console.log(formatHlc);`,
    );
    expect(text).not.toContain('$shim$');
    expect(text).toContain('function formatHlc');
  });

  it('keeps the SHELL modules real', async () => {
    const text = await bundle(`import { setHost } from ${core('host.ts')}; console.log(setHost);`);
    expect(text).not.toContain('$shim$');
    expect(text).toContain('function setHost');
  });

  it('keeps the real core for the importers keepTs names', async () => {
    const text = await bundle(
      `import { formatHlc } from ${core('hlc.ts')}; console.log(formatHlc);`,
      (importer) => importer.includes('/entry-'),
    );
    expect(text).not.toContain('$shim$');
    expect(text).toContain('function formatHlc');
  });

  it('keeps the runtime, and the core itself, on the real modules', async () => {
    // The runtime imports hlc.ts and the stand-in imports the runtime: no cycle, and one real copy.
    const text = await bundle(
      `import { formatHlc } from ${core('hlc.ts')}; console.log(formatHlc);`,
    );
    expect(text.match(/function formatHlc/g)).toHaveLength(1);
    expect(text).toContain('var port = ');
  });
});

describe("the shim's resolve guard for Vitest", () => {
  type Resolve = (this: unknown, source: string, importer?: string, o?: object) => Promise<unknown>;
  const resolveId = shim({ app: true }).resolveId as unknown as Resolve;
  const ctx = { resolve: async () => ({ id: resolve(coreSrc, 'hlc.ts') }) };

  it('leaves what the runner asks again, with the root index.html as importer, alone', async () => {
    // A real importer outside the core swaps; the runner's second look must not swap the core's own.
    expect(await resolveId.call(ctx, '../hlc', join(dir, 'app.ts'), {})).toContain('ensydo-shim:');
    expect(await resolveId.call(ctx, '/@fs/x/hlc.ts', join(dir, 'index.html'), {})).toBeNull();
  });

  it('passes a stand-in id on as it is', async () => {
    const id = '\0ensydo-shim:/x/hlc.ts';
    expect(await resolveId.call(ctx, id, join(dir, 'index.html'), {})).toBe(id);
  });
});
