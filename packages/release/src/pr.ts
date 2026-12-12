#!/usr/bin/env node
/**
 * dev/pr [options]: this worktree's branch to a GitHub pull request in one command (docs/landing.md,
 * "Pull requests"; Bdu39ZYJ). The checks, the merge queue and the merge happen on GitHub, so this
 * only gets the branch there.
 *
 *  1. The worktree is ready: on a branch, clean (untracked files too), no rebase or merge going.
 *  2. Fetch the repo's main and rebase onto it (a branch cut before the squash crosses it by
 *     itself, squash.ts; a start-budget.json conflict merges itself, budget-merge.ts; any other
 *     conflict aborts the rebase and stops).
 *  3. Commit subjects are conventional; no merges, fixup!/squash! or `chore: wip` (pr-logic.ts badCommits).
 *  4. Push the branch to the GitHub repo under its own name with the Ensydo Bot's token
 *     (github-api.ts; a rebased branch replaces its old self with --force-with-lease: only this
 *     branch, never main).
 *  5. Open its PR against main (or update the open one): a conventional title (pr-logic.ts prTitle)
 *     and the commits as the body.
 *  6. Turn on auto-merge (the merge queue merges it once the checks are green; the user can still
 *     review it or turn auto-merge off to hold it). Where the repo has no auto-merge (a private
 *     repo on GitHub Free) --wait merges it itself once green.
 *  7. With --wait: watch it until it merges (`PR MERGED`), a check goes red or it leaves the merge
 *     queue (`PR RED`), someone turns auto-merge off (`PR HELD`) or --wait-max runs out
 *     (`PR WAITING`). A PR that sits green with auto-merge on but outside the merge queue goes
 *     in by enqueuePullRequest: GitHub's auto-merge doesn't always take it (1m0zJYEA).
 *
 * Options: --repo owner/name (default: the remote's GitHub repo), --remote <name> (origin),
 * --base <branch> (main), --method merge|squash|rebase (rebase: main keeps the branch's commits;
 * the merge queue's own setting wins where there is one), --title <t>,
 * --no-auto (open it, no auto-merge; --wait then only watches), --resume (auto-merge on again
 * after someone turned it off to hold the PR), --wait, --wait-max <min> (360; implies --wait), --dry
 * (rebase and check, print the PR, push nothing). Exits: pr-logic.ts EXIT. The last line is one
 * summary: `PR <RESULT>: …`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rebaseResolving } from './budget-merge.ts';
import { Git } from './git.ts';
import {
  defaultSources,
  GitHubError,
  githubRepoOf,
  gitAuthEnv,
  graphql,
  parseRepo,
  repoSlug,
  rest,
  token,
  type Fetch,
  type Repo,
  type Token,
  type TokenSources,
} from './github-api.ts';
import {
  EXIT,
  heldBy,
  mergeableNow,
  noAutoMerge,
  parsePrArgs,
  prBody,
  prTitle,
  verdict,
  type PrNode,
  type PrOpts,
  badCommits,
} from './pr-logic.ts';

class Stop extends Error {
  readonly code: number;
  readonly line: string;
  constructor(code: number, line: string) {
    super(line);
    this.code = code;
    this.line = line;
  }
}

const say = (s: string) => console.log(s);
const step = (s: string) => console.log(`\n== ${s}`);

const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      url state merged mergeable mergeStateStatus
      mergeCommit { oid }
      autoMergeRequest { enabledAt }
      mergeQueueEntry { state position }
      timelineItems(last: 10, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_DISABLED_EVENT, AUTO_MERGE_ENABLED_EVENT, ADDED_TO_MERGE_QUEUE_EVENT]) {
        nodes {
          __typename
          ... on RemovedFromMergeQueueEvent { createdAt reason }
          ... on AutoMergeDisabledEvent { createdAt reason actor { login } }
          ... on AutoMergeEnabledEvent { createdAt }
          ... on AddedToMergeQueueEvent { createdAt }
        }
      }
      commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name conclusion detailsUrl isRequired(pullRequestNumber: $number) }
        ... on StatusContext { context state targetUrl isRequired(pullRequestNumber: $number) }
      } } } } } }
    }
  }
}`;

interface RestPr {
  number: number;
  html_url: string;
  node_id: string;
}

/** Auto-merge: on, mergeable right now, the repo has none, or --no-auto. */
type Auto = 'on' | 'now' | 'none' | 'off';

/** Polls in a row a PR may sit green with auto-merge on before dev/pr enqueues it itself. */
const READY_GRACE = 2;
/** Polls after an enqueue that didn't show before dev/pr tries it again. */
const REENQUEUE = 20;

/** Mint a new token this long before the old one runs out. */
const TOKEN_MARGIN = 5 * 60_000;

export class Pr {
  readonly git: Git;
  readonly o: PrOpts;
  readonly f: Fetch;
  repo!: Repo;
  /** Where git fetches and pushes: the GitHub repo (tests: a local bare repo) */
  gitUrl = '';
  /** The ref the branch rebases onto: <remote>/<base>, or a ref of its own for --repo */
  baseRef = '';
  tok: Token = { value: '', source: '', expiresAt: null };
  /** Where tokens come from (tests: their own) */
  sources: TokenSources = defaultSources();
  branch = '';

  constructor(o: PrOpts, git = new Git(), f: Fetch = fetch) {
    this.o = o;
    this.git = git;
    this.f = f;
  }

  /** git with the token's auth: whether it went through, its output. */
  authed(...args: string[]): { ok: boolean; out: string; err: string } {
    const r = spawnSync('git', ['-c', 'safe.directory=*', ...args], {
      cwd: this.git.dir,
      encoding: 'utf8',
      env: gitAuthEnv(this.tok.value),
    });
    return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
  }

  /** A path in the git dir, absolute (process.cwd() may not be the worktree). */
  private gitPath(p: string) {
    return this.git.run('rev-parse', '--path-format=absolute', '--git-path', p);
  }

  ready() {
    step('worktree');
    const branch = this.git.run('rev-parse', '--abbrev-ref', 'HEAD');
    if (branch === 'HEAD') throw new Stop(EXIT.refused, 'not on a branch');
    if (branch === this.o.base)
      throw new Stop(EXIT.refused, `on ${branch}: work on a branch of your own`);
    for (const p of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'])
      if (existsSync(this.gitPath(p)))
        throw new Stop(EXIT.refused, `a ${p.toLowerCase()} is going on: finish or abort it first`);
    const dirty = this.git.run('status', '--porcelain');
    if (dirty)
      throw new Stop(EXIT.refused, `the worktree isn't clean (commit or remove):\n${dirty}`);
    this.branch = branch;
    say(`branch ${branch}`);
  }

  resolveRepo() {
    if (this.o.repo) {
      this.repo = parseRepo(this.o.repo);
    } else {
      const url = this.git.run('remote', 'get-url', this.o.remote);
      const r = githubRepoOf(url);
      if (!r)
        throw new Stop(
          EXIT.refused,
          `${this.o.remote} (${url}) isn't on GitHub: use --repo owner/name`,
        );
      this.repo = r;
    }
    this.gitUrl ||= `https://github.com/${repoSlug(this.repo)}.git`;
    say(`repo ${repoSlug(this.repo)}`);
  }

  /** A token, minted again when the one we have runs out within TOKEN_MARGIN (--wait runs hours). */
  async auth(now = Date.now()) {
    if (this.tok.value && (this.tok.expiresAt === null || this.tok.expiresAt - now > TOKEN_MARGIN))
      return;
    const first = !this.tok.value;
    try {
      this.tok = await token(this.f, this.repo, this.sources, now);
    } catch (e) {
      throw new Stop(first ? EXIT.refused : EXIT.push, (e as Error).message);
    }
    if (first) say(`token from ${this.tok.source}`);
  }

  /** The repo's own main: <remote>/<base> when --repo is the remote's, else a ref of dev/pr's. */
  fetchBase() {
    step(`fetch ${repoSlug(this.repo)} ${this.o.base}`);
    const remoteRepo = (() => {
      try {
        return githubRepoOf(this.git.run('remote', 'get-url', this.o.remote));
      } catch {
        return null;
      }
    })();
    const own =
      remoteRepo && repoSlug(remoteRepo).toLowerCase() === repoSlug(this.repo).toLowerCase();
    this.baseRef = own
      ? `refs/remotes/${this.o.remote}/${this.o.base}`
      : `refs/dev-pr/${repoSlug(this.repo)}/${this.o.base}`;
    const r = this.authed(
      'fetch',
      '--no-tags',
      '-q',
      this.gitUrl,
      `+refs/heads/${this.o.base}:${this.baseRef}`,
    );
    if (!r.ok) throw new Stop(EXIT.push, `fetching ${this.o.base} failed: ${r.err}`);
    say(`${this.o.base} is ${this.git.commit(this.baseRef)!.slice(0, 12)}`);
  }

  rebase() {
    step(`rebase onto ${this.o.base}`);
    if (this.git.isAncestor(this.baseRef, 'HEAD')) say('already on it');
    else {
      const { ok, notes } = rebaseResolving(this.git, this.baseRef);
      for (const n of notes) say(n);
      if (!ok) {
        const files = this.git.run('diff', '--name-only', '--diff-filter=U');
        // whichever backend ran it: never leave a half-rebased worktree behind
        if (existsSync(this.gitPath('rebase-merge')) || existsSync(this.gitPath('rebase-apply')))
          this.git.ok('rebase', '--abort');
        throw new Stop(
          EXIT.refused,
          notes.find((n) => n.includes('fetch the old history')) ??
            `rebasing onto ${this.o.base} conflicts${files ? ` in ${files.split('\n').join(', ')}` : ''}: rebase by hand, then dev/pr again`,
        );
      }
    }
    const n = this.git.count(`${this.baseRef}..HEAD`);
    if (!n) throw new Stop(EXIT.refused, `nothing to open: no commits beyond ${this.o.base}`);
    const infos = this.git
      .run('log', '--format=%H%x1f%s%x1f%P', `${this.baseRef}..HEAD`)
      .split('\n')
      .map((l) => {
        const [sha = '', subject = '', parents = ''] = l.split('\x1f');
        return { sha, subject, parents: parents.split(' ').filter(Boolean).length };
      });
    const bad = badCommits(infos);
    if (bad.length) throw new Stop(EXIT.refused, `fix these commits first:\n${bad.join('\n')}`);
    say(`${n} commit${n === 1 ? '' : 's'}`);
  }

  push() {
    step(`push ${this.branch}`);
    const head = this.git.commit('HEAD')!;
    const ls = this.authed('ls-remote', this.gitUrl, `refs/heads/${this.branch}`);
    if (!ls.ok) throw new Stop(EXIT.push, `ls-remote failed: ${ls.err}`);
    const theirs = ls.out.split(/\s/)[0] || '';
    if (theirs === head) return say('already there');
    // Only this branch's own earlier push is replaced, and only if nobody pushed to it since.
    const lease = theirs ? [`--force-with-lease=refs/heads/${this.branch}:${theirs}`] : [];
    const r = this.authed(
      '-c',
      'core.hooksPath=/dev/null',
      'push',
      '-q',
      ...lease,
      this.gitUrl,
      `HEAD:refs/heads/${this.branch}`,
    );
    if (!r.ok) {
      const workflows = /workflows?` permission|refusing to allow a GitHub App/i.test(r.err);
      throw new Stop(
        EXIT.push,
        workflows
          ? `the push changes .github/workflows and the App lacks the Workflows permission (repo settings): ${r.err}`
          : `the push failed: ${r.err}`,
      );
    }
    say(`${theirs ? `${theirs.slice(0, 12)} → ` : ''}${head.slice(0, 12)}`);
  }

  private async api<T>(method: string, path: string, body?: unknown) {
    await this.auth();
    return rest<T>(this.f, this.tok.value, method, path, body);
  }

  private async gq<T>(query: string, variables: Record<string, unknown>) {
    await this.auth();
    return graphql<T>(this.f, this.tok.value, query, variables);
  }

  /** Opens the PR, or updates the open one (then also returns whether it was there already). */
  async openPr(): Promise<{ pr: RestPr; existed: boolean }> {
    step('pull request');
    const commits = this.git.commits(this.baseRef, 'HEAD');
    const title = this.o.title || prTitle(commits);
    const body = prBody(commits);
    const slug = repoSlug(this.repo);
    const open = await this.api<RestPr[]>(
      'GET',
      `/repos/${slug}/pulls?state=open&head=${encodeURIComponent(`${this.repo.owner}:${this.branch}`)}`,
    );
    if (open[0]) {
      await this.api('PATCH', `/repos/${slug}/pulls/${open[0].number}`, { title, body });
      say(`updated ${open[0].html_url}: ${title}`);
      return { pr: open[0], existed: true };
    }
    const pr = await this.api<RestPr>('POST', `/repos/${slug}/pulls`, {
      title,
      body,
      head: this.branch,
      base: this.o.base,
    });
    say(`opened ${pr.html_url}: ${title}`);
    return { pr, existed: false };
  }

  async autoMerge(pr: RestPr): Promise<Auto> {
    step('auto-merge');
    const m = `mutation($id: ID!, $method: PullRequestMergeMethod) {
      enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method }) { clientMutationId }
    }`;
    try {
      await this.gq(m, { id: pr.node_id, method: this.o.method });
      say(`on (${this.o.method.toLowerCase()})`);
      return 'on';
    } catch (e) {
      const msg = (e as Error).message;
      if (mergeableNow(msg)) {
        say('the checks are green already: merging it now');
        return 'now';
      }
      if (noAutoMerge(msg)) {
        say(`the repo has no auto-merge (${msg}): --wait merges it once green`);
        return 'none';
      }
      throw e;
    }
  }

  /**
   * Merge it ourselves (no auto-merge, or green already); a merge queue takes it in instead.
   * Whether it went: a merge GitHub refuses for now (a review required, a method the repo
   * doesn't allow) leaves the PR open, said in the log.
   */
  async mergeNow(pr: RestPr): Promise<boolean> {
    try {
      await this.api('PUT', `/repos/${repoSlug(this.repo)}/pulls/${pr.number}/merge`, {
        merge_method: this.o.method.toLowerCase(),
      });
      say('merged');
      return true;
    } catch (e) {
      if (!(e instanceof GitHubError) || e.status !== 405) throw e;
      if (!/merge queue/i.test(e.message)) {
        say(`GitHub won't merge it now: ${e.message}`);
        return false;
      }
      await this.enqueue(pr);
      say('in the merge queue');
      return true;
    }
  }

  async enqueue(pr: RestPr): Promise<void> {
    await this.gq(
      `mutation($id: ID!) { enqueuePullRequest(input: { pullRequestId: $id }) { clientMutationId } }`,
      { id: pr.node_id },
    );
  }

  async state(pr: RestPr): Promise<PrNode> {
    const d = await this.gq<{ repository: { pullRequest: PrNode } }>(PR_QUERY, {
      owner: this.repo.owner,
      name: this.repo.name,
      number: pr.number,
    });
    return d.repository.pullRequest;
  }

  async wait(pr: RestPr, auto: Auto, pollMs = 30_000): Promise<number> {
    step(`wait (up to ${this.o.waitMax} min)`);
    const seen = { auto: auto === 'on', polls: 0 };
    const end = Date.now() + this.o.waitMax * 60_000;
    let last = '';
    let merging = false;
    let doubt = false;
    /** polls in a row that found it ready (auto-merge on, green) but not in the queue */
    let ready = 0;
    let enqueueErr = '';
    for (;;) {
      const node = await this.state(pr);
      const v = verdict(node, seen);
      seen.polls++;
      if (node.autoMergeRequest) seen.auto = true;
      const line =
        v.kind === 'pending'
          ? v.queued
            ? 'in the merge queue'
            : 'checks running'
          : v.kind === 'ready'
            ? `checks green, auto-merge on, not in the merge queue (GitHub: ${node.mergeStateStatus ?? '?'})`
            : v.kind === 'green' && auto === 'off'
              ? 'green, waiting for someone to merge it (--no-auto)'
              : v.kind;
      if (line !== last) say(`${new Date().toISOString().slice(11, 19)} ${line}`);
      last = line;
      let next = pollMs;
      switch (v.kind) {
        case 'merged':
          throw new Stop(EXIT.ok, `PR MERGED: ${pr.html_url} (${v.sha.slice(0, 12)})`);
        case 'closed':
          throw new Stop(EXIT.red, `PR CLOSED: ${pr.html_url} was closed without merging`);
        case 'red':
          if (v.confirm && !doubt) {
            doubt = true; // ask once more: a merge can show as a queue exit for a moment
            next = Math.min(pollMs, 5_000);
            break;
          }
          throw new Stop(EXIT.red, `PR RED: ${pr.html_url}: ${v.why}`);
        case 'held':
          throw new Stop(
            EXIT.held,
            `PR HELD: ${pr.html_url}: ${v.by} turned auto-merge off (to review it?); dev/pr --resume turns it on again`,
          );
        case 'conflict':
          throw new Stop(
            EXIT.red,
            `PR RED: ${pr.html_url} conflicts with ${this.o.base}: run dev/pr again to rebase`,
          );
        case 'green':
          if (auto !== 'off' && !merging) merging = await this.mergeNow(pr);
          break;
        case 'ready':
          // give GitHub's auto-merge a poll to take it, then put it in the queue ourselves
          // (again only if it still sits outside after REENQUEUE more polls; not with --no-auto,
          // where --wait only watches)
          if (auto !== 'off' && ++ready >= READY_GRACE && (ready - READY_GRACE) % REENQUEUE === 0) {
            try {
              await this.enqueue(pr);
              say(
                "GitHub's auto-merge left it out of the merge queue: added it (enqueuePullRequest)",
              );
            } catch (e) {
              const msg = (e as Error).message;
              if (msg !== enqueueErr)
                say(`couldn't add it to the merge queue (trying again): ${msg}`);
              enqueueErr = msg;
              ready = 0; // try again after another grace
            }
          }
          break;
      }
      if (v.kind !== 'ready') ready = 0;
      if (v.kind !== 'red') doubt = false;
      if (Date.now() + next > end)
        throw new Stop(
          EXIT.waiting,
          `PR WAITING: ${pr.html_url} still open (${line}) after ${this.o.waitMax} min`,
        );
      await new Promise((r) => setTimeout(r, next));
    }
  }

  async run(): Promise<never> {
    this.ready();
    this.resolveRepo();
    await this.auth();
    this.fetchBase();
    this.rebase();
    if (this.o.dry) {
      const commits = this.git.commits(this.baseRef, 'HEAD');
      say(`\n${this.o.title || prTitle(commits)}\n\n${prBody(commits)}`);
      throw new Stop(
        EXIT.ok,
        `PR DRY: ${this.branch} is ready for ${repoSlug(this.repo)} (nothing pushed)`,
      );
    }
    await this.auth(); // the rebase may have taken a while
    this.push();
    let pr: RestPr;
    let auto: Auto = 'off';
    try {
      const opened = await this.openPr();
      pr = opened.pr;
      if (opened.existed && this.o.auto && !this.o.resume) {
        // someone holds it: a new push doesn't lift the hold
        const node = await this.state(pr);
        const by = node.autoMergeRequest ? null : heldBy(node);
        if (by)
          throw new Stop(
            EXIT.held,
            `PR HELD: ${pr.html_url} updated; ${by} turned auto-merge off, so it stays off (dev/pr --resume turns it on again)`,
          );
      }
      if (this.o.auto) auto = await this.autoMerge(pr);
      if (auto === 'now' && !(await this.mergeNow(pr))) auto = 'none';
    } catch (e) {
      if (e instanceof Stop) throw e;
      throw new Stop(EXIT.push, `PR FAILED: ${(e as Error).message}`);
    }
    if (!this.o.wait)
      throw new Stop(
        EXIT.ok,
        `PR OPEN: ${pr.html_url}${auto === 'on' ? ' (auto-merge on)' : auto === 'none' ? ' (no auto-merge here: merge it, or dev/pr --wait)' : ''}`,
      );
    try {
      return (await this.wait(pr, auto)) as never;
    } catch (e) {
      if (e instanceof Stop) throw e;
      throw new Stop(EXIT.push, `PR FAILED: ${(e as Error).message}`);
    }
  }
}

const HELP = `dev/pr [options]: push this branch to GitHub and open its pull request with auto-merge.
--repo owner/name  --remote origin  --base main  --method rebase|squash|merge  --title <t>
--no-auto  --resume  --wait  --wait-max <min>  --dry          (docs/landing.md, "Pull requests")`;

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    say(HELP);
    return 0;
  }
  try {
    await new Pr(parsePrArgs(argv)).run();
  } catch (e) {
    if (e instanceof Stop) {
      say(
        `\n${e.line.startsWith('PR ') ? e.line : `PR ${e.code === EXIT.refused ? 'REFUSED' : 'FAILED'}: ${e.line}`}`,
      );
      return e.code;
    }
    say(`\nPR FAILED: ${(e as Error).message}`);
    return EXIT.push;
  }
  return EXIT.ok;
}

if (import.meta.main) main().then((code) => process.exit(code));
