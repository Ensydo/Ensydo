import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { configWarnings, loadConfig } from '../src/config';
import {
  connect,
  exclusive,
  MigrationError,
  migrate,
  migrationFiles,
  pendingMigrations,
  unappliedMigrations,
} from '../src/db';
import { TEST_DATABASE_URL, testConfig, TEST_DATA_KEY } from './env';
import { Client, setupApp } from './helpers';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ensydo-migrations-'));
  dirs.push(d);
  return d;
};

describe('migrations', () => {
  it('in the repo have a number each', async () => {
    const files = await migrationFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(new Set(files.map((f) => parseInt(f, 10))).size).toBe(files.length);
  });

  it('refuse two files with the same number', async () => {
    const dir = tmp();
    writeFileSync(join(dir, '001_init.sql'), '');
    writeFileSync(join(dir, '002_a.sql'), '');
    writeFileSync(join(dir, '002_b.sql'), '');
    const url = pathToFileURL(dir + '/');
    await expect(migrationFiles(url)).rejects.toThrow(MigrationError);
    await expect(migrationFiles(url)).rejects.toThrow(/002_a\.sql and 002_b\.sql/);
  });

  it('keep checksums, fill in missing ones and warn about changed files', async () => {
    const dir = tmp();
    const url = pathToFileURL(dir + '/');
    writeFileSync(join(dir, '001_a.sql'), 'create table a (id int)');
    writeFileSync(join(dir, '002_b.sql'), 'create table b (id int)');
    const schema = `migrations_${process.pid}`;
    const admin = postgres(TEST_DATABASE_URL, { onnotice: () => {} });
    await admin.unsafe(`drop schema if exists ${schema} cascade; create schema ${schema}`);
    const sql = postgres(TEST_DATABASE_URL, {
      onnotice: () => {},
      connection: { search_path: schema },
    });
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    try {
      // A fresh database lacks them all (a server with MIGRATE_ON_START=false won't start).
      expect(await unappliedMigrations(sql as never, url)).toEqual(['001_a.sql', '002_b.sql']);
      expect(await migrate(sql as never, url, warn)).toEqual(['001_a.sql', '002_b.sql']);
      expect(await unappliedMigrations(sql as never, url)).toEqual([]);
      const sums = await sql<{ version: number; checksum: string }[]>`
        select version, checksum from schema_migrations order by version`;
      expect(sums.map((r) => r.checksum)).toEqual([
        expect.stringMatching(/^[0-9a-f]{64}$/),
        expect.stringMatching(/^[0-9a-f]{64}$/),
      ]);
      // A row from before checksums were kept gets the file's.
      await sql`update schema_migrations set checksum = null where version = 1`;
      expect(await migrate(sql as never, url, warn)).toEqual([]);
      const [row] = await sql<{ checksum: string }[]>`
        select checksum from schema_migrations where version = 1`;
      expect(row!.checksum).toBe(sums[0]!.checksum);
      expect(warnings).toEqual([]);
      // An applied file that changed afterwards: a warning, nothing re-run.
      writeFileSync(join(dir, '002_b.sql'), 'create table b (id int, name text)');
      expect(await migrate(sql as never, url, warn)).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining('002_b.sql has changed')]);
      // A pending duplicate is refused before anything runs.
      writeFileSync(join(dir, '003_c.sql'), 'create table c (id int)');
      writeFileSync(join(dir, '003_d.sql'), 'create table d (id int)');
      await expect(pendingMigrations(sql as never, url)).rejects.toThrow(MigrationError);
      await expect(migrate(sql as never, url, warn)).rejects.toThrow(MigrationError);
      const [c] = await sql<{ name: string | null }[]>`select to_regclass('c') as name`;
      expect(c!.name).toBeNull();
    } finally {
      await sql.end();
      await admin.unsafe(`drop schema if exists ${schema} cascade`);
      await admin.end();
    }
  });
});

describe('config checks', () => {
  const base = {
    DATABASE_URL: 'postgres://x',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ENSYDO_APP_URL: 'https://ensydo.example',
  };

  it('migrate at startup unless MIGRATE_ON_START=false', () => {
    expect(loadConfig(base).migrateOnStart).toBe(true);
    expect(loadConfig({ ...base, ENSYDO_MIGRATE_ON_START: 'false' }).migrateOnStart).toBe(false);
  });

  it('refuse ports past 65535', () => {
    expect(() => loadConfig({ ...base, PORT: '70000' })).toThrow(/PORT is invalid/);
    expect(loadConfig({ ...base, PORT: '65535' }).port).toBe(65535);
  });

  it('sign Web Push with VAPID_SUBJECT or APP_URL, and warn about an http:// one', () => {
    expect(loadConfig(base).vapidSubject).toBe('https://ensydo.example');
    expect(configWarnings(loadConfig(base))).toEqual([]);
    const http = loadConfig({ ...base, ENSYDO_APP_URL: 'http://10.0.0.2:8080' });
    expect(configWarnings(http)).toEqual([expect.stringContaining('VAPID_SUBJECT')]);
    const mailto = loadConfig({
      ...base,
      ENSYDO_APP_URL: 'http://10.0.0.2:8080',
      ENSYDO_VAPID_SUBJECT: 'mailto:me@example.com',
    });
    expect(mailto.vapidSubject).toBe('mailto:me@example.com');
    expect(configWarnings(mailto)).toEqual([]);
    expect(
      configWarnings(loadConfig({ ...base, ENSYDO_APP_URL: 'http://localhost:5173' })),
    ).toEqual([]);
    expect(() => loadConfig({ ...base, ENSYDO_VAPID_SUBJECT: 'me@example.com' })).toThrow(
      /VAPID_SUBJECT/,
    );
  });
});

describe('/api/health', () => {
  const { sql } = setupApp();

  it('asks the database', async () => {
    // A busy runner's database can take over the 2 s a deployment waits (j66u7Xff).
    const app = createApp({ config: testConfig, sql, healthDbTimeoutMs: 15_000 });
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, db: true });
  });

  it('says nothing about the running code; /api/version does, signed in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-health-'));
    mkdirSync(join(dir, '_app'));
    writeFileSync(join(dir, '_app/version.json'), '{"version":"1764500000000"}');
    try {
      const app = createApp({
        config: { ...testConfig, staticDir: dir },
        sql,
        healthDbTimeoutMs: 15_000,
      });
      expect(await (await app.request('/api/health')).json()).toEqual({ ok: true, db: true });
      // The version, the build and the web build it serves are /api/version's, signed in only.
      expect((await app.request('/api/version')).status).toBe(401);
      const c = new Client(app);
      await c.login('version');
      const res = await c.request('/api/version');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        version: expect.any(String),
        build: expect.any(Number),
        web: '1764500000000',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is 503 when the database fails', async () => {
    const down = createApp({
      config: testConfig,
      sql: (() => Promise.reject(new Error('down'))) as never,
    });
    const res = await down.request('/api/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, db: false });
  });

  it('is 503 when the database doesn’t answer in time', async () => {
    const hangs = createApp({
      config: testConfig,
      sql: (() => new Promise(() => {})) as never,
      healthDbTimeoutMs: 50,
    });
    const res = await hangs.request('/api/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, db: false });
  });
});

describe('exclusive', () => {
  const a = connect(TEST_DATABASE_URL);
  const b = connect(TEST_DATABASE_URL);
  afterAll(() => Promise.all([a.end(), b.end()]));

  it('skips a job another process is running, and runs it once that one is done', async () => {
    let release!: () => void;
    const running = exclusive(a, 99001, () => new Promise<string>((r) => (release = () => r('a'))));
    await expect.poll(() => release).toBeDefined();
    expect(await exclusive(b, 99001, async () => 'b')).toBeUndefined();
    release();
    expect(await running).toBe('a');
    expect(await exclusive(b, 99001, async () => 'b')).toBe('b');
  });

  it('lets go of the lock when the job fails', async () => {
    await expect(
      exclusive(a, 99002, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await exclusive(b, 99002, async () => 'b')).toBe('b');
  });
});
