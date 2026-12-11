/** The decisions of ensydo-ship (src/ship.ts), apart from its I/O so they're unit tested. */
import type { Git } from './git.ts';
import { GATES, newer } from './steps.ts';

export interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

/** An exit with its code and last words. */
export class Exit extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** The version the deploy repo pins for app.ensydo.com (`…/ensydo:0.579.0@sha256:…`). */
export function liveVersion(compose: string): string {
  const m = /chrschorn\/ensydo:(\d+\.\d+\.\d+)@/.exec(compose);
  if (!m) throw new Error('no Ensydo image in compose.image.yaml');
  return m[1]!;
}

/** compose.image.yaml with `image` pinned to version@digest (only that image's line). */
export function pin(
  compose: string,
  image: 'ensydo' | 'ensydo-backup' | 'ensydo-site',
  version: string,
  digest: string,
): string {
  return compose.replace(
    new RegExp(`(chrschorn/${image}:)[0-9.]+@sha256:[0-9a-f]+`),
    `$1${version}@${digest}`,
  );
}

/**
 * Whether app.ensydo.com runs on Scaleway: chrschorn/ensydo-infra's envs/prod.tfvars serves its
 * host name there (`serve_hostname = true`, set at the cutover; Ensydo V26JTH15). Until then the
 * deploy repo's compose stack runs it.
 */
export function onScaleway(tfvars: string): boolean {
  return /^serve_hostname\s*=\s*true\b/m.test(tfvars);
}

/**
 * Whether the deploy repo's stack still has the app (its image pinned in compose.image.yaml): then a
 * stack deploy for the site would start it too, a second server beside Scaleway's.
 */
export function homelabRunsApp(compose: string): boolean {
  return /chrschorn\/ensydo:\d/.test(compose);
}

/** The version an ensydo-infra environment pins (`image_tag = "0.670.0"`). */
export function tfvarsVersion(tfvars: string): string {
  const m = /^image_tag\s*=\s*"(\d+\.\d+\.\d+)"/m.exec(tfvars);
  if (!m) throw new Error('no image_tag in the tfvars');
  return m[1]!;
}

/**
 * The tfvars with the image pinned to version@digest: only `image_tag` and `image_digest` change
 * (ensydo-infra's push guard refuses a direct push that changes more).
 */
export function pinTfvars(tfvars: string, version: string, digest: string): string {
  tfvarsVersion(tfvars);
  if (!/^image_digest\s*=\s*"sha256:[0-9a-f]+"/m.test(tfvars))
    throw new Error('no image_digest in the tfvars');
  return tfvars
    .replace(/^(image_tag\s*=\s*)"[^"]*"/m, `$1"${version}"`)
    .replace(/^(image_digest\s*=\s*)"[^"]*"/m, `$1"${digest}"`);
}

/** Whether the tfvars pin the website too (`site_image_tag`, ensydo-infra's ensydo/site.tf). */
export function tfvarsHasSite(tfvars: string): boolean {
  return /^site_image_tag\s*=/m.test(tfvars);
}

/**
 * The tfvars with the website pinned to version@digest: only `site_image_tag` and
 * `site_image_digest` change (the push guard lets those through beside the app's pair).
 */
export function pinSiteTfvars(tfvars: string, version: string, digest: string): string {
  if (!/^site_image_tag\s*=\s*"[^"]*"/m.test(tfvars))
    throw new Error('no site_image_tag in the tfvars');
  if (!/^site_image_digest\s*=\s*"sha256:[0-9a-f]+"/m.test(tfvars))
    throw new Error('no site_image_digest in the tfvars');
  return tfvars
    .replace(/^(site_image_tag\s*=\s*)"[^"]*"/m, `$1"${version}"`)
    .replace(/^(site_image_digest\s*=\s*)"[^"]*"/m, `$1"${digest}"`);
}

/** Whether the deploy repo's stack still runs the website (ensydo-site pinned in compose.image.yaml). */
export function homelabRunsSite(compose: string): boolean {
  return compose.includes('chrschorn/ensydo-site:');
}

/** The digest in `docker buildx imagetools inspect`'s output. */
export function digestOf(inspect: string): string {
  return /^Digest:\s+(sha256:[0-9a-f]+)/m.exec(inspect)?.[1] ?? '';
}

/**
 * Whether a job of a gate's run belongs to that gate: e2e's job(s), or visual's parts (visual.yaml:
 * motion's shards `motion (1)`…, `screenshots`, `android`; `visual` in older runs).
 */
export function gateJob(gate: string, name: string): boolean {
  const parts = gate === 'visual' ? ['visual', 'motion', 'screenshots', 'android'] : [gate];
  return parts.some((p) => name === p || name.startsWith(`${p} (`));
}

/**
 * The failed or flaky tests' names in a gate job's log: Playwright's summary, and the gates' own
 * `FLAKY: <test>` lines (dev/gate.sh). The summary's lines can end in a ruler (`› name ────`).
 */
export function flakyTests(log: string): string[] {
  const lines = log.split('\n').map((l) => l.replace(/^\S+Z /, ''));
  const gate = new Set<string>();
  const out = new Set<string>();
  let inSummary = false;
  for (const l of lines) {
    const flaky = /^FLAKY: (.*›.*)$/.exec(l)?.[1];
    if (flaky) gate.add(flaky.trim());
    else if (/^ {2}\d+ (flaky|failed)$/.test(l)) inSummary = true;
    else if (/^ {2}\d+ (passed|skipped)/.test(l)) inSummary = false;
    else if (inSummary && l.includes('›')) out.add(l.replace(/\s*─.*$/, '').trim());
  }
  // The gate's own verdict, when it printed one (the summary also has what failed for good).
  return [...(gate.size ? gate : out)].slice(0, 30);
}

/** The jobs whose failure stops a release before its tag: the gates, the website's pictures
 * (site.yaml) and the desktop app's e2e (release.yaml `desktop-e2e`, EoSCLRu6). */
export const BEFORE_TAG: readonly string[] = [...GATES, 'site', 'desktop-e2e'];

/**
 * Why a run stopped before its tag, as an exit: the version job's refusal (CI → 5, nothing to
 * release → 0, else 2), or a red gate, site or desktop-e2e job (6).
 */
export function verdict(jobs: Job[], versionLog: string): Exit | null {
  const state = (n: string) => jobs.find((j) => j.name === n)?.conclusion;
  if (state('tag') === 'success') return null;
  if (state('version') !== 'success') {
    const why =
      versionLog
        .split('\n')
        .map((l) => l.replace(/^\S+Z /, ''))
        .filter((l) =>
          /^(CI |nothing to release|.* isn't on main|.* is older than|v[0-9.]+ exists|unknown commit)/.test(
            l,
          ),
        )
        .at(-1) ?? 'the version job failed';
    return new Exit(
      why.startsWith('CI ') ? 5 : why.startsWith('nothing to release') ? 0 : 2,
      `not releasing: ${why}`,
    );
  }
  const red = [
    ...new Set(
      jobs
        .filter((j) => BEFORE_TAG.includes(j.name) && j.conclusion === 'failure')
        .map((j) => j.name),
    ),
  ];
  return new Exit(
    6,
    `not releasing (push a fix): ${red.length ? red.join(' ') : 'a gate or the tag failed'} red`,
  );
}

/** The run's jobs after the tag that the deploy doesn't need (release.yaml). */
export const AFTER_DEPLOY = [
  'notes',
  'android',
  'cli',
  'extension',
  'desktop',
  'windows',
  'play',
  'prune',
] as const;

/**
 * Whether ensydo-ship can stop waiting for the Release run and go on: the run is done, or its
 * `image` job is (the deploy needs only the tag and the image; the jobs after it may hang, run
 * 3941's cli job did for 90 min, and they're waited for after the deploy, with a deadline).
 */
export function canGoOn(runStatus: string, jobs: Job[]): boolean {
  return (
    runStatus === 'completed' || jobs.some((j) => j.name === 'image' && j.status === 'completed')
  );
}

/**
 * Where the jobs after the deploy stand: `pending` = not done yet, `warnings` = one line each for
 * a job that didn't succeed (or, once `late`, isn't done), `cli` = its ensydo.mjs is attached.
 */
export function afterDeploy(
  jobs: Job[],
  late: boolean,
): { pending: string[]; warnings: string[]; cli: boolean } {
  const pending: string[] = [];
  const warnings: string[] = [];
  for (const n of AFTER_DEPLOY) {
    const j = jobs.find((x) => x.name === n);
    if (j && j.status !== 'completed') {
      pending.push(n);
      if (late) warnings.push(`WARNING: the release's ${n} job isn't done (${j.status})`);
    } else if (j?.conclusion !== 'success')
      warnings.push(`WARNING: the release's ${n} job is ${j?.conclusion ?? 'missing'}`);
  }
  return {
    pending,
    warnings,
    cli: jobs.find((j) => j.name === 'cli')?.conclusion === 'success',
  };
}

/**
 * The migrations a deploy of `v` brings to prod: `git diff` from the version prod runs (`live`),
 * not from the newest tag. A release held back for its migration (exit 3) is tagged but not live;
 * diffing from its tag would let the next release carry that migration unreviewed (14#1).
 */
export function migrationsSince(git: Git, live: string, v: string): string {
  if (!git.tagExists(`v${live}`)) throw new Exit(2, `no tag v${live} (live) here: fetch the tags`);
  return git.run('diff', `v${live}..v${v}`, '--name-status', '--', 'apps/server/migrations/');
}

/** The deploy's refusals: not newer than live (2), or migrations not approved yet (3). */
export function deployCheck(
  git: Git,
  v: string,
  live: string,
  migrationsOk: boolean,
): { exit: Exit | null; migrations: string } {
  if (!newer(v, live))
    return { exit: new Exit(2, `live is ${live}, not deploying ${v}`), migrations: '' };
  const migrations = migrationsSince(git, live, v);
  if (!migrations || migrationsOk) return { exit: null, migrations };
  return {
    exit: new Exit(
      3,
      `MIGRATIONS CHANGED since live ${live}, not deploying ${v}:\n${migrations}\n` +
        `Review them (git diff v${live}..v${v} -- apps/server/migrations/; drops or rewrites wait for a dump first, see the deploy repo's README). ` +
        `Once approved: ensydo-ship deploy ${v} --migrations-ok`,
    ),
    migrations,
  };
}

/**
 * The target is tagged already (`tag`, its newest version tag): nothing to release when prod runs
 * it, else it was released but never deployed (held for its migrations, a failed deploy): exit 3
 * with the command that deploys it.
 */
export function alreadyTagged(tag: string, sha: string, live: string): Exit {
  const v = tag.slice(1);
  if (!newer(v, live)) return new Exit(0, `nothing to release: ${tag} is ${sha.slice(0, 7)}`);
  return new Exit(
    3,
    `tagged but not deployed: ${tag} is ${sha.slice(0, 7)}, live is ${live}. Run ensydo-ship deploy ${v} (it checks the migrations since ${live})`,
  );
}

/** Whether /api/health's answer says prod runs `v` with its database up. */
export function serves(health: unknown, v: string): boolean {
  const h = health as { version?: unknown; db?: unknown } | null;
  return h?.version === v && h.db === true;
}

/**
 * The Release run ensydo-ship started: the id Gitea answered the dispatch with. Only when that answer
 * got lost (a 5xx after which the run showed up anyway), the oldest manual run since `since`:
 * ensydo-ship holds a box-wide lock for the whole release, so no other ensydo-ship dispatched meanwhile.
 */
export function pickRun(
  answer: { workflow_run_id?: number },
  runs: { id: number; path: string; event: string; created_at: string }[],
  since: string,
): number {
  if (answer.workflow_run_id) return answer.workflow_run_id;
  return (
    runs
      .filter(
        (r) =>
          r.path.startsWith('release.yaml') &&
          r.event === 'workflow_dispatch' &&
          r.created_at >= since,
      )
      .map((r) => r.id)
      .sort((a, b) => a - b)[0] ?? 0
  );
}

/**
 * The branch ensydo-ship moves to the commit it releases (P90QCkU0). release.yaml is dispatched
 * there, so the run's workflow is the released commit's own: main's newest called scripts an older
 * commit didn't have yet (0.647.0, 0.648.0 shipped without an APK or live update). A scratch ref
 * nothing else reads: no push trigger runs on it, and each release moves it (a forced push).
 */
export const RELEASE_REF = 'release-run';

/** The git push that moves RELEASE_REF to `sha`, and the dispatch of release.yaml at it. */
export function releaseDispatch(sha: string) {
  return {
    push: ['push', '-q', '--force', 'origin', `${sha}:refs/heads/${RELEASE_REF}`],
    body: { ref: RELEASE_REF, inputs: { commit: sha } },
  };
}
