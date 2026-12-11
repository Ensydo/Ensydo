#!/usr/bin/env node
/**
 * The auto-revert (q3nP745l): when e2e on main names the commit that
 * turned it red for certain, revert that commit through dev/land instead of waiting for a fix
 * forward, and hand its task back to Todo. src/main-red.ts calls `autoRevert` (on a dev box only:
 * the runners can't write the Agents list) after it filed or updated the main-red task; the rules are
 * in src/auto-revert-logic.ts `decide` (certain culprit, never a gate fix, never twice in a row for
 * a task without a person in between). ENSYDO_AUTO_REVERT=off turns it off.
 *
 * Starting it: a worktree of origin/main (DIR's repo, /workspace/ensydo), `git revert` of the
 * culprit with a `revert:` subject naming the tasks, the commit status `auto-revert` pending on the
 * culprit (both boxes see it: one revert per culprit), a comment on the main-red task, then this
 * file's `land` in the background (nohup, ~/ensydo-revert-logs/<culprit>.log):
 *
 *   node packages/release/src/auto-revert.ts land <state.json>
 *     installs the worktree, runs `dev/land --gate-fix` (again after LAND WAITING or a busy main,
 *     up to 6 times), then: landed → status success, each task reopened, moved to the top of Todo
 *     and told why (auto-revert-logic.ts taskComment), the main-red task told; not landed → status
 *     failure (no second try without a person) and the main-red task told, the worktree kept.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  decide,
  message,
  STATUS,
  taskComment,
  type Decision,
  type TaskInfo,
} from './auto-revert-logic.ts';
import { Gitea } from './gitea.ts';
import { certain, taskCodes, type Verdict } from './main-e2e-logic.ts';
import { forgeToken } from './forge.ts';

export interface RevertOpts {
  dry?: boolean;
  log?: (line: string) => void;
  /** The `ensydo` CLI; returns its stdout. */
  ensydo?: (args: string[]) => string;
  /** The repo the revert is made in (a checkout of chrschorn/ensydo: fetched, never checked out). */
  dir?: string;
  /** Where its worktree goes (default /workspace/ensydo-revert-<culprit>). */
  worktree?: string;
  /** Starts the landing in the background (tests: a fake). */
  start?: (state: string, log: string) => void;
  /** Where the state and the landing's log go (default ~/ensydo-revert-logs). */
  logs?: string;
  env?: Record<string, string | undefined>;
  now?: Date;
}

/** What the background landing needs (written by `autoRevert`, read by `land`). */
export interface State {
  verdict: Verdict;
  decision: Extract<Decision, { revert: true }>;
  mainRed: string;
  dir: string;
  worktree: string;
  /** The worktree's branch (deleted once the revert is on main). */
  branch?: string;
  /** The background landing's process, while it runs (written by `land`'s main). */
  pid?: number;
  web: string;
  api: string;
}

const short = (s: string) => s.slice(0, 8);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
const HOST = () => process.env.AGENTBOX_PEER_NAME || 'hub';

const cli = (args: string[]) =>
  execFileSync('ensydo', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'safe.directory=*', ...args], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

/** The main-red task's own comments start with this, so it says each thing once. */
const about = (culprit: string) => `Auto-revert of ${short(culprit)}`;

/**
 * After main-red.ts filed or updated the main-red task `mainRed` (`seen`: its text and comments so
 * far): revert the culprit if `decide` says so. Prints and returns one line, `AUTO-REVERT STARTED |
 * NO | DRY …`. Never throws (main-red.ts must still say its line).
 */
export async function autoRevert(
  gitea: Gitea,
  v: Verdict,
  mainRed: string,
  seen: string,
  o: RevertOpts = {},
): Promise<string> {
  const log = o.log ?? ((l: string) => console.log(l));
  const say = (l: string) => (log(l), l);
  // Most reds stop here, before anything is read.
  const c = certain(v);
  if (!c.ok) return say(`AUTO-REVERT NO: the culprit isn't certain: ${c.why}`);
  const ensydo = o.ensydo ?? cli;
  const env = o.env ?? process.env;
  const dir = o.dir ?? env.DIR ?? '/workspace/ensydo';
  const note = (text: string) => {
    if (seen.includes(about(c.culprit))) return;
    if (o.dry) return log(`DRY: would comment on ${mainRed}: ${text}`);
    try {
      ensydo(['comment', mainRed, text]);
    } catch (err) {
      log(`couldn't comment on ${mainRed}: ${String(err)}`);
    }
  };
  const logs = o.logs ?? join(homedir(), 'ensydo-revert-logs');
  const state = join(logs, `${short(c.culprit)}.json`);
  try {
    git(dir, 'fetch', '-q', 'origin', 'main');
    const [subject = '', ...rest] = git(dir, 'log', '-1', '--format=%s%n%b', c.culprit).split('\n');
    const body = rest.join('\n');
    const onMain =
      spawnSync('git', ['-C', dir, 'merge-base', '--is-ancestor', c.culprit, 'origin/main'])
        .status === 0;
    const since = onMain
      ? git(dir, 'log', '--format=%H%x1f%s%x1f%b%x1e', `${c.culprit}..origin/main`)
          .split('\x1e')
          .map((r) => r.trim())
          .filter(Boolean)
          .map((r) => {
            const [sha = '', s = '', b = ''] = r.split('\x1f');
            return { sha, subject: s, body: b };
          })
      : [];
    const tasks: TaskInfo[] = [];
    for (const code of taskCodes(subject)) {
      try {
        tasks.push(JSON.parse(ensydo(['show', code, '--json'])) as TaskInfo);
      } catch {
        // not a task the CLI sees: left out
      }
    }
    const files = git(
      dir,
      'diff-tree',
      '--no-commit-id',
      '--name-only',
      '-r',
      `${c.culprit}^`,
      c.culprit,
    )
      .split('\n')
      .filter(Boolean);
    // A landing of it still running on this box (its pid in the state file), however old.
    const pid = existsSync(state) ? (JSON.parse(readFileSync(state, 'utf8')) as State).pid : 0;
    if (pid && alive(pid)) return say(`AUTO-REVERT NO: its landing runs on this box (pid ${pid})`);
    const me = /user ID:\s*(\S+)/.exec(ensydo(['whoami']))?.[1] ?? '';
    const d = decide(v, {
      off: env.ENSYDO_AUTO_REVERT === 'off',
      mainRed,
      subject,
      body,
      files,
      statuses: await gitea.statuses(c.culprit),
      onMain,
      since,
      tasks,
      me,
      now: o.now ?? new Date(),
    });
    if (!d.revert) {
      note(`${about(c.culprit)}: not done, ${d.why}. Fix it forward.`);
      return say(`AUTO-REVERT NO: ${d.why}`);
    }
    const msg = message(v, d, subject, mainRed);
    if (o.dry)
      return say(`AUTO-REVERT DRY: would revert ${short(d.culprit)} as "${msg.split('\n')[0]}"`);

    // Claim it where both boxes see it, then check no other run claimed it after us.
    const id = `${HOST()}-${process.pid}-${Date.now().toString(36)}`;
    await setStatus(gitea, d.culprit, 'pending', `claimed by ${id}`);
    const now = (await gitea.statuses(d.culprit)).find((x) => x.context === STATUS);
    if (!now?.description.includes(id))
      return say(`AUTO-REVERT NO: another run claimed it (${now?.description ?? '?'})`);
    const tag = `${short(d.culprit)}-${Date.now().toString(36)}`;
    const wt = o.worktree ?? `/workspace/ensydo-revert-${tag}`;
    const branch = `auto-revert-${tag}`;
    git(dir, 'worktree', 'add', '-q', '-b', branch, wt, 'origin/main');
    try {
      git(wt, 'revert', '--no-commit', d.culprit);
    } catch (err) {
      spawnSync('git', ['-C', wt, 'revert', '--abort']);
      git(dir, 'worktree', 'remove', '--force', wt);
      spawnSync('git', ['-C', dir, 'branch', '-D', branch]);
      const why = `it doesn't revert cleanly on main (${err instanceof Error ? err.message.split('\n')[0] : err})`;
      await setStatus(gitea, d.culprit, 'failure', `didn't revert: ${why}`);
      note(`${about(d.culprit)}: not done, ${why}. Fix it forward.`);
      return say(`AUTO-REVERT NO: ${why}`);
    }
    mkdirSync(logs, { recursive: true });
    // Outside the worktree: dev/land wants it clean.
    const msgFile = join(logs, `${short(d.culprit)}.msg`);
    writeFileSync(msgFile, `${msg}\n`);
    // No hooks: the worktree has no node_modules yet; the subject is conventional (message()).
    git(wt, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-F', msgFile);
    const revert = git(wt, 'rev-parse', 'HEAD');
    const landLog = join(logs, `${short(d.culprit)}.log`);
    const s: State = {
      verdict: v,
      decision: d,
      mainRed,
      dir,
      worktree: wt,
      branch,
      web: gitea.web,
      api: gitea.api,
    };
    writeFileSync(state, JSON.stringify(s, null, 2));
    await setStatus(
      gitea,
      d.culprit,
      'pending',
      `landing ${short(revert)} from ${HOST()} (${id}, ${landLog})`,
    );
    (o.start ?? startLand)(state, landLog);
    note(
      `${about(d.culprit)}: landing the revert ${short(revert)} with \`dev/land --gate-fix\` from the ${HOST()} box (log \`${landLog}\`, worktree \`${wt}\`). Its task${d.codes.length > 1 ? 's go' : ' goes'} back to Todo once it's on main: ${d.codes.join(', ')}.`,
    );
    return say(`AUTO-REVERT STARTED ${short(d.culprit)} → ${short(revert)}, log ${landLog}`);
  } catch (err) {
    return say(
      `AUTO-REVERT NO: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
    );
  }
}

async function setStatus(gitea: Gitea, sha: string, state: string, description: string) {
  await gitea.write('POST', `/statuses/${sha}`, {
    state,
    context: STATUS,
    description: description.slice(0, 250),
    target_url: '',
  });
}

/** This file's `land <state>`, detached: it outlives the dev/land or ensydo-ship that started it. */
function startLand(state: string, logFile: string) {
  const out = openSync(logFile, 'a');
  const c = spawn(process.execPath, [new URL(import.meta.url).pathname, 'land', state], {
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, AGENTBOX_KEEP: '1' },
  });
  c.unref();
}

/** dev/land's exits after which it's started again (LAND WAITING, e2e couldn't run, main moved, the freeze). */
const AGAIN = new Set([3, 4, 6, 7]);

export interface LandDeps {
  /** Runs a command in the worktree, its output to the log; its exit and last line. */
  run: (
    cmd: string,
    args: string[],
    env?: Record<string, string>,
  ) => Promise<{ code: number; last: string }>;
  git: (...args: string[]) => string;
  ensydo: (args: string[]) => string;
  gitea: Pick<Gitea, 'write'>;
  log: (line: string) => void;
}

/** The background half: install, dev/land, then the tasks. Returns the exit code. */
export async function land(s: State, x: LandDeps): Promise<number> {
  const { verdict: v, decision: d, mainRed } = s;
  const comment = (code: string, text: string) => {
    try {
      x.ensydo(['comment', code, text]);
    } catch (err) {
      x.log(`couldn't comment on ${code}: ${String(err)}`);
    }
  };
  const failed = async (why: string) => {
    x.log(`AUTO-REVERT FAILED: ${why}`);
    await setStatus(x.gitea as Gitea, d.culprit, 'failure', `didn't land: ${why}`);
    comment(
      mainRed,
      `${about(d.culprit)}: the revert didn't land (${why}). Worktree \`${s.worktree}\` is kept. No second try without a person: fix it forward, or land the revert by hand.`,
    );
    return 1;
  };
  const install = await x.run('pnpm', ['i', '--frozen-lockfile']);
  if (install.code !== 0) return failed(`pnpm i: exit ${install.code}`);
  for (const [cmd, args] of [
    ['pnpm', ['--dir', 'apps/web', 'i18n']],
    ['pnpm', ['--dir', 'apps/web', 'exec', 'svelte-kit', 'sync']],
  ] as const) {
    const r = await x.run(cmd, [...args]);
    if (r.code !== 0) return failed(`${args.join(' ')}: exit ${r.code}`);
  }
  let r = { code: 1, last: '' };
  let reds = 0;
  for (let n = 1; n <= 6; n++) {
    // Fresh each try: a landing that waits for hours isn't taken for a dead one (STALE_MS).
    await setStatus(x.gitea as Gitea, d.culprit, 'pending', `landing, dev/land try ${n}`);
    r = await x.run('dev/land', ['--gate-fix'], { NODE_OPTIONS: '--max-old-space-size=4096' });
    x.log(`dev/land try ${n}: exit ${r.code}: ${r.last}`);
    // A red check once may be load or another landing's: one more try, then it's a person's.
    if (r.code === 1 && ++reds < 2) continue;
    if (!AGAIN.has(r.code)) break;
  }
  if (!/^LAND (OK|CI RED)/.test(r.last)) return failed(r.last || `dev/land exit ${r.code}`);
  x.git('fetch', '-q', 'origin', 'main');
  const revert = x.git(
    'log',
    '-1',
    '--format=%H',
    '--fixed-strings',
    `--grep=This reverts commit ${d.culprit}`,
    'origin/main',
  );
  if (!revert)
    return failed(`${r.last}, but no commit on origin/main says it reverts ${short(d.culprit)}`);
  await setStatus(x.gitea as Gitea, d.culprit, 'success', `reverted by ${short(revert)}`);
  for (const code of d.codes) {
    try {
      const t = JSON.parse(x.ensydo(['show', code, '--json'])) as {
        done?: boolean;
        wontdo?: boolean;
      };
      if (t.done || t.wontdo) x.ensydo(['reopen', code]);
      x.ensydo(['edit', code, '--section', 'Todo', '--top']);
    } catch (err) {
      x.log(`couldn't move ${code} back to Todo: ${String(err)}`);
    }
    comment(code, taskComment(v, d, revert, mainRed, s.web));
  }
  comment(
    mainRed,
    `${about(d.culprit)}: the revert [${short(revert)}](${s.web}/commit/${revert}) is on main (${r.last}). ${d.codes.join(', ')} went back to Todo. Done once e2e on main is green on a commit with the revert.`,
  );
  try {
    x.git('worktree', 'remove', '--force', s.worktree);
    if (s.branch) x.git('branch', '-D', s.branch);
  } catch {
    // kept: nothing lost
  }
  x.log(`AUTO-REVERT LANDED ${short(d.culprit)} → ${short(revert)}`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] !== 'land' || !argv[1]) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
    return 2;
  }
  const s = JSON.parse(readFileSync(argv[1], 'utf8')) as State;
  // The next main-red on this box sees it running (autoRevert reads the pid).
  writeFileSync(argv[1], JSON.stringify({ ...s, pid: process.pid }, null, 2));
  const gitea = new Gitea(s.api, forgeToken(), { retryFor: 600_000 });
  const log = (l: string) => console.log(`${new Date().toISOString()} ${l}`);
  return land(s, {
    log,
    gitea,
    ensydo: cli,
    git: (...a) => git(s.dir, ...a),
    run: (cmd, args, extra) =>
      new Promise((resolve) => {
        log(`$ ${cmd} ${args.join(' ')}`);
        const p = spawn(cmd, args, {
          cwd: s.worktree,
          stdio: ['ignore', 'pipe', 'inherit'],
          env: { ...process.env, ...extra },
        });
        let tail = '';
        p.stdout.on('data', (b: Buffer) => {
          process.stdout.write(b);
          tail = (tail + b.toString()).slice(-4000);
        });
        const last = () => tail.trimEnd().split('\n').at(-1) ?? '';
        p.once('error', () => resolve({ code: 1, last: last() }));
        p.once('close', (code) => resolve({ code: code ?? 1, last: last() }));
      }),
  });
}

if (import.meta.main)
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
