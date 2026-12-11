import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { rebaseResolving } from './budget-merge.ts';
import { Git } from './git.ts';
import { squashBase, squashedFrom, TRAILER } from './squash.ts';

/** The cut-over's squash in a throwaway repo: old main, a branch cut from it, the squashed main. */
describe('rebasing a branch from before the squash (K4NDI4II)', () => {
  const root = mkdtempSync(join(tmpdir(), 'squash-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'commit.gpgsign=false', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@example.com',
      },
    }).trim();
  const commit = (msg: string, file: string, text: string) => {
    writeFileSync(join(root, file), text);
    git('add', '-A');
    git('commit', '-q', '-m', msg);
    return git('rev-parse', 'HEAD');
  };

  git('init', '-q', '-b', 'main');
  // rebaseResolving runs git without the env above: the repo's own identity (CI has no global one)
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  git('config', 'commit.gpgsign', 'false');
  commit('feat: one', 'a.txt', 'a\n');
  const cut = commit('feat: two', 'b.txt', 'b\n');
  // a worker's branch, cut before main's newest commit
  git('checkout', '-q', '-b', 'topic');
  commit('feat(web): the topic', 't.txt', 't\n');
  commit('fix(web): the topic, fixed', 't.txt', 't2\n');
  const landed = commit('feat(web): landed already', 'l.txt', 'l\n');
  git('checkout', '-q', 'main');
  commit('feat: three', 'c.txt', 'c\n');
  // the branch's last commit landed on main (dev/land's rebase made a copy): git drops it
  git('cherry-pick', landed);
  const oldMain = commit('fix(web): changed again on main', 'l.txt', 'l2\n');
  // the squash: main's tree as one root commit, then the cut-over commit
  const squashed = git(
    'commit-tree',
    `${oldMain}^{tree}`,
    '-m',
    'Ensydo, open-source release',
    '-m',
    `${TRAILER}: ${oldMain}`,
  );
  git('checkout', '-q', '-B', 'main', squashed);
  const newMain = commit('chore(release): continue the build numbers', 'dev-offset', '2\n');
  git('checkout', '-q', 'topic');

  it('finds the old main to rebase from', () => {
    const g = new Git(root);
    expect(squashedFrom(g, 'main')).toBe(oldMain);
    expect(squashBase(g, 'main')).toBe(oldMain);
    expect(git('merge-base', 'HEAD', oldMain)).toBe(cut);
    expect(squashedFrom(g, oldMain)).toBeNull(); // the old history isn't squashed
    expect(squashBase(g, oldMain)).toBeNull(); // shares history: a plain rebase
  });

  it('replays only the branch’s own commits onto the squashed main, not the landed one', () => {
    const r = rebaseResolving(new Git(root), 'main');
    expect(r.ok).toBe(true);
    expect(r.notes.join()).toContain('squashed history');
    expect(git('log', '--format=%s', 'main..HEAD').split('\n')).toEqual([
      'fix(web): the topic, fixed',
      'feat(web): the topic',
    ]);
    expect(git('merge-base', 'HEAD', 'main')).toBe(newMain);
    expect(readFileSync(join(root, 'c.txt'), 'utf8')).toBe('c\n');
    expect(readFileSync(join(root, 't.txt'), 'utf8')).toBe('t2\n');
    expect(squashBase(new Git(root), 'main')).toBeNull(); // on the new history now
  });

  it('says so when the old history is missing', () => {
    const orphan = git(
      'commit-tree',
      `${newMain}^{tree}`,
      '-m',
      'squashed',
      '-m',
      `${TRAILER}: ${'0'.repeat(40)}`,
    );
    expect(() => squashedFrom(new Git(root), orphan)).toThrow(/fetch the old history/);
  });
});
