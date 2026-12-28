import { DatabaseSync, type Database, type StatementSync } from './sqlite';
import {
  commentTaskOf,
  isCold,
  isHotRecord,
  parentOf,
  withStart,
  type LocalRecord,
  type StorageAdapter,
} from '@ensydo/kernel';

/**
 * The sync engine's local storage in a SQLite file (node:sqlite, built into Node). Records are
 * kept as JSON; `dirty` and `pending` get their own columns for the engine's queries, and a
 * pending server version's ciphertext its own blob column (bytes, not JSON).
 */
export class SqliteStorage implements StorageAdapter {
  private constructor(private readonly db: Database) {}

  /** Prepared statements, made once each */
  private statements = new Map<string, StatementSync>();
  private sql(query: string): StatementSync {
    let s = this.statements.get(query);
    if (!s) this.statements.set(query, (s = this.db.prepare(query)));
    return s;
  }

  static open(path: string): SqliteStorage {
    const db = new DatabaseSync(path);
    db.exec(`
      pragma journal_mode = wal;
      -- With WAL, a crash of the CLI loses nothing and the file can't corrupt at this level;
      -- only a power cut (or OS crash) may lose the last commits. Far fewer fsyncs.
      pragma synchronous = normal;
      create table if not exists records (
        id text primary key,
        dirty integer not null,
        pending integer not null,
        data text not null
      );
      create table if not exists meta (key text primary key, value text not null);
    `);
    // Computed from the JSON, so databases from before this index need no backfill.
    const columns = db.prepare('pragma table_xinfo(records)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'space_id'))
      db.exec(
        `alter table records add column space_id text generated always as (json_extract(data, '$.spaceId')) virtual`,
      );
    db.exec('create index if not exists records_space on records (space_id)');
    if (!columns.some((c) => c.name === 'ciphertext'))
      db.exec('alter table records add column ciphertext blob');
    // A sync asks for these; without an index that read every record each time.
    db.exec('create index if not exists records_dirty on records (dirty) where dirty = 1');
    db.exec('create index if not exists records_pending on records (pending) where pending = 1');
    // Cold records (completed more than COLD_DAYS ago, core's isCold) by index, so most commands
    // read only the others. Computed from the record's own data like space_id: an
    // older CLI writing to this file keeps them right, and older files need no backfill.
    if (!columns.some((c) => c.name === 'completed_at'))
      db.exec(
        `alter table records add column completed_at text generated always as (json_extract(data, '$.payload.fields.completedAt')) virtual`,
      );
    if (!columns.some((c) => c.name === 'parent_id'))
      db.exec(
        `alter table records add column parent_id text generated always as (json_extract(data, '$.payload.fields.parent')) virtual`,
      );
    db.exec(
      'create index if not exists records_completed on records (space_id, completed_at) where completed_at is not null',
    );
    db.exec(
      'create index if not exists records_completed_at on records (completed_at) where completed_at is not null',
    );
    db.exec(
      'create index if not exists records_parent on records (parent_id) where parent_id is not null',
    );
    // Comments by their task (childrenOf), the same way.
    if (!columns.some((c) => c.name === 'item_id'))
      db.exec(
        `alter table records add column item_id text generated always as (json_extract(data, '$.payload.fields.item')) virtual`,
      );
    db.exec(
      'create index if not exists records_item on records (item_id) where item_id is not null',
    );
    return new SqliteStorage(db);
  }

  close() {
    this.db.close();
  }

  private read(rows: unknown[]): LocalRecord[] {
    return rows.map((row) => {
      const { data, ciphertext } = row as { data: string; ciphertext: Uint8Array | null };
      const r = JSON.parse(data) as LocalRecord;
      if (r.pending && ciphertext) r.pending.ciphertext = new Uint8Array(ciphertext);
      return withStart(r);
    });
  }

  private static write(r: LocalRecord): { data: string; ciphertext: Uint8Array | null } {
    if (!r.pending) return { data: JSON.stringify(r), ciphertext: null };
    const { ciphertext, ...pending } = r.pending;
    return { data: JSON.stringify({ ...r, pending }), ciphertext };
  }

  async get(id: string) {
    return this.read(this.sql('select data, ciphertext from records where id = ?').all(id))[0];
  }
  async getMany(ids: string[]) {
    const select = this.sql('select data, ciphertext from records where id = ?');
    return ids.map((id) => this.read(select.all(id))[0]);
  }
  async all() {
    return this.read(this.sql('select data, ciphertext from records').all());
  }
  // The index holds any string at that path; what counts is isCold (an item's).
  async hot(cutoff: string) {
    return this.read(
      this.sql(
        `select data, ciphertext from records
         where completed_at is null or completed_at >= ?
           or json_type(data, '$.payload.fields.completedAt') is not 'text'
           or json_extract(data, '$.payload.type') is not 'item'`,
      ).all(cutoff),
    );
  }
  async cold(cutoff: string, spaceId?: string) {
    const rows =
      spaceId === undefined
        ? this.sql(
            'select data, ciphertext from records where completed_at is not null and completed_at < ?',
          ).all(cutoff)
        : this.sql(
            'select data, ciphertext from records where space_id = ? and completed_at is not null and completed_at < ?',
          ).all(spaceId, cutoff);
    return this.read(rows).filter((r) => isCold(r, cutoff));
  }
  async coldCount(cutoff: string, spaceId?: string) {
    const row = (
      spaceId === undefined
        ? this.sql(
            'select count(*) as n from records where completed_at is not null and completed_at < ?',
          ).get(cutoff)
        : this.sql(
            'select count(*) as n from records where space_id = ? and completed_at is not null and completed_at < ?',
          ).get(spaceId, cutoff)
    ) as { n: number };
    return row.n;
  }
  async coldChildren(cutoff: string, parents: string[]) {
    const select = this.sql(
      'select data, ciphertext from records where parent_id = ? and completed_at is not null and completed_at < ?',
    );
    return parents
      .flatMap((p) => this.read(select.all(p, cutoff)))
      .filter((r) => isCold(r, cutoff));
  }
  async childrenOf(parents: string[]) {
    const select = this.sql(
      'select data, ciphertext from records where parent_id = ? or item_id = ?',
    );
    const of = new Set(parents);
    return parents
      .flatMap((p) => this.read(select.all(p, p)))
      .filter((r) => of.has(parentOf(r) ?? commentTaskOf(r) ?? ''));
  }
  async bySpace(spaceId: string) {
    return this.read(
      this.sql('select data, ciphertext from records where space_id = ?').all(spaceId),
    );
  }
  async listRecords() {
    return (
      await this.read(this.sql('select data, ciphertext from records where id = space_id').all())
    ).filter((r) => r.payload?.type === 'list');
  }
  async hotOf(spaceId: string, cutoff: string) {
    return (
      await this.read(
        this.sql(
          `select data, ciphertext from records
           where space_id = ? and (completed_at is null or completed_at >= ?
             or json_type(data, '$.payload.fields.completedAt') is not 'text')`,
        ).all(spaceId, cutoff),
      )
    ).filter((r) => isHotRecord(r, cutoff));
  }
  async dirty() {
    return (
      await this.read(this.sql('select data, ciphertext from records where dirty = 1').all())
    ).filter((r) => r.payload);
  }
  async pending() {
    return this.read(this.sql('select data, ciphertext from records where pending = 1').all());
  }

  /** Ends a transaction that failed. On a full disk SQLite has ended it already: nothing to do then. */
  private rollback() {
    try {
      this.db.exec('rollback');
    } catch {
      // The write's own error is the one to tell ("database or disk is full").
    }
  }

  async modify(
    ids: string[],
    fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ) {
    const select = this.sql('select data, ciphertext from records where id = ?');
    const upsert = this.sql(
      `insert into records (id, dirty, pending, data, ciphertext) values (?, ?, ?, ?, ?)
       on conflict (id) do update set dirty = excluded.dirty, pending = excluded.pending,
         data = excluded.data, ciphertext = excluded.ciphertext`,
    );
    this.db.exec('begin immediate');
    try {
      for (const id of ids) {
        const next = fn(this.read(select.all(id))[0], id);
        if (!next) continue;
        const { data, ciphertext } = SqliteStorage.write(next);
        upsert.run(id, next.dirty ? 1 : 0, next.pending ? 1 : 0, data, ciphertext);
      }
      this.db.exec('commit');
    } catch (err) {
      this.rollback();
      throw err;
    }
  }

  async remove(ids: string[]) {
    const del = this.sql('delete from records where id = ?');
    // One transaction, not one per record.
    this.db.exec('begin immediate');
    try {
      for (const id of ids) del.run(id);
      this.db.exec('commit');
    } catch (err) {
      this.rollback();
      throw err;
    }
  }
  async removeUnchanged(revs: Map<string, number>) {
    const select = this.sql('select data, ciphertext from records where id = ?');
    const del = this.sql('delete from records where id = ?');
    const changed: string[] = [];
    this.db.exec('begin immediate');
    try {
      for (const [id, rev] of revs) {
        const cur = this.read(select.all(id))[0];
        if (cur && cur.rev !== rev) changed.push(id);
        else del.run(id);
      }
      this.db.exec('commit');
    } catch (err) {
      this.rollback();
      throw err;
    }
    return changed;
  }
  async getMeta(key: string) {
    return this.readMeta(key);
  }
  async setMeta(key: string, value: string) {
    this.writeMeta(key, value);
  }
  async updateMeta(key: string, fn: (current: string | undefined) => string | undefined) {
    this.db.exec('begin immediate');
    try {
      // Synchronous throughout: an await here would let another call start a transaction.
      const next = fn(this.readMeta(key));
      if (next !== undefined) this.writeMeta(key, next);
      this.db.exec('commit');
    } catch (err) {
      this.rollback();
      throw err;
    }
  }
  private readMeta(key: string) {
    const row = this.sql('select value from meta where key = ?').get(key) as
      { value: string } | undefined;
    return row?.value;
  }
  private writeMeta(key: string, value: string) {
    this.sql(
      'insert into meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value',
    ).run(key, value);
  }
  async clear() {
    this.db.exec('delete from records; delete from meta;');
  }
}
