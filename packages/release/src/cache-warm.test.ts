import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { main, missing, parseKeys } from './cache-warm.ts';
import { fakeFetch } from './fake-fetch.ts';

// A0PReBJ8: main's skipped push writes only the caches main doesn't have yet.

const REPO = 'Ensydo/Ensydo';
const list = (key: string) =>
  `GET /repos/Ensydo/Ensydo/actions/caches?ref=refs/heads/main&key=${encodeURIComponent(key)}&per_page=100`;

describe('main’s caches to warm', () => {
  it('reads `name key` lines', () => {
    expect(parseKeys('pnpm pnpm-abc\n\n  app warm-app-1-2 \nbroken\n')).toEqual([
      ['pnpm', 'pnpm-abc'],
      ['app', 'warm-app-1-2'],
    ]);
  });

  it('a key counts only as itself, not as a prefix of a longer one', async () => {
    const { f } = fakeFetch({
      [list('pnpm-abc')]: [200, { actions_caches: [{ key: 'pnpm-abc' }] }],
      [list('pnpm-site-abc')]: [200, { actions_caches: [{ key: 'pnpm-site-abcdef' }] }],
    });
    expect(await missing(f, 't', REPO, ['pnpm-abc', 'pnpm-site-abc'])).toEqual(
      new Set(['pnpm-site-abc']),
    );
  });

  it('writes each name’s answer; GitHub failing means warm everything, never red', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cache-warm-'));
    const env = (out: string) => ({
      GITHUB_OUTPUT: join(dir, out),
      GITHUB_REPOSITORY: REPO,
      GH_TOKEN: 't',
      KEYS: 'pnpm pnpm-abc\napp warm-app-1',
    });
    const { f } = fakeFetch({
      [list('pnpm-abc')]: [200, { actions_caches: [{ key: 'pnpm-abc' }] }],
      [list('warm-app-1')]: [200, { actions_caches: [] }],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(env('ok'), f)).toBe(0);
    const failing = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    expect(await main(env('broken'), failing)).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toMatch(/::warning::.*offline/);
    log.mockRestore();
    expect(readFileSync(join(dir, 'ok'), 'utf8')).toBe('pnpm=false\napp=true\n');
    expect(readFileSync(join(dir, 'broken'), 'utf8')).toBe('pnpm=true\napp=true\n');
  });
});

describe('ci.yml’s warm keys', () => {
  const workflow = (name: string) =>
    readFileSync(join(import.meta.dirname, '../../../.github/workflows', name), 'utf8');
  const hashArgs = (text: string, before: RegExp) =>
    text.match(new RegExp(`${before.source}\\$\\{\\{ hashFiles\\(([^)]*)\\) \\}\\}`))?.[1];

  it('name native-app.yml’s caches exactly as it saves them', () => {
    const ci = workflow('ci.yml');
    const native = workflow('native-app.yml');
    for (const [env, prefix] of [
      ['NATIVE_GRADLE', 'native-app-gradle-'],
      ['NATIVE_ROBOLECTRIC', 'native-app-robolectric-'],
    ] as const) {
      const theirs = hashArgs(native, new RegExp(`key: ${prefix}`));
      expect(theirs, prefix).toBeTruthy();
      // Every job that restores it (`unit` saves it, `apk` reads it) keys it the same.
      const all = [
        ...native.matchAll(
          new RegExp(`key: ${prefix}\\$\\{\\{ hashFiles\\(([^)]*)\\) \\}\\}`, 'g'),
        ),
      ];
      expect(all.length, prefix).toBeGreaterThan(0);
      for (const m of all) expect(m[1], prefix).toBe(theirs);
      expect(hashArgs(ci, new RegExp(`${env}: `)), env).toBe(theirs);
      expect(ci).toContain(`${prefix}$${env}`);
    }
  });
});
