import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import type { Gitea, Status } from './gitea.ts';
import {
  ANDROID_NOT_WEBVIEW,
  ANDROID_WEBVIEW,
  androidNeeded,
  gitTree,
  newestImage,
  forPush,
  pickMotion,
  pickOutputs,
  PUSH_ONLY,
  PUSH_SPECS,
  surfaceOf,
  SURFACES,
  type Tree,
} from './motion-gating.ts';
import * as steps from './steps.ts';

const APP = 'apps/web/src/lib/components/app';
const MAIN_PANE = `${APP}/MainPane.svelte`;

/** A tree from importer lists (file → the files importing it). */
function tree(imports: Record<string, string[]>): Tree {
  return { importers: (p) => imports[p] ?? [] };
}

describe('pickMotion', () => {
  it('runs the runtime, shared code and routes in full', () => {
    const t = tree({});
    for (const f of [
      'apps/web/src/lib/motion/runtime/play.ts',
      'apps/web/src/lib/motion/rows.svelte.ts',
      // a habit's name, but motion code: shared
      'apps/web/src/lib/motion/habit-fold.ts',
      'apps/web/src/lib/motion-lab/scenarios.ts',
      `${APP}/FloatTaskCard.svelte`,
      'apps/web/src/routes/[...path]/+page.svelte',
      'apps/web/src/app.css',
      'apps/web/package.json',
      'pnpm-lock.yaml',
      'apps/web/e2e-motion/stage.ts',
      'apps/web/e2e-motion/motion.spec.ts',
    ])
      expect(pickMotion([f], t), f).toEqual({ all: f });
  });

  it('runs a surface file only its own surface uses: its smoke scenarios, no bug guards', () => {
    const t = tree({
      [`${APP}/HabitCheck.svelte`]: [`${APP}/HabitCard.svelte`, `${APP}/ListHabitRow.svelte`],
      [`${APP}/HabitCard.svelte`]: [`${APP}/HabitsPage.svelte`],
      [`${APP}/HabitsPage.svelte`]: [MAIN_PANE],
    });
    const p = pickMotion([`${APP}/HabitCheck.svelte`], t);
    // (habit-room.spec, sidebar-tool.spec: the nightly's and a release's.)
    expect(p).toEqual({ surfaces: ['habit'], specs: ['apps/web/e2e-motion/motion.spec.ts'] });
    expect(pickOutputs(p)).toEqual({
      scope: 'affected',
      surfaces: 'habit',
      specs: 'e2e-motion/motion.spec.ts',
    });
  });

  it('plays the push set at most on a push: the smoke scenarios and conform.spec', () => {
    const all = pickMotion(['apps/web/src/lib/motion/runtime/play.ts'], tree({}));
    expect(all).toEqual({ all: 'apps/web/src/lib/motion/runtime/play.ts' });
    expect(pickOutputs(forPush(all))).toEqual({
      scope: 'affected',
      surfaces: '',
      specs: 'e2e-motion/conform.spec.ts e2e-motion/motion.spec.ts',
    });
    // (Narrower picks stay as they are.)
    const one = { surfaces: [], specs: ['apps/web/e2e-motion/title-glide.spec.ts'] };
    expect(forPush(one)).toBe(one);
  });

  it('runs everything when a surface file reaches past its surface, however far up', () => {
    const t = tree({
      'apps/web/src/lib/habits.ts': ['apps/web/src/lib/prefs.svelte.ts'],
      [`${APP}/CalendarMini.svelte`]: [`${APP}/CalendarSidebar.svelte`],
      [`${APP}/CalendarSidebar.svelte`]: [`${APP}/DueEditor.svelte`],
    });
    expect(pickMotion(['apps/web/src/lib/habits.ts'], t)).toEqual({
      all: 'apps/web/src/lib/habits.ts (through apps/web/src/lib/prefs.svelte.ts)',
    });
    expect(pickMotion([`${APP}/CalendarMini.svelte`], t)).toEqual({
      all: `${APP}/CalendarMini.svelte (through ${APP}/DueEditor.svelte)`,
    });
  });

  it('runs a changed spec alone, and adds up surfaces; one shared file makes it all', () => {
    const t = tree({ [`${APP}/ActivityView.svelte`]: [MAIN_PANE] });
    const spec = 'apps/web/e2e-motion/title-glide.spec.ts';
    expect(pickMotion([spec], t)).toEqual({ surfaces: [], specs: [spec] });
    expect(pickOutputs(pickMotion([spec], t)).specs).toBe('e2e-motion/title-glide.spec.ts');
    expect(pickMotion([spec, `${APP}/ActivityView.svelte`], t)).toEqual({
      surfaces: ['activity'],
      specs: ['apps/web/e2e-motion/motion.spec.ts', spec],
    });
    expect(pickMotion([spec, `${APP}/ActivityView.svelte`, `${APP}/TaskRow.svelte`], t)).toEqual({
      all: `${APP}/TaskRow.svelte`,
    });
    expect(pickOutputs({ all: 'x' })).toEqual({ scope: 'all', surfaces: '', specs: '' });
  });

  it('places files by their path under the app’s lib only', () => {
    expect(surfaceOf(`${APP}/CalendarTimeGrid.svelte`)).toBe('calendar');
    expect(surfaceOf('apps/web/src/lib/calendar-page/plan.svelte.ts')).toBe('calendar');
    expect(surfaceOf('apps/web/src/lib/calendar-layout.ts')).toBe('calendar');
    expect(surfaceOf('apps/web/src/routes/habits/+page.svelte')).toBe(null);
    expect(surfaceOf(`${APP}/BoardView.svelte`)).toBe(null);
  });

  it('picks surfaces motion:check still has scenarios of, and specs that are there', async () => {
    // (Not a static import: this package's type check stays out of the app.)
    const root = join(import.meta.dirname, '../../..');
    const lab = join(root, 'apps/web/src/lib/motion-lab/scenarios.ts');
    const { SCENARIOS, onSurface } = (await import(/* @vite-ignore */ lab)) as {
      SCENARIOS: { id: string; viewport: string }[];
      onSurface: (s: unknown, words: readonly string[]) => boolean;
    };
    for (const word of SURFACES) {
      const on = SCENARIOS.filter((s) => onSurface(s, [word]));
      expect(new Set(on.map((s) => s.viewport)), `${word}'s scenarios`).toEqual(
        new Set(['desktop', 'phone']),
      );
    }
    // The emulator's specs (ANDROID_SEES), the push set and the ones named above.
    for (const spec of ['card-frames', 'keyboard-card', 'title-glide'])
      expect(existsSync(join(root, `apps/web/e2e-motion/${spec}.spec.ts`)), spec).toBe(true);
    for (const spec of PUSH_SPECS) expect(existsSync(join(root, spec)), spec).toBe(true);
  });
});

/** A throwaway repo: `change(files)` commits them and returns the SHA. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'gating-test-'));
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
  const change = (files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    run('add', '-A');
    run('commit', '-q', '--allow-empty', '-m', 'chore: x');
    return run('rev-parse', 'HEAD');
  };
  return { dir, run, change, git: new Git(dir) };
}

class FakeGitea {
  at: Record<string, Record<string, Status>> = {};
  writes: string[] = [];
  commits: { sha: string }[] = [];
  async status(sha: string, c: string) {
    return this.at[sha]?.[c] ?? null;
  }
  async statuses(sha: string) {
    return Object.values(this.at[sha] ?? {});
  }
  async write(method: string, path: string, data?: unknown) {
    this.writes.push(`${method} ${path} ${JSON.stringify(data)}`);
    return {};
  }
  async get(path: string) {
    if (path.startsWith('/commits?')) return this.commits;
    throw new Error(`no GET ${path}`);
  }
}

const st = (context: string, status: string, run = 1, ago = 60): Status => ({
  context,
  status,
  description: `${context} ${status}`,
  target_url: `https://run/${run}`,
  created_at: new Date(Date.now() - ago * 60_000).toISOString(),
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

describe('gitTree', () => {
  it('finds importers by module name, leaving out what no check sees', () => {
    const sha = r.change({
      [`${APP}/HabitCheck.svelte`]: '<script></script>',
      [`${APP}/HabitCard.svelte`]: "import HabitCheck from './HabitCheck.svelte';",
      [`${APP}/HabitCheckmark.svelte`]: "import X from './HabitCheckmark.ts';",
      'apps/web/src/lib/motion/runtime/migration-map.json': `{ "${APP}/HabitCheck.svelte": 1 }`,
      'apps/web/src/lib/x.test.ts': "import HabitCheck from './components/app/HabitCheck.svelte';",
      'apps/web/e2e-motion/habit-room.spec.ts': "openStage(page, 'Habit-drag')",
      'apps/web/e2e-motion/motion.spec.ts': 'habit',
    });
    const t = gitTree(ctx(), sha, (p) => !p.endsWith('.test.ts'));
    expect(t.importers(`${APP}/HabitCheck.svelte`)).toEqual([`${APP}/HabitCard.svelte`]);
    expect(t.importers(`${APP}/HabitCard.svelte`)).toEqual([]);
  });

  it("throws on what it can't read, so the pick runs everything", () => {
    r.change({ 'a.ts': '' });
    expect(() => gitTree(ctx(), 'f'.repeat(40), () => true).importers('a.ts')).toThrow();
  });
});

describe('needed --affected (a push)', () => {
  it('runs what changed since the last real pass can reach, all of it when shared', async () => {
    const a = r.change({
      [`${APP}/HabitCard.svelte`]: '1',
      [`${APP}/HabitsPage.svelte`]: "import HabitCard from './HabitCard.svelte';",
      [MAIN_PANE]: "const p = part(() => import('./HabitsPage.svelte'));",
      [`${APP}/TaskRow.svelte`]: '1',
      'apps/web/e2e-motion/habit-room.spec.ts': 'habits',
    });
    gitea.at[a] = { motion: st('motion', 'success') };
    const b = r.change({ [`${APP}/HabitCard.svelte`]: '2', 'docs/x.md': '1' });
    expect(await steps.needed(ctx(), b, 'motion', { affected: true })).toBe(true);
    expect(out).toMatchObject({
      run: 'true',
      scope: 'affected',
      surfaces: 'habit',
      specs: 'e2e-motion/motion.spec.ts',
    });
    expect(lines.at(-1)).toContain(`since ${a.slice(0, 7)}, which passed, can reach: the habit`);

    gitea.at[b] = { motion: st('motion', 'success', 2) };
    const c = r.change({ [`${APP}/TaskRow.svelte`]: '2' });
    expect(await steps.needed(ctx(), c, 'motion', { affected: true })).toBe(true);
    // (Shared: all of the push set, not every spec.)
    expect(out).toMatchObject({
      run: 'true',
      scope: 'affected',
      surfaces: '',
      specs: 'e2e-motion/conform.spec.ts e2e-motion/motion.spec.ts',
    });
    expect(lines.at(-1)).toContain(`running the push set`);
    expect(lines.at(-1)).toContain(`(${APP}/TaskRow.svelte reaches everything)`);
  });

  it('runs all of it without a pass in the last day, and without --affected (a release)', async () => {
    const a = r.change({ [`${APP}/HabitCard.svelte`]: '1' });
    gitea.at[a] = { motion: st('motion', 'success', 1, 25 * 60) };
    const b = r.change({ [`${APP}/HabitCard.svelte`]: '2' });
    await steps.needed(ctx(), b, 'motion', { affected: true });
    expect(out).toMatchObject({ run: 'true', scope: 'affected', surfaces: '' });

    gitea.at[a] = { motion: st('motion', 'success') };
    await steps.needed(ctx(), b, 'motion');
    expect(out).toMatchObject({ run: 'true', scope: 'all' });
  });

  /** A push's pass: its status says it played less than everything (motion.yaml) */
  const pushPass = (run = 1): Status => ({
    ...st('motion', 'success', run),
    description: `motion:check passed on the image, 0 flaky; ${PUSH_ONLY}: all smoke scenarios, 2 spec files`,
  });

  it("a release doesn't count a push's pass: it runs all of it, bug guards too", async () => {
    const a = r.change({ [`${APP}/TaskRow.svelte`]: '1' });
    gitea.at[a] = { motion: pushPass() };
    expect(await steps.needed(ctx(), a, 'motion')).toBe(true);
    expect(out).toMatchObject({ run: 'true', scope: 'all' });
    expect(lines.at(-1)).toContain('passed only what its push could reach');
    // (A push still takes it as passed.)
    expect(await steps.needed(ctx(), a, 'motion', { affected: true })).toBe(false);
    // A full pass (a release's own run on it) counts…
    gitea.at[a] = { motion: st('motion', 'success') };
    expect(await steps.needed(ctx(), a, 'motion')).toBe(false);
    // …and so does the nightly full run's on the same commit, beside a push's pass.
    gitea.at[a] = { motion: pushPass(), 'motion-nightly': st('motion-nightly', 'success', 7) };
    expect(await steps.needed(ctx(), a, 'motion')).toBe(false);
    expect(lines.at(-1)).toContain('the nightly full run passed it (https://run/7)');
  });

  it("a release doesn't count a pass carried before the push set (it doesn't say which kind)", async () => {
    const a = r.change({ [`${APP}/TaskRow.svelte`]: '1' });
    gitea.at[a] = {
      motion: {
        ...st('motion', 'success'),
        description: 'same as 1234567 for it (nothing it sees changed), which passed',
      },
    };
    expect(await steps.needed(ctx(), a, 'motion')).toBe(true);
    expect(out).toMatchObject({ run: 'true', scope: 'all' });
  });

  it('a release carries a full pass, and then counts it', async () => {
    const a = r.change({ [`${APP}/TaskRow.svelte`]: '1' });
    gitea.at[a] = { motion: st('motion', 'success') };
    const b = r.change({ 'docs/x.md': '1' });
    expect(await steps.needed(ctx(), b, 'motion')).toBe(false);
    const carried = JSON.parse(gitea.writes[0]!.replace(/^POST \S+ /, '')) as Status;
    expect(carried.description).not.toContain(PUSH_ONLY);
    gitea.at[b] = { motion: { ...st('motion', 'success'), description: carried.description } };
    expect(await steps.needed(ctx(), b, 'motion')).toBe(false);
  });

  it("a release carries only a full pass; a push's carried pass says it was the push's", async () => {
    const a = r.change({ [`${APP}/TaskRow.svelte`]: '1' });
    gitea.at[a] = { motion: pushPass() };
    const b = r.change({ 'docs/x.md': '1' });
    expect(await steps.needed(ctx(), b, 'motion')).toBe(true);
    expect(out).toMatchObject({ run: 'true', scope: 'all' });
    expect(gitea.writes).toHaveLength(0);
    // A push carries it, and the carried status says so (a release then runs it all).
    expect(await steps.needed(ctx(), b, 'motion', { affected: true })).toBe(false);
    expect(gitea.writes).toHaveLength(1);
    expect(gitea.writes[0]).toContain(PUSH_ONLY);
  });

  it('still carries a pass when nothing it sees changed', async () => {
    const a = r.change({ [`${APP}/HabitCard.svelte`]: '1' });
    gitea.at[a] = { motion: st('motion', 'success') };
    const b = r.change({ 'docs/x.md': '1' });
    expect(await steps.needed(ctx(), b, 'motion', { affected: true })).toBe(false);
    expect(gitea.writes).toHaveLength(1);
  });
});

describe('androidNeeded', () => {
  it("sees the Android app's WebView-facing part, which visual sees too", () => {
    for (const [f, webview] of [
      ['apps/android/android/app/src/main/AndroidManifest.xml', true],
      ['apps/android/capacitor.config.json', true],
      ['apps/android/package.json', true],
      ['apps/android/android/wear/build.gradle', false],
      ['apps/android/scripts/csp.ts', false],
      ['apps/android/test/seed-many.ts', false],
    ] as const) {
      expect(ANDROID_WEBVIEW.test(f), f).toBe(webview);
      expect(ANDROID_NOT_WEBVIEW.test(f), f).toBe(!webview);
      expect(!steps.UNSEEN.visual!.some((re) => re.test(f)), f).toBe(webview);
      expect(
        steps.UNSEEN.motion!.some((re) => re.test(f)),
        f,
      ).toBe(true);
    }
  });

  it('runs only when what it sees changed since its last pass', async () => {
    const a = r.change({ 'apps/web/src/lib/x.svelte': '1' });
    gitea.at[a] = { android: st('android', 'success', 7) };
    r.change({ 'apps/web/src/lib/x.svelte': '2', 'apps/server/src/y.ts': '1' });
    const c = r.change({ 'apps/android/README.md': '1' });
    expect(await androidNeeded(ctx(), c)).toBe(false);
    expect(out.why).toBe(
      `nothing it sees changed since ${a.slice(0, 7)}, which passed (https://run/7)`,
    );
    for (const f of [
      'apps/web/src/lib/motion/runtime/play.ts',
      'apps/android/android/app/build.gradle',
      'dev/android-emu.Dockerfile',
      'apps/web/e2e-motion/card-frames.spec.ts',
    ]) {
      const d = r.change({ [f]: String(Math.random()) });
      expect(await androidNeeded(ctx(), d), f).toBe(true);
      expect(out.why).toContain(f);
    }
  });

  it("doesn't count the runtime's unit tests", async () => {
    const a = r.change({ 'x.ts': '1' });
    gitea.at[a] = { android: st('android', 'success') };
    const b = r.change({ 'apps/web/src/lib/motion/runtime/play.test.ts': '1' });
    expect(await androidNeeded(ctx(), b)).toBe(false);
  });

  it('runs when forced, without a pass, or when the newest result is red', async () => {
    const a = r.change({ 'x.ts': '1' });
    expect(await androidNeeded(ctx(), a)).toBe(true);
    expect(out.why).toBe('no pass in the 1 commits up to it');
    gitea.at[a] = { android: st('android', 'success') };
    expect(await androidNeeded(ctx(), a)).toBe(false);
    expect(out.why).toContain('passed already');
    expect(await androidNeeded(ctx(), a, { always: true })).toBe(true);
    const b = r.change({ 'y.ts': '1' });
    gitea.at[b] = { android: st('android', 'failure', 9) };
    const c = r.change({ 'z.ts': '1' });
    expect(await androidNeeded(ctx(), c)).toBe(true);
    expect(out.why).toBe(`red on ${b.slice(0, 7)} (https://run/9)`);
  });
});

describe('newestImage', () => {
  it("takes main's newest commit with its image", async () => {
    gitea.commits = [{ sha: 'c'.repeat(40) }, { sha: 'b'.repeat(40) }, { sha: 'a'.repeat(40) }];
    gitea.at['b'.repeat(40)] = { image: st('CI / image (push)', 'success') };
    gitea.at['a'.repeat(40)] = { image: st('CI / image (push)', 'success') };
    gitea.at['c'.repeat(40)] = { image: st('CI / image (push)', 'pending') };
    expect(await newestImage(ctx())).toBe('b'.repeat(40));
    expect(out.sha).toBe('b'.repeat(40));
    gitea.commits = [{ sha: 'c'.repeat(40) }];
    await expect(newestImage(ctx())).rejects.toThrow(/none of main's last 30/);
  });
});
