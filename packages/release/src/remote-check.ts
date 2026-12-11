#!/usr/bin/env node
/**
 * dev/remote-check [options] <check>…: a worker's long checks (pnpm check, unit tests, e2e spec
 * lists with --repeat-each, motion:check, the Android emulator gate) on the Gitea runners instead
 * of the dev box (mTZYarbv). Starts a run of .gitea/workflows/dev-check.yaml for a pushed commit (and
 * optionally a `--before` one), waits for it, prints each check's result with its failing and
 * flaky tests and the before/after table, and exits non-zero on red (usage and exits: USAGE in
 * src/dev-check.ts, where its decisions are, tested).
 *
 * Release gates come first: it waits while a release run is queued or running or, for a commit
 * on main, while the release freeze is on (the todo-loop supervisor's file, src/loop-state.ts; a
 * branch commit, e.g. a gate fix, doesn't wait for it: releaseWait in src/dev-check.ts), refuses a
 * commit a release is on, and when a release preempts the run (dev/dev-check.sh stops it) it starts
 * it again after the release, up to --attempts runs. dev/remote-check holds one of the box-wide slots
 * meanwhile (4 while the fastest runner is online, else 2: src/runners.ts), so the box's workers
 * start at most that many such runs at a time. Landing checks come first (laylMXvU): while dev/land's
 * queue (src/land-queue.ts) has a live ticket, a landing's check is on the runners or next, and
 * dev/remote-check waits for the queue to empty (at most 3 h) before it takes a slot; dev/land's
 * own calls (DEV_LAND=1) wait for neither (it holds the queue). Releases still preempt both. Gitea's API is retried as in
 * ensydo-ship (src/gitea.ts). Env: TOKEN (default the `tea` login's).
 */
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  parseArgs,
  preempted,
  preemptedBy,
  parseResults,
  refusal,
  releaseWait,
  report,
  Usage,
  verdict,
  type Result,
  type Run,
  mergeShards,
} from './dev-check.ts';
import { Git } from './git.ts';
import { Gitea, type Status } from './gitea.ts';
import { releaseFreeze } from './loop-state.ts';
import type { Job } from './ship-logic.ts';
import { forge, forgeToken } from './forge.ts';

const log = (line: string) => console.log(line);

const runs = async (gitea: Gitea) =>
  (await gitea.get<{ workflow_runs: Run[] }>('/actions/runs?limit=50')).workflow_runs ?? [];

/**
 * Waits (up to 4 h) while a release run is queued or running or, when the commit is on main, the
 * release freeze is on.
 */
async function releaseFirst(gitea: Gitea, onMain: boolean) {
  for (let t = 0; ; t += 30) {
    const why = releaseWait(releaseFreeze() !== null, onMain, await runs(gitea));
    if (!why) return;
    if (t >= 4 * 3600) throw new Usage('a release has been going for 4 h; try again later');
    if (t % 600 === 0) log(`waiting for the release: ${why}`);
    await sleep(30_000);
  }
}

async function commitOf(git: Git, gitea: Gitea, rev: string): Promise<string> {
  let sha = git.commit(rev);
  if (!sha) {
    git.run('fetch', '-q', 'origin');
    sha = git.commit(rev);
  }
  if (!sha) throw new Usage(`unknown commit ${rev}`);
  if (!(await gitea.find(`/git/commits/${sha}`)))
    throw new Usage(`${sha.slice(0, 8)} (${rev}) isn't on Gitea: push its branch first`);
  return sha;
}

async function refuse(gitea: Gitea, sha: string) {
  const why = refusal(
    sha,
    await runs(gitea),
    await gitea.statuses(sha).catch(() => [] as Status[]),
  );
  if (why) throw new Usage(`not checking ${sha.slice(0, 8)}: ${why}`);
}

/** The run going now: stopping dev/remote-check cancels it (stopRun). */
let live: { gitea: Gitea; id: number } | null = null;
/** A dispatch is on its way (no run id yet), and whether a stop came meanwhile */
let dispatching = false;
let stopping = false;

/**
 * Stopped (SIGTERM, Ctrl-C): cancel the run going, so it doesn't hold the runners for nothing
 * (dev/land stops the merge train's check ahead this way when it turns out not needed, UWuoAdch).
 */
function stopRun() {
  const l = live;
  live = null;
  // The run is being started: cancel it as soon as its id is known (once()).
  if (!l && dispatching) {
    stopping = true;
    return;
  }
  if (!l) process.exit(130);
  l.gitea
    .write('POST', `/actions/runs/${l.id}/cancel`, {})
    .then(() => log(`stopped: cancelled run ${l.id}`))
    .catch((e: unknown) =>
      log(`stopped; couldn't cancel run ${l.id}: ${e instanceof Error ? e.message : String(e)}`),
    )
    .finally(() => process.exit(130));
}

/** One run: started, waited for; its results and logs. */
async function once(
  gitea: Gitea,
  inputs: Record<string, string>,
  workflowRef: string,
  shards: number,
): Promise<{ results: Result[]; logs: string[]; url: string }> {
  dispatching = true;
  const started = await gitea
    .write<{ workflow_run_id?: number; html_url?: string }>(
      'POST',
      '/actions/workflows/dev-check.yaml/dispatches?return_run_details=true',
      { ref: workflowRef, inputs },
    )
    .finally(() => (dispatching = false));
  const id = started.workflow_run_id;
  if (stopping && !id) process.exit(130);
  if (!id) throw new Error(`Gitea started no run (answer ${JSON.stringify(started)})`);
  live = { gitea, id };
  if (stopping) stopRun();
  const url = started.html_url ?? `${gitea.web}/actions/runs/${id}`;
  log(`Dev check run: ${url}`);
  const jobs = async () =>
    (await gitea.get<{ jobs: Job[] }>(`/actions/runs/${id}/jobs`)).jobs ?? [];
  for (let t = 0; ; t += 30) {
    const r = await gitea.get<{ status: string }>(`/actions/runs/${id}`);
    if (r.status === 'completed') break;
    if (t && t % 300 === 0)
      log(`${t / 60} min: ${(await jobs()).map((j) => `${j.name} ${j.status}`).join(', ')}`);
    if (t >= 5 * 3600) throw new Error(`the run isn't done after 5 h: ${url}`);
    await sleep(30_000);
  }
  const logs: string[] = [];
  for (const j of await jobs())
    logs.push(await gitea.text(`/actions/jobs/${j.id}/logs`).catch(() => ''));
  live = null;
  // A sharded e2e's lines (one per job) as one result (dAu45wOb).
  return { results: mergeShards(logs.flatMap(parseResults), shards, logs), logs, url };
}

export async function main(argv: string[]): Promise<number> {
  try {
    const o = parseArgs(argv);
    const git = new Git();
    const gitea = new Gitea(forge().api, forgeToken());
    const sha = await commitOf(git, gitea, o.ref);
    let before = '';
    if (o.before) {
      const rev = o.before === 'base' ? git.run('merge-base', sha, 'origin/main') : o.before;
      before = await commitOf(git, gitea, rev);
    }
    const inputs = {
      ref: sha,
      checks: o.checks.join(' '),
      repeat_each: String(o.repeat),
      before_ref: before,
      // Tests only: DEV_CHECK_PREEMPT_ON=dev-check makes the run preempt itself (dev/dev-check.sh).
      preempt_on: process.env.DEV_CHECK_PREEMPT_ON ?? '',
      // Only when sharding: a workflow from before dAu45wOb doesn't have the input.
      ...(o.shards > 1 ? { shards: String(o.shards) } : {}),
      ...(o.failFast ? { fail_fast: '1' } : {}),
    };
    log(
      `checking ${sha.slice(0, 8)}${before ? ` against ${before.slice(0, 8)}` : ''}: ${inputs.checks}${o.repeat > 1 ? ` ×${o.repeat}` : ''}${o.shards > 1 ? ` (e2e in ${o.shards} shards)` : ''}`,
    );
    git.run('fetch', '-q', 'origin', 'main');
    const onMain = git.isAncestor(sha, 'origin/main');
    let last: { results: Result[]; logs: string[]; url: string } | undefined;
    for (let n = 1; n <= o.attempts; n++) {
      await releaseFirst(gitea, onMain);
      await refuse(gitea, sha);
      if (before) await refuse(gitea, before);
      last = await once(gitea, inputs, o.workflowRef, o.shards);
      if (!preempted(last.results, last.logs)) break;
      const by = last.logs.map(preemptedBy).find(Boolean);
      log(
        `preempted by a release${by ? ` (${by})` : ''}; ${n < o.attempts ? 'again after it' : 'no attempts left'}`,
      );
    }
    for (const line of report(last!.results, o.checks, !!before)) log(line);
    const code = verdict(last!.results, o.checks, last!.logs);
    log(`${['GREEN', 'RED', 'REFUSED', 'PREEMPTED', 'NO RESULTS'][code]}: ${last!.url}`);
    if (o.json)
      writeFileSync(o.json, JSON.stringify({ code, url: last!.url, results: last!.results }));
    return code;
  } catch (err) {
    if (err instanceof Usage) {
      log(err.message);
      return 2;
    }
    throw err;
  }
}

if (import.meta.main) {
  process.on('SIGTERM', stopRun);
  process.on('SIGINT', stopRun);
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
