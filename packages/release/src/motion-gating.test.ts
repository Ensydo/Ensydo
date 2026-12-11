import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import {
  ANDROID_NOT_WEBVIEW,
  ANDROID_WEBVIEW,
  gitTree,
  forPush,
  pickMotion,
  pickOutputs,
  PUSH_SPECS,
  surfaceOf,
  SURFACES,
  type Tree,
} from './motion-gating.ts';
import { UNSEEN } from './unseen.ts';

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

let r: ReturnType<typeof repo>;
const ctx = () => ({ git: r.git });

beforeEach(() => {
  r = repo();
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

describe('ANDROID_WEBVIEW', () => {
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
      expect(!UNSEEN.visual!.some((re) => re.test(f)), f).toBe(webview);
      expect(
        UNSEEN.motion!.some((re) => re.test(f)),
        f,
      ).toBe(true);
    }
  });
});
