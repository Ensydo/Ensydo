import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Node 22 to 24.10 warn when node:sqlite loads; newer ones don't, so the warning is also emitted
// by hand below to test the filter on any Node.
const cli = join(import.meta.dirname, '..');
const warning = 'SQLite is an experimental feature and might change at any time';

test('the built ensydo.mjs prints no ExperimentalWarning', { timeout: 60_000 }, () => {
  execFileSync('pnpm', ['build', '--quick'], { cwd: cli, stdio: 'ignore' });
  const bundle = join(cli, 'dist/ensydo.mjs');
  // A static import loads node:sqlite (and warns) before any of the CLI's code runs.
  expect(readFileSync(bundle, 'utf8')).not.toMatch(/from\s*["']node:sqlite["']/);
  const run = spawnSync(process.execPath, [bundle, 'help'], { encoding: 'utf8' });
  expect(run.status).toBe(0);
  expect(run.stdout).toContain('ensydo whoami');
  expect(run.stderr).not.toContain('ExperimentalWarning');
});

test('opening a database stays quiet, other warnings still show', { timeout: 30_000 }, () => {
  const script = `
    const { DatabaseSync } = await import('./src/sqlite.ts');
    new DatabaseSync(':memory:').exec('select 1');
    process.emitWarning(${JSON.stringify(warning)}, 'ExperimentalWarning');
    process.emitWarning(${JSON.stringify(warning)}, { type: 'ExperimentalWarning' });
    process.emitWarning('something else', 'ExperimentalWarning');
  `;
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    {
      cwd: cli,
      encoding: 'utf8',
    },
  );
  expect(run.status).toBe(0);
  expect(run.stderr).not.toContain('SQLite');
  expect(run.stderr).toContain('ExperimentalWarning: something else');
});
