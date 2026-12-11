import type { Attributes } from '@opentelemetry/api';
import { VAULT_MEASURE, type StartTimes, type VaultCallDetail } from './native/vault-timing';

/**
 * The "app start" span's view of the Android app's Keystore calls and native start
 * (native/vault-timing.ts; NyeOW4tD). Content free: counts and ms only.
 */

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0));

/**
 * The span's attributes for the calls answered by `until` (painted): how many, their time in all
 * (round trips), waiting for Capacitor's plugin thread (`wait`), for Vault's threads (`pool`), in
 * the Keystore, the longest, and the first's Keystore time (the key's lookup if the warm-up hadn't
 * done it) and what it found of the warm-up. Nothing when there were none.
 */
export function vaultAttributes(measures: PerformanceEntry[], until: number): Attributes {
  const calls = measures.filter(
    (m) => m.name === VAULT_MEASURE && m.startTime + m.duration <= until,
  );
  if (!calls.length) return {};
  const details = calls.map((m) => ((m as PerformanceMeasure).detail ?? {}) as VaultCallDetail);
  const known = (k: 'wait' | 'pool' | 'ms') =>
    details.map((d) => d[k]).filter((v): v is number => typeof v === 'number');
  return {
    'ensydo.start.vault.calls': calls.length,
    'ensydo.start.vault.total_ms': sum(calls.map((m) => m.duration)),
    'ensydo.start.vault.max_ms': Math.round(Math.max(...calls.map((m) => m.duration))),
    'ensydo.start.vault.wait_ms': known('wait').length ? sum(known('wait')) : undefined,
    'ensydo.start.vault.pool_ms': known('pool').length ? sum(known('pool')) : undefined,
    'ensydo.start.vault.op_ms': known('ms').length ? sum(known('ms')) : undefined,
    'ensydo.start.vault.first_op_ms': details[0]?.ms,
    // The warm-up's ms as the first call found it: -1 when it still ran then
    'ensydo.start.vault.first_warm_ms': details[0]?.warm,
  };
}

/** Each call as two span events (sent and answered), so a trace shows them side by side. */
export function vaultEvents(measures: PerformanceEntry[], until: number) {
  return measures
    .filter((m) => m.name === VAULT_MEASURE && m.startTime + m.duration <= until)
    .flatMap((m) => {
      const op = ((m as PerformanceMeasure).detail as VaultCallDetail | undefined)?.op ?? 'open';
      return [
        { name: `vault ${op}`, at: m.startTime },
        { name: `vault ${op} done`, at: m.startTime + m.duration },
      ];
    });
}

/** A process older than this at the navigation was already running: not a cold start */
const COLD_MS = 30_000;

/**
 * The native part of a cold start, before the WebView's navigation (`timeOrigin`, wall-clock ms):
 * from the process's start to the activity and to the navigation, and the Keystore warm-up's ms.
 * Only the warm-up for a start whose process was running already (the activity made again).
 */
export function nativeAttributes(times: StartTimes | null, timeOrigin: number): Attributes {
  if (!times) return {};
  const toNav = timeOrigin - times.process;
  const cold = toNav > 0 && toNav < COLD_MS;
  return {
    'ensydo.start.native.cold': cold,
    'ensydo.start.native.nav_ms': cold ? Math.round(toNav) : undefined,
    'ensydo.start.native.activity_ms':
      cold && times.activity > 0 ? Math.round(times.activity - times.process) : undefined,
    'ensydo.start.vault.warm_ms': times.warm,
  };
}
