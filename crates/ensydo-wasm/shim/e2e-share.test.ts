/**
 * e2e-share.ts: counting a Playwright report, reading a trace's page errors and grouping the
 * failures by cause. Runs with the shim's tests (`pnpm exec vitest run --root crates/ensydo-wasm/shim`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  callsTable,
  cause,
  collect,
  startTable,
  startTimes,
  summary,
  traceErrors,
  type Failure,
  type Shard,
} from './e2e-share.ts';

/** e2e/helpers.ts's attachment of a test's core calls, as the JSON report has it */
const calls = (c: Record<string, number>) => ({
  name: 'ensydo-core-calls',
  body: Buffer.from(JSON.stringify(c)).toString('base64'),
});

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
  // An init script's, in a frame that may not read localStorage: the test's, not the app's.
  JSON.stringify({
    type: 'event',
    method: 'pageError',
    params: {
      error: {
        error: {
          name: 'SecurityError',
          message: "Failed to read the 'localStorage' property from 'Window'",
          stack:
            "SecurityError: Failed to read the 'localStorage' property from 'Window'\n    at <anonymous>:29:5\n    at <anonymous>:30:7",
        },
      },
    },
  }),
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
            {
              title: 'counts',
              file: 'a.spec.ts',
              tests: [
                {
                  status: 'expected',
                  results: [
                    { status: 'passed', attachments: [calls({ 'ts keys.ts sealKey': 2 })] },
                  ],
                },
              ],
            },
          ],
          suites: [
            {
              title: 'group',
              // Playwright gives a describe's suite its file too.
              file: 'a.spec.ts',
              specs: [
                {
                  title: 'fails',
                  file: 'a.spec.ts',
                  tests: [
                    {
                      status: 'unexpected',
                      results: [
                        {
                          status: 'failed',
                          error: { message: '\u001b[31mfirst\u001b[39m' },
                          attachments: [
                            calls({ 'ts keys.ts sealKey': 1, 'rust hlc.ts compareHlc': 4 }),
                          ],
                        },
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
    expect(shard).toMatchObject({ passed: 2, flaky: 1, skipped: 1, failed: 1 });
    // Every test's counts, the retries' too.
    expect(shard.calls).toEqual({ 'ts keys.ts sealKey': 3, 'rust hlc.ts compareHlc': 4 });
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
    expect(cause(f(['x', 'ensydo-rust: keys.ts sealKey threw TypeError: no length']))).toBe(
      'kernel error: keys.ts sealKey threw TypeError',
    );
    // A port's own error can be what the app expects: not the cause, nor a page error.
    expect(
      cause(f(['ensydo-rust: account.ts openPasswordKeys threw WrongPassphraseError'], 'x failed')),
    ).toBe('test only: x failed');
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
    expect(text).not.toContain('left no report');
    const gone = { passed: 0, flaky: 0, failed: 0, skipped: 0, failures: [], missing: true };
    expect(summary([gone, gone, { ...gone, missing: false }])).toContain(
      '2 of 3 shards left no report',
    );
    expect(text.indexOf('| 2 | test only: y | b |')).toBeLessThan(
      text.indexOf('| 1 | test only: x | a |'),
    );
    expect(text).toContain('### Web e2e on the Rust kernel: ');
    // e2e-full-rust names its stack (E2E_SHARE_STACK).
    expect(summary([gone], 'the full Rust stack')).toContain(
      '### Web e2e on the full Rust stack: ',
    );
  });

  it('lists the calls that fell back to TS, most first, and says when nothing was counted', () => {
    const shard = (calls: Record<string, number>): Shard => ({
      ...{ passed: 1, flaky: 0, failed: 0, skipped: 0, failures: [] },
      calls,
    });
    const text = callsTable([
      shard({ 'ts keys.ts sealKey': 2, 'rust hlc.ts compareHlc': 5 }),
      shard({ 'ts keys.ts sealKey': 1, 'ts sync/engine.ts applyPush': 7 }),
    ]).join('\n');
    expect(text).toContain(
      'On the kernel: 5 calls to 1 exports. Fell back to TS (not ported):\n10 calls to 2 exports.',
    );
    expect(text.indexOf('| 7 | sync/engine.ts applyPush |')).toBeLessThan(
      text.indexOf('| 3 | keys.ts sealKey |'),
    );
    expect(text).toContain('| 5 | hlc.ts compareHlc |');
    expect(callsTable([shard({})]).join('\n')).toContain('No core calls counted');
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
