import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { connect, migrate } from '../src/db';
import { ADMIN_DATABASE_URL, TEST_DATABASE_URL, TEST_DB } from './env';

export default async function setup() {
  if (!process.env.TEST_ADMIN_DATABASE_URL) {
    execFileSync(new URL('../../../dev/db.sh', import.meta.url).pathname, { stdio: 'inherit' });
  }
  const admin = postgres(ADMIN_DATABASE_URL, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB} with (force)`);
  await admin.unsafe(`create database ${TEST_DB}`);
  // Commits don't wait for the disk: on a CI runner whose disk another job kept busy, DB-heavy
  // files took up to 75× as long and tests ran out of time (UZcPhzhJ). A crash loses nothing here.
  await admin.unsafe(`alter database ${TEST_DB} set synchronous_commit = off`);
  await admin.end();

  const sql = connect(TEST_DATABASE_URL);
  await migrate(sql);
  await sql.end();
}
