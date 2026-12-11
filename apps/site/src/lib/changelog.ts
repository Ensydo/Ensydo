/**
 * The releases for /docs/changelog/ (packages/release/src/changelog.ts sorts them). The history
 * comes from `src/generated/git-log.txt` when CI wrote it before the build (the site's image is
 * built without .git: .github/workflows/ci.yml and release.yml), else from git here (dev/git-log.sh: `pnpm dev`, a
 * local build). `src/generated/next-release.txt` names the release being built, which has no tag
 * yet (release.yml's `site` job). `src/changelog-archive.json` holds the releases from before the
 * squash (docs/landing.md, "The squash"), written once by the cut-over. Readers get it without
 * the maintainers' tooling and without task codes (`forReaders`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  forReaders,
  parseLog,
  withArchive,
  type ChangelogRelease,
} from '../../../../packages/release/src/changelog.ts';

// From the site's root, where Astro builds (`pnpm --filter @ensydo/site build`, the Dockerfile):
// import.meta.url is the bundled chunk's in dist/ by then.
const root = process.cwd();
const generated = (name: string) => join(root, 'src/generated', name);

let releases: ChangelogRelease[] | undefined;
export function changelog(): ChangelogRelease[] {
  if (releases) return releases;
  if (!existsSync(join(root, 'astro.config.mjs')))
    throw new Error(`changelog: build from apps/site, not ${root}`);
  const file = generated('git-log.txt');
  const log = existsSync(file)
    ? readFileSync(file, 'utf8')
    : execFileSync(join(root, 'dev/git-log.sh'), {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
      });
  const nextFile = generated('next-release.txt');
  const next = existsSync(nextFile) ? readFileSync(nextFile, 'utf8').trim() : '';
  // No tags at all: a shallow clone, or a fetch without --tags. Say so rather than show nothing.
  if (!log.includes('tag: v'))
    throw new Error('changelog: no release tags in the history (a shallow clone, no --tags?)');
  const archiveFile = join(root, 'src/changelog-archive.json');
  const archive: ChangelogRelease[] = existsSync(archiveFile)
    ? JSON.parse(readFileSync(archiveFile, 'utf8'))
    : [];
  releases = forReaders(withArchive(parseLog(log, next), archive));
  return releases;
}
