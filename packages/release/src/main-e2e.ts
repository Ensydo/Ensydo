#!/usr/bin/env node
/**
 * node packages/release/src/main-e2e.ts plan|run <sha>: e2e on main's newest commit (2DL2SJql,
 * .gitea/workflows/e2e-main.yaml). CI's image job starts the workflow after every push, release.yaml's
 * last job once more after a release; one runs at a time (its concurrency group).
 *
 *   plan <sha>   whether this run goes ahead: run=true|false (src/main-e2e-logic.ts `plan`: only for
 *                the branch's newest commit, not while a release runs, not for a commit with an
 *                `e2e` result already; an earlier pass carries over like the gate's, steps.ts carry).
 *                One that would go first waits while the land queue has live tickets (LQyield,
 *                land-queue.ts `yieldToLandings`: at most 30 min, not on a one-slot runner) and then
 *                decides again; the run release.yaml's last job starts waits too (it's the same
 *                catch-up run on main's newest, and the release that held the landings back just
 *                ended, so they're the ones to go first)
 *   run <sha>    the e2e job: waits while an Android emulator runs on its host, runs the whole suite
 *                on the commit's image the way the gate does (dev/e2e-main.sh suite), and on red tries
 *                the red tests' specs on the images of the commits since the last green `e2e` to name
 *                the commit that broke it (`Bisect`). Writes the commit status `e2e` (success; failure
 *                for red tests; error when it couldn't test), and the result line E2E-MAIN-RESULT
 *                {json} that src/main-red.ts files the task from.
 *
 * A release goes first: every 20 s it asks Gitea for release runs (RELEASE_WORKFLOWS); when one is
 * queued or running it stops its containers (dev/e2e-main.sh down), writes no status and exits 75.
 * It never writes a status on a commit a release run is on.
 * Env: TOKEN, API, RUN_ID, RUN_URL, RUNNER (the plan job's runner; default: the jobs API's,
 * land-queue.ts ownRunner); BRANCH (default main; tests: a test-e2e-main… branch),
 * AFTER (the release run that started it, still running), PREEMPT_ON (tests: workflows that count as
 * a release), LIMIT (min for the suite, 45), BISECT_MIN (min for the bisect, 40).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Git } from './git.ts';
import { Gitea, type Status } from './gitea.ts';
import {
  Bisect,
  e2eSees,
  ground,
  plan,
  redTests,
  releasesOn,
  RELEASE_WORKFLOWS,
  RESULT,
  specsOf,
  statusOf,
  suspects,
  wholeCarried,
  type Probe,
  type Result,
  type RunLite,
  type Verdict,
  type Walked,
} from './main-e2e-logic.ts';
import { afterLandings, ownRunner, yieldToLandings } from './land-queue.ts';
import * as q from './quarantine.ts';
import { carry, type Ctx } from './steps.ts';
import { forge } from './forge.ts';

const log = (line: string) => console.log(line);
const env = (k: string, d = '') => process.env[k] || d;
const SCRIPT = new URL('../../../dev/e2e-main.sh', import.meta.url).pathname;
/** Where CI's image job pushes `ensydo:sha-<commit>` (dev/e2e-main.sh's REGISTRY). */
const REGISTRY = () => forge().image;

function context(): { ctx: Ctx; gitea: Gitea } {
  const { TOKEN, API } = process.env;
  if (!TOKEN || !API) throw new Error('needs the env TOKEN and API');
  const gitea = new Gitea(API, TOKEN, { log });
  const ctx: Ctx = {
    git: new Git(),
    gitea,
    output: (k, v) => {
      log(`${k}=${v}`);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
    },
    log,
    sleep: (ms) => sleep(ms),
  };
  return { ctx, gitea };
}

const runs = async (gitea: Gitea) =>
  (await gitea.get<{ workflow_runs: RunLite[] | null }>('/actions/runs?limit=50')).workflow_runs ??
  [];
const releases = async (gitea: Gitea) =>
  releasesOn(await runs(gitea), env('PREEMPT_ON', RELEASE_WORKFLOWS), Number(env('AFTER', '0')));

async function planCmd(dispatched: string): Promise<boolean> {
  const { ctx, gitea } = context();
  const branch = env('BRANCH', 'main');
  const decide = async (late: boolean) => {
    const head = (await gitea.get<{ commit: { id: string } }>(`/branches/${branch}`)).commit.id;
    const st = await gitea.statuses(head);
    let d = plan({
      branch,
      sha: dispatched,
      head,
      headImage: st.some((s) => s.context.startsWith('CI / image (') && s.status === 'success'),
      releases: await releases(gitea),
      e2e: st.find((s) => s.context === 'e2e') ?? null,
      late,
      own: late && head !== dispatched ? await gitea.status(dispatched, 'e2e') : null,
    });
    if (d.run === null) {
      // Its history, for carry: the plan job fetched the dispatched commit's; the head's is here
      // when it's newer (fetched below), else carry finds none and it runs.
      if (d.sha !== dispatched) fetchHistory(ctx.git, d.sha);
      const from = await carry(ctx, d.sha, 'e2e');
      const whole = from ? null : await wholeFor(ctx, gitea, d.sha);
      if (from)
        d = {
          ...d,
          run: false,
          why: `nothing e2e sees changed since ${from.slice(0, 8)}, which passed`,
        };
      else if (whole)
        d = {
          ...d,
          run: false,
          why: `${whole.slice(0, 8)}'s landing check ran the whole suite green on this very tree (carried over; no e2e status, the release gate runs its own)`,
        };
      else d = { ...d, run: true, why: `${d.why}: running it` };
    }
    return d;
  };
  // Landings check first (LQyield): a run that would go waits while the land queue has tickets
  // (at most 30 min; not on a one-slot runner, RUNNER), then decides again.
  const d = await afterLandings(decide, async () =>
    yieldToLandings(gitea, {
      log,
      runner: env('RUNNER') || (await ownRunner(gitea, env('RUN_ID'), 'plan')) || undefined,
      release: () => releases(gitea),
    }),
  );
  log(
    `e2e on ${d.sha.slice(0, 8)} (${branch}, dispatched for ${dispatched.slice(0, 8)}): ${d.why}`,
  );
  ctx.output('run', String(d.run));
  ctx.output('sha', d.sha);
  return d.run === true;
}

/** A landing's whole-suite pass on this commit's tree (main-e2e-logic.ts `wholeCarried`), or null. */
async function wholeFor(ctx: Ctx, gitea: Gitea, sha: string): Promise<string | null> {
  try {
    const recent = ctx.git
      .run('log', '-n', '50', '--format=%H %T', sha)
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [s, tree] = l.split(' ');
        return { sha: s!, tree: tree! };
      });
    if (!recent[0]) return null;
    return await wholeCarried(recent[0], recent.slice(1), (s) => gitea.statuses(s));
  } catch (err) {
    log(`couldn't look for a landing's whole-suite pass (${String(err)}): running it`);
    return null;
  }
}

/** The commit's last 50 (trees, no files) into this checkout, for carry; quiet when it can't. */
function fetchHistory(git: Git, sha: string) {
  const auth = `http.extraHeader=Authorization: basic ${Buffer.from(`x-access-token:${env('TOKEN')}`).toString('base64')}`;
  try {
    git.run('-c', auth, 'fetch', '-q', '--depth=51', '--filter=blob:none', 'origin', sha);
  } catch {
    log(`no history of ${sha.slice(0, 8)} here: no earlier pass can carry over`);
  }
}

/** The watcher's state: which release stopped the run, and the child to stop with it. */
let preempted = '';
let child: ChildProcess | null = null;

/** dev/e2e-main.sh <args>, its output in the log; its exit (75 once preempted). */
async function sh(...args: string[]): Promise<number> {
  if (preempted) return 75;
  const c = spawn('bash', [SCRIPT, ...args], { stdio: 'inherit', detached: true });
  child = c;
  const code = await new Promise<number>((resolve) => {
    c.once('exit', (n, signal) => resolve(n ?? (signal ? 143 : 1)));
    c.once('error', () => resolve(1));
  });
  child = null;
  return preempted ? 75 : code;
}

function watch(gitea: Gitea): () => void {
  const timer = setInterval(() => {
    releases(gitea).then(
      (r) => {
        if (!r || preempted) return;
        preempted = r;
        log(
          `E2E-MAIN-PREEMPTED by ${r}: stopping, no status (the release's last job starts this again)`,
        );
        if (child?.pid) {
          try {
            process.kill(-child.pid, 'SIGTERM');
          } catch {
            // gone already
          }
        }
        spawnSync('bash', [SCRIPT, 'down'], { stdio: 'inherit' });
      },
      () => {}, // Gitea didn't answer: ask again next round
    );
  }, 20_000);
  return () => clearInterval(timer);
}

/** dev/e2e-main.sh's exits that mean it couldn't test. */
const WHY: Record<number, string> = {
  3: 'no image of the commit',
  4: "the stack didn't come up",
  6: 'a container ran out of memory',
  7: "an Android emulator kept the runner's host busy for 40 min",
  124: 'timed out',
};

const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : null);

/**
 * Whether the probe found any of `asked` red, from its gate logs judged with this checkout's
 * quarantine (not the probe commit's own exit: its quarantine may differ); null when it can't tell.
 */
function probeResult(label: string, code: number, asked: string[], list: q.Entry[]): Probe['red'] {
  if (code === 5) return false;
  const full = read(`probe-${label}.log`);
  if (code === 75 || code === 6 || code === 124 || !full || !q.summaries(full).length) return null;
  const red = new Set(redTests(full, read(`probe-${label}-rerun.log`), list));
  return asked.some((t) => red.has(t));
}

/** The first-parent commits from the tip back, until (and with) the newest with an `e2e` pass. */
async function walk(git: Git, gitea: Gitea, sha: string): Promise<Walked[]> {
  const lines = git
    .run('log', '--first-parent', '--format=%H%x1f%s', '-n', '51', sha)
    .split('\n')
    .filter(Boolean);
  const out: Walked[] = [];
  for (const l of lines) {
    const [c = '', subject = ''] = l.split('\x1f');
    const st: Status[] = await gitea.statuses(c).catch(() => []);
    const e2e = st.find((s) => s.context === 'e2e')?.status ?? null;
    // A dispatched CI run (a branch's) writes no status: ask the registry then.
    const image =
      st.some((s) => s.context.startsWith('CI / image (') && s.status === 'success') ||
      spawnSync('docker', ['buildx', 'imagetools', 'inspect', `${REGISTRY()}:sha-${c}`], {
        stdio: 'ignore',
      }).status === 0;
    out.push({ sha: c, subject, e2e, image });
    if (out.length > 1 && e2e === 'success') break;
  }
  return out;
}

/** Whether a commit changes something e2e sees (its diff to its first parent). */
function sees(git: Git, sha: string): boolean {
  try {
    return e2eSees(
      git
        .run('diff-tree', '--no-commit-id', '--name-only', '-r', `${sha}^`, sha)
        .split('\n')
        .filter(Boolean),
    );
  } catch {
    return true; // no parent here (the shallow end): count it
  }
}

async function bisect(git: Git, gitea: Gitea, sha: string, tests: string[], list: q.Entry[]) {
  const walked = await walk(git, gitea, sha);
  const g = ground(walked);
  log(
    `bisect: ${g.after.length} commit(s) since ${g.green ? `the last green ${g.green.slice(0, 8)}` : 'no green in the 50 before'}, ${g.points.length} with an image`,
  );
  const b = new Bisect(g.points, g.greenImage ? g.green : null);
  const specs = specsOf(tests).join(',');
  const deadline = Date.now() + Number(env('BISECT_MIN', '40')) * 60_000;
  const probe = async (n: number | string, c: string): Promise<Probe | null> => {
    log(`::group::bisect try ${n}: ${specs} on ${c.slice(0, 8)}`);
    const t0 = Date.now();
    const code = await sh('probe', `p${n}`, c, specs);
    log('::endgroup::');
    if (preempted) return null;
    const red = probeResult(`p${n}`, code, tests, list);
    const full = read(`probe-p${n}.log`);
    const found = full ? redTests(full, read(`probe-p${n}-rerun.log`), list) : [];
    const p: Probe = {
      sha: c,
      red,
      tests: tests.filter((t) => found.includes(t)),
      minutes: Math.round((Date.now() - t0) / 60_000),
      ...(red === null ? { note: WHY[code] ?? `exit ${code}` } : {}),
    };
    log(
      `bisect try ${n} on ${c.slice(0, 8)}: ${red === null ? `couldn't tell (${p.note})` : red ? 'red' : 'green'}`,
    );
    return p;
  };
  for (let n = 1, c = b.next(); c; n++, c = b.next()) {
    if (Date.now() > deadline) {
      b.kind = 'unfinished';
      b.why = `out of time after ${b.probes.length} tries`;
      break;
    }
    const p = await probe(n, c);
    if (!p) break;
    b.record(p);
  }
  // One commit named below the tip: its red once more, so a revert can trust it (q3nP745l,
  // `certain`; the tip's red has the suite's run already). A green here doesn't change the verdict,
  // it only keeps the commit from being reverted by itself.
  const culprit = b.range().to;
  let parent: string | null = null;
  try {
    parent = git.run('rev-parse', `${culprit}^`);
  } catch {
    // the shallow end: no parent here
  }
  if (b.kind === 'break' && culprit !== sha && parent === b.range().from) {
    if (Date.now() > deadline) log(`no time left to try ${culprit.slice(0, 8)} again`);
    else {
      const p = await probe('c', culprit);
      if (p) b.probes.push(p);
    }
  }
  const range = b.range();
  return {
    bisect: b,
    parent,
    green: g.green,
    from: range.from,
    to: range.to,
    commits: suspects(g.after, range.from, range.to, (c) => sees(git, c)),
  };
}

async function setStatus(gitea: Gitea, sha: string, state: string, description: string) {
  // A release that's on this commit owns its `e2e` (a pending one there stopped 0.586.0, run 4114).
  const on = (await runs(gitea)).find(
    (r) =>
      r.status !== 'completed' && /^(release|e2e|visual)\.yaml@/.test(r.path) && r.head_sha === sha,
  );
  if (on) return log(`not setting e2e on ${sha.slice(0, 8)}: release run ${on.id} is on it`);
  await gitea.write('POST', `/statuses/${sha}`, {
    state,
    context: 'e2e',
    description: description.slice(0, 250),
    target_url: env('RUN_URL'),
  });
  log(`e2e on ${sha.slice(0, 8)}: ${state}: ${description}`);
}

function result(r: Result) {
  log(`${RESULT}${JSON.stringify(r)}`);
  writeFileSync('result.json', JSON.stringify(r, null, 2));
}

function summary(lines: string[]) {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

async function runCmd(sha: string): Promise<number> {
  const { ctx, gitea } = context();
  const branch = env('BRANCH', 'main');
  const run = env('RUN_URL');
  const stop = watch(gitea);
  try {
    const code = await sh('suite', sha);
    if (preempted) return 75;
    const list = q.load();
    const full = read('full.log');
    const rerun = read('full-rerun.log');
    const gateLog = read('full-gate.log') ?? '';
    const flaky = [...gateLog.matchAll(/^FLAKY: (.*)$/gm)].map((m) => m[1]!);
    const quarantined = Number(/^quarantined=(\d+)/m.exec(gateLog)?.[1] ?? 0);
    if (code === 0) {
      await setStatus(
        gitea,
        sha,
        'success',
        `e2e suite passed on the image (${branch}'s newest commit), ${flaky.length} flaky${quarantined ? `, ${quarantined} quarantined red` : ''}`,
      );
      result({ kind: 'green', branch, sha, run, flaky });
      summary([
        `e2e on ${sha.slice(0, 8)}: green, ${flaky.length} flaky`,
        ...flaky.map((t) => `- flaky: ${t}`),
      ]);
      return 0;
    }
    const tests = full && code === 1 ? redTests(full, rerun, list) : [];
    if (!tests.length) {
      const why =
        code === 124
          ? `the suite timed out (over ${env('LIMIT', '45')} min)`
          : (WHY[code] ?? `the suite ended without red tests (exit ${code}): see the run`);
      await setStatus(gitea, sha, 'error', `e2e couldn't test the image: ${why}`);
      return 1;
    }
    log(`red, also alone: ${tests.join('; ')}`);
    const errors = Object.fromEntries(
      tests
        .map((t) => [t, q.errorOf(rerun ?? full!, t) || q.errorOf(full!, t)])
        .filter(([, e]) => e),
    );
    const b = await bisect(ctx.git, gitea, sha, tests, list);
    if (preempted) {
      log('the bisect was stopped by a release: the red stands, without one commit named');
      b.bisect.kind = 'unfinished';
      b.bisect.why = `stopped for ${preempted}`;
    }
    const v: Verdict = {
      kind: b.bisect.kind ?? 'unfinished',
      why: b.bisect.why,
      branch,
      sha,
      run,
      tests,
      errors,
      flaky,
      green: b.green,
      from: b.from,
      to: b.to,
      commits: b.commits,
      probes: b.bisect.probes,
      parent: b.parent,
    };
    await setStatus(gitea, sha, 'failure', statusOf(v));
    result(v);
    summary([
      `e2e on ${sha.slice(0, 8)}: red (${v.kind}${v.why ? `: ${v.why}` : ''})`,
      ...tests.map((t) => `- red: ${t}`),
      ...v.commits.map((c) => `- suspect: ${c.sha.slice(0, 8)} ${c.subject}`),
      ...v.probes.map(
        (p) =>
          `- try ${p.sha.slice(0, 8)}: ${p.red === null ? `? ${p.note}` : p.red ? 'red' : 'green'}`,
      ),
    ]);
    return 1;
  } finally {
    stop();
  }
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, sha] = argv;
  if (!sha || !/^[0-9a-f]{40}$/.test(sha) || (cmd !== 'plan' && cmd !== 'run')) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
    return 2;
  }
  if (cmd === 'plan') {
    await planCmd(sha);
    return 0;
  }
  return runCmd(sha);
}

if (import.meta.main)
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
