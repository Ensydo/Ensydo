/**
 * The entry points' runtime where the WASM can't load first: the web app's service worker (a
 * service worker may not have the browser loader's top-level await; apps/web/vite.config.ts
 * `workerOnTs`). Every export is the core's TS there, until the worker gets a loader of its own
 * (docs/decisions/2026-12-21-no-typescript-core.md).
 */

/** What the exports run on in this build. */
export const runsOn: 'rust' | 'ts' = 'ts';

/** The value of `module`'s export `name`: here always `real`, the core's. */
export const port = <T>(_module: string, _name: string, real: T): T => real;
