import { existsSync, readFileSync } from 'node:fs';
import { MAP_ASSET, MAP_RELEASE } from './affected.ts';
import { bump, notes } from './conventional.ts';
import type { Git } from './git.ts';
import type { Gitea, Release, Status } from './gitea.ts';
import { afterLandings, type Yielded } from './land-queue.ts';
import { NIGHTLY } from './release-pick.ts';
import {
  ANDROID_NOT_WEBVIEW,
  gitTree,
  forPush,
  pickMotion,
  pickOutputs,
  PUSH_ONLY,
  type MotionPick,
} from './motion-gating.ts';
import { forge } from './forge.ts';

/** The release gates: commit statuses set by e2e.yaml and visual.yaml (AGENTS.md, Testing). */
export const GATES = ['e2e', 'visual'] as const;
export const IMAGE = () => forge().image;

export interface Ctx {
  git: Git;
  gitea: Gitea;
  /** A job output (`$GITHUB_OUTPUT`). */
  output: (key: string, value: string) => void;
  log: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
}

/** A step that refuses: its message is the reason, shown as the job's last line. */
export class Refused extends Error {}

/**
 * The commit to release (default the checkout's HEAD) and its version. It must be on main (`main`:
 * the ref to check that against), newer than the last release, and its CI run green (waited for up
 * to 30 min). Outputs sha, version, tag, and the state of each gate it passed before (those jobs
 * are skipped).
 *
 * `workflow`: the commit release.yaml runs from (GITHUB_SHA). The release must be that commit, so
 * the workflow's steps and the scripts they call are of one commit: main's release.yaml on an older
 * commit called scripts that commit didn't have yet, and 0.647.0 and 0.648.0 shipped without an APK
 * (P90QCkU0). ensydo-ship dispatches the run at a branch on the commit (ship-logic releaseRef).
 */
export async function version(
  ctx: Ctx,
  commit = '',
  { main = 'HEAD', workflow = '' }: { main?: string; workflow?: string } = {},
): Promise<string> {
  const { git, gitea, log } = ctx;
  const sha = git.commit(commit || 'HEAD');
  if (!sha) throw new Refused(`unknown commit ${commit}`);
  if (workflow && sha !== workflow)
    throw new Refused(
      `this run's release.yaml is ${workflow.slice(0, 7)}'s, not ${sha.slice(0, 7)}'s: dispatch it at a branch on ${sha.slice(0, 7)} (ensydo-ship ${sha.slice(0, 7)} does), so its jobs run the scripts the commit has`,
    );
  if (!git.isAncestor(sha, main)) throw new Refused(`${sha.slice(0, 7)} isn't on main`);
  const latest = git.latestTag();
  if (latest) {
    if (git.commit(latest) === sha)
      throw new Refused(`nothing to release: ${latest} is ${sha.slice(0, 7)}`);
    if (!git.isAncestor(latest, sha))
      throw new Refused(`${sha.slice(0, 7)} is older than ${latest}`);
  }
  const v = bump(latest, git.commits(latest, sha));
  if (git.tagExists(`v${v}`)) throw new Refused(`v${v} exists already`);
  log(`releasing ${sha.slice(0, 7)} as ${v} (latest ${latest || 'none'})`);
  await waitForCi(ctx, sha);
  ctx.output('sha', sha);
  ctx.output('version', v);
  ctx.output('tag', `v${v}`);
  for (const g of GATES) {
    const s = await gitea.status(sha, g);
    log(`${g} on ${sha.slice(0, 7)}: ${s ? `${s.status} ${s.target_url}` : 'missing'}`);
    ctx.output(g, s?.status ?? ((await carry(ctx, sha, g)) ? 'success' : 'missing'));
  }
  return v;
}

/** Repo paths no check sees: other apps, the release tooling, docs, unit tests (UNSEEN). */
const UNSEEN_BY_ALL = [
  /^docs\//,
  /\.md$/,
  /^apps\/(site|desktop|extension)\//,
  // The CLI's dev scripts (load data, write the docs' MCP tool list): no check runs them.
  /^apps\/cli\/dev\//,
  // The icon's and fonts' sources: the checks see the files `pnpm assets` writes into the apps.
  /^assets\//,
  /^packages\/release\//,
  // (The scheduled full runs set statuses of their own: motion-nightly, a11y-nightly, and android
  // through visual.)
  /^\.gitea\/workflows\/(ci|release|dev-check|coverage-map|site|motion-nightly|a11y-nightly|android-weekly)\.yaml$/,
  // The landing tools (packages/release src/land.ts, affected-specs.ts) run nothing a check sees.
  /^dev\/(land|affected-specs)$/,
  /^\.(claude|githooks)\//,
  /^renovate\.json$/,
  // Vitest's; Playwright's are .spec.ts.
  /\.test\.ts$/,
  /^apps\/server\/test\//,
];
const E2E_SPECS = /^apps\/web\/e2e\/.*\.spec\.ts$/;
/** The Android app: no browser check plays it (visual sees its WebView-facing part, ANDROID_NOT_WEBVIEW). */
const ANDROID_APP = /^apps\/android\//;
const MOTION = /^apps\/web\/(e2e-motion\/|playwright\.motion\.config\.ts$)/;
const SCREENSHOTS = /^apps\/web\/(e2e-screenshots\/|playwright\.screenshots\.config\.ts$)/;
// (with Google Play's pictures, playwright.play.config.ts: the same demo data)
const MARKETING = /^apps\/web\/(e2e-marketing\/|playwright\.(marketing|play)\.config\.ts$)/;
/**
 * /dev labs (1ur0Fwd4): their routes and the lab list Settings › Developer links (lib/dev-labs.ts,
 * plain data: unseen.test.ts holds it to that). Not the labs a spec opens (`/dev/<name>` anywhere
 * in a spec folder or Playwright config: unseen.test.ts fails when one is missing here), and not
 * what the app or those labs import (the tuners +layout.svelte loads over the real app, LabStage:
 * the import scan keeps them seen).
 */
const LABS = [
  /^apps\/web\/src\/routes\/dev\/(?!(diagram|layout|motion|motion-conform|row-wrap)\/)/,
  /^apps\/web\/src\/lib\/dev-labs\.ts$/,
];

/**
 * What a cached check (its commit status) can't see: repo paths whose changes can't change its
 * result. A commit without a result takes over the pass of an earlier one when nothing else
 * changed between them (`carry`). About 30 % of main's commits change nothing
 * motion:check sees (the server, e2e specs, docs) and 10 % nothing e2e sees, at ~25 runner-minutes
 * a motion run. A path not listed counts, so a new folder is checked until it's added here; the
 * check's own workflow always counts. unseen.test.ts fails when a file a check sees imports one it
 * can't see, and a pass carries for a day at most (CARRY_MAX_AGE_MS), so the list can't stay wrong.
 * - e2e: the app (web, server, core, client), apps/cli (agents.spec drives its source) and
 *   e2e-marketing's demo data (calendar-view.spec).
 * - visual (motion:check, screenshots, card-frames on Android): the app; screenshots sign up a
 *   demo user on the server, so it counts; and the Android app's WebView-facing part (its
 *   emulator part runs when that changed, motion-gating.ts ANDROID_SEES).
 * - motion: the web app only: every e2e-motion spec answers /api/** itself (stage.ts).
 * None of them sees the /dev labs no spec opens (LABS).
 */
export const UNSEEN: Record<string, RegExp[]> = {
  // (Not e2e-marketing: calendar-view.spec plays its demo data.)
  e2e: [
    ...UNSEEN_BY_ALL,
    ANDROID_APP,
    ...LABS,
    MOTION,
    SCREENSHOTS,
    /^\.gitea\/workflows\/(visual|motion)\.yaml$/,
  ],
  visual: [
    ...UNSEEN_BY_ALL,
    ANDROID_NOT_WEBVIEW,
    ...LABS,
    E2E_SPECS,
    MARKETING,
    /^apps\/cli\//,
    /^\.gitea\/workflows\/e2e(-main)?\.yaml$/,
    /^dev\/e2e-main\.sh$/,
  ],
  motion: [
    ...UNSEEN_BY_ALL,
    ANDROID_APP,
    ...LABS,
    E2E_SPECS,
    SCREENSHOTS,
    MARKETING,
    // (Not server/src/static.ts: apps/web/dev/lab.ts serves with it; not dev/test-lease.ts: the
    // Playwright configs lease their TEST_INSTANCE with it; not src/data-key.ts: e2e/helpers.ts
    // works out addresses' lookup values with it.)
    /^apps\/cli\//,
    /^apps\/server\/(?!src\/static\.ts$|src\/data-key\.ts$|dev\/test-lease\.ts$)/,
    /^\.gitea\/workflows\/e2e(-main)?\.yaml$/,
    /^dev\/e2e-main\.sh$/,
  ],
};

/** How a carried pass's description starts: carry takes over only real runs' passes. */
const CARRIED = 'same as ';
/** The end of a carried full pass's status; an older one says neither (`needed`). */
const CARRIED_FULL = 'all of it';
/**
 * A pass older than this isn't carried: the check then runs for real at least once a day, so a
 * dependency UNSEEN misses (and the import scan in steps.test.ts can't see) shows within a day.
 */
export const CARRY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * A commit without a result for `context` takes over the newest real pass before it on main (first
 * parents, up to 50 back, not older than CARRY_MAX_AGE_MS) when the two differ only in paths the
 * check can't see (UNSEEN): it gets a success status pointing at that pass's run. A tree diff, so a
 * change and its revert carry too. Returns the commit it took the pass from, or null (it changed
 * something seen, no recent pass that close, or the checkout lacks the history).
 */
export async function carry(ctx: Ctx, sha: string, context: string): Promise<string | null> {
  return (await carryOrBase(ctx, sha, context)).from;
}

/**
 * carry, and when it can't: the last real pass it compared with and what the check sees that
 * changed since (`base`, null without a recent pass), for a push's affected-only motion:check.
 */
async function carryOrBase(
  ctx: Ctx,
  sha: string,
  context: string,
  full = false,
): Promise<{ from: string | null; base: { prev: string; seen: string[] } | null }> {
  const { git, gitea, log } = ctx;
  const none = { from: null, base: null };
  const unseen = UNSEEN[context];
  if (!unseen) return none;
  const short = sha.slice(0, 7);
  let back: string[];
  try {
    back = git.run('rev-list', '--first-parent', '--max-count=50', `${sha}^`).split('\n');
  } catch {
    log(`${context} on ${short}: no history before it here, can't carry an earlier pass`);
    return none;
  }
  for (const prev of back.filter((c) => c)) {
    const s = await gitea.status(prev, context);
    if (s?.status !== 'success' || s.description.startsWith(CARRIED)) continue;
    // (A release counts only a full pass: one of a push's set left the bug guards out.)
    if (full && s.description.includes(PUSH_ONLY)) continue;
    const age = Date.now() - Date.parse(s.created_at ?? '');
    if (!(age <= CARRY_MAX_AGE_MS)) {
      log(
        `${context} on ${short}: the last real pass (${prev.slice(0, 7)}) is over a day old, running it`,
      );
      return none;
    }
    const seen = git
      .run('diff', '--name-only', '--no-renames', prev, sha)
      .split('\n')
      .filter((f) => f && !unseen.some((re) => re.test(f)));
    if (seen.length) {
      const list =
        seen.slice(0, 5).join(', ') + (seen.length > 5 ? ` and ${seen.length - 5} more` : '');
      log(`${context} on ${short}: changed since ${prev.slice(0, 7)}, which passed: ${list}`);
      return { from: null, base: { prev, seen } };
    }
    await gitea.write('POST', `/statuses/${sha}`, {
      state: 'success',
      context,
      // (Which kind it carries: a release counts only a full one, CARRIED_FULL.)
      description: `${CARRIED}${prev.slice(0, 7)} for it (nothing it sees changed), which passed; ${s.description.includes(PUSH_ONLY) ? PUSH_ONLY : CARRIED_FULL}`,
      target_url: s.target_url,
    });
    log(`${context} on ${short}: carried the pass of ${prev.slice(0, 7)} (${s.target_url})`);
    return { from: prev, base: null };
  }
  log(`${context} on ${short}: no pass in the 50 commits before it`);
  return none;
}

/** Only a push's last commit gets a CI run; a running one is waited for (60 × 30 s). */
async function waitForCi(ctx: Ctx, sha: string) {
  const short = sha.slice(0, 7);
  for (let i = 1; ; i++) {
    const state = await ctx.gitea.ci(sha);
    if (state === 'success') return ctx.log(`CI on ${short} is green`);
    if (state === 'failure')
      throw new Refused(`CI on ${short} is red, not releasing: ${ctx.gitea.web}/commit/${sha}`);
    if (state === 'missing' && i >= 4)
      throw new Refused(
        `CI never ran on ${short} (only a push's last commit gets a run), not releasing`,
      );
    if (i >= 60) throw new Refused(`CI on ${short} still running after 30 min, not releasing`);
    if (i % 4 === 1) ctx.log(`CI on ${short} is ${state}, waiting (${Math.floor(i / 2)} min)`);
    await ctx.sleep(30_000);
  }
}

/**
 * The commit status dev/dev-check-status.sh sets (only ever `success`) once a dev check ran
 * `check` and `unit` green on that exact commit: CI's `check` job's work (pnpm check, pnpm
 * test:coverage), e.g. a landing's check by dev/land, whose push is that commit (ehd0niD0).
 */
export const DEV_CHECK = 'dev-check';

/** Whether a commit's statuses carry a dev check's pass of check and unit (`DEV_CHECK` green). */
export const carries = (statuses: Pick<Status, 'context' | 'status'>[]): boolean =>
  statuses.some((s) => s.context === DEV_CHECK && s.status === 'success');

/**
 * Whether ci.yaml's `check` can carry over a dev check's pass instead of running pnpm check and
 * the tests again (ehd0niD0: 47 min of the big runners in 2.7 h): `sha` has a green `dev-check`
 * status. Outputs carried=true|false. Never fails: when it can't tell, the check runs in full.
 */
export async function ciCarry(ctx: Ctx, sha: string): Promise<boolean> {
  let st: Status | null = null;
  try {
    st = await ctx.gitea.status(sha, DEV_CHECK);
  } catch (err) {
    ctx.log(`couldn't read ${sha.slice(0, 7)}'s statuses (${String(err)}): checking in full`);
  }
  const carried = !!st && carries([st]);
  ctx.log(
    carried
      ? `${sha.slice(0, 7)} passed check and unit in a dev check (${st!.target_url || st!.description}): carried over, not run again`
      : `no green ${DEV_CHECK} on ${sha.slice(0, 7)}: checking in full`,
  );
  ctx.output('carried', String(carried));
  return carried;
}

/**
 * Whether a check (a commit status that caches it, e.g. `motion`) still has to run for the commit:
 * outputs `run=true|false`. Not when it passed already; when another run of it is at work on the
 * commit (its status pending, its run not done), that one is waited for (up to 45 min) and decides.
 * With `newest`, not either when the commit isn't main's newest any more: a newer commit's run
 * comes after it (motion.yaml on every push, so a queue of pushes runs only its last).
 * `landings` (LQyield, with `newest`: main's push-time run): when it would run, it first waits
 * while the land queue has live tickets (land-queue.ts `yieldToLandings`, at most an hour), then
 * decides again (`afterLandings`); after the whole wait it goes even when main moved on meanwhile,
 * on main's newest commit when that has its image (like e2e-main's plan: both statuses then land
 * on the same commit and it can be released; 8c871fec had motion and 0aabcd4b e2e, neither both),
 * else on its own. Outputs `sha`: the commit it checks.
 * `affected` (main's push-time motion:check, phase 6 of the motion runtime): a commit that changed
 * something it sees since its last real pass (within CARRY_MAX_AGE_MS) runs only what those files
 * can reach (motion-gating.ts `pickMotion`); the nightly full run (motion-nightly.yaml) is the net.
 * Outputs `scope` (all | affected), `surfaces` (MOTION_SURFACES) and `specs` (Playwright's files).
 */
export async function needed(
  ctx: Ctx,
  sha: string,
  context: string,
  opts: {
    newest?: boolean;
    self?: string;
    landings?: () => Promise<Yielded>;
    affected?: boolean;
  } = {},
): Promise<boolean> {
  const { gitea, log } = ctx;
  let short = sha.slice(0, 7);
  let pick: MotionPick = { all: 'not a push' };
  const decide = async (late: boolean): Promise<{ run: boolean; why: string }> => {
    pick = { all: opts.affected ? 'no recent pass to compare with' : 'not a push' };
    if (opts.newest) {
      const head = (await gitea.get<{ commit: { id: string } }>('/branches/main')).commit.id;
      if (head !== sha) {
        if (!late)
          return { run: false, why: `main is at ${head.slice(0, 7)} now, its run checks that` };
        const image = (await gitea.statuses(head)).some(
          (s) => s.context.startsWith('CI / image (') && s.status === 'success',
        );
        log(
          `${context} on ${short}: main is at ${head.slice(0, 7)} now, but this run waited long enough: ${image ? `checking ${head.slice(0, 7)}, its image is there` : 'checking this one, the newest has no image yet'}`,
        );
        if (image) {
          sha = head;
          short = sha.slice(0, 7);
        }
      }
    }
    for (let i = 1; ; i++) {
      const s = await gitea.status(sha, context);
      // (A release counts only a full pass, not a push's set: it runs the bug guards too.)
      const full = !opts.affected && context === 'motion';
      if (s?.status === 'success') {
        // Not a push's set, nor a pass carried without saying which (an older one).
        const partial =
          full &&
          (s.description.includes(PUSH_ONLY) ||
            (s.description.startsWith(CARRIED) && !s.description.endsWith(CARRIED_FULL)));
        if (!partial) return { run: false, why: `passed already (${s.target_url})` };
        // (The nightly full run on this very commit is all of it.)
        const n = await gitea.status(sha, NIGHTLY);
        if (n?.status === 'success')
          return { run: false, why: `the nightly full run passed it (${n.target_url})` };
        return {
          run: true,
          why: `passed only what its push could reach (${s.target_url}), running all of it`,
        };
      }
      if (!s) {
        const { from, base } = await carryOrBase(ctx, sha, context, full);
        if (from)
          return {
            run: false,
            why: `nothing it sees changed since ${from.slice(0, 7)}, which passed`,
          };
        if (opts.affected && base) {
          pick = affectedPick(ctx, sha, context, base.seen);
          if (!('all' in pick))
            return {
              run: true,
              why: `running what changed since ${base.prev.slice(0, 7)}, which passed, can reach: ${pick.surfaces.length ? `the ${pick.surfaces.join(', ')} scenarios and ` : ''}${pick.specs.join(', ')}`,
            };
          return {
            run: true,
            why: `running the push set, the smoke scenarios and conform.spec (${pick.all} reaches everything)`,
          };
        }
        return { run: true, why: 'running it' };
      }
      if (s.status !== 'pending') return { run: true, why: `${s.status} before, running it` };
      const id = /\/actions\/runs\/(\d+)/.exec(s.target_url)?.[1];
      if (!id || id === opts.self) return { run: true, why: 'running it' };
      const run = await gitea.find<{ status: string }>(`/actions/runs/${id}`);
      if (!run || run.status === 'completed')
        return { run: true, why: `its run ${id} ended without a result, running it` };
      if (i > 90)
        return { run: true, why: `its run ${id} is still at it after 45 min, running it here too` };
      if (i % 4 === 1) log(`${context} on ${short}: run ${id} is at it (${run.status}), waiting`);
      await ctx.sleep(30_000);
    }
  };
  const wait = opts.landings;
  const d = wait ? await afterLandings(decide, wait) : await decide(false);
  log(`${context} on ${short}: ${d.why}`);
  ctx.output('run', String(d.run));
  ctx.output('sha', sha);
  // (A push plays its set at most, the bug guards only nightly and in a release's run.)
  const played = opts.affected ? forPush(pick) : pick;
  for (const [k, v] of Object.entries(pickOutputs(played))) ctx.output(k, v);
  return d.run;
}

/**
 * What a push's motion:check runs for the files it sees that changed since its last pass
 * (motion-gating.ts `pickMotion`), read from the commit's tree; all of it when that can't be read.
 */
function affectedPick(ctx: Ctx, sha: string, context: string, seen: string[]): MotionPick {
  const unseen = UNSEEN[context] ?? [];
  try {
    return pickMotion(
      seen,
      gitTree(ctx, sha, (p) => !unseen.some((re) => re.test(p))),
    );
  } catch (err) {
    return { all: `can't read the commit's files: ${String(err).split('\n')[0]}` };
  }
}

/**
 * Tags the commit once every gate is green. The tag on this commit already (a rerun, or a try Gitea
 * answered with an error after it made the tag) counts as done; on another commit it fails (a
 * release took the version).
 */
export async function tag(ctx: Ctx, sha: string, tagName: string): Promise<void> {
  for (const g of GATES) {
    const s = await ctx.gitea.status(sha, g);
    ctx.log(`${g} on ${sha.slice(0, 7)}: ${s?.status ?? 'missing'}`);
    if (s?.status !== 'success') throw new Refused(`not releasing: ${g} isn't green`);
  }
  const ours = async () =>
    (await ctx.gitea.find<{ commit: { sha: string } }>(`/tags/${encodeURIComponent(tagName)}`))
      ?.commit.sha === sha;
  try {
    await ctx.gitea.write('POST', '/tags', { tag_name: tagName, target: sha }, ours);
  } catch (err) {
    if (!(await ours())) throw err;
    return ctx.log(`${tagName} is on ${sha.slice(0, 7)} already`);
  }
  ctx.log(`tagged ${sha.slice(0, 7)} as ${tagName}`);
}

/** The release text: what's in it, how to install, the changes, and `ensydo-build: <n>` last. */
export function releaseText(
  ctx: Pick<Ctx, 'git'> & { web: string },
  sha: string,
  tagName: string,
): string {
  const v = tagName.replace(/^v/, '');
  const prev = ctx.git.tagBefore(sha);
  return `ensydo ${v}, built from ${sha.slice(0, 7)}: the server image \`${IMAGE()}:${v}\` (tested by the release gates as \`sha-${sha}\`), the Android app, the browser extensions and the CLI.

Android: install the APK (outside Google Play the app offers new ones in its account menu).

Browser extension: ensydo-extension.zip (Chrome, Brave, Edge), ensydo-extension.xpi (Firefox, signed by Mozilla); see [apps/extension](${ctx.web}/src/branch/main/apps/extension). The rolling release \`extension\` always has the newest.

CLI: ensydo.mjs, run with Node 24 (\`node ensydo.mjs help\`).

## Changes since ${prev || 'the start'}

${notes(ctx.git.commits(prev, sha))}

ensydo-build: ${ctx.git.count(sha)}`;
}

/**
 * Makes the release `tagName` and its text. The Ensydo server offers it to phones only once it has
 * an APK (apps/server/src/releases.ts), so it may exist before the files are there.
 */
export async function release(ctx: Ctx, sha: string, tagName: string): Promise<void> {
  if (await ctx.gitea.release(tagName))
    return ctx.log(`${tagName} has its release already (a rerun)`);
  const body = releaseText({ git: ctx.git, web: ctx.gitea.web }, sha, tagName);
  await ctx.gitea.write('POST', '/releases', {
    tag_name: tagName,
    name: `ensydo ${tagName.slice(1)}`,
    body,
  });
  ctx.log(`${ctx.gitea.web}/releases/tag/${tagName}`);
}

/**
 * Attaches files to a release, each under its own name. One of that name already there (a rerun)
 * is replaced: the new one goes up first, then the old one is deleted (Gitea serves the older of
 * two same-named files), so a download link never breaks.
 */
export async function attach(ctx: Ctx, tagName: string, files: string[]): Promise<void> {
  const rel = await ctx.gitea.release(tagName);
  if (!rel) throw new Error(`no release ${tagName}`);
  for (const f of files) {
    const name = f.split('/').pop()!;
    const stale = rel.assets.filter((a) => a.name === name);
    await ctx.gitea.upload(rel.id, f);
    for (const a of stale) await ctx.gitea.write('DELETE', `/releases/${rel.id}/assets/${a.id}`);
    ctx.log(`attached ${name} to ${tagName}`);
  }
}

const EXTENSION_FILES = [
  'ensydo-extension.zip',
  'ensydo-extension-firefox.zip',
  'ensydo-extension.xpi',
];

/**
 * The rolling release `extension` (stable download links), updated in place from apps/extension's
 * builds. Its tag stays on the commit of the first one (editing a release doesn't move its tag);
 * the text names the commit. A pre-release, so it never counts as the repo's latest release. A
 * newer one already there is kept (releases in quick succession).
 */
export async function extension(ctx: Ctx, sha: string, dir = 'apps/extension'): Promise<void> {
  const { gitea } = ctx;
  const v = (JSON.parse(readFileSync(`${dir}/dist/manifest.json`, 'utf8')) as { version: string })
    .version;
  const old = await gitea.release('extension');
  if (old) {
    const oldVersion = old.name.replace(/^Browser extension /, '');
    if (oldVersion !== v && newer(oldVersion, v))
      return ctx.log(`The published extension (${oldVersion}) is newer than ${v}, keeping it`);
  }
  const signed = existsSync(`${dir}/ensydo-extension.xpi`);
  // Not signed this time: the .xpi there (if any) is from an earlier version.
  const earlier =
    !signed && old?.assets.some((a) => a.name === 'ensydo-extension.xpi')
      ? " It's from an earlier version."
      : '';
  const body = `Browser extension ${v}, built from ${sha.slice(0, 7)} for https://app.ensydo.com.

Chrome, Brave, Edge: unzip ensydo-extension.zip, then \`brave://extensions\` (or \`chrome://extensions\`) → Developer mode → Load unpacked → the folder. To update, unzip the new zip over that folder and press reload on the extension.

Firefox: open ensydo-extension.xpi (signed by Mozilla) in Firefox and confirm.${earlier} Without it (no AMO key yet), ensydo-extension-firefox.zip loads in \`about:debugging\` → This Firefox → Load Temporary Add-on until Firefox restarts.

See [apps/extension](${gitea.web}/src/branch/main/apps/extension).`;
  const fields = { target_commitish: sha, name: `Browser extension ${v}`, body };
  if (old) await gitea.write('PATCH', `/releases/${old.id}`, fields);
  else
    await gitea.write('POST', '/releases', { ...fields, tag_name: 'extension', prerelease: true });
  await attach(
    ctx,
    'extension',
    EXTENSION_FILES.map((f) => `${dir}/${f}`).filter((f) => existsSync(f)),
  );
  ctx.log(`Published ${v}: ${gitea.web}/releases/tag/extension`);
}

/**
 * The rolling pre-release `e2e-coverage`: the e2e coverage map of a commit on main
 * (apps/web/dev/coverage-map.ts, from coverage-map.yaml's whole-suite run), which
 * dev/affected-specs reads (src/affected.ts). Like `extension`: its tag stays on the first one's
 * commit, the text names the map's, the asset is replaced. `file` is named MAP_ASSET.
 */
export async function coverageMap(ctx: Ctx, sha: string, file: string): Promise<void> {
  const { gitea } = ctx;
  if (!file.endsWith(`/${MAP_ASSET}`) && file !== MAP_ASSET)
    throw new Refused(`the map's file must be named ${MAP_ASSET}`);
  const body = `The e2e coverage map of ${sha.slice(0, 7)}, built ${new Date().toISOString().slice(0, 16)} UTC: which e2e spec runs which lines of the app, for \`dev/affected-specs\` (packages/release src/affected.ts). Made by .gitea/workflows/coverage-map.yaml every night; don't download it by hand.`;
  const fields = { target_commitish: sha, name: `e2e coverage map ${sha.slice(0, 7)}`, body };
  const old = await gitea.release(MAP_RELEASE);
  if (old) await gitea.write('PATCH', `/releases/${old.id}`, fields);
  else
    await gitea.write('POST', '/releases', { ...fields, tag_name: MAP_RELEASE, prerelease: true });
  await attach(ctx, MAP_RELEASE, [file]);
  ctx.log(
    `Published the coverage map of ${sha.slice(0, 7)}: ${gitea.web}/releases/tag/${MAP_RELEASE}`,
  );
}

/** Whether version a is newer than b (dotted numbers). */
export function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

/** The version releases (`vX.Y.Z`) beyond the newest `keep`, by version. */
export function stale(releases: Release[], keep: number): Release[] {
  return releases
    .filter((r) => /^v\d+\.\d+\.\d+$/.test(r.tag_name))
    .sort((a, b) => (newer(a.tag_name.slice(1), b.tag_name.slice(1)) ? -1 : 1))
    .slice(keep);
}

/** Deletes all but the newest `keep` version releases; their tags stay. */
export async function prune(ctx: Ctx, keep = 10): Promise<void> {
  for (const r of stale(await ctx.gitea.releases(), keep)) {
    await ctx.gitea.write('DELETE', `/releases/${r.id}`);
    ctx.log(`deleted the release ${r.tag_name} (its tag stays)`);
  }
}
