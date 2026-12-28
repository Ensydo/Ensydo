/** A fresh database for each worker of the run; the servers the test files start migrate it (server.ts). */
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { ADMIN_DATABASE_URL, WORKERS, workerDb } from './env';

export default async function setup() {
  if (!process.env.TEST_ADMIN_DATABASE_URL) {
    execFileSync(new URL('../../../dev/db.sh', import.meta.url).pathname, { stdio: 'inherit' });
  }
  const admin = postgres(ADMIN_DATABASE_URL, { onnotice: () => {} });
  for (let worker = 1; worker <= WORKERS; worker++) {
    const db = workerDb(worker);
    await admin.unsafe(`drop database if exists ${db} with (force)`);
    await admin.unsafe(`create database ${db}`);
    await admin.unsafe(`alter database ${db} set synchronous_commit = off`);
  }
  await admin.end();
}
