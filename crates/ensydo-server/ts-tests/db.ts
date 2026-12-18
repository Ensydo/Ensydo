/**
 * The migrations as the server applies them (crates/ensydo-server/src/db.rs `migrate`): the
 * files in `migrations/` in order, each in the one transaction under the migrate lock, recorded
 * in `schema_migrations` with its checksum. For migration-data.test.ts, which runs them on
 * schemas of its own, version by version.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import type postgres from 'postgres';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
/** db.rs `locks::MIGRATE` */
const MIGRATE_LOCK = 4242001;

/** The migration files, in order; two with the same number are an error. */
export async function migrationFiles(dir: URL = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const seen = new Map<number, string>();
  for (const file of files) {
    const version = parseInt(file, 10);
    const other = seen.get(version);
    if (other) throw new Error(`two migrations have the number ${version}: ${other} and ${file}`);
    seen.set(version, file);
  }
  return files;
}

const checksum = (text: string) => createHash('sha256').update(text).digest('hex');

/** Applies the migrations in `dir` the database doesn't have yet; returns the ones it applied. */
export async function migrate(
  sql: postgres.Sql,
  dir: URL = MIGRATIONS_DIR,
  warn: (message: string) => void = console.warn,
): Promise<string[]> {
  const files = await migrationFiles(dir);
  const texts = new Map(
    await Promise.all(
      files.map(async (f) => [f, await readFile(new URL(f, dir), 'utf8')] as const),
    ),
  );
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${MIGRATE_LOCK})`;
    await tx`create table if not exists schema_migrations (
      version integer primary key,
      name text not null,
      applied_at timestamptz not null default now()
    )`;
    await tx`alter table schema_migrations add column if not exists checksum text`;
    const done = new Map(
      (
        await tx<
          { version: number; checksum: string | null }[]
        >`select version, checksum from schema_migrations`
      ).map((r) => [r.version, r.checksum]),
    );
    for (const file of files) {
      const version = parseInt(file, 10);
      const text = texts.get(file)!;
      const sum = checksum(text);
      if (done.has(version)) {
        const known = done.get(version);
        if (known === null)
          await tx`update schema_migrations set checksum = ${sum} where version = ${version}`;
        else if (known !== sum)
          warn(`migration ${file} has changed since it was applied (checksum differs)`);
        continue;
      }
      await tx.unsafe(text);
      await tx`insert into schema_migrations (version, name, checksum)
        values (${version}, ${file}, ${sum})`;
      applied.push(file);
    }
  });
  return applied;
}
