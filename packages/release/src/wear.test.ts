import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import type { Release } from './gitea.ts';
import type { Ctx } from './steps.ts';
import * as wear from './wear.ts';

/** A throwaway repo: `change(files)` commits them (null deletes), `tag(name)` tags HEAD. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'wear-test-'));
  const run = (...a: string[]) =>
    execFileSync('git', a, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    }).trim();
  run('init', '-q', '-b', 'main');
  const change = (files: Record<string, string | null>) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) rmSync(join(dir, path), { recursive: true });
      else {
        mkdirSync(join(dir, path, '..'), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
    }
    run('add', '-A');
    run('commit', '-q', '--allow-empty', '-m', 'chore: change');
    return run('rev-parse', 'HEAD');
  };
  return { change, tag: (name: string) => run('tag', name), git: new Git(dir) };
}

const A = 'apps/android/android';
const rel = (tag: string, ...names: string[]): Pick<Release, 'tag_name' | 'assets'> => ({
  tag_name: tag,
  assets: names.map((name, id) => ({ id, name })),
});
const phone = (v: string) => `ensydo-${v}-abcdef0-play.apk`;
const watch = (v: string) => `ensydo-${v}-abcdef0-wear.apk`;
const phoneAab = (v: string) => `ensydo-${v}-abcdef0-play.aab`;
const watchAab = (v: string) => `ensydo-${v}-abcdef0-wear.aab`;

describe('the watch app in a release', () => {
  it('matches only the watch APK by name', () => {
    expect(wear.WEAR_APK.test('ensydo-0.650.0-1a2b3c4-wear.apk')).toBe(true);
    expect(wear.WEAR_APK.test('ensydo-0.650.0+2-1a2b3c4-wear.apk')).toBe(true);
    expect(wear.WEAR_APK.test('ensydo-0.650.0-1a2b3c4-play.apk')).toBe(false);
    expect(wear.WEAR_APK.test('ensydo-0.650.0-1a2b3c4-wear.aab')).toBe(false);
  });

  it('builds only when the watch module exists and its code changed since the last one with it', () => {
    const r = repo();
    // Before the module: nothing to build, whatever the releases say.
    const before = r.change({ [`${A}/app/build.gradle`]: 'phone', 'apps/web/x.ts': '1' });
    expect(wear.hasModule(r.git, before)).toBe(false);
    const decide = (sha: string, tag: string, releases: ReturnType<typeof rel>[]) =>
      wear.decide({
        sha,
        tag,
        exists: wear.hasModule(r.git, sha),
        releases,
        changed: (from) => wear.changedSince(r.git, from, sha),
      });
    expect(decide(before, 'v0.1.0', [])).toEqual({
      build: false,
      why: `no ${A}/wear in ${before.slice(0, 7)}`,
    });

    // The module arrives: no release has a watch APK yet.
    const first = r.change({ [`${A}/wear/build.gradle`]: 'watch' });
    r.tag('v0.2.0');
    expect(decide(first, 'v0.2.0', [rel('v0.1.0', phone('0.1.0'))])).toEqual({
      build: true,
      why: 'no release has the watch app yet',
    });
    const withWatch = [
      rel('v0.2.0', phone('0.2.0'), watch('0.2.0')),
      rel('v0.1.0', phone('0.1.0')),
    ];
    // A rerun of the job after the watch APK went up.
    expect(decide(first, 'v0.2.0', withWatch)).toEqual({
      build: false,
      why: 'v0.2.0 already has its watch app',
    });

    // Phone, web and docs changes don't rebuild it.
    const phoneOnly = r.change({
      [`${A}/app/build.gradle`]: 'phone 2',
      [`${A}/app/src/main/X.kt`]: 'x',
      'apps/web/x.ts': '2',
      'apps/android/README.md': 'docs',
    });
    r.tag('v0.3.0');
    expect(wear.changedSince(r.git, 'v0.2.0', phoneOnly)).toEqual([]);
    expect(decide(phoneOnly, 'v0.3.0', withWatch)).toEqual({
      build: false,
      why: "the watch's code didn't change since v0.2.0",
    });

    // Its own code, the root Gradle files and the wrapper do: diffed from the newest release that
    // has a watch APK (v0.2.0), not from the release before (v0.3.0).
    const watchChange = r.change({ [`${A}/wear/src/main/W.kt`]: 'w' });
    const releases = [rel('v0.3.0', phone('0.3.0')), ...withWatch];
    expect(decide(watchChange, 'v0.4.0', releases)).toEqual({
      build: true,
      why: `the watch's code changed since v0.2.0: ${A}/wear/src/main/W.kt`,
    });
    const gradle = r.change({
      [`${A}/wear/src/main/W.kt`]: null,
      [`${A}/variables.gradle`]: 'v',
      [`${A}/gradle/wrapper/gradle-wrapper.properties`]: 'w',
      [`${A}/build.gradle`]: 'root',
      [`${A}/settings.gradle`]: "include ':wear'",
      [`${A}/gradle.properties`]: 'p',
      [`${A}/gradlew`]: 'sh',
    });
    expect(wear.changedSince(r.git, 'v0.2.0', gradle)).toEqual([
      `${A}/build.gradle`,
      `${A}/gradle.properties`,
      `${A}/gradle/wrapper/gradle-wrapper.properties`,
      `${A}/gradlew`,
      `${A}/settings.gradle`,
      `${A}/variables.gradle`,
    ]);
    expect(decide(gradle, 'v0.4.0', releases).why).toBe(
      `the watch's code changed since v0.2.0: ${A}/build.gradle, ${A}/gradle.properties, ${A}/gradle/wrapper/gradle-wrapper.properties, ${A}/gradlew, ${A}/settings.gradle, +1`,
    );

    // A tag the checkout lacks: build rather than guess.
    expect(decide(gradle, 'v0.4.0', [rel('v0.9.0', watch('0.9.0'))])).toEqual({
      build: true,
      why: "v0.9.0 isn't in the checkout",
    });
  });

  it('takes the newest version release with a watch APK, by version, ignoring other releases', () => {
    const changed: string[] = [];
    const d = wear.decide({
      sha: 'f'.repeat(40),
      tag: 'v0.12.0',
      exists: true,
      releases: [
        // Gitea's order isn't the versions' (a rerun's edit moves one up).
        rel('v0.9.0', watch('0.9.0')),
        rel('v0.10.0', watch('0.10.0')),
        rel('v0.11.0', phone('0.11.0')),
        // Not version releases: the rolling extension, old per-commit Android builds.
        rel('extension', watch('0.11.0')),
        rel('android-900', watch('0.11.0')),
      ],
      changed: (from) => (changed.push(from), []),
    });
    expect(changed).toEqual(['v0.10.0']);
    expect(d.build).toBe(false);
  });

  it("runs as a step: logs why and outputs build and the watch's code", async () => {
    const r = repo();
    const sha = r.change({ [`${A}/wear/build.gradle`]: 'watch' });
    const out: string[] = [];
    let read = 0;
    const ctx = {
      git: r.git,
      gitea: {
        releases: async () => (read++, [rel('v0.1.0', phone('0.1.0'))]),
      },
      output: (k: string, v: string) => out.push(`${k}=${v}`),
      log: (l: string) => out.push(l),
      sleep: async () => {},
    } as unknown as Ctx;
    await wear.step(ctx, sha, 'v0.2.0', 2074);
    expect(out).toEqual([
      'watch app: build: no release has the watch app yet',
      'build=true',
      'code=100002074',
    ]);

    // Without the module it doesn't read the releases.
    const none = r.change({ [`${A}/wear/build.gradle`]: null });
    out.length = 0;
    await wear.step(ctx, none, 'v0.2.0', 2075);
    expect(out).toEqual([
      `watch app: skip: no ${A}/wear in ${none.slice(0, 7)}`,
      'build=false',
      'code=100002075',
    ]);
    expect(read).toBe(1);
  });

  it('matches only the watch bundle by name', () => {
    expect(wear.WEAR_AAB.test('ensydo-0.650.0-1a2b3c4-wear.aab')).toBe(true);
    expect(wear.WEAR_AAB.test('ensydo-0.650.0+2-1a2b3c4-wear.aab')).toBe(true);
    expect(wear.WEAR_AAB.test('ensydo-0.650.0-1a2b3c4-play.aab')).toBe(false);
    expect(wear.WEAR_AAB.test('ensydo-0.650.0-1a2b3c4-wear.apk')).toBe(false);
  });

  it('counts a release as having the watch only with its bundle when the phone has one', () => {
    // Before the upload key: the APK alone.
    expect(wear.hasWatch(rel('v0.1.0', phone('0.1.0'), watch('0.1.0')))).toBe(true);
    // The phone's bundle is there, the watch's isn't (releases before cr66aKDC): build again.
    expect(wear.hasWatch(rel('v0.2.0', phone('0.2.0'), phoneAab('0.2.0'), watch('0.2.0')))).toBe(
      false,
    );
    expect(
      wear.hasWatch(
        rel('v0.3.0', phone('0.3.0'), phoneAab('0.3.0'), watch('0.3.0'), watchAab('0.3.0')),
      ),
    ).toBe(true);
    // A bundle without the APK isn't the watch app either.
    expect(wear.hasWatch(rel('v0.4.0', phoneAab('0.4.0'), watchAab('0.4.0')))).toBe(false);

    // So the first release with the rule builds the watch even when it didn't change.
    const d = (releases: ReturnType<typeof rel>[]) =>
      wear.decide({
        sha: 'f'.repeat(40),
        tag: 'v0.5.0',
        exists: true,
        releases,
        changed: () => [],
      });
    expect(d([rel('v0.2.0', phone('0.2.0'), phoneAab('0.2.0'), watch('0.2.0'))])).toEqual({
      build: true,
      why: 'no release has the watch app yet',
    });
    expect(
      d([
        rel('v0.4.0', phone('0.4.0'), phoneAab('0.4.0'), watch('0.4.0')),
        rel('v0.3.0', phone('0.3.0'), phoneAab('0.3.0'), watch('0.3.0'), watchAab('0.3.0')),
      ]),
    ).toEqual({ build: false, why: "the watch's code didn't change since v0.3.0" });
  });

  it("offsets the watch's versionCode from the phone's, within Play's limit", () => {
    expect(wear.versionCode(2074)).toBe(100_002_074);
    // Always above the phone's and any phone code to come, so the two never meet.
    expect(wear.versionCode(1)).toBeGreaterThan(wear.WEAR_CODE_OFFSET);
    expect(wear.versionCode(wear.WEAR_CODE_OFFSET - 1)).toBeLessThan(wear.PLAY_MAX_CODE);
    expect(() => wear.versionCode(wear.WEAR_CODE_OFFSET)).toThrow(/offset/);
    expect(() => wear.versionCode(Number('x'))).toThrow(/not a build number/);
    expect(() => wear.versionCode(0)).toThrow(/not a build number/);
    expect(() => wear.versionCode(12.5)).toThrow(/not a build number/);
  });
});
