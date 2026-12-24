//! Changing the data key: everything stored under it is moved to another one, in one transaction
//! (docs/decisions/changing-the-data-key-in-one-transaction.md).
//!
//! What can be opened is sealed again and its lookup value computed again. What was only hashed
//! (two-step backup codes, the trial's address hashes) is hashed once more, and the old key's
//! lookup subkey is kept, sealed with the new key, to check it. Codes just mailed and rate limits
//! are dropped. Before the commit everything is read back with the new key alone, and a check
//! constraint on every column takes only values with the new key's ID: Postgres proves it for the
//! rows there are, and refuses the writes of a server still running with the old key.

use tokio_postgres::{GenericClient, Transaction};
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::data_key::{DataKey, DataKeyError, RetiredLookup};
use crate::data_key_check::DataKeyCheckError as Error;

/// A column sealed with the data key.
struct Sealed {
    table: &'static str,
    /// The row's ID, a uuid.
    id: &'static str,
    column: &'static str,
    /// The address's lookup column beside it.
    hmac: Option<&'static str>,
    context: fn(&Uuid) -> String,
    /// Rows read at once: few where values are large.
    batch: i64,
}

fn email(_: &Uuid) -> String {
    "email".to_owned()
}

const ROWS: i64 = 500;

const SEALED: [Sealed; 10] = [
    Sealed {
        table: "users",
        id: "id",
        column: "email_enc",
        hmac: Some("email_hmac"),
        context: email,
        batch: ROWS,
    },
    Sealed {
        table: "invitations",
        id: "id",
        column: "email_enc",
        hmac: Some("email_hmac"),
        context: email,
        batch: ROWS,
    },
    Sealed {
        table: "pending_shares",
        id: "id",
        column: "email_enc",
        hmac: Some("email_hmac"),
        context: email,
        batch: ROWS,
    },
    Sealed {
        table: "feedback_threads",
        id: "id",
        column: "email_enc",
        hmac: None,
        context: email,
        batch: ROWS,
    },
    Sealed {
        table: "feedback_threads",
        id: "id",
        column: "device_enc",
        hmac: None,
        context: |id| crate::feedback::context("device", id),
        batch: ROWS,
    },
    Sealed {
        table: "feedback_threads",
        id: "id",
        column: "draft_enc",
        hmac: None,
        context: |id| crate::feedback::context("draft", id),
        batch: ROWS,
    },
    Sealed {
        table: "feedback_messages",
        id: "id",
        column: "body_enc",
        hmac: None,
        context: |id| crate::feedback::context("body", id),
        batch: ROWS,
    },
    Sealed {
        table: "feedback_messages",
        id: "id",
        column: "error_enc",
        hmac: None,
        context: |id| crate::feedback::context("error", id),
        batch: ROWS,
    },
    Sealed {
        table: "feedback_messages",
        id: "id",
        column: "screenshot_enc",
        hmac: None,
        context: |id| crate::feedback::context("screenshot", id),
        batch: 4,
    },
    Sealed {
        table: "totp_factors",
        id: "user_id",
        column: "secret_enc",
        hmac: None,
        context: |id| crate::two_step::totp_context(*id),
        batch: ROWS,
    },
];

/// The other columns whose values start with the key's ID.
const HASHED: [(&str, &str); 6] = [
    ("totp_backup_codes", "code_hash"),
    ("trial_emails", "email_hash"),
    ("email_codes", "email_hmac"),
    ("rate_limits", "key"),
    // Nothing reads it any more.
    ("users", "oidc_sub_hmac"),
    ("data_key_lookups", "lookup_enc"),
];

/// Every column that depends on the data key, as (table, column).
#[must_use]
pub fn data_key_columns() -> Vec<(&'static str, &'static str)> {
    let mut all = Vec::new();
    for s in &SEALED {
        all.push((s.table, s.column));
        all.extend(s.hmac.map(|hmac| (s.table, hmac)));
    }
    all.extend(HASHED);
    all
}

/// How many values were read back with the key alone.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Report {
    /// Sealed values opened, their lookup values compared.
    pub opened: u64,
    /// Values that are only hashed: all have the key's ID.
    pub hashed: u64,
}

impl std::fmt::Display for Report {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} sealed values opened, {} hashes checked",
            self.opened, self.hashed
        )
    }
}

fn failed(err: DataKeyError) -> Error {
    Error::Db(err.0)
}

/// SQL: `column` holds only values with the key's ID (or null). An unkeyed trial row from before
/// the data key (64 hex digits) may be there until the next start keys it.
fn has_id(column: &str, id: u8) -> String {
    if column == "email_hash" {
        format!("(length(email_hash) = 64 or left(email_hash, 2) = '{id:02x}')")
    } else {
        format!("(substring({column} from 1 for 1) = '\\x{id:02x}'::bytea)")
    }
}

/// One stored value: the row's ID, the sealed value, its lookup value.
struct Value {
    id: Uuid,
    sealed: Vec<u8>,
    hmac: Option<Vec<u8>>,
}

impl Sealed {
    fn refused(&self, id: Uuid, why: &'static str) -> Error {
        Error::Row {
            table: self.table,
            column: self.column,
            id,
            why,
        }
    }

    /// The next rows after `after` (from the first one without it: a client may have chosen the
    /// nil UUID) that have a value.
    async fn page(
        &self,
        db: &impl GenericClient,
        after: Option<Uuid>,
    ) -> Result<Vec<Value>, Error> {
        let Self {
            table, id, column, ..
        } = self;
        let hmac = self.hmac.unwrap_or("null::bytea");
        let rows = db
            .query(
                &format!(
                    "select {id}, {column}, {hmac} from {table}
                     where ($1::uuid is null or {id} > $1) and ({column} is not null or {hmac} is not null)
                     order by {id} limit {}",
                    self.batch
                ),
                &[&after],
            )
            .await?;
        let mut values = Vec::with_capacity(rows.len());
        for row in rows {
            let id: Uuid = row.try_get(0)?;
            let sealed: Option<Vec<u8>> = row.try_get(1)?;
            values.push(Value {
                id,
                sealed: sealed
                    .ok_or_else(|| self.refused(id, "has a lookup value but no address"))?,
                hmac: row.try_get(2)?,
            });
        }
        Ok(values)
    }

    /// The value opened with `key`, its lookup value being `key`'s too.
    fn open(&self, key: &DataKey, value: &Value) -> Result<Zeroizing<Vec<u8>>, Error> {
        let plain = key
            .open(&(self.context)(&value.id), &value.sealed)
            .map(Zeroizing::new)
            .map_err(|_| self.refused(value.id, "doesn't open with the key"))?;
        if let Some(hmac) = &value.hmac
            && *hmac != self.lookup(key, value.id, &plain)?
        {
            return Err(self.refused(value.id, "has another address's lookup value"));
        }
        Ok(plain)
    }

    fn lookup(&self, key: &DataKey, id: Uuid, plain: &[u8]) -> Result<Vec<u8>, Error> {
        let address = std::str::from_utf8(plain).map_err(|_| self.refused(id, "isn't text"))?;
        key.email_lookup(address).map_err(failed)
    }

    async fn reseal(
        &self,
        tx: &Transaction<'_>,
        old: &DataKey,
        new: &DataKey,
    ) -> Result<(), Error> {
        let Self {
            table, id, column, ..
        } = self;
        let set_hmac = self
            .hmac
            .map_or_else(String::new, |hmac| format!(", {hmac} = v.hmac"));
        let update = format!(
            "update {table} t set {column} = v.sealed{set_hmac}
             from unnest($1::uuid[], $2::bytea[], $3::bytea[]) as v(id, sealed, hmac)
             where t.{id} = v.id"
        );
        let mut after = None;
        loop {
            let values = self.page(tx, after).await?;
            let Some(last) = values.last() else {
                return Ok(());
            };
            after = Some(last.id);
            let (mut ids, mut sealed, mut hmacs) = (Vec::new(), Vec::new(), Vec::new());
            for value in &values {
                let plain = self.open(old, value)?;
                ids.push(value.id);
                sealed.push(
                    new.seal(&(self.context)(&value.id), &plain)
                        .map_err(failed)?,
                );
                hmacs.push(match value.hmac {
                    Some(_) => Some(self.lookup(new, value.id, &plain)?),
                    None => None,
                });
            }
            tx.execute(&update, &[&ids, &sealed, &hmacs]).await?;
        }
    }

    async fn verify(&self, db: &impl GenericClient, key: &DataKey) -> Result<u64, Error> {
        let (mut after, mut opened) = (None, 0);
        loop {
            let values = self.page(db, after).await?;
            let Some(last) = values.last() else {
                return Ok(opened);
            };
            after = Some(last.id);
            for value in &values {
                self.open(key, value)?;
                opened += 1;
            }
        }
    }
}

/// Reads everything that depends on the data key with `key` alone: what it opened, or the first
/// value it can't. Changes nothing.
///
/// # Errors
/// [`Error::Row`] or [`Error::OtherKey`] name what isn't under this key; or the database fails.
pub async fn verify(db: &impl GenericClient, key: &DataKey) -> Result<Report, Error> {
    let mut report = Report::default();
    for sealed in &SEALED {
        report.opened += sealed.verify(db, key).await?;
    }
    for (table, column) in HASHED {
        // Backup codes from before the data key (32 bytes, no ID) depend on no key.
        let unkeyed = if column == "code_hash" {
            " or octet_length(code_hash) = 32"
        } else {
            ""
        };
        let row = db
            .query_one(
                &format!(
                    "select count({column}), count({column}) filter (where not ({}{unkeyed})) from {table}",
                    has_id(column, key.id())
                ),
                &[],
            )
            .await?;
        if row.try_get::<_, i64>(1)? > 0 {
            return Err(Error::OtherKey { table, column });
        }
        report.hashed += u64::try_from(row.try_get::<_, i64>(0)?).unwrap_or(0);
    }
    // The lookup subkeys kept open too.
    retired_lookups(db, key).await?;
    Ok(report)
}

fn lookup_context(seq: i32) -> String {
    format!("data-key-lookup:{seq}")
}

/// The lookup subkeys of the keys used before `key`, oldest first.
pub(crate) async fn retired_lookups(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Vec<RetiredLookup>, Error> {
    let unreadable = || Error::Db("data_key_lookups: a row doesn't open with the key".to_owned());
    let mut all = Vec::new();
    for row in db
        .query(
            "select seq, key_id, lookup_enc from data_key_lookups order by seq",
            &[],
        )
        .await?
    {
        let sealed: Vec<u8> = row.try_get(2)?;
        let opened = key
            .open(&lookup_context(row.try_get(0)?), &sealed)
            .map(Zeroizing::new)
            .map_err(|_| unreadable())?;
        let mut lookup = Zeroizing::new([0_u8; 32]);
        if opened.len() != lookup.len() {
            return Err(unreadable());
        }
        lookup.copy_from_slice(&opened);
        all.push(RetiredLookup {
            id: u8::try_from(row.try_get::<_, i16>(1)?).map_err(|_| unreadable())?,
            key: lookup,
        });
    }
    Ok(all)
}

/// Takes every table with values under the data key for this transaction alone. Requests wait
/// until it ends.
async fn lock(tx: &Transaction<'_>) -> Result<(), Error> {
    let mut tables: Vec<_> = data_key_columns().into_iter().map(|(t, _)| t).collect();
    tables.sort_unstable();
    tables.dedup();
    // A request that holds one of them and wants another ends in a deadlock or a timeout: the
    // caller, which lifted the other time limits, tries again.
    tx.batch_execute(&format!(
        "set local lock_timeout = '10s';
         lock table {} in access exclusive mode;
         set local lock_timeout = 0",
        tables.join(", ")
    ))
    .await?;
    Ok(())
}

/// Moves everything from `old`, the key in use, to `new` (which has its ID already). The caller
/// holds `data_key_check` and commits; an error leaves nothing changed.
pub(crate) async fn change(
    tx: &Transaction<'_>,
    old: &DataKey,
    new: &DataKey,
) -> Result<(DataKey, Report), Error> {
    lock(tx).await?;
    for (table, column) in data_key_columns() {
        tx.batch_execute(&format!(
            "alter table {table} drop constraint if exists data_key_current_{column}"
        ))
        .await?;
    }
    tx.batch_execute(
        "delete from email_codes;
         delete from rate_limits;
         update users set oidc_sub_hmac = null where oidc_sub_hmac is not null",
    )
    .await?;
    for sealed in &SEALED {
        sealed.reseal(tx, old, new).await?;
    }
    rekey_backup_codes(tx, old, new).await?;
    rekey_trials(tx, old, new).await?;

    let mut retired = old.retired().to_vec();
    retired.push(old.retire());
    tx.execute("delete from data_key_lookups", &[]).await?;
    for (seq, lookup) in (1_i32..).zip(&retired) {
        let sealed = new
            .seal(&lookup_context(seq), lookup.key.as_ref())
            .map_err(failed)?;
        tx.execute(
            "insert into data_key_lookups (seq, key_id, lookup_enc) values ($1, $2, $3)",
            &[&seq, &i16::from(lookup.id), &sealed],
        )
        .await?;
    }
    // The old key's check value moves out of the way, so no server starts with it by itself.
    tx.execute(
        "update data_key_check
         set retired_check = check_value, retired_at = now(), check_value = ''
         where key_id = $1",
        &[&i16::from(old.id())],
    )
    .await?;
    tx.execute(
        "insert into data_key_check (key_id, check_value) values ($1, $2)
         on conflict (key_id) do update
           set check_value = excluded.check_value, retired_check = null, retired_at = null",
        &[&i16::from(new.id()), &new.check().map_err(failed)?],
    )
    .await?;

    let new = new.in_database(new.id(), retired);
    let report = verify(tx, &new).await?;
    for (table, column) in data_key_columns() {
        tx.batch_execute(&format!(
            "alter table {table} add constraint data_key_current_{column} check {}",
            has_id(column, new.id())
        ))
        .await?;
    }
    Ok((new, report))
}

/// Hashes the backup codes' hashes again; those from before the data key too (32 bytes, no ID).
async fn rekey_backup_codes(
    tx: &Transaction<'_>,
    old: &DataKey,
    new: &DataKey,
) -> Result<(), Error> {
    let rows = tx
        .query("select user_id, code_hash from totp_backup_codes", &[])
        .await?;
    for rows in rows.chunks(1000) {
        let (mut users, mut from, mut to) = (Vec::new(), Vec::new(), Vec::new());
        for row in rows {
            let hash: Vec<u8> = row.try_get(1)?;
            if hash.len() != 32 && hash.first() != Some(&old.id()) {
                return Err(Error::OtherKey {
                    table: "totp_backup_codes",
                    column: "code_hash",
                });
            }
            users.push(row.try_get::<_, Uuid>(0)?);
            to.push(new.rekeyed(&hash).map_err(failed)?);
            from.push(hash);
        }
        tx.execute(
            "update totp_backup_codes t set code_hash = v.new
             from unnest($1::uuid[], $2::bytea[], $3::bytea[]) as v(user_id, old, new)
             where t.user_id = v.user_id and t.code_hash = v.old",
            &[&users, &from, &to],
        )
        .await?;
    }
    Ok(())
}

/// Hashes the trial's address hashes again. Those from before the data key (64 hex digits) stay:
/// `key_legacy_trial_hashes` keys them after the change.
async fn rekey_trials(tx: &Transaction<'_>, old: &DataKey, new: &DataKey) -> Result<(), Error> {
    let rows = tx
        .query(
            "select decode(email_hash, 'hex') from trial_emails where length(email_hash) <> 64",
            &[],
        )
        .await?;
    for rows in rows.chunks(1000) {
        let (mut from, mut to) = (Vec::new(), Vec::new());
        for row in rows {
            let hash: Vec<u8> = row.try_get(0)?;
            if hash.first() != Some(&old.id()) {
                return Err(Error::OtherKey {
                    table: "trial_emails",
                    column: "email_hash",
                });
            }
            to.push(new.rekeyed(&hash).map_err(failed)?);
            from.push(hash);
        }
        tx.execute(
            "update trial_emails t set email_hash = encode(v.new, 'hex')
             from unnest($1::bytea[], $2::bytea[]) as v(old, new)
             where t.email_hash = encode(v.old, 'hex')",
            &[&from, &to],
        )
        .await?;
    }
    Ok(())
}
