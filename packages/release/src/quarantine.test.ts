import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAP, flaked, judge, load, summaries, testId, type Entry } from './quarantine.ts';

const T = '2026-11-01T02:21:24.4645668Z ';
const habits =
  '[chromium] › e2e/habits.spec.ts:16:1 › habits: create, check off (once and counted), streaks ';
const motion = '[chromium] › e2e/motion.spec.ts:16:1 › motion: rows slide when a task is trashed ';
const german = '[chromium] › e2e/settings.spec.ts:20:1 › German: follows the browser ';
const HABITS = 'e2e/habits.spec.ts › habits: create, check off (once and counted), streaks';
const MOTION = 'e2e/motion.spec.ts › motion: rows slide when a task is trashed';
const GERMAN = 'e2e/settings.spec.ts › German: follows the browser';

/** A gate log's summary, as the list reporter prints it (a real e2e run's, shortened). */
function summary(sections: Record<string, string[]>, passed = 316, stamp = T) {
  const out: string[] = [];
  for (const [kind, tests] of Object.entries(sections)) {
    out.push(`${stamp}  ${tests.length} ${kind}`);
    for (const t of tests) out.push(`${stamp}    ${t}`);
  }
  if (passed) out.push(`${stamp}  ${passed} passed (9.0m)`);
  return out.join('\n');
}

const full = [
  `${T}  1) ${habits}──────────`,
  `${T}`,
  `${T}    Test timeout of 60000ms exceeded.`,
  `${T}`,
  `${T}    Error: locator.click: Test ended.`,
  summary({ failed: [habits, motion], flaky: [german] }),
].join('\n');
const entry = (test: string): Entry => ({ test, task: 'abc', since: '2026-11-01', runs: [1, 2] });

describe('testId', () => {
  it('drops the project, the line and a retry, keeps describe blocks', () => {
    expect(testId(`    ${habits}`)).toBe(HABITS);
    expect(
      testId('[chromium] › e2e/a.spec.ts:145:3 › Back › reopens (desktop) (retry #1) ───'),
    ).toBe('e2e/a.spec.ts › Back › reopens (desktop)');
    expect(testId('e2e-motion/x.spec.ts:3:1 › phone: glide')).toBe(
      'e2e-motion/x.spec.ts › phone: glide',
    );
  });
});

describe('summaries', () => {
  it('reads the full run and the rerun alone', () => {
    const rerun = summary({ failed: [habits] }, 1);
    expect(summaries(`${full}\n${T}::group::Failed tests again, alone\n${rerun}`)).toEqual([
      { failed: [HABITS, MOTION], flaky: [GERMAN], unfinished: 0 },
      { failed: [HABITS], flaky: [], unfinished: 0 },
    ]);
  });
  it('ends a summary without passed tests, counts interrupted ones', () => {
    const log = `  1 failed\n    ${habits}\n  2 interrupted\n    ${motion}\n::endgroup::\nlater\n`;
    expect(summaries(log)).toEqual([{ failed: [HABITS], flaky: [], unfinished: 2 }]);
  });
  it('is empty without a summary', () => {
    expect(summaries('Running 3 tests\n  ✓  1 [chromium] › a.spec.ts:1:1 › a (1.2s)')).toEqual([]);
  });
});

describe('flaked', () => {
  it('is the flaky ones and those that passed alone, not those red alone too', () => {
    expect(flaked(`${full}\n${summary({ failed: [habits] }, 1)}`).sort()).toEqual(
      [GERMAN, MOTION].sort(),
    );
  });
  it("counts a rerun's retry-flaky test too", () => {
    expect(flaked(`${full}\n${summary({ flaky: [habits] }, 1)}`).sort()).toEqual(
      [GERMAN, HABITS, MOTION].sort(),
    );
  });
  it('without a rerun (timed out), failed is not flaky', () => {
    expect(flaked(full)).toEqual([GERMAN]);
    expect(flaked('')).toEqual([]);
  });
});

describe('judge', () => {
  const rerun = summary({ failed: [habits] }, 1);
  it('green stays green, with its flaky tests', () => {
    expect(judge(summary({ flaky: [german] }), null, 0, [])).toEqual({
      rc: 0,
      flaky: [GERMAN],
      quarantined: [],
    });
  });
  it('red alone stays red outside the quarantine', () => {
    expect(judge(full, rerun, 1, [entry(MOTION)])).toMatchObject({ rc: 1, quarantined: [] });
  });
  it("a quarantined test red alone too doesn't make it red", () => {
    expect(judge(full, rerun, 1, [entry(HABITS)])).toMatchObject({ rc: 0, quarantined: [HABITS] });
  });
  it('only when every red test is quarantined', () => {
    const two = summary({ failed: [habits, motion] }, 0);
    expect(judge(full, two, 1, [entry(HABITS)])).toMatchObject({ rc: 1, quarantined: [HABITS] });
  });
  it('ignores a list over the cap', () => {
    const list = [
      entry(HABITS),
      ...Array.from({ length: CAP }, (_, i) => entry(`e2e/x.spec.ts › ${i}`)),
    ];
    const v = judge(full, rerun, 1, list);
    expect(v.rc).toBe(1);
    expect(v.note).toMatch(/more than 10/);
    expect(judge(full, rerun, 1, list.slice(0, CAP)).rc).toBe(0);
  });
  it('a timeout, a crash or an interrupted run stays red', () => {
    expect(judge(full, null, 124, [entry(HABITS)]).rc).toBe(124);
    expect(judge(full, 'Error: browser crashed', 1, [entry(HABITS)]).rc).toBe(1);
    const cut = `  1 failed\n    ${habits}\n  3 did not run\n`;
    expect(judge(full, cut, 1, [entry(HABITS)]).rc).toBe(1);
  });
  it('a red full run without a rerun is judged on its own summary', () => {
    expect(judge(summary({ failed: [habits] }), null, 1, [entry(HABITS)]).rc).toBe(0);
  });
});

describe('load', () => {
  it('reads a list, or none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quarantine-'));
    const file = join(dir, 'q.json');
    writeFileSync(file, JSON.stringify([entry(HABITS)]));
    expect(load(file)).toEqual([entry(HABITS)]);
    expect(load(join(dir, 'none.json'))).toEqual([]);
    expect(Array.isArray(load())).toBe(true);
  });
});
