import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeGitHub, run } from './gh-fake.test-helper.ts';
import * as r from './gh-release.ts';
import { Git } from './git.ts';
import { GitHub } from './github.ts';

/** A throwaway repo with `origin/main` (a ref of its own: the steps read it, not HEAD). */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'gh-release-test-'));
  const git = (...a: string[]) =>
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
  git('init', '-q', '-b', 'main');
  const commit = (subject: string) => {
    git('commit', '-q', '--allow-empty', '-m', subject);
    const sha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', sha);
    return sha;
  };
  return { dir, git, commit, g: new Git(dir) };
}

function setup(o: { dry?: boolean } = {}) {
  const f = fakeGitHub();
  const rp = repo();
  const out: Record<string, string> = {};
  const logs: string[] = [];
  const gh = new GitHub('o/r', 't', {
    fetch: f.fetch,
    sleep: async () => {},
    log: (l) => logs.push(l),
    dry: o.dry,
  });
  const ctx: r.GhCtx = {
    git: rp.g,
    gh,
    output: (k, v) => (out[k] = v),
    log: (l) => logs.push(l),
    sleep: async () => {},
  };
  return { f, rp, out, logs, gh, ctx };
}

describe('notPassed', () => {
  const s = 'a'.repeat(40);
  it('passes when every own run passed, CI among them', () => {
    expect(
      r.notPassed([
        run({ head_sha: s }),
        run({
          head_sha: s,
          name: 'Android unit',
          path: '.github/workflows/android-unit.yml',
          conclusion: 'skipped',
        }),
      ]),
    ).toBeNull();
  });
  it('needs a CI run of its own (a commit inside a push has none)', () => {
    expect(r.notPassed([])).toBe('no CI run of its own');
    expect(r.notPassed([run({ head_sha: s, event: 'workflow_dispatch' })])).toBe(
      'no CI run of its own',
    );
  });
  it('counts the merge queue run and the push run', () => {
    expect(
      r.notPassed([
        run({ head_sha: s }),
        run({ head_sha: s, event: 'merge_group', conclusion: 'failure' }),
      ]),
    ).toMatch(/^CI failure/);
  });
  it('a running or red run holds it', () => {
    expect(r.notPassed([run({ head_sha: s, status: 'in_progress', conclusion: null })])).toBe(
      'CI still running',
    );
    expect(r.notPassed([run({ head_sha: s, conclusion: 'cancelled' })])).toMatch(/^CI cancelled/);
  });
  it('the newest run of a workflow counts (a rerun after a red)', () => {
    expect(
      r.notPassed([
        run({ head_sha: s, conclusion: 'failure', created_at: '2026-12-09T10:00:00Z' }),
        run({ head_sha: s, conclusion: 'success', created_at: '2026-12-09T11:00:00Z' }),
      ]),
    ).toBeNull();
  });
  it('ignores the release and the nightlies (other events)', () => {
    expect(
      r.notPassed([
        run({ head_sha: s }),
        run({
          head_sha: s,
          name: 'Release',
          path: '.github/workflows/release.yml',
          event: 'schedule',
          conclusion: 'failure',
        }),
      ]),
    ).toBeNull();
  });
});

describe('heldBy', () => {
  const night = (sha: string, conclusion: string, at: string) =>
    run({
      head_sha: sha,
      name: 'Nightly',
      path: '.github/workflows/nightly.yml',
      event: 'schedule',
      conclusion,
      created_at: at,
    });
  const contains = (a: string, b: string) => a <= b;
  it('a red last night holds every commit that contains it', () => {
    const n = [{ file: 'nightly.yml', runs: [night('b', 'failure', '2026-12-09T02:00:00Z')] }];
    expect(r.heldBy('c', n, contains)).toMatch(/contains b, red in the last nightly.yml/);
    expect(r.heldBy('a', n, contains)).toBeNull();
  });
  it('a newer green night clears it; a cancelled one decides nothing', () => {
    const runs = [
      night('b', 'failure', '2026-12-08T02:00:00Z'),
      night('c', 'success', '2026-12-09T02:00:00Z'),
      night('d', 'cancelled', '2026-12-10T02:00:00Z'),
    ];
    expect(r.heldBy('e', [{ file: 'nightly.yml', runs }], contains)).toBeNull();
  });
});

describe('version', () => {
  it("picks main's newest commit whose own runs passed, and its version", async () => {
    const { f, rp, out, logs, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    const c = rp.commit('feat: three');
    f.state.runs.push(
      run({ head_sha: b }),
      run({ head_sha: c, status: 'in_progress', conclusion: null }),
    );
    expect(await r.version(ctx)).toBe('0.1.1');
    expect(out).toMatchObject({
      release: 'true',
      sha: b,
      version: '0.1.1',
      tag: 'v0.1.1',
      build: '2',
    });
    expect(logs.join('\n')).toMatch(new RegExp(`${c.slice(0, 7)}: CI still running`));
  });

  it('nothing qualifies: release=false, no error', async () => {
    const { f, rp, out, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    f.state.runs.push(run({ head_sha: b, conclusion: 'failure' }));
    expect(await r.version(ctx)).toBeNull();
    expect(out).toEqual({ release: 'false' });
  });

  it('nothing since the last release', async () => {
    const { rp, out, logs, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    expect(await r.version(ctx)).toBeNull();
    expect(out.release).toBe('false');
    expect(logs.join('\n')).toMatch(/main is at v0.1.0/);
  });

  it("passes over a commit whose release tool isn't the workflow's (GITHUB_SHA)", async () => {
    const { f, rp, out, logs, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    mkdirSync(join(rp.dir, 'packages/release/src'), { recursive: true });
    writeFileSync(join(rp.dir, 'packages/release/src/gh-release.ts'), 'new');
    rp.git('add', '-A');
    const c = rp.commit('fix(release): a new step');
    rp.commit('docs: later');
    const d = rp.git('rev-parse', 'HEAD');
    f.state.runs.push(
      run({ head_sha: b }),
      run({ head_sha: c, status: 'in_progress', conclusion: null }),
    );
    expect(await r.version(ctx, '', { tool: d })).toBeNull();
    expect(out.release).toBe('false');
    expect(logs.join('\n')).toMatch(
      new RegExp(`${b.slice(0, 7)}: its release tool isn't this workflow's .*gh-release\\.ts`),
    );
    // Given by hand: a warning, not a refusal.
    expect(await r.version(ctx, b, { tool: d })).toBe('0.1.1');
    expect(logs.join('\n')).toMatch(/WARNING: .*release tool isn't this workflow's/);
  });

  it('a misspelled NIGHTLY_HOLDS fails instead of holding nothing', async () => {
    const { f, rp, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    f.state.runs.push(run({ head_sha: rp.commit('fix: two') }));
    await expect(
      r.version(ctx, '', { nightlies: ['.github/workflows/nightly.yml'] }),
    ).rejects.toThrow(/no workflow .github\/workflows\/nightly.yml/);
  });

  it('a red nightly holds the commits after it (NIGHTLY_HOLDS)', async () => {
    const { f, rp, out, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    const c = rp.commit('fix: three');
    f.state.runs.push(
      run({ head_sha: b }),
      run({ head_sha: c }),
      run({
        head_sha: c,
        name: 'Nightly',
        path: '.github/workflows/nightly.yml',
        event: 'schedule',
        conclusion: 'failure',
      }),
    );
    await r.version(ctx, '', { nightlies: ['nightly.yml'] });
    expect(out.sha).toBe(b);
  });

  it('a dispatched night counts like a scheduled one (the fallback trigger, hBz906fJ)', async () => {
    const { f, rp, out, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    const c = rp.commit('fix: three');
    const night = { name: 'Nightly', path: '.github/workflows/nightly.yml' };
    f.state.runs.push(
      run({ head_sha: b }),
      run({ head_sha: c }),
      run({ ...night, head_sha: b, event: 'schedule', created_at: '2026-12-12T02:13:00Z' }),
      run({
        ...night,
        head_sha: c,
        event: 'workflow_dispatch',
        conclusion: 'failure',
        created_at: '2026-12-13T04:30:00Z',
      }),
    );
    await r.version(ctx, '', { nightlies: ['nightly.yml'] });
    expect(out.sha).toBe(b);
  });

  it('a given commit: on main, newer than the last release, once its CI is green', async () => {
    const { f, rp, out, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('feat!: two');
    f.state.runs.push(run({ head_sha: b }));
    expect(await r.version(ctx, b.slice(0, 7))).toBe('0.2.0');
    expect(out.sha).toBe(b);
    rp.git('tag', 'v0.2.0', b);
    await expect(r.version(ctx, b)).rejects.toThrow(/nothing to release: v0.2.0 is/);
    rp.git('checkout', '-q', '-b', 'side');
    rp.git('commit', '-q', '--allow-empty', '-m', 'fix: x');
    await expect(r.version(ctx, rp.git('rev-parse', 'HEAD'))).rejects.toThrow(/isn't on main/);
  });

  it('a given commit with red CI is refused; a running one is waited for', async () => {
    const { f, rp, ctx } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('fix: two');
    f.state.runs.push(run({ head_sha: b, conclusion: 'failure' }));
    await expect(r.version(ctx, b)).rejects.toThrow(/not releasing .*CI failure/);
    f.state.runs = [run({ head_sha: b, status: 'in_progress', conclusion: null })];
    let polls = 0;
    ctx.sleep = async () => {
      if (++polls === 2) f.state.runs = [run({ head_sha: b })];
    };
    expect(await r.version(ctx, b)).toBe('0.1.1');
    expect(polls).toBe(2);
  });
});

describe('buildNumber', () => {
  it('dev/build-number when the checkout has it, else the commit count', () => {
    const { rp } = setup();
    const a = rp.commit('feat: one');
    expect(r.buildNumber(rp.g, a)).toBe(1);
    mkdirSync(join(rp.dir, 'dev'));
    writeFileSync(join(rp.dir, 'dev/build-number'), '#!/bin/sh\necho 3001\n');
    chmodSync(join(rp.dir, 'dev/build-number'), 0o755);
    expect(r.buildNumber(rp.g, a)).toBe(3001);
    expect(r.buildNumber(rp.g, a, () => 'nonsense')).toBe(1);
  });
});

describe('the release', () => {
  it('tags (a rerun on the same commit is fine), makes the release with its text', async () => {
    const { f, rp, ctx, logs } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('feat: the new thing');
    await r.tag(ctx, b, 'v0.2.0');
    await r.tag(ctx, b, 'v0.2.0');
    expect(logs).toContain(`v0.2.0 is on ${b.slice(0, 7)} already`);
    rp.git('tag', 'v0.2.0', b);
    await r.release(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    const rel = f.state.releases[0]!;
    expect(rel.name).toBe('ensydo 0.2.0');
    expect(rel.body).toMatch(/`ghcr\.io\/o\/r:0\.2\.0`/);
    expect(rel.body).toMatch(/https:\/\/github\.com\/o\/r\/tree\/main\/apps\/extension/);
    expect(rel.body).toMatch(/## Changes since v0.1.0\n\n[\s\S]*the new thing/);
    expect(rel.body.split('\n').at(-1)).toBe('ensydo-build: 2');
    // Not GitHub's "latest" before its files are there (S13 of the review before going public).
    expect(rel.make_latest).toBe('false');
    await r.release(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    expect(f.state.releases).toHaveLength(1);
  });

  it('latest: the release becomes the latest once its files are attached', async () => {
    const { f, rp, ctx, logs } = setup();
    const b = rp.commit('feat: one');
    await r.release(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    await r.latest(ctx, 'v0.1.0');
    expect(f.state.releases[0]!.make_latest).toBe('true');
    expect(logs).toContain('v0.1.0 is the latest release');
    await expect(r.latest(ctx, 'v9.9.9')).rejects.toThrow(/no release v9.9.9/);
  });

  it('attach: new files go up, one of the same name is replaced', async () => {
    const { f, ctx } = setup();
    f.state.releases.push({
      id: 1,
      tag_name: 'v1.0.0',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const dir = mkdtempSync(join(tmpdir(), 'att-'));
    writeFileSync(join(dir, 'a.apk'), 'one');
    await r.attach(ctx, 'v1.0.0', [join(dir, 'a.apk')]);
    const first = f.state.releases[0]!.assets[0]!.id;
    await r.attach(ctx, 'v1.0.0', [join(dir, 'a.apk')]);
    const assets = f.state.releases[0]!.assets;
    expect(assets.map((a) => a.name)).toEqual(['a.apk']);
    expect(assets[0]!.id).not.toBe(first);
    await expect(r.attach(ctx, 'v9.9.9', [])).rejects.toThrow(/no release v9.9.9/);
  });

  it("attach: a temporary copy a failed run left behind doesn't block the rerun", async () => {
    const { f, ctx, gh } = setup();
    f.state.releases.push({
      id: 1,
      tag_name: 'v1.0.0',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const dir = mkdtempSync(join(tmpdir(), 'att-'));
    writeFileSync(join(dir, 'a.apk'), 'one');
    await gh.upload(1, join(dir, 'a.apk'));
    await gh.upload(1, join(dir, 'a.apk'), 'next.a.apk');
    await r.attach(ctx, 'v1.0.0', [join(dir, 'a.apk')]);
    expect(f.state.releases[0]!.assets.map((a) => a.name)).toEqual(['a.apk']);
  });

  it('dry: no writes, and attach to the release a dry run never made is only logged', async () => {
    const { f, rp, ctx, logs } = setup({ dry: true });
    rp.commit('feat: one');
    const b = rp.commit('fix: two');
    await r.tag(ctx, b, 'v0.1.0');
    await r.release(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    await r.attach(ctx, 'v0.1.0', ['/x/a.apk']);
    await r.latest(ctx, 'v0.1.0');
    expect(f.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    expect(logs.join('\n')).toMatch(/DRY: no release v0.1.0/);
    expect(logs.join('\n')).toMatch(/would make it the latest/);
  });

  it('extension: the rolling pre-release, made once then updated; a newer one stays', async () => {
    const { f, ctx, logs } = setup();
    const dir = mkdtempSync(join(tmpdir(), 'ext-'));
    mkdirSync(join(dir, 'dist'));
    const build = (v: string) =>
      writeFileSync(join(dir, 'dist/manifest.json'), JSON.stringify({ version: v }));
    writeFileSync(join(dir, 'ensydo-extension.zip'), 'zip');
    build('1.2.0');
    await r.extension(ctx, 'a'.repeat(40), dir);
    const rel = f.state.releases[0]!;
    expect(rel).toMatchObject({
      tag_name: 'extension',
      name: 'Browser extension 1.2.0',
      prerelease: true,
    });
    expect(f.state.refs['refs/tags/extension']).toBe('a'.repeat(40));
    expect(rel.assets.map((a) => a.name)).toEqual(['ensydo-extension.zip']);
    build('1.3.0');
    await r.extension(ctx, 'b'.repeat(40), dir);
    expect(f.state.releases).toHaveLength(1);
    expect(f.state.releases[0]!.name).toBe('Browser extension 1.3.0');
    expect(f.state.releases[0]!.assets).toHaveLength(1);
    build('1.2.5');
    await r.extension(ctx, 'c'.repeat(40), dir);
    expect(logs.at(-1)).toMatch(/1.3.0\) is newer than 1.2.5, keeping it/);
  });

  it("wear: no module, no watch build; the code is the phone's plus the offset", async () => {
    const { rp, ctx, out } = setup();
    const a = rp.commit('feat: one');
    await r.wearStep(ctx, a, 'v0.1.0', 3000);
    expect(out).toEqual({ build: 'false', code: '100003000' });
  });

  it('play: the bundles are read through the API', async () => {
    const { f, gh } = setup();
    f.state.releases.push({
      id: 1,
      tag_name: 'v1.0.0',
      name: '',
      body: 'x',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const dir = mkdtempSync(join(tmpdir(), 'pl-'));
    writeFileSync(join(dir, 'ensydo-1.0.0-abcdef0-play.aab'), 'aab');
    await gh.upload(1, join(dir, 'ensydo-1.0.0-abcdef0-play.aab'));
    const d = r.playDeps(gh, undefined, () => {});
    const rel = await d.release('v1.0.0');
    expect(rel!.assets[0]!.browser_download_url).toMatch(
      /^https:\/\/api\.github\.com\/repos\/o\/r\/releases\/assets\/\d+$/,
    );
    const got = await d.fetchFile(rel!.assets[0]!.browser_download_url!, dir, 'got.aab');
    expect(got).toBe(join(dir, 'got.aab'));
  });
});

describe('main', () => {
  it('prints the help on an unknown command', async () => {
    expect(await r.main(['nope'], {})).toBe(2);
  });
  it('refuses without its env', async () => {
    await expect(r.main(['tag', 'a', 'b'], {})).rejects.toThrow(/TOKEN and GITHUB_REPOSITORY/);
  });
});
