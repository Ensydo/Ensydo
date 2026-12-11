#!/usr/bin/env node
/**
 * ensydo-ship [next | <commit>]: releases a commit of Ensydo's main and deploys it to app.ensydo.com.
 * Run on a dev box through ~/.local/bin/ensydo-ship, which always runs this file as it is on
 * origin/main.
 *
 * `next` (the default) isn't main's tip (since 4409xXjj; safe to land ≠ safe to
 * release): it's the newest commit since the last release that passed everything main ran on it
 * (CI, `e2e`, `motion`, any `visual`/Android status), with no main-red task against it and no
 * Todo Feedback filed since (src/release-pick.ts). It prints why
 * each newer commit doesn't qualify; with none, nothing is released (exit 0, `nothing to
 * release: no commit … qualifies`), no fallback to the tip. `ensydo-ship <commit>` is the override:
 * it releases that commit with only the release run's own checks.
 *
 * The release is one run of Gitea's Release workflow (.gitea/workflows/release.yaml): CI check,
 * the gates (e2e, visual), the version from the conventional commits, the tag, the builds. This
 * starts the run, waits for it until the image is out, then deploys: the migration check, the
 * bump where prod runs (the push is the deploy, `DEPLOYED vX.Y.Z` once it's done): the deploy
 * repo's compose.image.yaml, or from the cutover to Scaleway on (ensydo-infra's envs/prod.tfvars says
 * `serve_hostname = true`; V26JTH15) ensydo-infra's envs/prod.tfvars, pushed straight to its main
 * (its push guard lets only the images through; the website's too once they pin it), then the website in
 * the deploy repo while that still runs it. Then it gives the rest
 * of the run (android, cli, extension, desktop, windows, play, prune) 20 min, updates the agents' CLI from it, and names
 * what failed or hung as a WARNING: the release is out, so that doesn't change the exit.
 *
 * Exits (the ensydo-loop release train, release.sh, reads them; it also greps the output for
 * `nothing to release`, `releasing origin/main …` and FLAKY lines; QUARANTINED lines name the tests
 * it put in quarantine, each with its task, src/quarantine.ts):
 *   0  released and deployed (WARNING lines for jobs after the image), or nothing to release
 *   2  refused (not on main, older than the last release, live already as new, ...)
 *   3  released (now or before) but not deployed: migrations changed since the live version, or
 *      the commit was tagged earlier and never deployed. The output names the command that
 *      deploys it (`ensydo-ship deploy X.Y.Z [--migrations-ok]`).
 *   4  released, but no image to deploy
 *   5  CI red, missing or still running on the commit
 *   6  a release gate (e2e, visual) red, or the run failed otherwise before the tag
 *   7  pushed, but prod doesn't run it: the deploy repo's (or ensydo-infra's) deploy CI failed, or
 *      app.ensydo.com/api/health didn't report the version with its database within 10 min
 *   8  release hold (src/release-hold.ts): nothing started, or a release tagged meanwhile isn't
 *      deployed (the output names `ensydo-ship deploy X.Y.Z` for after). Also when the hold can't be
 *      read from Gitea (fails closed). Wait for the maintainer to lift it; don't work around it.
 * One ensydo-ship at a time on this box: every command takes ~/.cache/ensydo-ship.lock for its whole
 * run (parallel releases queue; DRY doesn't wait).
 *
 * By hand: `ensydo-ship deploy X.Y.Z [--migrations-ok] [--no-cli]` deploys a released version (after
 * an exit 3 or 7, or a deploy-repo push that lost a race) and updates the CLI; `--migrations-ok` once
 * its migrations since the live version are reviewed (additive and ran on ensydo-dev, or the dump is
 * taken). `ensydo-ship cli X.Y.Z <base>` updates only the CLI.
 * `ensydo-ship site <commit>` (PcP4FokL): a site deploy, ensydo.com without a release. Waits for
 * the push's Site deploy run (site-deploy.yaml) on the commit, or starts one, pins its image
 * (main's pages, the newest release's facts) in ensydo-infra's prod tfvars, only forward
 * (src/site-pin.ts), and checks ensydo.com/version.json. dev/land starts it, detached, after a push
 * that changes the site. A release whose commit is older than the live site keeps that site and
 * runs a site deploy of main after its own deploy, so the site gets the release's facts.
 * `ensydo-ship main-red [--branch <b>]` files or updates the task for a red e2e on main's newest
 * commit, and the one for a red CI run on main's newest finished push (src/main-red.ts `ciRed`;
 * exit 6 = a new task); it takes no lock, so it runs beside a release.
 *
 * Release hold (RLhold), shared by every dev box (a commit status in Gitea):
 * `ensydo-ship hold <why…>` sets it, `ensydo-ship hold` shows it (exit 8 while held, else 0),
 * `ensydo-ship resume [<why…>]` lifts it (and removes an older local file,
 * the todo-loop state directory's release-hold, which counts as a hold too). While held, `next`,
 * `<commit>` and `deploy` exit 8: checked before the lock, again before the Release run starts and before the
 * deploy-repo push. `--ignore-hold` goes past it, ONLY with the maintainer's explicit OK for that release.
 * DRY shows what it would do, names the hold and exits 8.
 *
 * Env: DIR (a checkout of chrschorn/ensydo, default /workspace/ensydo; fetched, never checked out),
 * HOMELAB (a clone of the deploy repo, default /workspace/homelab-ensydo; fetched, each deploy
 * commits in a worktree of its own), INFRA (a clone of chrschorn/ensydo-infra, default
 * /workspace/ensydo-infra; the same), TOKEN (default the `tea` login's); DRY=1 does the checks and
 * says what it would release, without starting anything (hold/resume: says what it would write).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { bump } from './conventional.ts';
import { Git } from './git.ts';
import { Gitea } from './gitea.ts';
import { ciRed, mainRed } from './main-red.ts';
import { gate, HELD, holdCommand, IGNORE, shipping } from './release-hold.ts';
import {
  feedbackFiled,
  pickRelease,
  redBreaks,
  type Candidate,
  type Red,
  type Task,
} from './release-pick.ts';
import {
  afterDeploy,
  alreadyTagged,
  canGoOn,
  deployCheck,
  digestOf,
  Exit,
  gateJob,
  homelabRunsApp,
  homelabRunsSite,
  liveVersion,
  onScaleway,
  pickRun,
  pin,
  pinSiteTfvars,
  pinTfvars,
  serves,
  tfvarsHasSite,
  tfvarsVersion,
  verdict,
  flakyTests,
  releaseDispatch,
  type Job,
} from './ship-logic.ts';
import * as q from './quarantine.ts';
import {
  parseSiteTag,
  releaseSitePin,
  sitePin,
  siteRun,
  siteTag,
  tfvarsSiteTag,
  type Site,
} from './site-pin.ts';
import { GATES, IMAGE, newer } from './steps.ts';
import { forge, forgeToken } from './forge.ts';

interface Run {
  id: number;
  path: string;
  event: string;
  head_sha: string;
  created_at: string;
  status: string;
  conclusion: string | null;
}

const run = (cmd: string, args: string[], opts: { cwd?: string } = {}) =>
  execFileSync(cmd, args, {
    ...opts,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
const log = (line: string) => console.log(line);

/** The release hold's check (src/release-hold.ts); `then`: what is left undone when it stops. */
type Hold = (then?: string) => Promise<boolean>;

/** Starts the Release run, waits for it, and returns the released version (or throws an Exit). */
async function release(
  git: Git,
  gitea: Gitea,
  target: string,
  hold: Hold,
): Promise<{ v: string; id: number }> {
  git.run('fetch', '-q', 'origin', 'main');
  git.run('fetch', '-q', '--tags', '--force', 'origin');
  const prev = git.latestTag();
  const sha = target === 'next' ? await pickNext(git, gitea, prev) : git.commit(target);
  if (!sha) throw new Exit(2, `unknown commit ${target} (fetch it first)`);
  if (!git.isAncestor(sha, 'origin/main'))
    throw new Exit(2, `${target} isn't on origin/main (push it first)`);
  const { live } = liveNow();
  // Compared with what prod runs, not only the tag: a tagged release may never have been deployed.
  if (git.commit(prev) === sha) throw alreadyTagged(prev, sha, live);
  if (prev && !git.isAncestor(prev, sha))
    throw new Exit(2, `${sha.slice(0, 7)} is older than ${prev}`);
  const expect = bump(prev, git.commits(prev, sha));
  if (!newer(expect, live)) throw new Exit(2, `live is ${live}, not releasing ${expect}`);
  log(`releasing origin/main ${sha.slice(0, 7)} as ${expect} (latest ${prev})`);
  if (process.env.DRY) {
    await quarantine(gitea, true);
    throw new Exit(0, 'DRY: not starting the Release run');
  }
  // Again: a hold may have come while this waited for the lock.
  await hold();

  // The run: Gitea answers the dispatch with its id. Only if that answer got lost (a 500 or a
  // dropped connection that still started it), the oldest manual Release run made after this
  // moment (a minute early: clocks differ); the lock (main) keeps other ensydo-ships out of it.
  const t0 = new Date(Date.now() - 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const findRun = async () =>
    pickRun(
      {},
      (await gitea.get<{ workflow_runs: Run[] }>('/actions/runs?limit=20')).workflow_runs,
      t0,
    );
  // At the commit's own workflow (ship-logic releaseDispatch, P90QCkU0). Sent again only if no
  // run shows up.
  const dispatch = releaseDispatch(sha);
  git.run(...dispatch.push);
  const started = await gitea.write<{ workflow_run_id?: number }>(
    'POST',
    '/actions/workflows/release.yaml/dispatches?return_run_details=true',
    dispatch.body,
    async () => !!(await findRun()),
  );
  let id = pickRun(started, [], t0);
  for (let i = 0; i < 40 && !id; i++) {
    id = await findRun();
    if (!id) await sleep(15_000);
  }
  const runs = `${gitea.web}/actions`;
  if (!id)
    throw new Exit(6, `the Release run didn't show up in Gitea: ${runs}?workflow=release.yaml`);
  log(`Release run: ${runs}/runs/${id}`);
  const jobs = async () =>
    (await gitea.get<{ jobs: Job[] }>(`/actions/runs/${id}/jobs`)).jobs ?? [];
  // Up to 3 h (the gates take ~30 min, the queue more), a line every 10 min. Only until the image
  // is out: the jobs after it are waited for after the deploy (afterDeploy).
  for (let t = 0; ; t += 30) {
    const r = await gitea.get<Run>(`/actions/runs/${id}`);
    if (canGoOn(r.status, await jobs())) break;
    if (t >= 3 * 3600)
      throw new Exit(6, `the Release run isn't done after 3 h: ${runs}/runs/${id}`);
    if (t && t % 600 === 0)
      log(
        `Release run ${id}, ${t / 60} min: ${(await jobs())
          .filter((j) => j.status !== 'completed')
          .map((j) => j.name)
          .join(' ')}`,
      );
    await sleep(30_000);
  }
  const all = await jobs();
  await reportFlaky(gitea, sha);
  await quarantine(gitea, false);
  const versionJob = all.find((j) => j.name === 'version');
  const stop = verdict(
    all,
    versionJob ? await gitea.text(`/actions/jobs/${versionJob.id}/logs`).catch(() => '') : '',
  );
  if (stop) {
    if (stop.code === 6)
      log(
        `${stop.message} on ${sha.slice(0, 7)}: ${runs}/runs/${id}. Commits since the last release:\n${git.run('log', '--oneline', `${prev}..${sha}`)}`,
      );
    throw stop;
  }
  git.run('fetch', '-q', '--tags', '--force', 'origin');
  const tag = git
    .run('tag', '-l', 'v[0-9]*', '--points-at', sha, '--sort=-v:refname')
    .split('\n')[0];
  if (!tag) throw new Exit(6, `the run tagged nothing on ${sha.slice(0, 7)}?: ${runs}/runs/${id}`);
  log(`released ${tag}: ${gitea.web}/releases/tag/${tag}`);
  const image = all.find((j) => j.name === 'image')?.conclusion;
  if (image !== 'success') {
    log(`WARNING: the release's image job is ${image ?? 'missing'}: ${runs}/runs/${id}`);
    throw new Exit(4, 'no released image to deploy');
  }
  return { v: tag.slice(1), id };
}

/**
 * `next`'s commit (src/release-pick.ts): the newest one since `prev` that passed everything on main,
 * or an Exit 0 "nothing to release" saying why each one doesn't qualify.
 * origin/main itself when nothing came since `prev` (so a tagged tip is handled as before).
 */
async function pickNext(git: Git, gitea: Gitea, prev: string): Promise<string | null> {
  const tip = git.commit('origin/main');
  const out = git.run(
    'log',
    '--first-parent',
    '--format=%H%x1f%s',
    '-n',
    '300',
    prev ? `${prev}..origin/main` : 'origin/main',
  );
  if (!out) return tip;
  const shas = out.split('\n').map((l) => l.split('\x1f') as [string, string]);
  const commits: Candidate[] = [];
  for (let i = 0; i < shas.length; i += 10)
    commits.push(
      ...(await Promise.all(
        shas
          .slice(i, i + 10)
          .map(async ([sha, subject]) => ({ sha, subject, statuses: await gitea.statuses(sha) })),
      )),
    );
  const now = Date.now();
  let reds: Red[];
  let feedback: { code: string; at: number }[];
  if (!process.env.ENSYDO_OWNER)
    console.log(
      "WARNING: ENSYDO_OWNER (the maintainer's email) is unset: Feedback items assigned to them count as bugs and hold the release",
    );
  try {
    reds = redBreaks(JSON.parse(run('ensydo', ['ls', 'Agents', '--json'])) as Task[]);
    feedback = feedbackFiled(
      JSON.parse(run('ensydo', ['ls', 'Todo Feedback', '--json'])) as Task[],
      now,
    );
  } catch (err) {
    throw new Exit(1, `can't read the Agents or Todo Feedback list (ensydo CLI): ${String(err)}`);
  }
  const { sha, lines } = pickRelease({
    commits,
    now,
    reds,
    feedback,
    contains: (b, a) => git.isAncestor(a, b),
    same: (a, b) => git.commit(a) === git.commit(b),
  });
  log(`the newest commit since ${prev || 'the start'} that passed everything on main:`);
  for (const l of lines) log(l);
  if (!sha)
    throw new Exit(
      0,
      `nothing to release: no commit since ${prev || 'the start'} qualifies yet (ensydo-ship <commit> overrides)`,
    );
  return sha;
}

/** How long the jobs after the image (android, cli, extension, desktop, windows, play, prune) get once the deploy is done. */
const AFTER_DEPLOY_MIN = 20;

/**
 * After the deploy: waits for the rest of the Release run (up to AFTER_DEPLOY_MIN), then updates
 * the CLI if its job attached ensydo.mjs. A job that failed or isn't done by then is a WARNING, not a
 * failed release: app.ensydo.com already runs it.
 */
async function finish(git: Git, gitea: Gitea, id: number, v: string, base: string) {
  const url = `${gitea.web}/actions/runs/${id}`;
  const jobs = async () =>
    (await gitea.get<{ jobs: Job[] }>(`/actions/runs/${id}/jobs`)).jobs ?? [];
  try {
    const deadline = Date.now() + AFTER_DEPLOY_MIN * 60_000;
    let state = afterDeploy(await jobs(), false);
    for (let i = 1; state.pending.length && Date.now() < deadline; i++) {
      if (i % 10 === 1) log(`after the deploy, waiting for: ${state.pending.join(' ')}`);
      await sleep(30_000);
      state = afterDeploy(await jobs(), false);
    }
    if (state.pending.length) state = afterDeploy(await jobs(), true);
    for (const w of state.warnings) log(`${w}: ${url}`);
    if (state.cli) updateCli(git, v, base);
    else log(`WARNING: CLI not updated to v${v} (its job didn't attach ensydo.mjs): ${url}`);
  } catch (err) {
    log(`WARNING: lost the Release run after the deploy (${String(err)}): ${url}`);
  }
}

/**
 * Takes the box-wide lock for the rest of this process (one ensydo-ship at a time, for its whole
 * run: two releases started together would follow each other's runs and deploys, 14#5), waiting
 * for it if another has it. A `flock` child holds it while its stdin is open, so it goes when this
 * process ends, however it ends.
 */
async function lock(name = 'ensydo-ship.lock'): Promise<void> {
  const file = join(homedir(), '.cache', name);
  const holder = spawn('flock', [file, 'sh', '-c', 'echo locked; read _'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = setTimeout(() => log(`waiting for another ensydo-ship (${file})`), 2_000);
  try {
    await new Promise<void>((resolve, reject) => {
      holder.stdout.once('data', () => resolve());
      holder.once('exit', (code) => reject(new Error(`flock ${file} exited ${code}`)));
      holder.once('error', reject);
    });
  } finally {
    clearTimeout(waiting);
  }
}

/** FLAKY lines for the gates whose status says "…, N flaky" (the release train makes tasks of them). */
async function reportFlaky(gitea: Gitea, sha: string) {
  for (const g of GATES) {
    const s = await gitea.status(sha, g);
    const n = /, ([1-9]\d*) flaky/.exec(s?.description ?? '')?.[1];
    if (!s || !n) continue;
    log(`FLAKY (${g}: ${n}, passed on retry or alone, put a task on them): ${s.target_url}`);
    // visual counts motion's flakes from the commit's `motion` status (motion.yaml's run at push
    // time; the release's own motion job only calls it): their names are in that run's log.
    const motion = g === 'visual' ? (await gitea.status(sha, 'motion'))?.target_url : undefined;
    const runs = new Set([s.target_url, ...(motion ? [motion] : [])]);
    const names = new Set<string>();
    for (const url of runs) {
      const runId = url.split('/').pop();
      const { jobs } = await gitea
        .get<{ jobs: Job[] }>(`/actions/runs/${runId}/jobs`)
        .catch(() => ({ jobs: [] as Job[] }));
      for (const j of jobs.filter((x) => gateJob(g, x.name)))
        for (const t of flakyTests(await gitea.text(`/actions/jobs/${j.id}/logs`).catch(() => '')))
          names.add(t);
    }
    for (const t of names) log(t);
  }
}

/**
 * The quarantine (src/quarantine.ts, 3fbVewqM): prints main's list, then puts the tests that flaked
 * in q.TIMES release runs within q.WINDOW_DAYS on it, each with a Backlog task in the Agents list
 * (`ensydo` CLI) to fix it, committed to main through the API (QUARANTINED lines). DRY only says what
 * it would add. Never fails the release.
 */
async function quarantine(gitea: Gitea, dry: boolean) {
  try {
    const file = await gitea.find<{ content: string; sha: string }>(`/contents/${q.FILE}?ref=main`);
    const list = file
      ? (JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as q.Entry[])
      : [];
    for (const e of list)
      log(`in quarantine since ${e.since} (https://app.ensydo.com/t/${e.task}): ${e.test}`);
    if (list.length > q.CAP)
      log(`WARNING: ${list.length} tests in quarantine, more than ${q.CAP}: the gates ignore it`);
    const since = Date.now() - q.WINDOW_DAYS * 86_400_000;
    const { workflow_runs } = await gitea.get<{ workflow_runs: Run[] }>(
      '/actions/workflows/release.yaml/runs?limit=50',
    );
    const runs: q.RunFlakes[] = [];
    const errors = new Map<string, string>();
    for (const r of workflow_runs.filter((x) => Date.parse(x.created_at) >= since)) {
      const { jobs } = await gitea.get<{ jobs: Job[] }>(`/actions/runs/${r.id}/jobs`);
      const tests: string[] = [];
      for (const j of jobs.filter(
        (x) => x.status === 'completed' && GATES.some((g) => gateJob(g, x.name)),
      )) {
        const text = await gitea.text(`/actions/jobs/${j.id}/logs`).catch(() => '');
        for (const t of q.flaked(text)) {
          tests.push(t);
          if (!errors.get(t)) errors.set(t, q.errorOf(text, t));
        }
      }
      runs.push({ run: r.id, at: r.created_at, tests });
    }
    const add = q.candidates(runs, list, new Date());
    if (!add.length) {
      log(`quarantine: ${list.length} tests, none to add`);
      return;
    }
    if (dry) {
      for (const a of add)
        log(`DRY: would quarantine (flaked in runs ${a.runs.join(', ')}): ${a.test}`);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const tasks = JSON.parse(run('ensydo', ['ls', 'Agents', '--json'])) as q.Task[];
    const added: q.Entry[] = [];
    for (const a of add) {
      const links = a.runs.map((id) => `[${id}](${gitea.web}/actions/runs/${id})`).join(', ');
      const err = errors.get(a.test);
      const body = [
        `Flaked in ${a.runs.length} release runs within ${q.WINDOW_DAYS} days (runs ${links}): failed in the full run, passed on its retry or alone.${err ? ` First error: \`${err}\`` : ''}`,
        `It's in quarantine now (${q.FILE}, ensydo-ship): it still runs and reports, but its failure no longer stops a release.`,
        `**Do:** find and fix the flake's cause (not a longer timeout), and remove its entry from ${q.FILE} in the fix's commit.`,
      ].join('\n\n');
      // The release train may have filed one for it already: that one, with a comment.
      const known = q.taskFor(tasks, a.test);
      let task = known?.code ?? '';
      if (known) run('ensydo', ['comment', known.code, body]);
      else {
        const out = run('ensydo', [
          'add',
          `Flaky test: ${a.test.slice(0, 150)}`,
          '--list',
          'Agents',
          '--section',
          'Backlog',
          '--bottom',
          '--body',
          body,
          '--json',
        ]);
        task = (JSON.parse(out) as { code?: string }).code ?? '';
      }
      added.push({ test: a.test, task, since: today, runs: a.runs });
      log(
        `QUARANTINED (flaked in runs ${a.runs.join(', ')}; https://app.ensydo.com/t/${task}): ${a.test}`,
      );
    }
    const codes = added
      .map((e) => e.task)
      .filter(Boolean)
      .join(', ');
    await gitea.write('PUT', `/contents/${q.FILE}`, {
      branch: 'main',
      sha: file?.sha,
      content: Buffer.from(q.format([...list, ...added])).toString('base64'),
      message: `test(e2e): quarantine ${added.length === 1 ? 'a flaky test' : `${added.length} flaky tests`} (${codes})\n\n${added.map((e) => `- ${e.test}`).join('\n')}`,
    });
  } catch (err) {
    log(`WARNING: the quarantine wasn't updated: ${String(err)}`);
  }
}

const HOMELAB = process.env.HOMELAB ?? '/workspace/homelab-ensydo';
const COMPOSE = 'stacks/ensydo/compose.image.yaml';
const INFRA = process.env.INFRA ?? '/workspace/ensydo-infra';
const PROD_TFVARS = 'envs/prod.tfvars';

/**
 * ensydo-infra's prod tfvars on main ('' while main has none). Anything else that goes wrong stops
 * the release: guessing the compose stack after the cutover would deploy the app to the wrong place.
 */
function prodTfvars(): string {
  try {
    run('git', ['-C', INFRA, 'fetch', '-q', 'origin', 'main']);
  } catch (err) {
    throw new Exit(1, `can't fetch ensydo-infra (${INFRA}, INFRA): ${String(err).split('\n')[0]}`);
  }
  try {
    run('git', ['-C', INFRA, 'cat-file', '-e', `origin/main:${PROD_TFVARS}`]);
  } catch {
    return '';
  }
  return run('git', ['-C', INFRA, 'show', `origin/main:${PROD_TFVARS}`]);
}

/** Where app.ensydo.com runs, and its version there. */
function liveNow(): { scaleway: boolean; live: string } {
  const tfvars = prodTfvars();
  if (onScaleway(tfvars)) return { scaleway: true, live: tfvarsVersion(tfvars) };
  run('git', ['-C', HOMELAB, 'fetch', '-q', 'origin', 'main']);
  return {
    scaleway: false,
    live: liveVersion(run('git', ['-C', HOMELAB, 'show', `origin/main:${COMPOSE}`])),
  };
}

const HEALTH = 'https://app.ensydo.com/api/health';
/** How long prod gets to report the new version after the deploy CI. */
const HEALTH_MIN = 10;

const digest = (image: string, v: string) =>
  digestOf(run('docker', ['buildx', 'imagetools', 'inspect', `${image}:${v}`]));

/**
 * One file changed in a worktree of its own (nothing another session left in the clone goes
 * along), committed and pushed to main: the push is the deploy. Returns the pushed commit, or null
 * when `change` leaves the file as it is. A refused push (main moved: a site deploy or a release
 * from the other box pinned meanwhile) is tried again on the new main, twice: `change` decides again.
 */
function pushBump(
  clone: string,
  file: string,
  change: (text: string) => string,
  message: string,
  again: string,
): string | null {
  for (let attempt = 1; ; attempt++) {
    try {
      run('git', ['-C', clone, 'fetch', '-q', 'origin', 'main']);
    } catch (err) {
      throw new Exit(1, `can't fetch ${clone} (${String(err).split('\n')[0]}): ${again}`);
    }
    const tmp = mkdtempSync(join(tmpdir(), 'ensydo-ship-bump-'));
    const wt = join(tmp, 'wt');
    run('git', ['-C', clone, 'worktree', 'add', '-q', '--detach', wt, 'origin/main']);
    try {
      const path = join(wt, file);
      const before = readFileSync(path, 'utf8');
      const after = change(before);
      if (after === before) return null;
      writeFileSync(path, after);
      log(run('git', ['-C', wt, 'diff', '--stat']));
      run('git', ['-C', wt, 'commit', '-q', '-m', message, '--', file]);
      try {
        run('git', ['-C', wt, 'push', '-q', 'origin', 'HEAD:main']);
      } catch (err) {
        const why = String(err).split('\n')[0];
        if (attempt < 3) {
          log(`the push failed (${why}), again on the new main`);
          continue;
        }
        throw new Exit(1, `the push failed (${why}): ${again}`);
      }
      log(run('git', ['-C', wt, 'log', '--oneline', '-1']));
      return run('git', ['-C', wt, 'rev-parse', 'HEAD']);
    } finally {
      spawnSync('git', ['-C', clone, 'worktree', 'remove', '--force', wt]);
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

/** Waits for a repo's CI on a pushed commit (exit 7 when it fails or takes too long). */
function watchCi(repo: string, head: string, minutes: number, what: string): string {
  const watch = spawnSync(
    'timeout',
    [
      String(minutes * 60),
      'python3',
      join(homedir(), '.claude/skills/gitea-watch/watch.py'),
      'ci',
      repo,
      head,
    ],
    { encoding: 'utf8' },
  );
  log((watch.stdout ?? '').trimEnd().split('\n').slice(-2).join('\n'));
  const ci = `${forge().server}/${repo}/commit/${head}`;
  if (watch.status !== 0)
    throw new Exit(
      7,
      `NOT DEPLOYED: ${what} ${watch.status === 124 ? `not done after ${minutes} min` : `exited ${watch.status ?? watch.signal}`}: ${ci}`,
    );
  return ci;
}

/** The website's image digest for a version ('' when the release has none). */
function siteDigest(v: string): string {
  try {
    return digest(`${IMAGE()}-site`, v);
  } catch {
    return ''; // imagetools fails on a tag that isn't there
  }
}

/** compose.image.yaml with the website (ensydo-site, same version) pinned, if there is one. */
function pinSite(compose: string, v: string): string {
  if (!homelabRunsSite(compose)) return compose;
  const sd = siteDigest(v);
  if (sd) return pin(compose, 'ensydo-site', v, sd);
  log(`WARNING: no ensydo-site image for ${v}, the site keeps its version`);
  return compose;
}

/** The live site in prod's tfvars (src/site-pin.ts), or null when its tag can't be read back. */
function liveSite(git: Git, tfvars: string): Site | null {
  const tag = parseSiteTag(tfvarsSiteTag(tfvars));
  if (!tag) return null;
  // Fetched now: the other box may have pinned a commit or released a tag since this run began.
  git.run('fetch', '-q', '--tags', '--force', 'origin');
  const commit = git.commit(tag.commit ?? `refs/tags/v${tag.release}`);
  if (!commit)
    throw new Exit(
      1,
      `the live site (${tfvarsSiteTag(tfvars)}) names a commit origin doesn't have`,
    );
  return { commit, release: tag.release };
}

/**
 * ensydo-infra's prod tfvars with the app pinned, and the website (ensydo-site, same version) once
 * they pin it (`site_image_tag`, ZoxpbZIq). A release without a site image keeps the site's version.
 * So does one whose commit is older than the live site's (a site deploy of main's newer pages,
 * PcP4FokL): `site.behind` then says the live site needs this release's facts (deploy: a site deploy).
 */
function pinProd(
  git: Git,
  tfvars: string,
  v: string,
  d: string,
  site: { behind: boolean },
): string {
  // Again on a retried push (pushBump): the other box may have deployed a newer version meanwhile.
  const now = tfvarsVersion(tfvars);
  if (!newer(v, now)) throw new Exit(2, `ensydo-infra pins ${now} now, not deploying ${v}`);
  const next = pinTfvars(tfvars, v, d);
  site.behind = false;
  if (!tfvarsHasSite(next)) return next;
  const sd = siteDigest(v);
  if (!sd) {
    log(`WARNING: no ensydo-site image for ${v}, the site keeps its version`);
    return next;
  }
  const commit = git.commit(`refs/tags/v${v}`);
  let live: Site | null;
  try {
    live = liveSite(git, next);
  } catch (err) {
    log(`WARNING: the site keeps its version: ${err instanceof Error ? err.message : String(err)}`);
    return next;
  }
  if (commit) {
    const verdict = releaseSitePin(live, { commit, release: v }, (a, b) => git.isAncestor(a, b));
    if (!verdict.pin) {
      site.behind = verdict.behind;
      log(`the site keeps its version: ${verdict.why}`);
      return next;
    }
  }
  // The site never stops the app's deploy (a half-written site pair in the tfvars).
  try {
    return pinSiteTfvars(next, v, sd);
  } catch (err) {
    log(`WARNING: the site keeps its version: ${err instanceof Error ? err.message : String(err)}`);
    return next;
  }
}

/**
 * The deploy: the checks (newer than live, migrations since live), then the bump where prod runs,
 * pushed to that repo's main (the push is the deploy), its CI, and prod's /api/health reporting
 * the version. In the deploy repo: compose.image.yaml (app, backup, site). On Scaleway (from the
 * cutover on, `onScaleway`): ensydo-infra's envs/prod.tfvars (its deploy backs the database up
 * first), the website with it once they pin it (`site_image_tag`), and the website in the deploy
 * repo's compose.image.yaml after it while that still runs it (never the app there: its stack
 * would start a second server). Returns the version that was live before.
 */
async function deploy(git: Git, v: string, migrationsOk: boolean, hold: Hold): Promise<string> {
  git.run('fetch', '-q', '--tags', '--force', 'origin');
  const { scaleway, live } = liveNow();
  const { exit, migrations } = deployCheck(git, v, live, migrationsOk);
  if (exit) throw exit;
  if (migrations) log(`migrations since ${live}, approved (--migrations-ok):\n${migrations}`);
  const d = digest(IMAGE(), v);
  if (!d) throw new Exit(4, `no image digest for ${v}`);
  const where = scaleway ? 'Scaleway (ensydo-infra)' : 'the deploy repo';
  if (process.env.DRY)
    throw new Exit(0, `DRY: would deploy ${v} to ${where} (live ${live}, image ${d})`);
  // Again right before the push: a hold set during the Release run stops the deploy.
  await hold(
    `v${v} is not deployed: \`ensydo-ship deploy ${v}${migrationsOk ? ' --migrations-ok' : ''}\` once it's lifted`,
  );
  const again = `run ensydo-ship deploy ${v}${migrationsOk ? ' --migrations-ok' : ''} again`;
  let ci: string;
  const site = { behind: false };
  if (scaleway) {
    const head = pushBump(
      INFRA,
      PROD_TFVARS,
      (t) => pinProd(git, t, v, d, site),
      `chore(prod): ensydo ${v}`,
      again,
    );
    if (!head) throw new Exit(1, `ensydo-infra pins ${v} already: ${again}`);
    // check, deploy-org, deploy-stg, then deploy-prod with its backup before the new image.
    ci = watchCi('chrschorn/ensydo-infra', head, 60, `ensydo-infra's deploy CI for Ensydo ${v}`);
  } else {
    const head = pushBump(
      HOMELAB,
      COMPOSE,
      (compose) => {
        let next = pin(compose, 'ensydo', v, d);
        // The backup image (ensydo-backup, same version), once the stack uses it.
        if (next.includes('chrschorn/ensydo-backup:')) {
          const bd = digest(`${IMAGE()}-backup`, v);
          if (!bd) throw new Exit(4, `no ensydo-backup image digest for ${v}`);
          next = pin(next, 'ensydo-backup', v, bd);
        }
        // The website (ensydo-site, same version), once the stack runs it. The app goes
        // out without it: a release whose commit has no site image keeps the site's version.
        return pinSite(next, v);
      },
      `ensydo ${v}`,
      again,
    );
    if (!head) throw new Exit(1, `the deploy repo pins ${v} already: ${again}`);
    ci = watchCi('chrschorn/homelab', head, 15, `the deploy repo's CI for Ensydo ${v}`);
  }
  let last = '';
  for (const deadline = Date.now() + HEALTH_MIN * 60_000; ;) {
    const health = await fetch(HEALTH, { signal: AbortSignal.timeout(10_000) }).then(
      async (r) => ((last = `${r.status}`), r.json()),
      (err: unknown) => ((last = String(err)), null),
    );
    if (serves(health, v)) break;
    if (health) last = `${last} ${JSON.stringify(health)}`;
    if (Date.now() > deadline)
      throw new Exit(
        7,
        `NOT DEPLOYED: ${HEALTH} doesn't report ${v} with its database after ${HEALTH_MIN} min (last: ${last}); ${where} has it (${ci})`,
      );
    await sleep(10_000);
  }
  log(`DEPLOYED v${v}: app.ensydo.com runs it (${where})`);
  // main's newer site with this release's facts (screenshots, changelog, docs), when the release's
  // own site was older than the live one. Never fails the release.
  if (site.behind) {
    try {
      git.run('fetch', '-q', 'origin', 'main');
      await siteDeploy(git, git.commit('origin/main')!, { dispatch: true, hold });
    } catch (err) {
      log(
        `WARNING: the site has the facts of an older release: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  // The website, while the deploy repo still runs it (until it moves to Scaleway with the app's
  // tfvars, ZoxpbZIq): its own bump, after the app. Never fails the release.
  if (scaleway) {
    try {
      run('git', ['-C', HOMELAB, 'fetch', '-q', 'origin', 'main']);
      const compose = run('git', ['-C', HOMELAB, 'show', `origin/main:${COMPOSE}`]);
      if (!homelabRunsSite(compose)) return live;
      if (homelabRunsApp(compose))
        throw new Error(
          `the deploy repo's ${COMPOSE} still pins the app: a stack deploy would start it`,
        );
      const head = pushBump(
        HOMELAB,
        COMPOSE,
        (c) => pinSite(c, v),
        `ensydo-site ${v}`,
        'the site keeps its version',
      );
      if (head) watchCi('chrschorn/homelab', head, 15, `the deploy repo's CI for ensydo-site ${v}`);
    } catch (err) {
      log(`WARNING: the site wasn't updated: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return live;
}

const SITE = 'https://ensydo.com/version.json';

/**
 * ensydo.com's /version.json as the public sees it: resolved through public DNS (DoH), since the
 * boxes' LAN resolves ensydo.com to the homelab's copy of the site (829b401a's first site deploy
 * was live on Scaleway while the LAN answer said 404). null for anything but a JSON 200.
 */
function publicSite(): { status: string; json: { commit?: string } | null } {
  const r = spawnSync(
    'curl',
    ['-sS', '-m', '10', '--doh-url', 'https://dns.google/dns-query', '-w', '\n%{http_code}', SITE],
    { encoding: 'utf8' },
  );
  const out = (r.stdout ?? '').trimEnd();
  const status = out.slice(out.lastIndexOf('\n') + 1) || (r.stderr ?? '').trim();
  if (status !== '200') return { status, json: null };
  try {
    return { status, json: JSON.parse(out.slice(0, out.lastIndexOf('\n'))) as { commit?: string } };
  } catch {
    return { status: `${status} (not JSON)`, json: null };
  }
}

/**
 * A site deploy (PcP4FokL, src/site-pin.ts): main's site at `sha` with the newest release's facts,
 * built by site-deploy.yaml as ensydo-site:site-<sha>, pinned in ensydo-infra's prod tfvars (only
 * forward), its deploy CI, then ensydo.com's /version.json reporting the commit. The run is the
 * push's (dev/land starts this right after a push that changes the site) or, with `dispatch` or when
 * none shows up in 5 min, one started here. Ends `SITE DEPLOYED` or `SITE NOT PINNED: <why>`.
 */
async function siteDeploy(
  git: Git,
  sha: string,
  { dispatch, hold }: { dispatch: boolean; hold: Hold },
): Promise<void> {
  const gitea = new Gitea(API(), forgeToken(), { retryFor: 10 * 60_000 });
  const runs = `${gitea.web}/actions`;
  const ref = `${IMAGE()}-site:site-${sha}`;
  if (process.env.DRY) throw new Exit(0, `DRY: would build and pin ${ref}`);
  let id = 0;
  for (let i = 0; !dispatch && i < 10 && !id; i++) {
    const list = await gitea.get<{ workflow_runs: Run[] | null }>(
      `/actions/runs?head_sha=${sha}&limit=50`,
    );
    id = siteRun(list.workflow_runs ?? [], sha);
    if (!id) await sleep(30_000);
  }
  if (!id) {
    const started = await gitea.write<{ workflow_run_id?: number }>(
      'POST',
      '/actions/workflows/site-deploy.yaml/dispatches?return_run_details=true',
      { ref: 'main', inputs: { sha } },
    );
    id = started.workflow_run_id ?? 0;
    if (!id)
      throw new Exit(6, `the Site deploy run didn't start: ${runs}?workflow=site-deploy.yaml`);
  }
  log(`Site deploy run: ${runs}/runs/${id}`);
  for (let t = 0; ; t += 20) {
    const r = await gitea.get<Run>(`/actions/runs/${id}`);
    if (r.status === 'completed') {
      if (r.conclusion !== 'success')
        throw new Exit(6, `the Site deploy run is ${r.conclusion}: ${runs}/runs/${id}`);
      break;
    }
    if (t >= 3600)
      throw new Exit(6, `the Site deploy run isn't done after 1 h: ${runs}/runs/${id}`);
    await sleep(20_000);
  }
  const d = digest(`${IMAGE()}-site`, `site-${sha}`);
  const labels = JSON.parse(
    run('docker', [
      'buildx',
      'imagetools',
      'inspect',
      ref,
      '--format',
      '{{json .Image.Config.Labels}}',
    ]),
  ) as Record<string, string> | null;
  const release = labels?.['com.ensydo.site.release']?.replace(/^v/, '') ?? '';
  if (!d || labels?.['com.ensydo.site.commit'] !== sha || !release)
    throw new Exit(4, `${ref} isn't this site (labels ${JSON.stringify(labels)})`);
  const tag = siteTag(release, sha);
  await hold(`the site ${tag} isn't pinned: \`ensydo-ship site ${sha}\` once it's lifted`);
  let why = '';
  const head = pushBump(
    INFRA,
    PROD_TFVARS,
    (t) => {
      if (!onScaleway(t) || !tfvarsHasSite(t))
        throw new Exit(1, `ensydo-infra's ${PROD_TFVARS} pins no website`);
      // A tag whose deploy hasn't happened (held, migrations to approve, failed): its facts wait
      // for it; the release's deploy brings its own site (or a site deploy) along.
      if (newer(release, tfvarsVersion(t))) {
        why = `app.ensydo.com runs ${tfvarsVersion(t)}, not yet v${release}`;
        return t;
      }
      const verdict = sitePin(liveSite(git, t), { commit: sha, release }, (a, b) =>
        git.isAncestor(a, b),
      );
      why = verdict.why;
      return verdict.pin ? pinSiteTfvars(t, tag, d) : t;
    },
    `chore(prod): ensydo-site ${tag}`,
    `run ensydo-ship site ${sha} again`,
  );
  if (!head) {
    log(`SITE NOT PINNED: ${why}`);
    return;
  }
  log(`pinned ${tag}: ${why}`);
  const ci = watchCi(
    'chrschorn/ensydo-infra',
    head,
    60,
    `ensydo-infra's deploy CI for the site ${tag}`,
  );
  for (const deadline = Date.now() + HEALTH_MIN * 60_000; ;) {
    const { status, json: live } = publicSite();
    if (live?.commit === sha) break;
    const last = live ? `${status} ${JSON.stringify(live)}` : status;
    if (Date.now() > deadline)
      throw new Exit(
        7,
        `NOT DEPLOYED: ${SITE} doesn't report ${sha.slice(0, 8)} after ${HEALTH_MIN} min (last: ${last}); ensydo-infra has it (${ci})`,
      );
    await sleep(10_000);
  }
  log(
    `SITE DEPLOYED ${tag}: ensydo.com serves ${sha.slice(0, 8)}'s pages with v${release}'s facts`,
  );
}

/**
 * The agents' CLI (~/.local/bin/ensydo) from the release's ensydo.mjs when apps/cli or the packages it
 * bundles changed: checked with `whoami`, then swapped in by rename (other sessions run it
 * meanwhile). After the deploy, so it never talks to an older server. Never fails the release.
 */
function updateCli(git: Git, v: string, prev: string) {
  try {
    git.run('diff', '--quiet', prev, `v${v}`, '--', 'apps/cli', 'packages/core', 'packages/client');
    return;
  } catch {
    // changed
  }
  const bin = join(homedir(), '.local/bin');
  // .mjs: node refuses a file with an unknown extension like .new.
  const next = join(bin, '.ensydo.new.mjs');
  try {
    run('curl', ['-fsSL', '-o', next, `${forge().web}/releases/download/v${v}/ensydo.mjs`]);
    run('node', [next, 'whoami']);
    copyFileSync(join(bin, 'ensydo'), join(homedir(), `.cache/ensydo-cli-before-${v}.mjs`));
    chmodSync(next, 0o755);
    renameSync(next, join(bin, 'ensydo'));
    log(`CLI updated to v${v}`);
  } catch {
    rmSync(next, { force: true });
    log(
      `WARNING: CLI not updated to v${v} (no working ensydo.mjs in the release), see deploy/README.md, Releases`,
    );
  }
}

const USAGE =
  'usage: ensydo-ship [next | <commit>] [--ignore-hold] | ensydo-ship deploy X.Y.Z [--migrations-ok] [--no-cli] [--ignore-hold] | ensydo-ship site <commit> | ensydo-ship cli X.Y.Z <base tag> | ensydo-ship main-red [--branch <b>] | ensydo-ship hold [<why…>] | ensydo-ship resume [<why…>]';

const API = () => forge().api;

export async function main(args: string[]): Promise<number> {
  const ignore = args.includes(IGNORE);
  const argv = args.filter((a) => a !== IGNORE);
  const dry = !!process.env.DRY;
  // Not behind the lock: the release train asks it every round, also while a release runs.
  if (argv[0] === 'main-red') {
    const i = argv.indexOf('--branch');
    const gitea = new Gitea(API(), forgeToken());
    const o = { branch: i > 0 ? argv[i + 1] : 'main', dry };
    // A red CI after a landing that didn't wait for it (ehd0niD0), then a red e2e.
    const ci = await ciRed(gitea, o).catch((err: unknown) => {
      log(`CI-RED NONE: couldn't read CI (${err instanceof Error ? err.message : String(err)})`);
      return 0;
    });
    const e2e = await mainRed(gitea, o);
    return ci === 6 || e2e === 6 ? 6 : 0;
  }
  // The hold's reads give up after 2 min (then it counts as held): a release is never urgent.
  const holdGitea = new Gitea(API(), forgeToken(), { dry, retryFor: 120_000 });
  const hold: Hold = (then) =>
    shipping(argv) ? gate({ gitea: holdGitea, ignore, dry, then }) : Promise.resolve(false);
  const stop = (err: unknown) => {
    if (!(err instanceof Exit)) throw err;
    log(err.message);
    return err.code;
  };
  // No lock: they change nothing a release run holds.
  if (argv[0] === 'hold' || argv[0] === 'resume')
    return holdCommand(argv, { gitea: holdGitea, dry }).catch(stop);
  // Before the lock: a held release doesn't queue behind another ensydo-ship.
  const held = await hold().catch(stop);
  if (typeof held === 'number') return held;
  // Site deploys queue among themselves, not behind a release (pushBump retries a lost race).
  if (!dry) await lock(argv[0] === 'site' ? 'ensydo-ship-site.lock' : undefined);
  const git = new Git(process.env.DIR ?? '/workspace/ensydo');
  try {
    // By hand (after a run that tagged and built, deploy/README.md, Releases): the deploy, then
    // the CLI from the release.
    if (argv[0] === 'deploy') {
      const flags = argv.slice(2).filter((a) => a.startsWith('--'));
      const v = argv[1]?.replace(/^v/, '') ?? '';
      if (
        !/^\d+\.\d+\.\d+$/.test(v) ||
        flags.some((f) => !['--migrations-ok', '--no-cli'].includes(f))
      )
        throw new Exit(1, USAGE);
      // The checks diff from the live version, so no previous tag is taken.
      const extra = argv.slice(2).filter((a) => !a.startsWith('--'));
      if (extra.length) log(`ignoring ${extra.join(' ')}: deploy compares with the live version`);
      const live = await deploy(git, v, flags.includes('--migrations-ok'), hold);
      if (!flags.includes('--no-cli')) updateCli(git, v, `v${live}`);
      return 0;
    }
    // A site deploy (PcP4FokL): dev/land starts it after a push that changes the site.
    if (argv[0] === 'site') {
      if (argv.length !== 2) throw new Exit(1, USAGE);
      git.run('fetch', '-q', '--tags', '--force', 'origin');
      const sha = git.commit(argv[1]!);
      if (!sha || !git.isAncestor(sha, 'origin/main'))
        throw new Exit(2, `${argv[1]} isn't on origin/main (push it first)`);
      await siteDeploy(git, sha, { dispatch: false, hold }).catch((err: unknown) => {
        if (err instanceof Exit) throw err;
        throw new Exit(1, `SITE FAILED: ${err instanceof Error ? err.message : String(err)}`);
      });
      return 0;
    }
    if (argv[0] === 'cli') {
      if (!argv[1] || !argv[2]) throw new Exit(1, USAGE);
      updateCli(git, argv[1], argv[2]);
      return 0;
    }
    if (argv.length > 1 || argv[0]?.startsWith('-')) throw new Exit(1, USAGE);
    const gitea = new Gitea(API(), forgeToken());
    const { v, id } = await release(git, gitea, argv[0] ?? 'next', hold);
    const before = await deploy(git, v, false, hold);
    // The CLI from what prod ran before, not the newest tag (that one may never have been live).
    await finish(git, gitea, id, v, `v${before}`);
    return 0;
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    log(err.message);
    // DRY under a hold: what it would do, then the hold's exit.
    if (held && err.code === 0) {
      log(`DRY: release hold on, exit ${HELD}`);
      return HELD;
    }
    return err.code;
  }
}

if (import.meta.main) main(process.argv.slice(2)).then((code) => process.exit(code));
