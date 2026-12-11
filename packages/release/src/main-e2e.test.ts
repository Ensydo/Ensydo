import { describe, expect, it } from 'vitest';
import type { Gitea } from './gitea.ts';
import {
  Bisect,
  e2eSees,
  ground,
  parseResult,
  plan,
  redTests,
  releasesOn,
  RESULT,
  specsOf,
  statusOf,
  suspects,
  taskBody,
  taskCodes,
  taskFor,
  taskTitle,
  type Probe,
  type Verdict,
  type Walked,
} from './main-e2e-logic.ts';
import { mainRed } from './main-red.ts';
import type { Entry } from './quarantine.ts';

const sha = (n: number) => n.toString(16).padStart(8, '0').padEnd(40, 'f');
const T = '2026-11-04T09:00:00.0000000Z ';
const HABITS = 'e2e/habits.spec.ts › habits: create, check off (once and counted), streaks';
const MOTION = 'e2e/motion.spec.ts › motion: rows slide when a task is trashed';
const habits =
  '[chromium] › e2e/habits.spec.ts:16:1 › habits: create, check off (once and counted), streaks ';
const motion = '[chromium] › e2e/motion.spec.ts:16:1 › motion: rows slide when a task is trashed ';

/** A Playwright list summary, as dev/gate.sh's logs have it. */
function summary(sections: Record<string, string[]>, passed = 300) {
  const out: string[] = [];
  for (const [kind, tests] of Object.entries(sections)) {
    out.push(`${T}  ${tests.length} ${kind}`);
    for (const t of tests) out.push(`${T}    ${t}`);
  }
  if (passed) out.push(`${T}  ${passed} passed (8.0m)`);
  return out.join('\n');
}

describe('releasesOn', () => {
  const runs = [
    { id: 1, path: 'release.yaml@refs/heads/main', status: 'running', head_sha: sha(1) },
    { id: 2, path: 'e2e.yaml@refs/heads/main', status: 'waiting', head_sha: sha(1) },
    { id: 3, path: 'visual.yaml@refs/heads/main', status: 'completed', head_sha: sha(1) },
    { id: 4, path: 'e2e-main.yaml@refs/heads/main', status: 'running', head_sha: sha(1) },
    { id: 5, path: 'dev-check.yaml@refs/heads/main', status: 'running', head_sha: sha(1) },
  ];
  it("lists running release runs, not this workflow's own nor dev checks", () => {
    expect(releasesOn(runs)).toBe('run 1 (release.yaml), run 2 (e2e.yaml)');
  });
  it('leaves out the release run that started it, and takes other workflows for tests', () => {
    expect(releasesOn(runs, undefined, 1)).toBe('run 2 (e2e.yaml)');
    expect(releasesOn(runs, 'dev-check')).toBe('run 5 (dev-check.yaml)');
  });
});

describe('plan', () => {
  const base = {
    branch: 'main',
    sha: sha(9),
    head: sha(9),
    headImage: true,
    releases: '',
    e2e: null,
  };
  const st = (status: string) => ({ status, target_url: 'https://g/runs/7' });

  it('runs (or carries) for the newest commit with no result, while no release runs', () => {
    expect(plan(base)).toEqual({ run: null, why: 'no e2e result yet', sha: sha(9) });
    expect(plan({ ...base, e2e: st('error') }).run).toBeNull();
    expect(plan({ ...base, e2e: st('pending') }).run).toBeNull();
  });

  // Gitea cancels the run waiting in the group when another joins; an older push's image can
  // finish last (proof run 4812 for C waited, B's dispatch came after it).
  it("tests the newest commit when an older push's dispatch is the one left, once it has its image", () => {
    const d = plan({ ...base, sha: sha(8) });
    expect(d).toMatchObject({ run: null, sha: sha(9) });
    expect(d.why).toMatch(/main is at 00000009 now, its image is there/);
    const early = plan({ ...base, sha: sha(8), headImage: false });
    expect(early).toMatchObject({ run: false, sha: sha(9) });
    expect(early.why).toMatch(/without its image yet: its own run checks it/);
  });

  it.each([
    [{ releases: 'run 1 (release.yaml)' }, /run 1 \(release\.yaml\) goes first/],
    [{ e2e: st('success') }, /passed already/],
    [{ e2e: st('failure') }, /red already/],
    [{ sha: sha(8), e2e: st('success') }, /00000009 passed already/],
    [{ branch: 'feature' }, /feature isn't main/],
  ])('stands down: %j', (over, why) => {
    const d = plan({ ...base, ...over });
    expect(d.run).toBe(false);
    expect(d.why).toMatch(why);
  });

  // LQyield: main-e2e.ts plans again after waiting for the land queue; after the whole hour
  // (`late`) a newer head without its image doesn't send it home, or landings could starve it.
  it('after waiting the whole hour for landings, tests the dispatched commit if the head has no image', () => {
    const late = plan({ ...base, sha: sha(8), headImage: false, late: true, own: null });
    expect(late).toMatchObject({ run: null, sha: sha(8) });
    expect(late.why).toMatch(
      /main is at 00000009 now without its image yet, but this run waited long enough for landings: 00000008, no e2e result yet/,
    );
    expect(
      plan({ ...base, sha: sha(8), headImage: false, late: true, own: st('success') }),
    ).toMatchObject({ run: false, sha: sha(8) });
    expect(
      plan({ ...base, sha: sha(8), headImage: false, late: true, releases: 'run 1 (release.yaml)' })
        .run,
    ).toBe(false);
    // with the head's image it tests the head, late or not
    expect(plan({ ...base, sha: sha(8), late: true })).toMatchObject({ run: null, sha: sha(9) });
  });

  it('takes a test-e2e-main branch for main (the proof)', () => {
    expect(plan({ ...base, branch: 'test-e2e-main-proof' }).run).toBeNull();
    expect(plan({ ...base, branch: 'test-e2e-mainly' }).run).toBe(false);
  });
});

describe('redTests', () => {
  const entry = (test: string): Entry => ({ test, task: 'x', since: '2026-11-04', runs: [1] });
  const full = summary({ failed: [habits, motion] });

  it('is what failed alone too, without the quarantine', () => {
    expect(redTests(full, summary({ failed: [habits] }, 1), [])).toEqual([HABITS]);
    expect(redTests(full, summary({ failed: [habits, motion] }, 0), [entry(MOTION)])).toEqual([
      HABITS,
    ]);
  });

  it('takes the full run when there was no rerun, and ignores an over-full quarantine', () => {
    expect(redTests(full, null, [])).toEqual([HABITS, MOTION]);
    const many = Array.from({ length: 11 }, (_, i) => entry(i ? `x${i}` : HABITS));
    expect(redTests(full, null, many)).toEqual([HABITS, MOTION]);
  });

  it('is empty without a summary (a crash)', () => {
    expect(redTests('Error: no tests', null, [])).toEqual([]);
  });

  it('gives each spec file once', () => {
    expect(specsOf([MOTION, HABITS, `${HABITS} 2`])).toEqual([
      'e2e/habits.spec.ts',
      'e2e/motion.spec.ts',
    ]);
  });
});

describe('e2eSees', () => {
  it('counts the app and its tests, not docs, other apps or the release tooling', () => {
    expect(e2eSees(['apps/web/src/lib/a.ts'])).toBe(true);
    expect(e2eSees(['apps/web/e2e/x.spec.ts'])).toBe(true);
    expect(e2eSees(['docs/a.md', 'apps/android/x.kt', 'packages/release/src/a.ts'])).toBe(false);
  });
});

/** Runs a bisect against a world where `firstRed` (an index in points) is the first red commit. */
function drive(
  points: string[],
  green: string | null,
  red: (sha: string) => boolean | null,
  budget = 8,
) {
  const b = new Bisect(points, green, budget);
  const tried: string[] = [];
  for (let c = b.next(); c; c = b.next()) {
    tried.push(c);
    const r = red(c);
    b.record({ sha: c, red: r, tests: r ? [HABITS] : [] });
  }
  return { b, tried };
}

describe('Bisect', () => {
  const points = [1, 2, 3, 4, 5, 6, 7].map(sha);
  const green = sha(0);

  it('tries the tip first, then the last green, then halves', () => {
    const { b, tried } = drive(points, green, (c) => c >= sha(5));
    expect(tried.slice(0, 2)).toEqual([sha(7), sha(0)]);
    expect(b.kind).toBe('break');
    expect(b.range()).toEqual({ from: sha(4), to: sha(5) });
    expect(tried.length).toBeLessThanOrEqual(2 + Math.ceil(Math.log2(points.length + 1)));
  });

  it('names the right push wherever the break is, for every length', () => {
    for (let k = 1; k <= 12; k++) {
      const ps = Array.from({ length: k }, (_, i) => sha(i + 1));
      for (let first = 0; first < k; first++) {
        const { b } = drive(ps, green, (c) => c !== green && ps.indexOf(c) >= first);
        expect(b.kind, `k=${k} first=${first}`).toBe('break');
        expect(b.range(), `k=${k} first=${first}`).toEqual({
          from: first ? ps[first - 1] : green,
          to: ps[first],
        });
      }
    }
  });

  it('is flaky when the tip is green on its own image again', () => {
    const { b, tried } = drive(points, green, () => false);
    expect(b.kind).toBe('flaky');
    expect(tried).toEqual([sha(7)]);
  });

  it('is old when the last green is red too', () => {
    const { b, tried } = drive(points, green, () => true);
    expect(b.kind).toBe('old');
    expect(tried).toEqual([sha(7), sha(0)]);
  });

  it("stops unfinished when a try can't tell, or after its budget, with the range so far", () => {
    const blind = drive(points, green, (c) => (c === sha(3) ? null : c >= sha(5)));
    expect(blind.b.kind).toBe('unfinished');
    expect(blind.b.why).toContain(sha(3).slice(0, 8));
    expect(blind.b.range()).toEqual({ from: green, to: sha(7) });
    const short = drive(points, green, (c) => c >= sha(2), 3);
    expect(short.b.kind).toBe('unfinished');
    expect(short.b.probes).toHaveLength(3);
  });

  it('without a green commit searches the points alone; one point and a green is decided at once', () => {
    const { b, tried } = drive(points, null, (c) => c >= sha(1));
    expect(b.kind).toBe('break');
    expect(b.range()).toEqual({ from: null, to: sha(1) });
    expect(tried[0]).toBe(sha(7));
    const one = drive([sha(7)], green, (c) => c === sha(7));
    expect(one.b.kind).toBe('break');
    expect(one.tried).toEqual([sha(7), green]);
    expect(one.b.range()).toEqual({ from: green, to: sha(7) });
  });

  it("keeps searching when the green commit's try couldn't tell", () => {
    const { b } = drive(points, green, (c) => (c === green ? null : c >= sha(6)));
    expect(b.kind).toBe('break');
    expect(b.range()).toEqual({ from: sha(5), to: sha(6) });
  });
});

describe('ground', () => {
  const w = (n: number, e2e: string | null, image = true): Walked => ({
    sha: sha(n),
    subject: `s${n}`,
    e2e,
    image,
  });

  it('is the commits since the last green, oldest first, and those of them with an image', () => {
    const g = ground([
      w(9, null),
      w(8, 'error'),
      w(7, null, false),
      w(6, 'failure'),
      w(5, 'success'),
      w(4, 'success'),
    ]);
    expect(g.green).toBe(sha(5));
    expect(g.greenImage).toBe(true);
    expect(g.after.map((c) => c.sha)).toEqual([6, 7, 8, 9].map(sha));
    expect(g.points).toEqual([6, 8, 9].map(sha));
  });

  it('counts the tip as a point even without an image status, and finds no green', () => {
    const g = ground([w(3, null, false), w(2, null, false), w(1, null)]);
    expect(g.green).toBeNull();
    expect(g.points).toEqual([sha(1), sha(3)]);
  });
});

describe('suspects', () => {
  const after = [1, 2, 3, 4, 5].map((n) => ({ sha: sha(n), subject: `s${n}` }));

  it('is the commits of the range that the suite sees, else all of the range', () => {
    expect(suspects(after, sha(2), sha(4), (c) => c !== sha(3)).map((c) => c.sha)).toEqual([
      sha(4),
    ]);
    expect(suspects(after, sha(2), sha(4), () => false).map((c) => c.sha)).toEqual([
      sha(3),
      sha(4),
    ]);
    expect(suspects(after, null, sha(2), () => true).map((c) => c.sha)).toEqual([sha(1), sha(2)]);
  });
});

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
  commits: [{ sha: sha(8), subject: 'fix(web): habits keep their streak (abCD1234, efGH5678)' }],
  probes: [
    { sha: sha(9), red: true, tests: [HABITS], minutes: 3 },
    { sha: sha(5), red: false, tests: [], minutes: 3 },
    { sha: sha(7), red: false, tests: [] },
    { sha: sha(8), red: null, tests: [], note: 'no image of the commit' },
  ] as Probe[],
  ...over,
});

describe('the words', () => {
  it('names the commit, its subject and its tasks', () => {
    const v = verdict();
    expect(statusOf(v)).toBe(
      `e2e red on the image: 1 test since ${sha(8).slice(0, 8)} (fix(web): habits keep their streak (abCD1234, efGH5678))`,
    );
    expect(taskTitle(v)).toBe(
      `e2e red on main: habits: create, check off (once and counted), streaks since ${sha(8).slice(0, 8)}`,
    );
    const body = taskBody(v, 'https://gitea.test/o/r');
    expect(body).toContain(
      `**Broken by** [${sha(8).slice(0, 8)}](https://gitea.test/o/r/commit/${sha(8)})`,
    );
    expect(body).toContain(
      '[abCD1234](https://app.ensydo.com/t/abCD1234), [efGH5678](https://app.ensydo.com/t/efGH5678)',
    );
    expect(body).toContain(`\`${HABITS}\`: \`Error: expect(locator).toBeVisible() failed\``);
    expect(body).toContain(v.run);
    expect(body).toContain("couldn't tell (no image of the commit)");
  });

  it('says a push of several commits, an old red and a flake each in their own words', () => {
    const push = verdict({
      commits: [
        { sha: sha(7), subject: 'feat(web): a (aaaaAAA1)' },
        { sha: sha(8), subject: 'test(e2e): b' },
      ],
      from: sha(6),
    });
    expect(statusOf(push)).toMatch(/since one of 2 commits 0+6\.\.0+8/);
    expect(taskTitle(push)).toMatch(/since 0+6\.\.0+8$/);
    expect(taskBody(push, 'w')).toContain('**Broken by one of these**');
    expect(statusOf(verdict({ kind: 'old' }))).toMatch(/also on 0+5 \(the last green\)/);
    expect(taskTitle(verdict({ kind: 'flaky', tests: [HABITS, MOTION, HABITS + 'x'] }))).toBe(
      'e2e red on main, not reproduced (flaky): 3 tests',
    );
    expect(
      statusOf(verdict({ kind: 'unfinished', why: 'stopped for run 1 (release.yaml)' })),
    ).toContain('bisect stopped: stopped for run 1');
  });

  it("reads the task codes at a subject's end only", () => {
    expect(taskCodes('fix(web): x (abCD1234, ef5678GH)')).toEqual(['abCD1234', 'ef5678GH']);
    expect(taskCodes('test(e2e): the (main) view keeps it (2E3h9nLY)')).toEqual(['2E3h9nLY']);
    expect(taskCodes('chore: no tasks')).toEqual([]);
    expect(taskCodes('docs: x (see notes)')).toEqual([]);
  });
});

describe('parseResult', () => {
  it('takes the last result line of a log, with its timestamp in front', () => {
    const v = verdict();
    const log = `${T}starting\n${T}${RESULT}${JSON.stringify({ kind: 'green', branch: 'main', sha: sha(1), run: 'r', flaky: [] })}\n${T}${RESULT}${JSON.stringify(v)}\n${T}done`;
    expect(parseResult(log)).toEqual(v);
    expect(parseResult('no result here')).toBeNull();
  });
});

describe('taskFor', () => {
  const v = verdict();
  it('finds the open task about the same test or commit, not a done one or another branch', () => {
    const tasks = [
      { title: `e2e red on main: other since 0123abcd`, body: `- \`${HABITS}\``, done: true },
      { title: 'e2e red on test-e2e-main-x: habits', body: HABITS },
      { title: 'Fix red e2e: habits', body: HABITS },
      { title: `e2e red on main: something since ${sha(8).slice(0, 8)}`, body: '' },
      { title: 'e2e red on main: habits', body: `- \`${HABITS}\`` },
    ];
    expect(taskFor(tasks, v)).toBe(tasks[3]);
    expect(taskFor(tasks.slice(4), v)).toBe(tasks[4]);
    expect(taskFor(tasks.slice(0, 3), v)).toBeUndefined();
  });
});

/**
 * Gitea as mainRed reads it: e2e-main runs (on `sha`) with their e2e job's log, the branch's newest
 * commit (`head`) and commits' `e2e` statuses.
 */
function fakeGitea(
  runs: {
    id: number;
    status?: string;
    log?: string;
    skipped?: boolean;
    sha?: string;
    branch?: string;
  }[],
  o: { head?: string; e2e?: Record<string, string>; older?: string[] } = {},
) {
  return {
    web: 'https://gitea.test/o/r',
    async get(path: string) {
      if (path.startsWith('/actions/workflows/e2e-main.yaml/runs'))
        return {
          workflow_runs: runs.map((r) => ({
            id: r.id,
            status: r.status ?? 'completed',
            head_sha: r.sha ?? sha(9),
            head_branch: r.branch ?? 'main',
          })),
        };
      if (path.startsWith('/branches/')) return { commit: { id: o.head ?? sha(9) } };
      // Commits from the red to it: none for one the test calls older.
      const cmp = /\/compare\/\w+\.\.\.(\w+)/.exec(path);
      if (cmp) return { total_commits: o.older?.includes(cmp[1]!) ? 0 : 3 };
      const id = Number(/\/actions\/runs\/(\d+)\/jobs/.exec(path)?.[1]);
      const r = runs.find((x) => x.id === id)!;
      return {
        jobs: [
          { id: id * 10, name: 'plan', status: 'completed', conclusion: 'success' },
          {
            id: id * 10 + 1,
            name: 'e2e',
            status: 'completed',
            conclusion: r.skipped ? 'skipped' : 'failure',
          },
        ],
      };
    },
    async text(path: string) {
      const id = Number(/\/actions\/jobs\/(\d+)\/logs/.exec(path)?.[1]);
      return runs.find((x) => x.id * 10 + 1 === id)?.log ?? '';
    },
    async status(c: string, context: string) {
      const state = context === 'e2e' ? o.e2e?.[c] : undefined;
      return state ? { context, status: state, description: '', target_url: `run-of-${c}` } : null;
    },
  } as unknown as Gitea;
}

describe('mainRed', () => {
  const v = verdict();
  const line = (r: object) => `${T}${RESULT}${JSON.stringify(r)}`;
  const ensydo = (tasks: object[]) => {
    const calls: string[][] = [];
    const fn = (args: string[]) => {
      calls.push(args);
      if (args[0] === 'ls') return JSON.stringify(tasks);
      if (args[0] === 'add')
        return JSON.stringify({ code: 'NEWTASK1', url: 'https://app.ensydo.com/t/NEWTASK1' });
      return '';
    };
    return { fn, calls };
  };

  it('files a new task at the top of Todo for the newest red, and says so with 6', async () => {
    const t = ensydo([]);
    const out: string[] = [];
    const g = fakeGitea([
      { id: 9, status: 'in_progress' },
      { id: 8, skipped: true },
      { id: 7, log: line(v) },
      { id: 6, log: line({ kind: 'green', branch: 'main', sha: sha(1), run: 'r6', flaky: [] }) },
    ]);
    expect(await mainRed(g, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(6);
    const add = t.calls.find((c) => c[0] === 'add')!;
    expect(add.slice(0, 8)).toEqual([
      'add',
      taskTitle(v),
      '--list',
      'Agents',
      '--section',
      'Todo',
      '--top',
      '--priority',
    ]);
    expect(add[8]).toBe('high');
    expect(add[add.indexOf('--body') + 1]).toBe(taskBody(v, 'https://gitea.test/o/r'));
    expect(out.at(-1)).toBe(`MAIN-RED NEW https://app.ensydo.com/t/NEWTASK1 ${taskTitle(v)}`);
  });

  it('comments on the open task once per run, and is quiet when it knows the run', async () => {
    const task = {
      code: 'OLDTASK1',
      title: 'e2e red on main: habits',
      body: `- \`${HABITS}\``,
      comments: [],
    };
    const t = ensydo([task]);
    const out: string[] = [];
    expect(
      await mainRed(fakeGitea([{ id: 7, log: line(v) }]), {
        ensydo: t.fn,
        log: (l) => out.push(l),
      }),
    ).toBe(0);
    const c = t.calls.find((x) => x[0] === 'comment')!;
    expect(c[1]).toBe('OLDTASK1');
    expect(c[2]).toContain(`Still red on ${sha(9).slice(0, 8)}`);
    expect(out.at(-1)).toMatch(/^MAIN-RED UPDATED https:\/\/app\.ensydo\.com\/t\/OLDTASK1/);

    const seen = ensydo([{ ...task, comments: [{ body: `Still red … ${v.run}` }] }]);
    expect(
      await mainRed(fakeGitea([{ id: 7, log: line(v) }]), {
        ensydo: seen.fn,
        log: (l) => out.push(l),
      }),
    ).toBe(0);
    expect(seen.calls.map((x) => x[0])).toEqual(['ls']);
    expect(out.at(-1)).toMatch(/^MAIN-RED KNOWN/);
  });

  it('does nothing when the newest result is green, or there is none, or it is another branch', async () => {
    const t = ensydo([]);
    const out: string[] = [];
    const green = line({ kind: 'green', branch: 'main', sha: sha(3), run: 'r', flaky: [] });
    expect(
      await mainRed(
        fakeGitea([
          { id: 8, log: green },
          { id: 7, log: line(v) },
        ]),
        { ensydo: t.fn, log: (l) => out.push(l) },
      ),
    ).toBe(0);
    expect(out.at(-1)).toBe(`MAIN-GREEN ${sha(3).slice(0, 8)} r`);
    expect(
      await mainRed(fakeGitea([{ id: 7, log: line({ ...v, branch: 'test-e2e-main-x' }) }]), {
        ensydo: t.fn,
        log: (l) => out.push(l),
      }),
    ).toBe(0);
    expect(out.at(-1)).toMatch(/^MAIN-RED NONE/);
    expect(t.calls).toEqual([]);
  });

  it('files nothing for a red a newer commit passed since, though the runs after it stood down (BhpspBvi)', async () => {
    // Run 9333 red on b07e5563; 9348 on 83d5f26a preempted by the release that passed 3173a8cd
    // (no result); 9352/9356 on 3173a8cd stood down ("passed already"). Its task was closed.
    const t = ensydo([]);
    const out: string[] = [];
    const runs = [
      { id: 9356, skipped: true, sha: sha(3) },
      { id: 9352, skipped: true, sha: sha(3) },
      { id: 9348, sha: sha(2), log: 'E2E-MAIN-PREEMPTED by run 9350 (release.yaml)' },
      { id: 9333, sha: sha(9), log: line(v) },
    ];
    // The branch moved on to a commit without its run yet: the newer run's pass counts.
    const g = fakeGitea(runs, { head: sha(4), e2e: { [sha(3)]: 'success', [sha(9)]: 'failure' } });
    expect(await mainRed(g, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(0);
    expect(t.calls).toEqual([]);
    expect(out.at(-1)).toBe(
      `MAIN-GREEN ${sha(3).slice(0, 8)} run-of-${sha(3)} (passed after the red on ${sha(9).slice(0, 8)}, ${v.run})`,
    );
    // The branch's newest passed (a release's gate), with no e2e-main run on it at all.
    const head = fakeGitea([runs[3]!], { head: sha(5), e2e: { [sha(5)]: 'success' } });
    expect(await mainRed(head, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(0);
    expect(out.at(-1)).toMatch(new RegExp(`^MAIN-GREEN ${sha(5).slice(0, 8)} `));
    expect(t.calls).toEqual([]);
    // Nothing newer passed (red, pending, none): it's still filed.
    const red = fakeGitea(runs, {
      head: sha(4),
      e2e: { [sha(3)]: 'failure', [sha(4)]: 'pending' },
    });
    expect(await mainRed(red, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(6);
    expect(out.at(-1)).toMatch(/^MAIN-RED NEW /);
    // A newer run on an older commit (dispatched while the red's run waited), or on another
    // branch, passing: still filed.
    const older = fakeGitea(
      [
        { id: 9340, skipped: true, sha: sha(1) },
        { id: 9339, skipped: true, sha: sha(6), branch: 'test-e2e-main-x' },
        { id: 9333, sha: sha(9), log: line(v) },
      ],
      { e2e: { [sha(1)]: 'success', [sha(6)]: 'success' }, older: [sha(1)] },
    );
    expect(await mainRed(older, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(6);
    expect(out.at(-1)).toMatch(/^MAIN-RED NEW /);
  });

  it('files a flake with medium priority, and only says what it would do when dry', async () => {
    const t = ensydo([]);
    const out: string[] = [];
    const flaky = verdict({ kind: 'flaky' });
    expect(
      await mainRed(fakeGitea([{ id: 7, log: line(flaky) }]), {
        ensydo: t.fn,
        log: (l) => out.push(l),
        dry: true,
      }),
    ).toBe(6);
    expect(t.calls.map((x) => x[0])).toEqual(['ls']);
    expect(out.join('\n')).toContain('DRY: would file "e2e red on main, not reproduced (flaky)');
    await mainRed(fakeGitea([{ id: 7, log: line(flaky) }]), { ensydo: t.fn, log: () => {} });
    const add = t.calls.find((x) => x[0] === 'add')!;
    expect(add[add.indexOf('--priority') + 1]).toBe('medium');
  });
});
