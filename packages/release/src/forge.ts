/**
 * Where the repo lives: its forge (a Gitea/Forgejo server), the repo's API and its image registry.
 * Nothing here names a host: CI gives it (`GITHUB_SERVER_URL`, `GITHUB_REPOSITORY`), elsewhere
 * it's read from the checkout's `origin` remote. `ENSYDO_FORGE` (the repo's web URL) wins over both.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Forge {
  /** https://host (no trailing slash) */
  server: string;
  /** host[:port], as in an image name */
  host: string;
  /** owner/repo */
  repo: string;
  /** The repo's web page */
  web: string;
  /** The repo's API root (Gitea's /api/v1/repos/owner/repo) */
  api: string;
  /** The server image's name in the forge's registry (lower case, as registries want it) */
  image: string;
}

/**
 * A forge from a repo's web or clone URL (`https://host/owner/repo(.git)`, credentials dropped;
 * ssh clone URLs, `ssh://git@host:2222/o/r` or `git@host:o/r`, map to `https://host`).
 */
export function forgeOf(url: string): Forge {
  let raw = url.trim();
  const scp = /^[\w.-]+@([^:/]+):(?!\/)(.+)$/.exec(raw);
  if (scp) raw = `https://${scp[1]}/${scp[2]}`;
  else if (/^ssh:\/\//.test(raw)) {
    const s = new URL(raw.replace(/^ssh:/, 'https:'));
    raw = `https://${s.hostname}${s.pathname}`;
  }
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol)) throw new Error(`not a repo URL (set ENSYDO_FORGE): ${raw}`);
  const repo = u.pathname
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/, '')
    .split('/')
    .slice(-2)
    .join('/');
  if (!/^[^/]+\/[^/]+$/.test(repo)) throw new Error(`not a repo URL: ${u.origin}${u.pathname}`);
  const server = u.origin;
  return {
    server,
    host: u.host,
    repo,
    web: `${server}/${repo}`,
    api: `${server}/api/v1/repos/${repo}`,
    image: `${u.host}/${repo}`.toLowerCase(),
  };
}

const originOf = (dir: string) =>
  execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/**
 * The repo's URL from the environment, else the `origin` remote of the checkout this file is in,
 * else of `DIR` (the checkout ensydo-ship works on, when it runs from a copy of these files).
 */
export function forgeUrl(
  env: NodeJS.ProcessEnv = process.env,
  origin: () => string = () => {
    try {
      return originOf(new URL('.', import.meta.url).pathname);
    } catch (e) {
      if (env.DIR) return originOf(env.DIR);
      throw new Error(`can't tell the forge (no git checkout here): set ENSYDO_FORGE`, {
        cause: e,
      });
    }
  },
): string {
  if (env.ENSYDO_FORGE) return env.ENSYDO_FORGE;
  if (env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY)
    return `${env.GITHUB_SERVER_URL.replace(/\/+$/, '')}/${env.GITHUB_REPOSITORY}`;
  return origin();
}

let cached: Forge | undefined;
/** This repo's forge (see the top of the file). */
export const forge = (): Forge => (cached ??= forgeOf(forgeUrl()));

/** The token of the `tea` login for the forge's server, from tea's config. */
export function teaTokenFor(
  server: string,
  config = () => readFileSync(join(homedir(), '.config/tea/config.yml'), 'utf8'),
): string {
  const esc = server.replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const m = new RegExp(`url: ${esc}/?\\s+token: (\\S+)`).exec(config());
  if (!m) throw new Error(`no tea login for ${server}`);
  return m[1]!;
}

/** The forge's token: `TOKEN`, else the `tea` login's. */
export const forgeToken = (env: NodeJS.ProcessEnv = process.env) =>
  env.TOKEN ?? teaTokenFor(forge().server);
