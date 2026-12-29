import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeGitHub, run } from './gh-fake.test-helper.ts';
import * as r from './gh-release.ts';
import { Git } from './git.ts';
import { GitHub, type GhRun } from './github.ts';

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
  /** A finished release: the tag on HEAD (or `sha`) and its published release. */
  const released = (tag: string, sha = rp.git('rev-parse', 'HEAD')) => {
    rp.git('tag', tag, sha);
    f.state.refs[`refs/tags/${tag}`] = sha;
    f.state.releases.unshift({
      id: f.state.releases.length + 1,
      tag_name: tag,
      name: `ensydo ${tag.slice(1)}`,
      body: '',
      prerelease: false,
      draft: false,
      target_commitish: sha,
      assets: [],
    });
  };
  return { f, rp, out, logs, gh, ctx, released };
}

/** An extension build (dist/manifest.json and the zip), for `extension`. */
function extDir(v = '1.2.0') {
  const dir = mkdtempSync(join(tmpdir(), 'ext-'));
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist/manifest.json'), JSON.stringify({ version: v }));
  writeFileSync(join(dir, 'ensydo-extension.zip'), 'zip');
  return dir;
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
  it("a push to another branch is no run of its own: next's are lighter (cnQ53ipW)", () => {
    const next = run({ head_sha: s, event: 'push', head_branch: 'next' });
    expect(r.notPassed([next])).toBe('no CI run of its own');
    expect(r.notPassed([{ ...next, head_branch: 'main' }])).toBeNull();
    // Nor does a newer one replace main's.
    expect(
      r.notPassed([
        run({ head_sha: s, event: 'push', head_branch: 'main', conclusion: 'failure' }),
        { ...next, created_at: '2099-01-01T00:00:00Z' },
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
  it("doesn't wait for the iPhone app's run or stop on it, but the log names it (xDzlhfj8)", () => {
    const ios = (o: Partial<GhRun>) =>
      run({ head_sha: s, name: 'iOS app', path: '.github/workflows/ios.yml', ...o });
    for (const [o, says] of [
      [{ status: 'in_progress', conclusion: null }, 'still running'],
      [{ conclusion: 'failure' }, 'failure'],
      [{ conclusion: 'cancelled' }, 'cancelled'],
    ] as const) {
      const runs = [run({ head_sha: s }), ios(o)];
      expect(r.notPassed(runs)).toBeNull();
      expect(r.releasedWithout(runs)).toEqual([
        expect.stringContaining(`WARNING: iOS app ${says} (`),
      ]);
    }
    expect(r.releasedWithout([run({ head_sha: s }), ios({})])).toEqual([]);
    // It's no stand-in for CI, and any other workflow still holds the commit.
    expect(r.notPassed([ios({})])).toBe('no CI run of its own');
    const rust = run({ head_sha: s, name: 'Rust', path: '.github/workflows/rust.yml' });
    expect(r.notPassed([run({ head_sha: s }), { ...rust, conclusion: 'failure' }])).toMatch(
      /^Rust failure/,
    );
  });
  it('waits for the iPhone app as soon as a release carries it', () => {
    // release.yml and the workflows it calls, and those they call.
    const seen = new Map<string, string>();
    const add = (name: string) => {
      if (seen.has(name)) return;
      const text = readFileSync(
        new URL(`../../../.github/workflows/${name}`, import.meta.url),
        'utf8',
      );
      seen.set(name, text);
      for (const m of text.matchAll(/uses: ['"]?\.\/\.github\/workflows\/([\w.-]+)/g)) add(m[1]!);
    };
    add('release.yml');
    expect(
      /\bios\b|\bmacos-|xcode/i.test([...seen.values()].join('\n')) &&
        r.NOT_IN_RELEASE.has('.github/workflows/ios.yml'),
      'a release builds for iOS: take ios.yml out of NOT_IN_RELEASE (gh-release.ts)',
    ).toBe(false);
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

/** A run's job: finished with `conclusion`, or still running (null). */
const job = (name: string, conclusion: string | null = 'success') => ({
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
});

describe('onlyWarming', () => {
  const warming = [job('warm', null), job('warm-pnpm', null), job('warm-native / core', null)];
  it('a green gate with only warm jobs left has passed', () => {
    expect(r.onlyWarming([job('reuse'), job('e2e', 'skipped'), job('gate'), ...warming])).toBe(
      true,
    );
  });
  it('no gate yet, a red or a skipped one: not passed', () => {
    expect(r.onlyWarming(warming)).toBe(false);
    for (const c of [null, 'failure', 'cancelled', 'skipped'])
      expect(r.onlyWarming([job('gate', c), ...warming]), String(c)).toBe(false);
  });
  it('any other job unfinished or red: not passed', () => {
    for (const c of [null, 'failure'])
      expect(r.onlyWarming([job('gate'), job('native / unit', c), ...warming])).toBe(false);
    expect(r.onlyWarming([job('gate'), job('warmth', null)])).toBe(false);
    // A red warm job: the run's own end decides.
    expect(r.onlyWarming([job('gate'), job('warm-native / core', 'failure')])).toBe(false);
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
    const { f, rp, out, logs, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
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

  it('releases a commit whose iPhone app run is still going or red, picked or named, and says so', async () => {
    const ios = { name: 'iOS app', path: '.github/workflows/ios.yml' };
    for (const named of [false, true])
      for (const o of [{ status: 'in_progress', conclusion: null }, { conclusion: 'failure' }]) {
        const { f, rp, out, logs, ctx, released } = setup();
        rp.commit('feat: one');
        released('v0.1.0');
        const b = rp.commit('fix: two');
        f.state.runs.push(run({ head_sha: b }), run({ head_sha: b, ...ios, ...o }));
        expect(await r.version(ctx, named ? b : '')).toBe('0.1.1');
        expect(out.sha).toBe(b);
        expect(logs.join('\n')).toMatch(/WARNING: iOS app (still running|failure)/);
      }
  });

  it('nothing qualifies: release=false, no error', async () => {
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('fix: two');
    f.state.runs.push(run({ head_sha: b, conclusion: 'failure' }));
    expect(await r.version(ctx)).toBeNull();
    expect(out).toEqual({ release: 'false' });
  });

  it('nothing since the last release', async () => {
    const { rp, out, logs, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    expect(await r.version(ctx)).toBeNull();
    expect(out.release).toBe('false');
    expect(logs.join('\n')).toMatch(/main is at v0.1.0/);
  });

  it("passes over a commit whose release tool isn't the workflow's (GITHUB_SHA)", async () => {
    const { f, rp, out, logs, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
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
    const { f, rp, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    f.state.runs.push(run({ head_sha: rp.commit('fix: two') }));
    await expect(
      r.version(ctx, '', { nightlies: ['.github/workflows/nightly.yml'] }),
    ).rejects.toThrow(/no workflow .github\/workflows\/nightly.yml/);
  });

  it('a red nightly holds the commits after it (NIGHTLY_HOLDS)', async () => {
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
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
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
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
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat!: two');
    f.state.runs.push(run({ head_sha: b }));
    expect(await r.version(ctx, b.slice(0, 7))).toBe('0.2.0');
    expect(out.sha).toBe(b);
    released('v0.2.0', b);
    await expect(r.version(ctx, b)).rejects.toThrow(/nothing to release: v0.2.0 is/);
    rp.git('checkout', '-q', '-b', 'side');
    rp.git('commit', '-q', '--allow-empty', '-m', 'fix: x');
    await expect(r.version(ctx, rp.git('rev-parse', 'HEAD'))).rejects.toThrow(/isn't on main/);
  });

  it('a given commit with red CI is refused; a running one is waited for', async () => {
    const { f, rp, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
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

  // 5Pc6Ajlu: a trial release gave up after 30 min although the gate had been green all along; only
  // main's cache warm-up was still running (run 52253083003).
  it("doesn't wait for main's cache warm-up once the gate is green", async () => {
    const { f, rp, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('fix: two');
    f.state.runs.push(run({ id: 7, head_sha: b, status: 'in_progress', conclusion: null }));
    f.state.jobs[7] = [
      job('reuse'),
      job('check', 'skipped'),
      job('gate'),
      job('warm'),
      job('warm-native / unit', null),
    ];
    // More jobs than a page shows: it can't tell, so it waits for the run's end.
    const jobs = f.state.jobs[7];
    f.state.jobs[7] = [...jobs, ...Array.from({ length: 100 }, () => job('e2e'))];
    await expect(r.version(ctx, b)).rejects.toThrow(/CI still running/);
    f.state.jobs[7] = jobs;
    let polls = 0;
    ctx.sleep = async () => void polls++;
    expect(await r.version(ctx, b)).toBe('0.1.1');
    expect(polls).toBe(0);
    // The scheduled release picks it as well.
    expect(await r.version(ctx)).toBe('0.1.1');
    // Another workflow of the commit still counts.
    f.state.runs.push(
      run({
        id: 8,
        head_sha: b,
        name: 'API',
        path: '.github/workflows/api.yml',
        conclusion: 'failure',
      }),
    );
    await expect(r.version(ctx, b)).rejects.toThrow(/API failure/);
  });

  it('waits 90 min for a slow CI, then refuses; its job allows that', async () => {
    const { f, rp, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('fix: two');
    const running = [run({ head_sha: b, status: 'in_progress', conclusion: null })];
    let waited = 0;
    f.state.runs = running;
    ctx.sleep = async (ms) => {
      waited += ms;
      if (waited >= 85 * 60_000) f.state.runs = [run({ head_sha: b })];
    };
    expect(await r.version(ctx, b)).toBe('0.1.1');
    waited = 0;
    f.state.runs = running;
    ctx.sleep = async (ms) => void (waited += ms);
    await expect(r.version(ctx, b)).rejects.toThrow(/CI still running after 90 min/);
    expect(waited).toBe(r.CI_WAIT_MIN * 60_000);
    const yml = readFileSync(
      join(import.meta.dirname, '../../../.github/workflows/release.yml'),
      'utf8',
    );
    const limit = /^ {2}version:\n(?: {4}.*\n)*? {4}timeout-minutes: (\d+)$/m.exec(yml)?.[1];
    expect(Number(limit)).toBeGreaterThan(r.CI_WAIT_MIN + 5);
  });
});

describe('no version is skipped after a failed run', () => {
  const files = () => {
    const dir = mkdtempSync(join(tmpdir(), 'rel-'));
    writeFileSync(join(dir, 'a.apk'), 'apk');
    return join(dir, 'a.apk');
  };

  it('a run red before the tag: the next one releases the same version, with a fresh draft', async () => {
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    f.state.runs.push(run({ head_sha: b }));
    expect(await r.version(ctx)).toBe('0.2.0');
    // The gates passed: the draft and one file; then a build went red (no tag, nothing published).
    await r.draft(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    await r.attach(ctx, 'v0.2.0', [files()], b);
    expect(f.state.releases[0]).toMatchObject({ tag_name: 'v0.2.0', draft: true });
    expect(f.state.refs['refs/tags/v0.2.0']).toBeUndefined();
    // Nobody sees the draft: not as the tag's release, not as the latest.
    expect(await ctx.gh.release('v0.2.0')).toBeNull();

    // The next run, a commit later: the same version, the old draft replaced by its own.
    const c = rp.commit('fix: three');
    f.state.runs.push(run({ head_sha: c }));
    expect(await r.version(ctx)).toBe('0.2.0');
    expect(out).toMatchObject({ sha: c, tag: 'v0.2.0' });
    await r.draft(ctx, c, 'v0.2.0', 'ghcr.io/o/r');
    const drafts = f.state.releases.filter((x) => x.draft);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ target_commitish: c, assets: [] });
    await r.attach(ctx, 'v0.2.0', [files()], c);
    await r.tag(ctx, c, 'v0.2.0');
    await r.publish(ctx, c, 'v0.2.0');
    expect(await ctx.gh.release('v0.2.0')).toMatchObject({
      draft: false,
      make_latest: 'true',
      target_commitish: c,
      assets: [expect.objectContaining({ name: 'a.apk' })],
    });
  });

  it('a run that stopped between the tag and publishing: the next one finishes that version', async () => {
    const { f, rp, out, logs, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    f.state.runs.push(run({ head_sha: b }));
    expect(await r.version(ctx)).toBe('0.2.0');
    await r.draft(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    await r.tag(ctx, b, 'v0.2.0');
    rp.git('tag', 'v0.2.0', b);
    // publish never ran; meanwhile main moved on, with a change to the release tool.
    mkdirSync(join(rp.dir, 'packages/release/src'), { recursive: true });
    writeFileSync(join(rp.dir, 'packages/release/src/gh-release.ts'), 'new');
    rp.git('add', '-A');
    const c = rp.commit('feat: three');
    f.state.runs.push(run({ head_sha: c }));
    expect(await r.version(ctx)).toBe('0.2.0');
    expect(out).toMatchObject({ release: 'true', sha: b, version: '0.2.0', tag: 'v0.2.0' });
    expect(logs.join('\n')).toMatch(/v0.2.0 has a tag but no release/);
    // A tool changed since: refused with what to do, not a run that fails at a step every 3 h.
    await expect(r.version(ctx, '', { tool: c })).rejects.toThrow(
      /v0.2.0 .* release tool isn't this workflow's .*git push --delete origin v0.2.0/,
    );
    // A commit by hand waits for it: releasing c now would skip 0.2.0.
    await expect(r.version(ctx, c)).rejects.toThrow(/v0.2.0 .* has a tag but no release/);
    expect(await r.version(ctx, b)).toBe('0.2.0');
    // The rerun of the steps: the draft kept, the tag there, published.
    await r.draft(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    expect(logs).toContain('v0.2.0 has its draft already (a rerun)');
    await r.tag(ctx, b, 'v0.2.0');
    await r.publish(ctx, b, 'v0.2.0');
    expect(f.state.releases.filter((x) => x.tag_name === 'v0.2.0')).toMatchObject([
      { draft: false, make_latest: 'true' },
    ]);
    // Then the next version follows it.
    expect(await r.version(ctx)).toBe('0.3.0');
    expect(out.sha).toBe(c);
  });
});

describe('main rewritten under the latest tag (Op7XHxGW)', () => {
  /**
   * main as a force-push leaves it: `tagged` (a released commit) replaced by a copy with the same
   * content, author date and subject but another committer, on the same parent. The copy's sha.
   */
  const rewrite = (rp: ReturnType<typeof setup>['rp'], tagged: string, subject = '') => {
    const meta = rp.git('log', '-1', '--format=%aI%x1f%s', tagged).split('\x1f');
    const copy = execFileSync(
      'git',
      ['commit-tree', `${tagged}^{tree}`, '-p', `${tagged}^`, '-m', subject || meta[1]!],
      {
        cwd: rp.dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_AUTHOR_DATE: meta[0],
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 'other@t',
        },
      },
    ).trim();
    rp.git('reset', '-q', '--hard', copy);
    rp.git('update-ref', 'refs/remotes/origin/main', copy);
    return copy;
  };

  it('counts from the copy: the next version follows the tag, none skipped or reused', async () => {
    const { f, rp, out, logs, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    released('v0.2.0');
    const b2 = rewrite(rp, b);
    expect(b2).not.toBe(b);
    expect(rp.g.isAncestor(b, 'origin/main')).toBe(false);
    expect(rp.g.standIn('v0.2.0', 'origin/main')).toBe(b2);

    // Nothing new on main yet: nothing to release, by either path.
    expect(await r.version(ctx)).toBeNull();
    await expect(r.version(ctx, b2)).rejects.toThrow(/nothing to release: v0.2.0 \(on main as/);

    const c = rp.commit('fix: three');
    f.state.runs.push(run({ head_sha: c }));
    expect(await r.version(ctx)).toBe('0.2.1');
    expect(out).toMatchObject({ release: 'true', sha: c, version: '0.2.1', tag: 'v0.2.1' });
    expect(logs.join('\n')).toMatch(/main was rewritten under its tag/);
    expect(await r.version(ctx, c)).toBe('0.2.1');

    // The notes: since v0.2.0, only what came after its copy.
    const text = r.releaseText({ git: rp.g, web: 'w', image: 'i', build: 3 }, c, 'v0.2.1');
    expect(text).toMatch(/since v0.2.0/);
    expect(text).toMatch(/three/);
    expect(text).not.toMatch(/two/);
  });

  it("keeps the native app's changes apart by the ID the released commit has", () => {
    const { rp, released } = setup();
    const native = (id: string) => {
      const dir = join(rp.g.dir, 'apps/android/native');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'gradle.properties'), `ensydoAppId=${id}\n`);
      rp.git('add', '-A');
      rp.git('commit', '-q', '-m', `feat(android): as ${id}`);
      return rp.git('rev-parse', 'HEAD').trim();
    };
    rp.commit('feat: one');
    released('v0.1.0');
    const before = native('com.ensydo.nativeapp');
    const after = native('com.ensydo.app');
    const text = (sha: string) =>
      r.releaseText({ git: rp.g, web: 'w', image: 'i', build: 3 }, sha, 'v0.2.0');
    expect(text(before)).toContain('### Native Android app (preview)');
    expect(text(before)).toContain('\n- as com.ensydo.nativeapp\n');
    expect(text(after)).not.toContain('Native Android app (preview)');
    expect(text(after)).toContain('\n- **android:** as com.ensydo.app\n');
  });

  it('a rewritten tag without its release: that version is finished first, then counted from its copy', async () => {
    const { f, rp, out, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    rp.git('tag', 'v0.2.0', b); // tagged, never published
    rewrite(rp, b);
    const c = rp.commit('fix: three');
    f.state.runs.push(run({ head_sha: c }));
    expect(await r.version(ctx)).toBe('0.2.0');
    expect(out).toMatchObject({ sha: b, tag: 'v0.2.0' });
    rp.git('tag', '-d', 'v0.2.0');
    released('v0.2.0', b); // that run published it
    expect(await r.version(ctx)).toBe('0.2.1');
    expect(out.sha).toBe(c);
  });

  it("the notes skip a tag on the commit itself, and its copy's", () => {
    const { rp, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    released('v0.2.0');
    expect(rp.g.releaseBefore(b)).toEqual({ tag: 'v0.1.0', from: rp.git('rev-parse', 'v0.1.0') });
    // The copy on main of v0.2.0's commit: its notes start at v0.1.0 too.
    const b2 = rewrite(rp, b);
    expect(rp.g.releaseBefore(b2)?.tag).toBe('v0.1.0');
    const c = rp.commit('fix: three');
    expect(rp.g.releaseBefore(c)).toEqual({ tag: 'v0.2.0', from: b2 });
  });

  it('a tag whose content main lacks is refused, saying so', async () => {
    const { f, rp, ctx, released } = setup();
    rp.commit('feat: one');
    released('v0.1.0');
    const b = rp.commit('feat: two');
    released('v0.2.0');
    // Rewritten with another subject: not the same commit, so no stand-in.
    rewrite(rp, b, 'feat: two, reworded');
    const c = rp.commit('fix: three');
    f.state.runs.push(run({ head_sha: c }));
    await expect(r.version(ctx)).rejects.toThrow(
      /v0.2.0 \(\w+\) isn't on main, and main has no commit/,
    );
    await expect(r.version(ctx, c)).rejects.toThrow(/v0.2.0 \(\w+\) isn't on main/);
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
  it('draft: the release with its text, unseen until publish; a rerun keeps it', async () => {
    const { f, rp, ctx, gh } = setup();
    rp.commit('feat: one');
    rp.git('tag', 'v0.1.0');
    const b = rp.commit('feat: the new thing');
    await r.draft(ctx, b, 'v0.2.0', 'ghcr.io/o/r', 26);
    const rel = f.state.releases[0]!;
    expect(rel).toMatchObject({ draft: true, target_commitish: b, name: 'ensydo 0.2.0' });
    expect(rel.body).toMatch(/`ghcr\.io\/o\/r:0\.2\.0`/);
    expect(rel.body).toMatch(/https:\/\/github\.com\/o\/r\/blob\/main\/deploy\/README\.md/);
    expect(rel.body).toMatch(/## Changes since v0.1.0\n\n[\s\S]*the new thing/);
    expect(rel.body).toMatch(/^## Get Ensydo 0\.2\.0\n/);
    expect(rel.body).toMatch(/\n\nensydo-android: 26\nensydo-build: 2\n\n<\/details>$/);
    // Not GitHub's "latest" before its files are there (S13 of the review before going public).
    expect(rel.make_latest).toBe('false');
    expect(f.state.refs['refs/tags/v0.2.0']).toBeUndefined();
    expect(await gh.release('v0.2.0')).toBeNull();
    await r.draft(ctx, b, 'v0.2.0', 'ghcr.io/o/r');
    expect(f.state.releases).toHaveLength(1);
  });

  it("draft: an earlier run's draft goes, other releases stay", async () => {
    const { f, rp, ctx } = setup();
    const a = rp.commit('feat: one');
    const b = rp.commit('feat: two');
    await r.draft(ctx, a, 'v0.1.0', 'ghcr.io/o/r');
    await r.draft(ctx, a, 'v0.9.0', 'ghcr.io/o/r');
    await r.extension(ctx, a, extDir());
    // One made by hand (its text isn't the workflow's) stays.
    f.state.releases.push({
      id: 999,
      tag_name: 'v1.0.0',
      name: 'by hand',
      body: 'notes',
      prerelease: false,
      draft: true,
      target_commitish: a,
      assets: [],
    });
    await r.draft(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    expect(f.state.releases.map((x) => [x.tag_name, x.draft, x.target_commitish])).toEqual([
      ['v0.1.0', true, b],
      ['extension', false, a],
      ['v1.0.0', true, a],
    ]);
  });

  it('draft and publish on a published release (a rerun after it) change nothing but latest', async () => {
    const { f, rp, ctx, logs, released } = setup();
    const a = rp.commit('feat: one');
    released('v0.1.0');
    await r.draft(ctx, a, 'v0.1.0', 'ghcr.io/o/r');
    expect(logs).toContain('v0.1.0 is published already (a rerun)');
    await r.publish(ctx, a, 'v0.1.0');
    expect(f.state.releases).toMatchObject([{ draft: false, make_latest: 'true' }]);
  });

  it('tag and publish: only the draft of the commit, tagged', async () => {
    const { f, rp, ctx } = setup();
    const a = rp.commit('feat: one');
    const b = rp.commit('feat: two');
    await expect(r.tag(ctx, a, 'v0.1.0')).rejects.toThrow(/no release or draft v0.1.0 of/);
    await r.draft(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    await expect(r.tag(ctx, a, 'v0.1.0')).rejects.toThrow(/not tagging it/);
    await expect(r.publish(ctx, b, 'v0.1.0')).rejects.toThrow(/v0.1.0 is not there/);
    f.state.refs['refs/tags/v0.1.0'] = a;
    await expect(r.publish(ctx, b, 'v0.1.0')).rejects.toThrow(/v0.1.0 is on/);
    await expect(r.publish(ctx, a, 'v0.1.0')).rejects.toThrow(/no draft v0.1.0 of/);
    expect(f.state.releases[0]!.draft).toBe(true);
    delete f.state.refs['refs/tags/v0.1.0'];
    await r.tag(ctx, b, 'v0.1.0');
    await r.publish(ctx, b, 'v0.1.0');
    // Published first, then the latest (GitHub makes no draft the latest).
    expect(f.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(2);
    expect(f.state.releases[0]).toMatchObject({ draft: false, make_latest: 'true' });
  });

  it("a rerun of an older run doesn't touch a newer run's draft of the same version", async () => {
    const { f, rp, ctx } = setup();
    const a = rp.commit('feat: one');
    const b = rp.commit('feat: two');
    await r.draft(ctx, a, 'v0.1.0', 'ghcr.io/o/r');
    await r.draft(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    const dir = mkdtempSync(join(tmpdir(), 'att-'));
    writeFileSync(join(dir, 'a.apk'), 'one');
    // Run a's "Re-run failed jobs": its draft is gone, b's stays as it is, nothing is tagged.
    await expect(r.attach(ctx, 'v0.1.0', [join(dir, 'a.apk')], a)).rejects.toThrow(
      /no release v0.1.0/,
    );
    await expect(r.tag(ctx, a, 'v0.1.0')).rejects.toThrow(/not tagging it/);
    expect(f.state.releases).toMatchObject([{ target_commitish: b, assets: [] }]);
    expect(f.state.refs['refs/tags/v0.1.0']).toBeUndefined();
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
    await r.draft(ctx, b, 'v0.1.0', 'ghcr.io/o/r');
    await r.attach(ctx, 'v0.1.0', ['/x/a.apk']);
    await r.tag(ctx, b, 'v0.1.0');
    await r.publish(ctx, b, 'v0.1.0');
    expect(f.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    expect(logs.join('\n')).toMatch(/DRY: no release v0.1.0/);
    expect(logs.join('\n')).toMatch(/DRY: would publish the draft v0.1.0/);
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

  it("native: its own rolling pre-release; the old version's files go; no version release is touched", async () => {
    const { f, rp, ctx, logs, released } = setup();
    const dir = mkdtempSync(join(tmpdir(), 'native-'));
    const build = (v: string, c: string) => {
      for (const f of readdirSync(dir)) rmSync(join(dir, f));
      for (const ext of ['.apk', '.aab', '-mapping.txt.gz'])
        writeFileSync(join(dir, `ensydo-native-${v}-${c}${ext}`), 'x');
    };
    rp.commit('feat: one');
    released('v1.2.0');
    const version = f.state.releases[0]!;
    version.assets.push({
      id: 900,
      name: 'ensydo-1.2.0-aaaaaaa-play.apk',
      url: 'u',
      browser_download_url: 'b',
    });
    build('1.2.0', 'aaaaaaa');
    await r.nativeApp(ctx, 'a'.repeat(40), dir);
    const rel = f.state.releases.find((x) => x.tag_name === 'native')!;
    expect(rel).toMatchObject({
      name: 'Native Android app 1.2.0',
      prerelease: true,
      make_latest: 'false',
      target_commitish: 'a'.repeat(40),
    });
    expect(rel.body).toContain('1.2.0');
    expect(rel.body).toContain('aaaaaaa');
    expect(rel.assets.map((a) => a.name).sort()).toEqual([
      'ensydo-native-1.2.0-aaaaaaa-mapping.txt.gz',
      'ensydo-native-1.2.0-aaaaaaa.aab',
      'ensydo-native-1.2.0-aaaaaaa.apk',
    ]);
    // The next version replaces the files; the version release keeps its own APK and nothing else.
    build('1.3.0', 'bbbbbbb');
    await r.nativeApp(ctx, 'b'.repeat(40), dir);
    expect(f.state.releases.filter((x) => x.tag_name === 'native')).toHaveLength(1);
    const next = f.state.releases.find((x) => x.tag_name === 'native')!;
    expect(next.name).toBe('Native Android app 1.3.0');
    expect(next.assets.map((a) => a.name).sort()).toEqual([
      'ensydo-native-1.3.0-bbbbbbb-mapping.txt.gz',
      'ensydo-native-1.3.0-bbbbbbb.aab',
      'ensydo-native-1.3.0-bbbbbbb.apk',
    ]);
    expect(version.tag_name).toBe('v1.2.0');
    expect(version.assets.map((a) => a.name)).toEqual(['ensydo-1.2.0-aaaaaaa-play.apk']);
    // A rerun of the same build, and an older one that must not replace a newer.
    await r.nativeApp(ctx, 'b'.repeat(40), dir);
    expect(f.state.releases.find((x) => x.tag_name === 'native')!.assets).toHaveLength(3);
    build('1.2.5', 'ccccccc');
    await r.nativeApp(ctx, 'c'.repeat(40), dir);
    expect(logs.at(-1)).toMatch(/1.3.0\) is newer than 1.2.5, keeping it/);
    expect(f.state.releases.find((x) => x.tag_name === 'native')!.name).toBe(
      'Native Android app 1.3.0',
    );
  });

  it('native: stops on a directory without its files, or with two versions', async () => {
    const { ctx } = setup();
    const dir = mkdtempSync(join(tmpdir(), 'native-'));
    await expect(r.nativeApp(ctx, 'a'.repeat(40), dir)).rejects.toThrow(/no ensydo-native/);
    writeFileSync(join(dir, 'ensydo-native-1.0.0-aaaaaaa.apk'), 'x');
    writeFileSync(join(dir, 'ensydo-native-1.1.0-bbbbbbb.apk'), 'x');
    await expect(r.nativeApp(ctx, 'a'.repeat(40), dir)).rejects.toThrow(/several versions/);
  });

  it("wear: no module, no watch build; the code is the phone's plus the offset", async () => {
    const { rp, ctx, out } = setup();
    const a = rp.commit('feat: one');
    await r.wearStep(ctx, a, 'v0.1.0', 3000);
    expect(out).toEqual({ build: 'false', code: '100003000' });
  });

  it("wear: a draft's watch app doesn't count as released", async () => {
    const { f, rp, ctx, out } = setup();
    mkdirSync(join(rp.dir, 'apps/android/android/wear'), { recursive: true });
    writeFileSync(join(rp.dir, 'apps/android/android/wear/build.gradle'), 'x');
    rp.git('add', '-A');
    const a = rp.commit('feat: watch');
    f.state.releases.push({
      id: 1,
      tag_name: 'v0.1.0',
      name: '',
      body: '',
      prerelease: false,
      draft: true,
      target_commitish: a,
      assets: [{ id: 2, name: 'ensydo-0.1.0-abcdef0-wear.apk', url: '', browser_download_url: '' }],
    });
    await r.wearStep(ctx, a, 'v0.1.0', 5);
    expect(out.build).toBe('true');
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

describe('minAndroid', () => {
  const native = (id: string, gradle: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'min-android-'));
    mkdirSync(join(dir, 'app'));
    writeFileSync(join(dir, 'gradle.properties'), `a=b\nensydoAppId=${id}\n`);
    writeFileSync(join(dir, 'app/build.gradle'), gradle);
    return dir;
  };

  it('is the native app’s minSdk once it ships as Ensydo', () => {
    const gradle = 'android {\n    defaultConfig {\n        minSdk 26\n';
    expect(r.minAndroid(native('com.ensydo.app', gradle))).toBe(26);
    expect(r.minAndroid(native('com.ensydo.nativeapp', gradle))).toBeUndefined();
    expect(() => r.minAndroid(native('com.ensydo.app', 'android {'))).toThrow('no minSdk');
  });

  it('reads this repo’s own files', () => {
    const files = join(import.meta.dirname, '../../../apps/android/native');
    const switched = native(
      'com.ensydo.app',
      readFileSync(join(files, 'app/build.gradle'), 'utf8'),
    );
    expect(r.minAndroid(switched)).toBeGreaterThanOrEqual(26);
    expect(() => r.minAndroid()).not.toThrow();
  });
});
