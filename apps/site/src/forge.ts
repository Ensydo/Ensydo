/**
 * The site's links to the repo and its releases (GitHub). `REPO` is the kernel's (packages/kernel
 * src/data/forge.ts, imported by path: apps/site/Dockerfile copies it); the helpers are the
 * kernel's forge functions (crates/ensydo-kernel forge.rs) again, in TS, since the site builds
 * without the kernel's WASM.
 */
import { REPO } from '../../../packages/kernel/src/data/forge.ts';

export { REPO };

/** A file of the release with this tag */
export const releaseFile = (tag: string, name: string, repo = REPO) =>
  `${repo}/releases/download/${tag}/${name}`;

/** A file of the newest release (GitHub's "latest": version releases only) */
export const latestReleaseFile = (name: string, repo = REPO) =>
  `${repo}/releases/latest/download/${name}`;

/** A file or folder on main, to read or (`edit`) to change in GitHub's editor */
export const repoFile = (path: string, { edit = false, repo = REPO } = {}) =>
  `${repo}/${edit ? 'edit' : 'blob'}/main/${path}`;

/**
 * The repo's API base on api.github.com, for its releases (`${base}/releases?per_page=<n>`):
 * `https://github.com/owner/repo` → `https://api.github.com/repos/owner/repo`.
 */
export function repoApi(repo: string | URL): string {
  const path = new URL(repo).pathname.replace(/\/+$/, '').replace(/\.git$/, '');
  return `https://api.github.com/repos${path}`;
}
