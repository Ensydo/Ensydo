/**
 * `ensydo-ship main-red [--branch <b>]` (DRY=1: says what it would do): files or updates the task for
 * a red e2e on main's newest commit (2DL2SJql). The runners can't write to the Agents list (it's
 * end-to-end encrypted; only a dev box's `ensydo` CLI can), so e2e-main.yaml's run leaves its verdict
 * in its log (E2E-MAIN-RESULT {json}, src/main-e2e.ts) and this reads the newest one. Green, or a red
 * that a newer commit's `e2e` pass superseded (`greenSince`): nothing.
 * Red: one task "e2e red on main: <tests> since <commit>" at the top of Agents › Todo, or a comment
 * on the open one about the same red (same test or commit) when that run isn't on it yet.
 *
 * Then, when the bisect named the culprit for certain, it's reverted through dev/land and its task
 * goes back to Todo (src/auto-revert.ts, q3nP745l; an `AUTO-REVERT …` line before the MAIN- one).
 *
 * Run by the ensydo-loop supervisor's release train every round (it wakes the supervisor on a new
 * task, like a red release gate) and by dev/land after it lands. Prints one line, `MAIN-RED NEW |
 * UPDATED | KNOWN <url> <title>`, `MAIN-GREEN <sha> <run>` or `MAIN-RED NONE`; returns 6 when it
 * filed a new task, else 0.
 */
import { execFileSync } from 'node:child_process';
import { autoRevert } from './auto-revert.ts';
import type { Gitea } from './gitea.ts';
import {
  parseResult,
  taskBody,
  taskFor,
  taskTitle,
  type Result,
  type Verdict,
} from './main-e2e-logic.ts';
import type { Job } from './ship-logic.ts';

/** A task as `ensydo ls --json` gives it (the parts read here). */
interface Task {
  code: string;
  title: string;
  url?: string;
  body?: string;
  done?: boolean;
  wontdo?: boolean;
  comments?: { body?: string }[];
}

export interface RedOpts {
  branch?: string;
  dry?: boolean;
  log?: (line: string) => void;
  /** The `ensydo` CLI (tests: a fake); returns its stdout. */
  ensydo?: (args: string[]) => string;
  /** The auto-revert after the task (q3nP745l; tests: a fake). */
  revert?: (v: Verdict, task: string, seen: string) => Promise<string>;
}

const cli = (args: string[]) =>
  execFileSync('ensydo', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * The newest finished e2e-main run's result on the branch (a run that stood down has none), with
 * the commits of the newer runs that left none (`newer`, newest first): a run that found its commit
 * passed already, carried over, or was preempted by a release that then passed it.
 */
export async function newestResult(
  gitea: Gitea,
  branch: string,
): Promise<{ res: Result; newer: string[] } | null> {
  const { workflow_runs } = await gitea.get<{
    workflow_runs: { id: number; status: string; head_sha?: string; head_branch?: string }[] | null;
  }>('/actions/workflows/e2e-main.yaml/runs?limit=30');
  const newer: string[] = [];
  for (const r of (workflow_runs ?? []).filter((x) => x.status === 'completed')) {
    const { jobs } = await gitea.get<{ jobs: Job[] | null }>(`/actions/runs/${r.id}/jobs`);
    const job = (jobs ?? []).find((j) => j.name === 'e2e' && j.conclusion !== 'skipped');
    const res = job
      ? parseResult(await gitea.text(`/actions/jobs/${job.id}/logs`).catch(() => ''))
      : null;
    if (res?.branch === branch) return { res, newer };
    if (!res && r.head_branch === branch && r.head_sha && !newer.includes(r.head_sha))
      newer.push(r.head_sha);
  }
  return null;
}

/**
 * The newer commit whose `e2e` passed after a red on `red` (BhpspBvi: the runs after run 9333's red
 * all stood down, the release gate having passed 3173a8cd, so the newest result stayed that red and
 * a task closed as fixed was filed again every round): the branch's newest commit, then the newer
 * runs' commits. Its status, or null while nothing newer passed. Newer means after the red on the
 * branch (Gitea's compare: commits from the red to it), not only a newer run: a run dispatched
 * while the red's waited in `plan` names an older commit, maybe the last green. A pass on the red's
 * own commit (a release gate's rerun) doesn't count: that red was flaky, and it's filed as such.
 */
export async function greenSince(
  gitea: Gitea,
  branch: string,
  red: string,
  newer: string[],
): Promise<{ sha: string; url: string } | null> {
  const head = await gitea
    .get<{ commit: { id: string } }>(`/branches/${branch}`)
    .then((b) => b.commit.id)
    .catch(() => null);
  for (const sha of new Set([...(head ? [head] : []), ...newer])) {
    if (sha === red) continue;
    const st = await gitea.status(sha, 'e2e').catch(() => null);
    if (st?.status !== 'success') continue;
    const after = await gitea
      .get<{ total_commits?: number }>(`/compare/${red}...${sha}`)
      .then((c) => (c.total_commits ?? 0) > 0)
      .catch(() => false);
    if (after) return { sha, url: st.target_url ?? '' };
  }
  return null;
}

export async function mainRed(gitea: Gitea, o: RedOpts = {}): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  const ensydo = o.ensydo ?? cli;
  const branch = o.branch ?? 'main';
  const found = await newestResult(gitea, branch);
  if (!found) {
    log('MAIN-RED NONE: no finished e2e-main run with a result yet');
    return 0;
  }
  const { res, newer } = found;
  if (res.kind === 'green') {
    log(`MAIN-GREEN ${res.sha.slice(0, 8)} ${res.run}`);
    return 0;
  }
  const v = res as Verdict;
  // A red a newer commit's pass superseded files nothing (nor reverts): it's fixed.
  const green = await greenSince(gitea, branch, v.sha, newer);
  if (green) {
    log(
      `MAIN-GREEN ${green.sha.slice(0, 8)} ${green.url} (passed after the red on ${v.sha.slice(0, 8)}, ${v.run})`,
    );
    return 0;
  }
  const tasks = (JSON.parse(ensydo(['ls', 'Agents', '--json'])) as Task[]).map((t) => ({
    ...t,
    body: [t.body ?? '', ...(t.comments ?? []).map((c) => c.body ?? '')].join('\n'),
  }));
  const known = taskFor(tasks, v);
  const url = (t: Task) => t.url ?? `https://app.ensydo.com/t/${t.code}`;
  // After the task line's facts are in: a certain culprit is reverted (src/auto-revert.ts).
  const revert =
    o.revert ??
    ((x: Verdict, task: string, seen: string) =>
      autoRevert(gitea, x, task, seen, { dry: o.dry, log, ensydo }));
  if (known) {
    if (known.body.includes(v.run)) {
      await revert(v, known.code, known.body);
      log(`MAIN-RED KNOWN ${url(known)} ${known.title}`);
      return 0;
    }
    const text = `Still red on ${v.sha.slice(0, 8)} (${v.run}):\n\n${taskBody(v, gitea.web)}`;
    if (o.dry) log(`DRY: would comment on ${known.code}:\n${text}`);
    else ensydo(['comment', known.code, text]);
    await revert(v, known.code, `${known.body}\n${text}`);
    log(`MAIN-RED UPDATED ${url(known)} ${known.title}`);
    return 0;
  }
  const title = taskTitle(v);
  const body = taskBody(v, gitea.web);
  const args = ['add', title, '--list', 'Agents', '--section', 'Todo', '--top'];
  args.push('--priority', v.kind === 'flaky' ? 'medium' : 'high', '--body', body, '--json');
  if (o.dry) {
    log(`DRY: would file "${title}" (Agents › Todo, top):\n${body}`);
    await revert(v, '(the new task)', body);
    log(`MAIN-RED NEW (dry) ${title}`);
    return 6;
  }
  const added = JSON.parse(ensydo(args)) as { code?: string; url?: string };
  if (added.code) await revert(v, added.code, body);
  log(`MAIN-RED NEW ${added.url ?? `https://app.ensydo.com/t/${added.code}`} ${title}`);
  return 6;
}

/** The open task for a red CI on the branch (ciRed): its title starts with this. */
export const ciRedTitle = (branch: string) => `CI red on ${branch}:`;

/**
 * Files or updates the task for a red CI run (ci.yaml) on the branch's newest finished push
 * (ehd0niD0): dev/land doesn't wait for CI once the landing's own check carries over, so a red
 * `image`, `selfhost` or `check` after the push is reported here, as a red e2e on main is, instead
 * of by the landing. Green, or none yet: nothing. Red: one task "CI red on main: <jobs> on
 * <commit>" at the top of Agents › Todo, or a comment on the open one when the run isn't on it;
 * green again: the open one is ticked off.
 * Prints `CI-RED NEW | UPDATED | KNOWN <url> <title>`, `CI-GREEN <sha> <run>` or `CI-RED NONE`;
 * returns 6 for a new task, else 0. Cancelled runs don't count (a newer push's run follows).
 */
export async function ciRed(gitea: Gitea, o: RedOpts = {}): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  const ensydo = o.ensydo ?? cli;
  const branch = o.branch ?? 'main';
  const { workflow_runs } = await gitea.get<{
    workflow_runs:
      | {
          id: number;
          event: string;
          status: string;
          conclusion: string | null;
          head_branch?: string;
          head_sha: string;
          html_url?: string;
        }[]
      | null;
  }>('/actions/workflows/ci.yaml/runs?limit=30');
  const run = (workflow_runs ?? []).find(
    (r) =>
      r.event === 'push' &&
      r.head_branch === branch &&
      r.status === 'completed' &&
      (r.conclusion === 'success' || r.conclusion === 'failure'),
  );
  if (!run) {
    log('CI-RED NONE: no finished CI run on a push yet');
    return 0;
  }
  const url = run.html_url ?? `${gitea.web}/actions/runs/${run.id}`;
  const open = () =>
    (JSON.parse(ensydo(['ls', 'Agents', '--json'])) as Task[]).find(
      (t) => !t.done && !t.wontdo && t.title.startsWith(ciRedTitle(branch)),
    );
  const link = (t: Task) => t.url ?? `https://app.ensydo.com/t/${t.code}`;
  if (run.conclusion === 'success') {
    // Green again: the open task is done, so a later red files a new one (not a comment on it).
    const known = open();
    if (known) {
      const text = `CI is green again on ${run.head_sha.slice(0, 8)} ([run](${url})): ticked off.`;
      if (o.dry) log(`DRY: would comment on ${known.code} and tick it off: ${text}`);
      else {
        ensydo(['comment', known.code, text]);
        ensydo(['done', known.code]);
      }
      log(`CI-GREEN ${run.head_sha.slice(0, 8)} ${url} (ticked off ${link(known)})`);
    } else log(`CI-GREEN ${run.head_sha.slice(0, 8)} ${url}`);
    return 0;
  }
  const { jobs } = await gitea.get<{ jobs: Job[] | null }>(`/actions/runs/${run.id}/jobs`);
  const red = (jobs ?? []).filter((j) => j.conclusion === 'failure').map((j) => j.name);
  const short = run.head_sha.slice(0, 8);
  const what = red.length ? red.join(', ') : 'a job';
  const text = [
    `CI ([run](${url})) is red on ${short} (${gitea.web}/commit/${run.head_sha}): ${what}.`,
    '',
    "dev/land doesn't wait for CI when its own check of the commit carries over to CI's `check` (ehd0niD0), so a red after the push is reported here. Read the red job's log (`tea api /repos/chrschorn/ensydo/actions/runs/" +
      `${run.id}/jobs\`, then \`.../actions/jobs/<id>/logs\`): a runner that died mid-job needs a re-run, a real break a fix through \`dev/land --gate-fix\`. Releases wait for a green CI either way.`,
  ].join('\n');
  const title = `${ciRedTitle(branch)} ${what} on ${short}`;
  const known = open();
  if (known) {
    const seen = [known.body ?? '', ...(known.comments ?? []).map((c) => c.body ?? '')].join('\n');
    if (seen.includes(url)) {
      log(`CI-RED KNOWN ${link(known)} ${known.title}`);
      return 0;
    }
    if (o.dry) log(`DRY: would comment on ${known.code}:\n${text}`);
    else ensydo(['comment', known.code, `Still red: ${text}`]);
    log(`CI-RED UPDATED ${link(known)} ${known.title}`);
    return 0;
  }
  if (o.dry) {
    log(`DRY: would file "${title}" (Agents › Todo, top):\n${text}`);
    log(`CI-RED NEW (dry) ${title}`);
    return 6;
  }
  const args = ['add', title, '--list', 'Agents', '--section', 'Todo', '--top'];
  args.push('--priority', 'high', '--body', text, '--json');
  const added = JSON.parse(ensydo(args)) as { code?: string; url?: string };
  log(`CI-RED NEW ${added.url ?? `https://app.ensydo.com/t/${added.code}`} ${title}`);
  return 6;
}
