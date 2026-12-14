//! Passkeys for the app's own domain (passkeys.ts): the `passkeys` rows and the challenges of
//! ceremonies in progress. Each passkey signs in; with a `wrapped_key` it also unlocks (the client
//! encrypts the master key with its PRF output, which the server never sees).

use serde::Serialize;
use serde_json::Value;
use tokio_postgres::{GenericClient, Row};
use uuid::Uuid;

use crate::auth::iso;
use crate::error::ApiError;

/// Upper bound per user: a few per device and password manager are plenty.
pub const MAX_PASSKEYS: i64 = 20;
/// How long a ceremony may take (`Challenges` ttlMs).
const CHALLENGE_TTL_MS: i64 = 5 * 60_000;

/// What the client gets (`PasskeyInfo`): no public key, no counter.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasskeyInfo {
    /// The credential ID, base64url
    pub id: String,
    /// The authenticator's kind; all zeros when it doesn't say
    pub aaguid: Option<String>,
    /// Synced between devices
    pub backed_up: bool,
    /// Where the browser may look for it
    pub transports: Vec<String>,
    /// When it was added
    pub created_at: String,
    /// When it last signed in or unlocked
    pub last_used_at: Option<String>,
    /// The master key wrapped with its PRF output; `None`: it only signs in
    pub key: Option<Value>,
}

/// A row with what the server checks a sign-in with (`StoredPasskey`).
#[derive(Debug)]
pub struct StoredPasskey {
    /// Whose it is
    pub user_id: Uuid,
    /// The COSE key
    pub public_key: Vec<u8>,
    /// The authenticator's counter
    pub counter: u32,
    /// What the client may see
    pub info: PasskeyInfo,
}

fn columns() -> String {
    format!(
        "id, user_id, public_key, counter, transports, aaguid::text as aaguid, backed_up,
         wrapped_key::text as wrapped_key, {} as created_at, {} as last_used_at",
        iso("created_at"),
        iso("last_used_at"),
    )
}

fn stored(row: &Row) -> Result<StoredPasskey, ApiError> {
    let key: Option<String> = row.try_get("wrapped_key")?;
    let key = key
        .map(|k| serde_json::from_str(&k))
        .transpose()
        .map_err(|e| ApiError::Internal(format!("passkey slot: {e}")))?;
    let counter: i64 = row.try_get("counter")?;
    Ok(StoredPasskey {
        user_id: row.try_get("user_id")?,
        public_key: row.try_get("public_key")?,
        // The authenticator's counter is a u32; the column is wider.
        counter: u32::try_from(counter).unwrap_or(u32::MAX),
        info: PasskeyInfo {
            id: row.try_get("id")?,
            aaguid: row.try_get("aaguid")?,
            backed_up: row.try_get("backed_up")?,
            transports: row.try_get("transports")?,
            created_at: row.try_get("created_at")?,
            last_used_at: row.try_get("last_used_at")?,
            key,
        },
    })
}

/// A user's passkeys, newest first: `listPasskeys`.
///
/// # Errors
/// The database fails.
pub async fn list(db: &impl GenericClient, user_id: Uuid) -> Result<Vec<StoredPasskey>, ApiError> {
    let sql = format!(
        "select {} from passkeys where user_id = $1 order by created_at desc",
        columns()
    );
    db.query(&sql, &[&user_id])
        .await?
        .iter()
        .map(stored)
        .collect()
}

/// `findPasskey`
///
/// # Errors
/// The database fails.
pub async fn find(db: &impl GenericClient, id: &str) -> Result<Option<StoredPasskey>, ApiError> {
    let sql = format!("select {} from passkeys where id = $1", columns());
    db.query_opt(&sql, &[&id])
        .await?
        .as_ref()
        .map(stored)
        .transpose()
}

/// A passkey to store (`addPasskey`'s argument).
pub struct NewPasskey<'a> {
    /// The credential ID, base64url
    pub id: &'a str,
    /// Whose it is
    pub user_id: Uuid,
    /// The COSE key
    pub public_key: &'a [u8],
    /// The authenticator's counter
    pub counter: u32,
    /// Where the browser may look for it
    pub transports: &'a [String],
    /// The authenticator's kind, hyphenated
    pub aaguid: &'a str,
    /// Synced between devices
    pub backed_up: bool,
    /// The unlock slot, if the client sent one
    pub key: Option<&'a Value>,
}

/// Stores a new passkey; false if the user has too many or the credential exists already.
///
/// # Errors
/// The database fails.
pub async fn add(db: &impl GenericClient, p: &NewPasskey<'_>) -> Result<bool, ApiError> {
    let key = p.key.map(Value::to_string);
    let rows = db
        .query(
            "insert into passkeys (id, user_id, public_key, counter, transports, aaguid, backed_up, wrapped_key)
             select $1, $2, $3, $4, $5, $6::text::uuid, $7, $8::text::jsonb
             where (select count(*) from passkeys where user_id = $2) < $9
             on conflict (id) do nothing
             returning id",
            &[
                &p.id,
                &p.user_id,
                &p.public_key,
                &i64::from(p.counter),
                &p.transports,
                &p.aaguid,
                &p.backed_up,
                &key,
                &MAX_PASSKEYS,
            ],
        )
        .await?;
    Ok(!rows.is_empty())
}

/// After a sign-in: the authenticator's counter and when it was used (`usedPasskey`).
///
/// # Errors
/// The database fails.
pub async fn used(
    db: &impl GenericClient,
    id: &str,
    counter: u32,
    backed_up: bool,
) -> Result<(), ApiError> {
    db.execute(
        "update passkeys set counter = $2, backed_up = $3, last_used_at = now() where id = $1",
        &[&id, &i64::from(counter), &backed_up],
    )
    .await?;
    Ok(())
}

/// Sets the slot a passkey unlocks with. False if it isn't the user's (`setPasskeyKey`).
///
/// # Errors
/// The database fails.
pub async fn set_key(
    db: &impl GenericClient,
    user_id: Uuid,
    id: &str,
    key: Option<&Value>,
) -> Result<bool, ApiError> {
    let key = key.map(Value::to_string);
    let n = db
        .execute(
            "update passkeys set wrapped_key = $3::text::jsonb where id = $1 and user_id = $2",
            &[&id, &user_id, &key],
        )
        .await?;
    Ok(n > 0)
}

/// The user unlocked with this passkey (`touchPasskey`).
///
/// # Errors
/// The database fails.
pub async fn touch(db: &impl GenericClient, user_id: Uuid, id: &str) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "update passkeys set last_used_at = now() where id = $1 and user_id = $2",
            &[&id, &user_id],
        )
        .await?;
    Ok(n > 0)
}

/// `deletePasskey`
///
/// # Errors
/// The database fails.
pub async fn delete(db: &impl GenericClient, user_id: Uuid, id: &str) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "delete from passkeys where id = $1 and user_id = $2",
            &[&id, &user_id],
        )
        .await?;
    Ok(n > 0)
}

/// A new ceremony's challenge, by a random flow ID the client sends back (`Challenges.start`);
/// `user_id` for one only that user may finish. In `handshakes`, so another instance can finish it.
///
/// # Errors
/// The database fails.
pub async fn start_challenge(
    db: &impl GenericClient,
    challenge: &str,
    user_id: Option<Uuid>,
) -> Result<String, ApiError> {
    use base64ct::{Base64UrlUnpadded, Encoding};
    db.execute(
        "delete from handshakes where kind = 'passkey' and expires_at < now()",
        &[],
    )
    .await?;
    let flow = Base64UrlUnpadded::encode_string(&crate::random::bytes::<18>());
    db.execute(
        &format!(
            "insert into handshakes (kind, id, user_id, data, expires_at)
             values ('passkey', $1, $2, to_jsonb($3::text),
               now() + {CHALLENGE_TTL_MS} * interval '1 millisecond')"
        ),
        &[&flow, &user_id, &challenge],
    )
    .await?;
    Ok(flow)
}

/// A flow's challenge, once: `None` if unknown, expired or someone else's (`Challenges.take`).
///
/// # Errors
/// The database fails.
pub async fn take_challenge(
    db: &impl GenericClient,
    flow: &str,
    user_id: Option<Uuid>,
) -> Result<Option<String>, ApiError> {
    let row = db
        .query_opt(
            "delete from handshakes where kind = 'passkey' and id = $1
             returning data #>> '{}' as data, user_id, expires_at > now() as live",
            &[&flow],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let live: bool = row.try_get("live")?;
    let owner: Option<Uuid> = row.try_get("user_id")?;
    if !live || owner != user_id {
        return Ok(None);
    }
    Ok(row.try_get("data")?)
}
