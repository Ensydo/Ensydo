/**
 * Work that walks every task (an index of the whole account, the link codes) must not run in
 * response to a tap, before the tap's first frame (docs/development.md#a-tap-does-only-its-first-frame,
 * rule 2): it's built incrementally, in a worker, ahead of time or in idle time. `coldPath` names
 * such a builder, so a guard (the web app's, in dev builds and test runs) can tell when one runs
 * in a tap's first frame after all. Without a guard it only calls `fn`.
 *
 * ```ts
 * coldPath('link codes', () => buildEverything());
 * ```
 */
let guard: ((name: string) => void) | null = null;

/** Runs `fn`, a builder that walks every task, named `name` for the hot-path guard */
export function coldPath<T>(name: string, fn: () => T): T {
  guard?.(name);
  return fn();
}

/** Sets (or with null, removes) what's told of each `coldPath` before it runs */
export function guardColdPaths(fn: ((name: string) => void) | null) {
  guard = fn;
}
