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

/**
 * Files that failed, by their error, and whether anybody waited for them. Parts loading at the same
 * time share the error of a stylesheet both need: wanted by one is wanted.
 */
const failedFiles = new WeakMap<object, { wanted: boolean }>();

/**
 * Whether a file that failed was only being loaded ahead (`prefetchParts`): the page goes on as it
 * is, and the part is asked for again when it's wanted (update.ts reloads the page only then).
 */
export const loadedAhead = (error: unknown) =>
  typeof error === 'object' && error !== null && failedFiles.get(error)?.wanted === false;

/** Vite's error for a stylesheet that didn't come */
const styleFailed = (error: unknown): error is Error =>
  error instanceof Error && error.message.startsWith('Unable to preload CSS');

export class Part<T> {
  /** The module's default export once loaded */
  current = $state<T | null>(null);
  #loading: Promise<T> | null = null;
  /** Someone waits for it, or did: not only the idle prefetch */
  #asked = false;
  readonly #importer: () => Promise<{ default: T }>;

  constructor(importer: () => Promise<{ default: T }>, { first = false, rare = false } = {}) {
    this.#importer = importer;
    if (rare) return;
    if (first) parts.unshift(this as Part<unknown>);
    else parts.push(this as Part<unknown>);
  }

  load(): Promise<T> {
    this.#asked = true;
    return this.ahead();
  }

  /** The idle prefetch: loads it though nothing shows it yet */
  ahead(): Promise<T> {
    this.#loading ??= reachable()
      .then(() => this.#importer())
      .then(
        (m) => (this.current = m.default),
        (e: unknown) => {
          // Failed anyway (the server away): asked again next time, though the browser may well
          // keep failing that file until a reload.
          this.#loading = null;
          // Only a file: a script (the browser's TypeError) or a stylesheet (Vite's own Error), which
          // are fetched again when the part is wanted (dev/lost-styles.ts).
          // (A module that throws as it runs fails with the same error every time.)
          if (e instanceof TypeError || styleFailed(e))
            failedFiles.set(e, { wanted: this.#asked || failedFiles.get(e)?.wanted === true });
          throw e;
        },
      );
    return this.#loading;
  }
}

/**
 * A part of the app loaded on its own (`() => import('./X.svelte')`); `first`: before the others
 * in the idle prefetch (what's opened from the keyboard, as soon as the first screen is up);
 * `rare`: not in it at all, for something few people use, which loads it itself.
 */
export const part = <T>(
  importer: () => Promise<{ default: T }>,
  opts?: { first?: boolean; rare?: boolean },
) => new Part(importer, opts);

let prefetching = false;

/** Loads every part, one per idle moment, after the first screen (MainApp calls it) */
export function prefetchParts() {
  if (prefetching) return;
  prefetching = true;
  let i = 0;
  const next = () => {
    const p = parts[i++];
    if (!p) return;
    whenIdle(() => void p.ahead().then(next, next));
  };
  next();
}
