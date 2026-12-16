import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// T8Da0JOu: CI pulls every third-party image from our copies in ghcr.io/ensydo/mirror, never from
// Docker Hub (which answers shared runners with 429). The references in the tree are the list:
// dev/mirror-images reads them, .github/workflows/mirror.yml copies them.

const root = new URL('../../../', import.meta.url);
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
const read = (f: string) => readFileSync(new URL(f, root), 'utf8');

const MIRROR = 'ghcr.io/ensydo/mirror/';
/** A mirrored reference: the copy's name, a tag, and the digest it was copied at. */
const PINNED = /^ghcr\.io\/ensydo\/mirror\/[a-z0-9._/-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;

/** Where CI's images are named, by the kind of file. */
function references(file: string, text: string): string[] {
  const out: string[] = [];
  const add = (ref: string | undefined) => ref && out.push(ref.replace(/^["']|["']$/g, ''));
  if (/(^|\/)(Dockerfile[^/]*|[^/]+\.Dockerfile)$/.test(file)) {
    for (const [, ref] of text.matchAll(/^# syntax=(\S+)/gm)) add(ref);
    for (const [, ref] of text.matchAll(/^ARG BASE=(\S+)/gm)) add(ref);
    for (const [, ref] of text.matchAll(/^FROM\s+(?:--platform=\S+\s+)?(\S+)/gim)) add(ref);
  }
  if (/\.ya?ml$/.test(file)) {
    for (const [, ref] of text.matchAll(/^\s*(?:-\s+)?image:[ \t]*(\S+)/gm)) add(ref);
    for (const [, ref] of text.matchAll(/driver-opts:\s*image=(\S+)/g)) add(ref);
    // A `docker run` of an image named on its own line (api.yml).
    for (const [, ref] of text.matchAll(/^\s+([a-z0-9.-]+\.[a-z]+\/\S+@sha256:\S+)\s*\\?$/gm))
      add(ref);
  }
  if (file.endsWith('.sh'))
    for (const [, ref] of text.matchAll(/^\s*\w*image=(\S+)/gm)) if (/[/:]/.test(ref!)) add(ref);
  return out;
}

/** An image built here, a stage of the same Dockerfile, or a variable: nothing pulled. */
const local = (ref: string, text: string) =>
  ref.includes('$') ||
  ref === 'scratch' ||
  /^ensydo[\w-]*(:[\w.-]+)?$/.test(ref) ||
  new RegExp(`^FROM\\s.*\\sAS\\s+${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'im').test(
    text,
  );

// compose.example.yaml is the self-hosters' (CI's dev/selfhost-smoke.sh swaps its database image),
// and the Wear OS marketing shots run by hand.
const files = git('ls-files', '.github', '*Dockerfile*', '*compose*.yaml', '*.sh')
  .split('\n')
  .filter(
    (f) => f && f !== 'compose.example.yaml' && !f.startsWith('apps/android/android/wear/dev/'),
  );

describe('the image mirror (T8Da0JOu)', () => {
  it('every image CI pulls is our copy, pinned by digest', () => {
    const wrong: string[] = [];
    let mirrored = 0;
    const pinned: string[] = [];
    for (const f of files) {
      const text = read(f);
      for (const ref of references(f, text)) {
        if (local(ref, text)) continue;
        if (PINNED.test(ref)) {
          mirrored++;
          pinned.push(ref);
        }
        // Our own images (the release's, from this repo) are pulled by name.
        else if (!ref.startsWith('ghcr.io/ensydo/ensydo')) wrong.push(`${f}: ${ref}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(mirrored).toBeGreaterThan(50);
    // dev/mirror-images copies exactly what CI pulls (its root files included).
    expect(execList().map(([ref]) => ref)).toEqual([...new Set(pinned)].sort());
  });

  it('no image from Docker Hub or another registry anywhere CI reads, however it is named', () => {
    // Any image pinned by digest, and the official images by their usual names, in any line
    // (a `docker run`, a variable): only our copies.
    const pinnedElsewhere =
      /(?<![\w./-])((?:[a-z0-9.-]+\/)*[a-z0-9._-]+:[\w.-]+@sha256:[0-9a-f]{64})/g;
    const official =
      /(?<![\w./-])((?:docker\.io\/)?(?:library\/)?(?:alpine|busybox|caddy|debian|fedora|node|nginx|postgres|python|redis|rust|ubuntu):(?:\d+[a-z.-][\w.-]*|latest|alpine|slim|lts))(?![\w.-]*@)/g;
    const wrong: string[] = [];
    for (const f of files) {
      const text = read(f).replace(/^\s*#(?! syntax=).*$/gm, '');
      for (const re of [pinnedElsewhere, official])
        for (const [, ref] of text.matchAll(re))
          if (!ref!.startsWith(MIRROR) && !/^ensydo/.test(ref!)) wrong.push(`${f}: ${ref}`);
    }
    expect(wrong).toEqual([]);
  });

  it('dev/mirror-images lists each copy with its source, Docker Hub’s through mirror.gcr.io', () => {
    const lines = execList();
    expect(lines.length).toBeGreaterThan(10);
    for (const [ref, source] of lines) {
      expect(ref).toMatch(PINNED);
      expect(source).not.toMatch(/^(docker\.io|index\.docker\.io|registry-1\.docker\.io)\//);
      expect(source!.split('@')[1]).toBe(ref!.split('@')[1]);
      const name = ref!.slice(MIRROR.length).split(':')[0]!;
      expect(source!.split('@')[0]).toBe(
        name.startsWith('docker.io/') ? `mirror.gcr.io/${name.slice('docker.io/'.length)}` : name,
      );
    }
    expect(lines.map(([ref]) => ref)).toContainEqual(
      expect.stringMatching(/^ghcr\.io\/ensydo\/mirror\/docker\.io\/moby\/buildkit:/),
    );
  });

  it('the mirror workflow runs on a push to the files the list is read from', () => {
    const script = read('dev/mirror-images');
    const globs = [.../^FILES=\(([^)]*)\)/m.exec(script)![1]!.matchAll(/'([^']+)'/g)].map(
      (m) => m[1]!,
    );
    const workflow = read('.github/workflows/mirror.yml');
    const paths = [
      .../^ {4}paths:\n((?: {6}- .*\n)+)/m.exec(workflow)![1]!.matchAll(/- '([^']+)'/g),
    ].map((m) => m[1]!);
    expect(paths).toEqual([...globs, 'dev/mirror-images']);
  });

  it('Renovate looks the copies up at their source, and opens a pull request once they are copied', () => {
    const renovate = JSON.parse(read('renovate.json')) as {
      prCreation?: string;
      packageRules: { matchPackageNames?: string[]; overridePackageName?: string }[];
    };
    expect(renovate.prCreation).toBe('status-success');
    const rule = renovate.packageRules.find((r) => r.matchPackageNames?.includes(`${MIRROR}**`));
    expect(rule?.overridePackageName).toBe(`{{{replace '${MIRROR}' '' packageName}}}`);
  });
});

function execList(): string[][] {
  return execFileSync('bash', ['dev/mirror-images', 'list'], { cwd: root, encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((l) => l.split(' '));
}
