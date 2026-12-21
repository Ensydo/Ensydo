import { REPO } from '../data/forge';
export { REPO };
/** A file of the release with this tag */
export declare const releaseFile: (tag: string, name: string, repo?: string) => string;
/** A file of the newest release (GitHub's "latest": version releases only) */
export declare const latestReleaseFile: (name: string, repo?: string) => string;
/** A file or folder on main, to read or (`edit`) to change in GitHub's editor */
export declare const repoFile: (
  path: string,
  {
    edit,
    repo,
  }?: {
    edit?: boolean | undefined;
    repo?: string | undefined;
  },
) => string;
/** Whether a repo's web URL is on GitHub, the only place releases are read from */
export declare const isGithub: (repo: string | URL) => boolean;
/**
 * The repo's API base on api.github.com, for its releases (`${base}/releases?per_page=<n>`):
 * `https://github.com/owner/repo` → `https://api.github.com/repos/owner/repo`.
 */
export declare function repoApi(repo: string | URL): string;
