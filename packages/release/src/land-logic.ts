/**
 * dev/land's decisions (land.ts runs it; tested in land.test.ts): exit codes, which commits may
 * land, which packages' tests and lint a change needs, which red tests are ours, the options.
 */
import { parseDiff, type Selection } from './affected.ts';
import { allowed } from './conventional.ts';

export const EXIT = {
  /** On main (and CI green, unless --no-ci) */
  landed: 0,
  /** A check is red: subjects, pnpm check, lint, unit tests, e2e; main untouched */
  red: 1,
  /** The worktree isn't ready: not a branch, not clean, a rebase going, a conflict, nothing to land */
  refused: 2,
  /** The e2e check couldn't run (refused, preempted every time, no results); main untouched */
  noE2e: 3,
  /** main kept moving, or the push failed */
  push: 4,
  /** On main, but its CI went red there: fix it now */
  ciRed: 5,
  /** The release freeze didn't lift within --freeze-wait */
  frozen: 6,
  /**
   * Waited in the land queue for --park-after min without its turn (Bash's 2 h limit would kill
   * it): run dev/land again now, it keeps its place (KdZwodY8); main untouched
   */
  waiting: 7,
} as const;

export type CommitInfo = { sha: string; subject: string; parents: number };

/** What's wrong with the commits to land, one line each; [] when they can go to main. */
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

export type Pkg = { name: string; dir: string; deps: string[]; scripts: string[] };

/** The workspace packages a path belongs to (by folder), [] for none. */
export function packageOf(path: string, pkgs: Pkg[]): Pkg | undefined {
  return pkgs.find((p) => path.startsWith(`${p.dir}/`));
}

/** The packages whose unit tests a change runs: those touched and those depending on them. */
export function testedPackages(paths: string[], pkgs: Pkg[]): Pkg[] {
  const touched = new Set(
    paths.map((p) => packageOf(p, pkgs)?.name).filter((n): n is string => !!n),
  );
  for (let grew = true; grew;) {
    grew = false;
    for (const p of pkgs)
      if (!touched.has(p.name) && p.deps.some((d) => touched.has(d))) {
        touched.add(p.name);
        grew = true;
      }
  }
  return pkgs.filter(
    (p) => touched.has(p.name) && p.scripts.some((s) => s === 'test' || s === 'test:coverage'),
  );
}

/** Whether a change needs the Android app's Robolectric tests (`android-unit`): apps/android
 * changed, other than its docs. */
export const touchesAndroid = (paths: string[]) =>
  paths.some((p) => p.startsWith('apps/android/') && !p.endsWith('.md'));

/**
 * Whether a change can break the desktop app's e2e (`desktop-e2e`, apps/desktop/e2e; EoSCLRu6):
 * the app's own code or what it bundles, the web app and the packages it builds from. Most of its
 * reds came from ordinary web UI changes (login ways, row tags, the theme colour), which no path
 * list of "desktop" files would catch; the check is ~3 min beside the e2e. Not tests, docs, the
 * web app's e2e, nor the packaging (Flatpak, Windows), which these tests don't load.
 */
export const touchesDesktop = (paths: string[]) =>
  paths.some(
    (p) =>
      /^(apps\/desktop|apps\/web|packages\/(core|client))\//.test(p) &&
      !/\.(md|test\.ts)$/.test(p) &&
      !/^apps\/web\/e2e[^/]*\//.test(p) &&
      !/^apps\/desktop\/(flatpak|windows|test|dev)\//.test(p) &&
      !/^apps\/web\/src\/routes\/dev\//.test(p),
  );

/** `test:coverage` where the package has one (its floors), else `test`. */
export const unitScript = (p: Pkg) =>
  p.scripts.includes('test:coverage') ? 'test:coverage' : 'test';

/**
 * Whether the whole repo's lint has to run (pnpm check lints only the changed files): the
 * ESLint config, a tsconfig, a package.json or the lockfile changed, or an `export` line of a
 * shared module (a package, apps/web's lib): a rule can then fail in a file that uses it.
 */
export function needsFullLint(diff: string): boolean {
  for (const f of parseDiff(diff)) {
    const path = f.path || f.oldPath;
    if (
      /(^|\/)(eslint\.config\.[cm]?[jt]s|tsconfig[^/]*\.json|package\.json)$|^pnpm-lock\.yaml$/.test(
        path,
      )
    )
      return true;
    if (
      !/^(packages\/[^/]+\/src|apps\/web\/src\/lib)\/.*\.(ts|svelte)$/.test(path) ||
      /\.test\.ts$/.test(path)
    )
      continue;
    if (f.hunks.some((h) => [...h.removed, ...h.added].some((l) => /^\s*export\b/.test(l))))
      return true;
  }
  return false;
}

/** A failing test as dev-check names it: `file:line title`; the same test elsewhere: file + title. */
export const testKey = (t: string) => t.replace(/:\d+ /, ' ');

/** Our red tests that aren't red on main too (those are main's). */
export function oursOnly(ours: string[], main: string[]): string[] {
  const theirs = new Set(main.map(testKey));
  return ours.filter((t) => !theirs.has(testKey(t)));
}

/** A recheck's e2e results as dev/land reads them: on our commit (after) and on main (before). */
export interface Recheck {
  /** dev/remote-check's exit: 0 green, 1 red, else it couldn't tell */
  code: number;
  results: { label: string; check: string; result: string; failures?: string[] }[];
}

/**
 * Which of the first run's red e2e tests are ours (WkhhSFgl). The red specs run again on our
 * commit and on main's in one dispatch: a test red again on ours and not red on main is ours; red
 * on main too, it's main's; green on ours this time, it was flaky (runner load: 4 landings at once
 * turned 8 of 11 dev-checks red) and doesn't stop the land. When the recheck couldn't
 * run or gave no e2e result for our commit, every first red counts as ours (minus main's, if main's
 * side ran), as before.
 *
 * `earlier`: the tests red in earlier landing checks of the same branches (RedLog, 8uF9nDYe). One
 * the recheck finds green but that was red in an earlier check too isn't flaky but ours: red
 * twice under the full suite's load, green alone. gMAtEoIl's e366c214 broke tasks.spec:1298 that
 * way: red in 4 whole-suite checks (runs 7509, 7534, 7538, 7581), green when rechecked alone
 * (7512, 7536, 7584), so it landed and turned main red.
 */
export function recheckVerdict(
  first: string[],
  recheck: Recheck,
  earlier: string[] = [],
): { ours: string[]; mains: string[]; flaky: string[]; twice: string[] } {
  const e2e = (label: string) =>
    recheck.code === 0 || recheck.code === 1
      ? recheck.results.find((r) => r.label === label && r.check === 'e2e')
      : undefined;
  const told = (r: ReturnType<typeof e2e>) => r && (r.result === 'green' || r.result === 'red');
  const after = e2e('after');
  const before = e2e('before');
  const mainRed = told(before) ? (before!.failures ?? []) : [];
  if (!told(after)) {
    const ours = oursOnly(first, mainRed);
    return { ours, mains: first.filter((t) => !ours.includes(t)), flaky: [], twice: [] };
  }
  const again = after!.failures ?? [];
  const ours = oursOnly(again, mainRed);
  const redAgain = new Set(again.map(testKey));
  const redEarlier = new Set(earlier.map(testKey));
  const green = first.filter((t) => !redAgain.has(testKey(t)));
  const twice = oursOnly(
    green.filter((t) => redEarlier.has(testKey(t))),
    mainRed,
  );
  return {
    ours: [...ours, ...twice],
    mains: again.filter((t) => !ours.includes(t)),
    flaky: green.filter((t) => !twice.includes(t)),
    /** Of `ours`: green on the recheck, ours only by an earlier red (a bisect can't place them) */
    twice,
  };
}

/**
 * The e2e tests red in each branch's landing checks (~/.cache/land/reds.json, per box): branch →
 * test → when it was last red (ms). Read for recheckVerdict's `earlier`; entries older than a day
 * drop out.
 */
export type RedLog = Record<string, Record<string, number>>;
export const RED_LOG_DAYS = 1;

/** The tests red in `branches`' checks within the last day. */
export function earlierReds(log: RedLog, branches: string[], now: number): string[] {
  const cut = now - RED_LOG_DAYS * 86_400_000;
  return [
    ...new Set(
      branches.flatMap((b) =>
        Object.entries(log[b] ?? {})
          .filter(([, at]) => at >= cut)
          .map(([t]) => t),
      ),
    ),
  ];
}

/** When and on which branch `test` was last red in the log (for the stop message). */
export function redSince(log: RedLog, test: string): string {
  const k = testKey(test);
  const hits = Object.entries(log).flatMap(([b, ts]) =>
    Object.entries(ts)
      .filter(([t]) => testKey(t) === k)
      .map(([, at]) => ({ b, at })),
  );
  const last = hits.sort((x, y) => y.at - x.at)[0];
  return last ? `on ${last.b} at ${new Date(last.at).toISOString().slice(0, 16)}Z` : 'earlier';
}

/** The log with `tests` red on `branch` now, and without entries older than a day. */
export function rememberReds(log: RedLog, branch: string, tests: string[], now: number): RedLog {
  const cut = now - RED_LOG_DAYS * 86_400_000;
  const out: RedLog = {};
  for (const [b, ts] of Object.entries({ ...log, [branch]: { ...log[branch] } })) {
    const kept = Object.fromEntries(Object.entries(ts).filter(([, at]) => at >= cut));
    if (b === branch) for (const t of tests) kept[t] = now;
    if (Object.keys(kept).length) out[b] = kept;
  }
  return out;
}

/**
 * Whether the recheck told anything about the e2e tests on our commit (`again`: it ran them there)
 * and on main's (`main`): a green or red result, not a timeout or a run that couldn't start.
 */
export function recheckTold(recheck: Recheck): { again: boolean; main: boolean } {
  const ran = recheck.code === 0 || recheck.code === 1;
  const told = (label: string) =>
    ran &&
    recheck.results.some(
      (r) => r.label === label && r.check === 'e2e' && (r.result === 'green' || r.result === 'red'),
    );
  return { again: told('after'), main: told('before') };
}

/** The specs (as remote-check lists them, e2e/x.spec.ts) of failing tests. */
export const specsOf = (tests: string[]) => [
  ...new Set(tests.map((t) => `e2e/${t.replace(/:\d+ .*$/, '')}`)),
];

/** The specs both selections pick (after main moved: what the new commits overlap with). */
export function overlap(ours: Selection, theirs: Selection): string[] {
  const a = ours.all.length ? null : new Set(ours.specs.keys());
  const b = theirs.all.length ? null : new Set(theirs.specs.keys());
  if (!a && !b) return ['*'];
  if (!a) return [...b!];
  if (!b) return [...a];
  return [...a].filter((s) => b.has(s));
}

/**
 * What was red in a check on the runners, for a red batch's bisect (BZMQnkB9): the check kinds as
 * dev/remote-check names them (`check`, `unit`, `android-unit`) whose result was red, and the e2e
 * tests (`file:line title`) red after dev/land's recheck and not on main.
 */
export interface RedParts {
  checks: string[];
  tests: string[];
  /** The tests were red again when the recheck ran them on the same commit (check kinds never run twice) */
  again: boolean;
  /** main's commit ran them in the recheck: they're known green there (else main's, and not here) */
  mainGreen: boolean;
  /** The runs that showed them */
  urls: string[];
  /**
   * The e2e check (`e2e` or `e2e:<specs>`) a red check stopped (--fail-fast, 8uF9nDYe): its tests
   * never ran, so the stack that lands must run it first (land-queue.ts takeTurn)
   */
  unchecked?: string;
}

/**
 * A step that stops dev/land: its exit code and the summary line's reason; `red`, when a check was
 * red on the runners and dev/land can say what exactly (not for errors, timeouts or no results).
 */
export class Stop extends Error {
  code: number;
  red?: RedParts;
  constructor(code: number, message: string, red?: RedParts) {
    super(message);
    this.code = code;
    if (red) this.red = red;
  }
}

/**
 * dev/land parks (ends `LAND WAITING`, EXIT.waiting) when it has run this long and its turn in the
 * land queue hasn't come (KdZwodY8): Bash's 2 h limit would kill it otherwise. 90 min leaves a
 * check (~15 min), the push and some of main's CI before the limit if its turn comes just before.
 * Its ticket's last row is fresh then, so a restart within REJOIN (land-queue.ts) takes the place
 * back.
 */
export const PARK = 90 * 60_000;

export type Opts = {
  gateFix: boolean;
  e2e: boolean;
  ci: boolean;
  dry: boolean;
  /** check, lint and unit on the box even while the fastest runner is online */
  local: boolean;
  /** wait in the land queue before the runner checks (src/land-queue.ts) */
  queue: boolean;
  freezeWait: number;
  /**
   * pnpm check and the touched packages' unit tests on the box before the land queue, even when
   * the runners run them too (8uF9nDYe); --no-precheck skips it (workflow-only changes)
   */
  precheck: boolean;
  /**
   * Minutes after which dev/land parks while its turn in the land queue hasn't come (EXIT.waiting,
   * PARK); 0: never
   */
  parkAfter: number;
  /** Commits (sha prefixes) the landing may undo (--allow-revert, land-revert.ts) */
  allowRevert: string[];
};

export function parseLandArgs(argv: string[]): Opts {
  const o: Opts = {
    gateFix: false,
    e2e: true,
    ci: true,
    dry: false,
    local: false,
    queue: true,
    freezeWait: 180,
    precheck: true,
    parkAfter: PARK / 60_000,
    allowRevert: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--gate-fix') o.gateFix = true;
    else if (a === '--no-e2e') o.e2e = false;
    else if (a === '--no-ci') o.ci = false;
    else if (a === '--dry') o.dry = true;
    else if (a === '--local') o.local = true;
    else if (a === '--no-queue') o.queue = false;
    else if (a === '--no-precheck') o.precheck = false;
    else if (a === '--freeze-wait') o.freezeWait = Number(argv[++i]);
    else if (a === '--park-after') o.parkAfter = Number(argv[++i]);
    else if (a === '--allow-revert') {
      const sha = argv[++i] ?? '';
      if (!/^[0-9a-f]{7,40}$/i.test(sha))
        throw new Stop(EXIT.refused, '--allow-revert takes a commit (7+ hex digits)');
      o.allowRevert.push(sha);
    } else throw new Stop(EXIT.refused, `unknown option ${a} (dev/land --help)`);
  }
  if (!Number.isFinite(o.freezeWait) || o.freezeWait < 0)
    throw new Stop(EXIT.refused, '--freeze-wait takes minutes');
  if (!Number.isFinite(o.parkAfter) || o.parkAfter < 0)
    throw new Stop(EXIT.refused, '--park-after takes minutes (0: never)');
  return o;
}

/** Changed lines (added + removed) up to which a landing is tiny (land-queue.ts TINY_PAIR). */
export const TINY_LINES = 50;

/**
 * Whether a landing is tiny (a tiny landing): at most TINY_LINES changed lines, or only tests
 * and docs. `numstat`: `git diff --numstat` lines (`added\tremoved\tpath`; `-` for binary files,
 * which count as big).
 */
export function isTiny(numstat: string): boolean {
  const rows = numstat
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
  if (!rows.length) return false;
  const testOrDoc = (p: string) =>
    /(^|\/)(e2e|test|tests|__tests__|docs)\//.test(p) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) ||
    /\.md$/.test(p);
  if (rows.every(([, , p = '']) => testOrDoc(p))) return true;
  let n = 0;
  for (const [a = '-', d = '-'] of rows) {
    if (a === '-' || d === '-') return false;
    n += Number(a) + Number(d);
  }
  return n <= TINY_LINES;
}

/**
 * Where dev/land runs pnpm check and the unit tests on the box (8uF9nDYe): always when the
 * runners won't (`remote` false); otherwise once, after the rebase and before taking a ticket in
 * the land queue (`first`: the first check of this run, not a batch's stack or a re-check after
 * main moved), so a check-red branch never holds the queue or turns a batch red. A svelte-check red
 * after a rebase onto someone else's commit can cost red batches of ~17 min each.
 */
export function boxChecks(o: Pick<Opts, 'precheck'>, remote: boolean, first: boolean): boolean {
  return !remote || (o.precheck && first);
}

/**
 * A restart that takes its earlier run's place in the land queue skips the box's precheck
 * (KdZwodY8) only when the branch's change is the one that passed it (`patch`: the patch-id of
 * base..HEAD now; `passed`: the one recorded when the precheck last went green on this branch).
 * (2W61vqES) A rebase that stopped on conflicts, resolved by hand and followed by dev/land again
 * within 30 min would skip the precheck, and unused imports left by the resolution would be red
 * on the runners twice (~45 min of queue each).
 */
export function precheckPassedFor(patch: string, passed: string | null): boolean {
  // No record: a run from before this rule (it passed its precheck then); keep its place.
  if (passed === null) return true;
  return patch !== '' && patch === passed;
}

/**
 * The red result of the merge train's check ahead (UWuoAdch) stands for our check at our turn
 * when it checked the same tree with the same checks (2W61vqES): a fresh full check of it only
 * says red again ~15–35 min later: a red ahead, then the identical tree red again at its turn.
 * Only a real red counts: exit 1 with results, every part not green either red or stopped by a red
 * beside it (dev/remote-check exits 1 for a timeout or a runner error too: those check again).
 */
export function aheadRedStands(
  ahead: {
    tree: string;
    args: string[];
    code: number;
    results: { label?: string; result?: string }[];
  } | null,
  tree: string,
  args: string[],
): boolean {
  const after = ahead?.results.filter((x) => x.label === 'after') ?? [];
  return (
    !!ahead &&
    ahead.code === 1 &&
    after.some((x) => x.result === 'red') &&
    after.every((x) => x.result === 'green' || x.result === 'red' || x.result === 'stopped') &&
    ahead.tree === tree &&
    JSON.stringify(ahead.args) === JSON.stringify(args)
  );
}

/**
 * dev/remote-check's arguments for a landing's own check: `checks` (check, unit, …) and the e2e
 * `arg` (`e2e`, `e2e:<specs>` or ''). With both, --fail-fast (8uF9nDYe): once check or unit is
 * red the e2e beside them stops, so a check-red landing or batch is red in a few minutes instead
 * of ~17, and its bisect probes only the red checks. Only once main's dev-check.yaml (`workflow`,
 * the one the runners run) has FAIL_FAST.
 */
export function landingArgs(checks: string[], arg: string, workflow: string): string[] {
  const fast = checks.some((c) => c === 'check' || c === 'unit') && !!arg;
  return [
    ...(fast && workflow.includes('FAIL_FAST') ? ['--fail-fast'] : []),
    ...checks,
    ...(arg ? [arg] : []),
  ];
}

/** What `checkAtTurn` needs from git and Gitea (land.ts's Land; a fake in land.test.ts). */
export type TurnWorld = {
  /** Fetch and rebase onto origin/main (a conflict throws a Stop); whether main had moved */
  rebase(): boolean;
  /** HEAD's sha and our base (origin/main) after the rebase */
  head(): string;
  base(): string;
  /** Push a sha as land/<sha12> and return the ref; drop a ref pushed earlier */
  push(sha: string): string;
  drop(ref: string): void;
};

/**
 * Our turn in the land queue came (7keucico): the landings ahead of us went to main while we
 * waited (1–2 h), so the commit queued then is on an old base. Rebase first and check what goes
 * to main, or the push afterwards finds main moved and the overlap re-check queues at the back
 * again (green, then position 12). Our own selection still covers the
 * overlap: main's new commits were checked by their own landings.
 */
export function checkAtTurn(
  at: { head: string; ref: string; base: string },
  w: TurnWorld,
  log: (line: string) => void,
): { head: string; ref: string; base: string } {
  if (!w.rebase()) return at;
  const head = w.head();
  const base = w.base();
  if (head === at.head) return { ...at, base };
  log(`main moved while we waited: checking ${head.slice(0, 8)} on ${base.slice(0, 8)}`);
  const ref = w.push(head);
  w.drop(at.ref);
  return { head, ref, base };
}

/**
 * How a box check runs (FMYN93B2). On a shared dev box (no AGENTBOX_PEER_NAME) its memory is shared
 * by all sessions and the box's job queue (dev/heavy, if installed) budgets it, so the check's
 * memory-hungry steps go through it, one after another: no HEAVY_JOB bypass for svelte-check (pnpm
 * check runs it through dev/heavy), and the unit run is itself a queued job of kind `other` (its
 * cost is learned from its own runs). A box named by AGENTBOX_PEER_NAME (a bigger one) keeps the
 * faster ways: svelte-check at once, units bare.
 */
export function boxHeavy(env: Record<string, string | undefined>): boolean {
  return !env.AGENTBOX_PEER_NAME;
}

/** The env of `pnpm check` on the box; `pre`: before the land queue (full svelte-check). */
export function checkEnv(pre: boolean, hub: boolean): Record<string, string> {
  if (!pre) return {};
  return hub ? { SVELTE_CHECK_FULL: '1' } : { SVELTE_CHECK_FULL: '1', HEAVY_JOB: '1' };
}

/** The command of a unit run: through the job queue (kind `other`) on a shared box that has it. */
export function unitCommand(
  args: string[],
  hub: boolean,
  hasHeavy: boolean,
): { cmd: string; args: string[] } {
  return hub && hasHeavy
    ? { cmd: 'heavy', args: ['--kind', 'other', 'pnpm', ...args] }
    : { cmd: 'pnpm', args };
}

/**
 * `pnpm check` or `pnpm lint` on a shared box: ONE queued job around the whole command, so its tsgo/tsc
 * runs, prettier and lint-changed (not only svelte-check) are budgeted; the inner dev/heavy calls
 * then run at once (HEAVY_JOB). `kind` is svelte-check for check, eslint for lint.
 */
export function wholeCommand(
  kind: 'svelte-check' | 'eslint',
  script: 'check' | 'lint',
  on: boolean,
): { cmd: string; args: string[] } {
  return on
    ? { cmd: 'heavy', args: ['--kind', kind, 'pnpm', script] }
    : { cmd: 'pnpm', args: [script] };
}
