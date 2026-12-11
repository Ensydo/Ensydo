/**
 * Content-free timing of the Android app's Keystore calls (Vault.kt, NativePlugin's vaultOpen and
 * vaultSeal), for the "app start" span (telemetry-start.ts): a hardware Keystore (the S23's) made
 * the start wait ~0.5 s between `unlocked` and `kept`, which the emulator's software one doesn't
 * show (NyeOW4tD). Each call leaves a `ensydo:vault` measure from the page's call to its answer;
 * telemetry-vault.ts turns them into the span's attributes (lazy: kept out of the start's code).
 */
export const VAULT_MEASURE = 'ensydo:vault';

/** What the app answers next to the value (NativePlugin.timed); older APKs send none of it */
export interface VaultReplyTiming {
  /** ms from the page's call until the plugin thread took it (the bridge, Capacitor's queue) */
  wait?: number;
  /** ms from there until it ran on Vault's threads (their queue) */
  pool?: number;
  /** ms the Keystore call itself took */
  ms?: number;
  /** ms Vault.warm took at launch; -1 while it still ran */
  warm?: number;
}

export interface VaultCallDetail extends VaultReplyTiming {
  op: 'open' | 'seal';
}

/** Leaves the call's measure (start: performance.now() at the call). Never throws. */
export function recordVaultCall(op: VaultCallDetail['op'], start: number, reply: VaultReplyTiming) {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  try {
    performance.measure(VAULT_MEASURE, {
      start,
      end: performance.now(),
      detail: {
        op,
        wait: num(reply.wait),
        pool: num(reply.pool),
        ms: num(reply.ms),
        warm: num(reply.warm),
      },
    });
  } catch {
    // (no User Timing here)
  }
}

/** NativePlugin.startTimes: wall-clock ms */
export interface StartTimes {
  /** The process's start (as requested, on Android 13+) */
  process: number;
  /** The first MainActivity's onCreate; 0 if none yet */
  activity: number;
  /** ms Vault.warm took; -1 while it runs */
  warm: number;
}
