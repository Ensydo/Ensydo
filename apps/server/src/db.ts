import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { traceQueries } from './db-trace';

export type Sql = postgres.Sql;

/**
 * TLS to the database checked against `ca` (DATABASE_CA, PEM), as libpq does with a root
 * certificate: the chain always, the host name too with `sslmode=verify-full` in the URL. Without
 * a CA the URL's sslmode alone decides (`require` encrypts but takes any certificate).
 */
export function databaseTls(url: string, ca: string | undefined) {
  if (!ca) return undefined;
  let mode: string | null = null;
  try {
    mode = new URL(url).searchParams.get('sslmode');
  } catch {
    // Not a URL (a bare connection string): the chain check alone.
  }
  return mode === 'verify-full'
    ? { ca, rejectUnauthorized: true }
    : { ca, rejectUnauthorized: true, checkServerIdentity: () => undefined };
}

export function connect(url: string, ca?: string): Sql {
  const ssl = databaseTls(url, ca);
  const sql = postgres(url, {
    ...(ssl ? { ssl } : {}),
    onnotice: () => {},
    // bigint (seq) as a JS number; safe up to 2^53.
    types: {
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: number) => String(x),
        parse: (x: string) => Number(x),
      },
    },
    transform: { undefined: null },
  });
  traceQueries(sql);
  return sql;
}

/** Advisory lock keys of the jobs only one server process runs at a time (`exclusive`). */
export const LOCKS = {
  migrate: 4242001,
  fileCleanup: 4242002,
  trialStart: 4242003,
  trialSweep: 4242004,
  billingRecheck: 4242005,
  dataKeyBackfill: 4242006,
  trashPurge: 4242007,
} as const;

/**
 * Runs `fn` unless another server process on this database is running the same job right now
 * (several instances: each one's timer fires, one does the work). Holds a session-level advisory
 * lock on a reserved connection for the run; it goes with the connection if the process dies.
 * Returns undefined when it skipped.
 */
export async function exclusive<T>(
  sql: Sql,
  key: number,
  fn: () => Promise<T>,
): Promise<T | undefined> {
  const conn = await sql.reserve();
  try {
    const [row] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(${key}) as ok`;
    if (!row?.ok) return undefined;
    try {
      return await fn();
    } finally {
      await conn`select pg_advisory_unlock(${key})`;
    }
  } finally {
    conn.release();
  }
}

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);

export class MigrationError extends Error {}

/**
 * The numbered .sql files in `dir`, in order. Two with the same number (parallel branches that
 * both took the next one) are refused: one of them would crash on the primary key or be skipped
 * for good.
 */
export async function migrationFiles(dir: URL = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const seen = new Map<number, string>();
  for (const file of files) {
    const version = parseInt(file, 10);
    const other = seen.get(version);
    if (other)
      throw new MigrationError(
        `two migrations have the number ${version}: ${other} and ${file}; renumber one`,
      );
    seen.set(version, file);
  }
  return files;
}

const checksum = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * The migrations `migrate` would apply to a database that already has some applied; [] for a
 * fresh one (nothing to lose) or when it's up to date.
 */
export async function pendingMigrations(sql: Sql, dir: URL = MIGRATIONS_DIR): Promise<string[]> {
  const [table] = await sql<
    { name: string | null }[]
  >`select to_regclass('schema_migrations') as name`;
  if (!table?.name) return [];
  const done = new Set(
    (await sql<{ version: number }[]>`select version from schema_migrations`).map((r) => r.version),
  );
  if (!done.size) return [];
  const files = await migrationFiles(dir);
  return files.filter((f) => !done.has(parseInt(f, 10)));
}

/** Every migration not applied yet, all of them for a fresh database (a server that doesn't migrate). */
export async function unappliedMigrations(sql: Sql, dir: URL = MIGRATIONS_DIR): Promise<string[]> {
  const files = await migrationFiles(dir);
  const [table] = await sql<
    { name: string | null }[]
  >`select to_regclass('schema_migrations') as name`;
  if (!table?.name) return files;
  const done = new Set(
    (await sql<{ version: number }[]>`select version from schema_migrations`).map((r) => r.version),
  );
  return files.filter((f) => !done.has(parseInt(f, 10)));
}

/**
 * Applies numbered .sql files from migrations/ that haven't run yet, all in one transaction.
 * Each one's SHA-256 is kept (`checksum`; rows from before it was recorded get the file's
 * current one); `warn` hears of applied migrations whose file has changed since.
 */
export async function migrate(
  sql: Sql,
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
    // Serialise concurrent startups.
    await tx`select pg_advisory_xact_lock(${LOCKS.migrate})`;
    await tx`create table if not exists schema_migrations (
      version integer primary key,
      name text not null,
      applied_at timestamptz not null default now()
    )`;
    // Additive: databases from before checksums were kept have none for their applied rows.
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
