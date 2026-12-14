#![forbid(unsafe_code)]
//! The native storage shell: local records and meta values in a SQLite file, compiled in
//! (`rusqlite`'s `bundled` SQLite). It carries out the core's storage requests
//! ([`StorageOp`], answered with an [`Answer`]; `crates/docs/core-pattern.md`, "Storage effects")
//! and has every method of `packages/core/src/sync/storage.ts` `StorageAdapter`, including the
//! kernel's trait ([`StorageAdapter`]) for the engine. Android and later iOS reach it through
//! `ensydo-core-uniffi`'s `SqliteStore`.
//!
//! A port of the CLI's `apps/cli/src/storage.ts` `SqliteStorage`: the same tables, columns and
//! indexes, so its queries and their reasons carry over. Records are kept as JSON; `dirty` and
//! `pending` get their own columns for the engine's queries, and a pending server version's
//! ciphertext a blob column (bytes, not JSON). The columns the indexes need (`space_id`,
//! `completed_at`, `parent_id`, `item_id`) are computed from the JSON, so they can't go stale.
//! Tests: `tests/cases.rs` (`sync/storage-cases.ts`'s cases) and `tests/core.rs` (the core's
//! sync engine on this store).

use std::fmt::Display;

use ensydo_core::{Answer, PutRow, RevOf, StorageOp};
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Steps, StorageAdapter, StorageError, comment_task_of, is_cold,
    parent_of, with_start,
};
use rusqlite::{Connection, OptionalExtension, Params, Transaction, TransactionBehavior, params};
use serde_json::Value;

/// What a failed SQLite call or a record that doesn't read becomes: the storage's exception.
fn failed(e: impl Display) -> StorageError {
    StorageError(e.to_string())
}

type Result<T> = std::result::Result<T, StorageError>;

/// The tables and indexes, as the CLI's `SqliteStorage.open` makes them. A new file only, so
/// the computed columns are part of the table from the start.
const SCHEMA: &str = "
  pragma journal_mode = wal;
  -- With WAL, a crash of the app loses nothing and the file can't corrupt at this level; only a
  -- power cut (or OS crash) may lose the last commits. Far fewer fsyncs.
  pragma synchronous = normal;
  -- The schema's version, so a later change migrates the file instead of failing on it.
  pragma user_version = 1;
  create table if not exists records (
    id text primary key,
    dirty integer not null,
    pending integer not null,
    data text not null,
    ciphertext blob,
    space_id text generated always as (json_extract(data, '$.spaceId')) virtual,
    completed_at text generated always as (json_extract(data, '$.payload.fields.completedAt')) virtual,
    parent_id text generated always as (json_extract(data, '$.payload.fields.parent')) virtual,
    item_id text generated always as (json_extract(data, '$.payload.fields.item')) virtual
  );
  create table if not exists meta (key text primary key, value text not null);
  create index if not exists records_space on records (space_id);
  -- A sync asks for these; without an index that read every record each time.
  create index if not exists records_dirty on records (dirty) where dirty = 1;
  create index if not exists records_pending on records (pending) where pending = 1;
  -- Cold records (completed more than COLD_DAYS ago, isCold) by index, so a start reads only
  -- the others.
  create index if not exists records_completed on records (space_id, completed_at)
    where completed_at is not null;
  create index if not exists records_completed_at on records (completed_at)
    where completed_at is not null;
  create index if not exists records_parent on records (parent_id) where parent_id is not null;
  -- Comments by their task (childrenOf), the same way.
  create index if not exists records_item on records (item_id) where item_id is not null;
";

const SELECT: &str = "select data, ciphertext from records";

/// Local storage in one SQLite file. Each call is one transaction. Not `Sync`: a shell that
/// shares it across threads puts it behind a lock (`ensydo-core-uniffi` does).
pub struct SqliteStore {
    db: Connection,
}

/// A record as a row: its JSON without the pending ciphertext, and that ciphertext.
fn encode(mut r: LocalRecord) -> Result<(String, Option<Vec<u8>>)> {
    let ciphertext = r
        .pending
        .as_mut()
        .map(|p| std::mem::take(&mut p.ciphertext));
    Ok((serde_json::to_string(&r).map_err(failed)?, ciphertext))
}

/// A row as the record it holds, read as `withStart` reads it.
fn decode(data: &str, ciphertext: Option<Vec<u8>>) -> Result<LocalRecord> {
    let mut r: LocalRecord = serde_json::from_str(data).map_err(failed)?;
    if let (Some(p), Some(c)) = (r.pending.as_mut(), ciphertext) {
        p.ciphertext = c;
    }
    with_start(r).map_err(failed)
}

/// `isLater`: history chunks and comments, read after the first screen.
fn is_later(r: &LocalRecord) -> bool {
    let kind = r
        .payload
        .as_ref()
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str);
    matches!(kind, Some("log" | "comment"))
}

fn is_type(r: &LocalRecord, kind: &str) -> bool {
    r.payload
        .as_ref()
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        == Some(kind)
}

impl SqliteStore {
    /// Opens (or makes) the store in the file at `path`.
    ///
    /// # Errors
    /// SQLite can't open or set up the file.
    pub fn open(path: &str) -> Result<Self> {
        Self::init(Connection::open(path).map_err(failed)?)
    }

    /// A store in memory, gone when dropped (tests).
    ///
    /// # Errors
    /// SQLite can't set it up.
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory().map_err(failed)?)
    }

    fn init(db: Connection) -> Result<Self> {
        db.execute_batch(SCHEMA).map_err(failed)?;
        Ok(Self { db })
    }

    /// One transaction that writes: `immediate`, so a second connection to the file waits
    /// instead of failing halfway. Dropped without `commit`, it rolls back.
    fn write(&self) -> Result<Transaction<'_>> {
        Transaction::new_unchecked(&self.db, TransactionBehavior::Immediate).map_err(failed)
    }

    /// One transaction that only reads, for reads of several statements: another connection to
    /// the file can't write between them.
    fn read(&self) -> Result<Transaction<'_>> {
        Transaction::new_unchecked(&self.db, TransactionBehavior::Deferred).map_err(failed)
    }

    /// The records a query selects (`data, ciphertext`).
    fn records(&self, sql: &str, params: impl Params) -> Result<Vec<LocalRecord>> {
        let mut statement = self.db.prepare_cached(sql).map_err(failed)?;
        let rows = statement
            .query_map(params, |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<Vec<u8>>>(1)?))
            })
            .map_err(failed)?;
        rows.map(|row| {
            let (data, ciphertext) = row.map_err(failed)?;
            decode(&data, ciphertext)
        })
        .collect()
    }

    /// `get`
    ///
    /// # Errors
    /// SQLite failed, or the row doesn't read as a record.
    pub fn get(&self, id: &str) -> Result<Option<LocalRecord>> {
        Ok(self
            .records(&format!("{SELECT} where id = ?"), [id])?
            .into_iter()
            .next())
    }

    /// `getMany`: in the order asked, `None` where missing.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>> {
        let _tx = self.read()?;
        ids.iter().map(|id| self.get(id)).collect()
    }

    /// `all`
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn all(&self) -> Result<Vec<LocalRecord>> {
        self.records(SELECT, [])
    }

    /// `hot`: every record but the cold ones (`isCold`), by index. The index holds any string
    /// at that path; what counts is an item's.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn hot(&self, cutoff: &str) -> Result<Vec<LocalRecord>> {
        self.records(
            &format!(
                "{SELECT} where completed_at is null or completed_at >= ?
                   or json_type(data, '$.payload.fields.completedAt') is not 'text'
                   or json_extract(data, '$.payload.type') is not 'item'"
            ),
            [cutoff],
        )
    }

    /// `cold`: the cold records, of one space or all.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn cold(&self, cutoff: &str, space_id: Option<&str>) -> Result<Vec<LocalRecord>> {
        let rows = match space_id {
            None => self.records(
                &format!("{SELECT} where completed_at is not null and completed_at < ?"),
                [cutoff],
            )?,
            Some(space) => self.records(
                &format!(
                    "{SELECT} where space_id = ? and completed_at is not null and completed_at < ?"
                ),
                [space, cutoff],
            )?,
        };
        Ok(rows.into_iter().filter(|r| is_cold(r, cutoff)).collect())
    }

    /// `coldCount`: how many records of a space (or all) are cold, by index.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn cold_count(&self, cutoff: &str, space_id: Option<&str>) -> Result<u64> {
        let n: i64 = match space_id {
            None => self.db.query_row(
                "select count(*) from records where completed_at is not null and completed_at < ?",
                [cutoff],
                |row| row.get(0),
            ),
            Some(space) => self.db.query_row(
                "select count(*) from records
                 where space_id = ? and completed_at is not null and completed_at < ?",
                [space, cutoff],
                |row| row.get(0),
            ),
        }
        .map_err(failed)?;
        u64::try_from(n).map_err(failed)
    }

    /// `coldChildren`: cold records that name one of `parents` as their parent.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn cold_children(&self, cutoff: &str, parents: &[String]) -> Result<Vec<LocalRecord>> {
        let sql = format!(
            "{SELECT} where parent_id = ? and completed_at is not null and completed_at < ?"
        );
        let _tx = self.read()?;
        let mut out = Vec::new();
        for parent in parents {
            out.extend(
                self.records(&sql, params![parent, cutoff])?
                    .into_iter()
                    .filter(|r| is_cold(r, cutoff)),
            );
        }
        Ok(out)
    }

    /// `childrenOf`: subtasks (`parentOf`) and comments (`commentTaskOf`) of `parents`, of any
    /// space, deleted ones too.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>> {
        let sql = format!("{SELECT} where parent_id = ?1 or item_id = ?1");
        let _tx = self.read()?;
        let mut out = Vec::new();
        for parent in parents {
            out.extend(self.records(&sql, [parent])?.into_iter().filter(|r| {
                let of = parent_of(r).or_else(|| comment_task_of(r)).unwrap_or("");
                parents.iter().any(|p| p == of)
            }));
        }
        Ok(out)
    }

    /// `bySpace`
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>> {
        self.records(&format!("{SELECT} where space_id = ?"), [space_id])
    }

    /// `listRecords`: every list's own record (a list's id is its space's).
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn list_records(&self) -> Result<Vec<LocalRecord>> {
        Ok(self
            .records(&format!("{SELECT} where id = space_id"), [])?
            .into_iter()
            .filter(|r| is_type(r, "list"))
            .collect())
    }

    /// `hotOf`: a space's records but the cold ones and those read later (`isLater`).
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn hot_of(&self, space_id: &str, cutoff: &str) -> Result<Vec<LocalRecord>> {
        Ok(self
            .records(
                &format!(
                    "{SELECT} where space_id = ? and (completed_at is null or completed_at >= ?
                       or json_type(data, '$.payload.fields.completedAt') is not 'text')"
                ),
                [space_id, cutoff],
            )?
            .into_iter()
            .filter(|r| !is_later(r) && !is_cold(r, cutoff))
            .collect())
    }

    /// `dirty`: records with local changes and a payload.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn dirty(&self) -> Result<Vec<LocalRecord>> {
        Ok(self
            .records(&format!("{SELECT} where dirty = 1"), [])?
            .into_iter()
            .filter(|r| r.payload.is_some())
            .collect())
    }

    /// `pending`: records with a server version waiting.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn pending(&self) -> Result<Vec<LocalRecord>> {
        self.records(&format!("{SELECT} where pending = 1"), [])
    }

    /// Writes `r` under its id (in the caller's transaction).
    fn put(&self, r: LocalRecord) -> Result<()> {
        let (dirty, pending) = (r.dirty, r.pending.is_some());
        let id = r.id.clone();
        let (data, ciphertext) = encode(r)?;
        self.db
            .prepare_cached(
                "insert into records (id, dirty, pending, data, ciphertext) values (?, ?, ?, ?, ?)
                 on conflict (id) do update set dirty = excluded.dirty, pending = excluded.pending,
                   data = excluded.data, ciphertext = excluded.ciphertext",
            )
            .and_then(|mut s| s.execute(params![id, dirty, pending, data, ciphertext]))
            .map_err(failed)?;
        Ok(())
    }

    /// `modify`: reads, transforms and writes `ids` in one transaction. `f` returning `Ok(None)`
    /// leaves a record as it is; `Err(Abort)` stores nothing and fails the call. What `f` returns
    /// is stored under its own `id`, as the core's stores do (TS's under the id asked; they
    /// differ only for a callback that changes the id, which none does).
    ///
    /// # Errors
    /// SQLite failed, or `f` aborted ([`StorageError::aborted`]).
    pub fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<()> {
        let tx = self.write()?;
        for id in ids {
            match f(self.get(id)?, id) {
                Ok(Some(next)) => self.put(next)?,
                Ok(None) => {}
                Err(Abort) => return Err(StorageError::aborted()),
            }
        }
        tx.commit().map_err(failed)
    }

    /// The core's `modify` (`StorageOp::PutIfUnchanged`): writes every row whose stored `rev`,
    /// `seq` (0 when missing) and pending copy's `seq` (none when missing) are still its base,
    /// all or none, in one transaction. Returns the ids that had moved; none was written then.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn put_if_unchanged(&self, rows: Vec<PutRow>) -> Result<Vec<String>> {
        let tx = self.write()?;
        let mut conflicts = Vec::new();
        for row in &rows {
            let stored = self.get(&row.record.id)?.map_or((0, 0, None), |s| {
                (s.rev, s.seq, s.pending.as_ref().map(|p| p.seq))
            });
            if stored != (row.base_rev, row.base_seq, row.base_pending_seq) {
                conflicts.push(row.record.id.clone());
            }
        }
        if !conflicts.is_empty() {
            return Ok(conflicts);
        }
        for row in rows {
            self.put(row.record)?;
        }
        tx.commit().map_err(failed)?;
        Ok(conflicts)
    }

    /// `remove`: deletes records, in one transaction; missing ids are ignored.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn remove(&self, ids: &[String]) -> Result<()> {
        let tx = self.write()?;
        for id in ids {
            self.db
                .prepare_cached("delete from records where id = ?")
                .and_then(|mut s| s.execute([id]))
                .map_err(failed)?;
        }
        tx.commit().map_err(failed)
    }

    /// `removeUnchanged`: deletes each record still at the `rev` given, in one transaction;
    /// returns the ids of those that had changed (and stay). Missing ones count as deleted.
    ///
    /// # Errors
    /// As [`SqliteStore::get`].
    pub fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>> {
        let tx = self.write()?;
        let mut changed = Vec::new();
        for (id, rev) in revs {
            match self.get(id)? {
                Some(current) if current.rev != *rev => changed.push(id.clone()),
                _ => {
                    self.db
                        .prepare_cached("delete from records where id = ?")
                        .and_then(|mut s| s.execute([id]))
                        .map_err(failed)?;
                }
            }
        }
        tx.commit().map_err(failed)?;
        Ok(changed)
    }

    /// `getMeta`
    ///
    /// # Errors
    /// SQLite failed.
    pub fn get_meta(&self, key: &str) -> Result<Option<String>> {
        self.db
            .prepare_cached("select value from meta where key = ?")
            .and_then(|mut s| s.query_row([key], |row| row.get(0)).optional())
            .map_err(failed)
    }

    /// `setMeta`
    ///
    /// # Errors
    /// SQLite failed.
    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.db
            .prepare_cached(
                "insert into meta (key, value) values (?, ?)
                 on conflict (key) do update set value = excluded.value",
            )
            .and_then(|mut s| s.execute([key, value]))
            .map_err(failed)?;
        Ok(())
    }

    /// `updateMeta`: reads, transforms and writes a meta value in one transaction (`None` from
    /// `f` leaves it as it is).
    ///
    /// # Errors
    /// SQLite failed.
    pub fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<()> {
        let tx = self.write()?;
        if let Some(next) = f(self.get_meta(key)?) {
            self.set_meta(key, &next)?;
        }
        tx.commit().map_err(failed)
    }

    /// The core's `updateMeta` (`StorageOp::SetMetaIf`): writes `value` only while the stored
    /// value is still `expected` (`None`: missing). Returns whether it wrote.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn set_meta_if(&self, key: &str, expected: Option<&str>, value: &str) -> Result<bool> {
        let tx = self.write()?;
        if self.get_meta(key)?.as_deref() != expected {
            return Ok(false);
        }
        self.set_meta(key, value)?;
        tx.commit().map_err(failed)?;
        Ok(true)
    }

    /// `clear`: every record and meta value, in one transaction.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn clear(&self) -> Result<()> {
        let tx = self.write()?;
        self.db
            .execute_batch("delete from records; delete from meta;")
            .map_err(failed)?;
        tx.commit().map_err(failed)
    }

    /// Carries out one of the core's storage requests and gives its answer: what the op names
    /// (`crates/docs/core-pattern.md`, "Storage effects"), or [`Answer::Failed`] with the
    /// storage's message. Each op is one transaction.
    #[must_use]
    pub fn answer(&self, op: StorageOp) -> Answer {
        let records = |r: Result<Vec<LocalRecord>>| r.map(|records| Answer::Records { records });
        let done = |r: Result<()>| r.map(|()| Answer::Done);
        let answer = match op {
            StorageOp::BySpace { space_id } => records(self.by_space(&space_id)),
            StorageOp::GetMany { ids } => {
                self.get_many(&ids).map(|records| Answer::Many { records })
            }
            StorageOp::PutIfUnchanged { rows } => self
                .put_if_unchanged(rows)
                .map(|conflicts| Answer::Put { conflicts }),
            StorageOp::All => records(self.all()),
            StorageOp::ListRecords => records(self.list_records()),
            StorageOp::ChildrenOf { parents } => records(self.children_of(&parents)),
            StorageOp::Dirty => records(self.dirty()),
            StorageOp::Pending => records(self.pending()),
            StorageOp::Remove { ids } => done(self.remove(&ids)),
            StorageOp::RemoveUnchanged { revs } => {
                let revs: Vec<(String, u64)> = revs
                    .into_iter()
                    .map(|RevOf { id, rev }| (id, rev))
                    .collect();
                self.remove_unchanged(&revs).map(|ids| Answer::Ids { ids })
            }
            StorageOp::GetMeta { key } => self.get_meta(&key).map(|value| Answer::Meta { value }),
            StorageOp::SetMeta { key, value } => done(self.set_meta(&key, &value)),
            StorageOp::SetMetaIf {
                key,
                expected,
                value,
            } => self
                .set_meta_if(&key, expected.as_deref(), &value)
                .map(|wrote| Answer::Put {
                    conflicts: if wrote { Vec::new() } else { vec![key] },
                }),
            StorageOp::Clear => done(self.clear()),
        };
        answer.unwrap_or_else(|StorageError(message)| Answer::Failed { message })
    }
}

/// The kernel's storage trait, for hosting the sync engine on this store directly. Every call
/// is synchronous underneath; `modifyInSteps` isn't offered (the engine calls `modify`).
impl StorageAdapter for SqliteStore {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>> {
        Self::get(self, id)
    }
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>> {
        Self::get_many(self, ids)
    }
    async fn all(&self) -> Result<Vec<LocalRecord>> {
        Self::all(self)
    }
    async fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>> {
        Self::by_space(self, space_id)
    }
    async fn list_records(&self) -> Result<Vec<LocalRecord>> {
        Self::list_records(self)
    }
    async fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>> {
        Self::children_of(self, parents)
    }
    async fn dirty(&self) -> Result<Vec<LocalRecord>> {
        Self::dirty(self)
    }
    async fn pending(&self) -> Result<Vec<LocalRecord>> {
        Self::pending(self)
    }
    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<()> {
        Self::modify(self, ids, f)
    }
    async fn modify_in_steps(
        &self,
        _ids: &[String],
        _f: Modify<'_>,
        _steps: &mut impl Steps,
    ) -> Option<Result<()>> {
        None
    }
    async fn remove(&self, ids: &[String]) -> Result<()> {
        Self::remove(self, ids)
    }
    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>> {
        Self::remove_unchanged(self, revs)
    }
    async fn get_meta(&self, key: &str) -> Result<Option<String>> {
        Self::get_meta(self, key)
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        Self::set_meta(self, key, value)
    }
    async fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<()> {
        Self::update_meta(self, key, f)
    }
    async fn clear(&self) -> Result<()> {
        Self::clear(self)
    }
}
