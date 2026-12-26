//! Search by meaning's index on a device (rOhEQvBu): its sealed blocks in a SQLite file of their
//! own, beside the account's (`<database>-meaning`, as the web keeps a Dexie database of its own;
//! docs/crypto-details.md, "Search by meaning"), deleted with it at logout. A row is a block's id
//! and its bytes as `ensydo_core::meaning::index::MeaningIndex::flush` sealed them; this file only
//! keeps them, opening and sealing is the index's. Mirrors `apps/web/src/lib/meaning/index-store.ts`.

use rusqlite::{Connection, params};

use crate::{Result, failed};

/// The table: a block's id, its sealed bytes.
const SCHEMA: &str = "
  pragma journal_mode = wal;
  pragma synchronous = normal;
  create table if not exists blocks (id text primary key, sealed blob not null) without rowid;
";

/// The index's file: sealed blocks by id.
pub struct MeaningFile {
    db: Connection,
}

impl MeaningFile {
    /// Opens (or makes) the file at `path`.
    ///
    /// # Errors
    /// SQLite can't open or set up the file.
    pub fn open(path: &str) -> Result<Self> {
        Self::init(Connection::open(path).map_err(failed)?)
    }

    /// A file in memory, gone when dropped (tests).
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

    /// Every block, sealed, in id order: read once, when the index opens.
    ///
    /// # Errors
    /// SQLite can't read the file.
    pub fn blocks(&self) -> Result<Vec<(String, Vec<u8>)>> {
        let mut st = self
            .db
            .prepare("select id, sealed from blocks order by id")
            .map_err(failed)?;
        let rows = st
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
            })
            .map_err(failed)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(failed)
    }

    /// Writes `put` and deletes `drop`, in one transaction.
    ///
    /// # Errors
    /// SQLite can't write the file; nothing of it is written then.
    pub fn write(&mut self, put: &[(String, Vec<u8>)], drop: &[String]) -> Result<()> {
        let tx = self.db.transaction().map_err(failed)?;
        {
            let mut ins = tx
                .prepare_cached("insert or replace into blocks (id, sealed) values (?1, ?2)")
                .map_err(failed)?;
            for (id, sealed) in put {
                ins.execute(params![id, sealed]).map_err(failed)?;
            }
            let mut del = tx
                .prepare_cached("delete from blocks where id = ?1")
                .map_err(failed)?;
            for id in drop {
                del.execute(params![id]).map_err(failed)?;
            }
        }
        tx.commit().map_err(failed)
    }

    /// Deletes every block (the model changed, or the index is turned off).
    ///
    /// # Errors
    /// SQLite can't write the file.
    pub fn clear(&self) -> Result<()> {
        self.db.execute("delete from blocks", []).map_err(failed)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::MeaningFile;

    #[test]
    fn keeps_what_was_put_and_forgets_what_was_dropped() {
        let mut f = MeaningFile::open_in_memory().unwrap();
        f.write(&[("b0".into(), vec![1, 2]), ("b1".into(), vec![3])], &[])
            .unwrap();
        f.write(&[("b0".into(), vec![9])], &["b1".into()]).unwrap();
        assert_eq!(f.blocks().unwrap(), vec![("b0".to_owned(), vec![9])]);
        f.clear().unwrap();
        assert!(f.blocks().unwrap().is_empty());
    }
}
