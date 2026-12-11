import { GITHUB_REPO } from '../links';

/**
 * The GitHub repo's star count, read once per build (like the download page's versions). `null`
 * while the repo doesn't exist or GitHub doesn't answer: the button then shows without a count.
 */
let stars: Promise<number | null> | undefined;
export function githubStars(): Promise<number | null> {
  stars ??= (async () => {
    try {
      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, {
        headers: { accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const r = (await res.json()) as { stargazers_count?: number };
      return typeof r.stargazers_count === 'number' ? r.stargazers_count : null;
    } catch {
      return null;
    }
  })();
  return stars;
}

/** 1234 → "1.2k", like GitHub's own button */
export const short = (n: number) =>
  n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
