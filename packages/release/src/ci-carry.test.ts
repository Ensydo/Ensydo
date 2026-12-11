import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Gitea } from './gitea.ts';
import { ciNote } from './land.ts';
import { ciRed, ciRedTitle } from './main-red.ts';
import { carries, DEV_CHECK } from './steps.ts';

/**
 * CI's check carries over a dev check's pass (ehd0niD0): dev/dev-check-status.sh sets the
 * `dev-check` status only for a commit whose check and unit were green, and ci.yaml's `check` job
 * skips only the work they covered, keeping its own status.
 */
const root = new URL('../../../', import.meta.url).pathname;
const script = join(root, 'dev/dev-check-status.sh');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

/** A dev-check.sh result line (its `result`: jq -c, keys in this order). */
const line = (sha: string, check: string, result: string) =>
  JSON.stringify({ label: 'after', sha, check, result, minutes: 3 });

/** Runs the script on these result lines with a stand-in curl; what curl was called with. */
function mark(lines: string[], sha = A, curlExit = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-check-status-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls');
  writeFileSync(
    join(bin, 'curl'),
    `#!/bin/sh\nfor a; do printf '%s\\n' "$a"; done >> '${calls}'\nexit ${curlExit}\n`,
  );
  chmodSync(join(bin, 'curl'), 0o755);
  const results = join(dir, 'results.jsonl');
  writeFileSync(results, lines.map((l) => l + '\n').join(''));
  const r = spawnSync('bash', [script, results, sha], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      TOKEN: 't0ken',
      API: 'https://gitea.test/api/v1/repos/o/r',
      RUN_ID: '42',
      GITHUB_SERVER_URL: 'https://gitea.test',
      GITHUB_REPOSITORY: 'o/r',
    },
  });
  const args = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
  return { code: r.status, out: r.stdout, args };
}

describe('dev/dev-check-status.sh', () => {
  it('marks the commit once check and unit are both green on it', () => {
    const r = mark([line(A, 'check', 'green'), line(A, 'e2e', 'red'), line(A, 'unit', 'green')]);
    expect(r.code).toBe(0);
    expect(r.args).toContain(`https://gitea.test/api/v1/repos/o/r/statuses/${A}`);
    const body = JSON.parse(r.args[r.args.indexOf('-d') + 1]!);
    expect(body).toEqual({
      state: 'success',
      context: DEV_CHECK,
      description: 'check and unit green (dev check run 42)',
      target_url: 'https://gitea.test/o/r/actions/runs/42',
    });
  });

  it('leaves no mark unless both passed on that very commit', () => {
    for (const lines of [
      [line(A, 'check', 'green')],
      [line(A, 'check', 'green'), line(A, 'unit', 'red')],
      [line(A, 'check', 'preempted'), line(A, 'unit', 'green')],
      [line(A, 'check', 'green'), line(B, 'unit', 'green')],
      [],
    ]) {
      const r = mark(lines);
      expect(r.code).toBe(0);
      expect(r.args).toEqual([]);
    }
  });

  it("doesn't fail the dev check when the status can't be set", () => {
    const r = mark([line(A, 'check', 'green'), line(A, 'unit', 'green')], A, 22);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/couldn't set the dev-check status/);
  });
});

/** ci.yaml's `check` job's steps: name → its lines. */
function checkSteps() {
  const ci = readFileSync(join(root, '.gitea/workflows/ci.yaml'), 'utf8');
  const job = ci.split(/\n {2}check:\n/)[1]!.split(/\n {2}\S[^\n]*:\n/)[0]!;
  const steps = new Map<string, string>();
  for (const part of job.split(/\n {6}- name: /).slice(1))
    steps.set(part.split('\n')[0]!.trim(), part);
  return { job, steps };
}

describe("ci.yaml's check", () => {
  const CARRIED = "if: steps.carry.outputs.carried != 'true'";

  it('skips only the work a dev check covered when it carries over', () => {
    const { steps } = checkSteps();
    const gated = [...steps].filter(([, s]) => s.includes(CARRIED)).map(([n]) => n);
    expect(gated).toEqual([
      'Cache the pnpm store',
      'Install',
      'Check',
      'Wait for Postgres and S3',
      'Test',
    ]);
    // pnpm check and the tests are what dev-check.sh's check and unit run.
    expect(steps.get('Check')).toMatch(/run: pnpm check$/m);
    expect(steps.get('Test')).toMatch(/run: pnpm test:coverage$/m);
    const devCheck = readFileSync(join(root, 'dev/dev-check.sh'), 'utf8');
    expect(devCheck).toMatch(/check\) pnpm_check check 'pnpm check'/);
    expect(devCheck).toMatch(/unit\) pnpm_check unit '[^']*pnpm test:coverage'/);
    expect(devCheck).toMatch(/dev-check-status\.sh" "\$out\/results\.jsonl" "\$sha"/);
  });

  it('asks for the carry on pushes only, after the commit messages, and never fails on it', () => {
    const { steps } = checkSteps();
    const names = [...steps.keys()];
    const carry = names.find((n) => steps.get(n)!.includes('id: carry'))!;
    expect(names.indexOf(carry)).toBeGreaterThan(names.indexOf('Commit messages'));
    const s = steps.get(carry)!;
    expect(s).toMatch(/if: github\.event_name == 'push'/);
    expect(s).toMatch(/cli\.ts ci-carry "\$GITHUB_SHA" \|\| echo "carried=false"/);
    // The token through env, never in run: text (CLAUDE.md, secrets in workflows).
    expect(s).toMatch(/TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
    expect(s.split('run:')[1]).not.toMatch(/secrets\./);
  });

  it('keeps its own status: the job itself is never skipped', () => {
    const { job } = checkSteps();
    expect(job).not.toMatch(/^ {4}if:/m);
  });
});

describe('carries', () => {
  it('is a green dev-check, nothing else', () => {
    expect(carries([{ context: DEV_CHECK, status: 'success' }])).toBe(true);
    expect(carries([{ context: DEV_CHECK, status: 'failure' }])).toBe(false);
    expect(carries([{ context: 'CI / check (push)', status: 'success' }])).toBe(false);
    expect(carries([])).toBe(false);
  });
});

describe("dev/land's LAND OK line", () => {
  it('says whether CI was waited for or carried over', () => {
    expect(ciNote(true, false)).toBe(', CI green');
    expect(ciNote(true, true)).toMatch(/carried over/);
    expect(ciNote(false, false)).toBe('');
  });
});

/** Gitea as ciRed reads it: ci.yaml runs (newest first) and their jobs. */
function ciGitea(
  runs: { id: number; conclusion: string | null; event?: string; branch?: string }[],
  red: string[] = ['image'],
) {
  return {
    web: 'https://gitea.test/o/r',
    async get(path: string) {
      if (path.startsWith('/actions/workflows/ci.yaml/runs'))
        return {
          workflow_runs: runs.map((r) => ({
            id: r.id,
            event: r.event ?? 'push',
            status: r.conclusion ? 'completed' : 'in_progress',
            conclusion: r.conclusion,
            head_branch: r.branch ?? 'main',
            head_sha: String(r.id).repeat(40).slice(0, 40),
            html_url: `https://gitea.test/o/r/actions/runs/${r.id}`,
          })),
        };
      if (/\/actions\/runs\/\d+\/jobs/.test(path))
        return {
          jobs: ['check', 'site', 'image', 'selfhost'].map((name, i) => ({
            id: i,
            name,
            status: 'completed',
            conclusion: red.includes(name)
              ? 'failure'
              : name === 'selfhost'
                ? 'skipped'
                : 'success',
          })),
        };
      throw new Error(`no GET ${path}`);
    },
  } as unknown as Gitea;
}

function tasks(list: object[]) {
  const calls: string[][] = [];
  const fn = (args: string[]) => {
    calls.push(args);
    if (args[0] === 'ls') return JSON.stringify(list);
    if (args[0] === 'add')
      return JSON.stringify({ code: 'NEWTASK1', url: 'https://app.ensydo.com/t/NEWTASK1' });
    return '';
  };
  return { fn, calls };
}

describe('ciRed', () => {
  it("files a task for the newest finished push's red run, at the top of Todo, and returns 6", async () => {
    const t = tasks([]);
    const out: string[] = [];
    // 9 still runs, 8 was cancelled, 7 is a pull request's: 6 is the newest that counts.
    const g = ciGitea([
      { id: 9, conclusion: null },
      { id: 8, conclusion: 'cancelled' },
      { id: 7, conclusion: 'failure', event: 'pull_request' },
      { id: 6, conclusion: 'failure' },
      { id: 5, conclusion: 'success' },
    ]);
    expect(await ciRed(g, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(6);
    const add = t.calls.find((c) => c[0] === 'add')!;
    expect(add.slice(0, 7)).toEqual([
      'add',
      `${ciRedTitle('main')} image on 66666666`,
      '--list',
      'Agents',
      '--section',
      'Todo',
      '--top',
    ]);
    expect(add[add.indexOf('--body') + 1]).toContain('https://gitea.test/o/r/actions/runs/6');
    expect(out).toEqual([
      `CI-RED NEW https://app.ensydo.com/t/NEWTASK1 ${ciRedTitle('main')} image on 66666666`,
    ]);
  });

  it('says nothing more once a newer push is green, or before any finished', async () => {
    for (const runs of [
      [
        { id: 7, conclusion: 'success' },
        { id: 6, conclusion: 'failure' },
      ],
      [{ id: 7, conclusion: null }],
    ]) {
      const t = tasks([]);
      const out: string[] = [];
      expect(await ciRed(ciGitea(runs), { ensydo: t.fn, log: (l) => out.push(l) })).toBe(0);
      expect(t.calls.filter((c) => c[0] !== 'ls')).toEqual([]);
      expect(out[0]).toMatch(/^CI-(GREEN 77777777|RED NONE)/);
    }
  });

  it('ticks the open task off once a newer push is green, so a later red gets a new one', async () => {
    const open = { code: 'OPEN0001', title: `${ciRedTitle('main')} image on 55555555` };
    const t = tasks([open]);
    const out: string[] = [];
    const g = ciGitea([
      { id: 7, conclusion: 'success' },
      { id: 6, conclusion: 'failure' },
    ]);
    expect(await ciRed(g, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(0);
    expect(t.calls.filter((c) => c[0] !== 'ls').map((c) => c.slice(0, 2))).toEqual([
      ['comment', 'OPEN0001'],
      ['done', 'OPEN0001'],
    ]);
    expect(out[0]).toMatch(/^CI-GREEN 77777777 .*ticked off .*OPEN0001/);
  });

  it('comments on the open task once per run, and leaves done ones alone', async () => {
    const open = {
      code: 'OPEN0001',
      title: `${ciRedTitle('main')} check on 55555555`,
      body: 'run https://gitea.test/o/r/actions/runs/5',
    };
    const g = ciGitea([{ id: 6, conclusion: 'failure' }], ['check', 'image']);
    const t = tasks([
      { ...open, title: `${ciRedTitle('main')} old`, done: true, code: 'DONE0001' },
      open,
    ]);
    const out: string[] = [];
    expect(await ciRed(g, { ensydo: t.fn, log: (l) => out.push(l) })).toBe(0);
    const c = t.calls.find((x) => x[0] === 'comment')!;
    expect(c[1]).toBe('OPEN0001');
    expect(c[2]).toMatch(/^Still red: .*runs\/6.*check, image/s);
    expect(out[0]).toMatch(/^CI-RED UPDATED .*OPEN0001/);

    const seen = tasks([{ ...open, comments: [{ body: c[2] }] }]);
    expect(await ciRed(g, { ensydo: seen.fn, log: (l) => out.push(l) })).toBe(0);
    expect(seen.calls.map((x) => x[0])).toEqual(['ls']);
    expect(out[1]).toMatch(/^CI-RED KNOWN/);
  });

  it('dry: says what it would file', async () => {
    const t = tasks([]);
    const out: string[] = [];
    expect(
      await ciRed(ciGitea([{ id: 6, conclusion: 'failure' }]), {
        ensydo: t.fn,
        dry: true,
        log: (l) => out.push(l),
      }),
    ).toBe(6);
    expect(t.calls.map((x) => x[0])).toEqual(['ls']);
    expect(out.at(-1)).toMatch(/^CI-RED NEW \(dry\)/);
  });
});
