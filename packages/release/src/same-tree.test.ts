import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeFetch } from './fake-fetch.ts';
import { find, main, notReusable, prOf, WORKFLOW, type Run } from './same-tree.ts';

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
    expect(got.why).toEqual([`no passed pull request run of tree ${other.slice(0, 12)}`]);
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
