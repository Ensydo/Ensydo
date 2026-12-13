#!/usr/bin/env node
/**
 * dev/affected-specs [options]: the e2e spec files a branch's diff can break (src/affected.ts has
 * the rules), on its last line as `e2e:<spec>,…` (`e2e`: the whole suite). A pull request's CI
 * runs the same selection (pr-gates.ts).
 *
 *   --base <rev>   the diff's base (default: the merge-base of --head and origin/main)
 *   --head <rev>   (default HEAD; committed changes only)
 *   --map <file>   a coverage map (.json.gz) instead of the published one
 *   --why          each spec with its reasons
 *   --json         {all, specs: {spec: [why]}, map, base, head} on stdout
 *   --stats <n>    the selection for each of origin/main's last <n> commits against its parent
 *   --recall <n>   the recall check (iycdHf3G): of origin/main's last <n> commits, those changing
 *                  app code together with an existing spec; the selection for the code part alone
 *                  must pick each spec that the rules before the map's elements picked. Lists what
 *                  it loses; exit 1 with any
 *   --old          without the map's elements (the rules before iycdHf3G)
 *
 * The map is the newest `e2e-coverage-map` artifact of a nightly ci.yml run on main,
 * fetched with the GitHub CLI (`gh`, logged in) and cached in ~/.cache/affected-specs. Without
 * one, app changes run the whole suite.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import {
  backward,
  cachedMap,
  checkArg,
  MAP_ASSET,
  parseDiff,
  readMap,
  select,
  SPEC,
  summary,
  type CoverageMap,
  type FileChange,
  type Repo,
  type Selection,
} from './affected.ts';
import { Git } from './git.ts';

const gh = (...args: string[]) =>
  execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** The nightly's map (ci.yml `coverage-map`), or null when there's none (yet). */
export async function publishedMap(): Promise<CoverageMap | null> {
  // The artifact's runs rather than ci.yml's scheduled ones: a night can also be dispatched on
  // main (a fallback from outside when GitHub's cron drops it, hBz906fJ).
  const runs = gh(
    'api',
    'repos/{owner}/{repo}/actions/artifacts?name=e2e-coverage-map&per_page=30',
    '--jq',
    // As dev/ci-main-artifact.sh: a fork's pull request from a branch it calls main doesn't count.
    `[.artifacts[]
      | select((.expired | not) and .workflow_run.head_branch == "main"
          and .workflow_run.head_repository_id == .workflow_run.repository_id)]
    | sort_by(.created_at) | reverse | .[].workflow_run.id`,
  )
    .split('\n')
    .filter(Boolean)
    .map(Number);
  for (const id of runs) {
    try {
      return await cachedMap(id, async () => {
        const dir = mkdtempSync(join(tmpdir(), 'affected-specs-'));
        try {
          gh('run', 'download', String(id), '-n', 'e2e-coverage-map', '-D', dir);
          return readFileSync(join(dir, MAP_ASSET));
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      });
    } catch {
      // no map in that run (its coverage job failed): an older one
    }
  }
  return null;
}

const DIFF = [
  'diff',
  '-U0',
  '-M',
  '--no-color',
  '--no-ext-diff',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

/** What a CSS change can reach: the web app's sources and stylesheets, the bundled packages. */
const SOURCES =
  /^(apps\/web\/src\/.*\.(svelte|ts|js|css)|apps\/web\/src\/app\.html|packages\/(core|client)\/src\/.*\.ts)$/;

/** Files at a revision, read in one `git cat-file --batch`. */
export function readAll(git: Git, rev: string, paths: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const buf = execFileSync('git', ['-c', 'safe.directory=*', 'cat-file', '--batch'], {
    cwd: git.dir,
    input: paths.map((p) => `${rev}:${p}`).join('\n') + '\n',
    maxBuffer: 512 << 20,
  });
  let at = 0;
  for (const path of paths) {
    const nl = buf.indexOf(10, at);
    const header = buf.subarray(at, nl).toString('utf8');
    at = nl + 1;
    const m = / blob (\d+)$/.exec(header);
    if (!m) continue; // missing
    const size = Number(m[1]);
    out.set(path, buf.subarray(at, at + size).toString('utf8'));
    at += size + 1;
  }
  return out;
}

/** The repo at a base and a head, read through git (cached), with the map's line moves. */
export function gitRepo(git: Git, base: string, head: string, map: CoverageMap | null): Repo {
  const cache = new Map<string, string | null>();
  const read = (side: 'base' | 'head', path: string) => {
    const rev = side === 'base' ? base : head;
    const key = `${rev}:${path}`;
    if (!cache.has(key)) {
      try {
        cache.set(key, git.run('show', key));
      } catch {
        cache.set(key, null);
      }
    }
    return cache.get(key)!;
  };
  const messages = (rev: string) => {
    try {
      return JSON.parse(git.run('show', `${rev}:apps/web/messages/en.json`)) as Record<
        string,
        unknown
      >;
    } catch {
      return {};
    }
  };
  // base → map's commit: per base path, its path there and the hunks between.
  let moves: Map<string, FileChange> | null = null;
  let atMap: Set<string> | null = null;
  const toMap: Repo['toMap'] = (path) => {
    if (!map) return undefined;
    if (!moves) {
      if (!git.commit(map.commit)) git.run('fetch', '-q', 'origin', map.commit);
      const diff =
        map.commit === base
          ? []
          : parseDiff(git.run(...DIFF, map.commit, base, '--', 'apps', 'packages'));
      moves = new Map(diff.filter((c) => c.status !== 'D').map((c) => [c.path, c]));
      atMap = new Set(
        git.run('ls-tree', '-r', '--name-only', map.commit, '--', 'apps', 'packages').split('\n'),
      );
    }
    const c = moves.get(path);
    if (c?.status === 'A') return undefined;
    if (!c && !atMap!.has(path)) return undefined;
    const hunks = c?.hunks ?? [];
    return Object.assign((line: number) => backward(hunks, line), { path: c?.oldPath || path });
  };
  /** The files importing `path` at head (where a new file's importers are). */
  const importers = (path: string) => {
    const file = posix.basename(path).replace(/\.(svelte\.ts|ts|js|svelte)$/, '');
    // An index is imported by its folder's name.
    const stem = file === 'index' ? `${posix.basename(posix.dirname(path))}(/index)?` : file;
    let out: string;
    try {
      out = git.run(
        'grep',
        '-lE',
        `['"][^'"]*/${stem}(\\.svelte)?(\\.(ts|js))?['"]`, // './x.svelte.js' too
        head,
        '--',
        'apps/web/src',
        'packages',
      );
    } catch {
      return []; // no match
    }
    return out
      .split('\n')
      .map((l) => l.replace(`${head}:`, ''))
      .filter((f) => f && f !== path);
  };
  let sources: Map<string, { base: string | null; head: string | null }> | null = null;
  const readSources = () => {
    if (sources) return sources;
    const side = (rev: string) => {
      const paths = git
        .run('ls-tree', '-r', '--name-only', rev, '--', 'apps/web/src', 'packages')
        .split('\n')
        .filter((f) => SOURCES.test(f) && !/\.test\.ts$|\/test-fixtures?\//.test(f));
      return readAll(git, rev, paths);
    };
    const b = side(base);
    const h = side(head);
    sources = new Map();
    for (const p of new Set([...b.keys(), ...h.keys()]))
      sources.set(p, { base: b.get(p) ?? null, head: h.get(p) ?? null });
    return sources;
  };
  const e2eFiles = git
    .run('ls-tree', '-r', '--name-only', head, '--', 'apps/web/e2e')
    .split('\n')
    .filter((f) => /\.ts$/.test(f));
  const serverFiles = git
    .run('ls-tree', '-r', '--name-only', head, '--', 'apps/server/src')
    .split('\n')
    .filter((f) => f.endsWith('.ts'));
  return {
    read,
    e2eFiles,
    messages: { base: messages(base), head: messages(head) },
    toMap,
    importers,
    serverFiles,
    sources: readSources,
  };
}

const E2E = /^apps\/web\/e2e\//;
const APP =
  /^(apps\/web\/src|apps\/web\/messages|packages\/(core|client)\/src|apps\/server\/src)\//;

/**
 * The recall check for one commit (iycdHf3G): when it changes app code and existing specs
 * together, the specs it changed (the ones the change would have broken, or the ones written for
 * it) against the selection for its diff without the e2e files. Null for other commits.
 */
export function recallOf(
  git: Git,
  commit: string,
  map: CoverageMap | null,
): { specs: string[]; missed: string[]; picked: number; all: boolean } | null {
  const changes = parseDiff(git.run(...DIFF, `${commit}^`, commit));
  const specs = changes.filter((c) => c.status === 'M' && SPEC.test(c.path)).map((c) => c.path);
  const code = changes.filter(
    (c) => !E2E.test(c.path) && !E2E.test(c.oldPath) && (APP.test(c.path) || APP.test(c.oldPath)),
  );
  if (!specs.length || !code.length) return null;
  const sel = select(
    changes.filter((c) => !E2E.test(c.path) && !E2E.test(c.oldPath)),
    gitRepo(git, `${commit}^`, commit, map),
    map,
  );
  const all = sel.all.length > 0;
  return {
    specs,
    missed: all ? [] : specs.filter((s) => !sel.specs.has(s)),
    picked: sel.specs.size,
    all,
  };
}

/** The selection for base..head. */
export function affected(git: Git, base: string, head: string, map: CoverageMap | null): Selection {
  const changes = parseDiff(git.run(...DIFF, base, head));
  return select(changes, gitRepo(git, base, head, map), map);
}

export async function main(argv: string[]): Promise<number> {
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(
      readFileSync(new URL(import.meta.url), 'utf8')
        .split('*/')[0]!
        .replace(/^#!.*\n\/\*\*\n/, '')
        .replace(/^ \* ?/gm, ''),
    );
    return 0;
  }
  const git = new Git();
  const file = opt('--map');
  const map = file
    ? readMap(readFileSync(file))
    : await publishedMap().catch((e: unknown) => {
        console.error(`no coverage map: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      });
  const specsAt = (rev: string) =>
    git
      .run('ls-tree', '-r', '--name-only', rev, '--', 'apps/web/e2e')
      .split('\n')
      .filter((f) => SPEC.test(f)).length;
  if (map && argv.includes('--old')) for (const f of Object.values(map.files)) delete f.els;
  if (map && Date.now() - Date.parse(map.built) > 2 * 86400_000)
    console.error(
      `affected-specs: the coverage map is from ${map.built.slice(0, 10)}, more than 2 days old (the nightly ci.yml run made none since): files written since select broadly`,
    );
  const rec = opt('--recall');
  if (rec) {
    const commits = git
      .run('rev-list', '--first-parent', `--max-count=${rec}`, 'origin/main')
      .split('\n')
      .filter(Boolean);
    // The same map without its elements: the rules before iycdHf3G, to compare with.
    const before: CoverageMap | null = map && {
      ...map,
      files: Object.fromEntries(Object.entries(map.files).map(([k, { els: _, ...f }]) => [k, f])),
    };
    let cases = 0;
    let specs = 0;
    let missedBefore = 0;
    const missed: string[] = [];
    for (const c of commits) {
      const r = recallOf(git, c, map);
      if (!r) continue;
      const old = recallOf(git, c, before)!;
      cases++;
      specs += r.specs.length;
      missedBefore += old.missed.length;
      // What the rules before picked and these don't: the regressions.
      const lost = r.missed.filter((m) => !old.missed.includes(m));
      for (const m of lost) missed.push(`${c.slice(0, 8)} ${m.replace(/^apps\/web\//, '')}`);
      console.log(
        `${c.slice(0, 8)} ${r.all ? 'all' : String(r.picked).padStart(3)} (before ${old.all ? 'all' : old.picked})  ${lost.length ? `LOST ${lost.map((m) => posix.basename(m)).join(', ')}` : `picks ${r.specs.length - r.missed.length} of its ${r.specs.length}`}  ${git.run('log', '-1', '--format=%s', c).slice(0, 60)}`,
      );
    }
    console.log(
      `recall: ${cases} commits changed app code with ${specs} existing specs; the rules before missed ${missedBefore} of them (changed for another reason: wording, flakes), these miss ${missedBefore + missed.length}: ${missed.length} more${missed.length ? `:\n  ${missed.join('\n  ')}` : ''}`,
    );
    return missed.length ? 1 : 0;
  }
  const stats = opt('--stats');
  if (stats) {
    const commits = git
      .run('rev-list', '--first-parent', `--max-count=${stats}`, 'origin/main')
      .split('\n');
    const counts: number[] = [];
    let all = 0;
    const why = new Map<string, number>();
    for (const c of commits) {
      const sel = affected(git, `${c}^`, c, map);
      const total = specsAt(c);
      if (sel.all.length) {
        all++;
        counts.push(total);
        const w = sel.all[0]!.replace(/:.*/, '');
        why.set(w, (why.get(w) ?? 0) + 1);
      } else counts.push(sel.specs.size);
      console.log(
        `${c.slice(0, 8)} ${String(sel.all.length ? 'all' : sel.specs.size).padStart(4)}  ${git.run('log', '-1', '--format=%s', c).slice(0, 90)}`,
      );
    }
    const sorted = [...counts].sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
    const none = counts.filter((n) => n === 0).length;
    console.log(
      `${commits.length} commits: median ${q(0.5)} specs, p75 ${q(0.75)}, p90 ${q(0.9)}; none ${none}, the whole suite ${all} (${[...why].map(([w, n]) => `${w} ${n}`).join(', ')})`,
    );
    return 0;
  }
  const head = git.commit(opt('--head') ?? 'HEAD');
  if (!head) {
    console.error('unknown --head');
    return 2;
  }
  const base = git.commit(opt('--base') ?? git.run('merge-base', head, 'origin/main'));
  if (!base) {
    console.error('unknown --base');
    return 2;
  }
  const sel = affected(git, base, head, map);
  const total = specsAt(head);
  if (argv.includes('--json')) {
    console.log(
      JSON.stringify(
        {
          base,
          head,
          map: map && { commit: map.commit, built: map.built },
          all: sel.all,
          specs: Object.fromEntries(sel.specs),
        },
        null,
        1,
      ),
    );
    return 0;
  }
  if (argv.includes('--why')) {
    for (const [s, why] of [...sel.specs].sort(([a], [b]) => a.localeCompare(b)))
      console.log(
        `${s.replace(/^apps\/web\//, '')}: ${why.slice(0, 4).join('; ')}${why.length > 4 ? ` (+${why.length - 4})` : ''}`,
      );
    for (const w of sel.all) console.log(`whole suite: ${w}`);
  }
  console.log(
    `affected-specs ${base.slice(0, 8)}..${head.slice(0, 8)}: ${summary(sel, total)}${map ? ` (map of ${map.commit.slice(0, 8)}, ${map.built.slice(0, 10)})` : ' (no coverage map)'}`,
  );
  console.log(checkArg(sel) || '(no e2e spec)');
  return 0;
}

// exitCode, not exit(): a pipe gets the whole JSON (exit() cut it at 64 KiB).
if (import.meta.main) main(process.argv.slice(2)).then((code) => (process.exitCode = code));
