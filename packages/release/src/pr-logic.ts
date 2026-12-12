/**
 * dev/pr's decisions (pr.ts runs it; tested in pr.test.ts): exit codes, options, the PR's title
 * and body, and what a PR's state means while dev/pr --wait watches it.
 */
import { allowed, breaking, parse, type Commit } from './conventional.ts';

export const EXIT = {
  /** Opened (or updated) with auto-merge on; with --wait: merged */
  ok: 0,
  /** A check is red, it left the merge queue, or it was closed without merging */
  red: 1,
  /** Not ready: not a branch, not clean, a rebase conflict, bad subjects, nothing to open, no token */
  refused: 2,
  /** The push or a GitHub call failed */
  push: 4,
  /** --wait: auto-merge was turned off by someone (a maintainer holds the PR) */
  held: 6,
  /** --wait: still open after --wait-max */
  waiting: 7,
} as const;

export type Method = 'MERGE' | 'SQUASH' | 'REBASE';

export interface PrOpts {
  /** owner/name; default: the remote's GitHub repo */
  repo: string;
  remote: string;
  base: string;
  method: Method;
  auto: boolean;
  wait: boolean;
  /** minutes */
  waitMax: number;
  title: string;
  dry: boolean;
  /** turn auto-merge on again although someone turned it off (a hold) */
  resume: boolean;
}

export function parsePrArgs(argv: string[]): PrOpts {
  const o: PrOpts = {
    repo: '',
    remote: 'origin',
    base: 'main',
    method: 'REBASE',
    auto: true,
    wait: false,
    waitMax: 360,
    title: '',
    dry: false,
    resume: false,
  };
  const val = (i: number, flag: string) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--repo') o.repo = val(i++, a);
    else if (a === '--remote') o.remote = val(i++, a);
    else if (a === '--base') o.base = val(i++, a);
    else if (a === '--title') o.title = val(i++, a);
    else if (a === '--method') {
      const m = val(i++, a).toUpperCase();
      if (m !== 'MERGE' && m !== 'SQUASH' && m !== 'REBASE')
        throw new Error('--method is merge, squash or rebase');
      o.method = m;
    } else if (a === '--wait-max') {
      o.waitMax = Number(val(i++, a));
      if (!(o.waitMax > 0)) throw new Error('--wait-max takes minutes (> 0)');
      o.wait = true;
    } else if (a === '--wait') o.wait = true;
    else if (a === '--no-auto') o.auto = false;
    else if (a === '--dry') o.dry = true;
    else if (a === '--resume') o.resume = true;
    else throw new Error(`unknown option ${a} (dev/pr --help)`);
  }
  return o;
}

/** feat beats fix beats perf beats the rest; a breaking change beats them all. */
function rank(c: Commit): number {
  if (breaking(c)) return 4;
  const t = parse(c.subject)?.type;
  return t === 'feat' ? 3 : t === 'fix' ? 2 : t === 'perf' ? 1 : 0;
}

/**
 * The PR's title (conventional, so a squash merge would still give main a conventional subject):
 * the one commit's subject, else the weightiest commit's (oldest first among equals) with how
 * many more there are.
 */
export function prTitle(commits: Commit[]): string {
  if (!commits.length) throw new Error('no commits');
  let best = commits[0]!;
  for (const c of commits) if (rank(c) > rank(best)) best = c;
  return commits.length === 1 ? best.subject : `${best.subject} (+${commits.length - 1})`;
}

/** The PR's body: every commit, its subject as a heading and its body below. */
export function prBody(commits: Commit[]): string {
  const parts = commits.map((c) => {
    const body = c.body
      .split('\n')
      // trailers stay on the commits; the PR shows what changed
      .filter((l) => !/^(Co-Authored-By|Signed-off-by|Squashed-from):/i.test(l))
      .join('\n')
      .trim();
    return body ? `### ${c.subject}\n\n${body}` : `### ${c.subject}`;
  });
  return `${parts.join('\n\n')}\n\n---\nOpened with \`dev/pr\` (docs/landing.md, "Pull requests").\n`;
}

type Check =
  | {
      __typename: 'CheckRun';
      name: string;
      conclusion: string | null;
      detailsUrl: string | null;
      isRequired: boolean;
    }
  | {
      __typename: 'StatusContext';
      context: string;
      state: string;
      targetUrl: string | null;
      isRequired: boolean;
    };

/** The events that say why auto-merge went off: the merge queue took it out, or someone did. */
export type MergeEvent =
  | { __typename: 'RemovedFromMergeQueueEvent'; createdAt: string; reason: string | null }
  | {
      __typename: 'AutoMergeDisabledEvent';
      createdAt: string;
      reason: string | null;
      actor: { login: string } | null;
    }
  | { __typename: 'AutoMergeEnabledEvent'; createdAt: string }
  | { __typename: 'AddedToMergeQueueEvent'; createdAt: string };

/** A PR as the GraphQL query in pr.ts reads it. */
export interface PrNode {
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  merged: boolean;
  mergeCommit: { oid: string } | null;
  autoMergeRequest: { enabledAt: string } | null;
  mergeQueueEntry: { state: string; position: number | null } | null;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  /** GitHub's own reading (CLEAN, BLOCKED, …); only shown, nothing decides on it */
  mergeStateStatus?: string;
  timelineItems: { nodes: MergeEvent[] };
  commits: {
    nodes: {
      commit: {
        oid: string;
        statusCheckRollup: { state: string; contexts: { nodes: Check[] } } | null;
      };
    }[];
  };
}

export type Verdict =
  | { kind: 'merged'; sha: string }
  | { kind: 'closed' }
  /** confirm: ask again before believing it (a queue exit can show a moment before the merge) */
  | { kind: 'red'; why: string; confirm?: boolean }
  | { kind: 'held'; by: string }
  | { kind: 'conflict' }
  /** checks green and nothing merges it by itself (no auto-merge here) */
  | { kind: 'green' }
  /**
   * auto-merge on, checks green, it merges cleanly, yet not in the merge queue: GitHub's
   * auto-merge sometimes never takes a PR into the queue (1m0zJYEA), so dev/pr enqueues it
   */
  | { kind: 'ready' }
  | { kind: 'pending'; queued: boolean };

const RED_RUN = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
]);
const RED_STATUS = new Set(['FAILURE', 'ERROR']);

/**
 * The red checks of the PR's head, as `name (url)`: only the required ones where main has
 * required checks (an optional job may fail), every one where it has none (a rehearsal repo).
 */
export function redChecks(pr: PrNode): string[] {
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup;
  if (!rollup) return [];
  const all = rollup.contexts.nodes;
  const counted = all.some((c) => c.isRequired) ? all.filter((c) => c.isRequired) : all;
  return counted.flatMap((c) =>
    c.__typename === 'CheckRun'
      ? c.conclusion && RED_RUN.has(c.conclusion)
        ? [`${c.name}${c.detailsUrl ? ` (${c.detailsUrl})` : ''}`]
        : []
      : RED_STATUS.has(c.state)
        ? [`${c.context}${c.targetUrl ? ` (${c.targetUrl})` : ''}`]
        : [],
  );
}

const GREEN_RUN = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

/**
 * Whether the PR's head is green: every check passed, or, where main requires checks, every
 * required one did (an optional job may still run or fail). A head with no checks isn't green.
 * A required check not reported yet (one that waits for the others) is missing here, not
 * pending: --wait's grace poll covers that, and the merge queue runs the checks again anyway.
 */
export function checksGreen(pr: PrNode): boolean {
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup;
  if (!rollup) return false;
  if (rollup.state === 'SUCCESS') return true;
  const required = rollup.contexts.nodes.filter((c) => c.isRequired);
  return (
    required.length > 0 &&
    required.every((c) =>
      c.__typename === 'CheckRun' ? GREEN_RUN.has(c.conclusion ?? '') : c.state === 'SUCCESS',
    )
  );
}

/**
 * Who turned auto-merge off after it was last turned on, if a person (not a bot, not the merge
 * queue) did: a hold. null otherwise.
 */
export function heldBy(pr: PrNode): string | null {
  const ev = pr.timelineItems.nodes;
  const last = ev[ev.length - 1];
  if (!last || last.__typename !== 'AutoMergeDisabledEvent') return null;
  const login = last.actor?.login ?? '';
  if (!login || login.endsWith('[bot]')) return null;
  // the queue's removal comes with its own event just before
  const prev = ev[ev.length - 2];
  if (prev?.__typename === 'RemovedFromMergeQueueEvent' && prev.createdAt === last.createdAt)
    return null;
  return login;
}

/** How long a PR may show no checks at all before we believe it has none (polls). */
export const NO_CHECKS_GRACE = 4;

/**
 * What a PR's state means for dev/pr --wait. `seen`: whether auto-merge was on, and how many
 * polls ran before this one (a fresh PR has no checks reported yet; that isn't green).
 */
export function verdict(pr: PrNode, seen: { auto: boolean; polls: number }): Verdict {
  if (pr.merged || pr.state === 'MERGED') return { kind: 'merged', sha: pr.mergeCommit?.oid ?? '' };
  if (pr.state === 'CLOSED') return { kind: 'closed' };
  const red = redChecks(pr);
  if (red.length) return { kind: 'red', why: `red: ${red.join(', ')}` };
  if (pr.mergeQueueEntry) return { kind: 'pending', queued: true };
  if (pr.mergeable === 'CONFLICTING') return { kind: 'conflict' };
  if (pr.autoMergeRequest || seen.auto) {
    // taken out of the queue since it last went in or auto-merge last went on: red (checked
    // with auto-merge still on too, or dev/pr would enqueue it again and again)
    const ev = pr.timelineItems.nodes;
    const last = (t: MergeEvent['__typename']) =>
      [...ev].reverse().find((e) => e.__typename === t)?.createdAt ?? '';
    const removed = [...ev].reverse().find((e) => e.__typename === 'RemovedFromMergeQueueEvent');
    if (
      removed &&
      removed.createdAt >= last('AutoMergeEnabledEvent') &&
      removed.createdAt >= last('AddedToMergeQueueEvent')
    )
      return {
        kind: 'red',
        why: `it left the merge queue unmerged${removed.__typename === 'RemovedFromMergeQueueEvent' && removed.reason ? ` (${removed.reason})` : ''}: its merge-group checks went red, or it conflicts with main now`,
        confirm: true,
      };
  }
  if (pr.autoMergeRequest)
    return checksGreen(pr) && pr.mergeable === 'MERGEABLE'
      ? { kind: 'ready' }
      : { kind: 'pending', queued: false };
  if (seen.auto) {
    const by = heldBy(pr);
    if (by) return { kind: 'held', by };
    return { kind: 'pending', queued: false }; // the events aren't there yet
  }
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup;
  const green = rollup ? rollup.state === 'SUCCESS' : seen.polls >= NO_CHECKS_GRACE;
  return green && pr.mergeable === 'MERGEABLE'
    ? { kind: 'green' }
    : { kind: 'pending', queued: false };
}

/**
 * Whether enabling auto-merge failed because the PR can merge right now (GitHub refuses auto-merge
 * on a PR whose checks are already green: "clean status") rather than for good.
 */
export const mergeableNow = (msg: string) => /clean status|unstable status/i.test(msg);

/** Whether the repo can't do auto-merge at all (a private repo on GitHub Free, or it's off). */
export const noAutoMerge = (msg: string) =>
  /auto[- ]?merge is not allowed|not allowed for this repository|enablePullRequestAutoMerge.*(not available|disabled)/i.test(
    msg,
  );

export type CommitInfo = { sha: string; subject: string; parents: number };

/** What's wrong with the branch's commits, one line each; [] when they can go to main. */
export function badCommits(commits: CommitInfo[]): string[] {
  const out: string[] = [];
  for (const c of commits) {
    const at = `${c.sha.slice(0, 8)} "${c.subject}"`;
    if (c.parents > 1) out.push(`${at}: a merge commit (main has none: rebase instead)`);
    else if (/^(fixup|squash|amend)! /.test(c.subject))
      out.push(
        `${at}: squash it first (GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash $(git merge-base HEAD origin/main))`,
      );
    else if (/^chore(\([^)]*\))?: wip\b/i.test(c.subject))
      out.push(
        `${at}: a WIP commit; squash the branch into real commits first (git reset --soft $(git merge-base HEAD origin/main), then commit)`,
      );
    else if (!allowed(c.subject))
      out.push(`${at}: not a conventional commit (AGENTS.md › Workflow)`);
  }
  return out;
}
