/**
 * What the core takes from its host: the time, the time zone and random bytes. The core reads
 * them only through here, never `Date.now()`, `new Date()`, `crypto.getRandomValues` or
 * libsodium's `randombytes_buf` itself, so a test can replay a run with `setHost`, and the Rust
 * kernel (crates/docs/wasm-shim.md) gets the same inputs as the TS it replaces.
 *
 * Not covered: what libsodium draws inside a call (the header of `crypto_secretstream_*_init_push`
 * in files.ts), and the time a network call waits (calendar-fetch.ts, sync/transport.ts).
 */

/**
 * What the core takes from its host: the time, the time zone and random bytes. The core reads
 * them only through here, never `Date.now()`, `new Date()`, `crypto.getRandomValues` or
 * libsodium's `randombytes_buf` itself, so a test can replay a run with `setHost`, and the Rust
 * kernel (crates/docs/wasm-shim.md) gets the same inputs as the TS it replaces.
 *
 * Not covered: what libsodium draws inside a call (the header of `crypto_secretstream_*_init_push`
 * in files.ts), and the time a network call waits (calendar-fetch.ts, sync/transport.ts).
 */

export interface Host {
  /** Now, in ms since the epoch */
  now(): number;
  /**
   * The IANA time zone local dates are in (`Europe/Berlin`). The TS date code works in the
   * process's zone (`TZ`, `Date`'s local methods); this names that zone for code that can't
   * read it, such as the Rust kernel. Set them together.
   */
  timeZone(): string;
  /** `n` bytes from a cryptographically secure RNG */
  randomBytes(n: number): Uint8Array;
}

/** `getRandomValues` fills at most this many bytes per call. */
const MAX_RANDOM = 65_536;

const system: Host = {
  // Calls Date.now each time, so a test's fake timers move it too.
  now: () => Date.now(),
  timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  randomBytes(n) {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i += MAX_RANDOM)
      crypto.getRandomValues(bytes.subarray(i, Math.min(n, i + MAX_RANDOM)));
    return bytes;
  },
};

let host = system;

/** Now, in ms since the epoch (instead of `Date.now()`) */
export const currentTime = (): number => host.now();

/** Now, as a Date (instead of `new Date()`) */
export const currentDate = (): Date => new Date(host.now());

/** The IANA time zone local dates are in */
export const timeZone = (): string => host.timeZone();

/** `n` random bytes (instead of `crypto.getRandomValues`, libsodium's `randombytes_buf`) */
export const randomBytes = (n: number): Uint8Array => host.randomBytes(n);

/**
 * Replaces what's given of the host (tests: a fixed clock, seeded bytes) until the returned
 * function puts the previous one back.
 */
export function setHost(replace: Partial<Host>): () => void {
  const previous = host;
  host = { ...host, ...replace };
  return () => {
    host = previous;
  };
}
