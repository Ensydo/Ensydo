import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeFetch } from './fake-fetch.ts';
import {
  find,
  findFull,
  findIos,
  findPush,
  IOS,
  IOS_JOBS,
  main,
  notReusable,
  PENDING,
  prOf,
  WORKFLOW,
  type Run,
} from './same-tree.ts';

// krdx8s1t: the merge queue skips its run when the pull request's run already passed its files.

const REPO = 'Ensydo/Ensydo';
const TREE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const REF = `gh-readonly-queue/main/pr-6-${'c'.repeat(40)}`;

const run = (over: Partial<Run> = {}): Run => ({
  id: 11,
  path: WORKFLOW,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  head_sha: HEAD,
  html_url: 'https://github.com/Ensydo/Ensydo/actions/runs/11',
  head_repository: { full_name: REPO },
  ...over,
});

const routes = (runs: Run[], extra: Record<string, [number, unknown]> = {}) => ({
  'GET /repos/Ensydo/Ensydo/pulls/6': [200, { head: { sha: HEAD } }] as [number, unknown],
  [`GET /repos/Ensydo/Ensydo/actions/artifacts?name=ci-pass-${TREE}&per_page=30`]: [
    200,
    { artifacts: runs.map((r) => ({ expired: false, workflow_run: { id: r.id } })) },
  ] as [number, unknown],
  ...Object.fromEntries(
    runs.map((r) => [
      `GET /repos/Ensydo/Ensydo/actions/runs/${r.id}`,
      [200, r] as [number, unknown],
    ]),
  ),
  ...extra,
});

describe('same tree as a passed pull request run', () => {
  it('reads the pull request from the merge group’s ref', () => {
    expect(prOf(REF)).toBe(6);
    expect(prOf('refs/heads/main')).toBeNull();
  });

  it('a green run of this workflow, for this repo’s pull request at its head, counts', () => {
    expect(notReusable(run(), REPO, HEAD)).toBeNull();
  });

  it('anything else doesn’t', () => {
    expect(notReusable(run({ path: '.github/workflows/nightly.yml' }), REPO, HEAD)).toMatch(
      /nightly/,
    );
    expect(notReusable(run({ event: 'push' }), REPO, HEAD)).toMatch(/push/);
    expect(notReusable(run({ head_repository: { full_name: 'x/fork' } }), REPO, HEAD)).toMatch(
      /fork/,
    );
    expect(notReusable(run({ head_repository: null }), REPO, HEAD)).toMatch(/fork/);
    expect(notReusable(run({ head_sha: 'd'.repeat(40) }), REPO, HEAD)).toMatch(/older head/);
    // Re-run red after its marker, or still running: no.
    expect(notReusable(run({ conclusion: 'failure' }), REPO, HEAD)).toMatch(/failure/);
    expect(notReusable(run({ status: 'in_progress', conclusion: null }), REPO, HEAD)).toMatch(
      /in_progress/,
    );
  });

  it('finds the run that passed this tree', async () => {
    const { f } = fakeFetch(routes([run({ id: 10, conclusion: 'failure' }), run()]));
    const got = await find(f, 't', { repo: REPO, tree: TREE, headRef: REF });
    expect(got.run?.id).toBe(11);
    expect(got.why).toEqual(['run 10 is failure']);
  });

  it('a tree no run passed (main moved, a group of several): the whole run', async () => {
    const other = 'e'.repeat(40);
    const { f, calls } = fakeFetch(
      routes([run()], {
        [`GET /repos/Ensydo/Ensydo/actions/artifacts?name=ci-pass-${other}&per_page=30`]: [
          200,
          { artifacts: [] },
        ],
      }),
    );
    const got = await find(f, 't', { repo: REPO, tree: other, headRef: REF });
    expect(got.run).toBeNull();
    expect(got.why).toEqual([`no passed run left ci-pass-${other}`]);
    expect(calls.map((c) => c.path)).toContain(
      `/repos/Ensydo/Ensydo/actions/artifacts?name=ci-pass-${other}&per_page=30`,
    );
  });

  it('not a pull request’s group: the whole run, without asking GitHub', async () => {
    const { f, calls } = fakeFetch({});
    const got = await find(f, 't', { repo: REPO, tree: TREE, headRef: 'refs/heads/x' });
    expect(got.run).toBeNull();
    expect(calls).toEqual([]);
  });

  describe('the reuse job’s step', () => {
    // main() hashes the checkout's own tree: route that one.
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
    const files = () => {
      const dir = mkdtempSync(join(tmpdir(), 'same-tree-'));
      return { GITHUB_OUTPUT: join(dir, 'out'), GITHUB_STEP_SUMMARY: join(dir, 'summary') };
    };
    const env = (out: Record<string, string>) => ({
      ...out,
      GITHUB_REPOSITORY: REPO,
      HEAD_REF: REF,
      GH_TOKEN: 't',
    });
    const read = (f: string) => {
      try {
        return readFileSync(f, 'utf8');
      } catch {
        return '';
      }
    };

    it('names the passed run in its output and summary', async () => {
      const out = files();
      const { f } = fakeFetch({
        'GET /repos/Ensydo/Ensydo/pulls/6': [200, { head: { sha: HEAD } }],
        [`GET /repos/Ensydo/Ensydo/actions/artifacts?name=ci-pass-${tree}&per_page=30`]: [
          200,
          { artifacts: [{ expired: false, workflow_run: { id: 11 } }] },
        ],
        'GET /repos/Ensydo/Ensydo/actions/runs/11': [200, run()],
      });
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      expect(await main(env(out), f)).toBe(0);
      log.mockRestore();
      expect(read(out.GITHUB_OUTPUT)).toBe('pr_run=11\n');
      expect(read(out.GITHUB_STEP_SUMMARY)).toMatch(/Same files as pull request run .*runs\/11/);
    });

    it('no such run, or GitHub failing: no output, so everything runs; never red', async () => {
      const none = files();
      const { f } = fakeFetch({
        'GET /repos/Ensydo/Ensydo/pulls/6': [200, { head: { sha: HEAD } }],
        [`GET /repos/Ensydo/Ensydo/actions/artifacts?name=ci-pass-${tree}&per_page=30`]: [
          200,
          { artifacts: [] },
        ],
      });
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      expect(await main(env(none), f)).toBe(0);
      const broken = files();
      const failing = () => Promise.reject(new Error('offline'));
      expect(await main(env(broken), failing as unknown as typeof fetch)).toBe(0);
      expect(log.mock.calls.flat().join('\n')).toMatch(/::warning::.*offline/);
      log.mockRestore();
      expect(read(none.GITHUB_OUTPUT)).toBe('');
      expect(read(broken.GITHUB_OUTPUT)).toBe('');
    });
  });
});

// A0PReBJ8: main's push skips when the merge group's run passed the very commit it merged.
describe('main’s push: the commit its merge group passed', () => {
  const SHA = 'f'.repeat(40);
  const group = (over: Partial<Run> = {}) =>
    run({ id: 21, event: 'merge_group', head_sha: SHA, ...over });
  const path = `/repos/Ensydo/Ensydo/actions/runs?head_sha=${SHA}&event=merge_group&per_page=30`;
  const runsOf = (runs: Run[]) => ({
    [`GET ${path}`]: [200, { workflow_runs: runs }] as [number, unknown],
  });
  const noWait = () => Promise.resolve();

  it('a green merge group run of this commit counts', async () => {
    const { f, calls } = fakeFetch(runsOf([group()]));
    const got = await findPush(f, 't', { repo: REPO, sha: SHA }, noWait);
    expect(got.run?.id).toBe(21);
    expect(calls).toHaveLength(1);
  });

  it('a red or other workflow’s group run doesn’t, and nothing else is asked', async () => {
    const { f, calls } = fakeFetch(
      runsOf([
        group({ id: 22, conclusion: 'failure' }),
        group({ id: 24, path: '.github/workflows/nightly.yml' }),
      ]),
    );
    const got = await findPush(f, 't', { repo: REPO, sha: SHA }, noWait);
    expect(got.run).toBeNull();
    expect(got.why).toEqual(['run 22 is failure']);
    // No pull request's marker: a push past the queue runs its own checks (commit messages).
    expect(calls.map((c) => c.path)).toEqual([path]);
  });

  it('no merge group run (the queue bypassed): the whole run', async () => {
    const { f } = fakeFetch(runsOf([]));
    const got = await findPush(f, 't', { repo: REPO, sha: SHA }, noWait);
    expect(got.run).toBeNull();
    expect(got.why).toEqual([`no merge group run of ${SHA.slice(0, 12)}`]);
  });

  it('a group run still finishing is asked again until it passed, for a while', async () => {
    let n = 0;
    const { f } = fakeFetch({
      [`GET ${path}`]: () => [
        200,
        {
          workflow_runs: [++n < 3 ? group({ status: 'in_progress', conclusion: null }) : group()],
        },
      ],
    });
    const waits: number[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const got = await findPush(f, 't', { repo: REPO, sha: SHA }, async (ms) => {
      waits.push(ms);
    });
    expect(got.run?.id).toBe(21);
    expect(waits).toEqual([PENDING.ms, PENDING.ms]);
    // Never finishing: gives up after PENDING.tries.
    const stuck = fakeFetch(runsOf([group({ status: 'in_progress', conclusion: null })]));
    const gaveUp = await findPush(stuck.f, 't', { repo: REPO, sha: SHA }, noWait);
    log.mockRestore();
    expect(gaveUp.run).toBeNull();
    expect(stuck.calls).toHaveLength(PENDING.tries);
  });

  it('a fork’s or a push’s run never counts', () => {
    expect(notReusable(run({ head_repository: { full_name: 'x/fork' } }), REPO, null)).toMatch(
      /fork/,
    );
    expect(notReusable(run({ event: 'push' }), REPO, null, ['merge_group'])).toMatch(/push/);
  });

  it('the reuse step on a push names the group’s run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'same-tree-push-'));
    const out = join(dir, 'out');
    const summary = join(dir, 'summary');
    const { f } = fakeFetch(runsOf([group()]));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = {
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_REPOSITORY: REPO,
      GITHUB_EVENT_NAME: 'push',
      GITHUB_SHA: SHA,
      GH_TOKEN: 't',
    };
    expect(await main(env, f, noWait)).toBe(0);
    log.mockRestore();
    expect(readFileSync(out, 'utf8')).toBe('pr_run=21\n');
    expect(readFileSync(summary, 'utf8')).toMatch(/Same files as merge group run .*runs\/11/);
  });

  it('a push to another branch always runs, without asking GitHub (cnQ53ipW)', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'same-tree-next-')), 'out');
    const { f, calls } = fakeFetch(runsOf([group()]));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = {
      GITHUB_OUTPUT: out,
      GITHUB_REPOSITORY: REPO,
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/topic',
      GITHUB_SHA: SHA,
      GH_TOKEN: 't',
    };
    expect(await main(env, f, noWait)).toBe(0);
    log.mockRestore();
    expect(existsSync(out)).toBe(false);
    expect(calls).toEqual([]);
  });
});

// xDzlhfj8: next's push skips when the very commit passed a full run started by hand.
describe('next’s push: a commit whose own full run was green', () => {
  const SHA = 'e'.repeat(40);
  const full = (over: Partial<Run> = {}) =>
    run({ id: 31, event: 'workflow_dispatch', head_sha: SHA, run_attempt: 1, ...over });
  const arts = `GET /repos/Ensydo/Ensydo/actions/artifacts?name=ci-full-pass-${SHA}&per_page=30`;
  const jobsPath = (page: number) =>
    `GET /repos/Ensydo/Ensydo/actions/runs/31/jobs?per_page=100&page=${page}`;
  type Job = { name: string; conclusion: string | null };
  const GREEN: Job[] = [
    { name: 'gate', conclusion: 'success' },
    { name: 'perf', conclusion: 'skipped' },
  ];
  const api = (r: Run, jobs: Job[] = GREEN) => ({
    [arts]: [200, { artifacts: [{ expired: false, workflow_run: { id: r.id } }] }] as [
      number,
      unknown,
    ],
    'GET /repos/Ensydo/Ensydo/actions/runs/31': [200, r] as [number, unknown],
    [jobsPath(1)]: [200, { total_count: jobs.length, jobs }] as [number, unknown],
  });
  const look = (routes: Parameters<typeof fakeFetch>[0]) =>
    findFull(fakeFetch(routes).f, 't', { repo: REPO, sha: SHA });

  it('every job green or skipped, first attempt: counts', async () => {
    expect((await look(api(full()))).run?.id).toBe(31);
  });

  it('no full run of this commit: runs as always', async () => {
    const got = await look({ [arts]: [200, { artifacts: [] }] });
    expect(got).toEqual({ run: null, why: [`no passed run left ci-full-pass-${SHA}`] });
  });

  it('a run of another commit, workflow or event, a fork’s, a red or running one: no', async () => {
    for (const [over, why] of [
      [{ head_sha: HEAD }, /another commit/],
      [{ path: '.github/workflows/nightly.yml' }, /nightly/],
      [{ event: 'pull_request' }, /pull_request/],
      [{ head_repository: { full_name: 'x/fork' } }, /fork/],
      [{ conclusion: 'failure' }, /failure/],
      [{ status: 'in_progress', conclusion: null }, /in_progress/],
    ] as [Partial<Run>, RegExp][]) {
      const got = await look(api(full(over)));
      expect(got.run, String(why)).toBeNull();
      expect(got.why.join()).toMatch(why);
    }
  });

  it('green only when run again: no', async () => {
    const got = await look(api(full({ run_attempt: 2 })));
    expect(got).toEqual({ run: null, why: ['run 31 was run again (attempt 2)'] });
    expect((await look(api(full({ run_attempt: undefined })))).run).toBeNull();
  });

  it('a green run with a job that wasn’t (continue-on-error, cancelled): no', async () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out', null]) {
      const got = await look(api(full(), [...GREEN, { name: 'motion (2)', conclusion }]));
      expect(got).toEqual({ run: null, why: [`run 31: motion (2) ${conclusion}`] });
    }
    expect((await look(api(full(), [{ name: 'gate', conclusion: 'skipped' }]))).run).toBeNull();
  });

  it('reads every page of its jobs', async () => {
    const routes = (last: Job[]) => ({
      ...api(full()),
      [jobsPath(1)]: [200, { total_count: 3, jobs: GREEN }] as [number, unknown],
      [jobsPath(2)]: [200, { total_count: 3, jobs: last }] as [number, unknown],
    });
    expect((await look(routes([{ name: 'e2e (1)', conclusion: 'success' }]))).run?.id).toBe(31);
    expect((await look(routes([{ name: 'e2e (1)', conclusion: 'failure' }]))).run).toBeNull();
    expect((await look(routes([]))).why.join()).toMatch(/only some of its jobs/);
  });

  it('the reuse step names the run it relies on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'same-tree-full-'));
    const out = join(dir, 'out');
    const env = {
      GITHUB_OUTPUT: out,
      GITHUB_REPOSITORY: REPO,
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/next',
      GITHUB_SHA: SHA,
      GH_TOKEN: 't',
    };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(env, fakeFetch(api(full())).f)).toBe(0);
    const said = log.mock.calls.flat().join('\n');
    // GitHub failing: the run as always, never red.
    const none = join(dir, 'none');
    expect(await main({ ...env, GITHUB_OUTPUT: none }, fakeFetch({}).f)).toBe(0);
    log.mockRestore();
    expect(readFileSync(out, 'utf8')).toBe('pr_run=31\n');
    expect(said).toMatch(/Same commit as the full run https:\S+\/runs\/11, green in every job/);
    expect(existsSync(none)).toBe(false);
  });
});

// xDzlhfj8: the Macs are few, and the iOS lanes run the app by hand before they push to next.
describe('next’s push of the iOS app: a commit whose own run by hand was green', () => {
  const SHA = 'e'.repeat(40);
  const LIST = `GET /repos/Ensydo/Ensydo/actions/workflows/ios.yml/runs?head_sha=${SHA}&event=workflow_dispatch&per_page=30`;
  const ios = (over: Partial<Run> = {}) =>
    run({ path: IOS, event: 'workflow_dispatch', head_sha: SHA, run_attempt: 1, ...over });
  const jobs = (over: Record<string, string> = {}) =>
    ['reuse', ...IOS_JOBS, 'cli', 'inspection'].map((name) => ({
      name,
      conclusion: over[name] ?? (/cli|insp/.test(name) ? 'skipped' : 'success'),
    }));
  const api = (r: Run, j = jobs()) => ({
    [LIST]: [200, { workflow_runs: [r] }] as [number, unknown],
    [`GET /repos/Ensydo/Ensydo/actions/runs/${r.id}/jobs?per_page=100&page=1`]: [
      200,
      { total_count: j.length, jobs: j },
    ] as [number, unknown],
  });
  const look = (routes: Parameters<typeof fakeFetch>[0]) =>
    findIos(fakeFetch(routes).f, 't', { repo: REPO, sha: SHA });

  it('the app built, its pictures and all its tests green: counts', async () => {
    expect((await look(api(ios()))).run?.id).toBe(11);
  });

  it('only the inspection, a red part, another commit or a second attempt: no', async () => {
    const none = Object.fromEntries(IOS_JOBS.slice(1).map((n) => [n, 'skipped']));
    for (const [routes, why] of [
      [api(ios(), jobs(none)), /didn't run pictures, tests-1, tests-2, tests-3, tests-4, tests-5/],
      [api(ios(), jobs({ 'tests-2': 'skipped' })), /didn't run tests-2/],
      [api(ios(), jobs({ 'tests-2': 'failure' })), /tests-2 failure/],
      [api(ios(), jobs({ inspection: 'failure' })), /inspection failure/],
      [api(ios({ head_sha: HEAD })), /another commit/],
      [api(ios({ run_attempt: 2 })), /attempt 2/],
      [api(ios({ status: 'in_progress', conclusion: null })), /in_progress/],
      [{ [LIST]: [200, { workflow_runs: [] }] as [number, unknown] }, /no run by hand/],
    ] as [Parameters<typeof fakeFetch>[0], RegExp][]) {
      const got = await look(routes);
      expect(got.run, String(why)).toBeNull();
      expect(got.why.join()).toMatch(why);
    }
  });

  it('only on next: main’s push saves the core’s cache, an iOS branch’s was asked for', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'same-tree-ios-'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const wrote: Record<string, string | null> = {};
    for (const ref of ['next', 'main', 'cloud/K5EMCfye-x']) {
      const out = join(dir, ref.replace('/', '-'));
      const env = {
        GITHUB_OUTPUT: out,
        GITHUB_REPOSITORY: REPO,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: `refs/heads/${ref}`,
        GITHUB_SHA: SHA,
        GH_TOKEN: 't',
        SAME_WORKFLOW: IOS,
      };
      expect(await main(env, fakeFetch(api(ios())).f)).toBe(0);
      wrote[ref] = existsSync(out) ? readFileSync(out, 'utf8') : null;
    }
    const said = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(wrote).toEqual({ next: 'pr_run=11\n', main: null, 'cloud/K5EMCfye-x': null });
    expect(said).toMatch(/Same commit as the full run https:\S+\/runs\/11/);
  });

  it('asks for every job a push runs, by the names ios.yml gives them', () => {
    const yml = readFileSync(
      new URL('../../../.github/workflows/ios.yml', import.meta.url),
      'utf8',
    );
    const parts = /^ {8}part: \[(.*)\]$/m.exec(yml)![1]!.split(', ');
    expect(IOS_JOBS).toEqual(['build', ...parts]);
    const all = [...yml.slice(yml.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):$/gm)].map(
      (m) => m[1],
    );
    // A new job: into IOS_JOBS when a push runs it, else here.
    expect(all).toEqual([
      'reuse',
      'drawing-page',
      'build',
      'simulator',
      'ipad',
      'device',
      'cli',
      'inspection',
    ]);
  });
});

// A0PReBJ8: Android unit's push, by its Android files' key and its own workflow's passes.
describe('another workflow’s marker', () => {
  it('looks up its own marker and counts only its own workflow’s runs', async () => {
    const SHA = 'f'.repeat(40);
    const KEY = '9'.repeat(40);
    const WF = '.github/workflows/android-unit.yml';
    const dir = mkdtempSync(join(tmpdir(), 'same-tree-android-'));
    const out = join(dir, 'out');
    const { f, calls } = fakeFetch({
      [`GET /repos/Ensydo/Ensydo/actions/runs?head_sha=${SHA}&event=merge_group&per_page=30`]: [
        200,
        { workflow_runs: [] },
      ],
      [`GET /repos/Ensydo/Ensydo/actions/artifacts?name=android-unit-pass-${KEY}&per_page=30`]: [
        200,
        {
          artifacts: [
            { expired: false, workflow_run: { id: 41 } },
            { expired: false, workflow_run: { id: 42 } },
          ],
        },
      ],
      'GET /repos/Ensydo/Ensydo/actions/runs/41': [200, run({ id: 41 })],
      'GET /repos/Ensydo/Ensydo/actions/runs/42': [200, run({ id: 42, path: WF })],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = {
      GITHUB_OUTPUT: out,
      GITHUB_REPOSITORY: REPO,
      GITHUB_EVENT_NAME: 'push',
      GITHUB_SHA: SHA,
      GH_TOKEN: 't',
      SAME_WORKFLOW: WF,
      SAME_MARK: 'android-unit-pass',
      SAME_TREE: KEY,
    };
    expect(await main(env, f)).toBe(0);
    log.mockRestore();
    // Run 41 is CI's, not Android unit's.
    expect(readFileSync(out, 'utf8')).toBe('pr_run=42\n');
    expect(calls.map((c) => c.path)).not.toContain(expect.stringContaining('ci-pass-'));
  });
});
