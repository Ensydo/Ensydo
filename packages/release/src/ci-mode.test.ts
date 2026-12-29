import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ALWAYS_FULL, main, modeOf, NEXT } from './ci-mode.ts';
import { Git } from './git.ts';

// xDzlhfj8: Run workflow without `full` compared the branch's last commit only.

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));

describe('what a CI run compares', () => {
  let git: Git;
  let dir: string;
  /** next's commit the branch left from, the branch's three, and next's newest. */
  let left: string, rust: string, web: string, docs: string, newer: string;

  const commit = (file: string, text: string) => {
    mkdirSync(join(dir, dirname(file)), { recursive: true });
    writeFileSync(join(dir, file), text);
    git.run('add', '-A');
    git.run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', file);
    return git.run('rev-parse', 'HEAD');
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ci-mode-'));
    git = new Git(dir);
    git.run('init', '-q', '-b', 'next');
    commit('README.md', 'a');
    left = commit('README.md', 'b');
    git.run('checkout', '-q', '-b', 'topic');
    rust = commit('crates/ensydo-core/src/lib.rs', 'pub fn a() {}');
    web = commit('apps/cli/src/x.ts', 'export {};');
    docs = commit('docs/design.md', 'c');
    git.run('checkout', '-q', 'next');
    newer = commit('README.md', 'd');
    git.run('checkout', '-q', 'topic');
    git.run('update-ref', NEXT, newer);
  });

  const dispatch = (sha: string, over = {}) =>
    modeOf(git, { EVENT: 'workflow_dispatch', GITHUB_SHA: sha, WANT_FULL: 'false', ...over });

  it('a dispatched branch: all its commits, not the last one alone', () => {
    expect(dispatch(docs)).toMatchObject({ full: false, base: left, head: docs });
    expect(dispatch(web)).toMatchObject({ full: false, base: left, head: web });
  });

  it('the plan sees what an earlier commit changed', () => {
    const { base, head } = dispatch(docs);
    const plan = (from: string) =>
      execFileSync('node', [CLI, 'pr-gates', from, head], { cwd: dir, encoding: 'utf8' });
    expect(plan(base)).toMatch(/^rust=true$/m);
    // As it was: the last commit is only docs, and the crates went unchecked.
    expect(plan(`${head}^`)).toMatch(/^rust=false$/m);
  });

  it('a branch that merged next in: still all of its own', () => {
    git.run('checkout', '-q', '-b', 'merged', docs);
    git.run(
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'merge',
      '-q',
      '--no-edit',
      NEXT,
    );
    const head = git.run('rev-parse', 'HEAD');
    const m = dispatch(head);
    expect(m.base).toBe(newer);
    expect(git.run('diff', '--name-only', m.base, m.head).split('\n')).toEqual([
      'apps/cli/src/x.ts',
      'crates/ensydo-core/src/lib.rs',
      'docs/design.md',
    ]);
    git.run('checkout', '-q', 'topic');
  });

  it('no base to trust: everything', () => {
    // next itself, or a commit it has already.
    expect(dispatch(newer)).toMatchObject({ full: true, base: '', head: newer });
    expect(dispatch(left)).toMatchObject({ full: true, base: '' });
    // Unrelated histories.
    const lone = git.run(
      ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
      ...['commit-tree', `${docs}^{tree}`, '-m', 'x'],
    );
    expect(dispatch(lone)).toMatchObject({ full: true, base: '' });
    expect(dispatch('f'.repeat(40))).toMatchObject({ full: true, base: '' });
    // No next in the checkout.
    git.run('update-ref', '-d', NEXT);
    expect(dispatch(docs)).toMatchObject({ full: true, base: '' });
    git.run('update-ref', NEXT, newer);
  });

  it('asked for everything, and the nightly', () => {
    expect(dispatch(docs, { WANT_FULL: 'true' })).toMatchObject({ full: true, nightly: false });
    expect(dispatch(docs, { WANT_FULL: 'true', WANT_NIGHTLY: 'true' })).toMatchObject({
      full: true,
      nightly: true,
    });
    // `full` is off by default, and the nightly's parts are on top of everything.
    expect(dispatch(docs, { WANT_NIGHTLY: 'true' })).toMatchObject({ full: true, nightly: true });
    expect(modeOf(git, { EVENT: 'schedule', GITHUB_SHA: docs, WANT_FULL: '' })).toMatchObject({
      full: true,
      nightly: true,
    });
  });

  it('what goes to main: everything, without asking', () => {
    const on = (name: string) => dispatch(docs, { GITHUB_REF: `refs/heads/${name}` });
    for (const name of [
      'main',
      'next',
      'cloud/5Pc6Ajlu-batch9',
      'cloud/5Pc6Ajlu-batch5b',
      'cloud/5Pc6Ajlu-batch-10',
      'cloud/5Pc6Ajlu-batch12-fix2',
      'cloud/5Pc6Ajlu-batches',
      'cloud/xDzlhfj8-land7',
      'cloud/ios-landing',
      'landing/29-dec',
    ])
      expect(on(name), name).toMatchObject({ full: true, nightly: false, base: '' });
    for (const name of [
      'cloud/xDzlhfj8-fuzz-web',
      'cloud/8nq2R9Xq-landscape',
      'cloud/8nq2R9Xq-next',
      'cloud/8nq2R9Xq-main',
      'cloud/8nq2R9Xq-island',
    ])
      expect(on(name), name).toMatchObject({ full: false, base: left });
    // By the branch, not a tag of the same name.
    expect(ALWAYS_FULL.test('refs/tags/main')).toBe(false);
  });

  it('a pull request, a merge group and a push keep their own base', () => {
    expect(
      modeOf(git, { EVENT: 'pull_request', GITHUB_SHA: 'm', PR_BASE: newer, PR_HEAD: docs }),
    ).toMatchObject({ full: false, base: left, head: docs });
    expect(modeOf(git, { EVENT: 'merge_group', GITHUB_SHA: docs, QUEUE_BASE: rust })).toMatchObject(
      { full: false, base: rust, head: docs },
    );
    expect(modeOf(git, { EVENT: 'push', GITHUB_SHA: docs, BEFORE: rust })).toMatchObject({
      full: false,
      base: rust,
      head: docs,
    });
    // A new branch's push has no old end.
    expect(modeOf(git, { EVENT: 'push', GITHUB_SHA: docs, BEFORE: '0'.repeat(40) })).toMatchObject({
      full: false,
      base: `${docs}^`,
      head: docs,
    });
  });

  it('a pull request or merge group without a base: everything, not its last commit', () => {
    const gone = 'f'.repeat(40);
    for (const PR_BASE of [gone, '', undefined])
      expect(
        modeOf(git, { EVENT: 'pull_request', GITHUB_SHA: docs, PR_BASE, PR_HEAD: docs }),
      ).toMatchObject({ full: true, nightly: false, base: '' });
    expect(
      modeOf(git, { EVENT: 'pull_request', GITHUB_SHA: docs, PR_BASE: newer, PR_HEAD: gone }),
    ).toMatchObject({ full: true, base: '' });
    for (const QUEUE_BASE of [gone, '', undefined])
      expect(modeOf(git, { EVENT: 'merge_group', GITHUB_SHA: docs, QUEUE_BASE })).toMatchObject({
        full: true,
        base: '',
      });
  });

  it('writes the step’s outputs', () => {
    const out = join(dir, 'out');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { EVENT: 'workflow_dispatch', GITHUB_SHA: docs, WANT_FULL: 'false' };
    expect(main({ ...env, GITHUB_OUTPUT: out }, git)).toBe(0);
    log.mockRestore();
    expect(readFileSync(out, 'utf8')).toBe(
      `full=false\nnightly=false\nbase=${left}\nhead=${docs}\n`,
    );
  });
});
