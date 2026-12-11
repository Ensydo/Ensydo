import { isMotionStage, stageConfig } from '#lib/motion-lab/stage-env.js';
import { applyTheme } from '#lib/theme.js';
import { watchAnimate, watchRows } from '#lib/motion/runtime/self-check.js';
import { reducedMotion } from '#lib/motion/tokens.js';
import { watchMotion } from '#lib/calm.js';

// The motion runtime's self-checks: in dev builds, and in e2e (`window.__motionChecks`, set by
// e2e/helpers.ts and the motion stage). Off in production otherwise (docs/decisions/one-motion-runtime.md).
watchAnimate();
watchRows(undefined, reducedMotion);
// What animates, followed as it starts, so work that waits for motion asks the browser nothing
// (calm.ts animationsBusyFor). Before the app's first animation.
watchMotion();
// The hot-path guard (lib/hot-path.ts): in dev builds, and where a page asked for it
// (`window.__hotPath`, the motion stage). Never loaded in production otherwise.
if (import.meta.env.DEV || window.__hotPath)
  void import('#lib/hot-path.js').then((m) => m.installHotPathGuard());

// The motion lab's stage (lib/motion-lab/stage.ts) keeps device settings in memory, seeded with
// the scenario's, so the playground never changes this browser's own settings. Before anything
// reads them: the hooks load before the app's modules (and the app waits for this await). Loaded
// here only: the scenarios aren't part of any other start (review 12#1, dev/start-check.ts).
if (isMotionStage()) {
  const { stagePrefs } = await import('#lib/motion-lab/stage-prefs.js');
  const items = new Map(Object.entries(stagePrefs(stageConfig())));
  const memory: Storage = {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, String(v)),
    removeItem: (k) => void items.delete(k),
    clear: () => items.clear(),
  };
  window.deviceStorage = window.localStorage;
  Object.defineProperty(window, 'localStorage', { value: memory, configurable: true });
  // app.html set the theme from this browser's own setting; the stage's is the playground's.
  applyTheme();
  // The stage's Calm setting, before the app's first work.
  if (stageConfig().calm !== false) document.documentElement.dataset.calm = 'on';
  if (stageConfig().warm === false) document.documentElement.dataset.warm = 'off';
  // /dev/open: its tuning of the card over a task's row (lib/float-card.ts).
  if (stageConfig().open === 'lift') {
    if (stageConfig().floatMax === false) document.documentElement.dataset.floatMax = 'off';
    if (stageConfig().floatPanel === false) document.documentElement.dataset.floatPanel = 'off';
    if (stageConfig().floatDim) document.documentElement.dataset.floatDim = 'on';
    const raise = stageConfig().floatRaise;
    if (raise) document.documentElement.dataset.floatRaise = raise;
    const tune = stageConfig().floatTune;
    if (tune) document.documentElement.dataset.floatTune = JSON.stringify(tune);
  }
  const css = stageConfig().css;
  if (css) {
    const style = document.createElement('style');
    style.dataset.stageCss = '';
    style.textContent = css;
    document.head.append(style);
  }
} else {
  // Settings → Developer → Calm animations (prefs.calm, on unless turned off), before the app's
  // first work.
  try {
    if (localStorage.getItem('ensydo:calm') !== 'false')
      document.documentElement.dataset.calm = 'on';
  } catch {
    // No storage: on.
    document.documentElement.dataset.calm = 'on';
  }
}

/**
 * Errors a part's `<svelte:boundary>` catches reach it as SvelteKit's `{ status, message }`, not
 * what was thrown: for our own (`unknown`) errors the thrown one rides along as `cause`, so the
 * crash report (crash.svelte.ts `partFailed`) has its real message and stack. Logged as SvelteKit's
 * default hook does (which this replaces), so the console and its reports (report.ts) still see it.
 * Framework errors (Not Found) keep their own message.
 */
export const handleError: import('@sveltejs/kit/hooks').HandleClientError = ({ kind, error }) => {
  if (kind !== 'unknown') return;
  console.error(error);
  return { cause: error };
};
