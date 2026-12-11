/**
 * The squash (docs/landing.md, "The squash"; K4NDI4II): the public history starts again from one
 * commit with main's tree, whose message ends with a `Squashed-from: <old main>` trailer. A branch
 * cut from the old history shares no commit with the new main, so a plain `git rebase origin/main`
 * would replay the whole old history onto it. `git rebase --onto <new main> <old main>` is the same
 * rebase as `git rebase <old main>` before the squash, with the same tree under it.
 */
import type { Git } from './git.ts';

export const TRAILER = 'Squashed-from';

function mergeBase(git: Git, a: string, b: string): string | null {
  try {
    return git.run('merge-base', a, b) || null;
  } catch {
    return null; // no common commit
  }
}

/**
 * The old main a squashed `onto` was made from (its root's trailer), or null: not squashed.
 * Throws when the trailer names a commit this repo doesn't have.
 */
export function squashedFrom(git: Git, onto: string): string | null {
  const roots = git.run('rev-list', '--max-parents=0', onto).split('\n').filter(Boolean);
  for (const root of roots) {
    const m = git
      .run('log', '-1', '--format=%B', root)
      .match(new RegExp(`^${TRAILER}: ([0-9a-f]{40})\\s*$`, 'm'));
    if (!m) continue;
    if (!git.commit(m[1]!))
      throw new Error(
        `${onto} was squashed from ${m[1]!.slice(0, 12)}, which this repo doesn't have: fetch the old history first`,
      );
    return m[1]!;
  }
  return null;
}

/**
 * The upstream to rebase `--onto <onto>` from, when `onto` is the squashed main and `head` was cut
 * from the old one: the old main itself, so that git still drops the branch's commits that landed
 * there already (as `git rebase <old main>` would; from the merge base it would replay them and
 * conflict). Null when the two share history (a plain rebase).
 */
export function squashBase(git: Git, onto: string, head = 'HEAD'): string | null {
  if (mergeBase(git, head, onto)) return null;
  const old = squashedFrom(git, onto);
  return old && mergeBase(git, head, old) ? old : null;
}
