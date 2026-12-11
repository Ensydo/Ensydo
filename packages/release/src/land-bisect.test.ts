import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  bisect,
  maxProbes,
  partsArgs,
  partsLine,
  pickStack,
  redsOf,
  type Remote,
} from './land-bisect.ts';
import type { RedParts } from './land-logic.ts';

describe('redsOf (BZMQnkB9)', () => {
  const parts = { checks: ['check', 'unit'], tests: ['a.spec.ts:12 opens', 'b.spec.ts:3 closes'] };
  const res = (check: string, result: string, failures?: string[]) => ({
    label: 'after',
    check,
    result,
    ...(failures ? { failures } : {}),
  });

  it('reads the red parts of a probe, a test by file and title (its line may move)', () => {
    expect(
      redsOf(
        {
          code: 1,
          url: 'u',
          results: [
            res('check', 'green'),
            res('unit', 'red'),
            res('e2e', 'red', ['a.spec.ts:14 opens', 'a.spec.ts:40 another test']),
            { label: 'before', check: 'e2e', result: 'red', failures: ['b.spec.ts:3 closes'] },
          ],
        },
        parts,
      ),
    ).toEqual({ checks: ['unit'], tests: ['a.spec.ts:12 opens'] });
    expect(
      redsOf(
        {
          code: 0,
          url: 'u',
          results: [res('check', 'green'), res('unit', 'green'), res('e2e', 'green')],
        },
        parts,
      ),
    ).toEqual({ checks: [], tests: [] });
  });

  it("can't tell: the run didn't finish, a check has no green or red, e2e red without a test", () => {
    const ok = [res('check', 'green'), res('unit', 'green')];
    for (const r of [
      { code: 3, results: [...ok, res('e2e', 'green')] },
      { code: 4, results: [] },
      { code: 1, results: [res('check', 'timeout'), res('unit', 'green'), res('e2e', 'green')] },
      { code: 1, results: [res('unit', 'green'), res('e2e', 'green')] },
      { code: 1, results: [...ok] },
      { code: 1, results: [...ok, res('e2e', 'error')] },
      { code: 1, results: [...ok, res('e2e', 'red')] },
      { code: 1, results: [...ok, res('e2e', 'red', [])] },
    ])
      expect(redsOf({ ...r, url: '' }, parts)).toBeNull();
    // only the e2e parts: check results don't matter
    expect(
      redsOf(
        { code: 1, url: '', results: [res('e2e', 'green')] },
        { checks: [], tests: parts.tests },
      ),
    ).toEqual({ checks: [], tests: [] });
  });

  it('names the checks remote-check runs and the parts in one line', () => {
    expect(partsArgs(parts)).toEqual(['check', 'unit', 'e2e:e2e/a.spec.ts,e2e/b.spec.ts']);
    expect(partsArgs({ checks: ['unit'], tests: [] })).toEqual(['unit']);
    expect(partsLine(parts)).toBe('check; unit; a.spec.ts:12 opens; b.spec.ts:3 closes');
  });

  it('bounds the probes by the batch size', () => {
    expect([2, 3, 4, 5, 8].map(maxProbes)).toEqual([2, 3, 3, 4, 4]);
  });
});

describe('bisect (BZMQnkB9)', () => {
  const prefixes = ['p0', 'p1', 'p2', 'p3'];
  const names = ['b', 'c', 'd'];
  const red = (o: Partial<RedParts> = {}): RedParts => ({
    checks: [],
    tests: ['x.spec.ts:1 x'],
    again: true,
    mainGreen: true,
    urls: ['run/1', 'run/2'],
    ...o,
  });
  /** A probe answering from `answers` (commit → red parts, or a remote-check exit / throw). */
  const probing = (answers: Record<string, string[] | number | Error>) => {
    const asked: string[] = [];
    const probe = async (sha: string, args: string[]): Promise<Remote> => {
      asked.push(sha);
      const a = answers[sha] ?? [];
      if (a instanceof Error) throw a;
      if (typeof a === 'number') return { code: a, results: [], url: `run/${sha}` };
      const results: Remote['results'] = args.map((arg) =>
        arg.startsWith('e2e:')
          ? {
              label: 'after',
              check: 'e2e',
              result: a.some((p) => p.includes('.spec.ts')) ? 'red' : 'green',
              failures: a.filter((p) => p.includes('.spec.ts')),
            }
          : { label: 'after', check: arg, result: a.includes(arg) ? 'red' : 'green' },
      );
      return { code: a.length ? 1 : 0, results, url: `run/${sha}` };
    };
    return { asked, probe };
  };
  const run = (parts: RedParts, answers: Record<string, string[] | number | Error>) => {
    const p = probing(answers);
    const log: string[] = [];
    return bisect({
      prefixes,
      base: 'main',
      names,
      parts,
      probe: p.probe,
      log: (l) => log.push(l),
    }).then((v) => ({ v, asked: p.asked, log }));
  };

  it('finds the member that turned the stack red, with the green prefix before it', async () => {
    const { v, asked, log } = await run(red(), { p2: ['x.spec.ts:1 x'], p3: ['x.spec.ts:1 x'] });
    expect(asked).toEqual(['p1', 'p2']);
    expect(v).toMatchObject({ kind: 'member', index: 1, green: 'p1', probes: 2 });
    expect(log).toEqual([
      'bisect: 1 of 3 (ours + b): green, run/p1',
      'bisect: 2 of 3 (ours + b, c): red, run/p2',
    ]);
  });

  it('the last member with e2e red twice: no probe of the whole stack again', async () => {
    const { v, asked } = await run(red(), {});
    expect(asked).toEqual(['p1', 'p2']);
    expect(v).toMatchObject({
      kind: 'member',
      index: 2,
      green: 'p2',
      why: 'the batch was red with d (run/1, run/2), green before it (run/p2): x.spec.ts:1 x',
    });
  });

  it('a check kind ran once: the whole stack again before blaming the last member', async () => {
    const { v, asked, log } = await run(red({ checks: ['unit'], tests: [] }), { p3: ['unit'] });
    expect(asked).toEqual(['p1', 'p2', 'p3']);
    expect(v).toMatchObject({ kind: 'member', index: 2, why: expect.stringContaining('(run/p3)') });
    expect(log.at(-1)).toBe('bisect: 3 of 3 (ours + b, c, d: the whole stack): red, run/p3');
    const again = await run(red({ checks: ['unit'], tests: [] }), { p3: 4 });
    expect(again.v).toMatchObject({
      kind: 'unknown',
      why: expect.stringMatching(/whole stack again/),
    });
  });

  it("ours red: main's commit decides between the leader and main's own", async () => {
    const all = ['x.spec.ts:1 x', 'unit'];
    const ours = await run(red({ checks: ['unit'] }), { p0: all, p1: all, main: ['unit'] });
    expect(ours.asked).toEqual(['p1', 'p0', 'main']);
    expect(ours.v).toMatchObject({
      kind: 'leader',
      reds: { checks: [], tests: ['x.spec.ts:1 x'] },
    });
    const mains = await run(red({ mainGreen: false }), {
      p0: ['x.spec.ts:1 x'],
      p1: ['x.spec.ts:1 x'],
      main: ['x.spec.ts:9 x'],
    });
    expect(mains.v).toMatchObject({ kind: 'main', probes: 3 });
    const gone = await run(red({ mainGreen: false }), {
      p0: ['x.spec.ts:1 x'],
      p1: ['x.spec.ts:1 x'],
      main: 2,
    });
    expect(gone.v).toMatchObject({
      kind: 'unknown',
      why: "main's commit: the probe couldn't run or tell",
    });
    // the recheck ran on main: no probe there
    const known = await run(red(), { p0: ['x.spec.ts:1 x'], p1: ['x.spec.ts:1 x'] });
    expect(known.asked).toEqual(['p1', 'p0']);
    expect(known.v.kind).toBe('leader');
  });

  it("a probe that can't run or tell ends it, a throw included", async () => {
    const { v, log } = await run(red(), { p1: new Error('push refused') });
    expect(v).toEqual({
      kind: 'unknown',
      why: "the probe of ours + b couldn't run or tell",
      probes: 1,
    });
    expect(log).toEqual(["bisect: 1 of 3 (ours + b): couldn't tell (push refused), no run"]);
    const thrown = await bisect({
      prefixes,
      base: 'main',
      names,
      parts: red(),
      probe: () => Promise.reject('not an Error'),
      log: () => {},
    });
    expect(thrown.kind).toBe('unknown');
  });
});

describe('pickStack: the prefixes of a real stack (BZMQnkB9)', () => {
  const root = mkdtempSync(join(tmpdir(), 'land-bisect-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  it('records the commit after each pick that applied and leaves out what conflicts', () => {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 'T');
    const commit = (file: string, text: string) => {
      writeFileSync(join(root, file), text);
      git('add', file);
      git('commit', '-q', '-m', `feat: ${file} ${text}`);
      return git('rev-parse', 'HEAD');
    };
    const base = commit('shared.txt', 'base\n');
    const branch = (name: string, ...files: [string, string][]) => {
      git('checkout', '-q', '-b', name, base);
      let last = base;
      for (const [f, t] of files) last = commit(f, t);
      return `${base}..${last}`;
    };
    const ours = branch('ours', ['ours.txt', '1'], ['ours.txt', '2']);
    const m1 = branch('m1', ['m1.txt', 'x']);
    const clash = branch('clash', ['shared.txt', 'theirs\n']);
    const clash2 = branch('clash2', ['shared.txt', 'other\n']);
    const m3 = branch('m3', ['m3.txt', 'y']);
    git('checkout', '-q', '--detach', base);
    const log: string[] = [];
    const s = pickStack(root, [ours, m1, clash, clash2, m3], (l) => log.push(l))!;
    expect(s.took).toEqual([true, true, false, true]);
    expect(s.prefixes).toHaveLength(4);
    expect(s.prefixes.at(-1)).toBe(git('rev-parse', 'HEAD'));
    const files = (c: string) => git('ls-tree', '--name-only', c).split('\n').sort();
    expect(files(s.prefixes[0]!)).toEqual(['ours.txt', 'shared.txt']);
    expect(files(s.prefixes[1]!)).toEqual(['m1.txt', 'ours.txt', 'shared.txt']);
    expect(git('show', `${s.prefixes[2]!}:shared.txt`)).toBe('theirs');
    expect(files(s.prefixes[3]!)).toEqual(['m1.txt', 'm3.txt', 'ours.txt', 'shared.txt']);
    // each prefix is the one before plus its member's commits
    expect(git('rev-list', '--count', `${base}..${s.prefixes[0]!}`)).toBe('2');
    for (let i = 1; i < 4; i++)
      expect(git('rev-parse', `${s.prefixes[i]!}~1`)).toBe(s.prefixes[i - 1]);
    expect(log[3]).toMatch(/doesn't apply$/);
    expect(git('status', '--porcelain')).toBe('');
    // a member that doesn't apply: ours alone
    git('checkout', '-q', '--detach', base);
    expect(pickStack(root, [clash, clash2])).toMatchObject({ took: [false] });
    // ours don't apply: no stack
    git('checkout', '-q', '--detach', clash.split('..')[1]!);
    expect(pickStack(root, [clash2, m1])).toBeNull();
  });
});
