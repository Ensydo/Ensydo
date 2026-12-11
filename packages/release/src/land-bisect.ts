/**
 * A red batch finds what broke it (BZMQnkB9). A batch (laylMXvU, land-queue.ts)
 * whose check was red used to send everyone in it to land alone, one whole check each (often the
 * whole e2e suite, ~15 min): one broken change cost the others a run each, and a batch of 8 with one
 * bad change ~2 h. Now its head runs only the red parts (the red check kinds and the e2e tests red
 * after dev/land's recheck) on the stack's prefixes (ours, ours + the first member, …), one
 * dev/remote-check dispatch each, halving the range each time, to find the shortest red prefix:
 *
 *  - the first red prefix adds a member: that member broke it. It alone is told to land alone (it
 *    will see its red); the others land in a batch without it (the head runs the red parts once
 *    more on the stack without it, unless that's a prefix already green);
 *  - ours (the head's) is red and main's commit isn't: the head broke it. Its dev/land ends red, the
 *    members go back to the queue free to batch among themselves (the next one leads);
 *  - red on main's commit too: main's own, not the batch's (as for a single landing's e2e);
 *  - no probe red and the whole stack green when run again: it was flaky (WkhhSFgl), the batch is
 *    green.
 *
 * Halving needs at most ceil(log2(landings)) probes, plus one: the whole stack again (only for check
 * kinds, which ran once, when no prefix was red) or main's commit (only when ours is red and the
 * recheck didn't run on main), or the stack without a member in the middle. A batch of 2 takes at
 * most 2 probes, of 4 at most 3, of 8 at most 4. A probe that can't run or tell (dev/remote-check's
 * exit not 0/1, preempted by a release, an error, a timeout) ends the search: everyone lands alone,
 * as before.
 *
 * One prefix per dispatch: dev/remote-check's `--before` would take a second commit, but the
 * runner runs it after the first in the same job (dev-check.yaml, its own image build): it saves
 * no time, and a split into thirds would run more commits for the same number of rounds.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveBudget } from './budget-merge.ts';
import { Git } from './git.ts';
import { oursOnly, specsOf, testKey, type RedParts } from './land-logic.ts';

/** What a probe found red (a subset of the red parts). */
export interface Reds {
  checks: string[];
  tests: string[];
}

/** A dev/remote-check run as dev/land reads its JSON. */
export interface Remote {
  code: number;
  results: { label: string; check: string; result: string; failures?: string[] }[];
  url: string;
}

/**
 * The most probes a batch of `landings` (its head included) can take: halving the prefixes, plus
 * the one extra (the header); the search can't take more by its shape (land-bisect.test.ts).
 */
export const maxProbes = (landings: number) => Math.ceil(Math.log2(landings)) + 1;

const isRed = (r: Reds) => r.checks.length > 0 || r.tests.length > 0;

/** dev/remote-check's checks for the red parts: the check kinds, then their tests' spec files. */
export const partsArgs = (p: Reds) => [
  ...p.checks,
  ...(p.tests.length ? [`e2e:${specsOf(p.tests).join(',')}`] : []),
];

/** The red parts in one line: check kinds, then tests. */
export const partsLine = (p: Reds) => [...p.checks, ...p.tests].join('; ');

/**
 * What of `parts` a probe's run found red on its commit; null when it couldn't tell (the run
 * didn't run or finish, a check has no green or red result, e2e red without a failing test).
 * Other tests red in the same spec files don't count: they were green on the whole stack.
 */
export function redsOf(r: Remote, parts: Reds): Reds | null {
  if (r.code !== 0 && r.code !== 1) return null;
  const after = (check: string) => r.results.find((x) => x.label === 'after' && x.check === check);
  const told = (x: Remote['results'][number] | undefined) =>
    !!x && (x.result === 'green' || x.result === 'red');
  const checks: string[] = [];
  for (const c of parts.checks) {
    const x = after(c);
    if (!told(x)) return null;
    if (x!.result === 'red') checks.push(c);
  }
  let tests: string[] = [];
  if (parts.tests.length) {
    const x = after('e2e');
    if (!told(x)) return null;
    if (x!.result === 'red') {
      const failed = x!.failures ?? [];
      if (!failed.length) return null;
      const keys = new Set(failed.map(testKey));
      tests = parts.tests.filter((t) => keys.has(testKey(t)));
    }
  }
  return { checks, tests };
}

/** What the bisect found. */
export type Verdict =
  /** Green on the whole stack when run again: the batch's red was flaky */
  | { kind: 'flaky'; note: string; probes: number }
  /** Red on main's commit too: not the batch's */
  | { kind: 'main'; note: string; probes: number }
  /** Our own commits (the head's) broke it */
  | { kind: 'leader'; reds: Reds; why: string; probes: number }
  /**
   * The member at `index` (in the stack's order) broke it. `parts`: the red parts to run again
   * on a stack without it; `green`: the prefix just before it, green on them.
   */
  | {
      kind: 'member';
      index: number;
      reds: Reds;
      parts: Reds;
      green: string;
      why: string;
      probes: number;
    }
  /** A probe couldn't run or tell: everyone lands alone, as before */
  | { kind: 'unknown'; why: string; probes: number };

/**
 * Bisects the red parts over the stack's prefixes (see the header). `prefixes`: the commits after
 * ours, after the first member, …, the whole stack; `base`: main's commit under the stack;
 * `names`: the members' names in stack order; `probe`: one dev/remote-check dispatch of `args`
 * on `sha` (a throw counts as a probe that couldn't run).
 */
export async function bisect(o: {
  prefixes: string[];
  base: string;
  names: string[];
  parts: RedParts;
  probe: (sha: string, args: string[]) => Promise<Remote>;
  log: (line: string) => void;
}): Promise<Verdict> {
  const n = o.prefixes.length - 1;
  let parts: Reds = { checks: [...o.parts.checks], tests: [...o.parts.tests] };
  // Check kinds ran once on the stack and not on main: neither side is known for them.
  const again = o.parts.again && !parts.checks.length;
  const mainGreen = o.parts.mainGreen && !parts.checks.length;
  const urls = new Map<number, string>();
  let probes = 0;
  const label = (i: number) =>
    i < 0
      ? 'origin/main'
      : i === 0
        ? 'ours'
        : `ours + ${o.names.slice(0, i).join(', ')}${i === n ? ': the whole stack' : ''}`;
  const unknown = (why: string): Verdict => ({ kind: 'unknown', why, probes });
  /** One probe of prefix `i` (-1: main's commit); null: it couldn't run or tell. */
  const at = async (i: number): Promise<Reds | null> => {
    probes++;
    const sha = i < 0 ? o.base : o.prefixes[i]!;
    let r: Remote | null = null;
    let err = '';
    try {
      r = await o.probe(sha, partsArgs(parts));
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    const reds = r && redsOf(r, parts);
    urls.set(i, r?.url ?? '');
    const what = reds
      ? isRed(reds)
        ? 'red'
        : 'green'
      : `couldn't tell (${r ? `remote-check exit ${r.code}` : err})`;
    o.log(
      `bisect: ${i < 0 ? 'main' : `${i} of ${n}`} (${label(i)}): ${what}, ${r?.url || 'no run'}`,
    );
    return reds;
  };

  // The shortest red prefix lies in (lo, hi]: hi red (the batch's check), lo green (-1: main).
  let lo = -1;
  let hi = n;
  let reds: Reds = parts;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const r = await at(mid);
    if (!r) return unknown(`the probe of ${label(mid)} couldn't run or tell`);
    if (isRed(r)) {
      hi = mid;
      reds = r;
    } else lo = mid;
  }
  if (hi === n && !again) {
    // No prefix was red and the stack's red parts ran only once: the whole stack again.
    const r = await at(n);
    if (!r) return unknown('the whole stack again: the probe couldn’t run or tell');
    if (!isRed(r))
      return {
        kind: 'flaky',
        note: `the batch's red (${partsLine(parts)}) was green on the whole stack again (flaky, runner load?): ${urls.get(n)}`,
        probes,
      };
    reds = r;
    parts = r;
  }
  const redUrl = urls.get(hi) || o.parts.urls.join(', ');
  if (hi > 0) {
    const name = o.names[hi - 1]!;
    return {
      kind: 'member',
      index: hi - 1,
      reds,
      parts,
      green: o.prefixes[hi - 1]!,
      why: `the batch was red with ${name} (${redUrl}), green before it (${urls.get(hi - 1)}): ${partsLine(reds)}`,
      probes,
    };
  }
  let mainUrl = 'the recheck';
  if (!mainGreen) {
    const b = await at(-1);
    if (!b) return unknown("main's commit: the probe couldn't run or tell");
    mainUrl = urls.get(-1)!;
    const ours: Reds = {
      checks: reds.checks.filter((c) => !b.checks.includes(c)),
      tests: oursOnly(reds.tests, b.tests),
    };
    if (!isRed(ours)) {
      // A check kind red on main too: a single landing would stop on it as well.
      if (b.checks.length)
        return unknown(`${b.checks.join(', ')} red on main's commit too (${mainUrl})`);
      return {
        kind: 'main',
        note: `red on main too, not the batch's: ${partsLine(reds)} (${mainUrl})`,
        probes,
      };
    }
    reds = ours;
  }
  return {
    kind: 'leader',
    reds,
    why: `our commits broke the batch: red on ours alone (${redUrl}), not on main (${mainUrl}): ${partsLine(reds)}`,
    probes,
  };
}

/** A conflicted cherry-pick through, resolving only start-budget.json (Mq6LglPt); false otherwise. */
function pickResolving(dir: string, git: Git, log: (line: string) => void): boolean {
  for (let i = 0; i < 100; i++) {
    const note = resolveBudget(git);
    if (!note) return false;
    log(note);
    if (git.ok('cherry-pick', '--continue')) return true;
    // Merged into main's file unchanged (the commit only lowered the limit): an empty pick, skip it.
    if (!git.run('diff', '--name-only', '--diff-filter=U')) git.ok('cherry-pick', '--skip');
    const going = (what: string) =>
      existsSync(resolve(dir, git.run('rev-parse', '--git-path', what)));
    if (!going('CHERRY_PICK_HEAD') && !going('sequencer')) return true;
    // the next commit of the range conflicts: again
  }
  return false;
}

/**
 * A batch's stack (laylMXvU): cherry-picks `ranges` in order in the worktree `dir`, the first ours
 * (null when it doesn't apply), then each member's; one that doesn't apply is aborted and left out.
 * The commit after each pick that applied: the prefixes a red batch bisects (BZMQnkB9).
 */
export function pickStack(
  dir: string,
  ranges: string[],
  log: (line: string) => void = () => {},
): { prefixes: string[]; took: boolean[] } | null {
  const git = new Git(dir);
  const prefixes: string[] = [];
  const took: boolean[] = [];
  for (const [i, range] of ranges.entries()) {
    let ok: boolean;
    try {
      git.run('-c', 'core.hooksPath=/dev/null', 'cherry-pick', range);
      ok = true;
    } catch {
      ok = pickResolving(dir, git, log);
    }
    if (!ok) {
      try {
        git.run('cherry-pick', '--abort');
      } catch {
        // nothing to abort
      }
    }
    log(`$ git cherry-pick ${range}: ${ok ? 'applied' : "doesn't apply"}`);
    if (i === 0 && !ok) return null;
    if (ok) prefixes.push(git.commit('HEAD')!);
    if (i > 0) took.push(ok);
  }
  return { prefixes, took };
}
