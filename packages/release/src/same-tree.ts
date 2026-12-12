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
 *
 * Never for main's pushes or the nightly: only merge groups run `reuse`.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { rest, type Fetch } from './github-api.ts';

/** The workflow whose passes count, as a run's `path` names it. */
export const WORKFLOW = '.github/workflows/ci.yml';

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

/** Why `run` doesn't vouch for the pull request at `prHead` in `repo`, or null when it does. */
export function notReusable(run: Run, repo: string, prHead: string): string | null {
  if (run.path !== WORKFLOW) return `run ${run.id} is ${run.path}`;
  if (run.event !== 'pull_request') return `run ${run.id} ran for ${run.event}`;
  if (run.head_repository?.full_name !== repo) return `run ${run.id} is a fork's`;
  if (run.head_sha !== prHead) return `run ${run.id} tested an older head of the pull request`;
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
): Promise<{ run: Run | null; why: string[] }> {
  const why: string[] = [];
  const pr = prOf(headRef);
  if (!pr) return { run: null, why: [`not a pull request's group: ${headRef}`] };
  const pull = await rest<{ head: { sha: string } }>(f, token, 'GET', `/repos/${repo}/pulls/${pr}`);
  const arts = await rest<{
    artifacts: { expired: boolean; workflow_run?: { id: number } }[];
  }>(f, token, 'GET', `/repos/${repo}/actions/artifacts?name=ci-pass-${tree}&per_page=30`);
  for (const a of arts.artifacts) {
    if (a.expired || !a.workflow_run) continue;
    const run = await rest<Run>(
      f,
      token,
      'GET',
      `/repos/${repo}/actions/runs/${a.workflow_run.id}`,
    );
    const no = notReusable(run, repo, pull.head.sha);
    if (!no) return { run, why };
    why.push(no);
  }
  if (!arts.artifacts.length) why.push(`no passed pull request run of tree ${tree.slice(0, 12)}`);
  return { run: null, why };
}

/**
 * cli.ts `same-tree`, in ci.yml's `reuse` job: writes `pr_run=<id>` to $GITHUB_OUTPUT when the group
 * may skip. Never fails the job: an error means the whole run.
 */
export async function main(
  env: NodeJS.ProcessEnv = process.env,
  f: Fetch = fetch,
): Promise<number> {
  const repo = env.GITHUB_REPOSITORY ?? '';
  const headRef = env.HEAD_REF ?? '';
  try {
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
    const { run, why } = await find(f, env.GH_TOKEN ?? '', { repo, tree, headRef });
    for (const w of why) console.log(w);
    if (!run) {
      console.log('the whole run');
      return 0;
    }
    const line = `Same files as pull request run ${run.html_url}, which passed: nothing to check again.`;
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
