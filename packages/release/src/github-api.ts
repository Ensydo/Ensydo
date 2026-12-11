/**
 * GitHub for dev/pr (docs/landing.md, "Pull requests"; Bdu39ZYJ): the Ensydo Bot App's token, its
 * REST and GraphQL calls, and git's auth for a push. No `gh` CLI: not every machine has one, and
 * plain fetch keeps the calls testable (every function takes the fetch it uses).
 *
 * The token, first that's there: `ENSYDO_GH_TOKEN` (a token pasted by hand); an
 * `ensydo-gh-token` helper on PATH; the App's key itself
 * (`ENSYDO_GH_APP_KEY` or the one `*.pem` in ~/.config/github/ensydo-bot/, App ID from
 * `ENSYDO_GH_APP_ID`, that folder's `app-id` file or the Ensydo Bot's), traded for an
 * installation token of the repo (an hour long: callers mint again before it runs out); last,
 * `GH_TOKEN` in CI only (elsewhere it may be someone's own account).
 */
import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const API = 'https://api.github.com';
/** The Ensydo Bot App (org Ensydo). App IDs are public. */
export const BOT_APP_ID = '6138211';

export type Fetch = typeof fetch;

export interface Repo {
  owner: string;
  name: string;
}

export const repoSlug = (r: Repo) => `${r.owner}/${r.name}`;

/**
 * The GitHub repo of a remote URL (`https://github.com/o/r(.git)`, `git@github.com:o/r.git`,
 * `ssh://git@github.com/o/r`), or null when it's another host.
 */
export function githubRepoOf(url: string): Repo | null {
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  return m ? { owner: m[1]!, name: m[2]! } : null;
}

/** `owner/name` from --repo. */
export function parseRepo(slug: string): Repo {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(slug.trim());
  if (!m) throw new Error(`not a GitHub repo (owner/name): ${slug}`);
  return { owner: m[1]!, name: m[2]! };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The App's JWT (RS256, 9 min, iat 60 s back for clock drift), as GitHub wants it. */
export function appJwt(appId: string, pem: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60;
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat, exp: iat + 600, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(pem);
  return `${head}.${body}.${b64url(sig)}`;
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** One REST call; the parsed JSON (null for 204). Throws GitHubError on a non-2xx. */
export async function rest<T = unknown>(
  f: Fetch,
  token: string,
  method: string,
  path: string,
  body?: unknown,
  auth = 'Bearer',
): Promise<T> {
  const res = await f(`${API}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `${auth} ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'ensydo-dev-pr',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text) as { message?: string; errors?: { message?: string }[] };
      msg = [j.message, ...(j.errors ?? []).map((e) => e.message)].filter(Boolean).join('; ');
    } catch {
      /* not JSON */
    }
    throw new GitHubError(res.status, `${method} ${path}: ${res.status} ${msg}`.trim());
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** One GraphQL call; its `data`. Throws on `errors` (their messages joined). */
export async function graphql<T = unknown>(
  f: Fetch,
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const r = await rest<{ data?: T; errors?: { message: string }[] }>(f, token, 'POST', '/graphql', {
    query,
    variables,
  });
  if (r.errors?.length)
    throw new GitHubError(200, `GraphQL: ${r.errors.map((e) => e.message).join('; ')}`);
  return r.data as T;
}

export interface TokenSources {
  env: NodeJS.ProcessEnv;
  /** `ensydo-gh-token`'s output, or null when there's none */
  helper: () => string | null;
  /** The App key's folder */
  keyDir: string;
}

export const defaultSources = (env: NodeJS.ProcessEnv = process.env): TokenSources => ({
  env,
  helper: () => {
    try {
      return (
        execFileSync('ensydo-gh-token', [], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() || null
      );
    } catch {
      return null;
    }
  },
  keyDir: join(homedir(), '.config/github/ensydo-bot'),
});

/** The App key (path, App ID) the sources name, or null. */
export function appKey(s: TokenSources): { pem: string; appId: string } | null {
  let path = s.env.ENSYDO_GH_APP_KEY || '';
  if (!path && existsSync(s.keyDir)) {
    const pems = readdirSync(s.keyDir).filter((f) => f.endsWith('.pem'));
    if (pems.length > 1)
      throw new Error(`${s.keyDir} has ${pems.length} .pem files: set ENSYDO_GH_APP_KEY`);
    if (pems[0]) path = join(s.keyDir, pems[0]);
  }
  if (!path) return null;
  const idFile = join(s.keyDir, 'app-id');
  const appId =
    s.env.ENSYDO_GH_APP_ID ||
    (existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : '') ||
    BOT_APP_ID;
  return { pem: readFileSync(path, 'utf8'), appId };
}

export const NO_TOKEN =
  'no GitHub token: put the Ensydo Bot App key in ~/.config/github/ensydo-bot/ (or set ENSYDO_GH_TOKEN; docs/landing.md, "Pull requests")';

export interface Token {
  value: string;
  /** Where it came from (for the log; never the token itself) */
  source: string;
  /** When to mint a new one (ms), or null: it doesn't run out while we run */
  expiresAt: number | null;
}

/** A helper's token is an installation token too: treat it as good for 50 min. */
const HELPER_LIFE = 50 * 60_000;

/** A token that can push to and open PRs on `repo` (see the header for the order). */
export async function token(
  f: Fetch,
  repo: Repo,
  s = defaultSources(),
  now = Date.now(),
): Promise<Token> {
  if (s.env.ENSYDO_GH_TOKEN)
    return { value: s.env.ENSYDO_GH_TOKEN, source: 'ENSYDO_GH_TOKEN', expiresAt: null };
  const helped = s.helper();
  if (helped) return { value: helped, source: 'ensydo-gh-token', expiresAt: now + HELPER_LIFE };
  const key = appKey(s);
  if (!key) {
    if (s.env.GH_TOKEN && s.env.CI)
      return { value: s.env.GH_TOKEN, source: 'GH_TOKEN (CI)', expiresAt: null };
    throw new Error(NO_TOKEN);
  }
  const jwt = appJwt(key.appId, key.pem);
  const inst = await rest<{ id: number }>(
    f,
    jwt,
    'GET',
    `/repos/${repoSlug(repo)}/installation`,
  ).catch((e: Error) => {
    throw new Error(`the App (${key.appId}) isn't installed on ${repoSlug(repo)}: ${e.message}`);
  });
  const t = await rest<{ token: string; expires_at: string }>(
    f,
    jwt,
    'POST',
    `/app/installations/${inst.id}/access_tokens`,
  );
  return {
    value: t.token,
    source: `the App key (App ${key.appId})`,
    expiresAt: Date.parse(t.expires_at) || now + HELPER_LIFE,
  };
}

/**
 * git's auth for github.com as environment variables (GIT_CONFIG_*), so the token never shows in
 * a command line or a remote's URL. Adds to the config entries already in `env`.
 */
export function gitAuthEnv(tok: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const n = Number(env.GIT_CONFIG_COUNT || 0);
  const basic = Buffer.from(`x-access-token:${tok}`).toString('base64');
  return {
    ...env,
    GIT_CONFIG_COUNT: String(n + 1),
    [`GIT_CONFIG_KEY_${n}`]: 'http.https://github.com/.extraheader',
    [`GIT_CONFIG_VALUE_${n}`]: `AUTHORIZATION: basic ${basic}`,
    GIT_TERMINAL_PROMPT: '0',
  };
}
