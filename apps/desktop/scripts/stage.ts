/**
 * The folder electron-builder packs (scripts/windows.ts, scripts/mac.ts): the built bundles
 * (`pnpm --filter @ensydo/desktop build` first) and a package.json with the version. main/preload
 * are esbuild bundles with every dependency inside: nothing to install or rebuild.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** File and executable name (lower case); the name people see is `productName`. */
export const PRODUCT = 'ensydo';

/** The Electron version electron-builder packs: the one the app is built and tested with. */
export const electronVersion = (
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  }
).devDependencies.electron;

/** Copies dist/ to `stage` (emptied first) with the app's package.json for `version`. */
export function stageApp(stage: string, version: string): void {
  const dist = join(root, 'dist');
  try {
    readFileSync(join(dist, 'main.cjs'));
  } catch {
    throw new Error(`No ${dist}/main.cjs: pnpm --filter @ensydo/desktop build`);
  }
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(dist, stage, { recursive: true });
  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        name: PRODUCT,
        productName: 'Ensydo',
        version,
        description: 'Ensydo',
        author: 'Christoph Schorn',
        license: 'AGPL-3.0-only',
        main: 'main.cjs',
      },
      null,
      2,
    ),
  );
}
