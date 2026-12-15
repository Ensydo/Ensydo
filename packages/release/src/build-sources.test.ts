import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, normalize } from 'node:path';
import { expect, it } from 'vitest';

/**
 * CI keys the image's build on the newest commit that changed dev/build-sources.sh's files (the
 * build's VERSION, ci.yml `image`): a file the Dockerfile's build stage copies that the list
 * misses would let a change to it take an old build from the cache. And one the list has that the
 * stage doesn't copy rebuilds for nothing. This holds the two to each other: the files the build
 * stage's COPY lines take (their `--exclude`s as Docker reads them: relative to the source, a
 * matching folder with everything in it) are the files git sees under the list's pathspecs.
 */
const root = normalize(join(dirname(new URL(import.meta.url).pathname), '../../..'));
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'safe.directory=*', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\n')
    .filter((f) => f);
/** Tracked files under `specs`; without `.git` (a copied tree), those `.gitignore` leaves. */
function files(specs: string[]): string[] {
  if (existsSync(join(root, '.git'))) return git('ls-files', '--', ...specs);
  const dir = mkdtempSync(join(tmpdir(), 'build-sources-git-'));
  try {
    const at = [`--git-dir=${dir}`, `--work-tree=${root}`];
    git(...at, 'init', '-q');
    return git(...at, 'ls-files', '--others', '--exclude-standard', '--', ...specs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sources = [
  ...read('dev/build-sources.sh')
    .match(/^BUILD_SOURCES=\(([^)]*)\)/m)![1]!
    .matchAll(/'[^']*'|\S+/g),
].map(([s]) => s.replace(/^'|'$/g, ''));

/** The build stage's (`AS build`) COPY lines, up to `pnpm build`. */
const stage = read('Dockerfile')
  .split(/^FROM /m)
  .find((s) => /^\S+ AS build$/m.test(s))!
  .split(/^RUN .*pnpm (--filter \S+ )?build$/m)[0]!;
const copies = [...stage.matchAll(/^COPY (.+)$/gm)].map(([, line]) => {
  const words = line!.split(/\s+/);
  const excludes = words.filter((w) => w.startsWith('--exclude=')).map((w) => w.slice(10));
  const paths = words.filter((w) => !w.startsWith('--'));
  return { from: paths.slice(0, -1), excludes };
});

function copied(): string[] {
  const all = files(['.']);
  return all.filter((f) =>
    copies.some(({ from, excludes }) =>
      from.some((src) => {
        if (src === '.') return true;
        if (f !== src && !f.startsWith(`${src.replace(/\/$/, '')}/`)) return false;
        const parts = f.slice(src.length).replace(/^\//, '').split('/');
        // Docker leaves out a match and, for a folder, everything in it.
        return !excludes.some((x) =>
          parts.some((_, i) => matchesGlob(parts.slice(0, i + 1).join('/'), x)),
        );
      }),
    ),
  );
}

it('the build stage copies only some of the repo', () => {
  expect(copies.length).toBeGreaterThan(0);
  expect(copies.flatMap((c) => c.from)).not.toContain('.');
});

it("the build stage copies exactly dev/build-sources.sh's files", () => {
  expect(copied().sort()).toEqual(files(sources).sort());
});
