import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const script = new URL('../../../crates/dev/perf-check.mjs', import.meta.url).pathname;
const { entries } = JSON.parse(
  readFileSync(new URL('../../../crates/perf-baseline.json', import.meta.url), 'utf8'),
) as { entries: Record<string, { us: number; bytes: number }> };
const dir = mkdtempSync(join(tmpdir(), 'perf-check-'));
afterAll(() => rmSync(dir, { recursive: true }));

type Change = (key: string) => { us?: number; bytes?: number; gone?: boolean };

/** A run's measurements: the baseline's, times what `change` says for a key. */
function run(name: string, change: Change = () => ({})) {
  const file = join(dir, name);
  const lines = Object.entries(entries).flatMap(([key, e]) => {
    const { us = 1, bytes = 1, gone } = change(key);
    return gone ? [] : [JSON.stringify({ key, us: e.us * us, bytes: Math.round(e.bytes * bytes) })];
  });
  writeFileSync(file, lines.join('\n'));
  return file;
}

/** The rounds of a run, all in one file as perf-run.sh leaves them. */
function rounds(name: string, times: number[]) {
  const file = join(dir, name);
  const each = times.map((us, i) =>
    readFileSync(
      run(`${name}-${i}`, (k) => ({ us: k === memory ? us : 1 })),
      'utf8',
    ),
  );
  writeFileSync(file, each.join('\n'));
  return file;
}

function check(now: string, reference: string) {
  const env = { ...process.env, GITHUB_STEP_SUMMARY: '' };
  const { status, stdout } = spawnSync(process.execPath, [script, now, reference], {
    env,
    encoding: 'utf8',
  });
  return { status, stdout };
}

const memory = 'memory/100000/core';

describe('the performance guard', () => {
  it('passes on a slow runner, where both commits are slow (xDzlhfj8)', () => {
    const slow: Change = () => ({ us: 1.6 });
    expect(check(run('now', slow), run('ref', slow)).status).toBe(0);
  });

  it('fails on a slower start that a fast runner would hide', () => {
    const now = run('now', (k) => ({ us: k === memory ? 0.9 : 0.6 }));
    const { status, stdout } = check(
      now,
      run('ref', () => ({ us: 0.6 })),
    );
    expect(status).toBe(1);
    expect(stdout).toMatch(/1 over the baseline, 0 missing/);
    expect(stdout).toContain(`| \`${memory}\` | µs |`);
  });

  // 30 December: 528, 529, 522 and 536 ms against 541, 539, 489 and 410.
  it('passes when one round of the baseline was lucky (xDzlhfj8)', () => {
    const now = rounds('now', [5.28, 5.29, 5.22, 5.36]);
    expect(check(now, rounds('ref', [5.41, 5.39, 4.89, 4.1])).status).toBe(0);
  });

  it('fails on a slowdown that one lucky round would hide', () => {
    const now = rounds('now', [1.4, 1.4, 1, 1.4]);
    expect(check(now, rounds('ref', [1, 1, 1, 1])).status).toBe(1);
  });

  it('compares bytes with the baseline', () => {
    const more: Change = (k) => ({ bytes: k === memory ? 1.3 : 1 });
    const { status, stdout } = check(run('now', more), run('ref', more));
    expect(status).toBe(1);
    expect(stdout).toContain(`| \`${memory}\` | bytes |`);
  });

  it('fails when a measurement is missing on either side', () => {
    const without: Change = (k) => ({ gone: k === memory });
    expect(check(run('now', without), run('ref')).stdout).toContain(`Missing: \`${memory}\``);
    expect(check(run('now'), run('ref', without)).stdout).toContain(
      `Missing: \`${memory} (reference)\``,
    );
    expect(check(run('now'), run('ref', without)).status).toBe(1);
  });
});
