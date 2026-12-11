/**
 * Which commit `ensydo-ship next` releases (4409xXjj: move fast, but releases need to be solid
 * and bug free; safe to land ≠ safe to release). Not main's tip: the newest commit of main since
 * the last release that (no time on main required)
 *  - passed everything main runs on it already: its CI (`CI / …`), `e2e` (e2e-main.yaml, or a
 *    release gate's), `motion` (motion.yaml), and whatever else it has (`visual`, `Android unit /
 *    …`) green; only a push's last commit gets these, so the commits inside a push never qualify;
 *  - has no open main-red task against it ("e2e red on main: … since <commit>", main-red.ts) whose
 *    break it contains;
 *  - doesn't contain a red nightly full motion:check (`motion-nightly`, motion-nightly.yaml) or
 *    accessibility check (`a11y-nightly`, a11y-nightly.yaml) that no newer night of it passed:
 *    push-time motion:check runs only what a change can reach, and the release gate's axe only
 *    the main screens, so the nightlies are what see the rest (phase 6 of the motion runtime);
 *  - had no Todo Feedback item filed after it landed (one still open and not a design question
 *    assigned to the maintainer): a report while it was on ensydo-dev restarts the wait for a newer commit.
 * When none does, nothing is released (exit 0, `nothing to release: no commit qualifies …` with
 * why for each one looked at): a release only goes out from a commit that passed, never main's tip
 * as a fallback. `ensydo-ship <commit>` stays the override and skips all of this.
 * Apart from its I/O (ship.ts `pickNext`) so it's unit tested.
 */
import type { Status } from './gitea.ts';

/** Statuses that say nothing about the commit: motion's shards (`motion` and `motion-nightly` sum
 * them up), the release hold and the land queue (both kept on the repo's first commit). */
const IGNORED = [/^motion(-nightly)? \d+\/\d+$/, /^release-hold$/, /^land-queue\//];

/** The nightly full motion:check's status (motion-nightly.yaml). */
export const NIGHTLY = 'motion-nightly';

/** The nightly runs whose red holds commits back (see pickRelease), with what each checks. */
export const NIGHTLIES = [
  { context: NIGHTLY, what: 'the nightly full motion:check' },
  // Every screen through axe (a11y-nightly.yaml, BJoidY8h).
  { context: 'a11y-nightly', what: 'the nightly accessibility check' },
] as const;

/** The gates a commit must have passed on main, besides its CI. */
export const MUST = ['e2e', 'motion'] as const;

/**
 * Whether these statuses show the WHOLE e2e suite green on a commit: dev/dev-check-status.sh's
 * `dev-e2e/<k>of<n>` (success only) for every shard k of some n (52ycVFh9). A spec list or a
 * repeat run sets none; a landing's check of the whole suite does (1 of 1, or 2 of 2).
 */
export function wholeCovers(statuses: { context: string; status: string }[]): boolean {
  const have = new Map<number, Set<number>>();
  for (const s of statuses) {
    const m = /^dev-e2e\/(\d+)of(\d+)$/.exec(s.context);
    if (!m || s.status !== 'success') continue;
    const [k, n] = [Number(m[1]), Number(m[2])];
    if (n < 1 || k < 1 || k > n) continue;
    (have.get(n) ?? have.set(n, new Set()).get(n)!).add(k);
  }
  return [...have].some(([n, ks]) => ks.size === n);
}

/** null when everything main ran on the commit passed, else why not (`e2e failure`). */
export function notPassed(statuses: Status[]): string | null {
  const st = statuses.filter((s) => !IGNORED.some((r) => r.test(s.context)));
  if (!st.some((s) => s.context.startsWith('CI / '))) return 'no CI of its own';
  for (const g of MUST) {
    const s = st.find((x) => x.context === g);
    // e2e-main skips a tree a landing's check ran whole (52ycVFh9): no `e2e` status, the commit
    // stays a candidate and the release's own e2e gate runs the suite.
    if (!s && !(g === 'e2e' && wholeCovers(st))) return `no ${g} yet`;
  }
  const bad = st.filter((s) => s.status !== 'success');
  if (bad.length) return bad.map((s) => `${s.context} ${s.status}`).join(', ');
  return null;
}

/** When the commit came to main: its first CI status (ms), or null without one. */
export function landedAt(statuses: Status[]): number | null {
  const at = statuses
    .filter((s) => s.context.startsWith('CI / ') && s.created_at)
    .map((s) => Date.parse(s.created_at!))
    .filter((t) => !Number.isNaN(t));
  return at.length ? Math.min(...at) : null;
}

/** A break an open main-red task names: commits from `sha` on (`after`: only those after it). */
export interface Red {
  sha: string;
  after: boolean;
  task: string;
}

/** A task as `ensydo ls --json` gives it (the parts read here). */
export interface Task {
  code: string;
  title: string;
  done?: boolean;
  wontdo?: boolean;
  assigneeEmail?: string | null;
  comments?: { createdAt?: string }[] | string;
}

/**
 * The breaks open main-red tasks name (main-e2e-logic.ts `taskTitle`): `since <c>` (c broke it),
 * `since <from>..<to>` (one after the green `from` did), `(also on <g>, the last green)` (red on
 * g too). A flaky one ("not reproduced") names none. Short SHAs, as in the titles.
 */
export function redBreaks(tasks: Task[], branch = 'main'): Red[] {
  const out: Red[] = [];
  for (const t of tasks) {
    if (t.done || t.wontdo || !t.title.startsWith(`e2e red on ${branch}:`)) continue;
    const range = / since ([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})\s*$/.exec(t.title);
    const one = / since ([0-9a-f]{7,40})\s*$/.exec(t.title);
    const old = /\(also on ([0-9a-f]{7,40}), the last green\)\s*$/.exec(t.title);
    if (range) out.push({ sha: range[1]!, after: true, task: t.code });
    else if (one) out.push({ sha: one[1]!, after: false, task: t.code });
    else if (old) out.push({ sha: old[1]!, after: false, task: t.code });
  }
  return out;
}

/**
 * Open Todo Feedback items with when they were filed, at the latest: the CLI gives no creation
 * time, so its first comment's (the feedback worker answers each within minutes), or `now` for one
 * nobody answered yet. Items assigned to `owner` (the maintainer, ENSYDO_OWNER) are design
 * questions waiting for them, not bugs.
 */
export function feedbackFiled(
  items: Task[],
  now: number,
  owner = process.env.ENSYDO_OWNER,
): { code: string; at: number }[] {
  return items
    .filter((t) => !t.done && !t.wontdo && (!owner || t.assigneeEmail !== owner))
    .map((t) => {
      const comments = typeof t.comments === 'string' ? safeJson(t.comments) : (t.comments ?? []);
      const at = comments.map((c) => Date.parse(c.createdAt ?? '')).filter((x) => !Number.isNaN(x));
      return { code: t.code, at: at.length ? Math.min(...at) : now };
    });
}

function safeJson(s: string): { createdAt?: string }[] {
  try {
    const v = JSON.parse(s) as unknown;
    return Array.isArray(v) ? (v as { createdAt?: string }[]) : [];
  } catch {
    return [];
  }
}

export interface Candidate {
  sha: string;
  subject: string;
  statuses: Status[];
}

export interface PickInput {
  /** main's first-parent commits since the last release, newest first. */
  commits: Candidate[];
  now: number;
  reds: Red[];
  feedback: { code: string; at: number }[];
  /** Whether `a` is `b` or an ancestor of it (`a` may be a short SHA). */
  contains: (b: string, a: string) => boolean;
  /** Whether `a` and `b` name the same commit (`a` may be short). */
  same: (a: string, b: string) => boolean;
}

/** The commit to release (null: none qualifies) and a line for each commit with checks looked at. */
export function pickRelease(o: PickInput): { sha: string | null; lines: string[] } {
  const lines: string[] = [];
  const hours = (ms: number) => (ms / 3_600_000).toFixed(1);
  let quiet = 0;
  // A red nightly holds back every commit since the last nightly that passed (the break may be
  // in any of them: they had only the push's affected-only motion:check, and no full accessibility
  // check) and every commit after it until a newer nightly passes. (Commits are newest first.)
  const nightlyRed = new Map<string, { sha: string; url: string; what: string }>();
  for (const { context, what } of NIGHTLIES) {
    let red: { sha: string; url: string; what: string } | null = null;
    /** Commits since the last nightly that passed, oldest first */
    let sinceGreen: string[] = [];
    for (const c of [...o.commits].reverse()) {
      const n = c.statuses.find((s) => s.context === context);
      sinceGreen.push(c.sha);
      if (n?.status === 'failure' || n?.status === 'error') {
        red = { sha: c.sha, url: n.target_url, what };
        for (const sha of sinceGreen) if (!nightlyRed.has(sha)) nightlyRed.set(sha, red);
      } else if (n?.status === 'success') {
        red = null;
        sinceGreen = [];
      }
      if (red && !nightlyRed.has(c.sha)) nightlyRed.set(c.sha, red);
    }
  }
  for (const c of o.commits) {
    const label = `${c.sha.slice(0, 8)} ${c.subject.slice(0, 70)}`;
    const why = notPassed(c.statuses);
    if (why === 'no CI of its own') {
      quiet++;
      continue;
    }
    if (why) {
      lines.push(`  not ${label}: ${why}`);
      continue;
    }
    const nightly = nightlyRed.get(c.sha);
    if (nightly) {
      lines.push(
        `  not ${label}: ${nightly.what} is red on ${nightly.sha.slice(0, 8)} (${nightly.url})`,
      );
      continue;
    }
    const landed = landedAt(c.statuses)!;
    const red = o.reds.find((r) => o.contains(c.sha, r.sha) && !(r.after && o.same(r.sha, c.sha)));
    if (red) {
      lines.push(
        `  not ${label}: e2e red on main since ${red.sha.slice(0, 8)} (https://app.ensydo.com/t/${red.task})`,
      );
      continue;
    }
    const fb = o.feedback.filter((f) => f.at > landed);
    if (fb.length) {
      lines.push(
        `  not ${label}: Todo Feedback since it landed (${fb.map((f) => `https://app.ensydo.com/t/${f.code}`).join(', ')})`,
      );
      continue;
    }
    lines.push(
      `  picked ${label}: everything green, on main for ${hours(o.now - landed)} h, no main-red task or feedback since`,
    );
    return { sha: c.sha, lines };
  }
  if (quiet)
    lines.push(
      `  (${quiet === 1 ? '1 commit inside a push has' : `${quiet} commits inside pushes have`} no checks of its own)`,
    );
  return { sha: null, lines };
}
