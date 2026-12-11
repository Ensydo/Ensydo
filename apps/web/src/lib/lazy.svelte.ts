/**
 * Parts of the app the first screen doesn't show (dialogs, editors, Settings, the calendar and
 * other secondary views), loaded as their own chunks instead of with the start (gMBTv5sg): on a
 * slow connection the first screen waited for the whole app, and phones parse every byte of it.
 *
 * A part loads when it's first wanted (`load()`, `<Lazy>`), and all of them once the first
 * screen is drawn and the browser is idle (`prefetchParts`), one after the other, so a dialog
 * opened later is there at once. The service worker still caches every file for offline use,
 * and dev/preload.ts preloads only what the start imports, so the Android start loads less too.
 */
import { whenIdle } from './calm.js';
import { reachable } from './native/platform.js';

const parts: Part<unknown>[] = [];

export class Part<T> {
  /** The module's default export once loaded */
  current = $state<T | null>(null);
  #loading: Promise<T> | null = null;
  readonly #importer: () => Promise<{ default: T }>;

  constructor(importer: () => Promise<{ default: T }>, { first = false } = {}) {
    this.#importer = importer;
    if (first) parts.unshift(this as Part<unknown>);
    else parts.push(this as Part<unknown>);
  }

  load(): Promise<T> {
    this.#loading ??= reachable()
      .then(() => this.#importer())
      .then(
        (m) => (this.current = m.default),
        (e: unknown) => {
          // Failed anyway (the server away): asked again next time, though the browser may well
          // keep failing that file until a reload.
          this.#loading = null;
          throw e;
        },
      );
    return this.#loading;
  }
}

/**
 * A part of the app loaded on its own (`() => import('./X.svelte')`); `first`: before the others
 * in the idle prefetch (what's opened from the keyboard, as soon as the first screen is up).
 */
export const part = <T>(importer: () => Promise<{ default: T }>, opts?: { first?: boolean }) =>
  new Part(importer, opts);

let prefetching = false;

/** Loads every part, one per idle moment, after the first screen (MainApp calls it) */
export function prefetchParts() {
  if (prefetching) return;
  prefetching = true;
  let i = 0;
  const next = () => {
    const p = parts[i++];
    if (!p) return;
    whenIdle(() => void p.load().then(next, next));
  };
  next();
}
