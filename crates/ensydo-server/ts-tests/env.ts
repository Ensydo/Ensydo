/** Where the tests' database is (TEST_INSTANCE moves it, dev/test-instance.ts). */
import { testDb } from '../../../dev/test-instance';

/** Test files that run at once, each worker on a database of its own */
export const WORKERS = 4;
export const workerDb = (worker: number | string) => `${testDb('ensydo_test')}_w${worker}`;
export const TEST_DB = workerDb(process.env.VITEST_POOL_ID ?? 1);
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo';
export const TEST_DATABASE_URL = ADMIN_DATABASE_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
/** The tests' data key (ENSYDO_DATA_KEY): 32 bytes, fixed. */
export const TEST_DATA_KEY = Buffer.alloc(32, 7).toString('base64');
