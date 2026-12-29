import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Runs dev/stack-pull.sh with a docker whose first `broken` pulls break off; the pulls it saw. */
function pull(broken: number, images = ['ensydo:e2e', 'db:18@sha256:aa', 'db:18@sha256:aa']) {
  const dir = mkdtempSync(join(tmpdir(), 'stack-pull-'));
  const log = join(dir, 'log');
  writeFileSync(log, '');
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/bash
if [ "$1" = compose ]; then printf '%s\\n' ${images.join(' ')}; exit 0; fi
echo "$*" >> ${log}
[ "$(wc -l < ${log})" -gt ${broken} ] || { echo EOF >&2; exit 1; }
`,
  );
  chmodSync(join(dir, 'docker'), 0o755);
  const { status } = spawnSync(`${root}dev/stack-pull.sh`, ['docker', 'compose', '-f', 'x.yaml'], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, STACK_PULL_WAIT: '0' },
  });
  return { status, pulls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
}

// The pull of the database's image broke off (EOF), and the emulator job was red (5Pc6Ajlu).
describe('dev/stack-pull.sh', () => {
  it('pulls what comes from a registry, once when it works', () => {
    expect(pull(0)).toEqual({ status: 0, pulls: ['pull -q db:18@sha256:aa'] });
  });

  it('tries a pull that broke off again, and gives up after three', () => {
    expect(pull(2)).toMatchObject({ status: 0, pulls: { length: 3 } });
    expect(pull(9)).toMatchObject({ status: 1, pulls: { length: 3 } });
  });

  it('fails when no image is pinned: it would check nothing', () => {
    expect(pull(0, ['ensydo:e2e'])).toEqual({ status: 1, pulls: [] });
  });

  it.each([
    ['.github/workflows/ci.yml', '"${dc[@]}" up -d --wait ensydo'],
    ['.github/actions/stack/action.yml', '$COMPOSE run -d --name e2e'],
    ['.github/actions/native-server/action.yml', '"${dc[@]}" up -d --wait'],
    ['.github/workflows/release.yml', '$COMPOSE run -d --name e2e'],
    ['.github/workflows/api.yml', '$COMPOSE up -d --wait'],
  ])('runs before the stack starts in %s', (file, start) => {
    const starts = readFileSync(root + file, 'utf8')
      .split(start)
      .slice(0, -1);
    expect(starts).not.toEqual([]);
    for (const before of starts)
      expect(before.trimEnd().split('\n').slice(-3).join('\n')).toContain('dev/stack-pull.sh');
  });
});
