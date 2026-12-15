//! The data key at startup: `checkDataKey` of `apps/server/src/data-key-backfill.ts`. The
//! database keeps the key's check value from the first start; a server started with another key
//! refuses to start rather than write rows nobody can read. (The feedback backfill, which seals
//! rows from before 054, isn't ported: the Rust feedback routes read only the sealed columns, so
//! until it is, the TS server has to have run on the database first.)

use tokio_postgres::GenericClient;

use crate::data_key::{DATA_KEY_ID, DataKey};

/// Why the check failed: `DataKeyMismatch` or the database.
#[derive(Debug, thiserror::Error)]
pub enum DataKeyCheckError {
    /// The database has another key's check value.
    #[error(
        "ENSYDO_DATA_KEY is not the key this database was started with: its rows are sealed with another one. Set the key it had (from your password manager); a new key makes every account unreachable."
    )]
    Mismatch,
    /// The database failed.
    #[error("data key check: {0}")]
    Db(String),
}

/// Whether the key was stored now (first start) or matched: `checkDataKey`.
#[derive(Debug, PartialEq, Eq)]
pub enum Checked {
    /// The first start: the check value is stored now.
    Stored,
    /// The database's check value is this key's.
    Ok,
}

/// Stores the key's check value on the first start; refuses another key's: `checkDataKey`.
///
/// # Errors
/// [`DataKeyCheckError::Mismatch`], or the database fails.
pub async fn check_data_key(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Checked, DataKeyCheckError> {
    let fail = |e: &dyn std::fmt::Display| DataKeyCheckError::Db(e.to_string());
    let check = key.check().map_err(|e| fail(&e))?;
    let id = i16::from(DATA_KEY_ID);
    let inserted = db
        .query_opt(
            "insert into data_key_check (key_id, check_value) values ($1, $2)
             on conflict (key_id) do nothing returning key_id",
            &[&id, &check],
        )
        .await
        .map_err(|e| fail(&e))?;
    if inserted.is_some() {
        return Ok(Checked::Stored);
    }
    let row = db
        .query_one(
            "select check_value from data_key_check where key_id = $1",
            &[&id],
        )
        .await
        .map_err(|e| fail(&e))?;
    let stored: Vec<u8> = row.try_get(0).map_err(|e| fail(&e))?;
    if stored == check {
        Ok(Checked::Ok)
    } else {
        Err(DataKeyCheckError::Mismatch)
    }
}

/// What [`prepare_data_key`] did, for the log.
#[derive(Debug, PartialEq, Eq)]
pub struct Prepared {
    /// Whether the check value was stored now or matched.
    pub checked: Checked,
    /// How many trial hashes from before the key it keyed.
    pub keyed_trials: usize,
}

/// The check, then the trial hashes, once across instances: `prepareDataKey` (without the
/// feedback backfill, see the module). Waits for another instance's keying instead of skipping
/// it, as trial checks need the rows keyed. Run by the server at start and by the admin CLI.
///
/// # Errors
/// [`DataKeyCheckError::Mismatch`], or the database fails.
pub async fn prepare_data_key(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Prepared, DataKeyCheckError> {
    let checked = check_data_key(db, key).await?;
    let lock = crate::db::locks::DATA_KEY_BACKFILL;
    db.execute("select pg_advisory_lock($1)", &[&lock])
        .await
        .map_err(|e| DataKeyCheckError::Db(e.to_string()))?;
    let keyed = crate::trial::key_legacy_trial_hashes(db, key).await;
    let _ = db.execute("select pg_advisory_unlock($1)", &[&lock]).await;
    match keyed {
        Ok(keyed_trials) => Ok(Prepared {
            checked,
            keyed_trials,
        }),
        Err(err) => Err(DataKeyCheckError::Db(err.to_string())),
    }
}
