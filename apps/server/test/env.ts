import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testDb } from '../dev/test-instance';
import type { Config } from '../src/config';
import { parseDataKey, useDataKey } from '../src/data-key';

export const TEST_DB = testDb('ensydo_test');
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo';
export const TEST_DATABASE_URL = ADMIN_DATABASE_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
export const TEST_APP_URL = 'http://app.test';

/** The tests' data key (ENSYDO_DATA_KEY): 32 bytes, fixed, so every test file seals the same way. */
export const TEST_DATA_KEY = Buffer.alloc(32, 7).toString('base64');
export const testDataKey = parseDataKey(TEST_DATA_KEY);
// Functions tests call without an app (findPasswordUser, ...) need it set too.
useDataKey(testDataKey);

export const testConfig: Config = {
  databaseUrl: TEST_DATABASE_URL,
  dataKey: testDataKey,
  appUrl: new URL(TEST_APP_URL),
  vapidSubject: 'mailto:ensydo@app.test',
  passwordSignup: 'open',
  host: '127.0.0.1',
  port: 0,
  staticDir: undefined,
  mail: { transport: 'smtp://mail.test', from: 'ensydo <ensydo@app.test>' },
  // As app.ensydo.com: addresses proven with a code (tests of the default set it to true).
  emailsVerified: false,
  // People are found by email, as on a self-hosted server (app.ensydo.com's `auto` is off: the
  // tests of that set it, share-requests.test.ts).
  userDiscovery: 'on',
  migrateOnStart: true,
  operator: {},
  telemetry: undefined,
  usageStats: true,
  calendarAllowHosts: ['localhost'],
  androidCertFingerprints: [],
  appLinkLogin: false,
  androidPlay: false,
  androidReleases: undefined,
  passkeyOrigins: [],
  fcm: undefined,
  billing: undefined,
  donate: undefined,
  feedback: true,
  models: {},
  files: {
    dir: join(tmpdir(), `ensydo-files-${process.pid}`),
    // The attachment tests on a real S3 server: an existing bucket there (storage.test.ts).
    s3: process.env.TEST_S3_FILES_BUCKET
      ? {
          endpoint: new URL(process.env.TEST_S3_ENDPOINT!),
          bucket: process.env.TEST_S3_FILES_BUCKET,
          region: process.env.TEST_S3_REGION ?? 'us-east-1',
          accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? '',
          secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? '',
        }
      : undefined,
    maxFileBytes: 1024 * 1024,
    quotaBytes: 3 * 1024 * 1024,
  },
};
