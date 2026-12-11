/**
 * The decisions of e2e on main's newest commit (2DL2SJql: .gitea/workflows/e2e-main.yaml runs
 * src/main-e2e.ts after every push), apart from their I/O so they're unit tested: whether a
 * dispatched run goes ahead (`plan`), which commits a red's bisect tries and in what order
 * (`Bisect`), what the red is (`Verdict`), and how the commit status and the task in the Agents
 * list say it (src/main-red.ts files that one from a dev box: the runners can't write to the list).
 */
import { CAP, summaries, type Entry } from './quarantine.ts';
import { wholeCovers } from './release-pick.ts';
import { UNSEEN } from './steps.ts';

export { wholeCovers };

/** A workflow run as Gitea lists it (`/actions/runs`). */
export interface RunLite {
  id: number;
  path: string;
  status: string;
  head_sha: string;
}

/** The workflows whose runs are a release's (release.yaml, and e2e/visual on their own). */
export const RELEASE_WORKFLOWS = 'release|e2e|visual';

/**
 * The release runs that are queued or running, as "run N (release.yaml)" ('' for none). `ignore`:
 * the release run whose last job started this run (it's still running then). `workflows`: which
 * count (tests: `dev-check` makes a dev check stand in for a release).
 */
export function releasesOn(runs: RunLite[], workflows = RELEASE_WORKFLOWS, ignore = 0): string {
  const re = new RegExp(`^(${workflows})\\.yaml@`);
  return runs
    .filter((r) => r.status !== 'completed' && re.test(r.path) && r.id !== ignore)
    .map((r) => `run ${r.id} (${r.path.replace(/@.*/, '')})`)
    .join(', ');
}

/** The branch a run may test: main, or a throwaway test branch (the proof, AGENTS.md). */
export const TEST_BRANCH = /^test-e2e-main(-|$)/;

/**
 * Whether a dispatched run goes ahead, and on which commit: always the branch's newest (`head`),
 * whichever push's dispatch started it. Gitea cancels a run waiting in the concurrency group when
 * another one joins, and pushes' images don't always finish in order: an older push's dispatch
 * can be the one left waiting, so it tests the newest commit instead, once that has its image
 * (`headImage`; without one, the newest push's own dispatch comes later). Never while a release
 * runs (it goes first; its last job starts this again), and not for a commit with an `e2e` result
 * already (passed here or in a release, or red: a red commit doesn't get better by running it
 * again; the fix is a new commit with its own run). `run: null` = no result yet: an earlier pass
 * may carry over (steps.ts `carry`), else it runs. main-e2e.ts decides twice when it waited for the
 * land queue in between (LQyield, `late`).
 */
export function plan(p: {
  branch: string;
  /** The commit the dispatch named. */
  sha: string;
  head: string;
  /** CI built the head's image (`CI / image (…)` green). */
  headImage: boolean;
  releases: string;
  /** The head's `e2e` status. */
  e2e: { status: string; target_url: string } | null;
  /**
   * It waited the whole YIELD_MAX for the land queue (LQyield, land-queue.ts `afterLandings`): a head
   * without its image doesn't send it home then; it tests the dispatched commit (`own`: its `e2e`).
   */
  late?: boolean;
  own?: { status: string; target_url: string } | null;
}): { run: boolean | null; why: string; sha: string } {
  const short = (s: string) => s.slice(0, 8);
  if (p.branch !== 'main' && !TEST_BRANCH.test(p.branch))
    return { run: false, why: `${p.branch} isn't main (or a test-e2e-main branch)`, sha: p.head };
  let moved = p.head !== p.sha ? `${p.branch} is at ${short(p.head)} now` : '';
  let sha = p.head;
  let e2e = p.e2e;
  if (moved && !p.headImage) {
    if (!p.late)
      return { run: false, why: `${moved}, without its image yet: its own run checks it`, sha };
    moved = `${moved} without its image yet, but this run waited long enough for landings: ${short(p.sha)}`;
    sha = p.sha;
    e2e = p.own ?? null;
  }
  const no = (why: string) => ({ run: false, why, sha });
  if (p.releases) return no(`${p.releases} goes first; the release's last job starts this again`);
  if (e2e?.status === 'success') return no(`${short(sha)} passed already (${e2e.target_url})`);
  if (e2e?.status === 'failure')
    return no(`${short(sha)} is red already (${e2e.target_url}); the next commit gets its run`);
  const what = e2e ? `e2e is ${e2e.status}, not a result` : 'no e2e result yet';
  return {
    run: null,
    why: moved ? `${moved}${sha === p.head ? ', its image is there' : ''}, ${what}` : what,
    sha,
  };
}

/**
 * The commit whose landing check ran the whole suite green on the very tree of `head` (a tree, not
 * a commit: a rebased or batched landing has the same tree under another hash), or null. `recent`:
 * the head's last commits with their trees, newest first (the head included). Only the commits
 * of the head's tree are asked for statuses. Such a pass skips e2e-main's run, but isn't an `e2e`
 * status: the release's gate still runs its own suite (its quarantine and rerun rules differ).
 */
export async function wholeCarried(
  head: { sha: string; tree: string },
  recent: { sha: string; tree: string }[],
  statusesOf: (sha: string) => Promise<{ context: string; status: string }[]>,
): Promise<string | null> {
  // The head first, whatever its history says (`recent` can be empty when it couldn't be fetched).
  const same = [head, ...recent.filter((c) => c.sha !== head.sha)].filter(
    (c) => c.sha === head.sha || c.tree === head.tree,
  );
  for (const c of same) {
    let st: { context: string; status: string }[];
    try {
      st = await statusesOf(c.sha);
    } catch {
      continue;
    }
    if (wholeCovers(st)) return c.sha;
  }
  return null;
}

/**
 * The tests that are red in a gate run (dev/gate.sh's logs: the full run and, after a red one, the
 * rerun alone): failed in the last of them, without those in the quarantine (CAP entries at most,
 * as the gate counts it).
 */
export function redTests(full: string, rerun: string | null, list: Entry[]): string[] {
  const last = summaries(rerun ?? full).at(-1);
  if (!last) return [];
  const q = list.length > CAP ? new Set<string>() : new Set(list.map((e) => e.test));
  return [...new Set(last.failed)].filter((t) => !q.has(t));
}

/** A test's spec file (from apps/web): `e2e/x.spec.ts › title` → `e2e/x.spec.ts`. */
export const specOf = (test: string) => test.split(' › ')[0]!;

/** The spec files of the tests, sorted, each once. */
export const specsOf = (tests: string[]) => [...new Set(tests.map(specOf))].sort();

/** Whether a commit's changed files touch something the e2e suite sees (steps.ts UNSEEN). */
export const e2eSees = (files: string[]) =>
  files.some((f) => !UNSEEN.e2e!.some((re) => re.test(f)));

/** One try of the red tests on a commit's image: red, green, or null (couldn't tell). */
export interface Probe {
  sha: string;
  red: boolean | null;
  /** The red tests (of those asked) that failed there too. */
  tests: string[];
  minutes?: number;
  /** Why it couldn't tell. */
  note?: string;
}

/**
 * - break: green before the range, red at its end: the push in `from..to` broke it.
 * - flaky: red in the suite, but not again on the tip's own image (so no commit to name).
 * - old: red on the last green commit too: not a commit since (the date, the runner, or a test
 *   that was flaky there already).
 * - unfinished: the bisect stopped (a probe couldn't tell, too many probes, a release came): the
 *   break is somewhere in `from..to`.
 */
export type Kind = 'break' | 'flaky' | 'old' | 'unfinished';

/**
 * The bisect of a red tip: which commit's image to try next, from what the tries so far said.
 * `points`: the commits after the last green that have an image (CI builds one per push, for its
 * last commit), oldest first, the tip last. `green`: the last commit with a green `e2e` before
 * them, if one has an image. Order: the tip first (still red on its own image?), the green one
 * (still green?), then halves of the points in between.
 */
export class Bisect {
  readonly points: string[];
  readonly green: string | null;
  readonly budget: number;
  probes: Probe[] = [];
  /** Index in points of the newest known green (-1: the green commit, or before points[0]). */
  lo = -1;
  /** Index in points of the oldest known red. */
  hi: number;
  kind: Kind | null = null;
  why = '';

  constructor(points: string[], green: string | null, budget = 8) {
    if (!points.length) throw new Error('nothing to bisect');
    this.points = points;
    this.green = green;
    this.budget = budget;
    this.hi = points.length - 1;
  }

  private tried(sha: string) {
    return this.probes.some((p) => p.sha === sha);
  }

  /** The commit to try next, or null when it's decided (`kind`). */
  next(): string | null {
    if (this.kind) return null;
    const tip = this.points.at(-1)!;
    if (!this.tried(tip)) return tip;
    if (this.green && !this.tried(this.green)) return this.green;
    if (this.hi - this.lo <= 1) {
      this.kind = 'break';
      return null;
    }
    if (this.probes.length >= this.budget) {
      this.kind = 'unfinished';
      this.why = `${this.probes.length} tries, the most it makes`;
      return null;
    }
    return this.points[Math.floor((this.lo + this.hi) / 2)]!;
  }

  record(p: Probe) {
    this.probes.push(p);
    const tip = this.points.at(-1)!;
    const stop = (kind: Kind, why = '') => {
      this.kind = kind;
      this.why = why;
    };
    if (p.sha === tip && this.probes.length === 1) {
      if (p.red === false) stop('flaky', 'green on its own image again');
      else if (p.red === null) stop('unfinished', `the try on the tip couldn't tell${note(p)}`);
      return;
    }
    if (p.sha === this.green) {
      if (p.red === true) stop('old', `red on ${this.green.slice(0, 8)}, the last green, too`);
      // Couldn't tell there: the search still takes the green status for it.
      return;
    }
    const i = this.points.indexOf(p.sha);
    if (i < 0) return;
    if (p.red === null)
      stop('unfinished', `the try on ${p.sha.slice(0, 8)} couldn't tell${note(p)}`);
    else if (p.red) this.hi = i;
    else this.lo = i;
  }

  /** The range the break is in: after `from` (null: before the commits walked), up to `to`. */
  range(): { from: string | null; to: string } {
    return {
      from: this.lo >= 0 ? this.points[this.lo]! : this.green,
      to: this.points[this.hi]!,
    };
  }
}

const note = (p: Probe) => (p.note ? ` (${p.note})` : '');

/** A commit on the first-parent line, newest first, as the bisect walks it. */
export interface Walked {
  sha: string;
  subject: string;
  /** Its `e2e` status, if any. */
  e2e: string | null;
  /** CI built `ensydo:sha-<sha>` for it (`CI / image (push)` green). */
  image: boolean;
}

/**
 * The bisect's ground from the first-parent history before the red tip (newest first, the tip
 * itself first): the last green commit (a real or carried `e2e` pass), and the commits after it
 * that have an image, oldest first, ending with the tip. A green one without an image (none
 * should be: e2e ran on its image) counts as green but isn't tried. null for `green` when none of
 * the commits walked passed.
 */
export function ground(walked: Walked[]): {
  green: string | null;
  greenImage: boolean;
  points: string[];
  after: Walked[];
} {
  const i = walked.findIndex((c, n) => n > 0 && c.e2e === 'success');
  const after = (i < 0 ? walked : walked.slice(0, i)).slice().reverse();
  const g = i < 0 ? null : walked[i]!;
  const points = after.filter((c, n) => c.image || n === after.length - 1).map((c) => c.sha);
  return { green: g?.sha ?? null, greenImage: !!g?.image, points, after };
}

/** What a red run found: the run's result line carries it, main-red.ts files the task from it. */
export interface Verdict {
  kind: Kind;
  why: string;
  branch: string;
  sha: string;
  run: string;
  tests: string[];
  /** A test's first error line (quarantine.ts errorOf), if the log had one. */
  errors: Record<string, string>;
  flaky: string[];
  /** The last green commit before it, if one was found. */
  green: string | null;
  /** The range the break is in (from: exclusive; null = unknown start). */
  from: string | null;
  to: string;
  /** The commits in the range that change something the suite sees (all of them if none do). */
  commits: { sha: string; subject: string }[];
  probes: Probe[];
  /**
   * `to`'s first parent (main-e2e.ts reads it from git; older results have none). The culprit is
   * certain only when it's `from`, the commit tried green (`certain`, q3nP745l).
   */
  parent?: string | null;
}

/** A run's result line (`E2E-MAIN-RESULT {json}`): green, red (with a verdict), or none. */
export type Result =
  | { kind: 'green'; branch: string; sha: string; run: string; flaky: string[] }
  | ({ kind: Kind } & Verdict);

export const RESULT = 'E2E-MAIN-RESULT ';

/** The result in a job's log (lines carry a timestamp in front), or null. */
export function parseResult(log: string): Result | null {
  for (const line of log.split('\n').reverse()) {
    const i = line.indexOf(`${RESULT}{`);
    if (i < 0) continue;
    try {
      return JSON.parse(line.slice(i + RESULT.length)) as Result;
    } catch {
      return null;
    }
  }
  return null;
}

/** The commits `from..to` of `after` (oldest first) that the suite sees; all of them if none. */
export function suspects(
  after: { sha: string; subject: string }[],
  from: string | null,
  to: string,
  sees: (sha: string) => boolean,
): { sha: string; subject: string }[] {
  const start = from ? after.findIndex((c) => c.sha === from) + 1 : 0;
  const end = after.findIndex((c) => c.sha === to);
  const range = after.slice(start, end + 1).map(({ sha, subject }) => ({ sha, subject }));
  const seen = range.filter((c) => sees(c.sha));
  return seen.length ? seen : range;
}

const short = (s: string | null) => (s ? s.slice(0, 8) : '?');

/** "a test" / the test's title / "N tests", for a status or a title. */
function tests(list: string[], max = 90): string {
  if (list.length > 2) return `${list.length} tests`;
  const t = list.join('; ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Where the break is, in words: "since abc12345 (subject)" or "in a..b (n commits)". */
function where(v: Verdict, max = 60): string {
  if (v.commits.length === 1) {
    const s = v.commits[0]!.subject;
    return `since ${short(v.commits[0]!.sha)} (${s.length > max ? `${s.slice(0, max - 1)}…` : s})`;
  }
  return `since one of ${v.commits.length} commits ${short(v.from)}..${short(v.to)}`;
}

/** The commit status `e2e` for a red run: always `failure` (red after the rerun alone). */
export function statusOf(v: Verdict): string {
  const n = `${v.tests.length} test${v.tests.length === 1 ? '' : 's'}`;
  switch (v.kind) {
    case 'break':
      return `e2e red on the image: ${n} ${where(v)}`;
    case 'old':
      return `e2e red on the image: ${n}, also on ${short(v.green)} (the last green): not a commit since`;
    case 'flaky':
      return `e2e red on the image: ${n}, but green on it again (flaky, no commit to name)`;
    case 'unfinished':
      return `e2e red on the image: ${n} ${where(v)} (bisect stopped: ${v.why})`;
  }
}

/** The task's title: "e2e red on main: <tests> since <commit>" (the task text names the rest). */
export function taskTitle(v: Verdict): string {
  const t = tests(v.tests.map((x) => x.split(' › ').slice(1).join(' › ') || x));
  switch (v.kind) {
    case 'break':
    case 'unfinished':
      return `e2e red on ${v.branch}: ${t} ${v.commits.length === 1 ? `since ${short(v.commits[0]!.sha)}` : `since ${short(v.from)}..${short(v.to)}`}`;
    case 'old':
      return `e2e red on ${v.branch}: ${t} (also on ${short(v.green)}, the last green)`;
    case 'flaky':
      return `e2e red on ${v.branch}, not reproduced (flaky): ${t}`;
  }
}

/** The task codes a commit subject ends with: `fix(web): … (abCD1234, efGH5678)`. */
export function taskCodes(subject: string): string[] {
  const m = /\(([^()]*)\)\s*$/.exec(subject);
  if (!m) return [];
  return m[1]!
    .split(/[,\s]+/)
    .filter((c) => /^[A-Za-z0-9]{8}$/.test(c) && /[A-Z0-9]/.test(c) && /[a-z0-9]/.test(c));
}

/** The task's text, self-contained: a worker starts from it alone. */
export function taskBody(v: Verdict, web: string): string {
  const commit = (s: string) => `[${s.slice(0, 8)}](${web}/commit/${s})`;
  const task = (c: string) => `[${c}](https://app.ensydo.com/t/${c})`;
  const lines = [
    `e2e on ${v.branch}'s newest commit (e2e-main.yaml, run ${v.run}) is red on ${commit(v.sha)}: red in the full run and again alone, so not a flake of the run.`,
    '',
    '**Red tests**',
    ...v.tests.map((t) => `- \`${t}\`${v.errors[t] ? `: \`${v.errors[t]}\`` : ''}`),
    '',
  ];
  if (v.kind === 'break' || v.kind === 'unfinished') {
    lines.push(
      v.commits.length === 1
        ? `**Broken by** ${commit(v.commits[0]!.sha)} ${v.commits[0]!.subject}`
        : `**Broken by one of these** (pushed together, so one image for them; ${v.from ? `green on ${commit(v.from)}` : 'no green commit found before them'}):`,
    );
    if (v.commits.length > 1)
      lines.push(...v.commits.map((c) => `- ${commit(c.sha)} ${c.subject}`));
    const codes = [...new Set(v.commits.flatMap((c) => taskCodes(c.subject)))];
    if (codes.length)
      lines.push('', `Its task${codes.length > 1 ? 's' : ''}: ${codes.map(task).join(', ')}`);
    if (v.kind === 'unfinished')
      lines.push('', `The bisect stopped before one push was left (${v.why}).`);
  } else if (v.kind === 'old')
    lines.push(
      `**Red on ${commit(v.green!)} too**, the last commit that passed e2e: not one of the commits since. The date, the runner, or a test that was flaky there already: run it on that commit and see.`,
    );
  else
    lines.push(
      `**Not reproduced:** the red tests passed when run again on ${commit(v.sha)}'s own image, so they're flaky (red twice in the suite's run, once alone). Fix the flake's cause, not with a longer timeout.`,
    );
  lines.push(
    '',
    "**Tries** (the red tests' specs on each commit's CI image, `ensydo:sha-<commit>`)",
  );
  for (const p of v.probes)
    lines.push(
      `- ${commit(p.sha)}: ${p.red === null ? `couldn't tell${p.note ? ` (${p.note})` : ''}` : p.red ? `red (${p.tests.length})` : 'green'}${p.minutes !== undefined ? `, ${p.minutes} min` : ''}`,
    );
  lines.push(
    '',
    `Until a commit fixes it, release.sh doesn't release ${v.branch}'s newest commit (its \`e2e\` status is red). Fix it first (AGENTS.md › Testing and releases).`,
  );
  return lines.join('\n');
}

/**
 * The open task about this red already (files or updates one, src/main-red.ts): an "e2e red on"
 * task that names the same first red test, or the same commit.
 */
export function taskFor<
  T extends { title: string; body?: string; done?: boolean; wontdo?: boolean },
>(tasks: T[], v: Verdict): T | undefined {
  return tasks.find((t) => {
    if (t.done || t.wontdo || !t.title.startsWith(`e2e red on ${v.branch}`)) return false;
    const text = `${t.title}\n${t.body ?? ''}`;
    return (
      v.tests.some((x) => text.includes(x)) ||
      (v.commits.length === 1 && text.includes(v.commits[0]!.sha.slice(0, 8)))
    );
  });
}

/**
 * Whether the break names one commit for certain, so it may be reverted by itself (q3nP745l,
 * src/auto-revert.ts): one commit, red on its own image twice (the suite's full run and its
 * rerun alone count as one when it's the tip; else the bisect's try and the confirming one,
 * main-e2e.ts), never green there; its first parent tried green on its own image and never red.
 * A flake, load on the runner or a bisect that stopped can't pass this.
 */
export function certain(
  v: Verdict,
): { ok: true; culprit: string; parent: string } | { ok: false; why: string } {
  const no = (why: string) => ({ ok: false as const, why });
  if (v.kind !== 'break') return no(`the bisect says ${v.kind}, not a break`);
  if (!v.tests.length) return no('no red tests named');
  if (v.commits.length !== 1 || v.commits[0]!.sha !== v.to)
    return no(`${v.commits.length} commits could have broken it, not one`);
  if (!v.parent || v.from !== v.parent)
    return no(`the last commit tried green isn't ${short(v.to)}'s parent`);
  const on = (sha: string) => v.probes.filter((p) => p.sha === sha);
  const mine = on(v.to);
  if (mine.some((p) => p.red === false)) return no(`${short(v.to)} was green on one try`);
  const reds = mine.filter((p) => p.red === true).length + (v.to === v.sha ? 1 : 0);
  if (reds < 2)
    return no(`${short(v.to)} was red ${reds === 1 ? 'once' : `${reds} times`}, not twice`);
  const parent = on(v.parent);
  if (!parent.some((p) => p.red === false)) return no(`${short(v.parent)} wasn't tried green`);
  if (parent.some((p) => p.red === true)) return no(`${short(v.parent)} was red on one try`);
  return { ok: true, culprit: v.to, parent: v.parent };
}
