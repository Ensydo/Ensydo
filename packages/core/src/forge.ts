/**
 * Where Ensydo's code and releases live: GitHub. Everything that links to the repo or reads its
 * releases goes through here: the server's update check (`RELEASES_REPO`, /api/app/releases),
 * the web app's source and extension links, the site's links, docs and download page. The site
 * imports this file by path (apps/site/Dockerfile copies it), so keep it free of imports.
 */

/** The repo's web page on GitHub: source links, issues, the clone URL (`${REPO}.git`) and releases */
export const REPO = 'https://github.com/Ensydo/Ensydo';

/** A file of the release with this tag */
export const releaseFile = (tag: string, name: string, repo = REPO) =>
  `${repo}/releases/download/${tag}/${name}`;

/** A file of the newest release (GitHub's "latest": version releases only) */
export const latestReleaseFile = (name: string, repo = REPO) =>
  `${repo}/releases/latest/download/${name}`;

/** A file or folder on main, to read or (`edit`) to change in GitHub's editor */
export const repoFile = (path: string, { edit = false, repo = REPO } = {}) =>
  `${repo}/${edit ? 'edit' : 'blob'}/main/${path}`;

/** Whether a repo's web URL is on GitHub, the only place releases are read from */
export const isGithub = (repo: string | URL) =>
  new URL(repo).hostname.toLowerCase() === 'github.com';

/**
 * The repo's API base on api.github.com, for its releases (`${base}/releases?per_page=<n>`):
 * `https://github.com/owner/repo` → `https://api.github.com/repos/owner/repo`.
 */
export function repoApi(repo: string | URL): string {
  const path = new URL(repo).pathname.replace(/\/+$/, '').replace(/\.git$/, '');
  return `https://api.github.com/repos${path}`;
}
