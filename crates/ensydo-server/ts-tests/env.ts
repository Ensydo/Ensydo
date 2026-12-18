/** Where the tests' database is (TEST_INSTANCE moves it, dev/test-instance.ts). */
import { testDb } from '../../../dev/test-instance';

export const TEST_DB = testDb('ensydo_test');
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo';
export const TEST_DATABASE_URL = ADMIN_DATABASE_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
/** The tests' data key (ENSYDO_DATA_KEY): 32 bytes, fixed. */
export const TEST_DATA_KEY = Buffer.alloc(32, 7).toString('base64');
