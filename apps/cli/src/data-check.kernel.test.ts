// data-check with the real Rust kernel (crates/dev/cli-kernel.sh builds it). rust.yml's `cli-kernel`
// job builds it and sets ENSYDO_KERNEL_TEST=required, so there it can't be skipped; elsewhere
// (`pnpm test`, without a Rust toolchain) it runs when the kernel has been built.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromBase64, MemoryStorage, openRecords, type OpenJob } from '@ensydo/core';
import { dataCheck, verdict } from './data-check';
import { seedAccount } from './data-check.fixture';
import { loadKernel } from './kernel';
import { loadKernelPackage } from './kernel-pkg';

const built = !!(await loadKernelPackage());
if (!built && process.env.ENSYDO_KERNEL_TEST === 'required')
  throw new Error("The Rust kernel isn't built: run crates/dev/cli-kernel.sh");

/** record-crypto.ts's records (crates/ensydo-kernel/fixtures): every format, broken ones too */
interface RecordFixture {
  key: string;
  records: { address: OpenJob['address']; data: string }[];
}

describe.runIf(built)('ensydo data-check with the Rust kernel', () => {
  it('reads a seeded account as TS does, legacy shapes included', async () => {
    const seeded = await seedAccount();
    const report = await dataCheck({
      transport: seeded.server.transport(),
      storage: new MemoryStorage(),
      userId: seeded.userId,
      masterKey: seeded.masterKey,
      kernel: await loadKernel(),
      shares: async () => seeded.shares,
      device: seeded.device,
    });
    expect(report.failures).toEqual([]);
    expect(report.unreadable).toEqual([]);
    expect(report.same).toBe(
      [...seeded.server.records.values()].filter((r) => r.ciphertext).length,
    );
    expect(report.shares).toBe(1);
    expect(report.masterKey).toBe('same');
  });

  it("agrees with TS on every record format and every way one can't be read", async () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL('../../../crates/ensydo-kernel/fixtures/records.fixture.json', import.meta.url),
        'utf8',
      ),
    ) as RecordFixture;
    const key = await fromBase64(fixture.key);
    const jobs: OpenJob[] = await Promise.all(
      fixture.records.map(async (r) => ({
        address: r.address,
        key,
        data: await fromBase64(r.data),
      })),
    );
    const kernel = await loadKernel();
    const [ts, rust] = [await openRecords(jobs), await kernel.openRecords(jobs)];
    expect(ts.map((t, i) => verdict(t, rust[i]!))).toEqual(jobs.map(() => null));
    // Both ways a record can't be opened came up (its payloads aren't whole ones: schema).
    expect(new Set(ts.map((t) => ('error' in t ? t.error : 'payload')))).toEqual(
      new Set(['schema', 'decrypt']),
    );
  });
});
