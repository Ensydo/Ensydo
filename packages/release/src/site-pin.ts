/**
 * The website's pin in ensydo-infra's envs/prod.tfvars (`site_image_tag`, `site_image_digest`) and
 * who may move it (PcP4FokL). Two things write it: a release (`ensydo-ship`, the site of the
 * released commit with that release's screenshots and docs) and a site deploy (`ensydo-ship site`,
 * main's site with the facts of the newest release: .gitea/workflows/site-deploy.yaml). Whichever
 * runs last must never put an older site back, so a pin only moves forward: the new site's commit
 * contains the live one's and its release is at least the live one's (`sitePin`).
 *
 * The tag says which site it is: a release's is its version (`0.686.0`: the commit of tag
 * v0.686.0, its own facts), a site deploy's `<release>-site.<commit12>` (`0.686.0-site.85099ee0d1ab`:
 * that commit's site, v0.686.0's facts). ensydo-infra copies the image by digest under that tag.
 */
import { newer } from './steps.ts';

/**
 * What a site deploy follows (site-deploy.yaml's `paths`, dev/land's start of it): the site and the
 * code its build copies from elsewhere. Not the facts about the app (docs/crypto*.md,
 * env-reference.ts, commands.ts, the screenshots' scenes): those come from the newest release.
 * Not the lockfile or the workflows: their changes go out with the next release.
 */
export const SITE_PATHS = [
  'apps/site/',
  'packages/release/src/changelog.ts',
  'packages/release/src/conventional.ts',
];

/** Whether a change (its files) is one a site deploy puts on ensydo.com. */
export const touchesSite = (files: string[]) =>
  files.some((f) => SITE_PATHS.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)));

/** One site: the commit its pages come from and the release (`0.686.0`) its facts come from. */
export interface Site {
  commit: string;
  release: string;
}

/** A site deploy's tag: `<release>-site.<commit12>`. */
export function siteTag(release: string, commit: string): string {
  const v = release.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`not a release: ${release}`);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a full commit: ${commit}`);
  return `${v}-site.${commit.slice(0, 12)}`;
}

/**
 * A pinned tag read back: the release, and the commit (abbreviated) of a site deploy, or null for a
 * release's own site (its commit is the release tag's). null for a tag neither writes.
 */
export function parseSiteTag(tag: string): { release: string; commit: string | null } | null {
  const m = /^(\d+\.\d+\.\d+)(?:-site\.([0-9a-f]{7,40}))?$/.exec(tag);
  return m ? { release: m[1]!, commit: m[2] ?? null } : null;
}

/** The tfvars' `site_image_tag` ('' for none). */
export function tfvarsSiteTag(tfvars: string): string {
  return /^site_image_tag\s*=\s*"([^"]*)"/m.exec(tfvars)?.[1] ?? '';
}

/**
 * Whether `next` may replace the live site, and why (for the log). `isAncestor(a, b)`: commit a is
 * b or comes before it. `live` null: the live tag can't be read back (a hand-made pin, a commit
 * this clone doesn't have): the pin goes ahead, as before this rule.
 */
export function sitePin(
  live: Site | null,
  next: Site,
  isAncestor: (a: string, b: string) => boolean,
): { pin: boolean; why: string } {
  const name = (s: Site) => `${s.commit.slice(0, 8)} with v${s.release}'s facts`;
  if (!live) return { pin: true, why: `the live site's tag can't be read: pinning ${name(next)}` };
  if (live.commit === next.commit && live.release === next.release)
    return { pin: false, why: `${name(next)} is live already` };
  if (!isAncestor(live.commit, next.commit))
    return {
      pin: false,
      why: `the live site (${name(live)}) has commits ${next.commit.slice(0, 8)} doesn't`,
    };
  if (newer(live.release, next.release))
    return { pin: false, why: `the live site (${name(live)}) has a newer release's facts` };
  return { pin: true, why: `${name(live)} → ${name(next)}` };
}

/**
 * A release's own site (its commit, its facts) against the live one: `sitePin`, and `behind` when it
 * isn't pinned because the live site's pages are newer though its facts are older: then main's site
 * needs a site deploy with this release's facts (ensydo-ship does one after the app's deploy).
 */
export function releaseSitePin(
  live: Site | null,
  release: Site,
  isAncestor: (a: string, b: string) => boolean,
): { pin: boolean; why: string; behind: boolean } {
  const verdict = sitePin(live, release, isAncestor);
  return { ...verdict, behind: !verdict.pin && !!live && newer(release.release, live.release) };
}

/** The push's Site deploy run for a commit (the newest, if it ran again), or 0. */
export function siteRun(
  runs: { id: number; path: string; event: string; head_sha: string }[],
  sha: string,
): number {
  return Math.max(
    0,
    ...runs
      .filter(
        (r) => r.path.startsWith('site-deploy.yaml') && r.event === 'push' && r.head_sha === sha,
      )
      .map((r) => r.id),
  );
}
