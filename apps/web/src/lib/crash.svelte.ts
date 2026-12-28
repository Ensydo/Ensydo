import { untrack } from 'svelte';
import { offerReport } from './asked-report-hook';
import { isNetworkFailure } from './network-failure';
import { reportError } from './report';
import { storageFull } from './storage-full';

/**
 * Unexpected errors (a bug of ours) never take the app down (4HiNRu9v): "show a toast on unexpected errors. the app must always stay
 * active. offer reload only if required and say that data was not lost."
 *
 * - A part that throws while it renders or in an effect sits in a `Guard` (a `<svelte:boundary>`):
 *   the part is built again and the rest of the app never notices. Only when it keeps failing
 *   (`GIVE_UP` times within `WINDOW_MS`) does it stay away, and then the toast offers Reload.
 * - Errors outside any part (an event handler, a promise nobody waits for) leave the app running:
 *   just the toast.
 * - The route's own error page (routes/+error.svelte) is the last resort: Reload.
 *
 * Every one goes to the client log first (`reportError`). What's written is in IndexedDB the
 * moment it's written, so the toast can say nothing was lost.
 */

/** A part failing this often within `WINDOW_MS` stays away: Reload is offered. */
export const GIVE_UP = 3;
export const WINDOW_MS = 10_000;
/** How long the toast without Reload stays */
export const CRASH_TOAST_MS = 6000;

class Crash {
  /** The toast: shown while set; `reload` once the app can't go on without one. */
  toast = $state.raw<{ id: number; reload: boolean } | null>(null);
  #timer: ReturnType<typeof setTimeout> | null = null;
  #id = 0;

  /** Shows the toast (Reload stays until pressed or closed; the other goes by itself). */
  show(reload: boolean) {
    if (this.toast?.reload) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.toast = { id: ++this.#id, reload };
    if (!reload) this.#timer = setTimeout(() => this.dismiss(), CRASH_TOAST_MS);
  }

  /** Keeps the shown toast until it's closed (it offers Send report: asked-report.svelte.ts). */
  keep() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** Runs the shown toast's own time again, if it has none running (after `keep`). */
  rearm() {
    if (!this.toast || this.toast.reload || this.#timer) return;
    this.#timer = setTimeout(() => this.dismiss(), CRASH_TOAST_MS);
  }

  dismiss() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.toast = null;
  }
}

export const crash = new Crash();

/** A part's failures: when each was, to tell a one-off from a part that can't come back. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const failures = new Map<string, number[]>();

/** What was thrown: a boundary gets SvelteKit's error with it as `cause` (hooks.client.ts) */
export function thrown(caught: unknown): unknown {
  return caught && typeof caught === 'object' && !(caught instanceof Error) && 'cause' in caught
    ? (caught as { cause: unknown }).cause
    : caught;
}

/**
 * A part (`where`) threw: reported, and the toast. Returns whether to build it again (else it
 * stays away and the toast offers Reload).
 */
export function partFailed(where: string, caught: unknown, now = Date.now()): boolean {
  const err = thrown(caught);
  reportError(`crash ${where}`, err);
  const recent = [...(failures.get(where) ?? []), now].filter((t) => now - t < WINDOW_MS);
  failures.set(where, recent);
  const again = recent.length < GIVE_UP;
  crash.show(!again);
  offerReport('crash', where, err);
  return again;
}

/**
 * Whether an uncaught error is worth the toast: ours, not the network's or the browser's. Nor a
 * full device's: the edit that didn't fit says so itself, and "Nothing was lost" would hide it.
 */
export function unexpected(err: unknown): boolean {
  if (err == null || isNetworkFailure(err) || storageFull(err)) return false;
  const text = err instanceof Error ? err.message : String(err);
  return !/^ResizeObserver loop/.test(text);
}

/** Uncaught errors and rejections: the app runs on, the toast says so. Returns the stop. */
export function toastUncaught(): () => void {
  const onError = (event: ErrorEvent) => {
    // Scripts of other origins (extensions) show as "Script error." with no error.
    if (event.error && unexpected(event.error)) {
      // Untracked: thrown in a handler that runs in the middle of an update (a field taken off the
      // page is left), Svelte would refuse the change of state, and nobody saw the toast (wfgdxuBA).
      untrack(() => crash.show(false));
      offerReport('uncaught', 'uncaught', event.error);
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (unexpected(event.reason)) {
      crash.show(false);
      offerReport('uncaught', 'unhandled', event.reason);
    }
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

/** Forgets the failures (tests). */
export function resetCrashes() {
  failures.clear();
  crash.dismiss();
}
