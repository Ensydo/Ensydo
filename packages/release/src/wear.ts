/**
 * Whether a release builds the Wear OS watch app (GJqATrva), in release.yaml's `android` job. The
 * watch APK (`ensydo-<version>-<short>-wear.apk`) is attached only when the watch's code changed
 * since the newest release that has one, so a watch isn't asked to update for every phone
 * release. The server offers the newest release that has one (apps/server/src/releases.ts, `wear`;
 * `/api/app/latest/wear`). When that release is pruned (the newest 10 keep theirs, steps.ts
 * `prune`), no release has one any more and the next release builds it again, so the download
 * never goes away for long.
 *
 * Google Play (cr66aKDC): the same step also builds the watch's App Bundle
 * (`ensydo-<version>-<short>-wear.aab`, signed with the upload key like the phone's `-play.aab`).
 * It follows the APK's rule rather than being built every release: Play only needs a new watch
 * bundle when the watch changed, and uploading the same watch again under a new code would only
 * add noise to its track. The newest one is in the newest release that has a `-wear.aab`. A
 * release counts as having the watch only with both files when it has the phone's bundle too
 * (the upload key existed), so the first release after this rule builds the watch bundle even
 * when the watch didn't change.
 *
 * Its versionCode (`versionCode`): every bundle of one Play app needs its own code, and the phone
 * and the watch both start from the commit count, so the watch adds WEAR_CODE_OFFSET. The watch
 * APK on Gitea gets the same code as the bundle, so a watch that came from Play still updates from
 * Gitea and back; it only goes up (the server matches watch APKs by version name, not by code).
 */
import type { Git } from './git.ts';
import type { Release } from './gitea.ts';
import { type Ctx, newer } from './steps.ts';

/** The watch app's Gradle module */
export const WEAR_DIR = 'apps/android/android/wear';

/**
 * What the watch APK is built from: its module and the Gradle files around it (root build files,
 * the wrapper, its version catalog). Not the phone app (`app/`), the web app or Capacitor's
 * plugins: the watch uses none of them.
 */
export const WEAR_PATHS = [
  `${WEAR_DIR}/`,
  'apps/android/android/build.gradle',
  'apps/android/android/settings.gradle',
  'apps/android/android/gradle.properties',
  'apps/android/android/variables.gradle',
  'apps/android/android/gradle/',
  'apps/android/android/gradlew',
];

/** The watch APK's file name (release.yaml), as the server matches it */
export const WEAR_APK = /^ensydo-\d+\.\d+\.\d+(?:\+\d+)?-[0-9a-f]{7,40}-wear\.apk$/;

/** The watch's App Bundle for Google Play (release.yaml) */
export const WEAR_AAB = /^ensydo-\d+\.\d+\.\d+(?:\+\d+)?-[0-9a-f]{7,40}-wear\.aab$/;

/** The phone's App Bundle: a release with it was built with the upload key, so it has the watch's too */
const PLAY_AAB = /-play\.aab$/;

/** Added to the commit count for the watch's versionCode: far above any commit count, far below Play's limit */
export const WEAR_CODE_OFFSET = 100_000_000;

/** Google Play's highest versionCode */
export const PLAY_MAX_CODE = 2_100_000_000;

/** The watch's versionCode for the release with commit count `build` (the phone's versionCode) */
export function versionCode(build: number): number {
  if (!Number.isSafeInteger(build) || build < 1) throw new Error(`not a build number: ${build}`);
  if (build >= WEAR_CODE_OFFSET)
    throw new Error(`build ${build} reaches the watch's offset ${WEAR_CODE_OFFSET}`);
  return build + WEAR_CODE_OFFSET;
}

/** Whether a release carries the watch: its APK, and its bundle when the phone's bundle is there */
export function hasWatch(r: Pick<Release, 'assets'>): boolean {
  const names = r.assets.map((a) => a.name);
  if (!names.some((n) => WEAR_APK.test(n))) return false;
  return !names.some((n) => PLAY_AAB.test(n)) || names.some((n) => WEAR_AAB.test(n));
}

export interface WearDecision {
  build: boolean;
  why: string;
}

const VERSION_TAG = /^v(\d+\.\d+\.\d+)$/;

/**
 * The decision for the release `tag` of commit `sha`. `exists`: whether the commit has the
 * module; `changed(from)`: the watch's files that differ between `from` and `sha` (null when
 * `from`'s tag isn't in the checkout).
 */
export function decide(o: {
  sha: string;
  tag: string;
  exists: boolean;
  releases: Pick<Release, 'tag_name' | 'assets'>[];
  changed: (tag: string) => string[] | null;
}): WearDecision {
  if (!o.exists) return { build: false, why: `no ${WEAR_DIR} in ${o.sha.slice(0, 7)}` };
  const last = o.releases
    .filter((r) => VERSION_TAG.test(r.tag_name) && hasWatch(r))
    .sort((a, b) => (newer(a.tag_name.slice(1), b.tag_name.slice(1)) ? -1 : 1))[0];
  if (!last) return { build: true, why: 'no release has the watch app yet' };
  if (last.tag_name === o.tag) return { build: false, why: `${o.tag} already has its watch app` };
  const files = o.changed(last.tag_name);
  if (files === null) return { build: true, why: `${last.tag_name} isn't in the checkout` };
  if (!files.length)
    return { build: false, why: `the watch's code didn't change since ${last.tag_name}` };
  const shown = files.slice(0, 5).join(', ') + (files.length > 5 ? `, +${files.length - 5}` : '');
  return { build: true, why: `the watch's code changed since ${last.tag_name}: ${shown}` };
}

/** The files of WEAR_PATHS that differ between the tag `from` and `sha`; null: no such tag. */
export function changedSince(git: Git, from: string, sha: string): string[] | null {
  const base = git.commit(`refs/tags/${from}`);
  if (!base) return null;
  const out = git.run('diff', '--name-only', base, sha, '--', ...WEAR_PATHS);
  return out ? out.split('\n') : [];
}

/** Whether the commit has the watch's module */
export function hasModule(git: Git, sha: string): boolean {
  return git.run('ls-tree', '--name-only', sha, `${WEAR_DIR}/`) !== '';
}

/**
 * The step (`wear <sha> <tag> <build>`): prints why and outputs build=true|false and code (the
 * watch's versionCode for the phone's `build`).
 */
export async function step(
  ctx: Ctx,
  sha: string,
  tag: string,
  build: number,
): Promise<WearDecision> {
  const code = versionCode(build);
  const exists = hasModule(ctx.git, sha);
  const d = decide({
    sha,
    tag,
    exists,
    // Only read when it matters: the module exists.
    releases: exists ? await ctx.gitea.releases() : [],
    changed: (from) => changedSince(ctx.git, from, sha),
  });
  ctx.log(`watch app: ${d.build ? 'build' : 'skip'}: ${d.why}`);
  ctx.output('build', String(d.build));
  ctx.output('code', String(code));
  return d;
}
