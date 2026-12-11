import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import type { CiState, Gitea, Release, Status } from './gitea.ts';
import * as steps from './steps.ts';

/** A throwaway repo: `commit(subject)` returns the new commit's SHA. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'release-test-'));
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
  const commit = (subject: string, body = '') => {
    run('commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []));
    return run('rev-parse', 'HEAD');
  };
  /** A commit that writes these files (path → content). */
  const change = (files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    run('add', '-A');
    return commit(`chore: ${Object.keys(files).join(' ')}`);
  };
  return { dir, run, commit, change, git: new Git(dir) };
}

/** Gitea as the steps use it, in memory; `writes` records what they'd change. */
class FakeGitea {
  web = 'https://gitea.test/o/r';
  ciState: CiState[] = ['success'];
  gates: Record<string, Status> = {};
  /** Statuses of single commits (sha → context → status), before `gates`, which all commits have. */
  at: Record<string, Record<string, Status>> = {};
  rels: Release[] = [];
  writes: string[] = [];
  async ci() {
    return this.ciState.length > 1 ? this.ciState.shift()! : this.ciState[0]!;
  }
  async status(sha: string, ctx: string) {
    return this.at[sha]?.[ctx] ?? this.gates[ctx] ?? null;
  }
  async statuses(sha: string) {
    return Object.values({ ...this.gates, ...this.at[sha] });
  }
  /** Tags Gitea has: name → commit. */
  tags: Record<string, string> = {};
  /** The next write fails with this, after doing its change when `done`. */
  failNext: { error: string; done: boolean } | null = null;
  async write(method: string, path: string, data?: unknown) {
    this.writes.push(`${method} ${path}${data ? ' ' + JSON.stringify(data) : ''}`);
    const fail = this.failNext;
    this.failNext = null;
    if (path === '/tags') {
      const { tag_name, target } = data as { tag_name: string; target: string };
      if (this.tags[tag_name]) throw new Error(`POST /tags: 409 tag ${tag_name} exists`);
      if (!fail || fail.done) this.tags[tag_name] = target;
    }
    if (fail) throw new Error(fail.error);
    return { id: 0 };
  }
  async upload(id: number, file: string) {
    this.writes.push(`UPLOAD ${id} ${file.split('/').pop()}`);
  }
  async release(tag: string) {
    return this.rels.find((r) => r.tag_name === tag) ?? null;
  }
  async releases() {
    return this.rels;
  }
  head = '';
  runs: Record<string, string> = {};
  async get(path: string) {
    if (path === '/branches/main') return { commit: { id: this.head } };
    throw new Error(`no GET ${path}`);
  }
  async find(path: string) {
    const t = /^\/tags\/(.+)$/.exec(path)?.[1];
    if (t) return this.tags[t] ? { name: t, commit: { sha: this.tags[t] } } : null;
    const id = /\/actions\/runs\/(\d+)$/.exec(path)?.[1];
    return id && this.runs[id] ? { status: this.runs[id] } : null;
  }
}

const gate = (status: string): Status => ({
  context: '',
  status,
  description: '',
  target_url: 'https://run',
});
const rel = (id: number, tag: string, assets: string[] = [], name = tag): Release => ({
  id,
  tag_name: tag,
  name,
  body: '',
  prerelease: false,
  assets: assets.map((n, i) => ({ id: id * 100 + i, name: n })),
});

let r: ReturnType<typeof repo>;
let gitea: FakeGitea;
let out: Record<string, string>;
let lines: string[];
const ctx = (): steps.Ctx => ({
  git: r.git,
  gitea: gitea as unknown as Gitea,
  output: (k, v) => (out[k] = v),
  log: (l) => lines.push(l),
  sleep: async () => {},
});

beforeEach(() => {
  r = repo();
  gitea = new FakeGitea();
  out = {};
  lines = [];
});

describe('version', () => {
  it('works out the version and outputs the gates it passed', async () => {
    r.commit('feat: one');
    r.run('tag', 'v0.1.0');
    r.commit('fix: two');
    const sha = r.commit('feat(web): three');
    gitea.gates = { e2e: gate('success') };
    expect(await steps.version(ctx())).toBe('0.2.0');
    expect(out).toEqual({
      sha,
      version: '0.2.0',
      tag: 'v0.2.0',
      e2e: 'success',
      visual: 'missing',
    });
  });

  it('releases an older commit of main when asked, and waits for a running CI', async () => {
    r.commit('feat: one');
    r.run('tag', 'v0.1.0');
    const fix = r.commit('fix: two');
    r.commit('feat: three');
    gitea.ciState = ['pending', 'pending', 'success'];
    expect(await steps.version(ctx(), fix)).toBe('0.1.1');
    expect(lines).toContain(`CI on ${fix.slice(0, 7)} is green`);
  });

  it.each([
    ['nothing new', (s: string) => s, /nothing to release: v0.1.0/],
    ['an unknown commit', () => 'nope', /unknown commit nope/],
  ])('refuses %s', async (_, pick, why) => {
    const sha = r.commit('feat: one');
    r.run('tag', 'v0.1.0');
    await expect(steps.version(ctx(), pick(sha))).rejects.toThrow(why);
  });

  it('refuses a commit older than the last release, or off main', async () => {
    const old = r.commit('feat: one');
    r.commit('feat: two');
    r.run('tag', 'v0.1.0');
    await expect(steps.version(ctx(), old)).rejects.toThrow(/is older than v0.1.0/);
    r.run('checkout', '-q', '-b', 'side', old);
    const side = r.commit('feat: side');
    r.run('checkout', '-q', 'main');
    await expect(steps.version(ctx(), side)).rejects.toThrow(/isn't on main/);
  });

  // P90QCkU0: main's release.yaml on an older commit called scripts it didn't have (0.647.0 and
  // 0.648.0 shipped without an APK). The run releases the commit its workflow is from.
  it("refuses a commit that isn't the run's own, and checks main against the ref given", async () => {
    r.commit('feat: one');
    r.run('tag', 'v0.1.0');
    const old = r.commit('fix: two');
    const head = r.commit('feat: three');
    await expect(steps.version(ctx(), old, { workflow: head })).rejects.toThrow(
      /release.yaml is .*'s, not .*'s: dispatch it at a branch on/,
    );
    // The run on its own commit: HEAD is that commit (release.yaml checks out github.sha), main is
    // origin/main.
    r.run('update-ref', 'refs/remotes/origin/main', head);
    r.run('checkout', '-q', '--detach', old);
    expect(await steps.version(ctx(), '', { main: 'origin/main', workflow: old })).toBe('0.1.1');
    expect(out.sha).toBe(old);
    expect(await steps.version(ctx(), old, { main: 'origin/main', workflow: old })).toBe('0.1.1');
    // Off main
    const side = r.commit('feat: side');
    await expect(
      steps.version(ctx(), side, { main: 'origin/main', workflow: side }),
    ).rejects.toThrow(/isn't on main/);
  });

  it('takes the newest tag by version, not by date', async () => {
    r.commit('feat: one');
    r.run('tag', 'v0.10.0');
    r.commit('fix: two');
    r.run('tag', 'v0.9.0');
    r.commit('fix: three');
    expect(await steps.version(ctx())).toBe('0.10.1');
  });

  it.each([
    [['failure'], /CI on .* is red/],
    [['missing'], /CI never ran/],
    [['pending'], /still running after 30 min/],
  ] as [CiState[], RegExp][])('refuses CI %j', async (state, why) => {
    r.commit('feat: one');
    gitea.ciState = state;
    await expect(steps.version(ctx())).rejects.toThrow(why);
  });
});

describe('needed', () => {
  const sha = 'a'.repeat(40);
  const at = (status: string, run = 7): Status => ({
    ...gate(status),
    target_url: `https://gitea.test/o/r/actions/runs/${run}`,
  });

  it('runs when there is no status, or a red one', async () => {
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(true);
    expect(out.run).toBe('true');
    gitea.gates.motion = at('failure');
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(true);
    expect(lines.at(-1)).toContain('failure before');
  });

  it("doesn't when the commit passed already", async () => {
    gitea.gates.motion = at('success');
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(false);
    expect(out.run).toBe('false');
  });

  it("waits for another run that's at it, and takes its result", async () => {
    gitea.gates.motion = at('pending');
    gitea.runs['7'] = 'in_progress';
    let slept = 0;
    const c = {
      ...ctx(),
      sleep: async () => {
        if (++slept === 3) gitea.gates.motion = at('success');
      },
    };
    expect(await steps.needed(c, sha, 'motion')).toBe(false);
    expect(slept).toBe(3);
  });

  it('runs when the pending run is its own, has ended, or takes too long', async () => {
    gitea.gates.motion = at('pending');
    expect(await steps.needed(ctx(), sha, 'motion', { self: '7' })).toBe(true);
    gitea.runs['7'] = 'completed';
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(true);
    expect(lines.at(-1)).toContain('ended without a result');
    gitea.runs['7'] = 'waiting';
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(true);
    expect(lines.at(-1)).toContain('after 45 min');
    gitea.gates.motion = { ...gate('pending'), target_url: '' };
    expect(await steps.needed(ctx(), sha, 'motion')).toBe(true);
  });

  it('with newest, skips a commit that main has moved past', async () => {
    gitea.head = 'b'.repeat(40);
    expect(await steps.needed(ctx(), sha, 'motion', { newest: true })).toBe(false);
    expect(lines.at(-1)).toContain('main is at bbbbbbb');
    gitea.head = sha;
    expect(await steps.needed(ctx(), sha, 'motion', { newest: true })).toBe(true);
  });

  describe("main's push-time run waits for the land queue first (LQyield)", () => {
    /** A wait for landings that takes `waited` ms, running `meanwhile` during it. */
    const landings = (waited: number, late = false, meanwhile = () => {}) => {
      const calls: number[] = [];
      const fn = async () => {
        calls.push(1);
        meanwhile();
        return { waited, late };
      };
      return Object.assign(fn, { calls });
    };

    it("waits, then runs when the commit is still main's newest", async () => {
      gitea.head = sha;
      const l = landings(12 * 60_000);
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(true);
      expect(l.calls.length).toBe(1);
      expect(out.run).toBe('true');
    });

    it('stands down when main moved on during the wait (the newer push runs after it)', async () => {
      gitea.head = sha;
      const l = landings(12 * 60_000, false, () => (gitea.head = 'b'.repeat(40)));
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(false);
      expect(lines.at(-1)).toContain('main is at bbbbbbb now, its run checks that');
      expect(out.run).toBe('false');
    });

    it("takes the result of a run that started during the wait (a release's)", async () => {
      gitea.head = sha;
      const l = landings(12 * 60_000, false, () => (gitea.gates.motion = gate('success')));
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(false);
      expect(lines.at(-1)).toContain('passed already');
    });

    it('after the whole wait it runs even though main moved on (no starving)', async () => {
      gitea.head = sha;
      const l = landings(30 * 60_000, true, () => (gitea.head = 'b'.repeat(40)));
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(true);
      expect(lines).toContain(
        'motion on aaaaaaa: main is at bbbbbbb now, but this run waited long enough: checking this one, the newest has no image yet',
      );
      expect(out.sha).toBe(sha);
    });

    it("after the whole wait it checks main's newest when that has its image, as e2e-main does", async () => {
      // 8c871fec got motion, 0aabcd4b (the newest then) e2e: neither had both, nothing to release.
      const b = 'b'.repeat(40);
      gitea.head = sha;
      gitea.at[b] = { 'CI / image (push)': { ...gate('success'), context: 'CI / image (push)' } };
      const l = landings(30 * 60_000, true, () => (gitea.head = b));
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(true);
      expect(lines).toContain(
        'motion on aaaaaaa: main is at bbbbbbb now, but this run waited long enough: checking bbbbbbb, its image is there',
      );
      expect(out).toMatchObject({ run: 'true', sha: b });
      // The newest passed already (its own run got there first): nothing to do.
      gitea.at[b]!.motion = gate('success');
      gitea.head = sha;
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(false);
      expect(out).toMatchObject({ run: 'false', sha: b });
    });

    it("doesn't wait for a run that stands down anyway, and decides once without a wait", async () => {
      gitea.head = 'b'.repeat(40);
      const l = landings(12 * 60_000);
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(false);
      gitea.head = sha;
      gitea.gates.motion = gate('success');
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: l })).toBe(false);
      expect(l.calls.length).toBe(0);
      // An empty queue (or one it can't read): no wait, the first decision stands.
      delete gitea.gates.motion;
      const none = landings(0, false, () => (gitea.head = 'c'.repeat(40)));
      expect(await steps.needed(ctx(), sha, 'motion', { newest: true, landings: none })).toBe(true);
    });
  });
});

describe('carry', () => {
  const passed = (run: number, hoursAgo = 1): Status => ({
    ...gate('success'),
    target_url: `https://gitea.test/o/r/actions/runs/${run}`,
    created_at: new Date(Date.now() - hoursAgo * 3600_000).toISOString(),
  });
  const statusWrites = () => gitea.writes.filter((w) => w.startsWith('POST /statuses/'));

  it('takes over the pass of the commit before when nothing the check sees changed', async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { motion: passed(40) };
    r.change({ 'apps/server/src/x.ts': '1', 'docs/x.md': '1' });
    const b = r.change({ 'apps/web/e2e/x.spec.ts': '1', 'apps/cli/src/y.ts': '1' });
    expect(await steps.needed(ctx(), b, 'motion')).toBe(false);
    expect(out.run).toBe('false');
    expect(statusWrites()).toEqual([
      `POST /statuses/${b} ${JSON.stringify({
        state: 'success',
        context: 'motion',
        description: `same as ${a.slice(0, 7)} for it (nothing it sees changed), which passed; all of it`,
        target_url: 'https://gitea.test/o/r/actions/runs/40',
      })}`,
    ]);
  });

  it('runs when something it sees changed since the newest pass, even under a red commit', async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { motion: passed(40), e2e: passed(41) };
    const b = r.change({ 'apps/web/src/a.ts': '2' });
    gitea.at[b] = { motion: gate('failure') };
    const c = r.change({ 'docs/x.md': '1' });
    expect(await steps.needed(ctx(), c, 'motion')).toBe(true);
    expect(lines).toContain(
      `motion on ${c.slice(0, 7)}: changed since ${a.slice(0, 7)}, which passed: apps/web/src/a.ts`,
    );
    // The server: e2e sees it, motion doesn't.
    const d = r.change({ 'apps/server/src/x.ts': '1' });
    gitea.at[c] = { motion: passed(42) };
    expect(await steps.carry(ctx(), d, 'motion')).toBe(c);
    expect(await steps.carry(ctx(), d, 'e2e')).toBe(null);
    expect(statusWrites()).toHaveLength(1);
  });

  it('compares trees: a change and its revert carry the pass from before them', async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { e2e: passed(40) };
    r.change({ 'apps/web/src/a.ts': '2' });
    const c = r.change({ 'apps/web/src/a.ts': '1' });
    expect(await steps.carry(ctx(), c, 'e2e')).toBe(a);
  });

  it('carries nothing without an earlier pass, without the history, or for an unknown check', async () => {
    r.change({ 'apps/web/src/a.ts': '1' });
    const b = r.change({ 'docs/x.md': '1' });
    expect(await steps.carry(ctx(), b, 'e2e')).toBe(null);
    expect(lines.at(-1)).toContain('no pass in the 50 commits before it');
    expect(await steps.carry(ctx(), 'f'.repeat(40), 'e2e')).toBe(null);
    expect(lines.at(-1)).toContain('no history before it here');
    gitea.at[b] = { other: passed(1) };
    expect(await steps.carry(ctx(), b, 'other')).toBe(null);
    expect(gitea.writes).toEqual([]);
  });

  it('runs for real once a day: a pass over a day old, or of unknown age, is not carried', async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { motion: passed(40, 25) };
    const b = r.change({ 'docs/x.md': '1' });
    expect(await steps.carry(ctx(), b, 'motion')).toBe(null);
    expect(lines.at(-1)).toContain('over a day old, running it');
    gitea.at[a] = { motion: { ...passed(40), created_at: undefined } };
    expect(await steps.carry(ctx(), b, 'motion')).toBe(null);
    gitea.at[a] = { motion: passed(40, 23) };
    expect(await steps.carry(ctx(), b, 'motion')).toBe(a);
  });

  it("carries only a real run's pass, so a chain of carries can't keep an old pass alive", async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { motion: passed(40, 25) };
    const b = r.change({ 'docs/x.md': '1' });
    // b's pass was carried from a an hour ago: its age isn't a's.
    gitea.at[b] = {
      motion: { ...passed(40), description: `same as ${a.slice(0, 7)} for it, which passed` },
    };
    const c = r.change({ 'docs/y.md': '1' });
    expect(await steps.carry(ctx(), c, 'motion')).toBe(null);
    expect(lines.at(-1)).toContain(`the last real pass (${a.slice(0, 7)}) is over a day old`);
  });

  it('a push of a /dev lab alone carries every pass; with a part the app uses, it runs (1ur0Fwd4)', async () => {
    const a = r.change({ 'apps/web/src/lib/x.svelte': '1' });
    gitea.at[a] = { e2e: passed(40), visual: passed(41), motion: passed(42) };
    const b = r.change({
      'apps/web/src/routes/dev/list-look/+page.svelte': '1',
      'apps/web/src/routes/dev/list-look/samples.ts': '1',
      'apps/web/src/lib/dev-labs.ts': '1',
    });
    for (const check of ['e2e', 'visual', 'motion'])
      expect(await steps.carry(ctx(), b, check), check).toBe(a);
    expect(statusWrites()).toHaveLength(3);
    expect(statusWrites()[0]).toContain(`same as ${a.slice(0, 7)} for it`);
    // The same lab with a shared component it changed on the way: every check runs.
    const c = r.change({
      'apps/web/src/routes/dev/list-look/+page.svelte': '2',
      'apps/web/src/lib/x.svelte': '2',
    });
    for (const check of ['e2e', 'visual', 'motion'])
      expect(await steps.carry(ctx(), c, check), check).toBe(null);
    expect(lines.at(-1)).toContain('apps/web/src/lib/x.svelte');
    expect(lines.at(-1)).not.toContain('routes/dev');
    // A lab a spec opens (e2e-motion's row-details on /dev/row-wrap) runs too.
    gitea.at[c] = { motion: passed(43) };
    const d = r.change({ 'apps/web/src/routes/dev/row-wrap/+page.svelte': '1' });
    expect(await steps.carry(ctx(), d, 'motion')).toBe(null);
  });

  it("doesn't carry over a red or pending result of the commit itself", async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    gitea.at[a] = { motion: passed(40) };
    const b = r.change({ 'docs/x.md': '1' });
    gitea.at[b] = { motion: gate('failure') };
    expect(await steps.needed(ctx(), b, 'motion')).toBe(true);
    expect(gitea.writes).toEqual([]);
  });

  it("a release's version step carries the gates, which then skip", async () => {
    const a = r.change({ 'apps/web/src/a.ts': '1' });
    r.run('tag', 'v0.1.0');
    gitea.at[a] = { e2e: passed(40), visual: passed(41) };
    r.change({ 'apps/android/x.kt': '1' });
    const c = r.change({ 'apps/web/e2e/x.spec.ts': '1' });
    await steps.version(ctx());
    expect(out).toMatchObject({ sha: c, e2e: 'missing', visual: 'success' });
    expect(statusWrites()).toHaveLength(1);
    expect(statusWrites()[0]).toContain('"context":"visual"');
  });

  it("every check sees the app's code and its build", () => {
    const app = [
      'apps/web/src/lib/x.svelte',
      'apps/web/src/lib/x.ts',
      'apps/web/static/x.svg',
      'apps/web/vite.config.ts',
      'apps/web/package.json',
      'apps/web/e2e/helpers.ts',
      'packages/core/src/x.ts',
      'packages/client/src/x.ts',
      'patches/svelte@5.57.2.patch',
      'pnpm-lock.yaml',
      'package.json',
      'Dockerfile',
      'dev/compose.e2e.yaml',
      'dev/e2e.Dockerfile',
      'dev/gate.sh',
      'new-folder/x.ts',
    ];
    for (const [check, unseen] of Object.entries(steps.UNSEEN))
      for (const f of app)
        expect(
          unseen.some((re) => re.test(f)),
          `${check}: ${f}`,
        ).toBe(false);
    const sees = (check: string, f: string) => !steps.UNSEEN[check]!.some((re) => re.test(f));
    expect(sees('e2e', 'apps/server/src/x.ts')).toBe(true);
    expect(sees('visual', 'apps/server/src/x.ts')).toBe(true);
    expect(sees('motion', 'apps/server/src/x.ts')).toBe(false);
    expect(sees('e2e', 'apps/cli/src/x.ts')).toBe(true);
    expect(sees('e2e', 'apps/web/e2e/x.spec.ts')).toBe(true);
    expect(sees('visual', 'apps/web/e2e/x.spec.ts')).toBe(false);
    expect(sees('visual', 'apps/web/e2e-motion/x.spec.ts')).toBe(true);
    expect(sees('motion', 'apps/web/e2e-motion/x.spec.ts')).toBe(true);
    expect(sees('e2e', 'apps/web/e2e-motion/x.spec.ts')).toBe(false);
    for (const check of ['e2e', 'visual', 'motion'])
      expect(sees(check, `.gitea/workflows/${check}.yaml`), check).toBe(true);
    expect(sees('visual', '.gitea/workflows/motion.yaml')).toBe(true);
    // The accessibility check runs in the screenshots (BJoidY8h); its nightly run gates nothing.
    expect(sees('visual', 'apps/web/e2e-screenshots/axe.ts')).toBe(true);
    for (const check of ['e2e', 'visual', 'motion'])
      expect(sees(check, '.gitea/workflows/a11y-nightly.yaml'), check).toBe(false);
  });
});

describe('ciCarry', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);

  it("carries over a green dev-check on the commit itself, and only that commit's", async () => {
    gitea.at[A] = { [steps.DEV_CHECK]: { ...gate('success'), context: steps.DEV_CHECK } };
    expect(await steps.ciCarry(ctx(), A)).toBe(true);
    expect(out).toEqual({ carried: 'true' });
    expect(await steps.ciCarry(ctx(), B)).toBe(false);
    expect(out).toEqual({ carried: 'false' });
  });

  it("checks in full on anything but success, or when the statuses can't be read", async () => {
    for (const s of ['failure', 'pending', 'error']) {
      gitea.at[A] = { [steps.DEV_CHECK]: { ...gate(s), context: steps.DEV_CHECK } };
      expect(await steps.ciCarry(ctx(), A)).toBe(false);
    }
    // Other green statuses say nothing about check and unit.
    gitea.at[A] = { e2e: { ...gate('success'), context: 'e2e' } };
    expect(await steps.ciCarry(ctx(), A)).toBe(false);
    gitea.status = async () => {
      throw new Error('GET /commits: 500');
    };
    expect(await steps.ciCarry(ctx(), A)).toBe(false);
    expect(out).toEqual({ carried: 'false' });
    expect(lines.join('\n')).toMatch(/couldn't read .*500/);
  });
});

describe('tag', () => {
  it('tags only when every gate is green', async () => {
    gitea.gates = { e2e: gate('success'), visual: gate('failure') };
    await expect(steps.tag(ctx(), 'abc1234', 'v1.0.0')).rejects.toThrow(/visual isn't green/);
    expect(gitea.writes).toEqual([]);
    gitea.gates.visual = gate('success');
    await steps.tag(ctx(), 'abc1234', 'v1.0.0');
    expect(gitea.writes).toEqual(['POST /tags {"tag_name":"v1.0.0","target":"abc1234"}']);
    expect(gitea.tags).toEqual({ 'v1.0.0': 'abc1234' });
  });

  it('counts the tag on this commit as done (a rerun, or a 5xx after Gitea made it)', async () => {
    gitea.gates = { e2e: gate('success'), visual: gate('success') };
    gitea.failNext = { error: 'POST /tags: 500 ', done: true };
    await steps.tag(ctx(), 'abc1234', 'v1.0.0');
    expect(lines.at(-1)).toBe('v1.0.0 is on abc1234 already');
    // The job run again: 409 from Gitea, the tag is ours.
    await steps.tag(ctx(), 'abc1234', 'v1.0.0');
    expect(lines.at(-1)).toBe('v1.0.0 is on abc1234 already');
  });

  it('fails when the tag is on another commit, or the write failed without a tag', async () => {
    gitea.gates = { e2e: gate('success'), visual: gate('success') };
    gitea.tags = { 'v1.0.0': 'fff9999' };
    await expect(steps.tag(ctx(), 'abc1234', 'v1.0.0')).rejects.toThrow(/409/);
    gitea.failNext = { error: 'POST /tags: 500 ', done: false };
    await expect(steps.tag(ctx(), 'abc1234', 'v2.0.0')).rejects.toThrow(/500/);
  });
});

describe('release', () => {
  it('writes the text with the changes since the last release and the build number last', async () => {
    r.commit('feat: one');
    r.run('tag', 'v0.1.0');
    r.commit('fix(web): two');
    const sha = r.commit('test: three');
    await steps.release(ctx(), sha, 'v0.1.1');
    expect(gitea.writes).toHaveLength(1);
    const body = (JSON.parse(gitea.writes[0]!.replace(/^POST \/releases /, '')) as { body: string })
      .body;
    expect(body).toContain(`ensydo 0.1.1, built from ${sha.slice(0, 7)}`);
    expect(body).toContain('## Changes since v0.1.0\n\n### Fixes\n\n- **web:** two\n');
    expect(body).toContain('And 1 internal change(s)');
    expect(body.endsWith('ensydo-build: 3')).toBe(true);
  });

  it('leaves an existing release alone (a rerun)', async () => {
    gitea.rels = [rel(1, 'v0.1.1')];
    await steps.release(ctx(), 'abc', 'v0.1.1');
    expect(gitea.writes).toEqual([]);
  });

  it('starts from the beginning without an earlier release', () => {
    const sha = r.commit('feat: first');
    expect(steps.releaseText({ git: r.git, web: 'w' }, sha, 'v0.1.0')).toContain(
      '## Changes since the start\n\n### Features\n\n- first',
    );
  });
});

describe('attach', () => {
  it('uploads each file, then deletes the old one of that name', async () => {
    gitea.rels = [rel(7, 'v1.0.0', ['ensydo.mjs', 'other.zip'])];
    await steps.attach(ctx(), 'v1.0.0', ['dist/ensydo.mjs', 'x/new.apk']);
    expect(gitea.writes).toEqual([
      'UPLOAD 7 ensydo.mjs',
      'DELETE /releases/7/assets/700',
      'UPLOAD 7 new.apk',
    ]);
  });

  it('fails without the release', async () => {
    await expect(steps.attach(ctx(), 'v9.0.0', ['f'])).rejects.toThrow(/no release v9.0.0/);
  });
});

describe('extension', () => {
  function build(version: string, files: string[]) {
    const dir = join(r.dir, 'ext');
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'dist/manifest.json'), JSON.stringify({ version }));
    for (const f of files) writeFileSync(join(dir, f), 'x');
    return dir;
  }

  it('makes the rolling release the first time', async () => {
    const dir = build('0.5.0.0', ['ensydo-extension.zip', 'ensydo-extension-firefox.zip']);
    gitea.rels = [];
    // The release exists once made: the fake hands it to attach.
    const write = gitea.write.bind(gitea);
    gitea.write = async (m, p, d) => {
      if (m === 'POST' && p === '/releases') gitea.rels.push(rel(9, 'extension'));
      return write(m, p, d);
    };
    await steps.extension(ctx(), 'abcdef123', dir);
    expect(gitea.writes[0]).toMatch(/^POST \/releases .*"tag_name":"extension","prerelease":true/);
    expect(gitea.writes.slice(1)).toEqual([
      'UPLOAD 9 ensydo-extension.zip',
      'UPLOAD 9 ensydo-extension-firefox.zip',
    ]);
  });

  it('updates it in place, and says when its .xpi is from an earlier version', async () => {
    const dir = build('0.6.0.0', ['ensydo-extension.zip']);
    gitea.rels = [
      rel(
        9,
        'extension',
        ['ensydo-extension.zip', 'ensydo-extension.xpi'],
        'Browser extension 0.5.0.0',
      ),
    ];
    await steps.extension(ctx(), 'abcdef123', dir);
    expect(gitea.writes[0]).toMatch(/^PATCH \/releases\/9 .*"name":"Browser extension 0.6.0.0"/);
    expect(gitea.writes[0]).toContain("It's from an earlier version.");
    expect(gitea.writes.slice(1)).toEqual([
      'UPLOAD 9 ensydo-extension.zip',
      'DELETE /releases/9/assets/900',
    ]);
  });

  it('keeps a newer one', async () => {
    const dir = build('0.5.0.0', ['ensydo-extension.zip']);
    gitea.rels = [rel(9, 'extension', [], 'Browser extension 0.10.0.0')];
    await steps.extension(ctx(), 'abc', dir);
    expect(gitea.writes).toEqual([]);
    expect(lines.at(-1)).toMatch(/newer than 0.5.0.0, keeping it/);
  });
});

describe('coverageMap', () => {
  it('makes the rolling pre-release e2e-coverage the first time, then replaces its map', async () => {
    const write = gitea.write.bind(gitea);
    gitea.write = async (m, p, d) => {
      if (m === 'POST' && p === '/releases') gitea.rels.push(rel(7, 'e2e-coverage'));
      return write(m, p, d);
    };
    await steps.coverageMap(ctx(), 'abcdef1234', '/tmp/x/e2e-coverage-map.json.gz');
    expect(gitea.writes[0]).toMatch(
      /^POST \/releases .*"name":"e2e coverage map abcdef1".*"tag_name":"e2e-coverage","prerelease":true/,
    );
    expect(gitea.writes[1]).toBe('UPLOAD 7 e2e-coverage-map.json.gz');

    gitea.rels = [rel(7, 'e2e-coverage', ['e2e-coverage-map.json.gz'])];
    gitea.writes = [];
    await steps.coverageMap(ctx(), '1234567890', 'e2e-coverage-map.json.gz');
    expect(gitea.writes[0]).toMatch(/^PATCH \/releases\/7 .*"target_commitish":"1234567890"/);
    expect(gitea.writes.slice(1)).toEqual([
      'UPLOAD 7 e2e-coverage-map.json.gz',
      'DELETE /releases/7/assets/700',
    ]);
  });

  it('takes only the map’s own file name (dev/affected-specs looks for it)', async () => {
    await expect(steps.coverageMap(ctx(), 'abc', '/tmp/map.json.gz')).rejects.toThrow(
      /must be named/,
    );
    expect(gitea.writes).toEqual([]);
  });
});

describe('prune', () => {
  it('deletes the version releases beyond the newest few, by version, not other releases', async () => {
    gitea.rels = ['v0.9.0', 'v0.10.0', 'extension', 'v0.10.1', 'v0.8.5', 'android-12'].map((t, i) =>
      rel(i + 1, t),
    );
    await steps.prune(ctx(), 2);
    expect(gitea.writes).toEqual(['DELETE /releases/1', 'DELETE /releases/5']);
  });

  it('compares versions numerically', () => {
    expect(steps.newer('0.10.0', '0.9.9')).toBe(true);
    expect(steps.newer('0.9.9', '0.10.0')).toBe(false);
    expect(steps.newer('1.0', '1.0.0')).toBe(false);
  });
});
