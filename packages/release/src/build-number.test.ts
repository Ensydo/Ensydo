import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { afterAll, expect, it } from 'vitest';

/**
 * dev/build-number is the Android versionCode and the image's BUILD: the commit count plus the
 * commit's dev/build-offset, so the number keeps going up when the history starts again from one
 * squashed commit (K4NDI4II). Played in a throwaway repo with a copy of the script.
 */
const repo = normalize(join(dirname(new URL(import.meta.url).pathname), '../../..'));
const dir = mkdtempSync(join(tmpdir(), 'build-number-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  }).trim();
const number = (rev?: string) =>
  Number(
    execFileSync(join(dir, 'dev/build-number'), rev ? [rev] : [], { encoding: 'utf8' }).trim(),
  );

git('init', '-q', '-b', 'main');
mkdirSync(join(dir, 'dev'));
copyFileSync(join(repo, 'dev/build-number'), join(dir, 'dev/build-number'));
const commit = (msg: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', msg);
  return git('rev-parse', 'HEAD');
};

it('is the commit count without an offset file', () => {
  commit('feat: one');
  const two = commit('feat: two');
  commit('feat: three');
  expect(number()).toBe(3);
  expect(number(two)).toBe(2);
});

it('adds the commit’s own offset, and keeps going up after a squash', () => {
  const old = number(); // 3: the old history's newest
  const root = git('commit-tree', `${git('rev-parse', 'HEAD^{tree}')}`, '-m', 'squashed');
  git('checkout', '-q', '-B', 'main', root);
  expect(number()).toBe(1); // the squash alone would go down
  writeFileSync(join(dir, 'dev/build-offset'), `${old - 1}\n`);
  const cut = commit('chore(release): continue the build numbers');
  expect(number(cut)).toBe(old + 1);
  commit('feat: next');
  expect(number()).toBe(old + 2);
  expect(number(root)).toBe(1); // the root has no offset file yet
});
