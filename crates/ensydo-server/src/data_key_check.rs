//! The data key at startup. The
//! database keeps the key's check value from the first start; a server started with another key
//! refuses to start rather than write rows nobody can read, unless it's given the key the
//! database has too (`ENSYDO_DATA_KEY_OLD`): then it changes it (`data_key_change.rs`).
//! (Rows from before 054 were sealed by the feedback backfill of earlier releases: the feedback
//! routes read only the sealed columns.)

use tokio_postgres::error::SqlState;
use tokio_postgres::{Client, GenericClient, Transaction};
use uuid::Uuid;

use crate::data_key::{DataKey, FIRST_KEY_ID};
use crate::data_key_change::{self, Report};

/// Why the check or the change failed: `DataKeyMismatch` or the database.
#[derive(Debug, thiserror::Error)]
pub enum DataKeyCheckError {
    /// The database has another key's check value.
    #[error(
        "ENSYDO_DATA_KEY is not the key this database was started with: its rows are sealed with another one. Set the key it had (from your password manager); a new key makes every account unreachable. To change the key, set the one the database has now as ENSYDO_DATA_KEY_OLD as well."
    )]
    Mismatch,
    /// Neither of the two keys given is the database's.
    #[error(
        "neither ENSYDO_DATA_KEY nor ENSYDO_DATA_KEY_OLD is the key this database has now: nothing was changed. Set ENSYDO_DATA_KEY_OLD to the key it has (from your password manager)."
    )]
    NeitherKey,
    /// The key was changed for another one.
    #[error(
        "ENSYDO_DATA_KEY is a key this database had before; it was changed for another one. Set the new one. To change back, set the new one as ENSYDO_DATA_KEY_OLD as well."
    )]
    Retired,
    /// `ENSYDO_DATA_KEY_OLD` is still the database's key, and this start mustn't change it.
    #[error(
        "the data key isn't changed yet (the database still has ENSYDO_DATA_KEY_OLD): run `ensydo-server change-data-key` first"
    )]
    NotChanged,
    /// Nothing is kept under a key yet, and this mustn't store one.
    #[error("this database has no data key yet: the server's first start stores it")]
    NoKeyYet,
    /// A value that isn't under the key it should be under.
    #[error("data key: {table}.{column} of row {id} {why}")]
    Row {
        /// Its table.
        table: &'static str,
        /// Its column.
        column: &'static str,
        /// Its row.
        id: Uuid,
        /// What's wrong with it.
        why: &'static str,
    },
    /// Hashes with another key's ID.
    #[error("data key: {table}.{column} has values of another key")]
    OtherKey {
        /// Their table.
        table: &'static str,
        /// Their column.
        column: &'static str,
    },
    /// The key's ID is one byte.
    #[error("data key: this database has had 255 keys, there is no ID left for another")]
    NoIdLeft,
    /// Other transactions kept the tables: worth another try.
    #[error("data key: the database's tables stayed in use, nothing was changed: try again")]
    Busy,
    /// The database failed.
    #[error("data key check: {0}")]
    Db(String),
}

impl From<tokio_postgres::Error> for DataKeyCheckError {
    fn from(err: tokio_postgres::Error) -> Self {
        match err.code() {
            Some(code)
                if *code == SqlState::LOCK_NOT_AVAILABLE
                    || *code == SqlState::T_R_DEADLOCK_DETECTED =>
            {
                Self::Busy
            }
            // Only the message: Postgres' detail can quote a row.
            _ => Self::Db(
                err.as_db_error()
                    .map_or_else(|| err.to_string(), |db| db.message().to_owned()),
            ),
        }
    }
}

/// What the check found or did: `checkDataKey`.
#[derive(Debug, PartialEq, Eq)]
pub enum Checked {
    /// The first start: the check value is stored now.
    Stored,
    /// The database's check value is this key's.
    Ok,
    /// The database had the old key: everything is under this one now.
    Changed(Report),
}

/// The key as the database knows it (its ID, the keys before it), and what the check did.
#[derive(Debug)]
pub struct Settled {
    /// The key to use from here on.
    pub key: DataKey,
    /// What was found or done.
    pub checked: Checked,
    /// The old key given isn't one this database has had: maybe the two are swapped.
    pub old_unknown: bool,
}

/// What [`check_data_key`] may write.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum May {
    /// Nothing.
    Read,
    /// The key's check value on a database that has none.
    Store,
    /// That, and the change from the old key to the new one.
    Change,
}

/// Tries at the tables' locks, 10 s each, before a change gives up.
const LOCK_TRIES: usize = 6;

/// Stores the key's check value on the first start and refuses another key's: `checkDataKey`.
/// With `old`, the key the database has, and [`May::Change`] it changes the key to `key`.
///
/// # Errors
/// The key isn't the database's ([`DataKeyCheckError`] says which case), or the database fails.
/// Nothing is changed then.
pub async fn check_data_key(
    db: &mut Client,
    key: &DataKey,
    old: Option<&DataKey>,
    may: May,
) -> Result<Settled, DataKeyCheckError> {
    let mut tries = 1;
    loop {
        match check_once(db, key, old, may).await {
            Err(DataKeyCheckError::Busy) if tries < LOCK_TRIES => {
                tracing::warn!("data key: the database's tables are in use, trying again");
                tries += 1;
            }
            settled => return settled,
        }
    }
}

async fn check_once(
    db: &mut Client,
    key: &DataKey,
    old: Option<&DataKey>,
    may: May,
) -> Result<Settled, DataKeyCheckError> {
    let fail = |err: crate::data_key::DataKeyError| DataKeyCheckError::Db(err.0);
    let mut tx = db.transaction().await?;
    // Waits for another instance's change, however long, and reads what it left as a whole (read
    // committed, whatever the database's default: a snapshot from before the wait has the old key).
    tx.batch_execute(
        "set transaction isolation level read committed;
         set local statement_timeout = 0;
         set local lock_timeout = 0;
         set local idle_in_transaction_session_timeout = 0;
         -- New in Postgres 17.
         select set_config('transaction_timeout', '0', true)
         where current_setting('server_version_num')::int >= 170000",
    )
    .await?;
    let lock = if old.is_some() && may == May::Change {
        "lock table data_key_check in access exclusive mode"
    } else {
        "lock table data_key_check in access share mode"
    };
    if !lock_now(&mut tx, lock).await? {
        tracing::info!(
            "data key: waiting for the database (another server changing the key, or a backup)"
        );
        tx.batch_execute(lock).await?;
    }
    let stored = if may == May::Read {
        0
    } else {
        tx.execute(
            "insert into data_key_check (key_id, check_value)
             select $1, $2 where not exists (select 1 from data_key_check)
             on conflict (key_id) do nothing",
            &[&i16::from(FIRST_KEY_ID), &key.check().map_err(fail)?],
        )
        .await?
    };
    let rows = tx
        .query(
            "select key_id, check_value, retired_check from data_key_check order by key_id",
            &[],
        )
        .await?;
    if rows.is_empty() {
        return Err(DataKeyCheckError::NoKeyYet);
    }
    // Which of the database's keys `candidate` is: (ID, whether it's the one in use).
    let find = |candidate: &DataKey| -> Result<Option<(u8, bool)>, DataKeyCheckError> {
        for row in &rows {
            let id = id_of(row.try_get(0)?)?;
            let check = candidate
                .in_database(id, Vec::new())
                .check()
                .map_err(fail)?;
            let retired: Option<Vec<u8>> = row.try_get(2)?;
            if *retired.as_ref().unwrap_or(&row.try_get(1)?) == check {
                return Ok(Some((id, retired.is_none())));
            }
        }
        Ok(None)
    };
    let known = find(key)?;
    if let Some((id, true)) = known {
        let key = key.in_database(id, Vec::new());
        let retired = data_key_change::retired_lookups(&tx, &key).await?;
        let old_unknown = match old {
            Some(old) => find(old)?.is_none(),
            None => false,
        };
        tx.commit().await?;
        return Ok(Settled {
            key: key.in_database(id, retired),
            checked: if stored > 0 {
                Checked::Stored
            } else {
                Checked::Ok
            },
            old_unknown,
        });
    }
    let Some(old) = old else {
        return Err(match known {
            Some(_) => DataKeyCheckError::Retired,
            None => DataKeyCheckError::Mismatch,
        });
    };
    let Some((old_id, true)) = find(old)? else {
        return Err(DataKeyCheckError::NeitherKey);
    };
    if may != May::Change {
        return Err(DataKeyCheckError::NotChanged);
    }
    // A key the database had before gets its ID back; the release before knows only ID 1.
    let id = match (known, rows.last()) {
        (Some((id, _)), _) => id,
        (None, Some(last)) => id_of(last.try_get(0)?)?
            .checked_add(1)
            .ok_or(DataKeyCheckError::NoIdLeft)?,
        (None, None) => FIRST_KEY_ID,
    };
    tracing::info!("data key: changing it; requests wait until it's done");
    let old = old.in_database(old_id, Vec::new());
    let retired = data_key_change::retired_lookups(&tx, &old).await?;
    let old = old.in_database(old_id, retired);
    let new = key.in_database(id, Vec::new());
    let (key, report) = data_key_change::change(&tx, &old, &new).await?;
    tx.commit().await?;
    Ok(Settled {
        key,
        checked: Checked::Changed(report),
        old_unknown: false,
    })
}

/// Takes `lock` (a `lock table`) if nobody has the table; false when it would have to wait.
async fn lock_now(tx: &mut Transaction<'_>, lock: &str) -> Result<bool, tokio_postgres::Error> {
    // In a savepoint: a refused lock would end the transaction.
    let savepoint = tx.transaction().await?;
    match savepoint.batch_execute(&format!("{lock} nowait")).await {
        Ok(()) => savepoint.commit().await.map(|()| true),
        Err(err) if err.code() == Some(&SqlState::LOCK_NOT_AVAILABLE) => {
            savepoint.rollback().await.map(|()| false)
        }
        Err(err) => Err(err),
    }
}

/// Whether the database's key was changed for another one since this server started with `key`:
/// it can't read or write what's sealed any more. `None` while that can't be read (the change
/// holds the table until it's done): no answer isn't a yes.
pub async fn changed_since(db: &mut Client, key: &DataKey) -> Option<bool> {
    let mut tx = db.transaction().await.ok()?;
    if !lock_now(&mut tx, "lock table data_key_check in access share mode")
        .await
        .ok()?
    {
        return None;
    }
    let row = tx
        .query_opt(
            "select retired_check is not null from data_key_check where key_id = $1",
            &[&i16::from(key.id())],
        )
        .await
        .ok()?;
    tx.commit().await.ok()?;
    row?.try_get(0).ok()
}

fn id_of(id: i16) -> Result<u8, DataKeyCheckError> {
    u8::try_from(id).map_err(|_| DataKeyCheckError::Db(format!("data_key_check has key ID {id}")))
}

/// What [`prepare_data_key`] did, for the log.
#[derive(Debug)]
pub struct Prepared {
    /// The key to use from here on.
    pub key: DataKey,
    /// What the check found or did.
    pub checked: Checked,
    /// The old key given isn't one this database has had.
    pub old_unknown: bool,
    /// How many trial hashes from before the key it keyed.
    pub keyed_trials: usize,
}

impl Prepared {
    /// The lines for the log, or the admin command's output.
    #[must_use]
    pub fn lines(&self) -> Vec<String> {
        let mut lines = Vec::new();
        match &self.checked {
            Checked::Stored => lines.push("data key: check value stored".to_owned()),
            Checked::Ok => {}
            Checked::Changed(report) => lines.push(format!(
                "data key: changed. {}",
                only_this_key(report, self.key.id())
            )),
        }
        if self.keyed_trials > 0 {
            lines.push(format!(
                "data key: keyed {} trial_emails",
                self.keyed_trials
            ));
        }
        lines
    }
}

/// Said instead of the proof when the old key given is none of the database's.
pub const OLD_UNKNOWN: &str = "data key: nothing was changed. This database uses ENSYDO_DATA_KEY and never had ENSYDO_DATA_KEY_OLD. To change the key, set ENSYDO_DATA_KEY to the new one and ENSYDO_DATA_KEY_OLD to the one the database has now: maybe they're swapped";

/// The proof that the old key can go, in words.
#[must_use]
pub fn only_this_key(report: &Report, id: u8) -> String {
    format!(
        "Everything is under ENSYDO_DATA_KEY alone (key ID {id}; {report}). ENSYDO_DATA_KEY_OLD isn't needed: remove it, but keep that key for backups from before the change."
    )
}

/// The check (and the change), then the trial hashes, once across instances: `prepareDataKey`
/// (without the feedback backfill, see the module). Waits for another instance's keying instead
/// of skipping it, as trial checks need the rows keyed. Run by the server at start and by the
/// admin CLI.
///
/// # Errors
/// As [`check_data_key`].
pub async fn prepare_data_key(
    db: &mut Client,
    key: &DataKey,
    old: Option<&DataKey>,
    may: May,
) -> Result<Prepared, DataKeyCheckError> {
    let Settled {
        key,
        checked,
        old_unknown,
    } = check_data_key(db, key, old, may).await?;
    let keyed = key_trials(&*db, &key).await;
    Ok(Prepared {
        key,
        checked,
        old_unknown,
        keyed_trials: keyed?,
    })
}

async fn key_trials(db: &impl GenericClient, key: &DataKey) -> Result<usize, DataKeyCheckError> {
    let lock = crate::db::locks::DATA_KEY_BACKFILL;
    db.execute("select pg_advisory_lock($1)", &[&lock]).await?;
    let keyed = crate::trial::key_legacy_trial_hashes(db, key).await;
    let _ = db.execute("select pg_advisory_unlock($1)", &[&lock]).await;
    keyed.map_err(|err| DataKeyCheckError::Db(err.to_string()))
}
