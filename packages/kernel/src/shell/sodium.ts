import type _sodium from 'libsodium-wrappers-sumo';

export type Sodium = typeof _sodium;

let ready: Promise<Sodium> | undefined;
let loaded: Sodium | undefined;

/**
 * Loads libsodium once. Every exported core function that needs it awaits this. Imported on first
 * use, so code that only needs core's plain helpers (dates, links) doesn't load its ~640 KB:
 * the extension's popup, for one.
 */
export function sodium(): Promise<Sodium> {
  ready ??= import('libsodium-wrappers-sumo').then(({ default: s }) =>
    s.ready.then(() => (loaded = s)),
  );
  return ready;
}

/** libsodium if it's loaded by now (`sodium()`), for what can't wait for it; else undefined */
export const sodiumLoaded = (): Sodium | undefined => loaded;
