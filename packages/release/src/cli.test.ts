import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from './cli.ts';

// The commands run git in the working directory: a throwaway repo (vitest's forks pool allows chdir).
let dir: string;
let printed: string[];
let errors: string[];
const home = process.cwd();
const git = (...a: string[]) =>
  execFileSync('git', a, {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });
const commit = (s: string) => git('commit', '-q', '--allow-empty', '-m', s);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-cli-'));
  git('init', '-q', '-b', 'main');
  process.chdir(dir);
  printed = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation((l: string) => void printed.push(l));
  vi.spyOn(console, 'error').mockImplementation((l: string) => void errors.push(l));
});
afterEach(() => {
  process.chdir(home);
  vi.restoreAllMocks();
});

describe('cli', () => {
  it('check fails on a commit of the range with another subject, and says how', async () => {
    commit('feat: one');
    git('tag', 'v0.1.0');
    commit('fix(web): two');
    expect(await main(['check', 'v0.1.0..HEAD'])).toBe(0);
    commit('Phones: three');
    expect(await main(['check', 'v0.1.0..HEAD'])).toBe(1);
    expect(errors[0]).toMatch(/^not a conventional commit: [0-9a-f]+ Phones: three$/);
    expect(errors[1]).toContain('type(scope)!: what changed');
  });

  it('check-msg reads a message file as git writes it', async () => {
    const f = join(dir, 'MSG');
    writeFileSync(f, 'feat(cli): x\n\n# comment\n');
    expect(await main(['check-msg', f])).toBe(0);
    writeFileSync(f, '# comment\nAdd a thing\n');
    expect(await main(['check-msg', f])).toBe(1);
    expect(errors[0]).toMatch(/not a conventional commit: Add a thing/);
  });

  it('bump and notes print the next version and the notes', async () => {
    commit('feat: one');
    git('tag', 'v0.1.0');
    commit('fix: two');
    expect(await main(['bump', 'v0.1.0', 'HEAD'])).toBe(0);
    expect(await main(['notes', 'v0.1.0', 'HEAD'])).toBe(0);
    expect(printed).toEqual(['0.1.1', '### Fixes\n\n- two\n']);
  });

  it('the release steps need TOKEN and API', async () => {
    vi.stubEnv('TOKEN', '');
    await expect(main(['prune'])).rejects.toThrow(/needs the env TOKEN and API/);
    vi.unstubAllEnvs();
  });

  it('gate prints the verdict of a Playwright run and its rerun alone', async () => {
    const t = '[chromium] › e2e/a.spec.ts:3:1 › a';
    const full = join(dir, 'full.log');
    const rerun = join(dir, 'rerun.log');
    writeFileSync(full, `  1 failed\n    ${t}\n  1 flaky\n    ${t}2\n  9 passed (1m)\n`);
    writeFileSync(rerun, `  1 passed (2s)\n`);
    expect(await main(['gate', '0', full, rerun])).toBe(0);
    expect(printed).toEqual([
      'FLAKY: e2e/a.spec.ts › a2',
      'FLAKY: e2e/a.spec.ts › a',
      'rc=0',
      'flaky=2',
      'quarantined=0',
    ]);
    printed = [];
    writeFileSync(rerun, `  1 failed\n    ${t}\n`);
    expect(await main(['gate', '1', full, rerun])).toBe(0);
    expect(printed.slice(-3)).toEqual(['rc=1', 'flaky=1', 'quarantined=0']);
  });

  it('shows the usage for an unknown command', async () => {
    expect(await main(['nope'])).toBe(2);
    expect(errors[0]).toContain('node packages/release/src/cli.ts <command>');
  });
});
