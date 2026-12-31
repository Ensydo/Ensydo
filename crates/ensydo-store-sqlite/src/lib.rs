#![forbid(unsafe_code)]
//! The native storage shell: local records and meta values in a SQLite file, compiled in
//! (`rusqlite`'s `bundled` SQLite), sealed with the device's storage key. It carries out the
//! core's storage requests ([`StorageOp`], answered with an [`Answer`];
//! `crates/docs/core-pattern.md`, "Storage effects") and has every method of
//! `packages/kernel/src/shell/sync/storage.ts` `StorageAdapter`, including the kernel's trait
//! ([`StorageAdapter`]) for the engine. Android and later iOS reach it through
//! `ensydo-core-uniffi`'s `SqliteStore`.
//!
//! Every row is stored as the web's IndexedDB stores it
//! (docs/decisions/the-device-s-storage-is-encrypted-with-a-storage-key.md,
//! docs/crypto-details.md "The device's storage"): the content sealed with the storage key
//! (`ensydo_kernel::local_crypto`, `local-crypto.ts`), and in the clear only what the sync
//! engine and the indexes need ([`SealedRow`]: ids, sequence numbers, flags, the completion day,
//! a keyed hash of the parent). Meta values are sealed strings, all of them: the shell has the
//! key when it opens the file, so none has to be read without it (the web keeps a few plain,
//! `PLAIN_META`, to find its key). The reads follow the web's (`apps/web/src/lib/storage.ts`):
//! cold records by their completion day, the cutoff's own day opened to tell; children by
//! their parent's tag, then by the parent itself.
//!
//! Tests: `tests/cases.rs` (`sync/storage-cases.ts`'s cases, and what the file holds) and
//! `tests/core.rs` (the core's sync engine on this store).

pub mod meaning;
pub mod moved_in;
pub mod way_back;

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::fmt::Display;

use ensydo_core::features::sync::random::Stream;
use ensydo_core::{Answer, CachedCalendar, PutRow, RevOf, StorageOp};
use ensydo_kernel::local_crypto::{LocalKey, NONCE_BYTES, SealedRow, completion_day};
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Steps, StorageAdapter, StorageError, comment_task_of, is_cold,
    parent_of, with_start,
};
use ensydo_kernel::tags::tag_key;
use rusqlite::{
    Connection, ErrorCode, OptionalExtension, Params, Row, Transaction, TransactionBehavior, params,
};
use serde_json::Value;
use zeroize::Zeroizing;

/// What a failed SQLite call or a row that doesn't open becomes: the storage's exception.
fn failed(e: impl Display) -> StorageError {
    StorageError(e.to_string())
}

type Result<T> = std::result::Result<T, StorageError>;

/// The tables and indexes. A record's row is its [`SealedRow`]; the indexes are the web's
/// (`apps/web/src/lib/storage.ts`, version 13) on the same columns.
const SCHEMA: &str = "
  pragma journal_mode = wal;
  -- With WAL, a crash of the app loses nothing and the file can't corrupt at this level; only a
  -- power cut (or OS crash) may lose the last commits. Far fewer fsyncs.
  pragma synchronous = normal;
  create table if not exists records (
    id text primary key,
    space_id text not null,
    key_id text not null,
    seq integer not null,
    rev integer not null,
    dirty integer not null,
    d integer not null,
    p integer not null,
    c text,
    pa text,
    l integer not null,
    h text,
    n blob not null,
    ct blob not null
  );
  create table if not exists meta (key text primary key, value text not null);
  -- External calendars' files (local, never synced): what's known of each (`calendar` sealed
  -- JSON) apart from the file itself (`body`, sealed), so finding it unchanged rewrites only
  -- the first. Added within version 2: a file from before gets it on open.
  create table if not exists calendars (id text primary key, calendar blob not null, body blob not null);
  create index if not exists records_space on records (space_id);
  -- A sync asks for these; without an index that read every record each time.
  create index if not exists records_dirty on records (d) where d = 1;
  create index if not exists records_pending on records (p) where p = 1;
  -- Cold records (completed before the cutoff's day) by index, so a start opens only the others.
  create index if not exists records_day on records (space_id, c) where c is not null;
  create index if not exists records_day_all on records (c) where c is not null;
  -- Subtasks and comments by their task's tag (childrenOf, coldChildren).
  create index if not exists records_parent on records (pa) where pa is not null;
  -- What a start reads (hot): the kept rows from the cutoff's day on, and the later ones.
  create index if not exists records_start on records (h) where h is not null;
  create index if not exists records_later on records (l) where l = 1;
  -- Every list's own record (listRecords) by index, not by reading every row (zQK6zDIE).
  create index if not exists records_list_root on records (id) where id = space_id;
  -- What the last move from the Capacitor app took (`moved_in`): a keyed digest of each old
  -- record, to tell on another move what has changed there since. Added within version 2.
  create table if not exists moved_rows (id text primary key, digest blob not null) without rowid;
  -- Items by their tags (`tagged`, zQK6zDIE): a keyed hash ([`tag_hash`]) of each tag and of
  -- each tag it's inside (`work/meeting` is under `work` too), in any spelling, so a tag's rename
  -- or removal reads only its tasks. A habit's logs by the habit in the same way
  -- ([`habit_hash`]). The row with the empty tag and [`INDEXED`] says the index is complete (a
  -- file from before has none until it's built on open). Added within version 2.
  create table if not exists record_tags (tag text not null, id text not null,
    primary key (tag, id)) without rowid;
  create index if not exists record_tags_id on record_tags (id);
  create trigger if not exists records_untag after delete on records
    begin delete from record_tags where id = old.id; end;
";

/// The keyed hash a tag (`tag_key`'s spelling) is indexed by in `record_tags`: the parent tag's
/// hash ([`LocalKey::parent_tag`]) of `"tag\0" + tag`, which no record id has.
fn tag_hash(key: &LocalKey, tag: &str) -> Result<String> {
    key.parent_tag(&format!("tag\0{tag}")).map_err(failed)
}

/// The id of the row that says `record_tags` is complete. Counted up when the table holds more
/// than it did, so a file's index is built again on its next open: the first ('') had no
/// habitLogs.
const INDEXED: &str = "2";

/// The keyed hash a habit's logs are indexed by in `record_tags`, as [`tag_hash`]'s.
fn habit_hash(key: &LocalKey, habit: &str) -> Result<String> {
    key.parent_tag(&format!("habit\0{habit}")).map_err(failed)
}

/// The habit a habitLog is of; none for any other record.
fn log_habit(r: &LocalRecord) -> Option<&str> {
    if !is_type(r, "habitLog") {
        return None;
    }
    let fields = r.payload.as_ref()?.get("fields")?;
    fields.get("habit")?.as_str()
}

/// What item `r` is indexed by in `record_tags`: each of its tags and each tag it's inside, as
/// `tag_key` spells them.
fn tag_paths(r: &LocalRecord) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    if !is_type(r, "item") {
        return out;
    }
    let tags = r
        .payload
        .as_ref()
        .and_then(|p| p.get("fields"))
        .and_then(|f| f.get("tags"))
        .and_then(Value::as_array);
    for tag in tags.into_iter().flatten().filter_map(Value::as_str) {
        let key = tag_key(tag);
        let mut at = 0;
        for part in key.split('/') {
            at += part.len();
            out.insert(key.get(..at).unwrap_or_default().to_owned());
            at += 1;
        }
    }
    out
}

/// The schema's version (`pragma user_version`). 1 was the unsealed one, never shipped.
const VERSION: i64 = 2;

const SELECT: &str = "select id, space_id, key_id, seq, rev, dirty, d, p, c, pa, l, h, n, ct
  from records";

/// The meta table's name in a sealed value's place (`local-crypto.ts` `sealString`).
const META: &str = "meta";
/// A calendar's known facts and its file, in a sealed value's place: two names, so neither
/// opens as the other.
const CALENDAR: &str = "calendars";
const CALENDAR_BODY: &str = "calendar-bodies";

/// A kept calendar's facts besides its file, as sealed JSON.
fn calendar_facts(c: &CachedCalendar) -> Value {
    serde_json::json!({
        "url": c.url,
        "hash": c.hash,
        "etag": c.etag,
        "lastModified": c.last_modified,
        "fetchedAt": c.fetched_at,
        "checkedAt": c.checked_at,
        "error": c.error,
    })
}

/// A calendar from its id, facts and file.
fn calendar_from(id: String, facts: &Value, body: Vec<u8>) -> CachedCalendar {
    let text = |k: &str| facts.get(k).and_then(Value::as_str).map(str::to_owned);
    let num = |k: &str| facts.get(k).and_then(Value::as_i64).unwrap_or(0);
    CachedCalendar {
        id,
        url: text("url").unwrap_or_default(),
        body,
        hash: text("hash"),
        etag: text("etag"),
        last_modified: text("lastModified"),
        fetched_at: num("fetchedAt"),
        checked_at: num("checkedAt"),
        error: text("error"),
    }
}

/// The nonces: the core's random stream from a seed the shell hands each store.
struct Nonces(Stream);

impl Random for Nonces {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.fill(dest);
    }
}

/// The reads of a store, over one connection: the store's own (a [`SqliteStore`] reads through
/// its [`SqliteReader`], `Deref`), or a second connection to the same file
/// ([`SqliteStore::reader`]) that reads while the store writes (`crates/docs/core-pattern.md`,
/// "A big pull without stale screens"). With WAL, a read sees what was committed when it
/// began, never a write transaction still open, and doesn't wait for one. Rows are opened with
/// the storage key exactly as the store's own reads open them: it's the same code.
/// Not `Sync`: a shell that reads from several threads puts it behind a lock.
pub struct SqliteReader {
    db: Connection,
    key: LocalKey,
}

/// A read transaction left open on its own connection ([`SqliteStore::open_snapshot`]), for
/// tests of what a read in progress does to a commit.
#[doc(hidden)]
pub struct ReadSnapshot {
    db: Connection,
}

impl ReadSnapshot {
    /// How many records the snapshot sees: the count when it was taken, whatever commits after.
    ///
    /// # Errors
    /// SQLite can't count.
    pub fn count(&self) -> Result<i64> {
        self.db
            .query_row("select count(*) from records", [], |row| row.get(0))
            .map_err(failed)
    }
}

/// Local storage in one SQLite file, sealed with a storage key. Each call is one transaction.
/// Not `Sync`: a shell that shares it across threads puts it behind a lock
/// (`ensydo-core-uniffi` does). Its reads are [`SqliteReader`]'s, on its own connection.
pub struct SqliteStore {
    reads: SqliteReader,
    nonces: RefCell<Nonces>,
    /// The file, for [`SqliteStore::reader`]; `None` in memory.
    path: Option<String>,
}

impl std::ops::Deref for SqliteStore {
    type Target = SqliteReader;
    fn deref(&self) -> &SqliteReader {
        &self.reads
    }
}

/// The journal mode `db` runs in (`pragma journal_mode`, lowercase): `wal` for a file the schema
/// set up, `memory` for a store in memory.
fn journal_mode(db: &Connection) -> Result<String> {
    db.pragma_query_value(None, "journal_mode", |row| row.get::<_, String>(0))
        .map(|mode| mode.to_lowercase())
        .map_err(failed)
}

/// Opens the file at `path`, and whether it's for this connection alone.
///
/// The first connection to a WAL file makes the `-shm` file beside it (32 KB), which a device
/// that is full has no room for: everything stored is there, but not even a read gets to it.
/// Holding the file alone, `SQLite` keeps that index in memory instead and needs no such file,
/// so the tasks still open; writes fail until there's room, and work again then.
fn connect(path: &str) -> Result<(Connection, bool)> {
    let db = Connection::open(path).map_err(failed)?;
    let Err(e) = db.query_row("pragma user_version", [], |_| Ok(())) else {
        return Ok((db, false));
    };
    if !matches!(
        e.sqlite_error_code(),
        Some(ErrorCode::SystemIoFailure | ErrorCode::DiskFull | ErrorCode::CannotOpen)
    ) {
        return Err(failed(e));
    }
    drop(db);
    let db = Connection::open(path).map_err(failed)?;
    // (Before the file's first read: WAL takes it up only then.)
    db.pragma_update(None, "locking_mode", "exclusive")
        .map_err(failed)?;
    // What the first try said, if this one can't read it either.
    db.query_row("pragma user_version", [], |_| Ok(()))
        .map_err(|_| failed(e))?;
    Ok((db, true))
}

/// The schema's version of the file `db` has open (`pragma user_version`).
fn version(db: &Connection) -> Result<i64> {
    db.query_row("pragma user_version", [], |row| row.get(0))
        .map_err(failed)
}

/// A row as stored, before it's opened.
fn sealed(row: &Row<'_>) -> rusqlite::Result<(SealedRow, Vec<u8>)> {
    Ok((
        SealedRow {
            id: row.get(0)?,
            space_id: row.get(1)?,
            key_id: row.get(2)?,
            seq: row.get(3)?,
            rev: row.get(4)?,
            dirty: row.get(5)?,
            d: row.get(6)?,
            p: row.get(7)?,
            c: row.get(8)?,
            pa: row.get(9)?,
            l: row.get(10)?,
            h: row.get(11)?,
            n: [0; NONCE_BYTES],
            ct: row.get(13)?,
        },
        row.get(12)?,
    ))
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

impl SqliteReader {
    /// One transaction that only reads, for reads of several statements: another connection to
    /// the file can't write between them.
    fn read(&self) -> Result<Transaction<'_>> {
        Transaction::new_unchecked(&self.db, TransactionBehavior::Deferred).map_err(failed)
    }

    /// The records a query selects (`SELECT`), opened.
    fn records(&self, sql: &str, params: impl Params) -> Result<Vec<LocalRecord>> {
        let mut statement = self.db.prepare_cached(sql).map_err(failed)?;
        let rows = statement.query_map(params, sealed).map_err(failed)?;
        rows.map(|row| self.open_row(row.map_err(failed)?))
            .collect()
    }

    /// A row opened, read as `withStart` reads it.
    fn open_row(&self, row: (SealedRow, Vec<u8>)) -> Result<LocalRecord> {
        with_start(self.open_stored(row)?).map_err(failed)
    }

    /// A row opened, just as it's stored.
    fn open_stored(&self, (mut row, n): (SealedRow, Vec<u8>)) -> Result<LocalRecord> {
        row.n = n
            .try_into()
            .map_err(|_| failed("The local record's nonce isn't one"))?;
        self.key.open_record(&row).map_err(failed)
    }

    /// The record `id` just as it's stored.
    fn as_stored(&self, id: &str) -> Result<Option<LocalRecord>> {
        let mut query = self
            .db
            .prepare_cached(&format!("{SELECT} where id = ?"))
            .map_err(failed)?;
        let row = query.query_row([id], sealed).optional().map_err(failed)?;
        row.map(|row| self.open_stored(row)).transpose()
    }

    /// `get`
    ///
    /// # Errors
    /// SQLite failed, or the row doesn't open as a record (another key, or changed).
    pub fn get(&self, id: &str) -> Result<Option<LocalRecord>> {
        Ok(self
            .records(&format!("{SELECT} where id = ?"), [id])?
            .into_iter()
            .next())
    }

    /// `getMany`: in the order asked, `None` where missing.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>> {
        let _tx = self.read()?;
        ids.iter().map(|id| self.get(id)).collect()
    }

    /// `all`
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn all(&self) -> Result<Vec<LocalRecord>> {
        self.records(SELECT, [])
    }

    /// Every record's id, `rev` and `seq`, without reading or decrypting its content.
    ///
    /// # Errors
    /// SQLite can't read them.
    pub fn versions(&self) -> Result<Vec<(String, u64, u64)>> {
        let mut query = self
            .db
            .prepare_cached("select id, rev, seq from records")
            .map_err(failed)?;
        query
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .and_then(Iterator::collect)
            .map_err(failed)
    }

    /// The items tagged `tag` or a tag inside it, in any spelling, by the tag index
    /// (`record_tags`); every record while the index isn't complete. A superset: the core checks
    /// each one's tags ([`StorageOp::Tagged`]).
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn tagged(&self, tag: &str) -> Result<Vec<LocalRecord>> {
        let _tx = self.read()?;
        if !self.tags_indexed()? {
            return self.all();
        }
        let hash = tag_hash(&self.key, &tag_key(tag))?;
        self.records(
            &format!("{SELECT} where id in (select id from record_tags where tag = ?)"),
            [hash],
        )
    }

    /// The habitLogs of `habit`, by the same index; the whole space while it isn't complete. A
    /// superset: the core checks each record ([`StorageOp::HabitLogs`]).
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn habit_logs(&self, space_id: &str, habit: &str) -> Result<Vec<LocalRecord>> {
        let _tx = self.read()?;
        if !self.tags_indexed()? {
            return self.by_space(space_id);
        }
        let hash = habit_hash(&self.key, habit)?;
        self.records(
            &format!("{SELECT} where id in (select id from record_tags where tag = ?)"),
            [hash],
        )
    }

    /// Whether `record_tags` is complete ([`INDEXED`]).
    fn tags_indexed(&self) -> Result<bool> {
        self.db
            .prepare_cached("select 1 from record_tags where tag = '' and id = ?")
            .and_then(|mut s| s.exists([INDEXED]))
            .map_err(failed)
    }

    /// `hot`: every record but the cold ones (`isCold`). By index, as the web's start reads:
    /// the kept rows from the cutoff's day on (`h`) and those read later (`l`); every row has
    /// one of them. The cutoff's own day is opened to tell.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn hot(&self, cutoff: &str) -> Result<Vec<LocalRecord>> {
        let _tx = self.read()?;
        let day = completion_day(cutoff);
        let mut out = self.records(&format!("{SELECT} where h >= ?"), [day])?;
        out.extend(self.records(&format!("{SELECT} where l = 1"), [])?);
        Ok(out.into_iter().filter(|r| !is_cold(r, cutoff)).collect())
    }

    /// `cold`: the cold records, of one space or all: completed by the cutoff's day by index,
    /// that day's opened to tell.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn cold(&self, cutoff: &str, space_id: Option<&str>) -> Result<Vec<LocalRecord>> {
        let day = completion_day(cutoff);
        let rows = match space_id {
            None => self.records(&format!("{SELECT} where c <= ?"), [day])?,
            Some(space) => self.records(
                &format!("{SELECT} where space_id = ? and c <= ?"),
                [space, day],
            )?,
        };
        Ok(rows.into_iter().filter(|r| is_cold(r, cutoff)).collect())
    }

    /// `coldCount`: how many records of a space (or all) are cold: those before the cutoff's
    /// day by the index alone, that day's opened to tell.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn cold_count(&self, cutoff: &str, space_id: Option<&str>) -> Result<u64> {
        let day = completion_day(cutoff);
        let _tx = self.read()?;
        let (before, edge): (i64, _) = match space_id {
            None => (
                self.db
                    .query_row("select count(*) from records where c < ?", [day], |row| {
                        row.get(0)
                    })
                    .map_err(failed)?,
                self.records(&format!("{SELECT} where c = ?"), [day])?,
            ),
            Some(space) => (
                self.db
                    .query_row(
                        "select count(*) from records where space_id = ? and c < ?",
                        [space, day],
                        |row| row.get(0),
                    )
                    .map_err(failed)?,
                self.records(
                    &format!("{SELECT} where space_id = ? and c = ?"),
                    [space, day],
                )?,
            ),
        };
        let edge = edge.iter().filter(|r| is_cold(r, cutoff)).count();
        Ok(u64::try_from(before).map_err(failed)? + edge as u64)
    }

    /// `coldChildren`: cold records that name one of `parents` as their parent, by the
    /// parents' tags.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn cold_children(&self, cutoff: &str, parents: &[String]) -> Result<Vec<LocalRecord>> {
        let sql = format!("{SELECT} where pa = ? and c <= ?");
        let day = completion_day(cutoff);
        let _tx = self.read()?;
        let mut out = Vec::new();
        for parent in parents.iter().collect::<BTreeSet<_>>() {
            let tag = self.key.parent_tag(parent).map_err(failed)?;
            out.extend(
                self.records(&sql, params![tag, day])?
                    .into_iter()
                    .filter(|r| is_cold(r, cutoff) && parent_of(r) == Some(parent.as_str())),
            );
        }
        Ok(out)
    }

    /// `childrenOf`: subtasks (`parentOf`) and comments (`commentTaskOf`) of `parents`, of any
    /// space, deleted ones too, by the parents' tags. (A tag is a hash: what counts is the
    /// record's own parent.)
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>> {
        let sql = format!("{SELECT} where pa = ?");
        let _tx = self.read()?;
        let mut out = Vec::new();
        for parent in parents.iter().collect::<BTreeSet<_>>() {
            let tag = self.key.parent_tag(parent).map_err(failed)?;
            out.extend(
                self.records(&sql, [tag])?.into_iter().filter(|r| {
                    parent_of(r).or_else(|| comment_task_of(r)) == Some(parent.as_str())
                }),
            );
        }
        Ok(out)
    }

    /// `bySpace`
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>> {
        self.records(&format!("{SELECT} where space_id = ?"), [space_id])
    }

    /// `listRecords`: every list's own record (a list's id is its space's).
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn list_records(&self) -> Result<Vec<LocalRecord>> {
        Ok(self
            .records(&format!("{SELECT} where id = space_id"), [])?
            .into_iter()
            .filter(|r| is_type(r, "list"))
            .collect())
    }

    /// `hotOf`: a space's records but the cold ones and those read later (`isLater`). The
    /// clear columns tell the later ones and those completed before the cutoff's day without
    /// opening them.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn hot_of(&self, space_id: &str, cutoff: &str) -> Result<Vec<LocalRecord>> {
        Ok(self
            .records(
                &format!("{SELECT} where space_id = ? and l = 0 and (c is null or c >= ?)"),
                [space_id, completion_day(cutoff)],
            )?
            .into_iter()
            .filter(|r| !is_later(r) && !is_cold(r, cutoff))
            .collect())
    }

    /// `dirty`: records with local changes and a payload.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn dirty(&self) -> Result<Vec<LocalRecord>> {
        self.records(&format!("{SELECT} where d = 1"), [])
    }

    /// `pending`: records with a server version waiting.
    ///
    /// # Errors
    /// As [`SqliteReader::get`].
    pub fn pending(&self) -> Result<Vec<LocalRecord>> {
        self.records(&format!("{SELECT} where p = 1"), [])
    }

    /// `getMeta`
    ///
    /// # Errors
    /// SQLite failed, or the value doesn't open (another key, or changed).
    pub fn get_meta(&self, key: &str) -> Result<Option<String>> {
        let stored: Option<String> = self
            .db
            .prepare_cached("select value from meta where key = ?")
            .and_then(|mut s| s.query_row([key], |row| row.get(0)).optional())
            .map_err(failed)?;
        stored
            .map(|v| self.key.open_string(META, key, &v).map_err(failed))
            .transpose()
    }

    /// Every calendar file kept (`StorageOp::Calendars`), opened. One that doesn't open (sealed
    /// with another key) is left out: it's fetched again.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn calendars(&self) -> Result<Vec<CachedCalendar>> {
        let mut stmt = self
            .db
            .prepare_cached("select id, calendar, body from calendars order by id")
            .map_err(failed)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Vec<u8>>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(failed)?;
        let mut out = Vec::new();
        for row in rows {
            let (id, facts, body) = row.map_err(failed)?;
            let Ok(facts) = self.key.open_bytes(CALENDAR, &id, &facts) else {
                continue;
            };
            let Ok(body) = self.key.open_bytes(CALENDAR_BODY, &id, &body) else {
                continue;
            };
            let facts: Value = serde_json::from_slice(&facts).unwrap_or(Value::Null);
            out.push(calendar_from(id, &facts, body.to_vec()));
        }
        Ok(out)
    }

    /// The journal mode of this connection's file (`wal` for a file set up by the schema).
    ///
    /// # Errors
    /// SQLite can't answer.
    pub fn journal_mode(&self) -> Result<String> {
        journal_mode(&self.db)
    }

    /// Carries out one of the core's storage requests if it only reads (`GetMany`, `All`,
    /// `Versions`, `BySpace`, `ListRecords`, `ChildrenOf`, `Dirty`, `Pending`, `GetMeta`), as
    /// [`SqliteStore::answer`] would; a write is handed back, for the store's connection.
    ///
    /// # Errors
    /// The op, when it writes.
    pub fn answer_read(&self, op: StorageOp) -> std::result::Result<Answer, StorageOp> {
        let records = |r: Result<Vec<LocalRecord>>| r.map(|records| Answer::Records { records });
        let answer = match op {
            StorageOp::BySpace { space_id } => records(self.by_space(&space_id)),
            StorageOp::GetMany { ids } => {
                self.get_many(&ids).map(|records| Answer::Many { records })
            }
            StorageOp::All => records(self.all()),
            StorageOp::Versions => self
                .versions()
                .map(|versions| Answer::Versions { versions }),
            StorageOp::ListRecords => records(self.list_records()),
            StorageOp::ChildrenOf { parents } => records(self.children_of(&parents)),
            StorageOp::Tagged { tag } => records(self.tagged(&tag)),
            StorageOp::HabitLogs { space_id, habit } => records(self.habit_logs(&space_id, &habit)),
            StorageOp::Dirty => records(self.dirty()),
            StorageOp::Pending => records(self.pending()),
            StorageOp::GetMeta { key } => self.get_meta(&key).map(|value| Answer::Meta { value }),
            StorageOp::Calendars => self
                .calendars()
                .map(|calendars| Answer::Calendars { calendars }),
            write @ (StorageOp::PutIfUnchanged { .. }
            | StorageOp::Remove { .. }
            | StorageOp::RemoveUnchanged { .. }
            | StorageOp::SetMeta { .. }
            | StorageOp::SetMetaIf { .. }
            | StorageOp::Clear
            | StorageOp::PutCalendar { .. }
            | StorageOp::TouchCalendar { .. }
            | StorageOp::RemoveCalendars { .. }) => return Err(write),
        };
        Ok(answer.unwrap_or_else(|StorageError(message)| Answer::Failed { message }))
    }
}

impl SqliteStore {
    /// Opens (or makes) the store in the file at `path`, sealed with `key` (the device's
    /// storage key, which the shell keeps: the Keystore on Android). `seed` starts the stream
    /// the nonces come from: fresh random bytes from the OS at every open, never stored or
    /// reused (a seed used twice repeats nonces).
    ///
    /// # Errors
    /// SQLite can't open or set up the file.
    pub fn open(path: &str, key: LocalKey, seed: &Zeroizing<[u8; 32]>) -> Result<Self> {
        let (db, alone) = connect(path)?;
        let mut store = Self::init(db, key, seed)?;
        store.path = (!alone).then(|| path.to_owned());
        Ok(store)
    }

    /// A store in memory, gone when dropped (tests).
    ///
    /// # Errors
    /// SQLite can't set it up.
    pub fn open_in_memory(key: LocalKey, seed: &Zeroizing<[u8; 32]>) -> Result<Self> {
        Self::init(Connection::open_in_memory().map_err(failed)?, key, seed)
    }

    fn init(db: Connection, key: LocalKey, seed: &Zeroizing<[u8; 32]>) -> Result<Self> {
        // The schema's version, so a later change can migrate a file instead of failing on it.
        // A new file has 0; a file of another version (an unsealed one from before, or one a
        // newer app wrote) is refused rather than read wrong.
        let version = version(&db)?;
        if version != 0 && version != VERSION {
            return Err(failed(format!(
                "The store's file has version {version}; this app reads {VERSION}"
            )));
        }
        db.execute_batch(SCHEMA).map_err(failed)?;
        // (Only a new file's: opening an existing one writes nothing.)
        if version == 0 {
            db.pragma_update(None, "user_version", VERSION)
                .map_err(failed)?;
        }
        let store = Self {
            reads: SqliteReader { db, key },
            nonces: RefCell::new(Nonces(Stream::new(seed))),
            path: None,
        };
        store.build_tag_index()?;
        Ok(store)
    }

    /// A second connection to the store's file, for reads only (`query_only`), with a copy of
    /// its storage key: a shell answers the core's reads on it ([`SqliteReader::answer_read`])
    /// while a write transaction holds this one, on another thread. Open it after the store,
    /// which sets the file up (WAL, the schema).
    ///
    /// # Errors
    /// The store is in memory or alone with its file (none to share), or SQLite can't open the file, or the file
    /// isn't of this schema's version.
    pub fn reader(&self) -> Result<SqliteReader> {
        let path = self.path.as_deref().ok_or_else(|| {
            failed("A store in memory, or alone with its file, has no second one")
        })?;
        let db = Connection::open(path).map_err(failed)?;
        db.pragma_update(None, "query_only", true).map_err(failed)?;
        let found = version(&db)?;
        if found != VERSION {
            return Err(failed(format!(
                "The store's file has version {found}; this app reads {VERSION}"
            )));
        }
        // Without WAL a read blocks the store's commits (and a commit, the read), which is what
        // a second connection is for avoiding: the file may sit where WAL can't be set (a
        // filesystem without shared memory), and then the shell reads on the store instead.
        let mode = journal_mode(&db)?;
        if mode != "wal" {
            return Err(failed(format!(
                "The store's file isn't in WAL mode (it is in {mode}): no second connection"
            )));
        }
        Ok(SqliteReader {
            db,
            key: self.key.clone(),
        })
    }

    /// A new connection to the file with a read transaction open and its snapshot taken, held
    /// until dropped (tests: a read in progress while a write commits).
    ///
    /// # Errors
    /// The store is in memory, or SQLite can't open the file or begin the transaction.
    #[doc(hidden)]
    pub fn open_snapshot(&self) -> Result<ReadSnapshot> {
        let path = self.path.as_deref().ok_or_else(|| {
            failed("A store in memory, or alone with its file, has no second one")
        })?;
        let db = Connection::open(path).map_err(failed)?;
        db.execute_batch("begin; select count(*) from records;")
            .map_err(failed)?;
        Ok(ReadSnapshot { db })
    }

    /// One transaction that writes: `immediate`, so a second connection to the file waits
    /// instead of failing halfway. Dropped without `commit`, it rolls back.
    fn write(&self) -> Result<Transaction<'_>> {
        Transaction::new_unchecked(&self.db, TransactionBehavior::Immediate).map_err(failed)
    }

    /// Seals `r` and writes it under its id (in the caller's transaction).
    fn put(&self, r: &LocalRecord) -> Result<()> {
        let row = {
            let mut nonces = self
                .nonces
                .try_borrow_mut()
                .map_err(|_| failed("The store's nonces are in use"))?;
            self.key.seal_record(&mut *nonces, r).map_err(failed)?
        };
        self.db
            .prepare_cached(
                "insert or replace into records
                   (id, space_id, key_id, seq, rev, dirty, d, p, c, pa, l, h, n, ct)
                 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .and_then(|mut s| {
                s.execute(params![
                    row.id,
                    row.space_id,
                    row.key_id,
                    row.seq,
                    row.rev,
                    row.dirty,
                    row.d,
                    row.p,
                    row.c,
                    row.pa,
                    row.l,
                    row.h,
                    row.n,
                    row.ct
                ])
            })
            .map_err(failed)?;
        self.index_tags(r)
    }

    /// Writes `r`'s rows of `record_tags` (in the caller's transaction).
    fn index_tags(&self, r: &LocalRecord) -> Result<()> {
        self.db
            .prepare_cached("delete from record_tags where id = ?")
            .and_then(|mut s| s.execute([&r.id]))
            .map_err(failed)?;
        let mut hashes = Vec::new();
        for path in tag_paths(r) {
            hashes.push(tag_hash(&self.key, &path)?);
        }
        if let Some(habit) = log_habit(r) {
            hashes.push(habit_hash(&self.key, habit)?);
        }
        for hash in hashes {
            self.db
                .prepare_cached("insert or ignore into record_tags (tag, id) values (?, ?)")
                .and_then(|mut s| s.execute([hash.as_str(), r.id.as_str()]))
                .map_err(failed)?;
        }
        Ok(())
    }

    /// Builds `record_tags` for a file from before it (or before [`INDEXED`]), once: every
    /// record's rows, then the one that says it's complete. A new file is complete at once.
    fn build_tag_index(&self) -> Result<()> {
        if self.tags_indexed()? {
            return Ok(());
        }
        let tx = self.write()?;
        for r in SqliteReader::all(self)? {
            self.index_tags(&r)?;
        }
        self.db
            .execute(
                "insert or ignore into record_tags (tag, id) values ('', ?)",
                [INDEXED],
            )
            .map_err(failed)?;
        tx.commit().map_err(failed)
    }

    /// A meta value sealed for its key.
    fn seal_meta(&self, key: &str, value: &str) -> Result<String> {
        let mut nonces = self
            .nonces
            .try_borrow_mut()
            .map_err(|_| failed("The store's nonces are in use"))?;
        self.key
            .seal_string(&mut *nonces, META, key, value)
            .map_err(failed)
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
            match f(self.reads.get(id)?, id) {
                Ok(Some(next)) => self.put(&next)?,
                Ok(None) => {}
                Err(Abort) => return Err(StorageError::aborted()),
            }
        }
        tx.commit().map_err(failed)
    }

    /// The core's `modify` (`StorageOp::PutIfUnchanged`): writes every row whose stored record is
    /// still the one it was made from ([`PutRow::unmoved`]), all or none, in one transaction.
    /// Returns the ids that had moved; none was written then.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn put_if_unchanged(&self, rows: &[PutRow]) -> Result<Vec<String>> {
        let tx = self.write()?;
        let mut conflicts = Vec::new();
        for row in rows {
            if !row.unmoved(self.reads.get(&row.record.id)?.as_ref()) {
                conflicts.push(row.record.id.clone());
            }
        }
        if !conflicts.is_empty() {
            return Ok(conflicts);
        }
        for row in rows {
            self.put(&row.record)?;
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
    /// As [`SqliteReader::get`].
    pub fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>> {
        let tx = self.write()?;
        let mut changed = Vec::new();
        for (id, rev) in revs {
            let current: Option<u64> = self
                .db
                .prepare_cached("select rev from records where id = ?")
                .and_then(|mut s| s.query_row([id], |row| row.get(0)).optional())
                .map_err(failed)?;
            match current {
                Some(current) if current != *rev => changed.push(id.clone()),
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

    /// `setMeta`
    ///
    /// # Errors
    /// SQLite failed.
    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        let sealed = self.seal_meta(key, value)?;
        self.db
            .prepare_cached(
                "insert into meta (key, value) values (?, ?)
                 on conflict (key) do update set value = excluded.value",
            )
            .and_then(|mut s| s.execute([key, sealed.as_str()]))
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
        if let Some(next) = f(self.reads.get_meta(key)?) {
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
        if self.reads.get_meta(key)?.as_deref() != expected {
            return Ok(false);
        }
        self.set_meta(key, value)?;
        tx.commit().map_err(failed)?;
        Ok(true)
    }

    /// Keeps a calendar's file, replacing the one kept under its id (`StorageOp::PutCalendar`).
    ///
    /// # Errors
    /// SQLite failed.
    pub fn put_calendar(&self, c: &CachedCalendar) -> Result<()> {
        let facts = self.seal_bytes(CALENDAR, &c.id, calendar_facts(c).to_string().as_bytes())?;
        let body = self.seal_bytes(CALENDAR_BODY, &c.id, &c.body)?;
        self.db
            .prepare_cached(
                "insert into calendars (id, calendar, body) values (?, ?, ?)
                 on conflict (id) do update set calendar = excluded.calendar, body = excluded.body",
            )
            .and_then(|mut s| s.execute(rusqlite::params![c.id, facts, body]))
            .map_err(failed)?;
        Ok(())
    }

    /// A kept calendar found unchanged (`StorageOp::TouchCalendar`): only its facts are written
    /// again, with when it was checked and the validators; nothing when none is kept.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn touch_calendar(
        &self,
        id: &str,
        checked_at: i64,
        etag: Option<&str>,
        last_modified: Option<&str>,
    ) -> Result<()> {
        let tx = self.write()?;
        let stored: Option<Vec<u8>> = self
            .db
            .prepare_cached("select calendar from calendars where id = ?")
            .and_then(|mut s| s.query_row([id], |row| row.get(0)).optional())
            .map_err(failed)?;
        let Some(stored) = stored else {
            return Ok(());
        };
        let facts = self
            .reads
            .key
            .open_bytes(CALENDAR, id, &stored)
            .map_err(failed)?;
        let mut facts: Value = serde_json::from_slice(&facts).map_err(failed)?;
        if let Some(o) = facts.as_object_mut() {
            o.insert("checkedAt".into(), checked_at.into());
            o.insert("etag".into(), etag.into());
            o.insert("lastModified".into(), last_modified.into());
        }
        let sealed = self.seal_bytes(CALENDAR, id, facts.to_string().as_bytes())?;
        self.db
            .prepare_cached("update calendars set calendar = ? where id = ?")
            .and_then(|mut s| s.execute(rusqlite::params![sealed, id]))
            .map_err(failed)?;
        tx.commit().map_err(failed)
    }

    /// Forgets the files of calendars that are gone (`StorageOp::RemoveCalendars`).
    ///
    /// # Errors
    /// SQLite failed.
    pub fn remove_calendars(&self, ids: &[String]) -> Result<()> {
        let tx = self.write()?;
        for id in ids {
            self.db
                .prepare_cached("delete from calendars where id = ?")
                .and_then(|mut s| s.execute([id]))
                .map_err(failed)?;
        }
        tx.commit().map_err(failed)
    }

    fn seal_bytes(&self, table: &str, id: &str, plain: &[u8]) -> Result<Vec<u8>> {
        let mut nonces = self
            .nonces
            .try_borrow_mut()
            .map_err(|_| failed("The store's nonces are in use"))?;
        self.reads
            .key
            .seal_bytes(&mut *nonces, table, id, plain)
            .map_err(failed)
    }

    /// `clear`: every record, meta value and calendar file, in one transaction.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn clear(&self) -> Result<()> {
        let tx = self.write()?;
        self.db
            .execute_batch("delete from records; delete from meta; delete from calendars; delete from moved_rows;")
            .map_err(failed)?;
        tx.commit().map_err(failed)
    }

    /// Carries out one of the core's storage requests and gives its answer: what the op names
    /// (`crates/docs/core-pattern.md`, "Storage effects"), or [`Answer::Failed`] with the
    /// storage's message. Each op is one transaction.
    #[must_use]
    pub fn answer(&self, op: StorageOp) -> Answer {
        let op = match self.reads.answer_read(op) {
            Ok(answer) => return answer,
            Err(op) => op,
        };
        let done = |r: Result<()>| r.map(|()| Answer::Done);
        let answer = match op {
            StorageOp::PutIfUnchanged { rows } => self
                .put_if_unchanged(&rows)
                .map(|conflicts| Answer::Put { conflicts }),
            StorageOp::Remove { ids } => done(self.remove(&ids)),
            StorageOp::RemoveUnchanged { revs } => {
                let revs: Vec<(String, u64)> = revs
                    .into_iter()
                    .map(|RevOf { id, rev }| (id, rev))
                    .collect();
                self.remove_unchanged(&revs).map(|ids| Answer::Ids { ids })
            }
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
            StorageOp::PutCalendar { calendar } => done(self.put_calendar(&calendar)),
            StorageOp::TouchCalendar {
                id,
                checked_at,
                etag,
                last_modified,
            } => done(self.touch_calendar(
                &id,
                checked_at,
                etag.as_deref(),
                last_modified.as_deref(),
            )),
            StorageOp::RemoveCalendars { ids } => done(self.remove_calendars(&ids)),
            // `answer_read` answered these.
            StorageOp::BySpace { .. }
            | StorageOp::GetMany { .. }
            | StorageOp::All
            | StorageOp::Versions
            | StorageOp::ListRecords
            | StorageOp::ChildrenOf { .. }
            | StorageOp::Tagged { .. }
            | StorageOp::HabitLogs { .. }
            | StorageOp::Dirty
            | StorageOp::Pending
            | StorageOp::GetMeta { .. }
            | StorageOp::Calendars => Err(failed("A read reached the writes")),
        };
        answer.unwrap_or_else(|StorageError(message)| Answer::Failed { message })
    }
}

/// The kernel's storage trait, for hosting the sync engine on this store directly. Every call
/// is synchronous underneath; `modifyInSteps` isn't offered (the engine calls `modify`).
impl StorageAdapter for SqliteStore {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>> {
        SqliteReader::get(self, id)
    }
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>> {
        SqliteReader::get_many(self, ids)
    }
    async fn all(&self) -> Result<Vec<LocalRecord>> {
        SqliteReader::all(self)
    }
    async fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>> {
        SqliteReader::by_space(self, space_id)
    }
    async fn list_records(&self) -> Result<Vec<LocalRecord>> {
        SqliteReader::list_records(self)
    }
    async fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>> {
        SqliteReader::children_of(self, parents)
    }
    async fn tagged(&self, tag: &str) -> Result<Vec<LocalRecord>> {
        SqliteReader::tagged(self, tag)
    }
    async fn habit_logs(&self, space_id: &str, habit: &str) -> Result<Vec<LocalRecord>> {
        SqliteReader::habit_logs(self, space_id, habit)
    }
    async fn dirty(&self) -> Result<Vec<LocalRecord>> {
        SqliteReader::dirty(self)
    }
    async fn pending(&self) -> Result<Vec<LocalRecord>> {
        SqliteReader::pending(self)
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
        SqliteReader::get_meta(self, key)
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
