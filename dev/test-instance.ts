/**
 * Lets several checkouts (e.g. git worktrees of parallel sessions) run the tests at the same
 * time: TEST_INSTANCE=n gives databases a `_n` suffix and moves ports up by 10·n. Importing this
 * leases the instance for the run (test-lease.ts): a second run on the same n stops at once.
 */
import { leaseTestInstance } from './test-lease';

export const TEST_INSTANCE = leaseTestInstance();
export const testPort = (base: number) => base + TEST_INSTANCE * 10;
export const testDb = (name: string) => (TEST_INSTANCE ? `${name}_${TEST_INSTANCE}` : name);
