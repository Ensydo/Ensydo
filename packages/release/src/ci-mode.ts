/**
 * What ci.yml's `plan` compares (its Mode step): the diff's two ends, or everything (`full`).
 *
 * - A pull request, a merge group and a push name their base themselves. When a pull request's or a
 *   group's can't be told, everything runs.
 * - Run workflow on a branch: the branch's whole diff, from where it left `next` (the branch the
 *   work goes to). It used to be the branch's last commit alone, so what an earlier one changed went
 *   unchecked (xDzlhfj8). Without a base to trust (no `next` in the checkout, no common commit, or
 *   nothing of its own to compare), everything runs.
 * - Run workflow with `full` or `nightly`, and always on what goes to main (main, next, a branch
 *   named as a batch or a landing: `ALWAYS_FULL`): everything.
 */
import { appendFileSync } from 'node:fs';
import { Git } from './git.ts';

export const NEXT = 'refs/remotes/origin/next';

/**
 * Branches Run workflow checks in full whatever its inputs say: main, next, and those that gather
 * commits for main: `batch` or `landing` anywhere in the name (`cloud/<task>-batch9`), or `land` as a
 * part of it (`…-land7`).
 */
export const ALWAYS_FULL =
  /^refs\/heads\/(?:main$|next$|.*(?:batch|landing)|(?:.*[/_-])?land\d*(?:[/_-]|$))/i;

export interface Mode {
  full: boolean;
  nightly: boolean;
  /** Empty when everything runs. */
  base: string;
  head: string;
  why: string;
}

/** The step's `env:`; an input is empty on a schedule or a push, 'true' or 'false' when dispatched. */
export interface ModeEnv {
  EVENT?: string;
  GITHUB_REF?: string;
  GITHUB_SHA?: string;
  WANT_FULL?: string;
  WANT_NIGHTLY?: string;
  PR_BASE?: string;
  PR_HEAD?: string;
  QUEUE_BASE?: string;
  BEFORE?: string;
}

function mergeBase(git: Git, a: string, b: string): string | null {
  try {
    return git.run('merge-base', a, b) || null;
  } catch {
    return null;
  }
}

export function modeOf(git: Git, env: ModeEnv): Mode {
  const event = env.EVENT ?? '';
  const sha = env.GITHUB_SHA ?? '';
  const all = (why: string, nightly = false): Mode => ({
    full: true,
    nightly,
    base: '',
    head: sha,
    why,
  });
  if (event === 'schedule' && !env.WANT_FULL) return all('the nightly', true);
  if (env.WANT_FULL === 'true') return all('asked for everything', env.WANT_NIGHTLY === 'true');

  if (event === 'workflow_dispatch') {
    // The nightly parts are on top of everything.
    if (env.WANT_NIGHTLY === 'true') return all('asked for the nightly', true);
    if (ALWAYS_FULL.test(env.GITHUB_REF ?? ''))
      return all(`${env.GITHUB_REF} goes to main: everything`);
  }

  const diff = (base: string, head: string, why: string): Mode => ({
    full: false,
    nightly: false,
    base,
    head,
    why,
  });
  if (event === 'workflow_dispatch') {
    const base = mergeBase(git, NEXT, sha);
    if (!base) return all('no common commit with next: everything');
    if (base === git.commit(sha)) return all('nothing next doesn’t have: everything');
    return diff(base, sha, 'the branch since it left next');
  }
  if (event === 'pull_request' || event === 'merge_group') {
    const pr = event === 'pull_request';
    const head = pr ? (env.PR_HEAD ?? '') : sha;
    const base = pr ? mergeBase(git, env.PR_BASE ?? '', head) : env.QUEUE_BASE;
    if (!base || !git.commit(base)) return all(`no base for the ${event}: everything`);
    return diff(base, head, event);
  }
  // A push whose old end is gone (a new branch): its last commit. (main's and next's plans don't
  // go by the diff.)
  const base = env.BEFORE && git.commit(env.BEFORE) ? env.BEFORE : `${sha}^`;
  return diff(base, sha, event);
}

/** cli.ts `ci-mode`: full=, nightly=, base= and head= to $GITHUB_OUTPUT. */
export function main(env: ModeEnv & NodeJS.ProcessEnv = process.env, git = new Git()): number {
  const m = modeOf(git, env);
  console.log(
    `${env.EVENT}: ${m.why}: full=${m.full} nightly=${m.nightly} ${m.base ? `base=${m.base} ` : ''}head=${m.head}`,
  );
  if (env.GITHUB_OUTPUT)
    appendFileSync(
      env.GITHUB_OUTPUT,
      `full=${m.full}\nnightly=${m.nightly}\nbase=${m.base}\nhead=${m.head}\n`,
    );
  return 0;
}
