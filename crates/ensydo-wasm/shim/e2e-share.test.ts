/**
 * e2e-share.ts: counting a Playwright report, reading a trace's page errors and grouping the
 * failures by cause. Runs with the shim's tests (`pnpm exec vitest run --root crates/ensydo-wasm/shim`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cause,
  collect,
  startTable,
  startTimes,
  summary,
  traceErrors,
  type Failure,
} from './e2e-share.ts';

const trace = [
  JSON.stringify({ type: 'console', messageType: 'log', text: 'hello' }),
  JSON.stringify({ type: 'console', messageType: 'error', text: 'boom\nat x' }),
  JSON.stringify({
    type: 'event',
    method: 'pageError',
    params: {
      error: {
        error: {
          name: 'NotPorted',
          message: 'Not ported to Rust yet: sync/engine.ts SyncEngine.x (crates/ensydo-wasm)',
        },
      },
    },
  }),
  JSON.stringify({ type: 'console', messageType: 'error', text: 'boom' }),
  'not json "console"',
].join('\n');

describe('e2e-share', () => {
  it("reads a trace's uncaught errors and console errors, once each", () => {
    expect(traceErrors(trace)).toEqual([
      'boom',
      'NotPorted: Not ported to Rust yet: sync/engine.ts SyncEngine.x (crates/ensydo-wasm)',
    ]);
  });

  it('counts a report and keeps each failure with its page errors', () => {
    const report = {
      suites: [
        {
          title: 'a.spec.ts',
          file: 'a.spec.ts',
          specs: [
            { title: 'passes', file: 'a.spec.ts', tests: [{ status: 'expected', results: [] }] },
            { title: 'flakes', file: 'a.spec.ts', tests: [{ status: 'flaky', results: [] }] },
            { title: 'skips', file: 'a.spec.ts', tests: [{ status: 'skipped', results: [] }] },
          ],
          suites: [
            {
              title: 'group',
              specs: [
                {
                  title: 'fails',
                  file: 'a.spec.ts',
                  tests: [
                    {
                      status: 'unexpected',
                      results: [
                        { status: 'failed', error: { message: '\u001b[31mfirst\u001b[39m' } },
                        {
                          status: 'failed',
                          error: { message: '\n  expect(x).toBeVisible() failed\nmore' },
                          attachments: [
                            { name: 'trace', path: '/repo/apps/web/test-results/fails/trace.zip' },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const dir = mkdtempSync(join(tmpdir(), 'e2e-share-'));
    mkdirSync(join(dir, 'fails'));
    writeFileSync(join(dir, 'fails/trace.zip'), '');
    const read: string[] = [];
    const shard = collect(report, dir, (p) => (read.push(p), trace));
    // The test container's path, found in the copy of its test-results.
    expect(read).toEqual([join(dir, 'fails/trace.zip')]);
    expect(shard).toMatchObject({ passed: 1, flaky: 1, skipped: 1, failed: 1 });
    expect(shard.failures).toEqual([
      {
        test: 'a.spec.ts › group › fails',
        error: '  expect(x).toBeVisible() failed',
        page: traceErrors(trace),
      },
    ]);
  });

  it('names the cause: a shim gap, a kernel panic, what a port threw, a page error, else the test', () => {
    const f = (page: string[], error = 'expect failed'): Failure => ({ test: 't', error, page });
    expect(cause(f(['boom', 'NotPorted: Not ported to Rust yet: hlc.ts Hlc.x (crates)']))).toBe(
      'shim gap: hlc.ts Hlc.x',
    );
    expect(cause(f(['RuntimeError: unreachable executed']))).toBe(
      'kernel panic: RuntimeError: unreachable executed',
    );
    expect(
      cause(f(['x', 'ensydo-rust: account.ts openPasswordKeys threw WrongPassphraseError'])),
    ).toBe('kernel error: account.ts openPasswordKeys threw WrongPassphraseError');
    expect(cause(f(['Failed to load resource: 404', 'TypeError: x is undefined']))).toBe(
      'page error: TypeError: x is undefined',
    );
    expect(cause(f(['Failed to load resource: 404']))).toBe('test only: expect failed');
  });

  it('sums the shards into the pass share and a table of causes, most tests first', () => {
    const fail = (test: string, error: string): Failure => ({ test, error, page: [] });
    const text = summary([
      { passed: 6, flaky: 1, failed: 1, skipped: 0, failures: [fail('a', 'x')] },
      { passed: 0, flaky: 0, failed: 2, skipped: 3, failures: [fail('b', 'y'), fail('c', 'y')] },
    ]);
    expect(text).toContain('7/10 passed (70.0 %)');
    expect(text).toContain('1 of them only on the retry, 3 skipped');
    expect(text.indexOf('| 2 | test only: y | b |')).toBeLessThan(
      text.indexOf('| 1 | test only: x | a |'),
    );
  });

  it("reads start-bench's medians and sets TS and Rust side by side", () => {
    const log = (painted: number) =>
      [
        'phone app first start: painted 900 · Inbox 950',
        `phone app (median of 8): js 100 · boot 120 · unlocked 300 · painted ${painted} · rows 25 · files before painted 130`,
        `desktop web (median of 8): js 50 · painted ${painted / 2}`,
      ].join('\n');
    expect(startTimes(log(400)).get('phone app')?.get('files before painted')).toBe(130);
    const table = startTable(log(400), log(700));
    expect(table).toContain('| phone app | painted | 400 | 700 | +300 |');
    expect(table).toContain('| desktop web | painted | 200 | 350 | +150 |');
    expect(table).toContain('| phone app | js | 100 | 100 | +0 |');
    expect(startTable('', log(1))).toContain('No start times');
  });
});
