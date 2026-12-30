import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * dev/gate.sh keeps what the first run left: Playwright empties its folder when the rerun starts,
 * and a flaky test's error context went with it, before the job uploaded anything (AGvzrtMO).
 */
const script = new URL('../../../dev/gate.sh', import.meta.url).pathname;

/** The gate with a container that is a folder, and a Playwright that fails its first `red` runs. */
function gate(folder: string, red: number) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-sh-'));
  const box = join(dir, 'box');
  const bin = join(dir, 'bin');
  mkdirSync(box);
  mkdirSync(bin);
  const program = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  program(
    'docker',
    `[ "$1" = exec ] || exit 0
shift
while [ "$1" = -e ]; do shift 2; done
shift
cd "${box}" && "$@"`,
  );
  // The gate's verdict (packages/release cli.ts): the last run's exit.
  program('node', 'echo "rc=$3"; echo flaky=1; echo quarantined=0');
  program(
    'pnpm',
    `n=$(($(cat ../runs 2>/dev/null || echo 0) + 1)); echo $n > ../runs
rm -rf ${folder}; mkdir -p ${folder}/one
[ $n -gt ${red} ] || { echo "run $n" > ${folder}/one/error-context.md; exit 1; }`,
  );
  const r = spawnSync('bash', [script, 'e2e', 'specs', '--', '--shard=1/2'], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, LIMIT: '5' },
  });
  expect(r.stderr).toBe('');
  return { rc: r.status, box };
}

describe('dev/gate.sh', () => {
  it("keeps a flaky test's first failure past the rerun", () => {
    const { rc, box } = gate('test-results', 1);
    expect(rc).toBe(0);
    const first = join(box, 'test-results/first-run/one/error-context.md');
    expect(readFileSync(first, 'utf8')).toBe('run 1\n');
  });

  it("keeps motion's, next to what the rerun left", () => {
    const { rc, box } = gate('motion-results/.playwright', 2);
    expect(rc).toBe(1);
    const read = (f: string) => readFileSync(join(box, 'motion-results', f), 'utf8');
    expect(read('first-run/.playwright/one/error-context.md')).toBe('run 1\n');
    expect(read('.playwright/one/error-context.md')).toBe('run 2\n');
  });

  it('a green run has none', () => {
    const { rc, box } = gate('test-results', 0);
    expect(rc).toBe(0);
    expect(existsSync(join(box, 'test-results/first-run'))).toBe(false);
  });
});
