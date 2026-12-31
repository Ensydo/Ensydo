/**
 * The newest version release on the repo, read once per build: the Download page's version cards and the
 * footer's release card (components/ReleaseCard.astro) both show its version and its publish date,
 * so the two never disagree. Dates are formatted in UTC (`releaseDay`), so where the site is built
 * doesn't move a release to the next or previous day.
 */
import { REPO, repoApi } from '../forge.ts';

export interface LatestRelease {
  /** Without the "v": "0.689.0" */
  version: string;
  /** The release's tag: "v0.689.0" */
  tag: string;
  /** ISO time it was published */
  date: string;
}

let latest: Promise<LatestRelease | null> | undefined;
export function latestRelease(): Promise<LatestRelease | null> {
  latest ??= (async () => {
    try {
      // GitHub also holds per-build `android-<n>` releases: the first `vX.Y.Z` one that is out wins.
      const res = await fetch(`${repoApi(REPO)}/releases?per_page=50`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const list = (await res.json()) as {
        tag_name: string;
        published_at: string;
        draft?: boolean;
        prerelease?: boolean;
      }[];
      const r = list.find((x) => /^v\d+\.\d+\.\d+$/.test(x.tag_name) && !x.draft && !x.prerelease);
      return r ? { version: r.tag_name.replace(/^v/, ''), tag: r.tag_name, date: r.published_at } : null;
    } catch {
      return null;
    }
  })();
  return latest;
}

/** A release's day in the reader's language, in UTC */
export const releaseDay = (iso: string, locale: string, month: 'short' | 'long' = 'short') =>
  new Date(iso).toLocaleDateString(locale, {
    day: 'numeric',
    month,
    year: 'numeric',
    timeZone: 'UTC',
  });
