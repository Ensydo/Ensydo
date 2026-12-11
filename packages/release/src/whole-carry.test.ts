import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { wholeCarried, wholeCovers } from './main-e2e-logic.ts';
import { notPassed } from './release-pick.ts';

/**
 * e2e-main skips a commit whose tree a landing's check ran the WHOLE suite green on (52ycVFh9):
 * dev/dev-check-status.sh sets `dev-e2e/<k>of<n>`, the plan reads them by tree.
 */
const ok = (context: string) => ({ context, status: 'success' });

describe('wholeCovers', () => {
  it('one unsharded pass covers', () => expect(wholeCovers([ok('dev-e2e/1of1')])).toBe(true));
  it('both shards of 2 cover', () =>
    expect(wholeCovers([ok('dev-e2e/2of2'), ok('dev-e2e/1of2')])).toBe(true));
  it('one shard of 2 is half the suite', () =>
    expect(wholeCovers([ok('dev-e2e/1of2')])).toBe(false));
  it('shards of different splits do not add up', () =>
    expect(wholeCovers([ok('dev-e2e/1of2'), ok('dev-e2e/2of3')])).toBe(false));
  it('a red or pending shard does not count', () => {
    expect(wholeCovers([ok('dev-e2e/1of2'), { context: 'dev-e2e/2of2', status: 'failure' }])).toBe(
      false,
    );
    expect(wholeCovers([{ context: 'dev-e2e/1of1', status: 'pending' }])).toBe(false);
  });
  it('other statuses (dev-check, e2e) are not a whole-suite pass', () =>
    expect(wholeCovers([ok('dev-check'), ok('e2e')])).toBe(false));
});

describe('wholeCarried', () => {
  const head = { sha: 'h', tree: 'T' };
  const st: Record<string, { context: string; status: string }[]> = {
    h: [],
    a: [ok('dev-e2e/1of1')],
    b: [ok('dev-e2e/1of1')],
  };
  const ask = (sha: string) => Promise.resolve(st[sha] ?? []);

  it('the same tree with a pass (even under another commit): carried', async () => {
    expect(await wholeCarried(head, [{ sha: 'a', tree: 'T' }], ask)).toBe('a');
  });
  it('the head itself having the pass carries', async () => {
    expect(await wholeCarried(head, [], (s) => Promise.resolve(s === 'h' ? st.a! : []))).toBe('h');
  });
  it('a pass on a different tree does not carry', async () => {
    expect(await wholeCarried(head, [{ sha: 'b', tree: 'OTHER' }], ask)).toBeNull();
  });
  it('same tree without a pass (a partial run, a red one): runs', async () => {
    expect(await wholeCarried(head, [{ sha: 'x', tree: 'T' }], ask)).toBeNull();
  });
  it('a status it cannot read does not carry', async () => {
    expect(
      await wholeCarried(head, [{ sha: 'a', tree: 'T' }], () => Promise.reject(new Error('x'))),
    ).toBeNull();
  });
});

const root = new URL('../../../', import.meta.url).pathname;
const script = join(root, 'dev/dev-check-status.sh');
const A = 'a'.repeat(40);

/** Runs dev-check-status.sh with a stand-in curl; the contexts it set. */
function run(lines: object[], job: string, shard: string) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-e2e-status-'));
  mkdirSync(join(dir, 'bin'));
  const calls = join(dir, 'calls');
  writeFileSync(
    join(dir, 'bin/curl'),
    `#!/bin/sh\nfor a; do printf '%s\\n' "$a"; done >> '${calls}'\nexit 0\n`,
  );
  chmodSync(join(dir, 'bin/curl'), 0o755);
  const results = join(dir, 'results.jsonl');
  writeFileSync(results, lines.map((l) => JSON.stringify(l) + '\n').join(''));
  spawnSync('bash', [script, results, A, job, shard], {
    encoding: 'utf8',
    env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, TOKEN: 't', API: 'https://g.test/api' },
  });
  let out = '';
  try {
    out = readFileSync(calls, 'utf8');
  } catch {
    /* no call */
  }
  return [...out.matchAll(/"context":"([^"]+)"/g)].map((m) => m[1]);
}

const row = (extra: object = {}) => ({
  label: 'after',
  sha: A,
  check: 'e2e',
  result: 'green',
  minutes: 20,
  ...extra,
});

describe('dev-check-status.sh: dev-e2e', () => {
  it('whole suite green, unsharded: dev-e2e/1of1', () =>
    expect(run([row({ scope: 'all' })], 'main', '')).toEqual(['dev-e2e/1of1']));
  it('a shard job: its own k of n', () =>
    expect(run([row({ scope: 'all', shard: '2/2' })], 'shard', '2/2')).toEqual(['dev-e2e/2of2']));
  it('a spec list (no scope): none', () => expect(run([row()], 'main', '')).toEqual([]));
  it('a red whole run: none', () =>
    expect(run([row({ scope: 'all', result: 'red' })], 'main', '')).toEqual([]));
  it('another commit: none', () =>
    expect(run([row({ scope: 'all', sha: 'b'.repeat(40) })], 'main', '')).toEqual([]));
});

describe('release pick', () => {
  const st = (context: string, status = 'success') => ({ context, status }) as never;
  const base = [st('CI / check (push)'), st('motion')];
  it('a commit covered by a whole-suite pass is still a candidate (its gate runs e2e)', () => {
    expect(notPassed([...base, st('dev-e2e/1of1')])).toBeNull();
  });
  it('half the suite, or no pass, is not', () => {
    expect(notPassed([...base, st('dev-e2e/1of2')])).toBe('no e2e yet');
    expect(notPassed(base)).toBe('no e2e yet');
  });
});

describe('dev-check-status.sh: shard jobs', () => {
  it('a shard job sets only its dev-e2e, never dev-check', () =>
    expect(
      run(
        [
          row({ scope: 'all', shard: '2/2' }),
          { ...row(), check: 'check' },
          { ...row(), check: 'unit' },
        ],
        'shard',
        '2/2',
      ),
    ).toEqual(['dev-e2e/2of2']));
});

describe('dev/whole-suite.sh: is_whole_suite', () => {
  const whole = (...args: string[]) =>
    spawnSync(
      'bash',
      ['-c', '. "$0"; is_whole_suite "$@"', join(root, 'dev/whole-suite.sh'), ...args],
      { encoding: 'utf8' },
    ).status === 0;
  it('no spec list, no repeat, service worker on: the whole suite', () =>
    expect(whole('', '1')).toBe(true));
  it('a spec list is not', () => expect(whole('e2e/a.spec.ts', '1')).toBe(false));
  it('repeat-each is not', () => expect(whole('', '5')).toBe(false));
  it('a service-worker-blocked run is not (the landing check)', () =>
    expect(whole('', '1', '-e', 'E2E_SERVICE_WORKERS=block')).toBe(false));
});
