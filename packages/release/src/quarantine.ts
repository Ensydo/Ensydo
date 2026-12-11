/**
 * Flaky tests in quarantine (3fbVewqM): a Playwright test that flaked (failed in a gate's full run,
 * then passed on its retry or alone) in TIMES release runs within WINDOW_DAYS goes on the committed
 * list apps/web/e2e/quarantine.json (ensydo-ship adds it, with a Backlog task to fix it). It still
 * runs and reports, but its failure no longer makes a gate (e2e, motion:check, screenshots) red.
 * It leaves the list with its fix: the fix's commit removes the entry. Above CAP entries the list
 * is ignored, so a quarantine can't hide a broken suite.
 */
import { readFileSync } from 'node:fs';

export const CAP = 10;
export const WINDOW_DAYS = 7;
export const TIMES = 2;
/** The list, from the repo root. */
export const FILE = 'apps/web/e2e/quarantine.json';

export interface Entry {
  /** testId(): `e2e/habits.spec.ts › habits: create, …` */
  test: string;
  /** The Backlog task to fix it (its code). */
  task: string;
  /** When it went in (YYYY-MM-DD). */
  since: string;
  /** The release runs it flaked in. */
  runs: number[];
}

/** The list in this checkout (packages/release/src → the repo root), [] if there's none. */
export function load(path: string | URL = new URL(`../../../${FILE}`, import.meta.url)): Entry[] {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Entry[];
  } catch {
    return [];
  }
}

/**
 * A test's name without its project, line and retry, so it stays the same when lines move:
 * `[chromium] › e2e/habits.spec.ts:16:1 › habits: create … ──` → `e2e/habits.spec.ts › habits: create …`.
 */
export function testId(line: string): string {
  return line
    .trim()
    .replace(/\s*─+$/, '')
    .replace(/ \(retry #\d+\)$/, '')
    .replace(/^\[[^\]]*\] › /, '')
    .replace(/^(\S+?):\d+:\d+ › /, '$1 › ')
    .trim();
}

/** One Playwright summary (the list reporter's last lines): the tests in each section. */
export interface Summary {
  failed: string[];
  flaky: string[];
  /** interrupted, did not run: the run didn't get through them. */
  unfinished: number;
}

/**
 * Every Playwright summary in a log, in order (a gate's log has the full run's and, after a red
 * one, the rerun's alone). Lines may carry a runner's timestamp.
 */
export function summaries(log: string): Summary[] {
  const out: Summary[] = [];
  let cur: Summary | null = null;
  let section: 'failed' | 'flaky' | null = null;
  for (const raw of log.split('\n')) {
    const l = raw.replace(/^\S+Z /, '').trimEnd();
    const head = /^ {2}(\d+) (failed|flaky|interrupted|did not run|skipped|passed)\b/.exec(l);
    if (head) {
      cur ??= { failed: [], flaky: [], unfinished: 0 };
      const kind = head[2]!;
      section = kind === 'failed' || kind === 'flaky' ? kind : null;
      if (kind === 'interrupted' || kind === 'did not run') cur.unfinished += Number(head[1]);
      if (kind === 'passed') {
        out.push(cur);
        cur = null;
      }
    } else if (cur && section && /^ {4}\S/.test(l) && l.includes('›')) {
      cur[section].push(testId(l));
    } else if (cur && !/^ {4}/.test(l)) {
      // The summary ended without a `passed` line (nothing passed).
      out.push(cur);
      cur = null;
      section = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * The tests that flaked in a gate's log: passed on Playwright's retry, or failed in the full run and
 * passed alone. Not those that failed alone too (that's a red gate, not a flake).
 */
export function flaked(log: string): string[] {
  const s = summaries(log);
  if (!s.length) return [];
  const [full, ...reruns] = s;
  const rerun = reruns.at(-1);
  const out = new Set([...full!.flaky, ...(rerun?.flaky ?? [])]);
  if (rerun) for (const t of full!.failed) if (!rerun.failed.includes(t)) out.add(t);
  return [...out];
}

export interface Verdict {
  /** The gate's exit: 0 green, else red (124: timed out). */
  rc: number;
  flaky: string[];
  /** Failed also alone, but in quarantine: they don't make it red. */
  quarantined: string[];
  /** Why the list wasn't used, if it wasn't. */
  note?: string;
}

/**
 * A gate's verdict from its full run's log, the rerun's alone (null if there was none) and the
 * exit of the last of them: red only for failures outside the quarantine (CAP entries at most).
 */
export function judge(full: string, rerun: string | null, rc: number, list: Entry[]): Verdict {
  const flaky = flaked(`${full}\n${rerun ?? ''}`);
  if (rc === 0 || rc === 124) return { rc, flaky, quarantined: [] };
  const last = summaries(rerun ?? full).at(-1);
  // Crashed, or interrupted: nothing to excuse.
  if (!last?.failed.length || last.unfinished) return { rc, flaky, quarantined: [] };
  if (list.length > CAP)
    return {
      rc,
      flaky,
      quarantined: [],
      note: `the quarantine has ${list.length} tests, more than ${CAP}: ignored, fix them first`,
    };
  const ids = new Set(list.map((e) => e.test));
  const quarantined = last.failed.filter((t) => ids.has(t));
  return { rc: quarantined.length === last.failed.length ? 0 : rc, flaky, quarantined };
}

/** One release run's flaked tests, for candidates(). */
export interface RunFlakes {
  run: number;
  /** ISO time the run was made. */
  at: string;
  tests: string[];
}

/**
 * The tests to put in quarantine now: flaked in the newest release run and in TIMES release runs
 * within WINDOW_DAYS before `now` (so a flake fixed since doesn't count, unless it's back), not in
 * the list yet; no more than the list has room for under CAP. Each with its runs, newest first.
 */
export function candidates(
  runs: RunFlakes[],
  list: Entry[],
  now: Date,
): { test: string; runs: number[] }[] {
  const from = now.getTime() - WINDOW_DAYS * 86_400_000;
  const recent = [...runs].filter((r) => Date.parse(r.at) >= from).sort((a, b) => b.run - a.run);
  const seen = new Map<string, number[]>();
  for (const r of recent)
    for (const t of new Set(r.tests)) seen.set(t, [...(seen.get(t) ?? []), r.run]);
  const listed = new Set(list.map((e) => e.test));
  return [...seen]
    .filter(([t, rs]) => rs[0] === recent[0]!.run && rs.length >= TIMES && !listed.has(t))
    .map(([test, runs]) => ({ test, runs }))
    .slice(0, Math.max(0, CAP - list.length));
}

/** The first error line Playwright printed for a test in a log (for its task), or ''. */
export function errorOf(log: string, test: string): string {
  const lines = log.split('\n').map((l) => l.replace(/^\S+Z /, ''));
  for (let i = 0; i < lines.length; i++) {
    if (!/^ {2}\d+\) /.test(lines[i]!) || testId(lines[i]!.replace(/^ {2}\d+\) /, '')) !== test)
      continue;
    const err = lines
      .slice(i + 1, i + 15)
      .find((l) => /^\s+(Error|TimeoutError|Test timeout)/.test(l));
    if (err) return err.trim();
  }
  return '';
}

/** The list as the file holds it (as prettier writes it: one key per line, the runs on one). */
export function format(list: Entry[]): string {
  if (!list.length) return '[]\n';
  const entry = (e: Entry) =>
    [
      '  {',
      `    "test": ${JSON.stringify(e.test)},`,
      `    "task": ${JSON.stringify(e.task)},`,
      `    "since": ${JSON.stringify(e.since)},`,
      `    "runs": [${e.runs.join(', ')}]`,
      '  }',
    ].join('\n');
  return `[\n${list.map(entry).join(',\n')}\n]\n`;
}

/** A task of the Agents list (`ensydo ls Agents --json`), as far as taskFor reads it. */
export interface Task {
  code: string;
  title: string;
  body?: string;
  done?: boolean;
  wontdo?: boolean;
}

/**
 * An open task already about this test (the release train files one per flaky test): its text names
 * the spec file (`sharing.spec`) and the start of the test's title.
 */
export function taskFor(tasks: Task[], test: string): Task | undefined {
  const [file, ...rest] = test.split(' › ');
  const spec = file!.split('/').pop()!.replace(/\.ts$/, '');
  const title = rest.at(-1)?.slice(0, 30) ?? '';
  if (title.length < 10) return undefined;
  return tasks.find((t) => {
    const text = `${t.title}\n${t.body ?? ''}`;
    return !t.done && !t.wontdo && text.includes(spec) && text.includes(title);
  });
}
