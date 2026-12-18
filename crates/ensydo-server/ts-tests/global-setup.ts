/** A fresh database for the run; the servers the test files start migrate it (server.ts). */
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { ADMIN_DATABASE_URL, TEST_DB } from './env';

export default async function setup() {
  if (!process.env.TEST_ADMIN_DATABASE_URL) {
    execFileSync(new URL('../../../dev/db.sh', import.meta.url).pathname, { stdio: 'inherit' });
  }
  const admin = postgres(ADMIN_DATABASE_URL, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB} with (force)`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.unsafe(`alter database ${TEST_DB} set synchronous_commit = off`);
  await admin.end();
}
