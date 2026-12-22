/**
 * The merge queue's run when its pull request's run already checked the same files (krdx8s1t):
 * GitHub's merge queue runs CI on every group, even when main hasn't moved since the pull request's
 * run, so the group's commit (the pull request rebased onto main) has exactly the files that run
 * tested (its merge commit) and nothing can turn out differently.
 *
 * - A pull request's run that passed leaves a marker: `gate`'s last step uploads an artifact
 *   `ci-pass-<tree>`, the tree of the commit it tested (`git rev-parse HEAD^{tree}`).
 * - A merge group's `reuse` job (`same-tree`) looks for a marker of its own tree from a run that
 *   still counts: this workflow, on a pull_request from this repo (not a fork's), finished and
 *   green as a whole (a re-run that went red after the marker no longer counts), on the pull
 *   request's current head. Found: every other job skips and `gate` passes (pr-gates.ts verdict).
 *   Anything else, an error included: the whole run, as without it.
 * - A group of several pull requests has a tree no single pull request's run tested.
 * - main's push (A0PReBJ8): the merge queue merges its group's commit as it is, so main's new head
 *   is the very commit a merge group's run checked (the always-on part included, which is all a
 *   push runs). That run green: nothing to check again; the push only warms the caches pull
 *   requests read (ci.yml `warm`). Only that run of that commit: a push past the queue may carry
 *   the same tree in other commits, whose messages nothing checked yet. The queue merges once
 *   `gate` is green, a moment before the run itself reads completed: a run still in progress is
 *   asked again for a while.
 * - Android unit (android-unit.yml), whose path filter says what it tests: a pull request's passed
 *   run leaves `android-unit-pass-<key>` (the hash of the files it reads: apps/android's tree, the
 *   workflow, the lockfile and what its install and `cap sync` read), and main's push with the
 *   same key skips its tests.
 *
 * Never for the nightly or Run workflow: they run what nothing ran on this commit yet.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { rest, type Fetch } from './github-api.ts';

/** The workflow whose passes count, as a run's `path` names it. */
export const WORKFLOW = '.github/workflows/ci.yml';
const MAIN = 'refs/heads/main';

/** Whose passes count (a run's `path`) and their markers' name (`<mark>-<tree>`). */
interface Kind {
  workflow: string;
  mark: string;
}
const CI: Kind = { workflow: WORKFLOW, mark: 'ci-pass' };

export interface Run {
  id: number;
  path: string;
  event: string;
  status: string;
  conclusion: string | null;
  head_sha: string;
  html_url: string;
  head_repository: { full_name: string } | null;
}

/**
 * Why `run` doesn't vouch for these files in `repo`, or null when it does: for a merge group, the
 * pull request's run at its head `prHead`; for main's push (`prHead` null), a run of `events`.
 */
export function notReusable(
  run: Run,
  repo: string,
  prHead: string | null,
  events: readonly string[] = ['pull_request'],
  workflow = WORKFLOW,
): string | null {
  if (run.path !== workflow) return `run ${run.id} is ${run.path}`;
  if (!events.includes(run.event)) return `run ${run.id} ran for ${run.event}`;
  if (run.head_repository?.full_name !== repo) return `run ${run.id} is a fork's`;
  if (prHead !== null && run.head_sha !== prHead)
    return `run ${run.id} tested an older head of the pull request`;
  if (run.status !== 'completed' || run.conclusion !== 'success')
    return `run ${run.id} is ${run.conclusion ?? run.status}`;
  return null;
}

/** The pull request a merge group's ref is for (`gh-readonly-queue/main/pr-6-<sha>`). */
export function prOf(headRef: string): number | null {
  const m = /\/pr-(\d+)-[0-9a-f]{40}$/.exec(headRef);
  return m ? Number(m[1]) : null;
}

/** The pull request run that already passed this tree, or null, with why. */
export async function find(
  f: Fetch,
  token: string,
  { repo, tree, headRef }: { repo: string; tree: string; headRef: string },
  kind: Kind = CI,
): Promise<{ run: Run | null; why: string[] }> {
  const why: string[] = [];
  const pr = prOf(headRef);
  if (!pr) return { run: null, why: [`not a pull request's group: ${headRef}`] };
  const pull = await rest<{ head: { sha: string } }>(f, token, 'GET', `/repos/${repo}/pulls/${pr}`);
  const no = (run: Run) => notReusable(run, repo, pull.head.sha, undefined, kind.workflow);
  return marked(f, token, repo, `${kind.mark}-${tree}`, no, why);
}

/** The first run with the marker `name` that `no` doesn't refuse. */
async function marked(
  f: Fetch,
  token: string,
  repo: string,
  name: string,
  no: (run: Run) => string | null,
  why: string[],
): Promise<{ run: Run | null; why: string[] }> {
  const arts = await rest<{
    artifacts: { expired: boolean; workflow_run?: { id: number } }[];
  }>(f, token, 'GET', `/repos/${repo}/actions/artifacts?name=${name}&per_page=30`);
  for (const a of arts.artifacts) {
    if (a.expired || !a.workflow_run) continue;
    const run = await rest<Run>(
      f,
      token,
      'GET',
      `/repos/${repo}/actions/runs/${a.workflow_run.id}`,
    );
    const not = no(run);
    if (!not) return { run, why };
    why.push(not);
  }
  if (!arts.artifacts.length) why.push(`no passed pull request run left ${name}`);
  return { run: null, why };
}

/** How often and how long apart `findPush` asks again while the group's run is in progress. */
export const PENDING = { tries: 6, ms: 10_000 };

/**
 * main's push: the merge group's run of this very commit, once it passed; or null, with why. A run
 * still in progress (the queue merged on its green `gate`) is asked again, `PENDING` times.
 */
export async function findPush(
  f: Fetch,
  token: string,
  { repo, sha }: { repo: string; sha: string },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<{ run: Run | null; why: string[] }> {
  for (let i = 1; ; i++) {
    const why: string[] = [];
    const { workflow_runs: runs } = await rest<{ workflow_runs: Run[] }>(
      f,
      token,
      'GET',
      `/repos/${repo}/actions/runs?head_sha=${sha}&event=merge_group&per_page=30`,
    );
    const ours = runs.filter((r) => r.path === WORKFLOW);
    for (const run of ours) {
      const not = notReusable(run, repo, null, ['merge_group']);
      if (!not) return { run, why };
      why.push(not);
    }
    if (!ours.length) why.push(`no merge group run of ${sha.slice(0, 12)}`);
    if (i >= PENDING.tries || !ours.some((r) => r.status !== 'completed'))
      return { run: null, why };
    console.log(`${why.join('; ')}: again in ${PENDING.ms / 1000} s`);
    await wait(PENDING.ms);
  }
}

/** Another workflow's push (android-unit.yml): a pull request's passed run that left `<mark>-<tree>`. */
export async function findMarked(
  f: Fetch,
  token: string,
  { repo, tree }: { repo: string; tree: string },
  kind: Kind,
): Promise<{ run: Run | null; why: string[] }> {
  const no = (run: Run) => notReusable(run, repo, null, undefined, kind.workflow);
  return marked(f, token, repo, `${kind.mark}-${tree}`, no, []);
}

/**
 * cli.ts `same-tree`, in ci.yml's `reuse` job: writes `pr_run=<id>` (the run that passed these files)
 * to $GITHUB_OUTPUT when the merge group or main's push may skip. Never fails the job: an error
 * means the whole run. Another workflow sets SAME_WORKFLOW, SAME_MARK and SAME_TREE (its key in
 * place of the commit's tree).
 */
export async function main(
  env: NodeJS.ProcessEnv = process.env,
  f: Fetch = fetch,
  wait?: (ms: number) => Promise<void>,
): Promise<number> {
  const repo = env.GITHUB_REPOSITORY ?? '';
  const headRef = env.HEAD_REF ?? '';
  // A push to another branch than main (`next`) always runs: only main's push is a commit the
  // queue checked, and only main's skipped push may write caches (ci.yml `warm`).
  if (env.GITHUB_EVENT_NAME === 'push' && (env.GITHUB_REF ?? MAIN) !== MAIN) {
    console.log(`a push to ${env.GITHUB_REF}: the whole run`);
    return 0;
  }
  try {
    const tree =
      env.SAME_TREE ||
      execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
    const kind: Kind = {
      workflow: env.SAME_WORKFLOW || CI.workflow,
      mark: env.SAME_MARK || CI.mark,
    };
    const token = env.GH_TOKEN ?? '';
    const push = env.GITHUB_EVENT_NAME === 'push';
    const { run, why } =
      push && kind.workflow === CI.workflow
        ? await findPush(f, token, { repo, sha: env.GITHUB_SHA ?? '' }, wait)
        : push
          ? await findMarked(f, token, { repo, tree }, kind)
          : await find(f, token, { repo, tree, headRef }, kind);
    for (const w of why) console.log(w);
    if (!run) {
      console.log('the whole run');
      return 0;
    }
    const by = run.event === 'merge_group' ? 'merge group' : 'pull request';
    const line = `Same files as ${by} run ${run.html_url}, which passed: nothing to check again.`;
    console.log(line);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `pr_run=${run.id}\n`);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  } catch (err) {
    console.log(
      `::warning::can't tell whether this tree passed before (${String(err)}): the whole run`,
    );
  }
  return 0;
}
