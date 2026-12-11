import { app, type SyncState } from './app.svelte.js';

/** Shows "syncing" for at least this long: a spinner that flashes looks like a glitch. */
const MIN_SPIN_MS = 600;

/** A sync this long is worth a spinner on your picture (EArr3Juj); shorter ones pass unseen. */
export const SPIN_BADGE_MS = 1000;

/**
 * The sync state to show, holding "syncing" for MIN_SPIN_MS. `slow`: it's been syncing for
 * SPIN_BADGE_MS without a break (for the picture's spinner). Call while a component initialises.
 */
export function shownSync(): { readonly current: SyncState; readonly slow: boolean } {
  let shown = $state(app.sync);
  let slow = $state(false);
  let spinSince = 0;
  $effect(() => {
    if (app.sync !== 'syncing') {
      slow = false;
      return;
    }
    const timer = setTimeout(() => (slow = true), SPIN_BADGE_MS);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    const state = app.sync;
    if (state === 'syncing') {
      if (shown !== 'syncing') spinSince = Date.now();
      shown = state;
      return;
    }
    const wait = spinSince + MIN_SPIN_MS - Date.now();
    if (shown !== 'syncing' || wait <= 0) {
      shown = state;
      return;
    }
    const timer = setTimeout(() => (shown = state), wait);
    return () => clearTimeout(timer);
  });
  return {
    get current() {
      return shown;
    },
    get slow() {
      return slow && shown === 'syncing';
    },
  };
}
