import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFetch } from './fake-fetch.ts';
import { Git } from './git.ts';
import { Pr } from './pr.ts';
import {
  badCommits,
  EXIT,
  heldBy,
  mergeableNow,
  NO_CHECKS_GRACE,
  noAutoMerge,
  parsePrArgs,
  prBody,
  prTitle,
  redChecks,
  verdict,
  type MergeEvent,
  type PrNode,
} from './pr-logic.ts';
import { TRAILER } from './squash.ts';

const c = (subject: string, body = '') => ({ subject, body });
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('options', () => {
  it('defaults: origin main, rebase, auto-merge on, no wait', () => {
    expect(parsePrArgs([])).toEqual({
      repo: '',
      remote: 'origin',
      base: 'main',
      method: 'REBASE',
      auto: true,
      wait: false,
      waitMax: 360,
      title: '',
      dry: false,
      resume: false,
    });
  });
  it('takes the rest', () => {
    const o = parsePrArgs([
      '--repo',
      'acme/widgets',
      '--method',
      'squash',
      '--wait-max',
      '30',
      '--no-auto',
      '--dry',
      '--resume',
      '--title',
      'fix: x',
    ]);
    expect(o).toMatchObject({
      repo: 'acme/widgets',
      method: 'SQUASH',
      wait: true,
      waitMax: 30,
      auto: false,
      dry: true,
      resume: true,
      title: 'fix: x',
    });
  });
  it('refuses what it doesn’t know', () => {
    expect(() => parsePrArgs(['--method', 'ff'])).toThrow(/merge, squash or rebase/);
    expect(() => parsePrArgs(['--repo'])).toThrow(/needs a value/);
    expect(() => parsePrArgs(['--wait-max', '0'])).toThrow(/minutes/);
    expect(() => parsePrArgs(['--gate-fix'])).toThrow(/unknown option/);
  });
});

describe('title and body', () => {
  it('one commit: its subject', () => {
    expect(prTitle([c('fix(web): a thing (abcdEFGH)')])).toBe('fix(web): a thing (abcdEFGH)');
  });
  it('more: the weightiest, oldest first among equals, and how many more', () => {
    expect(prTitle([c('test: a'), c('fix: b'), c('feat: c'), c('feat: d')])).toBe('feat: c (+3)');
    expect(prTitle([c('feat: a'), c('refactor: b', 'BREAKING CHANGE: gone')])).toBe(
      'refactor: b (+1)',
    );
    expect(prTitle([c('chore: a'), c('docs: b')])).toBe('chore: a (+1)');
    expect(prTitle([c('perf: a'), c('fix!: b')])).toBe('fix!: b (+1)');
  });
  it('the body lists every commit with its text, trailers left out', () => {
    const b = prBody([
      c('feat: a', 'Why it matters.\n\nCo-Authored-By: Claude <noreply@anthropic.com>'),
      c('test: b'),
    ]);
    expect(b).toBe(
      '### feat: a\n\nWhy it matters.\n\n### test: b\n\n---\nOpened with `dev/pr` (docs/landing.md, "Pull requests").\n',
    );
  });
});

type Rollup = PrNode['commits']['nodes'][0]['commit']['statusCheckRollup'];
type Ctx = NonNullable<Rollup>['contexts']['nodes'][0];
const node = (over: Partial<PrNode> = {}, rollup: Rollup = null): PrNode => ({
  url: 'https://github.com/o/r/pull/1',
  state: 'OPEN',
  merged: false,
  mergeCommit: null,
  autoMergeRequest: null,
  mergeQueueEntry: null,
  mergeable: 'MERGEABLE',
  timelineItems: { nodes: [] },
  commits: { nodes: [{ commit: { oid: 'h', statusCheckRollup: rollup } }] },
  ...over,
});
const rollup = (state: string, ...nodes: Ctx[]): Rollup => ({ state, contexts: { nodes } });
const run = (name: string, conclusion: string | null, isRequired = false): Ctx => ({
  __typename: 'CheckRun',
  name,
  conclusion,
  detailsUrl: `https://x/${name}`,
  isRequired,
});
const events = (...nodes: MergeEvent[]) => ({ timelineItems: { nodes } });
const enabled = (at: string): MergeEvent => ({
  __typename: 'AutoMergeEnabledEvent',
  createdAt: at,
});
const disabled = (at: string, login: string, reason: string | null = null): MergeEvent => ({
  __typename: 'AutoMergeDisabledEvent',
  createdAt: at,
  reason,
  actor: { login },
});
const removed = (at: string, reason = 'FAILED_CHECKS'): MergeEvent => ({
  __typename: 'RemovedFromMergeQueueEvent',
  createdAt: at,
  reason,
});
const fresh = { auto: false, polls: 0 };
const later = { auto: false, polls: NO_CHECKS_GRACE };
const auto = { auto: true, polls: 3 };

describe('verdict while waiting', () => {
  it('merged and closed', () => {
    expect(
      verdict(node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'abc' } }), fresh),
    ).toEqual({
      kind: 'merged',
      sha: 'abc',
    });
    expect(verdict(node({ state: 'CLOSED' }), fresh)).toEqual({ kind: 'closed' });
  });
  it('a red check run or status names it', () => {
    const r = rollup(
      'FAILURE',
      run('check', 'SUCCESS'),
      run('e2e (3)', 'FAILURE'),
      run('unit', null),
      {
        __typename: 'StatusContext',
        context: 'ci/legacy',
        state: 'ERROR',
        targetUrl: null,
        isRequired: false,
      },
    );
    expect(redChecks(node({}, r))).toEqual(['e2e (3) (https://x/e2e (3))', 'ci/legacy']);
    expect(verdict(node({ autoMergeRequest: { enabledAt: 't' } }, r), fresh)).toMatchObject({
      kind: 'red',
    });
  });
  it('where main requires checks, only the required ones count', () => {
    const r = rollup('FAILURE', run('check', 'SUCCESS', true), run('optional', 'FAILURE'));
    expect(redChecks(node({}, r))).toEqual([]);
    expect(redChecks(node({}, rollup('FAILURE', run('check', 'CANCELLED', true))))).toEqual([
      'check (https://x/check)',
    ]);
  });
  it('a skipped or neutral run is not red', () => {
    expect(
      redChecks(node({}, rollup('SUCCESS', run('a', 'SKIPPED'), run('b', 'NEUTRAL')))),
    ).toEqual([]);
  });
  it('in the merge queue: pending; taken out by the queue: red, asked again first', () => {
    const q = node(
      { mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 1 } },
      rollup('SUCCESS'),
    );
    expect(verdict(q, auto)).toEqual({ kind: 'pending', queued: true });
    const out = node(
      events(
        enabled('2026-12-09T10:00:00Z'),
        removed('2026-12-09T10:20:00Z'),
        disabled('2026-12-09T10:20:00Z', 'github-merge-queue[bot]'),
      ),
      rollup('SUCCESS'),
    );
    expect(verdict(out, auto)).toMatchObject({
      kind: 'red',
      confirm: true,
      why: expect.stringMatching(/left the merge queue unmerged \(FAILED_CHECKS\)/),
    });
  });
  it('an old queue exit before auto-merge went on again is no longer red', () => {
    const n = node(
      events(removed('2026-12-09T10:00:00Z'), enabled('2026-12-09T10:05:00Z')),
      rollup('PENDING'),
    );
    expect(verdict(n, auto)).toEqual({ kind: 'pending', queued: false });
  });
  it('auto-merge turned off by a person: held; by a bot or not shown yet: still pending', () => {
    const t = '2026-12-09T10:00:00Z';
    expect(
      verdict(node(events(enabled(t), disabled(t, 'a-maintainer')), rollup('PENDING')), auto),
    ).toEqual({
      kind: 'held',
      by: 'a-maintainer',
    });
    expect(
      verdict(node(events(enabled(t), disabled(t, 'ensydo-bot[bot]')), rollup('PENDING')), auto),
    ).toEqual({
      kind: 'pending',
      queued: false,
    });
    expect(verdict(node({}, rollup('PENDING')), auto)).toEqual({ kind: 'pending', queued: false });
  });
  it('heldBy reads the last event only', () => {
    const t = '2026-12-09T10:00:00Z';
    expect(heldBy(node(events(disabled(t, 'a-maintainer'), enabled(t))))).toBeNull();
    expect(heldBy(node(events(removed(t), disabled(t, 'someone'))))).toBeNull();
    expect(heldBy(node(events(enabled(t), disabled(t, 'someone'))))).toBe('someone');
  });
  it('auto-merge on and checks running: pending', () => {
    expect(
      verdict(node({ autoMergeRequest: { enabledAt: 't' } }, rollup('PENDING')), fresh),
    ).toEqual({
      kind: 'pending',
      queued: false,
    });
  });
  it('auto-merge on, checks green, mergeable, not queued: ready (dev/pr enqueues it)', () => {
    const on = { autoMergeRequest: { enabledAt: 't' } };
    expect(verdict(node(on, rollup('SUCCESS')), auto)).toEqual({ kind: 'ready' });
    // an optional check still running or red doesn't hold it when the required ones are green
    expect(
      verdict(
        node(on, rollup('FAILURE', run('gate', 'SUCCESS', true), run('lint', 'FAILURE'))),
        auto,
      ),
    ).toEqual({ kind: 'ready' });
    expect(
      verdict(node(on, rollup('PENDING', run('gate', null, true), run('lint', 'SUCCESS'))), auto),
    ).toEqual({ kind: 'pending', queued: false });
    expect(verdict(node({ ...on, mergeable: 'UNKNOWN' }, rollup('SUCCESS')), auto)).toEqual({
      kind: 'pending',
      queued: false,
    });
    expect(verdict(node(on, null), auto)).toEqual({ kind: 'pending', queued: false });
    expect(
      verdict(
        node(
          { ...on, mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 1 } },
          rollup('SUCCESS'),
        ),
        auto,
      ),
    ).toEqual({ kind: 'pending', queued: true });
  });
  it('auto-merge still on after the queue took it out: red, not ready again', () => {
    const t0 = '2026-12-09T10:00:00Z';
    const t1 = '2026-12-09T10:20:00Z';
    const on = { autoMergeRequest: { enabledAt: t0 } };
    const added: MergeEvent = { __typename: 'AddedToMergeQueueEvent', createdAt: t0 };
    expect(
      verdict(node({ ...on, ...events(enabled(t0), removed(t1)) }, rollup('SUCCESS')), fresh),
    ).toMatchObject({
      kind: 'red',
      confirm: true,
    });
    // our own enqueue after an earlier exit makes that exit old news
    const again: MergeEvent = {
      __typename: 'AddedToMergeQueueEvent',
      createdAt: t1.replace('20', '30'),
    };
    expect(
      verdict(
        node({ ...on, ...events(enabled(t0), added, removed(t1), again) }, rollup('SUCCESS')),
        auto,
      ),
    ).toEqual({ kind: 'ready' });
  });
  it('no auto-merge: green once the checks pass and it merges cleanly', () => {
    expect(verdict(node({}, rollup('SUCCESS')), fresh)).toEqual({ kind: 'green' });
    expect(verdict(node({}, rollup('PENDING')), later)).toEqual({ kind: 'pending', queued: false });
    expect(verdict(node({ mergeable: 'UNKNOWN' }, rollup('SUCCESS')), fresh)).toEqual({
      kind: 'pending',
      queued: false,
    });
    expect(verdict(node({ mergeable: 'CONFLICTING' }), fresh)).toEqual({ kind: 'conflict' });
  });
  it('no checks reported: not green until the grace is over (CI may not have started)', () => {
    expect(verdict(node({}, null), fresh)).toEqual({ kind: 'pending', queued: false });
    expect(verdict(node({}, null), { auto: false, polls: NO_CHECKS_GRACE - 1 })).toEqual({
      kind: 'pending',
      queued: false,
    });
    expect(verdict(node({}, null), later)).toEqual({ kind: 'green' });
  });
  it('reads GitHub’s auto-merge refusals', () => {
    expect(mergeableNow('GraphQL: Pull request Pull request is in clean status')).toBe(true);
    expect(noAutoMerge('GraphQL: Pull request Auto merge is not allowed for this repository')).toBe(
      true,
    );
    expect(noAutoMerge('GraphQL: Resource not accessible by integration')).toBe(false);
  });
});

/** A throwaway "GitHub": a bare repo, and a worker's clone with a branch. */
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'pr-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
  const git = (dir: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...env,
          GIT_AUTHOR_NAME: 'T',
          GIT_AUTHOR_EMAIL: 't@x',
          GIT_COMMITTER_NAME: 'T',
          GIT_COMMITTER_EMAIL: 't@x',
        },
      },
    ).trim();
  const bare = join(root, 'bare.git');
  const wt = join(root, 'wt');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  execFileSync('git', ['init', '-q', '-b', 'main', wt]);
  // dev/pr's own git calls (pr.ts) don't get the env above: the repo's identity (GitHub's runners have none)
  git(wt, 'config', 'user.name', 'T');
  git(wt, 'config', 'user.email', 't@x');
  const commit = (msg: string, file: string, text: string, dir = wt) => {
    writeFileSync(join(dir, file), text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', msg);
    return git(dir, 'rev-parse', 'HEAD');
  };
  commit('feat: base', 'a', 'a\n');
  git(wt, 'push', '-q', bare, 'main');
  git(wt, 'checkout', '-q', '-b', 'topic');
  commit('test: b', 'b', 'b\n');
  commit('fix(web): c (abcdEFGH)', 'c', 'c\n');
  const make = (routes: Parameters<typeof fakeFetch>[0] = {}, opts: string[] = []) => {
    const { f, calls } = fakeFetch(routes);
    const p = new Pr(parsePrArgs(['--repo', 'o/r', ...opts]), new Git(wt), f);
    p.gitUrl = bare;
    p.tok = { value: 't', source: 'test', expiresAt: null };
    return { p, calls };
  };
  return { root, bare, wt, git, commit, make };
}

const stopOf = async (x: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof x === 'function' ? x() : x);
  } catch (e) {
    return e as { code: number; line: string };
  }
  throw new Error('no stop');
};

describe('the git half', () => {
  const roots: string[] = [];
  afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
  const s = () => {
    const x = setup();
    roots.push(x.root);
    return x;
  };
  const prepare = (p: Pr) => {
    p.ready();
    p.resolveRepo();
    p.fetchBase();
    p.rebase();
  };

  it('rebases onto main, pushes the branch, and replaces its own earlier push after a rebase', () => {
    const { bare, wt, git, commit, make } = s();
    const { p } = make();
    prepare(p);
    expect(p.baseRef).toBe('refs/dev-pr/o/r/main');
    p.push();
    const first = git(bare, 'rev-parse', 'topic');
    expect(first).toBe(git(wt, 'rev-parse', 'HEAD'));
    // main moves on; the branch rebases and goes up again over its old self
    git(wt, 'checkout', '-q', 'main');
    commit('feat: other', 'd', 'd\n');
    git(wt, 'push', '-q', bare, 'main');
    git(wt, 'checkout', '-q', 'topic');
    prepare(p);
    p.push();
    expect(git(bare, 'rev-parse', 'topic')).not.toBe(first);
    expect(git(bare, 'rev-parse', 'topic')).toBe(git(wt, 'rev-parse', 'HEAD'));
    expect(git(bare, 'log', '--format=%s', 'main..topic').split('\n')).toEqual([
      'fix(web): c (abcdEFGH)',
      'test: b',
    ]);
  });

  it('never replaces a push someone else made to the branch since', async () => {
    const { bare, root, git, commit, make } = s();
    const { p } = make();
    prepare(p);
    p.push();
    // someone else pushes to topic on the bare repo
    const other = join(root, 'other');
    execFileSync('git', ['clone', '-q', '-b', 'topic', bare, other]);
    commit('fix: theirs', 'e', 'e\n', other);
    git(other, 'push', '-q', 'origin', 'topic');
    git(p.git.dir, 'commit', '-q', '--amend', '-m', 'fix(web): c, again (abcdEFGH)');
    // a push racing ours between its ls-remote and its push: the lease refuses to replace it
    const orig = p.authed.bind(p);
    vi.spyOn(p, 'authed').mockImplementation((...args: string[]) => {
      if (args.includes('push')) {
        commit('fix: racing', 'f', 'f\n', other);
        git(other, 'push', '-q', 'origin', 'topic');
      }
      return orig(...args);
    });
    const st = await stopOf(() => p.push());
    expect(st).toMatchObject({ code: EXIT.push, line: expect.stringMatching(/the push failed/) });
    expect(git(bare, 'log', '-1', '--format=%s', 'topic')).toBe('fix: racing');
  });

  it('a conflict aborts the rebase and leaves the branch as it was', async () => {
    const { bare, wt, git, commit, make } = s();
    git(wt, 'checkout', '-q', 'main');
    commit('feat: main changes c', 'c', 'other\n');
    git(wt, 'push', '-q', bare, 'main');
    git(wt, 'checkout', '-q', 'topic');
    const before = git(wt, 'rev-parse', 'HEAD');
    const { p } = make();
    p.ready();
    p.resolveRepo();
    p.fetchBase();
    const st = await stopOf(() => p.rebase());
    expect(st).toMatchObject({ code: EXIT.refused, line: expect.stringMatching(/conflicts in c/) });
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(wt, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(wt, '.git', 'rebase-merge'))).toBe(false);
  });

  it('a branch cut before the squash crosses it: only its own commits on the new root', () => {
    const { bare, wt, git, make } = s();
    const old = git(wt, 'rev-parse', 'main');
    const root = git(
      wt,
      'commit-tree',
      `${old}^{tree}`,
      '-m',
      `chore: Ensydo, open-source release\n\n${TRAILER}: ${old}`,
    );
    git(wt, 'push', '-q', '-f', bare, `${root}:refs/heads/main`);
    const { p } = make();
    prepare(p);
    expect(git(wt, 'rev-list', '--max-parents=0', 'HEAD')).toBe(root);
    expect(git(wt, 'log', '--format=%s', `${root}..HEAD`).split('\n')).toEqual([
      'fix(web): c (abcdEFGH)',
      'test: b',
    ]);
  });

  it('refuses: nothing beyond main, a dirty worktree, main itself', async () => {
    const { wt, git, make } = s();
    const { p } = make();
    writeFileSync(join(wt, 'x'), 'x');
    expect(await stopOf(() => p.ready())).toMatchObject({
      code: EXIT.refused,
      line: expect.stringMatching(/isn't clean/),
    });
    rmSync(join(wt, 'x'));
    git(wt, 'checkout', '-q', 'main');
    expect(await stopOf(() => p.ready())).toMatchObject({
      code: EXIT.refused,
      line: expect.stringMatching(/on main/),
    });
    git(wt, 'checkout', '-q', '-b', 'empty');
    p.ready();
    p.resolveRepo();
    p.fetchBase();
    expect(await stopOf(() => p.rebase())).toMatchObject({
      code: EXIT.refused,
      line: expect.stringMatching(/nothing to open/),
    });
  });

  it('refuses a branch with a WIP commit', async () => {
    const { wt, git, make } = s();
    git(wt, 'commit', '-q', '--allow-empty', '-m', 'chore: wip');
    const { p } = make();
    p.ready();
    p.resolveRepo();
    p.fetchBase();
    expect(await stopOf(() => p.rebase())).toMatchObject({
      code: EXIT.refused,
      line: expect.stringMatching(/WIP commit/),
    });
  });
});

describe('the token', () => {
  it('is minted again before it runs out, not on every call', async () => {
    const { root, make } = setup();
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const { p } = make();
    let n = 0;
    p.sources = { env: {}, helper: () => `h${n++}`, keyDir: join(root, 'none') };
    p.tok = { value: '', source: '', expiresAt: null };
    p.resolveRepo();
    const t0 = 1_765_000_000_000;
    await p.auth(t0);
    expect(p.tok.value).toBe('h0');
    await p.auth(t0 + 40 * 60_000);
    expect(p.tok.value).toBe('h0');
    await p.auth(t0 + 46 * 60_000); // 4 min left of 50
    expect(p.tok.value).toBe('h1');
  });
});

/** The GitHub half against a fake API. */
describe('the pull request', () => {
  const x = setup();
  afterAll(() => rmSync(x.root, { recursive: true, force: true }));
  const pr = { number: 7, html_url: 'https://github.com/o/r/pull/7', node_id: 'PR_7' };
  const make = (routes: Parameters<typeof fakeFetch>[0], opts: string[] = []) => {
    const r = x.make(routes, opts);
    r.p.repo = { owner: 'o', name: 'r' };
    r.p.baseRef = 'main';
    r.p.branch = 'topic';
    return r;
  };
  const states = (...nodes: PrNode[]) => {
    let i = 0;
    return () =>
      [200, { data: { repository: { pullRequest: nodes[Math.min(i++, nodes.length - 1)] } } }] as [
        number,
        unknown,
      ];
  };

  it('opens it with the commits’ title and body against main', async () => {
    const { p, calls } = make({
      'GET /repos/o/r/pulls': [200, []],
      'POST /repos/o/r/pulls': [201, pr],
    });
    expect(await p.openPr()).toEqual({ pr, existed: false });
    expect(calls[0]!.path).toBe('/repos/o/r/pulls?state=open&head=o%3Atopic');
    expect(calls[1]!.body).toEqual({
      title: 'fix(web): c (abcdEFGH) (+1)',
      body: '### test: b\n\n### fix(web): c (abcdEFGH)\n\n---\nOpened with `dev/pr` (docs/landing.md, "Pull requests").\n',
      head: 'topic',
      base: 'main',
    });
  });

  it('updates the open one instead of a second', async () => {
    const { p, calls } = make(
      { 'GET /repos/o/r/pulls': [200, [pr]], 'PATCH /repos/o/r/pulls/7': [200, pr] },
      ['--title', 'fix: mine'],
    );
    expect((await p.openPr()).existed).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
    expect((calls[1]!.body as { title: string }).title).toBe('fix: mine');
  });

  it('auto-merge: on, or merge now when already green, or none on a repo without it', async () => {
    let gql: (b: unknown) => [number, unknown] = () => [200, { data: {} }];
    const { p, calls } = make({ 'POST /graphql': (b) => gql(b) });
    expect(await p.autoMerge(pr)).toBe('on');
    expect(calls[0]!.body).toMatchObject({ variables: { id: 'PR_7', method: 'REBASE' } });
    gql = () => [200, { errors: [{ message: 'Pull request Pull request is in clean status' }] }];
    expect(await p.autoMerge(pr)).toBe('now');
    gql = () => [
      200,
      { errors: [{ message: 'Pull request Auto merge is not allowed for this repository' }] },
    ];
    expect(await p.autoMerge(pr)).toBe('none');
    gql = () => [200, { errors: [{ message: 'Resource not accessible by integration' }] }];
    await expect(p.autoMerge(pr)).rejects.toThrow(/not accessible/);
  });

  it('merging by hand goes to the merge queue where main has one, and waits where GitHub says not yet', async () => {
    let put: [number, unknown] = [405, { message: 'Changes must be made through the merge queue' }];
    const { p, calls } = make({
      'PUT /repos/o/r/pulls/7/merge': () => put,
      'POST /graphql': [200, { data: {} }],
    });
    expect(await p.mergeNow(pr)).toBe(true);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'PUT /repos/o/r/pulls/7/merge',
      'POST /graphql',
    ]);
    expect(String((calls[1]!.body as { query: string }).query)).toMatch(/enqueuePullRequest/);
    expect(calls[0]!.body).toEqual({ merge_method: 'rebase' });
    put = [
      405,
      { message: 'At least 1 approving review is required by reviewers with write access.' },
    ];
    expect(await p.mergeNow(pr)).toBe(false);
    put = [500, { message: 'boom' }];
    await expect(p.mergeNow(pr)).rejects.toThrow(/boom/);
  });

  it('waits through the queue to the merge', async () => {
    const on = { autoMergeRequest: { enabledAt: 't' } };
    const { p } = make(
      {
        'POST /graphql': states(
          node(on, rollup('PENDING')),
          node(
            { ...on, mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 1 } },
            rollup('SUCCESS'),
          ),
          node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'abcdef1234567890' } }),
        ),
      },
      ['--wait'],
    );
    expect(await stopOf(p.wait(pr, 'on', 0))).toMatchObject({
      code: EXIT.ok,
      line: 'PR MERGED: https://github.com/o/r/pull/7 (abcdef123456)',
    });
  });

  it('green with auto-merge on but left out of the queue: enqueues it after a grace poll, once', async () => {
    const on = { autoMergeRequest: { enabledAt: 't' } };
    let n = 0;
    const seq = [
      node(on, rollup('PENDING')),
      node(on, rollup('SUCCESS')),
      node(on, rollup('SUCCESS')),
      node(
        { ...on, mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 1 } },
        rollup('SUCCESS'),
      ),
      node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'abcdef1234567890' } }),
    ];
    const { p, calls } = make(
      {
        'POST /graphql': (b) =>
          /enqueuePullRequest/.test(String((b as { query: string }).query))
            ? [200, { data: {} }]
            : [200, { data: { repository: { pullRequest: seq[Math.min(n++, seq.length - 1)] } } }],
      },
      ['--wait'],
    );
    const lines: string[] = [];
    const log = console.log;
    console.log = (s: string) => lines.push(s);
    try {
      expect(await stopOf(p.wait(pr, 'on', 0))).toMatchObject({ code: EXIT.ok });
    } finally {
      console.log = log;
    }
    const kinds = calls.map((c) =>
      /enqueuePullRequest/.test(String((c.body as { query: string }).query)) ? 'enqueue' : 'state',
    );
    expect(kinds).toEqual(['state', 'state', 'state', 'enqueue', 'state', 'state']);
    expect(lines.join('\n')).toMatch(/checks green, auto-merge on, not in the merge queue/);
    expect(lines.join('\n')).not.toMatch(/checks running[\s\S]*checks green[\s\S]*checks running/);
  });

  it('green and left out with --no-auto: only watches; a failed enqueue is said once and retried', async () => {
    const on = { autoMergeRequest: { enabledAt: 't' } };
    const green = node(on, rollup('SUCCESS'));
    const merged = node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'ff' } });
    const isEnq = (b: unknown) => /enqueuePullRequest/.test(String((b as { query: string }).query));
    let n = 0;
    const seq = [green, green, green, merged];
    const watch = make({
      'POST /graphql': () => [
        200,
        { data: { repository: { pullRequest: seq[Math.min(n++, 3)] } } },
      ],
    });
    expect(await stopOf(watch.p.wait(pr, 'off', 0))).toMatchObject({ code: EXIT.ok });
    expect(watch.calls.some((c) => isEnq(c.body))).toBe(false);

    n = 0;
    const seq2 = [green, green, green, green, green, merged];
    const lines: string[] = [];
    const log = console.log;
    console.log = (s: string) => lines.push(s);
    const failing = make({
      'POST /graphql': (b) =>
        isEnq(b)
          ? [200, { errors: [{ message: 'Pull request is not mergeable yet' }] }]
          : [200, { data: { repository: { pullRequest: seq2[Math.min(n++, 5)] } } }],
    });
    try {
      expect(await stopOf(failing.p.wait(pr, 'on', 0))).toMatchObject({ code: EXIT.ok });
    } finally {
      console.log = log;
    }
    expect(failing.calls.filter((c) => isEnq(c.body))).toHaveLength(2);
    expect(lines.filter((l) => /couldn't add it/.test(l))).toHaveLength(1);
  });

  it('a queue exit that turns out to be the merge is not red', async () => {
    const t = '2026-12-09T10:00:00Z';
    const { p } = make(
      {
        'POST /graphql': states(
          node({ autoMergeRequest: { enabledAt: t } }, rollup('SUCCESS')),
          node(events(enabled(t), removed(t, 'MERGED')), rollup('SUCCESS')),
          node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'ff' } }),
        ),
      },
      ['--wait'],
    );
    expect(await stopOf(p.wait(pr, 'on', 0))).toMatchObject({ code: EXIT.ok });
  });

  it('reports a red merge group (asked twice), a hold, a conflict', async () => {
    const t = '2026-12-09T10:00:00Z';
    const out = node(events(enabled(t), removed(t)), rollup('SUCCESS'));
    const first = make(
      { 'POST /graphql': states(node({ autoMergeRequest: { enabledAt: t } }), out) },
      ['--wait'],
    );
    expect(await stopOf(first.p.wait(pr, 'on', 0))).toMatchObject({
      code: EXIT.red,
      line: expect.stringMatching(/^PR RED: .*left the merge queue/),
    });
    expect(first.calls).toHaveLength(3);
    let { p } = make(
      {
        'POST /graphql': states(
          node(events(enabled(t), disabled(t, 'a-maintainer')), rollup('PENDING')),
        ),
      },
      ['--wait'],
    );
    expect(await stopOf(p.wait(pr, 'on', 0))).toMatchObject({
      code: EXIT.held,
      line: expect.stringMatching(/^PR HELD: .*a-maintainer/),
    });
    ({ p } = make({ 'POST /graphql': states(node({ mergeable: 'CONFLICTING' })) }, ['--wait']));
    expect(await stopOf(p.wait(pr, 'none', 0))).toMatchObject({
      code: EXIT.red,
      line: expect.stringMatching(/conflicts with main/),
    });
  });

  it('without auto-merge it merges once green, once', async () => {
    const { p, calls } = make(
      {
        'POST /graphql': states(
          node({}, rollup('PENDING')),
          node({}, rollup('SUCCESS')),
          node({}, rollup('SUCCESS')),
          node({ merged: true, state: 'MERGED', mergeCommit: { oid: 'ff' } }),
        ),
        'PUT /repos/o/r/pulls/7/merge': [200, { merged: true }],
      },
      ['--wait'],
    );
    expect(await stopOf(p.wait(pr, 'none', 0))).toMatchObject({ code: EXIT.ok });
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('with --no-auto it only watches: green is not a merge', async () => {
    const { p, calls } = make({ 'POST /graphql': states(node({}, rollup('SUCCESS'))) }, [
      '--no-auto',
      '--wait-max',
      '0.0002',
    ]);
    expect(await stopOf(p.wait(pr, 'off', 5))).toMatchObject({
      code: EXIT.waiting,
      line: expect.stringMatching(/waiting for someone to merge it/),
    });
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('gives up after --wait-max', async () => {
    const { p } = make(
      {
        'POST /graphql': states(node({ autoMergeRequest: { enabledAt: 't' } }, rollup('PENDING'))),
      },
      ['--wait-max', '0.0001'],
    );
    expect(await stopOf(p.wait(pr, 'on', 10))).toMatchObject({
      code: EXIT.waiting,
      line: expect.stringMatching(/^PR WAITING/),
    });
  });
});

describe('run, end to end against the fakes', () => {
  const t = '2026-12-09T10:00:00Z';
  const pr = { number: 7, html_url: 'https://github.com/o/r/pull/7', node_id: 'PR_7' };
  const roots: string[] = [];
  afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

  it('opens it with auto-merge', async () => {
    const x = setup();
    roots.push(x.root);
    const { p, calls } = x.make({
      'GET /repos/o/r/pulls': [200, []],
      'POST /repos/o/r/pulls': [201, pr],
      'POST /graphql': [200, { data: {} }],
    });
    expect(await stopOf(p.run())).toMatchObject({
      code: EXIT.ok,
      line: 'PR OPEN: https://github.com/o/r/pull/7 (auto-merge on)',
    });
    expect(x.git(x.bare, 'rev-parse', 'topic')).toBe(x.git(x.wt, 'rev-parse', 'HEAD'));
    expect(calls.map((c) => c.method + ' ' + c.path.split('?')[0])).toEqual([
      'GET /repos/o/r/pulls',
      'POST /repos/o/r/pulls',
      'POST /graphql',
    ]);
  });

  it('a held PR stays held when the branch is pushed again, unless --resume', async () => {
    const x = setup();
    roots.push(x.root);
    const routes = {
      'GET /repos/o/r/pulls': [200, [pr]] as [number, unknown],
      'PATCH /repos/o/r/pulls/7': [200, pr] as [number, unknown],
      'POST /graphql': [
        200,
        {
          data: {
            repository: { pullRequest: node(events(enabled(t), disabled(t, 'a-maintainer'))) },
          },
        },
      ] as [number, unknown],
    };
    let { p, calls } = x.make(routes);
    expect(await stopOf(p.run())).toMatchObject({
      code: EXIT.held,
      line: expect.stringMatching(/^PR HELD: .*updated; a-maintainer/),
    });
    expect(
      calls.filter((c) => /enablePullRequestAutoMerge/.test(JSON.stringify(c.body))),
    ).toHaveLength(0);
    ({ p, calls } = x.make(routes, ['--resume']));
    expect(await stopOf(p.run())).toMatchObject({ code: EXIT.ok });
    expect(
      calls.filter((c) => /enablePullRequestAutoMerge/.test(JSON.stringify(c.body))),
    ).toHaveLength(1);
  });

  it('--dry pushes nothing', async () => {
    const x = setup();
    roots.push(x.root);
    const { p, calls } = x.make({}, ['--dry']);
    expect(await stopOf(p.run())).toMatchObject({
      code: EXIT.ok,
      line: expect.stringMatching(/^PR DRY/),
    });
    expect(calls).toEqual([]);
    expect(() => x.git(x.bare, 'rev-parse', '--verify', '-q', 'topic')).toThrow();
  });
});

describe('badCommits', () => {
  const c = (subject: string, parents = 1) => ({ sha: 'abcdef1234', subject, parents });
  it('lets conventional commits through', () => {
    expect(badCommits([c('feat(web): x (abc)'), c('test(e2e): y'), c('Revert "fix: z"')])).toEqual(
      [],
    );
  });
  it('stops merges, fixups, WIP and other subjects, one line each', () => {
    const bad = badCommits([
      c('fix: a', 2),
      c('fixup! feat: b'),
      c('chore: wip'),
      c('chore(web): WIP on it'),
      c('wip'),
    ]);
    expect(bad).toHaveLength(5);
    expect(bad[0]).toMatch(/merge commit/);
    expect(bad[1]).toMatch(/autosquash/);
    expect(bad[2]).toMatch(/WIP commit/);
    expect(bad[3]).toMatch(/WIP commit/);
    expect(bad[4]).toMatch(/not a conventional commit/);
  });
});
