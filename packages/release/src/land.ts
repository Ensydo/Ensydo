#!/usr/bin/env node
/**
 * dev/land [options]: one command from a worktree's branch to main (xjH8XCEM). Each step is its
 * own process and its exit code is read directly (no pipe can hide a failure):
 *
 *  1. The worktree is ready: on a branch, clean (untracked files too), no rebase or merge going.
 *  2. Fetch, rebase onto origin/main (a conflict aborts the rebase and stops; one only in
 *     apps/web/start-budget.json it merges itself: budget-merge.ts, Mq6LglPt).
 *  3. Commit subjects are conventional; no merges, fixup!/squash! or `chore: wip`. The branch
 *     doesn't undo commits already on main (a stale copy: src/land-revert.ts, DJzGQc4Q).
 *  4. `pnpm check`, `pnpm lint` (when shared exports, the ESLint config, a tsconfig or a
 *     package.json changed) and the unit tests of the touched packages and their dependents
 *     (`test:coverage`, so the floors hold), with
 *  5. the e2e specs the diff can break (dev/affected-specs). The commit is pushed as land/<sha>
 *     and checked with dev/remote-check: while the fastest runner is online (src/runners.ts), check
 *     (CI's, so the whole repo's lint), unit (every package's) and the e2e go there in one
 *     dispatch (VE13XBUi); while it's off, or with --local, check, lint and unit run here first
 *     (the other `large` runner shares the dev box's host), and only the e2e goes up (with CI's
 *     `pnpm check` beside it when the diff adds an e2e file). A test that's red there runs on
 *     origin/main's commit too; red there as well, it's main's and doesn't stop you.
 *  6. Waits for the release freeze to go (the todo-loop supervisor's file, src/loop-state.ts;
 *     --gate-fix pushes through it), then fast-forwards main. If main moved meanwhile: rebase
 *     again and run only what the new commits overlap with (check, the shared packages' tests, the specs both
 *     diffs select), then try again.
 *  7. Waits for main's CI on the pushed commit, unless the runners checked that very commit (check
 *     and unit green, its `dev-check` status): CI's check carries that over, so the landing ends at
 *     the push, and a red in what CI still runs (image, selfhost) gets a task from main-red.ts
 *     `ciRed` (ehd0niD0).
 *  8. A red e2e on main's newest commit (e2e-main.yaml) gets its task in the Agents list if it has
 *     none yet (`ensydo-ship main-red`, src/main-red.ts), and a note in the summary.
 *
 * The runner checks of step 5 wait their turn in the land queue (src/land-queue.ts, dmO6DT9W): one
 * landing's check on the runners at a time, across both boxes, first come first served. A red
 * e2e test runs again on our commit and main's in one dispatch: green again it was flaky and
 * doesn't stop the land (WkhhSFgl); red on main too it's main's.
 *
 * Batches (laylMXvU): while it waits, a landing offers its commit (checks on the runners only,
 * not with --dry). When its turn comes, it stacks the offering landings behind it (queue order,
 * up to 8 in all) on origin/main in a throwaway worktree and checks the stack in ONE dispatch
 * (the union of what the stack needs). Green: its branch becomes the stack, it lands it as its
 * own (freeze, main moved, push, all as above; it holds the queue until the push), then tells
 * the members; each member's dev/land rebases onto main and ends `LAND OK: … in a batch (…)`
 * after main's CI. Red (BZMQnkB9, src/land-bisect.ts): the head runs only the red parts (red check
 * kinds, the e2e tests red after the recheck) on the stack's prefixes (ours, ours + the first
 * member, …), halving, one dispatch each (`bisect: <k> of <n> (…): red/green, <url>`). A member
 * that broke it checks alone and the rest land as a batch without it (their red parts green on
 * that stack); our own commits broke it: we stop red and the members go back to the queue, free to
 * batch again; red on main's commit too or green on the whole stack again: the batch is green.
 * When that can't tell (a probe can't run, two broke it), everyone in it checks alone, in queue
 * order. A member whose commits don't apply on the stack checks alone. Ad-hoc dev/remote-check runs
 * wait while the queue has tickets (landing checks first); ours don't (DEV_LAND=1).
 * --gate-fix (a fix for a red main or a red release gate) takes the place right behind the queue's
 * head, ahead of every other waiting landing, and is checked alone, never in a batch (aT1LO9WT).
 * It prints its position and an ETA while it waits. Still waiting after --park-after min (default
 * 90), it parks before Bash's 2 h limit kills it: it ends `LAND WAITING: run dev/land again now
 * (keeps your place)` (exit 7). Run again within 30 min after that (or after something killed it in
 * the queue), dev/land takes its old place back (same branch on this host), and goes to the queue
 * at once, without the box's precheck (KdZwodY8).
 *
 * A push that changes the website (apps/site, src/site-pin.ts) starts `ensydo-ship site <sha>`
 * detached, which puts it on ensydo.com without a release (PcP4FokL; a note names its log).
 *
 * Options: --gate-fix (a fix for a red main or the release's red gate: goes first in the land
 * queue, right behind the check that runs, and pushes during the freeze), --no-e2e,
 * --no-queue (don't wait in the land queue at all; rarely needed now),
 * --local (check, lint and unit on the box even while the fastest runner is on), --no-precheck (no
 * pnpm check and unit tests on the box before the land queue: for workflow-only changes),
 * --no-ci (don't wait for CI), --dry (everything but the push to main), --freeze-wait <min>
 * (default 180), --park-after <min> (default 90; 0: wait in the queue as long as it takes),
 * --allow-revert <sha> (the landing may undo that commit on main; repeatable). Exits:
 * see EXIT (7: parked, run it again now). The last line is one summary: `LAND <RESULT>: …`.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { affected, API, publishedMap } from './affected-specs.ts';
import { rebaseResolving } from './budget-merge.ts';
import type { CoverageMap, Selection } from './affected.ts';
import { shardsFor, type Result } from './dev-check.ts';
import { Git } from './git.ts';
import { Gitea } from './gitea.ts';
import { pickStack, type Remote } from './land-bisect.ts';
import {
  canRejoin,
  LandTicket,
  REJOIN,
  takeTurn,
  whoOf,
  type BatchCheck,
  type Stack,
  type Ticket,
  type Turn,
} from './land-queue.ts';
import { findUndone, undoneMessage } from './land-revert.ts';
import { Train, trainOn } from './land-train.ts';
import { releaseFreeze } from './loop-state.ts';
import { touchesSite } from './site-pin.ts';
import { ciRed, mainRed } from './main-red.ts';
import { carries } from './steps.ts';
import { GATE_FIX } from './auto-revert-logic.ts';
import { ensydoGitea } from './runners-cli.ts';
import { desktop } from './runners.ts';
import {
  aheadRedStands,
  badCommits,
  boxChecks,
  checkAtTurn,
  earlierReds,
  EXIT,
  isTiny,
  landingArgs,
  needsFullLint,
  overlap,
  parseLandArgs,
  precheckPassedFor,
  recheckTold,
  recheckVerdict,
  redSince,
  rememberReds,
  specsOf,
  Stop,
  testedPackages,
  touchesAndroid,
  touchesDesktop,
  unitScript,
  type Opts,
  type Pkg,
  type RedLog,
  boxHeavy,
  checkEnv,
  unitCommand,
  wholeCommand,
} from './land-logic.ts';
import { forge, forgeToken } from './forge.ts';

const say = (line: string) => console.log(line);
const step = (name: string) => say(`\n== land: ${name}`);

/** The worktree's root: every command runs there (pnpm check in a package checks only it). */
let ROOT = process.cwd();

/** A command as its own process, output shown as it comes; its exit status. */
function run(cmd: string, args: string[], env: Record<string, string> = {}): number {
  say(`$ ${[cmd, ...args].join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, env: { ...process.env, ...env } });
  return r.status ?? 1;
}

/**
 * The same, without blocking (the land queue's heartbeat goes on meanwhile). `signal` stops it
 * (SIGTERM: dev/remote-check cancels its run then).
 */
function runAsync(
  cmd: string,
  args: string[],
  env: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<number> {
  say(`$ ${[cmd, ...args].join(' ')}`);
  return new Promise((done) => {
    const p = spawn(cmd, args, {
      stdio: 'inherit',
      cwd: ROOT,
      env: { ...process.env, ...env },
      ...(signal ? { signal } : {}),
    });
    p.on('error', () => done(1));
    p.on('close', (code) => done(code ?? 1));
  });
}

/** How a red check on the runners is named in land's last line. */
const CHECK_NAMES: Record<string, string> = {
  check: "CI's pnpm check (whole-repo lint)",
  unit: 'the unit tests (test:coverage)',
  'android-unit': "the Android app's Robolectric tests",
  'desktop-e2e': "the desktop app's e2e (apps/desktop)",
};

function packages(root: string): Pkg[] {
  const out: Pkg[] = [];
  for (const top of ['apps', 'packages'])
    for (const d of readdirSync(join(root, top))) {
      const f = join(root, top, d, 'package.json');
      if (!existsSync(f)) continue;
      const p = JSON.parse(readFileSync(f, 'utf8')) as {
        name: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      out.push({
        name: p.name,
        dir: `${top}/${d}`,
        deps: Object.keys({ ...p.dependencies, ...p.devDependencies }).filter((n) =>
          n.startsWith('@ensydo/'),
        ),
        scripts: Object.keys(p.scripts ?? {}),
      });
    }
  return out;
}

/**
 * Whether a session's test run holds n's lease (apps/server/dev/test-lease.ts): a run that set
 * TEST_INSTANCE=2x by hand, which would turn land's server tests red with "in use".
 */
function leasedElsewhere(n: number) {
  const file = join(homedir(), '.cache/ensydo-test-instances', `${n}.lock`);
  if (!existsSync(file)) return false;
  return (
    spawnSync('flock', ['--nonblock', '--conflict-exit-code', '75', file, 'true']).status === 75
  );
}

/** A TEST_INSTANCE of land's own (20–29) for the server tests, held by a lock folder. */
function testInstance(): { n: number; release: () => void } {
  const dir = join(homedir(), '.cache/land');
  mkdirSync(dir, { recursive: true });
  for (let n = 20; n < 30; n++) {
    if (leasedElsewhere(n)) continue;
    const lock = join(dir, `instance-${n}`);
    try {
      mkdirSync(lock);
    } catch {
      let pid: number;
      try {
        pid = Number(readFileSync(join(lock, 'pid'), 'utf8').trim());
      } catch {
        continue; // just taken, its pid not written yet
      }
      let alive: boolean;
      try {
        process.kill(pid, 0);
        alive = true;
      } catch {
        alive = false;
      }
      if (alive) continue;
    }
    spawnSync('sh', ['-c', `echo ${process.pid} > '${join(lock, 'pid')}'`]);
    return { n, release: () => rmSync(lock, { recursive: true, force: true }) };
  }
  throw new Stop(EXIT.red, 'no free TEST_INSTANCE in 20–29 for the server tests');
}

class Land {
  git = new Git();
  root = this.git.run('rev-parse', '--show-toplevel');
  branch = '';
  base = '';
  done: string[] = [];
  notes: string[] = [];
  map: CoverageMap | null | undefined;
  whereChecks: boolean | undefined;
  /** Whether this run did its check and unit on the box before the land queue (8uF9nDYe) */
  prechecked = false;
  /** When this run started: it parks --park-after min later while its turn hasn't come */
  started = Date.now();
  /** The members of the batch stack being checked (their red logs count, 8uF9nDYe) */
  stackMembers: Ticket[] = [];
  /**
   * The merge train's check ahead when it came back red (2W61vqES): the tree and the arguments it
   * checked, and its result. At our turn the same tree with the same checks takes it as ours
   * (aheadRedStands) instead of a full check that only says red again.
   */
  aheadRed: {
    tree: string;
    args: string[];
    code: number;
    results: Result[];
    url: string;
  } | null = null;

  /** The patch-id of base..HEAD: what our branch changes, whatever main it sits on. '' unknown. */
  patchId(): string {
    const r = spawnSync(
      'sh',
      ['-c', `git diff --no-color --no-ext-diff '${this.base}' HEAD | git patch-id --verbatim`],
      {
        cwd: ROOT,
        encoding: 'utf8',
      },
    );
    return r.status === 0 ? (r.stdout.trim().split(/\s+/)[0] ?? '') : '';
  }

  /** The patch-id whose precheck last went green on this branch (this box), or null. */
  precheckedPatch(): string | null {
    try {
      return readFileSync(precheckFile(this.branch), 'utf8').trim() || null;
    } catch {
      return null;
    }
  }

  /** Remembers that the precheck went green on `patch` (precheckPassedFor). */
  rememberPrecheck(patch: string) {
    if (!patch) return;
    const file = precheckFile(this.branch);
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, patch);
      renameSync(`${file}.tmp`, file);
    } catch {
      // the next restart just prechecks again
    }
  }

  /**
   * The red logs (RedLog, 8uF9nDYe) of our branch and of `members` on this box: one file per
   * branch in ~/.cache/land/reds/ (one dev/land per branch at a time, so no lost writes). A file
   * that can't be read counts as empty.
   */
  readReds(members: Ticket[]): RedLog {
    const host = process.env.AGENTBOX_PEER_NAME || 'hub';
    const branches = [
      this.branch,
      ...members
        .filter((m) => m.who.endsWith(` on ${host}`))
        .map((m) => m.who.replace(/ on \S+$/, '')),
    ];
    const log: RedLog = {};
    for (const b of branches)
      try {
        log[b] = JSON.parse(readFileSync(redFile(b), 'utf8')) as RedLog[string];
      } catch {
        // none yet
      }
    return log;
  }

  /** `red` red on our branch now, in its red log (older than a day drops out). */
  writeReds(red: string[]) {
    const file = redFile(this.branch);
    try {
      mkdirSync(dirname(file), { recursive: true });
      const log = this.readReds([]);
      const next = rememberReds(log, this.branch, red, Date.now())[this.branch] ?? {};
      writeFileSync(`${file}.tmp`, JSON.stringify(next));
      renameSync(`${file}.tmp`, file);
    } catch {
      // the next check just knows less
    }
  }
  /** A batch led by an earlier landing put our commit on main (laylMXvU) */
  joined: { main: string; note: string } | undefined;
  /** We lead a batch whose check was green: its ticket stays held until main has it */
  batch: { ticket: LandTicket; members: Ticket[] } | undefined;
  /** Our ticket while it's taken: says what we check (the merge train, UWuoAdch) */
  held: LandTicket | null = null;
  /** Tickets taken so far: the merge train only for the first (not the re-check after main moved) */
  queued = 0;
  o: Opts;
  constructor(o: Opts) {
    this.o = o;
  }

  ready() {
    step('the worktree');
    const b = this.git.run('rev-parse', '--abbrev-ref', 'HEAD');
    if (b === 'HEAD') throw new Stop(EXIT.refused, 'not on a branch (detached HEAD)');
    if (b === 'main') throw new Stop(EXIT.refused, 'on main: land from your worktree’s branch');
    this.branch = b;
    for (const what of [
      'rebase-merge',
      'rebase-apply',
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
    ])
      if (existsSync(this.git.run('rev-parse', '--git-path', what)))
        throw new Stop(
          EXIT.refused,
          `a ${what.replace(/_HEAD|-.*/, '').toLowerCase()} is going on: finish or abort it first`,
        );
    const dirty = this.git.run('status', '--porcelain');
    if (dirty)
      throw new Stop(EXIT.refused, `the worktree isn't clean; commit or remove:\n${dirty}`);
    say(`${b}, clean`);
  }

  /** `git rebase origin/main`, merging start-budget.json's conflicts (Mq6LglPt); false: a real conflict */
  rebaseResolving(): boolean {
    say('$ git rebase origin/main');
    const { ok, notes } = rebaseResolving(this.git, 'origin/main');
    for (const n of notes) say(n);
    this.notes.push(...notes);
    return ok;
  }

  /** Fetch and rebase onto origin/main; returns whether main had moved past our base. */
  rebase(): boolean {
    step('rebase onto origin/main');
    let fetched = 1;
    for (let i = 0; i < 3 && fetched !== 0; i++)
      fetched = run('git', ['fetch', '-q', 'origin', 'main']);
    if (fetched !== 0) throw new Stop(EXIT.push, 'git fetch failed 3 times');
    const main = this.git.commit('origin/main')!;
    const moved = this.base !== '' && this.base !== main;
    if (this.git.isAncestor('origin/main', 'HEAD')) say(`already on ${main.slice(0, 8)}`);
    else if (!this.rebaseResolving()) {
      // Squashed main without the old history here (squash.ts): nothing to abort, say why.
      const missing = this.notes.find((n) => n.includes('fetch the old history'));
      if (missing) throw new Stop(EXIT.refused, missing);
      let files: string;
      try {
        files = this.git.run('diff', '--name-only', '--diff-filter=U');
      } catch {
        files = '';
      }
      run('git', ['rebase', '--abort']);
      throw new Stop(
        EXIT.refused,
        `rebasing onto origin/main conflicts${files ? ` in ${files.split('\n').join(', ')}` : ''}; rebase by hand, then dev/land again`,
      );
    }
    // After a rebase: clean, nothing half done (a half-rebased HEAD must never be pushed).
    if (
      this.git.run('status', '--porcelain') ||
      existsSync(this.git.run('rev-parse', '--git-path', 'rebase-merge'))
    )
      throw new Stop(EXIT.refused, 'the rebase left the worktree unclean');
    this.base = main;
    const n = this.git.count(`origin/main..HEAD`);
    if (n === 0)
      throw new Stop(EXIT.refused, 'nothing to land: the branch has no commits beyond origin/main');
    say(`${n} commit(s) on ${main.slice(0, 8)}`);
    return moved;
  }

  subjects() {
    step('commit subjects');
    const commits = this.git
      .run('log', '--format=%H%x1f%s%x1f%P', 'origin/main..HEAD')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha = '', subject = '', parents = ''] = l.split('\x1f');
        return { sha, subject, parents: parents.split(' ').filter(Boolean).length };
      });
    const bad = badCommits(commits);
    for (const b of bad) say(b);
    if (bad.length)
      throw new Stop(EXIT.red, `${bad.length} commit(s) can't go to main as they are`);
    for (const c of commits) say(`${c.sha.slice(0, 8)} ${c.subject}`);
    this.staleCopy();
  }

  /** Stops a branch that undoes commits already on main (src/land-revert.ts, DJzGQc4Q). */
  staleCopy() {
    step('nothing on main undone');
    let found;
    try {
      found = findUndone(this.git, this.base, 'HEAD', this.o.allowRevert);
    } catch (err) {
      // A guard that can't look (a huge diff past git's output buffer) doesn't stop the landing.
      const why = err instanceof Error ? err.message.split('\n')[0] : String(err);
      this.notes.push(`the stale-copy check couldn't run: ${why}`);
      say(`couldn't check: ${why}`);
      return;
    }
    if (found.length) {
      say(undoneMessage(found));
      const shas = found.map((u) => u.sha.slice(0, 8)).join(', ');
      throw new Stop(
        EXIT.red,
        `the branch undoes ${shas} on main (a stale copy? see above; meant: --allow-revert <sha>)`,
      );
    }
    say('none of main’s recent commits undone');
  }

  changed(range: string): string[] {
    return this.git.run('diff', '--name-only', range).split('\n').filter(Boolean);
  }

  /** The unit-tested packages a range needs (default: those the branch touches). */
  tested(only?: Pkg[]): Pkg[] {
    return only ?? testedPackages(this.changed('origin/main...HEAD'), packages(this.root));
  }

  /**
   * Where check, lint and unit run: on the runners while the fastest runner is online (or Gitea
   * can't tell), on the box when it's off or with --local (the other `large` runner shares the
   * dev box's host: nothing gained there, VE13XBUi).
   */
  async remoteChecks(): Promise<boolean> {
    if (this.o.local) return false;
    if (this.whereChecks === undefined) {
      const d = await desktop(ensydoGitea());
      this.whereChecks = d !== 'offline';
      say(
        `fastest runner ${d}: check, lint and unit on the ${this.whereChecks ? 'runners' : 'box'}`,
      );
    }
    return this.whereChecks;
  }

  /**
   * pnpm check (+ lint), and unit tests of `pkgs`, on the box. `pre`: before the land queue,
   * with the runners doing them again on the stack: svelte-check in full (SVELTE_CHECK_FULL, no
   * --incremental cache that can miss a rebase's type error), without waiting in the job queue's line.
   */
  checks(pkgs: Pkg[], pre = false, inTurn = false) {
    step('pnpm check');
    // A named (bigger) box: HEAVY_JOB, svelte-check runs at once instead of waiting in the job
    // queue's line (where it can wait behind an e2e job for a runner). A shared box: through the
    // queue so its budget sees it (FMYN93B2); it can queue behind e2e jobs there. tsgo and prettier in `pnpm check` stay bare.
    const hub = boxHeavy(process.env);
    const env = checkEnv(pre, hub);
    const hasHeavy = spawnSync('sh', ['-c', 'command -v heavy']).status === 0;
    const whole = hub && hasHeavy && !inTurn;
    const c = wholeCommand('svelte-check', 'check', whole);
    if (run(c.cmd, c.args, env) !== 0)
      throw new Stop(
        EXIT.red,
        `pnpm check is red${pre ? ' (on the box, before the land queue)' : ''}`,
      );
    this.done.push(pre ? 'check (box)' : 'check');
    if (needsFullLint(this.git.run('diff', '-U0', 'origin/main...HEAD'))) {
      step('pnpm lint (shared exports or lint setup changed)');
      const l = wholeCommand('eslint', 'lint', whole);
      if (run(l.cmd, l.args) !== 0) throw new Stop(EXIT.red, 'pnpm lint is red');
      this.done.push('lint');
    }
    for (const p of pkgs) {
      step(`unit tests: ${p.name}`);
      let env: Record<string, string> = {};
      let release = () => {};
      if (p.name === '@ensydo/server') {
        if (run(join(this.root, 'dev/db.sh'), []) !== 0)
          throw new Stop(EXIT.red, 'the dev Postgres (dev/db.sh) didn’t start');
        const t = testInstance();
        env = { TEST_INSTANCE: String(t.n) };
        release = t.release;
      }
      try {
        // A named box: not through the job queue: its line is first come first served, and a
        // unit run can wait there behind e2e jobs waiting for a runner for hours.
        // A shared box (FMYN93B2): a queued job of kind `other`, so its memory is budgeted and learned.
        const u = unitCommand(['--filter', p.name, unitScript(p)], hub && !inTurn, hasHeavy);
        if (run(u.cmd, u.args, env) !== 0)
          throw new Stop(EXIT.red, `${p.name} ${unitScript(p)} is red`);
      } finally {
        release();
      }
    }
    if (pkgs.length)
      this.done.push(`unit ${pkgs.map((p) => p.name.replace('@ensydo/', '')).join(',')}`);
  }

  async coverageMap(): Promise<CoverageMap | null> {
    if (this.map === undefined)
      this.map = await publishedMap().catch((e: unknown) => {
        say(
          `no coverage map (${e instanceof Error ? e.message : String(e)}): app changes run the whole suite`,
        );
        return null;
      });
    return this.map;
  }

  /** dev/remote-check on a commit (args: its checks, `--before <sha>`); its exit and results. */
  remote(
    sha: string,
    ...args: string[]
  ): Promise<{ code: number; results: Result[]; url: string }> {
    return this.remoteStoppable(sha, args);
  }

  /** The same, stopped by `signal` (the merge train's check ahead, UWuoAdch). */
  async remoteStoppable(
    sha: string,
    args: string[],
    signal?: AbortSignal,
  ): Promise<{ code: number; results: Result[]; url: string }> {
    const out = join(homedir(), '.cache/land', `remote-${sha.slice(0, 12)}-${Date.now()}.json`);
    mkdirSync(join(homedir(), '.cache/land'), { recursive: true });
    // The whole e2e suite in two jobs on the runners (dAu45wOb), once main's dev-check.yaml can
    // (the runners run main's workflow; not for the commit that brings it).
    if (
      shardsFor(args) > 1 &&
      this.git.run('show', 'origin/main:.gitea/workflows/dev-check.yaml').includes('E2E_SHARD')
    )
      args = ['--shards', String(shardsFor(args)), ...args];
    // DEV_LAND: our own checks don't wait for the land queue to empty (landFirst): we hold it.
    const code = await runAsync(
      join(this.root, 'dev/remote-check'),
      ['--ref', sha, '--json', out, ...args],
      { DEV_LAND: '1' },
      signal,
    );
    if (!existsSync(out)) return { code, results: [], url: '' };
    const j = JSON.parse(readFileSync(out, 'utf8')) as {
      code: number;
      results: Result[];
      url: string;
    };
    rmSync(out, { force: true });
    return j;
  }

  /**
   * What goes to the runners for `rev` on `base`: the checks (check, unit, android-unit,
   * desktop-e2e; with `remote` off only CI's check when the diff adds an e2e file) and the e2e
   * argument (`e2e`, `e2e:<specs>` or '').
   */
  plan(
    pkgs: Pkg[],
    sel: Selection | null,
    specs: string[] | undefined,
    rev: string,
    base: string,
    remote: boolean,
  ): { arg: string; checks: string[]; android: boolean; desktop: boolean } {
    let arg: string;
    if (!sel) arg = '';
    else if (specs)
      arg = specs.length ? `e2e:${specs.map((s) => s.replace(/^apps\/web\//, '')).join(',')}` : '';
    else if (sel.all.length) arg = 'e2e';
    else
      arg = sel.specs.size
        ? `e2e:${[...sel.specs.keys()]
            .sort()
            .map((s) => s.replace(/^apps\/web\//, ''))
            .join(',')}`
        : '';
    // A new e2e file: CI's whole `pnpm check` beside the e2e even when check ran here (the local
    // incremental svelte-check passed a type error in a new spec that CI caught, crtxoBjt).
    const added =
      !!arg &&
      !!this.git.run(
        'diff',
        '--name-only',
        '--diff-filter=A',
        `${base}...${rev}`,
        '--',
        'apps/web/e2e',
      );
    // The native code's Robolectric tests when the branch changes apps/android (6GBwymiv): on the
    // runners only (the box's build slots are for the rest; CI's android-unit.yaml runs it after).
    // Only once main's dev-check.sh has the check (the runners run main's; not for the commit
    // that brings it).
    const android =
      remote &&
      touchesAndroid(this.changed(`${base}...${rev}`)) &&
      this.git.run('show', 'origin/main:dev/dev-check.sh').includes('android-unit)');
    // The desktop app's e2e when the branch changes what it ships (EoSCLRu6): runners only too,
    // beside the e2e (~3 min); once main's dev-check.sh has it. The release runs it every time.
    const desktop =
      remote &&
      touchesDesktop(this.changed(`${base}...${rev}`)) &&
      this.git.run('show', 'origin/main:dev/dev-check.sh').includes('desktop-e2e)');
    const checks = remote
      ? [
          'check',
          ...(pkgs.length ? ['unit'] : []),
          ...(android ? ['android-unit'] : []),
          ...(desktop ? ['desktop-e2e'] : []),
        ]
      : added
        ? ['check']
        : [];
    return { arg, checks, android, desktop };
  }

  /**
   * The merge train's check ahead (UWuoAdch): our commits picked onto `base` (the head's commit,
   * from its land/<sha12> ref) in a throwaway worktree. null when they don't apply.
   */
  stackOn(base: string): string | null {
    if (run('git', ['fetch', '-q', 'origin', `refs/heads/land/${base.slice(0, 12)}`]) !== 0)
      return null;
    if (this.git.commit(base) !== base) return null;
    const ours = `${this.base}..${this.git.commit('HEAD')!}`;
    const dir = mkdtempSync(join(tmpdir(), 'land-train-'));
    rmSync(dir, { recursive: true, force: true });
    if (run('git', ['worktree', 'add', '-q', '--detach', dir, base]) !== 0) return null;
    try {
      return pickStack(dir, [ours], say)?.prefixes[0] ?? null;
    } finally {
      run('git', ['worktree', 'remove', '--force', dir]);
    }
  }

  /** The landing check of `sha` on `base`, all on the runners (the merge train's check ahead). */
  async checkAhead(sha: string, base: string, signal: AbortSignal): Promise<number> {
    const map = this.o.e2e ? await this.coverageMap() : null;
    const sel = this.o.e2e ? affected(this.git, base, sha, map) : null;
    const pkgs = testedPackages(this.changed(`${base}...${sha}`), packages(this.root));
    const p = this.plan(pkgs, sel, undefined, sha, base, true);
    if (!p.arg && !p.checks.length) return 0;
    const ref = this.pushRef(sha);
    try {
      const args = landingArgs(
        p.checks,
        p.arg,
        this.git.run('show', 'origin/main:.gitea/workflows/dev-check.yaml'),
      );
      const r = await this.remoteStoppable(sha, args, signal);
      // Kept for our turn (aheadRedStands): the same tree red again needs no second full run.
      if (r.code === 1 && !signal.aborted)
        this.aheadRed = {
          tree: this.git.run('rev-parse', `${sha}^{tree}`),
          args,
          code: r.code,
          results: r.results,
          url: r.url,
        };
      return r.code;
    } finally {
      run('git', ['push', '-q', 'origin', '--delete', ref]);
    }
  }

  /** The commit on Gitea as land/<sha>, so the runners can fetch it (never a force push). */
  pushRef(sha: string): string {
    const ref = `land/${sha.slice(0, 12)}`;
    if (run('git', ['push', '-q', 'origin', `${sha}:refs/heads/${ref}`]) !== 0)
      throw new Stop(EXIT.push, `pushing ${ref} failed`);
    return ref;
  }

  /**
   * check, lint and the unit tests of `pkgs`, and the e2e specs `sel` picked (or `specs`; none
   * with `sel` null). With the fastest runner on, all of it goes to the runners in one dispatch
   * (`check` there is CI's: the whole repo's lint; `unit` every package's test:coverage); else
   * check and unit run here first. Red e2e tests only count when main doesn't share them.
   * `at`: a batch's stack instead of HEAD (on the runners only, already our turn in the queue).
   */
  async verify(
    pkgs: Pkg[],
    sel: Selection | null,
    specs?: string[],
    at?: { rev: string; base: string },
  ) {
    const rev = at?.rev ?? 'HEAD';
    let base = at?.base ?? this.base;
    const remote = await this.remoteChecks();
    // Before the queue too (8uF9nDYe): a red here stops before taking a ticket.
    let first = !at && !this.batch && !this.prechecked;
    // A restart that takes its killed (or parked) run's place goes straight to the queue: the
    // precheck passed in that run, the runners check everything, and a precheck behind the job queue
    // made restarts too late for their place (KdZwodY8).
    // Only when the branch still changes what passed it: a conflict resolved by hand or a fix
    // since is a new change, and its precheck is what catches a lint red before the queue
    // (2W61vqES: jcboXspv's resolution was red on the runners twice).
    const patch = first && remote && this.o.precheck ? this.patchId() : '';
    if (first && remote && this.o.precheck && this.o.queue && (await this.rejoining())) {
      if (precheckPassedFor(patch, this.precheckedPatch())) {
        say(
          'back in the land queue within 30 min: no precheck on the box (it passed on this change; the runners check it all)',
        );
        first = false;
        this.prechecked = true;
      } else
        say(
          'back in the land queue within 30 min, but the branch changed since its precheck passed: precheck again',
        );
    }
    if (boxChecks(this.o, remote, first)) {
      if (remote) step('on the box before the land queue: pnpm check and the unit tests');
      this.checks(pkgs, remote);
      this.prechecked = true;
      if (remote && first) this.rememberPrecheck(patch);
    }
    const { arg, checks, android, desktop } = this.plan(pkgs, sel, specs, rev, base, remote);
    if (!arg && !checks.length) {
      if (sel) say('no e2e spec to run');
      return;
    }
    const e2eName = arg === 'e2e' ? 'e2e all' : arg ? `e2e ${arg.split(',').length} specs` : '';
    step(
      `on the runners: ${[
        ...checks,
        arg === 'e2e'
          ? `the whole e2e suite (${sel!.all[0]})`
          : arg
            ? `${arg.split(',').length} e2e spec(s)`
            : '',
      ]
        .filter(Boolean)
        .join(', ')}`,
    );
    let head = this.git.commit(rev)!;
    let ref = this.pushRef(head);
    // A batch's stack and a re-check while our batch waits for main: our turn already.
    const ticket = at || this.batch ? null : await this.queue(head);
    if (ticket) this.held = ticket;
    // The merge train (UWuoAdch): second in line, we check ours on top of the head's commit while
    // its check runs. Runners only (a check ahead has no box part), not for the overlap re-check.
    const train = ticket && remote && this.queued++ === 0 && trainOn() ? this.train(ticket) : null;
    train?.start();
    // Second in line with a check ahead running: parking would throw it away (land-queue STAY).
    if (ticket && train) ticket.stay = () => train.ahead !== null;
    let failed = false;
    let parked = false;
    let trainRef = '';
    try {
      if (ticket) {
        const t0 = Date.now();
        const t = await takeTurn(
          ticket,
          {
            stack: (m) => this.stack(m),
            check: (sha, m) => {
              // We lead a batch: what we checked ahead isn't what lands.
              train?.stop('we lead a batch');
              return this.checkBatch(sha, m);
            },
            probe: (sha, args) => this.probe(sha, args),
          },
          say,
        ).catch((err: unknown) => {
          if (err instanceof Stop) throw err;
          say(
            `(land queue unreadable: ${err instanceof Error ? err.message : String(err)}; going on)`,
          );
          return { kind: 'alone' } as Turn;
        });
        const waited = Math.round((Date.now() - t0) / 60_000);
        if (waited) say(`waited ${waited} min in the land queue`);
        if (t.kind === 'landed') {
          this.joined = { main: t.main, note: t.note };
          return;
        }
        // Our commits broke the batch (its bisect): the members went back to the queue.
        if (t.kind === 'red') throw new Stop(EXIT.red, t.why);
        if (t.kind === 'park') {
          parked = true;
          say(
            `ran ${Math.round((Date.now() - this.started) / 60_000)} min, our turn hasn't come (${t.where}): parking before Bash's 2 h limit; the ticket keeps our place for ${REJOIN / 60_000} min`,
          );
          throw new Stop(EXIT.waiting, 'run dev/land again now (keeps your place)');
        }
        if (t.kind === 'alone') {
          if (t.note) this.notes.push(t.note);
          // Checked ahead on the head's commit: the next in line may check on top of ours now.
          const a = !t.note && train ? train.ahead : null;
          if (a) {
            // Its land/ ref went with the check ahead: the next one fetches it from there.
            trainRef = this.pushRef(a.sha);
            await ticket.checking(a.sha);
          }
          const s = a ? await train!.settle() : null;
          if (s) {
            if (run('git', ['reset', '-q', '--hard', s.sha]) !== 0)
              throw new Stop(EXIT.refused, `couldn't move the branch to ${s.sha} (merge train)`);
            this.base = s.base;
            head = s.sha;
            this.done.push(`checked on top of ${s.who} while it checked (merge train)`);
            return;
          }
          if (a) await ticket.checking(null);
          // Check what goes to main, not the commit queued 1–2 h ago (7keucico).
          ({ head, ref, base } = checkAtTurn(
            { head, ref, base },
            {
              rebase: () => this.rebase(),
              head: () => this.git.commit('HEAD')!,
              base: () => this.base,
              push: (sha) => this.pushRef(sha),
              drop: (r) => void run('git', ['push', '-q', 'origin', '--delete', r]),
            },
            say,
          ));
        }
        if (t.kind === 'batch') {
          if (t.note) {
            this.notes.push(t.note);
            this.done.push(`batch of ${t.members.length + 1} (red parts bisected)`);
          }
          this.batch = { ticket, members: t.members };
          // Our branch becomes the stack: the push to main below takes everyone's commits.
          if (run('git', ['reset', '-q', '--hard', t.sha]) !== 0)
            throw new Stop(EXIT.refused, `couldn't move the branch to the batch's stack ${t.sha}`);
          this.base = this.git.run('merge-base', t.sha, 'origin/main');
          return;
        }
      }
      const args = landingArgs(
        checks,
        arg,
        this.git.run('show', 'origin/main:.gitea/workflows/dev-check.yaml'),
      );
      // Red ahead on this very tree with these checks (2W61vqES): that's our check's result, so
      // straight to what a red leads to (the red tests again on ours and main's, or the stop).
      const tree = this.git.run('rev-parse', `${head}^{tree}`);
      const reuse = !at && aheadRedStands(this.aheadRed, tree, args) ? this.aheadRed : null;
      this.aheadRed = null;
      if (reuse)
        say(
          `merge train: our check ahead was red on this same tree with the same checks (${reuse.url}): that's our check, not another full run`,
        );
      // The next in line checks on top of this (the merge train, UWuoAdch).
      else await this.held?.checking(head);
      // Only here: a bisect probe or a recheck needs every part's result.
      const r = reuse ?? (await this.remote(head, ...args));
      const after = (check: string) =>
        r.results.find((x) => x.label === 'after' && x.check === check);
      if (r.code !== 0 && r.code !== 1) {
        const why = `remote-check exit ${r.code}${r.url ? `, ${r.url}` : ''}`;
        if (remote && !arg) {
          // Only check and unit were up there: the box does them instead.
          say(
            `the runners couldn't run them (${why}); on the box instead${android ? ' (android-unit: CI runs it after the push)' : ''}${desktop ? ' (desktop-e2e: not run; the release runs it)' : ''}`,
          );
          // In our queue turn: bare, a wait in the job queue's line would stall the heartbeat (spawnSync).
          this.checks(pkgs, false, true);
          return;
        }
        throw new Stop(EXIT.noE2e, `the check on the runners couldn't run (${why})`);
      }
      // A batch's stack collects its red check kinds (with its e2e reds) for the bisect (BZMQnkB9).
      const redChecks: string[] = [];
      for (const c of checks) {
        const x = after(c);
        if (!x || x.result === 'green') continue;
        if (!at || x.result !== 'red')
          throw new Stop(EXIT.red, `${CHECK_NAMES[c] ?? c} ${x.result} on the runners: ${r.url}`);
        redChecks.push(c);
      }
      const checksRed = `${redChecks.map((c) => CHECK_NAMES[c] ?? c).join(', ')} red on the runners`;
      if (remote && !redChecks.length) {
        this.done.push('check+lint (runners)');
        if (pkgs.length) this.done.push('unit (runners)');
        if (android) this.done.push('android-unit (runners)');
        if (desktop) this.done.push('desktop-e2e (runners)');
      }
      if (r.code === 0) {
        if (e2eName) this.done.push(e2eName);
        return;
      }
      const e2eAfter = r.results.filter((x) => x.label === 'after' && x.check === 'e2e');
      const red = e2eAfter.filter((x) => x.result === 'red').flatMap((x) => x.failures ?? []);
      // Tests a red check stopped (all of the e2e, or a shard of it): a batch runs them before it
      // lands (RedParts.unchecked).
      const unchecked =
        arg && e2eAfter.some((x) => x.result === 'stopped' || x.stopped) ? { unchecked: arg } : {};
      if (!red.length) {
        // A stopped e2e (--fail-fast) says nothing about the tests: the red checks are the news.
        if (
          redChecks.length &&
          e2eAfter.every((x) => x.result === 'green' || x.result === 'stopped')
        )
          throw new Stop(EXIT.red, `${checksRed}: ${r.url}`, {
            checks: redChecks,
            tests: [],
            again: false,
            mainGreen: false,
            urls: [r.url],
            ...unchecked,
          });
        // A sharded e2e: one shard's error wins over the other's red tests; name them anyway.
        const known = e2eAfter.flatMap((x) => x.failures ?? []);
        throw new Stop(
          EXIT.red,
          `a check failed without a red test (an error or a timeout): ${r.url}${known.length ? ` (red in the other shard: ${known.join('; ')})` : ''}`,
        );
      }
      // Red: nobody checks on top of it any more (2W61vqES). The follower's check ahead stops and
      // frees its runner, so this recheck doesn't wait behind it (rechecks once waited 15–30 min
      // behind a full check on top of the red commit).
      await this.held?.checking(null);
      // Once more on our commit and on main's, in one dispatch: red again and not on main is
      // ours; red on main too is main's; green this time was flaky (WkhhSFgl).
      step(`${red.length} red test(s): again on ${head.slice(0, 8)} and on origin/main`);
      const specs = `e2e:${specsOf(red).join(',')}`;
      let again = await this.remote(head, '--before', base, specs);
      // main's commit refused (a release is on it): ours alone, main's side stays unknown.
      if (again.code === 2) again = await this.remote(head, specs);
      // Red in an earlier check of ours (or of a batch member's, on this box) too: not flaky.
      const log = this.readReds(at ? this.stackMembers : (this.batch?.members ?? []));
      const v = recheckVerdict(red, again, earlierReds(log, Object.keys(log), Date.now()));
      this.writeReds(red.filter((t) => !v.mains.includes(t)));
      const twice = v.twice.length
        ? `red alone again: no, but red in an earlier landing check too (${v.twice
            .map((t) => `${t}: ${redSince(log, t)}`)
            .join('; ')}), so not flaky`
        : '';
      // A bisect can't place a test that's green alone: in a batch, everyone lands alone.
      if (at && v.twice.length) throw new Stop(EXIT.red, `e2e ${twice} (${r.url})`);
      if (v.ours.length || redChecks.length) {
        const told = recheckTold(again);
        throw new Stop(
          EXIT.red,
          [
            redChecks.length ? `${checksRed}: ${r.url}` : '',
            v.ours.length ? `e2e red: ${v.ours.join('; ')} (${r.url}, again ${again.url})` : '',
            twice,
          ]
            .filter(Boolean)
            .join('; '),
          {
            checks: redChecks,
            tests: v.ours,
            again: told.again,
            mainGreen: told.main,
            urls: [r.url, again.url].filter(Boolean),
            ...unchecked,
          },
        );
      }
      if (v.mains.length)
        this.notes.push(`red on main too, not yours: ${v.mains.join('; ')} (${again.url})`);
      if (v.flaky.length)
        this.notes.push(
          `red in the first run, green again (flaky, runner load?): ${v.flaky.join('; ')} (${r.url}, again ${again.url})`,
        );
      this.done.push(
        `${e2eName} (${[v.mains.length ? "main's own reds" : '', v.flaky.length ? 'flaky reds green again' : ''].filter(Boolean).join(', ')})`,
      );
    } catch (err) {
      failed = true;
      throw err;
    } finally {
      train?.stop();
      // A check ahead that ended after our turn's look is no news for a later verify().
      this.aheadRed = null;
      // Green: we push `head` next (a merge train's follower waits for it on main).
      if (ticket && this.batch?.ticket !== ticket) {
        if (parked) await ticket.park();
        else await ticket.done(failed || this.joined || this.o.dry ? undefined : head);
        this.held = null;
      }
      // Parked inside a batch: its head checks our land/ ref.
      if (!(parked && ticket?.inBatch)) run('git', ['push', '-q', 'origin', '--delete', ref]);
      if (trainRef && trainRef !== ref) run('git', ['push', '-q', 'origin', '--delete', trainRef]);
    }
  }

  /** The merge train's follower for our ticket (land-train.ts, UWuoAdch). */
  train(ticket: LandTicket): Train {
    return new Train(ticket.context, {
      rows: () => ticket.rows(),
      stack: (base) => Promise.resolve(this.stackOn(base)),
      ours: () => (this.git.run('status', '--porcelain') ? null : this.git.commit('HEAD')!),
      check: (sha, base, signal) => this.checkAhead(sha, base, signal),
      main: () => {
        spawnSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: ROOT });
        return this.git.commit('origin/main')!;
      },
      isAncestor: (a, b) => this.git.isAncestor(a, b),
      frozen: () => releaseFreeze() !== null,
      inBatch: () => ticket.inBatch,
      now: Date.now,
      sleep: (ms) => sleep(ms),
      log: say,
    });
  }

  /**
   * A batch's stack (laylMXvU): our commits, then each member's (from its land/<sha12> ref), on
   * origin/main in a throwaway worktree. A member whose commits don't apply drops out; null when
   * ours don't.
   */
  async stack(members: Ticket[]): Promise<Stack | null> {
    step(`stack a batch: ours + ${members.map((m) => m.who).join(', ')}`);
    if (run('git', ['fetch', '-q', 'origin', 'main']) !== 0) return null;
    const ours = `${this.base}..${this.git.commit('HEAD')!}`;
    const base = this.git.commit('origin/main')!;
    const dir = mkdtempSync(join(tmpdir(), 'land-stack-'));
    rmSync(dir, { recursive: true, force: true });
    if (run('git', ['worktree', 'add', '-q', '--detach', dir, base]) !== 0) return null;
    try {
      const out: Ticket[] = [];
      const tried: { m: Ticket; range: string }[] = [];
      for (const m of members) {
        const sha = m.batch!;
        const fetched =
          run('git', ['fetch', '-q', 'origin', `refs/heads/land/${sha.slice(0, 12)}`]) === 0 &&
          this.git.commit(sha) === sha;
        let from = '';
        try {
          if (fetched) from = this.git.run('merge-base', sha, 'origin/main');
        } catch {
          from = '';
        }
        if (from && from !== sha) tried.push({ m, range: `${from}..${sha}` });
        else out.push(m);
      }
      // The commit after each pick: the prefixes a red batch bisects (BZMQnkB9).
      const s = pickStack(dir, [ours, ...tried.map((t) => t.range)], say);
      if (!s) return null;
      const taken = tried.filter((_, i) => s.took[i]).map((t) => t.m);
      out.push(...tried.filter((_, i) => !s.took[i]).map((t) => t.m));
      return { sha: s.prefixes.at(-1)!, base, prefixes: s.prefixes, in: taken, out };
    } finally {
      run('git', ['worktree', 'remove', '--force', dir]);
    }
  }

  /** One probe of a red batch's bisect (BZMQnkB9): `args` on `sha`, pushed as land/<sha12>. */
  async probe(sha: string, args: string[]): Promise<Remote> {
    const ref = this.pushRef(sha);
    try {
      return await this.remote(sha, ...args);
    } finally {
      run('git', ['push', '-q', 'origin', '--delete', ref]);
    }
  }

  /** The batch's stack on the runners in one dispatch: green, or red with its red parts. */
  async checkBatch(sha: string, members: Ticket[]): Promise<BatchCheck> {
    const base = this.git.run('merge-base', sha, 'origin/main');
    const map = this.o.e2e ? await this.coverageMap() : null;
    const sel = this.o.e2e ? affected(this.git, base, sha, map) : null;
    const pkgs = testedPackages(this.changed(`${base}...${sha}`), packages(this.root));
    const done = this.done.length;
    this.stackMembers = members;
    try {
      await this.verify(pkgs, sel, undefined, { rev: sha, base });
      this.done.splice(done, 0, `batch of ${members.length + 1}`);
      return { green: true };
    } catch (err) {
      if (!(err instanceof Stop) || err.code !== EXIT.red) throw err;
      // Not what lands: nobody should check on top of it.
      await this.held?.checking(null);
      this.done.length = done;
      say(`the batch is red: ${err.message}`);
      return { green: false, why: err.message, red: err.red ?? null };
    } finally {
      this.stackMembers = [];
    }
  }

  /** After main has the batch (or it failed later): tells the members, leaves the queue. */
  async endBatch(main: string | null, why = '') {
    const b = this.batch;
    if (!b) return;
    this.batch = undefined;
    if (main && b.members.length)
      await b.ticket.landed(
        b.members,
        main,
        `batch of ${b.members.length + 1} led by ${this.branch}: ${b.members.map((m) => m.who.replace(/ on \S+$/, '')).join(', ')}`,
      );
    else await b.ticket.dismiss(b.members, `the batch's head stopped: ${why}`);
    await b.ticket.done(main ?? undefined);
    this.held = null;
  }

  /** Whether our ticket would take an earlier run's place (land-queue.ts canRejoin). */
  async rejoining(): Promise<boolean> {
    try {
      const gitea = new Gitea(API(), forgeToken(), { retryFor: 60_000 });
      return await canRejoin(gitea, whoOf(this.branch));
    } catch {
      return false;
    }
  }

  /**
   * A ticket in the land queue (src/land-queue.ts), taken (verify's takeTurn waits for its turn).
   * null with --no-queue, or when Gitea can't be asked (the check would fail too).
   */
  async queue(head: string): Promise<LandTicket | null> {
    if (!this.o.queue) return null;
    const gitea = new Gitea(API(), forgeToken(), { retryFor: 5 * 60_000 });
    const t = new LandTicket(gitea, {
      sha: head,
      branch: this.branch,
      log: say,
      // Batches need the checks on the runners (a stack has no worktree here) and a real push.
      batch: !this.o.dry && (await this.remoteChecks()),
      // A fix for a red main or gate goes right behind the head, checked alone (aT1LO9WT).
      gate: this.o.gateFix,
      // Only tiny landings batch while MAX_BATCH is 1 (land-queue.ts TINY_PAIR).
      tiny: isTiny(this.git.run('diff', '--numstat', `${this.base}...${head}`)),
      // Bash's 2 h limit: park before it while our turn hasn't come (KdZwodY8).
      ...(this.o.parkAfter ? { parkAt: this.started + this.o.parkAfter * 60_000 } : {}),
    });
    try {
      await t.take();
    } catch (err) {
      say(
        `(land queue unavailable: ${err instanceof Error ? err.message : String(err)}; going on)`,
      );
      return null;
    }
    return t;
  }

  async freeze() {
    const frozen = releaseFreeze();
    if (this.o.gateFix || frozen === null) return;
    step('release freeze');
    const t0 = Date.now();
    say(`the release freeze is on (${frozen}); waiting for it to go`);
    while (releaseFreeze() !== null) {
      const waited = (Date.now() - t0) / 60_000;
      if (waited >= this.o.freezeWait)
        throw new Stop(
          EXIT.frozen,
          `the release freeze is still on after ${Math.round(waited)} min`,
        );
      if (Math.round(waited) % 10 === 0 && waited > 1)
        say(`still frozen after ${Math.round(waited)} min`);
      await sleep(60_000);
    }
    say(`the freeze is gone after ${Math.round((Date.now() - t0) / 60_000)} min`);
  }

  /**
   * Whether CI's check of the pushed commit carries over this landing's own (its `dev-check`
   * status: the runners ran check and unit green on this very commit; ehd0niD0). Then the landing
   * doesn't wait for CI: what's left (the image for dev.ensydo.com, selfhost) runs after, and a red
   * there gets a task from `ciRed` (main-red.ts), like a red e2e on main. Releases still wait for
   * CI green. Can't tell: false (it waits).
   */
  async carried(sha: string): Promise<boolean> {
    try {
      const gitea = new Gitea(API(), forgeToken(), { retryFor: 60_000 });
      return carries(await gitea.statuses(sha));
    } catch (err) {
      say(
        `(couldn't read ${sha.slice(0, 8)}'s statuses: ${err instanceof Error ? err.message : String(err)})`,
      );
      return false;
    }
  }

  /** Waits for CI on the pushed commit (up to 40 min). */
  async ci(sha: string): Promise<boolean> {
    step(`CI on ${sha.slice(0, 8)}`);
    const gitea = new Gitea(API(), forgeToken(), { retryFor: 5 * 60_000 });
    for (let t = 0; t <= 40 * 60; t += 30) {
      const st = await gitea.ci(sha);
      if (st === 'success') return true;
      if (st === 'failure') return false;
      if (t % 300 === 0) say(`CI ${st} (${t / 60} min)`);
      await sleep(30_000);
    }
    throw new Stop(
      EXIT.ciRed,
      `CI on ${sha.slice(0, 8)} isn't done after 40 min: ${forge().web}/actions`,
    );
  }
}

/** The LAND OK line's word on CI: waited for and green, or carried over (not waited for). */
export const ciNote = (ci: boolean, carried: boolean) =>
  !ci ? '' : carried ? ", CI's check carried over (image and selfhost run after)" : ', CI green';

/**
 * The commits a --gate-fix landing put on main get the status `land/gate-fix` (q3nP745l): the
 * auto-revert never reverts a gate fix (src/auto-revert-logic.ts). Never stops the land.
 */
async function markGateFix(l: Land, head: string) {
  try {
    const gitea = new Gitea(API(), forgeToken(), { retryFor: 60_000 });
    const shas = l.git.run('rev-list', `${l.base}..${head}`).split('\n').filter(Boolean);
    for (const sha of shas)
      await gitea.write('POST', `/statuses/${sha}`, {
        state: 'success',
        context: GATE_FIX,
        description: 'landed with dev/land --gate-fix: never auto-reverted',
        target_url: '',
      });
  } catch (err) {
    say(`(couldn't mark the gate fix: ${err instanceof Error ? err.message : String(err)})`);
  }
}

/**
 * e2e on main's newest commit: a red there gets its task now if it has none (src/main-red.ts), and
 * a note. Never stops the land.
 */
async function redOnMain(l: Land) {
  try {
    const gitea = new Gitea(API(), forgeToken(), { retryFor: 60_000 });
    // A red CI on main after an earlier landing that didn't wait for it (ehd0niD0).
    await ciRed(gitea, {
      dry: l.o.dry,
      log: (s) => {
        if (/^CI-RED (NEW|UPDATED|KNOWN)/.test(s))
          l.notes.push(
            `CI is red on main's newest finished push: ${s.replace(/^CI-RED \S+ (\(dry\) )?/, '')}`,
          );
      },
    }).catch((err: unknown) =>
      say(`(couldn't read CI on main: ${err instanceof Error ? err.message : String(err)})`),
    );
    let line = '';
    let revert = '';
    await mainRed(gitea, {
      dry: l.o.dry,
      log: (s) => {
        if (s.startsWith('MAIN-')) line = s;
        else if (/^AUTO-REVERT (STARTED|DRY)/.test(s)) revert = s;
      },
    });
    if (revert) l.notes.push(`main's red culprit: ${revert}`);
    if (/^MAIN-RED (NEW|UPDATED|KNOWN)/.test(line))
      l.notes.push(
        `e2e is red on main's newest tested commit: ${line.replace(/^MAIN-RED \S+ (\(dry\) )?/, '')}`,
      );
  } catch (err) {
    say(`(couldn't read e2e on main: ${err instanceof Error ? err.message : String(err)})`);
  }
}

/**
 * A batch led by an earlier landing put our commits on main (laylMXvU): the branch follows main
 * (a rebase drops the commits main has now), then main's CI, as after our own push.
 */
async function joined(l: Land): Promise<number> {
  const j = l.joined!;
  step(`landed in a batch: ${j.main.slice(0, 8)} on main`);
  run('git', ['fetch', '-q', 'origin', 'main']);
  if (run('git', ['rebase', '-q', 'origin/main']) !== 0) run('git', ['rebase', '--abort']);
  const left = l.git.commit('HEAD') ? l.git.count('origin/main..HEAD') : 0;
  if (left)
    l.notes.push(
      `${left} commit(s) of the branch aren't on main after the batch: look at \`git log origin/main..HEAD\``,
    );
  const carried = l.o.ci && (await l.carried(j.main));
  const green = l.o.ci && !carried ? await l.ci(j.main) : true;
  await redOnMain(l);
  for (const n of l.notes) say(`note: ${n}`);
  if (!green) {
    say(
      `\nLAND CI RED: ${j.main.slice(0, 8)} is on main (in a batch: ${j.note}), but its CI is red: fix it now`,
    );
    return EXIT.ciRed;
  }
  say(
    `\nLAND OK: ${j.main.slice(0, 8)} on main, in a batch (${j.note}; ${[...l.done, 'checked in the batch'].join(', ')}${ciNote(l.o.ci, carried)})`,
  );
  return EXIT.landed;
}

/**
 * A push that changes the website (src/site-pin.ts SITE_PATHS) puts it on ensydo.com without a
 * release (PcP4FokL): `ensydo-ship site <head>` from this checkout, detached, so the landing doesn't
 * wait for it (it waits for the push's Site deploy run, pins the site in ensydo-infra, waits for
 * that deploy: ~10 min). Its log: ~/.cache/land/site-<sha>.log, last line `SITE DEPLOYED …`.
 */
function startSiteDeploy(l: Land, head: string) {
  if (!touchesSite(l.changed(`${l.base}..${head}`))) return;
  // ensydo-ship's clones (its DIR, INFRA): a box without them can't pin.
  const clones = [
    process.env.DIR ?? '/workspace/ensydo',
    process.env.INFRA ?? '/workspace/ensydo-infra',
  ];
  const missing = clones.filter((c) => !existsSync(c));
  if (missing.length) {
    l.notes.push(
      `the site changed, but this box has no ${missing.join(', ')}: run \`ensydo-ship site ${head}\` where they are`,
    );
    return;
  }
  const log = join(homedir(), '.cache/land', `site-${head.slice(0, 8)}.log`);
  try {
    mkdirSync(dirname(log), { recursive: true });
    const out = openSync(log, 'a');
    spawn(process.execPath, [join(l.root, 'packages/release/src/ship.ts'), 'site', head], {
      cwd: homedir(),
      detached: true,
      stdio: ['ignore', out, out],
    }).unref();
    l.notes.push(
      `the site changed: ensydo-ship site ${head.slice(0, 8)} puts it on ensydo.com (${log}; a release hold stops it)`,
    );
  } catch (err) {
    l.notes.push(
      `the site changed, but its deploy didn't start (${err instanceof Error ? err.message : String(err)}): run \`ensydo-ship site ${head}\``,
    );
  }
}

/** The patch-id a branch's precheck last passed on (Land.rememberPrecheck, 2W61vqES). */
function precheckFile(branch: string): string {
  return join(homedir(), '.cache/land/prechecked', branch.replace(/[^\w.-]/g, '_'));
}

/** A branch's red log (land.ts readReds). */
function redFile(branch: string): string {
  return join(homedir(), '.cache/land/reds', `${branch.replace(/[^\w.-]/g, '_')}.json`);
}

export async function main(argv: string[]): Promise<number> {
  if (argv.includes('-h') || argv.includes('--help')) {
    say(
      readFileSync(new URL(import.meta.url), 'utf8')
        .split('*/')[0]!
        .replace(/^#!.*\n\/\*\*\n/, '')
        .replace(/^ \* ?/gm, ''),
    );
    return 0;
  }
  let l: Land | undefined;
  try {
    const o = parseLandArgs(argv);
    l = new Land(o);
    ROOT = l.root;
    l.ready();
    l.rebase();
    l.subjects();
    const map = o.e2e ? await l.coverageMap() : null;
    let sel = o.e2e ? affected(l.git, l.base, 'HEAD', map) : null;
    await l.verify(l.tested(), sel);
    if (l.joined) return await joined(l);
    for (let attempt = 1; ; attempt++) {
      await l.freeze();
      // main moved: rebase again, then run only what the new commits overlap with.
      const before = l.base;
      if (l.rebase()) {
        say(`main moved ${before.slice(0, 8)} → ${l.base.slice(0, 8)}`);
        l.subjects();
        const theirs = l.changed(`${before}..${l.base}`);
        const mine = l.changed('origin/main...HEAD');
        const all = packages(l.root);
        const shared = testedPackages(mine, all).filter((p) =>
          testedPackages(theirs, all).some((q) => q.name === p.name),
        );
        if (sel) {
          const now = affected(l.git, l.base, 'HEAD', map ?? null);
          const both = overlap(now, affected(l.git, before, l.base, map ?? null));
          await l.verify(shared, both.length ? now : null, both[0] === '*' ? undefined : both);
          sel = now;
        } else await l.verify(shared, null);
        if (l.joined) return await joined(l);
      }
      const head = l.git.commit('HEAD')!;
      if (o.dry) {
        say(`\nLAND DRY: would push ${head.slice(0, 8)} to main (${l.done.join(', ')})`);
        return EXIT.landed;
      }
      if (!o.gateFix && releaseFreeze() !== null) continue;
      step(`push ${head.slice(0, 8)} to main`);
      if (run('git', ['push', 'origin', 'HEAD:refs/heads/main']) === 0) break;
      if (attempt >= 5)
        throw new Stop(
          EXIT.push,
          'main moved 5 times while landing (or the push is refused): try again later',
        );
    }
    const head = l.git.commit('HEAD')!;
    startSiteDeploy(l, head);
    if (o.gateFix) await markGateFix(l, head);
    const batch = l.batch?.members.map((m) => m.who);
    await l.endBatch(head);
    if (batch?.length) l.notes.push(`landed as a batch with ${batch.join(', ')}`);
    const carried = o.ci && (await l.carried(head));
    const green = o.ci && !carried ? await l.ci(head) : true;
    await redOnMain(l);
    for (const n of l.notes) say(`note: ${n}`);
    if (!green) {
      say(`\nLAND CI RED: ${head.slice(0, 8)} is on main, but its CI is red: fix it now`);
      return EXIT.ciRed;
    }
    say(`\nLAND OK: ${head.slice(0, 8)} on main (${l.done.join(', ')}${ciNote(o.ci, carried)})`);
    return EXIT.landed;
  } catch (err) {
    await l?.endBatch(null, err instanceof Error ? err.message : String(err));
    if (!(err instanceof Stop)) throw err;
    const name = Object.entries(EXIT).find(([, v]) => v === err.code)?.[0] ?? 'error';
    for (const n of l?.notes ?? []) say(`note: ${n}`);
    // WAITING's line is exactly the instruction: a session acts on it.
    const passed = l?.done.length && err.code !== EXIT.waiting;
    if (l?.done.length && !passed) say(`note: passed before parking: ${l.done.join(', ')}`);
    say(
      `\nLAND ${name.toUpperCase()}: ${err.message}${passed ? ` (passed: ${l!.done.join(', ')})` : ''}`,
    );
    return err.code;
  }
}

if (import.meta.main) main(process.argv.slice(2)).then((code) => process.exit(code));
