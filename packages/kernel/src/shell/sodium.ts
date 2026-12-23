import type _sodium from 'libsodium-wrappers-sumo';

export type Sodium = typeof _sodium;

let ready: Promise<Sodium> | undefined;
let loaded: Sodium | undefined;

/**
 * Loads libsodium itself, once: for tests only (`@ensydo/kernel/sodium`), which check that the
 * kernel (`crates/ensydo-kernel/src/sodium.rs`) computes what libsodium does. No app loads it.
 */
export function sodium(): Promise<Sodium> {
  ready ??= import('libsodium-wrappers-sumo').then(({ default: s }) =>
    s.ready.then(() => (loaded = s)),
  );
  return ready;
}

/** libsodium if it's loaded by now (`sodium()`), for what can't wait for it; else undefined */
export const sodiumLoaded = (): Sodium | undefined => loaded;
