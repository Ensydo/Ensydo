/**
 * How motion:check and the Android emulator are gated since the motion runtime (docs/decisions/
 * one-motion-runtime.md, phase 6: "motion:check on push runs only the scenarios affected
 * by the change; the full set runs nightly"; "the emulator: only the layer-survival check, run when
 * the primitive or the WebView version changes and weekly; off the per-release gate").
 *
 * - **On a push** (motion.yaml with `newest`, steps.ts `needed`): only the smoke scenarios
 *   (motion.spec.ts, scenarios.ts `SMOKE`) and the runtime's conformance specs (`PUSH_SPECS`); the
 *   bug guards (every other e2e-motion spec) run in the nightly full run (motion-nightly.yaml) and
 *   in a release's own run (the push-time check is down to the smoke). What
 *   changed since the last real pass of `motion` that the check sees (steps.ts UNSEEN) narrows it
 *   further (`pickMotion`): a file of one surface (its path under apps/web/src/lib says habit,
 *   calendar or activity) that only that surface's files import (or MainPane, which mounts the
 *   view) runs that surface's scenarios (motion.spec.ts MOTION_SURFACES); a changed e2e-motion
 *   spec runs itself; anything else (the runtime, shared components, build setup, a file the import
 *   scan can't place) runs all of the push set (`forPush`). Static imports only, by module name, so
 *   a same-named file elsewhere counts as an importer too (more runs, not fewer).
 * - **A release** (visual.yaml's motion, `needed` without `--affected`) counts only a full pass:
 *   one of a push's set (`PUSH_ONLY` in its status) runs everything again, guards and all.
 * - **The emulator** (visual.yaml's `android`, `androidNeeded`): only when what it sees changed
 *   since its last pass (ANDROID_SEES: the runtime, the Android app and the gate's own harness),
 *   or by force (the weekly android-weekly.yaml).
 */
import { posix } from 'node:path';
import type { Ctx } from './steps.ts';

/** What runs: everything (and why), or these surfaces' scenarios and these spec files. */
export type MotionPick = { all: string } | { surfaces: string[]; specs: string[] };

/** The commit's tree, as pickMotion reads it (gitTree in CI; a fake in tests). */
export interface Tree {
  /** The files whose code imports `path` (by its module name), not counting what no check sees. */
  importers(path: string): string[];
}

/**
 * Surfaces of their own: a word in a file's name, and in the scenarios that show it (their id or
 * view, motion.spec.ts). Only views MainPane mounts on their own; the rest (the list, the card,
 * the sidebar, the board: nearly every scenario) runs everything.
 */
export const SURFACES = ['habit', 'calendar', 'activity'] as const;
/** Files that mount a surface's view and nothing of it besides: an import from one doesn't spread. */
const VIEW_SWITCHES = new Set(['apps/web/src/lib/components/app/MainPane.svelte']);
const SPEC = /^apps\/web\/e2e-motion\/[^/]+\.spec\.ts$/;
const RUNNER = 'apps/web/e2e-motion/motion.spec.ts';
/** What a push plays when its change reaches everything: the smoke scenarios and the conformance specs */
export const PUSH_SPECS = ['apps/web/e2e-motion/conform.spec.ts', RUNNER] as const;
/** In the status of a run that played less than everything (motion.yaml): not a release's pass */
export const PUSH_ONLY = 'only what the push can reach';
/** A runaway import walk means the file is shared after all. */
const MAX_WALK = 200;

/** The surface a file belongs to by its name, or null (shared, motion code, not app code). */
export function surfaceOf(path: string): string | null {
  if (!path.startsWith('apps/web/src/lib/') || /^apps\/web\/src\/lib\/motion(-lab)?\//.test(path))
    return null;
  // (Its folder counts too: lib/calendar-page/)
  const name = path.slice('apps/web/src/lib/'.length).toLowerCase();
  return SURFACES.find((w) => name.includes(w)) ?? null;
}

/** What a push's motion:check runs for the files it sees that changed since the last pass. */
export function pickMotion(changed: string[], tree: Tree): MotionPick {
  const surfaces = new Set<string>();
  const specs = new Set<string>();
  for (const f of changed) {
    if (f === RUNNER) return { all: f };
    if (SPEC.test(f)) {
      specs.add(f);
      continue;
    }
    const word = surfaceOf(f);
    if (!word) return { all: f };
    const outside = spreads(f, word, tree);
    if (outside) return { all: outside };
    surfaces.add(word);
  }
  if (!surfaces.size && !specs.size) return { all: 'nothing picked' };
  if (surfaces.size) specs.add(RUNNER);
  return { surfaces: [...surfaces].sort(), specs: [...specs].sort() };
}

/** Why `f` reaches beyond its surface (`f (through x)`), or null when only that surface uses it. */
function spreads(f: string, word: string, tree: Tree): string | null {
  const seen = new Set([f]);
  const todo = [f];
  while (todo.length) {
    const g = todo.pop()!;
    for (const imp of tree.importers(g)) {
      if (seen.has(imp) || VIEW_SWITCHES.has(imp)) continue;
      if (surfaceOf(imp) !== word) return `${f} (through ${imp})`;
      seen.add(imp);
      todo.push(imp);
      if (seen.size > MAX_WALK) return `${f} (imported too widely)`;
    }
  }
  return null;
}

/** A push's pick: all of it is the push set (`PUSH_SPECS`, every smoke scenario), not every spec. */
export function forPush(p: MotionPick): MotionPick {
  return 'all' in p ? { surfaces: [], specs: [...PUSH_SPECS] } : p;
}

/** The pick as motion.yaml takes it: `scope` all|affected, MOTION_SURFACES, the spec files. */
export function pickOutputs(p: MotionPick): { scope: string; surfaces: string; specs: string } {
  if ('all' in p) return { scope: 'all', surfaces: '', specs: '' };
  return {
    scope: 'affected',
    surfaces: p.surfaces.join(','),
    // Playwright's file filters, from apps/web where it runs
    specs: p.specs.map((s) => s.replace(/^apps\/web\//, '')).join(' '),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The commit's tree through `git grep` on it (no checkout needed; motion.yaml's `needed` job has
 * its blobs). `seen`: whether a check sees a path (tests and labs that import a file don't count).
 */
export function gitTree(ctx: Pick<Ctx, 'git'>, sha: string, seen: (p: string) => boolean): Tree {
  const grep = (args: string[]): string[] => {
    try {
      return ctx.git
        .run('grep', '-l', '-I', ...args, sha, '--', 'apps/web/src', 'apps/web/e2e-motion')
        .split('\n')
        .filter((l) => l)
        .map((l) => l.slice(sha.length + 1));
    } catch (err) {
      // 1: no match; anything else (a missing blob) must not read as "nobody imports it"
      if ((err as { status?: number }).status === 1) return [];
      throw err;
    }
  };
  return {
    importers(path) {
      const stem = posix.basename(path).replace(/(\.svelte)?\.(ts|js)$|\.svelte$/, '');
      const re = `/${escape(stem)}(\\.svelte)?(\\.(ts|js))?['"]`;
      // (Code only: the migration map names files in JSON.)
      return grep(['-E', '-e', re]).filter(
        (p) => p !== path && /\.(ts|js|svelte)$/.test(p) && seen(p),
      );
    },
  };
}

/**
 * What the emulator check (dev/android-smoke.sh: card-frames and keyboard-card in Brave on the
 * emulator) can tell apart: the WebView-facing primitive, the Android app (its WebView and
 * Capacitor setup), and the gate's own harness. A change anywhere else can't turn it red without
 * also turning a browser check red (motion:check, the motion-on e2e, the conformance specs).
 */
/**
 * The Android app's WebView-facing part: its native project but the watch, its Capacitor setup.
 * Visual sees it (steps.ts UNSEEN: a release of such a change runs visual's android), not the
 * rest of apps/android (ANDROID_NOT_WEBVIEW: the watch, scripts, tests, docs).
 */
export const ANDROID_WEBVIEW =
  /^apps\/android\/(android\/(?!wear\/)|capacitor\.config\.json$|package\.json$)/;
export const ANDROID_NOT_WEBVIEW =
  /^apps\/android\/(?!android\/(?!wear\/)|capacitor\.config\.json$|package\.json$)/;
export const ANDROID_SEES = [
  /^apps\/web\/src\/lib\/motion\/runtime\/(?!.*\.test\.ts$)/,
  ANDROID_WEBVIEW,
  /^apps\/web\/e2e-motion\/(card-frames\.spec|keyboard-card\.spec|card-layers|perform|stage)\.ts$/,
  /^dev\/(android-smoke\.sh|android-emu\.Dockerfile|compose\.e2e\.yaml)$/,
  /^\.gitea\/workflows\/visual\.yaml$/,
];
/** How far back a pass of the emulator is looked for (weekly runs and releases: a week or two). */
export const ANDROID_BACK = 400;

/**
 * Whether visual.yaml's `android` runs for the commit: outputs `run=true|false` and `why`. It runs
 * when forced (`always`: the weekly run), when the newest `android` result in the ANDROID_BACK
 * first-parent commits up to it is red or there is none (or the checkout lacks them), or when a
 * file ANDROID_SEES changed since that pass. Otherwise the release's visual counts it as
 * passed (that pass's run).
 */
export async function androidNeeded(
  ctx: Ctx,
  sha: string,
  { always = false }: { always?: boolean } = {},
): Promise<boolean> {
  const { git, gitea, log } = ctx;
  const short = sha.slice(0, 7);
  const decide = async (): Promise<{ run: boolean; why: string }> => {
    if (always) return { run: true, why: 'the weekly run (always)' };
    let back: string[];
    try {
      back = git
        .run('rev-list', '--first-parent', `--max-count=${ANDROID_BACK}`, sha)
        .split('\n')
        .filter((c) => c);
    } catch {
      return { run: true, why: 'no history here to find its last pass' };
    }
    for (let i = 0; i < back.length; i += 10) {
      const batch = back.slice(i, i + 10);
      const st = await Promise.all(batch.map((c) => gitea.status(c, 'android')));
      const at = st.findIndex((s) => s?.status === 'success' || s?.status === 'failure');
      if (at < 0) continue;
      // A red run (the weekly's) since the last pass: the release runs it, and gates on it.
      if (st[at]!.status === 'failure')
        return { run: true, why: `red on ${batch[at]!.slice(0, 7)} (${st[at]!.target_url})` };
      const prev = batch[at]!;
      if (prev === sha) return { run: false, why: `passed already (${st[at]!.target_url})` };
      let changed: string[];
      try {
        changed = git.run('diff', '--name-only', '--no-renames', prev, sha).split('\n');
      } catch {
        return { run: true, why: `can't diff against its last pass ${prev.slice(0, 7)}` };
      }
      const seen = changed.filter((f) => f && ANDROID_SEES.some((re) => re.test(f)));
      if (seen.length)
        return {
          run: true,
          why: `changed since ${prev.slice(0, 7)}, which passed: ${seen.slice(0, 5).join(', ')}${seen.length > 5 ? ` and ${seen.length - 5} more` : ''}`,
        };
      return {
        run: false,
        why: `nothing it sees changed since ${prev.slice(0, 7)}, which passed (${st[at]!.target_url})`,
      };
    }
    return { run: true, why: `no pass in the ${back.length} commits up to it` };
  };
  const d = await decide();
  log(`android on ${short}: ${d.why}`);
  ctx.output('run', String(d.run));
  ctx.output('why', d.why.replace(/\n/g, ' '));
  return d.run;
}

/**
 * main's newest commit that has its image (`CI / image (…)` green), of its last 30, for the
 * scheduled runs (motion-nightly.yaml, android-weekly.yaml): outputs `sha`, or fails without one.
 */
export async function newestImage(ctx: Ctx): Promise<string> {
  const { gitea, log } = ctx;
  const commits = await gitea.get<{ sha: string }[]>('/commits?sha=main&limit=30&stat=false');
  for (const { sha } of commits) {
    const st = await gitea.statuses(sha);
    if (st.some((s) => s.context.startsWith('CI / image (') && s.status === 'success')) {
      log(`main's newest commit with an image: ${sha.slice(0, 7)}`);
      ctx.output('sha', sha);
      return sha;
    }
  }
  throw new Error("none of main's last 30 commits has an image");
}
