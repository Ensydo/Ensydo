/**
 * Which of main's caches pull requests read are missing (A0PReBJ8): main's push skips its checks
 * when the merge queue already passed its commit (same-tree.ts), and ci.yml's `warm` writes only
 * the caches this names. Pull requests and merge groups read main's caches but write their own,
 * which nothing reads again, so these must come from main.
 *
 * KEYS lists `<name> <key>` per line, the exact keys the jobs save under on main: the pnpm stores
 * (`pnpm-<lockfile hash>`, `pnpm-site-<…>`), and for the build caches (buildx's, whose entries are
 * keyed by layer) a marker `warm` saves once it built what pull requests would otherwise rebuild.
 * Writes `<name>=true` (missing: warm it) or `false` to $GITHUB_OUTPUT. On an error every name is
 * `true`: a needless warm-up beats cold pull requests.
 */
import { appendFileSync } from 'node:fs';
import { rest, type Fetch } from './github-api.ts';

/** The keys of `keys` that main has no cache entry for. */
export async function missing(
  f: Fetch,
  token: string,
  repo: string,
  keys: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const key of keys) {
    // `key` is a prefix match: look for the exact one among them.
    const { actions_caches: found } = await rest<{ actions_caches: { key: string }[] }>(
      f,
      token,
      'GET',
      `/repos/${repo}/actions/caches?ref=refs/heads/main&key=${encodeURIComponent(key)}&per_page=100`,
    );
    if (!found.some((c) => c.key === key)) out.add(key);
  }
  return out;
}

/** `name key` lines. */
export function parseKeys(text: string): [string, string][] {
  return text
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1]);
}

/** cli.ts `cache-missing`: never fails the job. */
export async function main(
  env: NodeJS.ProcessEnv = process.env,
  f: Fetch = fetch,
): Promise<number> {
  const pairs = parseKeys(env.KEYS ?? '');
  let gone: Set<string>;
  try {
    gone = await missing(
      f,
      env.GH_TOKEN ?? '',
      env.GITHUB_REPOSITORY ?? '',
      pairs.map(([, k]) => k),
    );
  } catch (err) {
    console.log(`::warning::can't read main's caches (${String(err)}): warming all of them`);
    gone = new Set(pairs.map(([, k]) => k));
  }
  const lines = pairs.map(([name, key]) => `${name}=${gone.has(key)}`);
  for (const [name, key] of pairs)
    console.log(`${name}: ${gone.has(key) ? 'missing, warming' : 'cached'} (${key})`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines.map((l) => `${l}\n`).join(''));
  return 0;
}
