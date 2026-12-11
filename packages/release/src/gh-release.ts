#!/usr/bin/env node
/**
 * The release on GitHub Actions (P0eiKjae): the steps of .github/workflows/release.yml, one command
 * each, on GitHub's API (github.ts). Gitea's release.yaml keeps cli.ts and steps.ts until the
 * cut-over (K4NDI4II); this file is the GitHub side, so nothing on Gitea changes before then.
 *
 *   node packages/release/src/gh-release.ts <command> …   (in a checkout with origin/main and the tags)
 *
 *   version [<commit>]         the commit to release and its version. Without a commit (the
 *                              schedule, Run workflow with no commit): main's newest commit since
 *                              the last release whose own checks all passed (`pick`), or
 *                              release=false when none does. With one: that commit (on main,
 *                              newer than the last release), once its CI is green (waits 30 min).
 *                              Outputs release, sha, version, tag, build.
 *   tag <sha> <tag>            the tag (a rerun on the same commit is fine)
 *   release <sha> <tag>        the release and its text (`ensydo-build: <n>` last: the server
 *                              offers its APK to phones by it, apps/server/src/releases.ts)
 *   attach <tag> <file>…       the files onto the release (one of the same name is replaced)
 *   wear <sha> <tag> <build>   whether to build the watch app: build=, code= (wear.ts)
 *   extension <sha>            apps/extension's builds as the rolling pre-release `extension`
 *   play-upload <tag>          the release's App Bundles onto Google Play's internal tracks (play.ts)
 *   prune [<keep>]             all but the newest <keep> (10) version releases go; tags stay
 *   infra-bump <version>       opens the pull request that deploys the version to prod in the
 *                              infra repo (INFRA_REPO, INFRA_TOKEN: the Ensydo Bot App's token;
 *                              APP_DIGEST, SITE_DIGEST, IMAGE; INFRA_AUTOMERGE=on: auto-merge
 *                              once its checks pass; INFRA_ASSIGNEE: who it's assigned to)
 *
 * Env: GITHUB_REPOSITORY (owner/repo), TOKEN (the job's token), GITHUB_SHA (the workflow's
 * commit: `version` passes over commits whose release tool differs from it), IMAGE (the server image's name,
 * default ghcr.io/<owner>/<repo>), NIGHTLY_HOLDS (workflow files whose newest red scheduled run
 * holds back every commit that contains it), GITHUB_OUTPUT. DRY=1 logs every write instead.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bump, notes } from './conventional.ts';
import { Git } from './git.ts';
import { GitHub, type GhRun } from './github.ts';
import * as play from './play.ts';
import { pinSiteTfvars, pinTfvars, tfvarsHasSite, tfvarsVersion } from './ship-logic.ts';
import { newer, Refused, stale } from './steps.ts';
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
/** The events whose runs check the commit itself: its push to main, and its merge queue run. */
const OWN_EVENTS = new Set(['push', 'merge_group']);
/** Conclusions that don't hold a commit back. */
const PASSED = new Set(['success', 'skipped', 'neutral']);

/**
 * null when every workflow run on the commit for its own push or merge queue passed (the newest
 * run of each workflow and event counts: a rerun replaces it), and CI is among them; else why not.
 */
export function notPassed(runs: GhRun[]): string | null {
  const newest = new Map<string, GhRun>();
  for (const r of runs.filter((x) => OWN_EVENTS.has(x.event))) {
    const k = `${r.path} ${r.event}`;
    const had = newest.get(k);
    if (!had || Date.parse(r.created_at) > Date.parse(had.created_at)) newest.set(k, r);
  }
  const own = [...newest.values()];
  if (!own.some((r) => r.path === CI_WORKFLOW)) return 'no CI run of its own';
  const running = own.filter((r) => r.status !== 'completed');
  if (running.length) return running.map((r) => `${r.name} still running`).join(', ');
  const bad = own.filter((r) => !PASSED.has(r.conclusion ?? ''));
  if (bad.length) return bad.map((r) => `${r.name} ${r.conclusion} (${r.html_url})`).join(', ');
  return null;
}

/**
 * Why `sha` is held back by a nightly, or null: the newest finished scheduled run of a workflow in
 * `nightlies` was red on a commit `sha` contains (a newer green night clears it).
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
 * picked: a newer one carries the tool (as Gitea's run-at-the-commit rule, P90QCkU0).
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
  const range = latest ? `${latest}..${main}` : main;
  const shas = git
    .run('rev-list', '--first-parent', '--max-count=50', range)
    .split('\n')
    .filter((s) => s);
  if (!shas.length) {
    log(`nothing to release: main is at ${latest}`);
    return null;
  }
  const nights = await Promise.all(
    nightlies.map(async (file) => ({ file, runs: await gh.workflowRuns(file, 'schedule') })),
  );
  for (const sha of shas) {
    const differs = tool && sha !== tool ? toolDiff(git, sha, tool) : [];
    const why =
      (differs.length
        ? `its release tool isn't this workflow's (${tool.slice(0, 7)}): ${differs.slice(0, 3).join(', ')}`
        : null) ??
      notPassed(await gh.runs(sha)) ??
      heldBy(sha, nights, (a, b) => git.isAncestor(a, b));
    if (!why) {
      log(`${sha.slice(0, 7)} passed everything it ran: releasing it`);
      return sha;
    }
    log(`${sha.slice(0, 7)}: ${why}`);
  }
  log(`nothing to release: no commit since ${latest || 'the start'} qualifies`);
  return null;
}

/** Waits up to 30 min for the commit's own runs (notPassed) to pass; refuses when one is red. */
async function waitForCi(ctx: GhCtx, sha: string) {
  const short = sha.slice(0, 7);
  for (let i = 1; ; i++) {
    const why = notPassed(await ctx.gh.runs(sha));
    if (!why) return ctx.log(`CI on ${short} is green`);
    const waiting = /still running$/.test(why) || (why === 'no CI run of its own' && i < 4);
    if (!waiting) throw new Refused(`not releasing ${short}: ${why}`);
    if (i >= 60) throw new Refused(`not releasing ${short}: ${why} after 30 min`);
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
  if (latest) {
    if (git.commit(latest) === sha)
      throw new Refused(`nothing to release: ${latest} is ${sha.slice(0, 7)}`);
    if (!git.isAncestor(latest, sha))
      throw new Refused(`${sha.slice(0, 7)} is older than ${latest}`);
  }
  const v = bump(latest, git.commits(latest, sha));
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

export async function tag(ctx: GhCtx, sha: string, tagName: string): Promise<void> {
  const r = await ctx.gh.createTag(tagName, sha);
  ctx.log(
    r === 'there'
      ? `${tagName} is on ${sha.slice(0, 7)} already`
      : `tagged ${sha.slice(0, 7)} as ${tagName}`,
  );
}

/** The release text: what's in it, how to install, the changes, and `ensydo-build: <n>` last. */
export function releaseText(
  o: { git: Git; web: string; image: string; build: number },
  sha: string,
  tagName: string,
): string {
  const v = tagName.replace(/^v/, '');
  const prev = o.git.tagBefore(sha);
  return `ensydo ${v}, built from ${sha.slice(0, 7)}: the server image \`${o.image}:${v}\` (the image this release's e2e run tested), the Android app, the browser extensions, the desktop apps and the CLI.

Android: install the APK (outside Google Play the app offers new ones in its account menu).

Browser extension: ensydo-extension.zip (Chrome, Brave, Edge), ensydo-extension.xpi (Firefox, signed by Mozilla); see [apps/extension](${o.web}/tree/main/apps/extension). The rolling release \`extension\` always has the newest.

Desktop: the Linux Flatpak and the Windows installer.

CLI: ensydo.mjs, run with Node 24 (\`node ensydo.mjs help\`).

## Changes since ${prev || 'the start'}

${notes(o.git.commits(prev, sha))}

ensydo-build: ${o.build}`;
}

export async function release(ctx: GhCtx, sha: string, tagName: string, image: string) {
  const { gh } = ctx;
  if (await gh.release(tagName)) return ctx.log(`${tagName} has its release already (a rerun)`);
  const body = releaseText(
    { git: ctx.git, web: gh.web, image, build: buildNumber(ctx.git, sha) },
    sha,
    tagName,
  );
  await gh.write('POST', '/releases', {
    tag_name: tagName,
    target_commitish: sha,
    name: `ensydo ${tagName.slice(1)}`,
    body,
  });
  ctx.log(`${gh.web}/releases/tag/${tagName}`);
}

/**
 * Attaches files to a release under their own names. GitHub refuses a second asset of one name,
 * so one already there (a rerun, the rolling `extension`) is replaced: the new file goes up under
 * a temporary name, the old one is deleted, the new one renamed, so a link is gone for a moment
 * at most.
 */
export async function attach(ctx: GhCtx, tagName: string, files: string[]): Promise<void> {
  const { gh } = ctx;
  const rel = await gh.release(tagName);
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

/** The rolling pre-release `extension`, like steps.ts `extension` (its tag stays on the first commit). */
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

export async function prune(ctx: GhCtx, keep = 10): Promise<void> {
  for (const r of stale(await ctx.gh.releases(), keep)) {
    await ctx.gh.write('DELETE', `/releases/${r.id}`);
    ctx.log(`deleted the release ${r.tag_name} (its tag stays)`);
  }
}

export async function wearStep(ctx: GhCtx, sha: string, tagName: string, build: number) {
  const exists = wear.hasModule(ctx.git, sha);
  const d = wear.decide({
    sha,
    tag: tagName,
    exists,
    releases: exists ? await ctx.gh.releases() : [],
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

/** The tfvars with `image_source` set (the registry the release's digest is from). */
export function pinSource(tfvars: string, source: string): string {
  if (!/^image_source\s*=\s*"[^"]*"/m.test(tfvars))
    throw new Error('no image_source in the tfvars');
  return tfvars.replace(/^(image_source\s*=\s*)"[^"]*"/m, `$1"${source}"`);
}

export interface BumpOpts {
  version: string;
  digest: string;
  siteDigest?: string;
  /** The image's registry name (ghcr.io/ensydo/ensydo); the infra repo's deploy copies from it */
  source: string;
  file?: string;
  automerge?: boolean;
  assignee?: string;
  /** Where the release ran, for the PR's text */
  run?: string;
  log: (line: string) => void;
}

/**
 * The pull request that deploys `version` to prod: the infra repo's `file` with the image (and the
 * website, where it pins one) on the version's digests. Merging it deploys (the infra repo's CI).
 * A rerun finds its open PR. Returns the PR's URL, or null when prod pins the version already.
 */
export async function infraBump(infra: GitHub, o: BumpOpts): Promise<string | null> {
  const file = o.file ?? 'envs/prod.tfvars';
  const base = (await infra.get<{ default_branch: string }>('')).default_branch;
  const cur = await infra.get<{ content: string; sha: string }>(`/contents/${file}?ref=${base}`);
  const text = Buffer.from(cur.content, 'base64').toString('utf8');
  // Never a downgrade: an older release onto the newer schema prod's database has (CGmZ02xs).
  const live = tfvarsVersion(text);
  if (live !== o.version && !newer(o.version, live))
    throw new Refused(`prod runs ${live}, newer than ${o.version}: not opening a downgrade`);
  let next = pinSource(pinTfvars(text, o.version, o.digest), o.source);
  if (tfvarsHasSite(next)) {
    if (!o.siteDigest) throw new Error(`${file} pins the website, but there's no site digest`);
    next = pinSiteTfvars(next, o.version, o.siteDigest);
  }
  if (next === text) {
    o.log(`${infra.repo} ${file} pins ${o.version} already`);
    return null;
  }
  const branch = `release/v${o.version}`;
  const owner = infra.repo.split('/')[0]!;
  const open = await infra.get<{ html_url: string }[]>(
    `/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`,
  );
  if (open[0]) {
    o.log(`the deploy PR is open already: ${open[0].html_url}`);
    return open[0].html_url;
  }
  const head = (await infra.get<{ object: { sha: string } }>(`/git/ref/heads/${base}`)).object.sha;
  await infra.write('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: head }, { ok: [422] });
  // The file as it is on the branch (a rerun's branch may have it changed already).
  const onBranch = infra.dry
    ? cur
    : await infra.get<{ sha: string }>(`/contents/${file}?ref=${encodeURIComponent(branch)}`);
  const title = `chore(prod): ensydo ${o.version}`;
  await infra.write('PUT', `/contents/${file}`, {
    message: title,
    content: Buffer.from(next).toString('base64'),
    sha: onBranch.sha,
    branch,
  });
  const pr = await infra.write<{ number: number; node_id: string; html_url: string }>(
    'POST',
    '/pulls',
    {
      title,
      head: branch,
      base,
      body: `Deploys Ensydo ${o.version} to prod: \`${o.source}:${o.version}@${o.digest}\`${o.siteDigest ? `, the website \`${o.source}-site:${o.version}@${o.siteDigest}\`` : ''}.${o.run ? `\n\nOpened by the release run ${o.run}.` : ''}${o.automerge ? '\n\nMerges by itself once its checks pass.' : '\n\nMerging it deploys.'}`,
    },
  );
  if (o.assignee)
    await infra
      .write('POST', `/issues/${pr.number}/assignees`, { assignees: [o.assignee] })
      .catch((err: unknown) => o.log(`WARNING: couldn't assign ${o.assignee}: ${String(err)}`));
  // GitHub refuses auto-merge on a PR that is mergeable already (no required checks) or where the
  // repo has it off: the PR stays open for a merge by hand, the release isn't failed for it.
  if (o.automerge)
    await infra
      .graphql(
        `mutation($id: ID!) { enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: SQUASH}) { clientMutationId } }`,
        { id: pr.node_id },
      )
      .catch((err: unknown) =>
        o.log(
          `WARNING: couldn't turn on auto-merge (${String(err)}): merge ${pr.html_url} by hand`,
        ),
      );
  o.log(`the deploy PR: ${pr.html_url ?? `(dry) ${branch}`}`);
  return pr.html_url ?? null;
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
    case 'release':
      await release(ctxOf(env), a[0]!, a[1]!, image());
      return 0;
    case 'attach':
      await attach(ctxOf(env), a[0]!, a.slice(1));
      return 0;
    case 'wear':
      await wearStep(ctxOf(env), a[0]!, a[1]!, Number(a[2]));
      return 0;
    case 'extension':
      await extension(ctxOf(env), a[0]!);
      return 0;
    case 'play-upload': {
      const c = ctxOf(env);
      await play.upload(a[0]!, playDeps(c.gh, env.PLAY_SERVICE_ACCOUNT_B64, c.log));
      return 0;
    }
    case 'prune':
      await prune(ctxOf(env), a[0] ? Number(a[0]) : 10);
      return 0;
    case 'infra-bump': {
      const log = (line: string) => console.log(line);
      if (!env.INFRA_REPO || !env.INFRA_TOKEN)
        throw new Refused('needs the env INFRA_REPO and INFRA_TOKEN');
      if (!env.APP_DIGEST) throw new Refused('needs the env APP_DIGEST');
      const infra = new GitHub(env.INFRA_REPO, env.INFRA_TOKEN, { dry: !!env.DRY, log });
      await infraBump(infra, {
        version: a[0]!,
        digest: env.APP_DIGEST,
        siteDigest: env.SITE_DIGEST || undefined,
        source: image(),
        automerge: env.INFRA_AUTOMERGE === 'on',
        assignee: env.INFRA_ASSIGNEE || undefined,
        run: env.RUN_URL,
        log,
      });
      return 0;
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
