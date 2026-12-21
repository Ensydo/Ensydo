/**
 * The entry points' runtime in a browser build (`#runtime`'s `browser` condition): the web app's
 * build on the Rust kernel (`ENSYDO_CORE=rust`) replaces this module with the shim's loader
 * (crates/ensydo-wasm/shim/browser.ts, plugin.ts `shim({ app: true })`), which loads the WASM
 * before any module runs and exports the same `port`. Without it (the TS build, the service
 * worker), every export is the core's TS, as the swap's builds are today.
 */

/** What the exports run on in this build. */
export const runsOn: 'rust' | 'ts' = 'ts';

/** The value of `module`'s export `name`: here always `real`, the core's. */
export const port = <T>(_module: string, _name: string, real: T): T => real;
