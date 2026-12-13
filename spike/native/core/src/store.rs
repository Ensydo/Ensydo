//! The local copy (SQLite): every record of the account as the server has it (decrypted payload,
//! or the ciphertext while its key is missing), local edits not pushed yet (`dirty`), the synced
//! base, the pull cursors and the account.

use rusqlite::{params, Connection, OptionalExtension};
use std::collections::BTreeMap;

pub struct Store {
    pub db: Connection,
}

#[derive(Debug, Clone)]
pub struct LocalRecord {
    pub space_id: String,
    pub id: String,
    pub key_id: String,
    pub seq: u64,
    /// The decrypted payload (JSON), None while it can't be read.
    pub payload: Option<String>,
    /// The ciphertext of a record that couldn't be read yet (its key not here).
    pub raw: Option<Vec<u8>>,
    /// The last synced payload, for three-way merges.
    pub base: Option<String>,
    pub dirty: bool,
}

const SCHEMA: &str = "
create table if not exists meta (k text primary key, v text not null);
create table if not exists records (
  space_id text not null, id text not null, key_id text not null, seq integer not null,
  payload text, raw blob, base text, dirty integer not null default 0,
  kind text generated always as (json_extract(payload, '$.type')) virtual,
  primary key (space_id, id));
create index if not exists records_kind on records(kind);
create index if not exists records_dirty on records(dirty) where dirty = 1;
create table if not exists cursors (space_id text primary key, seq integer not null);
";

fn row(r: &rusqlite::Row) -> rusqlite::Result<LocalRecord> {
    Ok(LocalRecord {
        space_id: r.get(0)?,
        id: r.get(1)?,
        key_id: r.get(2)?,
        seq: r.get::<_, i64>(3)? as u64,
        payload: r.get(4)?,
        raw: r.get(5)?,
        base: r.get(6)?,
        dirty: r.get::<_, i64>(7)? != 0,
    })
}
const COLS: &str = "space_id, id, key_id, seq, payload, raw, base, dirty";

impl Store {
    pub fn open(path: &str) -> rusqlite::Result<Self> {
        let db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "wal")?;
        db.execute_batch(SCHEMA)?;
        Ok(Store { db })
    }

    pub fn meta(&self, k: &str) -> Option<String> {
        self.db.query_row("select v from meta where k = ?1", [k], |r| r.get(0)).optional().ok().flatten()
    }

    pub fn set_meta(&self, k: &str, v: Option<&str>) -> rusqlite::Result<()> {
        match v {
            Some(v) => self.db.execute("insert into meta (k, v) values (?1, ?2) on conflict(k) do update set v = ?2", params![k, v])?,
            None => self.db.execute("delete from meta where k = ?1", [k])?,
        };
        Ok(())
    }

    pub fn get(&self, space_id: &str, id: &str) -> rusqlite::Result<Option<LocalRecord>> {
        self.db
            .query_row(&format!("select {COLS} from records where space_id = ?1 and id = ?2"), [space_id, id], row)
            .optional()
    }

    pub fn put(&self, r: &LocalRecord) -> rusqlite::Result<()> {
        self.db.execute(
            "insert into records (space_id, id, key_id, seq, payload, raw, base, dirty) values (?1,?2,?3,?4,?5,?6,?7,?8)
             on conflict(space_id, id) do update set key_id=?3, seq=?4, payload=?5, raw=?6, base=?7, dirty=?8",
            params![r.space_id, r.id, r.key_id, r.seq as i64, r.payload, r.raw, r.base, r.dirty as i64],
        )?;
        Ok(())
    }

    pub fn delete(&self, space_id: &str, id: &str) -> rusqlite::Result<()> {
        self.db.execute("delete from records where space_id = ?1 and id = ?2", [space_id, id])?;
        Ok(())
    }

    pub fn of_kind(&self, kind: &str) -> rusqlite::Result<Vec<LocalRecord>> {
        let mut st = self.db.prepare(&format!("select {COLS} from records where kind = ?1"))?;
        let rows = st.query_map([kind], row)?.collect();
        rows
    }

    pub fn dirty(&self) -> rusqlite::Result<Vec<LocalRecord>> {
        let mut st = self.db.prepare(&format!("select {COLS} from records where dirty = 1"))?;
        let rows = st.query_map([], row)?.collect();
        rows
    }

    pub fn unreadable(&self) -> rusqlite::Result<Vec<LocalRecord>> {
        let mut st = self.db.prepare(&format!("select {COLS} from records where payload is null and raw is not null"))?;
        let rows = st.query_map([], row)?.collect();
        rows
    }

    pub fn cursors(&self) -> rusqlite::Result<BTreeMap<String, u64>> {
        let mut st = self.db.prepare("select space_id, seq from cursors")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as u64)))?.collect();
        rows
    }

    pub fn set_cursors(&self, c: &BTreeMap<String, u64>) -> rusqlite::Result<()> {
        for (k, v) in c {
            self.db.execute(
                "insert into cursors (space_id, seq) values (?1, ?2) on conflict(space_id) do update set seq = max(seq, ?2)",
                params![k, *v as i64],
            )?;
        }
        Ok(())
    }

    pub fn clear_cursors(&self) -> rusqlite::Result<()> {
        self.db.execute("delete from cursors", [])?;
        Ok(())
    }

    /// Signs out: everything goes.
    pub fn wipe(&self) -> rusqlite::Result<()> {
        self.db.execute_batch("delete from records; delete from cursors; delete from meta;")
    }
}
