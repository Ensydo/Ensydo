import { describe, expect, it } from 'vitest';
import { VAULT_MEASURE, recordVaultCall } from './native/vault-timing';
import { nativeAttributes, vaultAttributes, vaultEvents } from './telemetry-vault';

const call = (startTime: number, duration: number, detail: object) =>
  ({
    name: VAULT_MEASURE,
    entryType: 'measure',
    startTime,
    duration,
    detail,
  }) as unknown as PerformanceMeasure;

describe('vault timing', () => {
  // The S23 shape: three opens queued behind each other, the first one paying for the key.
  const calls = [
    call(300, 180, { op: 'open', wait: 2, pool: 0, ms: 170, warm: -1 }),
    call(310, 330, { op: 'open', wait: 175, pool: 0, ms: 150, warm: -1 }),
    call(320, 480, { op: 'open', wait: 20, pool: 300, ms: 150, warm: 90 }),
    call(2000, 50, { op: 'seal', wait: 1, ms: 40, warm: 90 }),
  ];

  it('sums the calls answered before painted, content free', () => {
    const a = vaultAttributes(calls, 900);
    expect(a).toEqual({
      'ensydo.start.vault.calls': 3,
      'ensydo.start.vault.total_ms': 990,
      'ensydo.start.vault.max_ms': 480,
      'ensydo.start.vault.wait_ms': 197,
      'ensydo.start.vault.pool_ms': 300,
      'ensydo.start.vault.op_ms': 470,
      'ensydo.start.vault.first_op_ms': 170,
      'ensydo.start.vault.first_warm_ms': -1,
    });
    for (const v of Object.values(a)) expect(typeof v).toBe('number');
  });

  it('leaves the native parts out for an APK that sends no timing, and adds nothing without calls', () => {
    const a = vaultAttributes([call(300, 120, { op: 'open' })], 900);
    expect(a['ensydo.start.vault.calls']).toBe(1);
    expect(a['ensydo.start.vault.wait_ms']).toBeUndefined();
    expect(a['ensydo.start.vault.first_warm_ms']).toBeUndefined();
    expect(vaultAttributes([], 900)).toEqual({});
  });

  it('gives each call a sent and an answered event', () => {
    expect(vaultEvents(calls.slice(0, 1), 900)).toEqual([
      { name: 'vault open', at: 300 },
      { name: 'vault open done', at: 480 },
    ]);
  });

  it('times the native start of a cold start only', () => {
    const times = { process: 10_000, activity: 10_150, warm: 80 };
    expect(nativeAttributes(times, 10_600)).toEqual({
      'ensydo.start.native.cold': true,
      'ensydo.start.native.nav_ms': 600,
      'ensydo.start.native.activity_ms': 150,
      'ensydo.start.vault.warm_ms': 80,
    });
    // The process ran already (the activity made again): only the warm-up
    expect(nativeAttributes(times, 10_000 + 120_000)).toEqual({
      'ensydo.start.native.cold': false,
      'ensydo.start.native.nav_ms': undefined,
      'ensydo.start.native.activity_ms': undefined,
      'ensydo.start.vault.warm_ms': 80,
    });
    expect(nativeAttributes(null, 1)).toEqual({});
  });

  it('records a measure with only the numbers of the reply', () => {
    performance.clearMeasures(VAULT_MEASURE);
    const start = performance.now();
    recordVaultCall('open', start, {
      wait: 3,
      pool: 1,
      ms: 12,
      warm: 40,
      plain: 'secret',
    } as never);
    const [m] = performance.getEntriesByName(VAULT_MEASURE, 'measure') as PerformanceMeasure[];
    expect(m?.detail).toEqual({ op: 'open', wait: 3, pool: 1, ms: 12, warm: 40 });
    expect(JSON.stringify(m?.detail)).not.toContain('secret');
  });
});
