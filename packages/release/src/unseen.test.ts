import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNSEEN } from './steps.ts';

/**
 * UNSEEN is a hand-written list: a path on it that a check does use would let a change to it carry
 * an old pass (steps.ts `carry`). This reads every file a check sees and fails when one of them
 * imports (or reads, by `new URL(…, import.meta.url)` or `import.meta.glob`) a file that check
 * can't see. Type-only imports don't count: they're gone at runtime (web imports the server's types).
 * What it can't follow (a path built at runtime, a file a Dockerfile copies) is caught by the
 * daily real run (CARRY_MAX_AGE_MS).
 */
const root = normalize(join(dirname(new URL(import.meta.url).pathname), '../../..'));
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'safe.directory=*', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\n')
    .filter((f) => f);
/**
 * The files `.gitignore` leaves, through a throwaway git dir over the tree: for a copy of the repo
 * without `.git` (dev-check's `unit` runs in the e2e image, `.dockerignore` drops it). In that
 * fresh copy it's the tracked files.
 */
function unignored(): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'unseen-git-'));
  try {
    const at = [`--git-dir=${dir}`, `--work-tree=${root}`];
    git(...at, 'init', '-q');
    return git(...at, 'ls-files', '--others', '--exclude-standard');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const checkout = existsSync(join(root, '.git'));
const files = checkout ? git('ls-files') : unignored();
const tracked = new Set(files);
const code = files.filter((f) => /\.(ts|mts|js|mjs|svelte)$/.test(f));

/** Workspace packages by name (`@ensydo/core` → packages/core). */
const packages = new Map(
  files
    .filter((f) => /^(apps|packages)\/[^/]+\/package\.json$/.test(f))
    .map((f) => [JSON.parse(readFileSync(join(root, f), 'utf8')).name as string, dirname(f)]),
);

const IMPORT =
  /(?:^|[\s;])(import|export)\s+(type\s+)?(?:([\w*{}\s,$]+?)\s+from\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const URL_OF = /new URL\(\s*['"`]([^'"`$]+)['"`]?[^)]*import\.meta\.url/g;
const GLOB = /import\.meta\.glob(?:<[^>]*>)?\(\s*(?:\[\s*)?['"]([^'"]+)['"]/g;

/** The repo paths an import specifier in `from` can mean (none for an outside package). */
function targets(from: string, spec: string): string[] {
  const s = spec.split('?')[0]!.replace(/\*.*$/, '');
  let base: string | null = null;
  if (s.startsWith('.')) base = normalize(join(dirname(from), s));
  else if (s.startsWith('#lib/') && from.startsWith('apps/web/'))
    base = `apps/web/src/lib/${s.slice(5)}`;
  else {
    const name = /^@todo\/[^/]+/.exec(s)?.[0];
    const dir = name && packages.get(name);
    if (dir) base = `${dir}/${s.slice(name.length + 1) || 'package.json'}`;
  }
  if (base === null) return [];
  const exts = ['', '.ts', '.js', '.svelte', '.svelte.ts', '/index.ts', '/index.js'];
  const found = exts.map((e) => base + e).filter((p) => tracked.has(p));
  // A folder (a glob's prefix, a package's subpath export): any file in it stands for it.
  return found.length ? found : [`${base.replace(/\/$/, '')}/x.ts`];
}

/** Every runtime dependency of `file`, as repo paths. */
function dependencies(file: string): { spec: string; path: string }[] {
  const text = readFileSync(join(root, file), 'utf8');
  const specs: string[] = [];
  for (const m of text.matchAll(IMPORT)) {
    const [, , typeOnly, names, spec] = m;
    if (typeOnly) continue;
    // `import { type A, type B } from …` is type-only too.
    if (names && /^\{[\s,]*(type\s+[\w$]+(\s+as\s+[\w$]+)?[\s,]*)+\}$/.test(names.trim())) continue;
    specs.push(spec!);
  }
  for (const re of [DYNAMIC, URL_OF, GLOB]) for (const m of text.matchAll(re)) specs.push(m[1]!);
  return specs.flatMap((spec) => targets(file, spec).map((path) => ({ spec, path })));
}

const sees = (check: string, path: string) => !UNSEEN[check]!.some((re) => re.test(path));

/**
 * The lab list Settings › Developer links to (steps.ts LABS): the app imports it, yet no check
 * sees it, so it must stay plain data (its only import `$app/paths`, for the links).
 */
const LAB_LIST = 'apps/web/src/lib/dev-labs.ts';

/** Where the browser checks' specs live: a `/dev/<lab>` they name is a lab they may open. */
const SPEC_PLACES = /^apps\/web\/(e2e[^/]*\/|playwright[^/]*\.ts$)/;

describe('UNSEEN', () => {
  it('reads the repo (the scan below has something to check)', () => {
    expect(code.length).toBeGreaterThan(500);
    expect(packages.get('@ensydo/core')).toBe('packages/core');
    // The parsing itself: what the scan must find, and what it must leave.
    const deps = dependencies('apps/web/e2e/agents.spec.ts').map((d) => d.path);
    expect(deps.some((p) => p.startsWith('apps/cli/src/'))).toBe(true);
  });

  // Untracked files may come on top locally; a tracked one it misses (a .gitignore pattern over a
  // committed file) would drop out of the scan where there's no .git.
  it.runIf(checkout)('finds every tracked code file without .git too', () => {
    const found = new Set(unignored());
    expect(code.filter((f) => !found.has(f))).toEqual([]);
  });

  for (const check of Object.keys(UNSEEN))
    it(`${check}: nothing it sees depends on a path it can't see`, () => {
      const bad: string[] = [];
      for (const file of code.filter((f) => sees(check, f)))
        for (const { spec, path } of dependencies(file))
          if (!sees(check, path) && path !== LAB_LIST)
            bad.push(`${file} imports '${spec}' (${path})`);
      expect(bad, `add these to what ${check} sees (steps.ts UNSEEN) or drop the import`).toEqual(
        [],
      );
    });

  it('the lab list is plain data (the app imports it, no check sees it)', () => {
    const text = readFileSync(join(root, LAB_LIST), 'utf8');
    const specs = [...text.matchAll(IMPORT), ...text.matchAll(DYNAMIC)].map((m) => m.at(-1));
    expect(specs).toEqual(['$app/paths']);
    expect(
      [...text.matchAll(/^export\s+(?:const|let|function|class)\s+(\w+)/gm)].map((m) => m[1]),
    ).toEqual(['devLabs']);
    expect(text).not.toMatch(/\bimport\.meta\b|\bnew URL\(/);
  });

  // A lab is unseen only while no spec opens it: specs reach labs by URL, not by import.
  it('every /dev lab a spec opens is seen by every check', () => {
    const labs = new Set(
      files
        .filter((f) => SPEC_PLACES.test(f))
        .flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/\/dev\/([\w-]+)/g)])
        .map((m) => `apps/web/src/routes/dev/${m[1]}/+page.svelte`)
        .filter((p) => tracked.has(p)),
    );
    expect(labs.size).toBeGreaterThan(0);
    const bad = [...labs].flatMap((p) =>
      Object.keys(UNSEEN)
        .filter((check) => !sees(check, p))
        .map((check) => `${check} can't see ${p}`),
    );
    expect(bad, 'a spec opens these labs: keep them out of steps.ts LABS').toEqual([]);
  });

  it('a lab no spec opens, and the lab list, are unseen; what the app uses of labs is seen', () => {
    for (const check of ['e2e', 'visual', 'motion']) {
      expect(sees(check, 'apps/web/src/routes/dev/list-look/+page.svelte'), check).toBe(false);
      expect(sees(check, 'apps/web/src/routes/dev/new-lab/Part.svelte'), check).toBe(false);
      expect(sees(check, LAB_LIST), check).toBe(false);
      // /dev/row-wrap, which a motion spec opens, stands on it.
      expect(sees(check, 'apps/web/src/lib/components/dev/LabStage.svelte'), check).toBe(true);
      expect(sees(check, 'apps/web/src/routes/dev/motion/+page.svelte'), check).toBe(true);
      expect(sees(check, 'apps/web/src/routes/dev/diagram/DiagramBlock.svelte'), check).toBe(true);
      // +layout.svelte loads it over the real app.
      expect(sees(check, 'apps/web/src/lib/components/dev/ListLookTuner.svelte'), check).toBe(true);
      expect(sees(check, 'apps/web/src/routes/+layout.svelte'), check).toBe(true);
    }
  });
});
