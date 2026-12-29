#!/usr/bin/env node
/**
 * The release on GitHub Actions (P0eiKjae): the steps of .github/workflows/release.yml, one command
 * each, on GitHub's API (github.ts).
 *
 *   node packages/release/src/gh-release.ts <command> …   (in a checkout with origin/main and the tags)
 *
 *   version [<commit>]         the commit to release and its version. Without a commit (the
 *                              schedule, Run workflow with no commit): main's newest commit since
 *                              the last release whose own checks all passed (`pick`), or
 *                              release=false when none does. With one: that commit (on main,
 *                              newer than the last release), once its CI is green (waits 90 min).
 *                              When the latest tag has no release (its run stopped between the
 *                              tag and publishing), that tag's commit and version again: a
 *                              version is never skipped. A tag main was rewritten under counts
 *                              from its copy on main (Git.standIn), or refuses when there's none.
 *                              Outputs release, sha, version, tag, build.
 *   draft <sha> <tag>          the release as a draft, with its text (`ensydo-build: <n>` at the end:
 *                              the server offers its APK to phones by it,
 *                              crates/ensydo-server/src/releases.rs); nobody sees it until `publish`.
 *                              Deletes the drafts of runs that never published theirs
 *   attach <sha> <tag> <file>… the files onto the release or the commit's draft (one of the same
 *                              name is replaced)
 *   tag <sha> <tag>            the tag, once the commit's draft has its files (a rerun on the
 *                              same commit is fine)
 *   publish <sha> <tag>        the draft, with every file on it, becomes the release and GitHub's
 *                              "latest" (`releases/latest/download/…`); after `tag`
 *   wear <sha> <tag> <build>   whether to build the watch app: build=, code= (wear.ts)
 *   extension <sha>            apps/extension's builds as the rolling pre-release `extension`
 *   native <sha> <dir>         the native Android app's signed files in <dir> as the rolling
 *                              pre-release `native` (never on the version release: servers offer
 *                              phones its first APK, crates/ensydo-server/src/releases.rs)
 *   play-upload <tag>          the release's App Bundles onto Google Play's internal tracks (play.ts)
 *   play-native <tag> <dir>    the native Android app's signed bundle in <dir> onto its own Play
 *                              app's internal track (play.ts uploadNative)
 *   play-first <sha> <tag> <build> <dir>   only the phone's signed bundle in <dir> onto the app's
 *                              internal track, before the commit's release exists; writes nothing
 *                              on GitHub (play.ts uploadFirst)
 *   play-cert <build>          which certificate Google Play signs that build with; fails when it
 *                              couldn't be read (play.ts signedBy)
 *
 * Env: GITHUB_REPOSITORY (owner/repo), TOKEN (the job's token), GITHUB_SHA (the workflow's
 * commit: `version` passes over commits whose release tool differs from it), IMAGE (the server image's name,
 * default ghcr.io/<owner>/<repo>), NIGHTLY_HOLDS (workflow files whose newest red scheduled run
 * holds back every commit that contains it), GITHUB_OUTPUT. DRY=1 logs every write instead.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bump } from './conventional.ts';
import { NATIVE_ID_FILE, nativeApart, releaseNotes } from './release-notes.ts';
import { Git } from './git.ts';
import { GitHub, type GhJob, type GhRun } from './github.ts';
import * as play from './play.ts';
import { newer, Refused } from './common.ts';
import * as wear from './wear.ts';

export interface GhCtx {
  git: Git;
  gh: GitHub;
  output: (key: string, value: string) => void;
  log: (line: string) => void;
  sleep: (ms: number) => Promise<unknown>;
}

/** The CI workflow: a commit is only released when its own run of it passed. */
export const CI_WORKFLOW = '.github/workflows/ci.yml';
/**
 * The runs that check the commit itself: its push to main, and its merge queue run. Not a push to
 * another branch: `next`'s runs are lighter (pr-gates.ts `nextPlan`).
 */
const isOwn = (r: GhRun) =>
  r.event === 'merge_group' || (r.event === 'push' && (r.head_branch ?? 'main') === 'main');
/**
 * Workflows whose runs on main a release neither waits for nor stops on, because it carries nothing
 * they check: the iPhone app isn't in a release, and ios.yml runs only when that app changes. The
 * log still names a run that isn't green. gh-release.test.ts fails once release.yml builds for iOS:
 * then its entry goes.
 */
export const NOT_IN_RELEASE = new Set(['.github/workflows/ios.yml']);
/** Conclusions that don't hold a commit back. */
const PASSED = new Set(['success', 'skipped', 'neutral']);

/** The commit's own runs, the newest of each workflow and event: a rerun replaces the one before. */
function newestOwn(runs: GhRun[]): GhRun[] {
  const newest = new Map<string, GhRun>();
  for (const r of runs.filter(isOwn)) {
    const k = `${r.path} ${r.event}`;
    const had = newest.get(k);
    if (!had || Date.parse(r.created_at) > Date.parse(had.created_at)) newest.set(k, r);
  }
  return [...newest.values()];
}

/**
 * null when every workflow run on the commit for its own push or merge queue passed (newestOwn,
 * less NOT_IN_RELEASE), and CI is among them; else why not.
 */
export function notPassed(runs: GhRun[]): string | null {
  const own = newestOwn(runs).filter((r) => !NOT_IN_RELEASE.has(r.path));
  if (!own.some((r) => r.path === CI_WORKFLOW)) return 'no CI run of its own';
  const running = own.filter((r) => r.status !== 'completed');
  if (running.length) return running.map((r) => `${r.name} still running`).join(', ');
  const bad = own.filter((r) => !PASSED.has(r.conclusion ?? ''));
  if (bad.length) return bad.map((r) => `${r.name} ${r.conclusion} (${r.html_url})`).join(', ');
  return null;
}

/** A line for each NOT_IN_RELEASE run on the commit that isn't green, for the release's log. */
export const releasedWithout = (runs: GhRun[]): string[] =>
  newestOwn(runs)
    .filter((r) => NOT_IN_RELEASE.has(r.path))
    .filter((r) => r.status !== 'completed' || !PASSED.has(r.conclusion ?? ''))
    .map(
      (r) =>
        `WARNING: ${r.name} ${r.status === 'completed' ? r.conclusion : 'still running'} (${r.html_url}); a release doesn't carry it, so it holds nothing back`,
    );

/** main's cache warm-up in ci.yml: `warm`, `warm-…`, and the jobs of the workflow `warm-native` calls. */
const isWarm = (job: GhJob) => /^warm(?:-[\w-]+)?(?: \/ .+)?$/.test(job.name);

/**
 * Whether a CI run that isn't finished has already passed: its `gate`, which waits for every check
 * (github-workflows.test.ts holds its `needs` to that), is green, and all that's left is main's
 * cache warm-up, which checks nothing. Any other job unfinished or red: no.
 */
export function onlyWarming(jobs: GhJob[]): boolean {
  const done = (j: GhJob) => j.status === 'completed' && PASSED.has(j.conclusion ?? '');
  return (
    jobs.some((j) => j.name === 'gate' && j.status === 'completed' && j.conclusion === 'success') &&
    jobs.every((j) => done(j) || (isWarm(j) && j.status !== 'completed'))
  );
}

/** The commit's runs, main's CI run counted as passed once only its cache warm-up is left. */
async function ownRuns(gh: GitHub, sha: string): Promise<GhRun[]> {
  return Promise.all(
    (await gh.runs(sha)).map(async (r) => {
      if (r.path !== CI_WORKFLOW || r.event !== 'push' || r.status === 'completed' || !isOwn(r))
        return r;
      const jobs = await gh.jobs(r.id);
      return jobs && onlyWarming(jobs) ? { ...r, status: 'completed', conclusion: 'success' } : r;
    }),
  );
}

/**
 * Why `sha` is held back by a nightly, or null: the newest finished night (scheduled, or dispatched
 * on main) of a workflow in `nightlies` was red on a commit `sha` contains (a newer green night
 * clears it). Every dispatched run counts as a night (the runs API has no inputs), so NIGHTLY_HOLDS
 * names only workflows that run nothing but nights, like nightly.yml; not ci.yml.
 */
export function heldBy(
  sha: string,
  nightlies: { file: string; runs: GhRun[] }[],
  contains: (older: string, newer: string) => boolean,
): string | null {
  for (const { file, runs } of nightlies) {
    const last = runs
      .filter((r) => r.status === 'completed' && r.conclusion !== 'cancelled')
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (!last || PASSED.has(last.conclusion ?? '')) continue;
    if (contains(last.head_sha, sha))
      return `contains ${last.head_sha.slice(0, 7)}, red in the last ${file} (${last.html_url})`;
  }
  return null;
}

/**
 * The commit's build number: dev/build-number (the commit count plus the squash's offset,
 * K4NDI4II) where the checkout has it, else the commit count.
 */
export function buildNumber(
  git: Git,
  sha: string,
  run = (script: string, rev: string) => execFileSync(script, [rev], { encoding: 'utf8' }).trim(),
): number {
  const script = join(git.dir, 'dev/build-number');
  if (existsSync(script)) {
    const n = Number(run(script, sha));
    if (Number.isInteger(n) && n > 0) return n;
  }
  return git.count(sha);
}

/**
 * main's newest commit since the last release that qualifies: its own runs all passed (notPassed)
 * and no red nightly holds it (heldBy). Up to 50 commits back, first parents. null when none does;
 * every commit looked at is logged with why not.
 */
/**
 * What release.yml runs from the commit it releases: its jobs check that commit out and call its
 * gh-release.ts, while the workflow file is main's newest (the run's `tool` commit). A commit whose
 * tool differs from the workflow's could miss a command or an env the file now uses, so it isn't
 * picked: a newer one carries the tool (P90QCkU0).
 */
const TOOL = ['packages/release/src', '.github/workflows/release.yml'];

/** The tool's files that differ between the commit and the workflow's (`tool`). */
const toolDiff = (git: Git, sha: string, tool: string) =>
  git
    .run('diff', '--name-only', sha, tool, '--', ...TOOL)
    .split('\n')
    .filter((f) => f);

export async function pick(
  ctx: GhCtx,
  { main = 'origin/main', nightlies = [] as string[], tool = '' } = {},
): Promise<string | null> {
  const { git, gh, log } = ctx;
  const latest = git.latestTag();
  const base = released(git, latest, main);
  const range = base ? `${base}..${main}` : main;
  const shas = git
    .run('rev-list', '--first-parent', '--max-count=50', range)
    .split('\n')
    .filter((s) => s);
  if (!shas.length) {
    log(`nothing to release: main is at ${latest}`);
    return null;
  }
  const nights = await Promise.all(
    // A night is its scheduled run or one dispatched on main (a fallback from outside when
    // GitHub's cron drops it, hBz906fJ).
    nightlies.map(async (file) => ({
      file,
      runs: [
        ...(await gh.workflowRuns(file, 'schedule')),
        ...(await gh.workflowRuns(file, 'workflow_dispatch')),
      ],
    })),
  );
  for (const sha of shas) {
    const differs = tool && sha !== tool ? toolDiff(git, sha, tool) : [];
    const runs = await ownRuns(gh, sha);
    const why =
      (differs.length
        ? `its release tool isn't this workflow's (${tool.slice(0, 7)}): ${differs.slice(0, 3).join(', ')}`
        : null) ??
      notPassed(runs) ??
      heldBy(sha, nights, (a, b) => git.isAncestor(a, b));
    if (!why) {
      releasedWithout(runs).forEach((line) => log(line));
      log(`${sha.slice(0, 7)} passed everything it ran: releasing it`);
      return sha;
    }
    log(`${sha.slice(0, 7)}: ${why}`);
  }
  log(`nothing to release: no commit since ${latest || 'the start'} qualifies`);
  return null;
}

/**
 * The commit on main that the latest release (`latest`) stands for: its tag's commit, or the one
 * that took its place when main was rewritten under the tag (Git.standIn). Counting from it, the
 * next release has the version after `latest`'s: none is skipped or used twice. Refused when main
 * has neither; '' for no release yet.
 */
function released(git: Git, latest: string, main: string): string {
  if (!latest) return '';
  const base = git.standIn(latest, main);
  if (!base)
    throw new Refused(
      `${latest} (${git.commit(latest)?.slice(0, 7)}) isn't on main, and main has no commit with its content in its place`,
    );
  return base;
}

/**
 * How long a release waits for its commit's checks (not for the cache warm-up, `onlyWarming`). A
 * push past the merge queue runs the always-on part, and other runs may be queued before it.
 * release.yml's `version` job may take longer than this.
 */
export const CI_WAIT_MIN = 90;

/** Waits up to CI_WAIT_MIN for the commit's own runs (notPassed) to pass; refuses when one is red. */
async function waitForCi(ctx: GhCtx, sha: string) {
  const short = sha.slice(0, 7);
  for (let i = 1; ; i++) {
    const runs = await ownRuns(ctx.gh, sha);
    const why = notPassed(runs);
    if (!why) {
      releasedWithout(runs).forEach((line) => ctx.log(line));
      return ctx.log(`CI on ${short} is green`);
    }
    const waiting = /still running$/.test(why) || (why === 'no CI run of its own' && i < 4);
    if (!waiting) throw new Refused(`not releasing ${short}: ${why}`);
    if (i > CI_WAIT_MIN * 2)
      throw new Refused(`not releasing ${short}: ${why} after ${CI_WAIT_MIN} min`);
    if (i % 4 === 1) ctx.log(`${short}: ${why}, waiting (${Math.floor(i / 2)} min)`);
    await ctx.sleep(30_000);
  }
}

/**
 * The commit to release and its version (see the top of the file). Outputs release=true|false,
 * and with true: sha, version, tag, build.
 */
export async function version(
  ctx: GhCtx,
  commit = '',
  { main = 'origin/main', nightlies = [] as string[], tool = '' } = {},
): Promise<string | null> {
  const { git, log } = ctx;
  const unfinished = await finish(ctx, commit, tool);
  if (unfinished) return unfinished;
  let sha: string | null;
  if (commit) {
    sha = git.commit(commit);
    if (!sha) throw new Refused(`unknown commit ${commit}`);
    if (!git.isAncestor(sha, main)) throw new Refused(`${sha.slice(0, 7)} isn't on main`);
    const differs = tool && sha !== tool ? toolDiff(git, sha, tool) : [];
    if (differs.length)
      log(
        `WARNING: ${sha.slice(0, 7)}'s release tool isn't this workflow's (${tool.slice(0, 7)}): ${differs.slice(0, 3).join(', ')}; a step may fail`,
      );
  } else {
    sha = await pick(ctx, { main, nightlies, tool });
    if (!sha) {
      ctx.output('release', 'false');
      return null;
    }
  }
  const latest = git.latestTag();
  const base = released(git, latest, main);
  if (latest) {
    const at = base === git.commit(latest) ? latest : `${latest} (on main as ${base.slice(0, 7)})`;
    if (base === sha) throw new Refused(`nothing to release: ${at} is ${sha.slice(0, 7)}`);
    if (!git.isAncestor(base, sha)) throw new Refused(`${sha.slice(0, 7)} is older than ${at}`);
    if (at !== latest) log(`${at}: main was rewritten under its tag, counting from there`);
  }
  const v = bump(latest, git.commits(base, sha));
  if (git.tagExists(`v${v}`)) throw new Refused(`v${v} exists already`);
  log(`releasing ${sha.slice(0, 7)} as ${v} (latest ${latest || 'none'})`);
  if (commit) await waitForCi(ctx, sha);
  ctx.output('release', 'true');
  ctx.output('sha', sha);
  ctx.output('version', v);
  ctx.output('tag', `v${v}`);
  ctx.output('build', String(buildNumber(git, sha)));
  return v;
}

/**
 * The latest tag's version again when that tag has no release: its run made the tag and stopped
 * before `publish`. The next run releases it (the same commit, the same version) rather than
 * the version after it, so no version is ever skipped. null when the latest tag has its release.
 */
async function finish(ctx: GhCtx, commit: string, tool: string): Promise<string | null> {
  const { git, log } = ctx;
  const latest = git.latestTag();
  if (!latest || (await ctx.gh.release(latest))) return null;
  const sha = git.commit(latest)!;
  const short = sha.slice(0, 7);
  // Its jobs would run its own (older) tool under this workflow (P90QCkU0): rather than a run
  // that fails at a step every 3 h, a refusal that says what to do.
  const differs = tool && sha !== tool ? toolDiff(git, sha, tool) : [];
  if (differs.length)
    throw new Refused(
      `${latest} (${short}) has a tag but no release, and its release tool isn't this workflow's (${differs.slice(0, 3).join(', ')}): delete the tag (git push --delete origin ${latest}) and its draft, and the next run releases ${latest.slice(1)} anew`,
    );
  if (commit && git.commit(commit) !== sha)
    throw new Refused(
      `${latest} (${short}) has a tag but no release: release it first (Run workflow without a commit, or with ${short})`,
    );
  const v = latest.slice(1);
  log(
    `${latest} has a tag but no release (its run stopped before publishing): releasing ${short} as ${v} again`,
  );
  ctx.output('release', 'true');
  ctx.output('sha', sha);
  ctx.output('version', v);
  ctx.output('tag', latest);
  ctx.output('build', String(buildNumber(git, sha)));
  return v;
}

/**
 * The tag, once this commit's release or draft has every file (the job after `attach`): a rerun
 * of an older run whose draft a newer one replaced mustn't tag its commit. A rerun on the same
 * commit is fine.
 */
export async function tag(ctx: GhCtx, sha: string, tagName: string): Promise<void> {
  if (!ctx.gh.dry && !(await releaseOrDraft(ctx.gh, tagName, sha)))
    throw new Error(`no release or draft ${tagName} of ${sha.slice(0, 7)}: not tagging it`);
  const r = await ctx.gh.createTag(tagName, sha);
  ctx.log(
    r === 'there'
      ? `${tagName} is on ${sha.slice(0, 7)} already`
      : `tagged ${sha.slice(0, 7)} as ${tagName}`,
  );
}

/**
 * The oldest Android the release's app for phones runs on (API level), once that is the native app:
 * its build.gradle's minSdk. Servers don't offer the release to an older phone by it
 * (crates/ensydo-server/src/releases.rs): the Capacitor app still installed there would offer any
 * newer build.
 */
export function minAndroid(
  native = join(import.meta.dirname, '../../../apps/android/native'),
): number | undefined {
  const id = /^ensydoAppId=(.*)$/m.exec(readFileSync(`${native}/gradle.properties`, 'utf8'))?.[1];
  if (id?.trim() !== 'com.ensydo.app') return undefined;
  const min = /^\s*minSdk (\d+)$/m.exec(readFileSync(`${native}/app/build.gradle`, 'utf8'))?.[1];
  if (!min) throw new Error(`no minSdk in ${native}/app/build.gradle`);
  return Number(min);
}

/** The release text (release-notes.ts): how to get it, what changed, `ensydo-build: <n>` folded at the end. */
export function releaseText(
  o: { git: Git; web: string; image: string; build: number; android?: number },
  sha: string,
  tagName: string,
): string {
  const prev = o.git.releaseBefore(sha);
  return releaseNotes({
    version: tagName.replace(/^v/, ''),
    sha,
    prev: prev?.tag ?? '',
    image: o.image,
    web: o.web,
    build: o.build,
    android: o.android,
    commits: o.git.commits(prev?.from ?? '', sha),
    apart: nativeApart(o.git.file(sha, NATIVE_ID_FILE)),
  });
}

/**
 * The release as a draft, with its text: the files go onto it, and nobody sees it (not the site,
 * not the server's APK offer, not GitHub's list for anyone without push access) until `publish`
 * at the end of the run. A draft has no tag yet. Drafts of runs that never published theirs
 * (a red build, a newer commit since) are deleted; this run's own (a rerun) is kept.
 */
export async function draft(
  ctx: GhCtx,
  sha: string,
  tagName: string,
  image: string,
  android = minAndroid(),
) {
  const { gh, log } = ctx;
  if (await gh.release(tagName)) return log(`${tagName} is published already (a rerun)`);
  // Only the drafts this workflow made (its text ends in the build number), not one made by hand.
  const drafts = (await gh.drafts()).filter(
    (r) => /^v\d/.test(r.tag_name) && /^ensydo-build: \d+$/m.test(r.body),
  );
  const mine = drafts.find((r) => r.tag_name === tagName && r.target_commitish === sha);
  for (const d of drafts.filter((r) => r !== mine)) {
    await gh.write('DELETE', `/releases/${d.id}`);
    log(
      `deleted the draft ${d.tag_name} (${(d.target_commitish ?? '').slice(0, 7)}) of a run that didn't publish it`,
    );
  }
  if (mine) return log(`${tagName} has its draft already (a rerun)`);
  const body = releaseText(
    {
      git: ctx.git,
      web: gh.web,
      image,
      build: buildNumber(ctx.git, sha),
      android,
    },
    sha,
    tagName,
  );
  await gh.write('POST', '/releases', {
    tag_name: tagName,
    target_commitish: sha,
    name: `ensydo ${tagName.slice(1)}`,
    body,
    draft: true,
    make_latest: 'false',
  });
  log(`${tagName}: the draft is made`);
}

/**
 * The published release of a tag, else its draft (with `sha`: only the draft of that commit, not
 * a newer run's draft of the same version), or null.
 */
async function releaseOrDraft(gh: GitHub, tagName: string, sha?: string) {
  return (
    (await gh.release(tagName)) ??
    (await gh.drafts()).find(
      (r) => r.tag_name === tagName && (!sha || r.target_commitish === sha),
    ) ??
    null
  );
}

/**
 * The draft becomes the release and GitHub's "latest" (the site links releases/latest/download/…),
 * the run's last write: every file is on it, the tag is made (`tag`, with the Ensydo Bot's token;
 * GitHub makes no tag of its own on a tag that exists), the images are pushed. A rerun after it
 * finds the release published and only makes sure it's the latest.
 */
export async function publish(ctx: GhCtx, sha: string, tagName: string): Promise<void> {
  const { gh, log } = ctx;
  const at = await gh.tagSha(tagName);
  if (at !== sha && !gh.dry)
    throw new Error(
      `${tagName} is ${at ? `on ${at.slice(0, 7)}` : 'not there'}, not on ${sha.slice(0, 7)}`,
    );
  if (gh.dry) return log(`DRY: would publish the draft ${tagName} as the latest release`);
  const rel = await releaseOrDraft(gh, tagName, sha);
  if (!rel) throw new Error(`no draft ${tagName} of ${sha.slice(0, 7)}`);
  // Two writes: GitHub makes no draft the latest, so make_latest goes once it's published.
  if (rel.draft) await gh.write('PATCH', `/releases/${rel.id}`, { draft: false });
  await gh.write('PATCH', `/releases/${rel.id}`, { make_latest: 'true' });
  log(
    rel.draft
      ? `${gh.web}/releases/tag/${tagName}: published, the latest release`
      : `${tagName} was published already (a rerun): it is the latest release`,
  );
}

/**
 * Attaches files to a release under their own names. GitHub refuses a second asset of one name,
 * so one already there (a rerun, the rolling `extension`) is replaced: the new file goes up under
 * a temporary name, the old one is deleted, the new one renamed, so a link is gone for a moment
 * at most.
 */
export async function attach(
  ctx: GhCtx,
  tagName: string,
  files: string[],
  sha?: string,
): Promise<void> {
  const { gh } = ctx;
  const rel = await releaseOrDraft(gh, tagName, sha);
  if (!rel) {
    if (gh.dry)
      return ctx.log(
        `DRY: no release ${tagName} (not made in a dry run): would attach ${files.join(', ')}`,
      );
    throw new Error(`no release ${tagName}`);
  }
  for (const f of files) {
    const name = f.split('/').pop()!;
    const old = rel.assets.filter((a) => a.name === name);
    if (!old.length) await gh.upload(rel.id, f, name);
    else {
      // A temporary copy a failed run left behind would refuse this one's (422).
      for (const a of rel.assets.filter((x) => x.name === `next.${name}`))
        await gh.deleteAsset(a.id);
      const next = await gh.upload(rel.id, f, `next.${name}`);
      for (const a of old) await gh.deleteAsset(a.id);
      await gh.renameAsset(next.id, name);
    }
    ctx.log(`attached ${name} to ${tagName}`);
  }
}

const EXTENSION_FILES = [
  'ensydo-extension.zip',
  'ensydo-extension-firefox.zip',
  'ensydo-extension.xpi',
];

/** The rolling pre-release `extension` (its tag stays on the first commit). */
export async function extension(ctx: GhCtx, sha: string, dir = 'apps/extension'): Promise<void> {
  const { gh } = ctx;
  const v = (JSON.parse(readFileSync(`${dir}/dist/manifest.json`, 'utf8')) as { version: string })
    .version;
  const old = await gh.release('extension');
  if (old) {
    const oldVersion = old.name.replace(/^Browser extension /, '');
    if (oldVersion !== v && newer(oldVersion, v))
      return ctx.log(`The published extension (${oldVersion}) is newer than ${v}, keeping it`);
  }
  const signed = existsSync(`${dir}/ensydo-extension.xpi`);
  const earlier =
    !signed && old?.assets.some((a) => a.name === 'ensydo-extension.xpi')
      ? " It's from an earlier version."
      : '';
  const body = `Browser extension ${v}, built from ${sha.slice(0, 7)} for https://app.ensydo.com.

Chrome, Brave, Edge: unzip ensydo-extension.zip, then \`brave://extensions\` (or \`chrome://extensions\`) → Developer mode → Load unpacked → the folder. To update, unzip the new zip over that folder and press reload on the extension.

Firefox: open ensydo-extension.xpi (signed by Mozilla) in Firefox and confirm.${earlier} Without it (no AMO key yet), ensydo-extension-firefox.zip loads in \`about:debugging\` → This Firefox → Load Temporary Add-on until Firefox restarts.

See [apps/extension](${gh.web}/tree/main/apps/extension).`;
  const fields = { name: `Browser extension ${v}`, body, prerelease: true, make_latest: 'false' };
  if (old) await gh.write('PATCH', `/releases/${old.id}`, fields);
  else
    await gh.write('POST', '/releases', {
      ...fields,
      tag_name: 'extension',
      target_commitish: sha,
    });
  await attach(
    ctx,
    'extension',
    EXTENSION_FILES.map((f) => `${dir}/${f}`).filter((f) => existsSync(f)),
  );
  ctx.log(`Published ${v}: ${gh.web}/releases/tag/extension`);
}

/** The native Android app's files of one build: `ensydo-native-<version>-<commit7>` + the suffix. */
const NATIVE_FILE = /^ensydo-native-(\d+(?:\.\d+)*)-([0-9a-f]{7})(\.apk|\.aab|-mapping\.txt\.gz)$/;

/**
 * The rolling pre-release `native`: the native Android app's APK, bundle and R8 mapping of the
 * newest version, and only those (the files of an older version go). Never on the version release:
 * servers offer phones the first .apk of `vX.Y.Z` (crates/ensydo-server/src/releases.rs), which must stay
 * the Capacitor app's. Deployed servers skip it: it is a pre-release and its tag is neither
 * `vX.Y.Z` nor `android-N`.
 */
export async function nativeApp(ctx: GhCtx, sha: string, dir: string): Promise<void> {
  const { gh } = ctx;
  const found = readdirSync(dir)
    .map((name) => ({ name, m: NATIVE_FILE.exec(name) }))
    .filter((f): f is { name: string; m: RegExpExecArray } => f.m !== null);
  if (!found.length) throw new Error(`no ensydo-native-<version>-<commit>.* file in ${dir}`);
  const versions = new Set(found.map((f) => f.m[1]));
  if (versions.size > 1) throw new Error(`files of several versions in ${dir}: ${[...versions]}`);
  const v = found[0]!.m[1]!;
  const old = await gh.release('native');
  if (old) {
    const oldVersion = old.name.replace(/^Native Android app /, '');
    if (oldVersion !== v && newer(oldVersion, v))
      return ctx.log(`The published native app (${oldVersion}) is newer than ${v}, keeping it`);
  }
  const body = `Native Android app ${v}, built from ${sha.slice(0, 7)} for https://app.ensydo.com.

A preview next to the Capacitor app, not its update: it has its own application ID (com.ensydo.nativeapp) and installs beside it. ensydo-native-${v}-${sha.slice(0, 7)}.apk is signed with the app's key; the .aab is the Play bundle, the -mapping.txt.gz reads its crash traces (R8).

It is a pre-release of its own because servers offer phones the first APK of a version release: the Capacitor app's. See [apps/android/native](${gh.web}/tree/main/apps/android/native).`;
  const fields = { name: `Native Android app ${v}`, body, prerelease: true, make_latest: 'false' };
  if (old) await gh.write('PATCH', `/releases/${old.id}`, fields);
  else
    await gh.write('POST', '/releases', {
      ...fields,
      tag_name: 'native',
      target_commitish: sha,
    });
  const names = new Set(found.map((f) => f.name));
  await attach(
    ctx,
    'native',
    found.map((f) => join(dir, f.name)),
  );
  // The older version's files go once the new ones are there.
  const now = await gh.release('native');
  for (const a of now?.assets ?? [])
    if (!names.has(a.name) && /^(?:next\.)?ensydo-native-/.test(a.name)) {
      await gh.deleteAsset(a.id);
      ctx.log(`removed ${a.name} from native`);
    }
  ctx.log(`Published ${v}: ${gh.web}/releases/tag/native`);
}

export async function wearStep(ctx: GhCtx, sha: string, tagName: string, build: number) {
  const exists = wear.hasModule(ctx.git, sha);
  const d = wear.decide({
    sha,
    tag: tagName,
    exists,
    // Published ones only: a draft's watch app isn't out yet.
    releases: exists ? (await ctx.gh.releases()).filter((r) => !r.draft) : [],
    changed: (from) => wear.changedSince(ctx.git, from, sha),
  });
  ctx.log(`watch app: ${d.build ? 'build' : 'skip'}: ${d.why}`);
  ctx.output('build', String(d.build));
  ctx.output('code', String(wear.versionCode(build)));
  return d;
}

/** play.upload with the release's assets read through the API (the repo may be private). */
export function playDeps(
  gh: GitHub,
  key: string | undefined,
  log: (l: string) => void,
): play.UploadDeps {
  return {
    release: async (t) => {
      const r = await gh.release(t);
      return r && { ...r, assets: r.assets.map((a) => ({ ...a, browser_download_url: a.url })) };
    },
    key,
    edits: async (k) => (await import('./play-google.ts')).googleEdits(k),
    fetchFile: (url, dir, name) => gh.download(url, dir, name),
    dry: gh.dry,
    log,
  };
}

function ctxOf(env: NodeJS.ProcessEnv): GhCtx {
  const { TOKEN, GITHUB_REPOSITORY } = env;
  if (!TOKEN || !GITHUB_REPOSITORY) throw new Refused('needs the env TOKEN and GITHUB_REPOSITORY');
  const log = (line: string) => console.log(line);
  return {
    git: new Git(),
    gh: new GitHub(GITHUB_REPOSITORY, TOKEN, { dry: !!env.DRY, log }),
    output: (k, v) => {
      log(`${k}=${v}`);
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
    },
    log,
    sleep: (ms) => delay(ms),
  };
}

const list = (s?: string) => (s ?? '').split(/[\s,]+/).filter((x) => x);

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [cmd, ...a] = argv;
  const image = () => env.IMAGE || `ghcr.io/${(env.GITHUB_REPOSITORY ?? '').toLowerCase()}`;
  switch (cmd) {
    case 'version':
      await version(ctxOf(env), a[0], {
        nightlies: list(env.NIGHTLY_HOLDS),
        tool: env.GITHUB_SHA ?? '',
      });
      return 0;
    case 'tag':
      await tag(ctxOf(env), a[0]!, a[1]!);
      return 0;
    case 'draft':
      await draft(ctxOf(env), a[0]!, a[1]!, image());
      return 0;
    case 'attach':
      await attach(ctxOf(env), a[1]!, a.slice(2), a[0]!);
      return 0;
    case 'publish':
      await publish(ctxOf(env), a[0]!, a[1]!);
      return 0;
    case 'wear':
      await wearStep(ctxOf(env), a[0]!, a[1]!, Number(a[2]));
      return 0;
    case 'extension':
      await extension(ctxOf(env), a[0]!);
      return 0;
    case 'native':
      await nativeApp(ctxOf(env), a[0]!, a[1]!);
      return 0;
    case 'play-upload': {
      const c = ctxOf(env);
      await play.upload(a[0]!, playDeps(c.gh, env.PLAY_SERVICE_ACCOUNT_B64, c.log));
      return 0;
    }
    case 'play-native': {
      const c = ctxOf(env);
      await play.uploadNative(a[0]!, a[1]!, {
        release: (t) => c.gh.release(t),
        key: env.PLAY_SERVICE_ACCOUNT_B64,
        edits: async (k) => (await import('./play-google.ts')).googleEdits(k, play.NATIVE_PACKAGE),
        dry: c.gh.dry,
        log: c.log,
      });
      return 0;
    }
    case 'play-first': {
      const c = ctxOf(env);
      const [sha, tagName, build, dir] = a as [string, string, string, string];
      const android = minAndroid();
      // Only the native app: until the switch the main app's bundle has no business there early.
      if (!android) throw new Refused(`${play.PACKAGE} isn't the native app in this commit`);
      const o = { git: c.git, web: c.gh.web, image: image(), build: Number(build), android };
      await play.uploadFirst(
        { tag: tagName, sha, build: Number(build), dir },
        {
          key: env.PLAY_SERVICE_ACCOUNT_B64,
          edits: async (k) => (await import('./play-google.ts')).googleEdits(k),
          body: releaseText(o, sha, tagName),
          log: c.log,
        },
      );
      return 0;
    }
    case 'play-cert': {
      const { checked, text } = await play.signedBy(Number(a[0]), {
        key: env.PLAY_SERVICE_ACCOUNT_B64,
        certs: async (k, code) => (await import('./play-google.ts')).googleCerts(k, code),
        known: play.knownCerts(),
      });
      console.log(`${checked ? '::notice::' : '::error::'}${text}`);
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
      return checked ? 0 : 1;
    }
    default:
      console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      return 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Refused ? err.message : err);
      process.exit(1);
    },
  );
}
