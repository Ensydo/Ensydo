/**
 * How a pull request gates motion:check and the Android emulator (pr-gates.ts; docs/decisions/
 * one-motion-runtime.md, phase 6: "motion:check on push runs only the scenarios affected by the
 * change; the full set runs nightly").
 *
 * - **motion:check**: only the smoke scenarios (motion.spec.ts, scenarios.ts `SMOKE`) and the
 *   runtime's conformance specs (`PUSH_SPECS`); the bug guards (every other e2e-motion spec) run in
 *   a release's own run. What the change touches that the check sees (unseen.ts UNSEEN) narrows it
 *   further (`pickMotion`): a file of one surface (its path under apps/web/src/lib says habit,
 *   calendar or activity) that only that surface's files import (or MainPane, which mounts the
 *   view) runs that surface's scenarios (motion.spec.ts MOTION_SURFACES); a changed e2e-motion
 *   spec runs itself; anything else (the runtime, shared components, build setup, a file the import
 *   scan can't place) runs all of the push set (`forPush`). Static imports only, by module name, so
 *   a same-named file elsewhere counts as an importer too (more runs, not fewer).
 * - **The emulator**: only when the change touches what it sees (ANDROID_SEES: the runtime, the
 *   Android app and the gate's own harness).
 */
import { posix } from 'node:path';
import type { Git } from './git.ts';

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
 * the blobs). `seen`: whether a check sees a path (tests and labs that import a file don't count).
 */
export function gitTree(ctx: { git: Git }, sha: string, seen: (p: string) => boolean): Tree {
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
 * Visual sees it (unseen.ts UNSEEN), not the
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
];
