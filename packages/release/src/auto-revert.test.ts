import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decide,
  GATE_FIX,
  lastRevert,
  MARK,
  message,
  STALE_MS,
  STATUS,
  taskComment,
  type Facts,
} from './auto-revert-logic.ts';
import { autoRevert, land, type LandDeps, type State } from './auto-revert.ts';
import { allowed } from './conventional.ts';
import type { Gitea } from './gitea.ts';
import { certain, RESULT, taskCodes, type Probe, type Verdict } from './main-e2e-logic.ts';
import { mainRed } from './main-red.ts';

const sha = (n: number) => n.toString(16).padStart(8, '0').padEnd(40, 'a');
const HABITS = 'e2e/habits.spec.ts › habits: create, check off (once and counted), streaks';
const ME = 'agent-id';
const NOW = new Date('2026-11-19T12:00:00Z');

/** A break below the tip: green on 7 (8's parent), red on 8 twice, red on the tip 9. */
const verdict = (over: Partial<Verdict> = {}): Verdict => ({
  kind: 'break',
  why: '',
  branch: 'main',
  sha: sha(9),
  run: 'https://gitea.test/o/r/actions/runs/4900',
  tests: [HABITS],
  errors: { [HABITS]: 'Error: expect(locator).toBeVisible() failed' },
  flaky: [],
  green: sha(5),
  from: sha(7),
  to: sha(8),
  parent: sha(7),
  commits: [{ sha: sha(8), subject: 'fix(web): habits keep their streak (abCD1234)' }],
  probes: [
    { sha: sha(9), red: true, tests: [HABITS] },
    { sha: sha(5), red: false, tests: [] },
    { sha: sha(7), red: false, tests: [] },
    { sha: sha(8), red: true, tests: [HABITS] },
    { sha: sha(8), red: true, tests: [HABITS] },
  ] as Probe[],
  ...over,
});

describe('certain', () => {
  it('names the culprit and its parent for a break red twice on it and green on its parent', () => {
    expect(certain(verdict())).toEqual({ ok: true, culprit: sha(8), parent: sha(7) });
  });

  it('counts the suite (full run + alone) as one red when the culprit is the tip', () => {
    const v = verdict({
      to: sha(9),
      from: sha(8),
      parent: sha(8),
      commits: [{ sha: sha(9), subject: 'x' }],
      probes: [
        { sha: sha(9), red: true, tests: [HABITS] },
        { sha: sha(8), red: false, tests: [] },
      ],
    });
    expect(certain(v)).toMatchObject({ ok: true, culprit: sha(9) });
  });

  it.each<[string, Partial<Verdict>, RegExp]>([
    ['a flake', { kind: 'flaky' }, /flaky, not a break/],
    ['red on the last green too', { kind: 'old' }, /old/],
    ['a bisect that stopped', { kind: 'unfinished' }, /unfinished/],
    [
      'several commits',
      {
        commits: [
          { sha: sha(7), subject: 'a' },
          { sha: sha(8), subject: 'b' },
        ],
      },
      /2 commits/,
    ],
    ['no parent known (an older result)', { parent: undefined }, /isn't .*parent/],
    ['the green one is not its parent', { parent: sha(6) }, /isn't .*parent/],
    [
      'red only once on it (the confirming try missing)',
      { probes: verdict().probes.slice(0, 4) },
      /red once, not twice/,
    ],
    [
      'green on the confirming try',
      { probes: [...verdict().probes.slice(0, 4), { sha: sha(8), red: false, tests: [] }] },
      /green on one try/,
    ],
    [
      'its parent only "couldn\'t tell"',
      {
        probes: verdict().probes.map((p) => (p.sha === sha(7) ? { ...p, red: null } : p)),
      },
      /wasn't tried green/,
    ],
    [
      'its parent red on one try',
      { probes: [...verdict().probes, { sha: sha(7), red: true, tests: [HABITS] }] },
      /was red on one try/,
    ],
    ['no red tests', { tests: [] }, /no red tests/],
  ])('is not certain for %s', (_, over, why) => {
    const c = certain(verdict(over));
    expect(c.ok).toBe(false);
    expect(!c.ok && c.why).toMatch(why);
  });
});

const facts = (over: Partial<Facts> = {}): Facts => ({
  mainRed: 'REDtask1',
  subject: 'fix(web): habits keep their streak (abCD1234)',
  body: '',
  statuses: [],
  onMain: true,
  since: [],
  tasks: [{ code: 'abCD1234', title: 'Habits keep their streak', comments: [] }],
  me: ME,
  now: NOW,
  ...over,
});

describe('decide', () => {
  it('reverts a certain culprit that names its task', () => {
    expect(decide(verdict(), facts())).toEqual({
      revert: true,
      culprit: sha(8),
      parent: sha(7),
      codes: ['abCD1234'],
    });
  });

  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  it.each<[string, Partial<Facts>, RegExp, Partial<Verdict>?]>([
    ['the switch is off', { off: true }, /is off/],
    ['the culprit is not certain', {}, /isn't certain/, { kind: 'flaky' }],
    ['it was reverted already', { statuses: [{ context: STATUS, status: 'success' }] }, /already/],
    [
      'an earlier auto-revert failed (no second try without a person)',
      { statuses: [{ context: STATUS, status: 'failure', description: "didn't land: red" }] },
      /a person looks/,
    ],
    [
      'one is landing (from either box)',
      { statuses: [{ context: STATUS, status: 'pending', created_at: ago(60_000) }] },
      /is landing/,
    ],
    ['it is not on main', { onMain: false }, /isn't on main/],
    [
      'main has its revert already',
      { since: [{ sha: sha(10), subject: 'Revert "x"', body: `This reverts commit ${sha(8)}.` }] },
      /may fix it already/,
    ],
    [
      'main has a fix for the main-red task',
      { since: [{ sha: sha(10), subject: 'fix(web): streaks again (REDtask1)', body: '' }] },
      /may fix it already/,
    ],
    ['it is a revert itself', { subject: 'revert: feat(web): x (abCD1234)' }, /a revert itself/],
    ['git made the revert', { subject: 'Revert "feat(web): x"' }, /a revert itself/],
    [
      'dev/land --gate-fix landed it',
      { statuses: [{ context: GATE_FIX, status: 'success' }] },
      /gate fix \(dev\/land/,
    ],
    ['it says it is a gate fix', { body: 'The gate fix for run 7000.' }, /says it's a gate fix/],
    [
      'its task is a main-red task',
      {
        subject: 'fix(e2e): streak flake (REDold12)',
        tasks: [{ code: 'REDold12', title: 'e2e red on main: habits since 1234abcd' }],
      },
      /fixes the main-red task REDold12/,
    ],
    ['it names no task', { subject: 'fix(web): habits keep their streak' }, /names no task/],
    ['its task is not in the list', { tasks: [] }, /names no task/],
    [
      'its task was auto-reverted before and no person spoke since',
      {
        tasks: [
          {
            code: 'abCD1234',
            title: 't',
            comments: [
              { author: 'user', createdAt: '2026-11-18T09:00:00Z', body: 'please' },
              { author: ME, createdAt: '2026-11-18T10:00:00Z', body: `**${MARK}** (q3nP745l): …` },
              { author: ME, createdAt: '2026-11-18T11:00:00Z', body: 'LAND OK again' },
            ],
          },
        ],
      },
      /auto-reverted on 2026-11-18 already/,
    ],
  ])('does not revert when %s', (_, over, why, v = {}) => {
    const d = decide(verdict(v), facts(over));
    expect(d.revert).toBe(false);
    expect(!d.revert && d.why).toMatch(why);
  });

  it('starts again after a landing that went quiet for hours (the PC switched off)', () => {
    const f = facts({
      statuses: [{ context: STATUS, status: 'pending', created_at: ago(STALE_MS + 60_000) }],
    });
    expect(decide(verdict(), f).revert).toBe(true);
  });

  it('reverts the same task again once a person commented after the last auto-revert', () => {
    const t = {
      code: 'abCD1234',
      title: 't',
      comments: [
        { author: ME, createdAt: '2026-11-18T10:00:00Z', body: `**${MARK}** (q3nP745l): …` },
        { author: 'user', createdAt: '2026-11-18T12:00:00Z', body: 'try again' },
      ],
    };
    expect(decide(verdict(), facts({ tasks: [t] })).revert).toBe(true);
  });
});

describe('lastRevert', () => {
  it('reads the comments in time order', () => {
    const t = {
      code: 'abCD1234',
      title: 't',
      comments: [
        { author: 'user', createdAt: '2026-11-18T12:00:00Z' },
        { author: ME, createdAt: '2026-11-18T10:00:00Z', body: `**${MARK}** …` },
      ],
    };
    expect(lastRevert(t, ME)).toBeNull();
    expect(lastRevert({ ...t, comments: t.comments.slice(1) }, ME)).toBe('2026-11-18T10:00:00Z');
    expect(lastRevert({ code: 'x', title: 't' }, ME)).toBeNull();
  });
});

describe('the words', () => {
  const d = { culprit: sha(8), parent: sha(7), codes: ['abCD1234'] };
  it('makes a conventional revert subject that names the tasks, and git\'s "This reverts" line', () => {
    const m = message(verdict(), d, 'fix(web): habits keep their streak (abCD1234)', 'REDtask1');
    const [subject] = m.split('\n');
    expect(subject).toBe('revert: fix(web): habits keep their streak (abCD1234, REDtask1)');
    expect(allowed(subject!)).toBe(true);
    expect(taskCodes(subject!)).toEqual(['abCD1234', 'REDtask1']);
    expect(m).toContain(`This reverts commit ${sha(8)}.`);
    expect(m).toContain(`- ${HABITS}`);
  });

  it('keeps a long subject short, the codes whole', () => {
    const m = message(verdict(), d, `feat(web): ${'x'.repeat(200)} (abCD1234)`, 'REDtask1');
    const subject = m.split('\n')[0]!;
    expect(subject.length).toBeLessThanOrEqual(140);
    expect(subject.endsWith('… (abCD1234, REDtask1)')).toBe(true);
    expect(allowed(subject)).toBe(true);
  });

  it('starts the task comment with the mark the next round looks for', () => {
    const c = taskComment(verdict(), d, sha(11), 'REDtask1', 'https://gitea.test/o/r');
    expect(
      lastRevert(
        { code: 'x', title: 't', comments: [{ author: ME, createdAt: 'a', body: c }] },
        ME,
      ),
    ).toBe('a');
    expect(c).toContain('https://app.ensydo.com/t/REDtask1');
    expect(c).toContain(HABITS);
  });
});

/** A clone of a bare origin with main: base, 7 (parent), 8 (culprit), 9 (tip). */
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'auto-revert-'));
  const g = (cwd: string, ...a: string[]) =>
    execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  g(root, 'clone', '-q', join(root, 'origin.git'), 'dev');
  const dev = join(root, 'dev');
  g(dev, 'config', 'user.email', 't@t');
  g(dev, 'config', 'user.name', 't');
  const commit = (file: string, text: string, subject: string) => {
    writeFileSync(join(dev, file), text);
    g(dev, 'add', file);
    g(dev, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', subject);
    return g(dev, 'rev-parse', 'HEAD');
  };
  commit('a.txt', 'one\n', 'chore: base');
  const parent = commit('b.txt', 'b\n', 'feat(web): b (xyZW5678)');
  const culprit = commit('a.txt', 'two\n', 'fix(web): habits keep their streak (abCD1234)');
  const tip = commit('c.txt', 'c\n', 'docs: c');
  g(dev, 'push', '-q', 'origin', 'main');
  g(root, 'clone', '-q', join(root, 'origin.git'), 'ship');
  const ship = join(root, 'ship');
  g(ship, 'config', 'user.email', 't@t');
  g(ship, 'config', 'user.name', 't');
  return { root, dev, ship, parent, culprit, tip, g, commit };
}

/** Gitea's statuses as the combined status shows them (the newest per context); `racer` writes one after each of ours. */
function fakeGitea(
  statuses: Record<string, { context: string; status: string; description?: string }[]> = {},
  racer?: string,
) {
  const writes: { path: string; data: Record<string, string> }[] = [];
  const set = (s: string, context: string, status: string, description: string) => {
    statuses[s] = [
      ...(statuses[s] ?? []).filter((x) => x.context !== context),
      { context, status, description },
    ];
  };
  return {
    writes,
    gitea: {
      web: 'https://gitea.test/o/r',
      api: 'https://gitea.test/api/v1/repos/o/r',
      async statuses(s: string) {
        return statuses[s] ?? [];
      },
      async write(_m: string, path: string, data: Record<string, string>) {
        writes.push({ path, data });
        const s = path.replace('/statuses/', '');
        set(s, data.context!, data.state!, data.description!);
        if (racer) set(s, data.context!, 'pending', racer);
        return {};
      },
    } as unknown as Gitea & { writes: never },
  };
}

function fakeEnsydo(tasks: Record<string, object>) {
  const calls: string[][] = [];
  const fn = (args: string[]) => {
    calls.push(args);
    if (args[0] === 'whoami') return `Claude\nuser ID:     ${ME}\n`;
    if (args[0] === 'show') {
      const t = tasks[args[1]!];
      if (!t) throw new Error('no such task');
      return JSON.stringify(t);
    }
    return '';
  };
  return { fn, calls };
}

describe('autoRevert', () => {
  let r: ReturnType<typeof repo> | null = null;
  afterEach(() => {
    if (r) rmSync(r.root, { recursive: true, force: true });
    r = null;
  });
  const forRepo = (x: ReturnType<typeof repo>, over: Partial<Verdict> = {}) =>
    verdict({
      sha: x.tip,
      to: x.culprit,
      from: x.parent,
      parent: x.parent,
      commits: [{ sha: x.culprit, subject: 'fix(web): habits keep their streak (abCD1234)' }],
      probes: [
        { sha: x.tip, red: true, tests: [HABITS] },
        { sha: x.parent, red: false, tests: [] },
        { sha: x.culprit, red: true, tests: [HABITS] },
        { sha: x.culprit, red: true, tests: [HABITS] },
      ],
      ...over,
    });

  it('commits the revert on main in its own worktree, marks the culprit, tells the main-red task and starts the landing', async () => {
    r = repo();
    const { gitea, writes } = fakeGitea();
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const started: string[] = [];
    const wt = join(r.root, 'wt');
    const line = await autoRevert(gitea, forRepo(r), 'REDtask1', '', {
      ensydo: e.fn,
      dir: r.ship,
      worktree: wt,
      logs: join(r.root, 'logs'),
      env: {},
      now: NOW,
      log: () => {},
      start: (state) => started.push(state),
    });
    expect(line).toMatch(/^AUTO-REVERT STARTED /);
    expect(r.g(wt, 'status', '--porcelain')).toBe('');
    expect(r.g(wt, 'log', '-1', '--format=%s')).toBe(
      'revert: fix(web): habits keep their streak (abCD1234, REDtask1)',
    );
    expect(r.g(wt, 'rev-parse', 'HEAD~1')).toBe(r.tip);
    expect(readFileSync(join(wt, 'a.txt'), 'utf8')).toBe('one\n');
    expect(writes.map((w) => [w.path, w.data.context, w.data.state])).toEqual([
      [`/statuses/${r.culprit}`, STATUS, 'pending'],
      [`/statuses/${r.culprit}`, STATUS, 'pending'],
    ]);
    expect(writes[0]!.data.description).toMatch(/^claimed by /);
    expect(r.g(r.ship, 'branch', '--list', 'auto-revert-*')).toContain(r.culprit.slice(0, 8));
    const comment = e.calls.find((c) => c[0] === 'comment')!;
    expect(comment[1]).toBe('REDtask1');
    expect(comment[2]).toMatch(new RegExp(`^Auto-revert of ${r.culprit.slice(0, 8)}: landing`));
    const state = JSON.parse(readFileSync(started[0]!, 'utf8')) as State;
    expect(state).toMatchObject({
      mainRed: 'REDtask1',
      worktree: wt,
      decision: { codes: ['abCD1234'] },
    });
  });

  it("says why on the main-red task once, and doesn't revert, when it may not", async () => {
    r = repo();
    const { gitea, writes } = fakeGitea({ [r.parent]: [] });
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const o = {
      ensydo: e.fn,
      dir: r.ship,
      env: { ENSYDO_AUTO_REVERT: 'off' },
      log: () => {},
      start: () => {
        throw new Error('must not start');
      },
    };
    expect(await autoRevert(gitea, forRepo(r), 'REDtask1', '', o)).toMatch(
      /^AUTO-REVERT NO: auto-revert is off/,
    );
    const said = e.calls.filter((c) => c[0] === 'comment');
    expect(said).toHaveLength(1);
    expect(said[0]![2]).toMatch(/^Auto-revert of \w{8}: not done, auto-revert is off/);
    await autoRevert(gitea, forRepo(r), 'REDtask1', said[0]![2]!, o);
    expect(e.calls.filter((c) => c[0] === 'comment')).toHaveLength(1);
    expect(writes).toEqual([]);
  });

  it('backs off when another run claimed the culprit right after it (the other box)', async () => {
    r = repo();
    const { gitea } = fakeGitea({}, 'claimed by desktop-1-x');
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const line = await autoRevert(gitea, forRepo(r), 'REDtask1', '', {
      ensydo: e.fn,
      dir: r.ship,
      logs: join(r.root, 'logs'),
      env: {},
      log: () => {},
      start: () => {
        throw new Error('must not start');
      },
    });
    expect(line).toBe('AUTO-REVERT NO: another run claimed it (claimed by desktop-1-x)');
    expect(r.g(r.ship, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it("doesn't start again while its landing runs on this box, however old its status", async () => {
    r = repo();
    const logs = join(r.root, 'logs');
    mkdirSync(logs);
    writeFileSync(
      join(logs, `${r.culprit.slice(0, 8)}.json`),
      JSON.stringify({ pid: process.pid }),
    );
    const { gitea, writes } = fakeGitea();
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const line = await autoRevert(gitea, forRepo(r), 'REDtask1', '', {
      ensydo: e.fn,
      dir: r.ship,
      logs,
      env: {},
      log: () => {},
    });
    expect(line).toBe(`AUTO-REVERT NO: its landing runs on this box (pid ${process.pid})`);
    expect(writes).toEqual([]);
  });

  it('never reverts a commit that changes a migration', async () => {
    r = repo();
    mkdirSync(join(r.dev, 'apps/server/migrations'), { recursive: true });
    const culprit = r.commit('apps/server/migrations/050_x.sql', 'x', 'feat(server): x (abCD1234)');
    r.g(r.dev, 'push', '-q', 'origin', 'main');
    const v = forRepo(r, {
      to: culprit,
      sha: culprit,
      from: r.tip,
      parent: r.tip,
      commits: [{ sha: culprit, subject: 'feat(server): x (abCD1234)' }],
      probes: [
        { sha: culprit, red: true, tests: [HABITS] },
        { sha: r.tip, red: false, tests: [] },
      ],
    });
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const line = await autoRevert(fakeGitea().gitea, v, 'REDtask1', '', {
      ensydo: e.fn,
      dir: r.ship,
      logs: join(r.root, 'logs'),
      env: {},
      log: () => {},
    });
    expect(line).toMatch(
      /^AUTO-REVERT NO: \w{8} changes a migration \(apps\/server\/migrations\/050_x\.sql\)/,
    );
  });

  it('reads nothing for a culprit that is not certain', async () => {
    const e = fakeEnsydo({});
    const line = await autoRevert(fakeGitea().gitea, verdict({ kind: 'flaky' }), 'REDtask1', '', {
      ensydo: e.fn,
      dir: '/nonexistent',
      log: () => {},
    });
    expect(line).toMatch(/^AUTO-REVERT NO: the culprit isn't certain/);
    expect(e.calls).toEqual([]);
  });

  it("marks it failed and keeps main as it is when the revert doesn't apply on main", async () => {
    r = repo();
    r.commit('a.txt', 'three\n', 'fix(web): a again (efGH5678)');
    r.g(r.dev, 'push', '-q', 'origin', 'main');
    const { gitea, writes } = fakeGitea();
    const e = fakeEnsydo({ abCD1234: { code: 'abCD1234', title: 'Habits', comments: [] } });
    const wt = join(r.root, 'wt');
    const line = await autoRevert(gitea, forRepo(r), 'REDtask1', '', {
      ensydo: e.fn,
      dir: r.ship,
      worktree: wt,
      logs: join(r.root, 'logs'),
      env: {},
      log: () => {},
      start: () => {
        throw new Error('must not start');
      },
    });
    expect(line).toMatch(/^AUTO-REVERT NO: it doesn't revert cleanly/);
    expect(writes.at(-1)!.data).toMatchObject({ context: STATUS, state: 'failure' });
    expect(r.g(r.ship, 'worktree', 'list')).not.toContain(wt);
    expect(r.g(r.ship, 'branch', '--list', 'auto-revert-*')).toBe('');
  });
});

describe('land', () => {
  const state: State = {
    verdict: verdict(),
    decision: { revert: true, culprit: sha(8), parent: sha(7), codes: ['abCD1234'] },
    mainRed: 'REDtask1',
    dir: '/repo',
    worktree: '/wt',
    web: 'https://gitea.test/o/r',
    api: 'https://gitea.test/api/v1/repos/o/r',
  };
  const deps = (landings: { code: number; last: string }[], task: object = { done: true }) => {
    const ran: string[] = [];
    const { gitea, writes } = fakeGitea();
    const e = fakeEnsydo({ abCD1234: task });
    const x: LandDeps = {
      run: async (cmd, args) => {
        ran.push([cmd, ...args].join(' '));
        return cmd === 'dev/land' ? landings.shift()! : { code: 0, last: '' };
      },
      git: (...a) => (a[0] === 'log' ? sha(12) : ''),
      ensydo: e.fn,
      gitea,
      log: () => {},
    };
    return { x, ran, writes, calls: e.calls };
  };

  it('lands with --gate-fix (again after LAND WAITING), then hands the task back to Todo', async () => {
    const d = deps([
      { code: 7, last: 'LAND WAITING: run dev/land again' },
      { code: 0, last: 'LAND OK: 0000000c on main' },
    ]);
    expect(await land(state, d.x)).toBe(0);
    expect(d.ran.filter((c) => c.startsWith('dev/land'))).toEqual([
      'dev/land --gate-fix',
      'dev/land --gate-fix',
    ]);
    expect(d.ran[0]).toBe('pnpm i --frozen-lockfile');
    expect(d.writes.at(-1)!.data).toMatchObject({ context: STATUS, state: 'success' });
    expect(d.calls.map((c) => c.slice(0, 2).join(' '))).toEqual([
      'show abCD1234',
      'reopen abCD1234',
      'edit abCD1234',
      'comment abCD1234',
      'comment REDtask1',
    ]);
    expect(d.calls[2]).toEqual(['edit', 'abCD1234', '--section', 'Todo', '--top']);
    expect(d.calls[3]![2]).toMatch(new RegExp(`^\\*\\*${MARK}\\*\\*`));
  });

  it('counts LAND CI RED as landed (the revert is on main), and leaves an open task open', async () => {
    const d = deps([{ code: 5, last: 'LAND CI RED: 0000000c is on main, but its CI is red' }], {});
    expect(await land(state, d.x)).toBe(0);
    expect(d.calls.some((c) => c[0] === 'reopen')).toBe(false);
  });

  it('tries once more after a red check (load, another landing), and lands then', async () => {
    const d = deps([
      { code: 1, last: 'LAND RED: e2e red' },
      { code: 0, last: 'LAND OK: 0000000c on main' },
    ]);
    expect(await land(state, d.x)).toBe(0);
    expect(d.writes.at(-1)!.data).toMatchObject({ context: STATUS, state: 'success' });
  });

  it('refreshes its pending status before every try, so a long wait never looks dead', async () => {
    const d = deps([
      { code: 7, last: 'LAND WAITING' },
      { code: 0, last: 'LAND OK: 0000000c on main' },
    ]);
    await land(state, d.x);
    expect(
      d.writes.filter((w) => w.data.state === 'pending').map((w) => w.data.description),
    ).toEqual(['landing, dev/land try 1', 'landing, dev/land try 2']);
  });

  it('fails, not records some other commit, when main has no commit that reverts it', async () => {
    const d = deps([{ code: 0, last: 'LAND OK: 0000000c on main' }]);
    d.x.git = () => '';
    expect(await land(state, d.x)).toBe(1);
    expect(d.writes.at(-1)!.data).toMatchObject({ context: STATUS, state: 'failure' });
  });

  it('marks it failed and tells the main-red task when the revert is red twice, then stops', async () => {
    const d = deps([
      { code: 1, last: 'LAND RED: e2e red' },
      { code: 1, last: 'LAND RED: e2e red' },
    ]);
    expect(await land(state, d.x)).toBe(1);
    expect(d.ran.filter((c) => c.startsWith('dev/land'))).toHaveLength(2);
    expect(d.writes.at(-1)!.data).toMatchObject({ context: STATUS, state: 'failure' });
    expect(d.calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['comment REDtask1']);
    expect(d.calls[0]![2]).toContain("didn't land (LAND RED: e2e red)");
  });
});

describe('mainRed', () => {
  const runs = (v: Verdict) =>
    ({
      web: 'https://gitea.test/o/r',
      async get(path: string) {
        if (path.startsWith('/actions/workflows/'))
          return { workflow_runs: [{ id: 7, status: 'completed' }] };
        return { jobs: [{ id: 71, name: 'e2e', status: 'completed', conclusion: 'failure' }] };
      },
      async text() {
        return `${RESULT}${JSON.stringify(v)}`;
      },
    }) as unknown as Gitea;

  it('hands a red to the auto-revert with its task: new, updated and known', async () => {
    const v = verdict();
    const seen: string[] = [];
    const revert = async (_: Verdict, task: string) => (seen.push(task), '');
    const ls = (tasks: object[]) => (args: string[]) =>
      args[0] === 'ls' ? JSON.stringify(tasks) : args[0] === 'add' ? '{"code":"NEWTASK1"}' : '';
    await mainRed(runs(v), { ensydo: ls([]), revert, log: () => {} });
    const old = { code: 'OLDTASK1', title: 'e2e red on main: habits', body: HABITS, comments: [] };
    await mainRed(runs(v), { ensydo: ls([old]), revert, log: () => {} });
    await mainRed(runs(v), {
      ensydo: ls([{ ...old, body: `${HABITS} ${v.run}` }]),
      revert,
      log: () => {},
    });
    expect(seen).toEqual(['NEWTASK1', 'OLDTASK1', 'OLDTASK1']);
  });
});
