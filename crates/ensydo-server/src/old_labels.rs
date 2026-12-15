//! What accounts still hold under todo's old crypto labels (task d5xdrCQS), for the admin CLI's
//! `old-labels`: a port of `apps/server/src/old-labels.ts`. Read only.

use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::data_key::DataKey;
use crate::error::ApiError;

/// The sync protocol from which apps use Ensydo's labels (protocol.ts `SYNC_PROTOCOL` 4):
/// `LABELS_PROTOCOL`.
const LABELS_PROTOCOL: i32 = 4;

/// What one account still holds under the old "todo…" crypto labels: `OldLabels`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OldLabels {
    /// The account.
    pub id: Uuid,
    /// Its address (agents have none).
    pub email: Option<String>,
    /// `user` or `agent`.
    pub kind: String,
    /// The passphrase key slot is sealed with old labels.
    pub passphrase_old: bool,
    /// The passphrase slot is a login slot.
    pub passphrase_login: bool,
    /// Informational: the recovery slot is old (it's re-sealed when the user next has the key).
    pub recovery_old: bool,
    /// The password hash is of the authKey from todo's labels.
    pub password_old: bool,
    /// Passkeys whose wrapped key is sealed with old labels.
    pub passkeys_old: i32,
    /// Live records in the personal space under old-generation derived IDs (unkeyed or keyed
    /// with todo's labels).
    pub personal_old: i32,
    /// Live records in owned lists under IDs keyed with todo's labels. Lists hold unkeyed ones
    /// on purpose (moved copies, occurrences), which are `legacy-ids`' (4wxRRTZJ).
    pub lists_old: i32,
    /// Reminders were last uploaded by an app from before this protocol.
    pub reminders_old: bool,
    /// Informational: sessions whose last pull wasn't on this protocol.
    pub sessions_old: i32,
    /// The latest of those sessions' last use, `YYYY-MM-DD` (UTC).
    pub sessions_last_seen: Option<String>,
}

impl OldLabels {
    /// Nothing of the account is under old labels any more (recovery slot and sessions don't
    /// count): `oldLabelsDone`.
    #[must_use]
    pub const fn done(&self) -> bool {
        !self.passphrase_old
            && !self.password_old
            && self.passkeys_old == 0
            && self.personal_old == 0
            && self.lists_old == 0
            && !self.reminders_old
    }
}

/// Old-generation derived record IDs: UUIDs with version digit 8 and a variant digit of 8, 9, a,
/// b (the first generation, unkeyed) or e, f (the second, keyed with todo's labels): `OLD_ID`.
const OLD_ID: &str = "substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('8', '9', 'a', 'b', 'e', 'f')";
/// Only those keyed with todo's labels: `OLD_KEYED_ID`.
const OLD_KEYED_ID: &str =
    "substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('e', 'f')";

/// One row per account (agents too), in the order they were made: `oldLabels`.
///
/// # Errors
/// The database fails, or an address doesn't open with `key`.
pub async fn old_labels(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Vec<OldLabels>, ApiError> {
    let sql = format!(
        "select u.id, u.email_enc,
           case when u.owner_id is null then 'user' else 'agent' end as kind,
           coalesce(k.blob->'passphrase'->>'labels' is null and k.blob->'passphrase' is not null,
             false) as passphrase_old,
           coalesce(k.blob->'passphrase' ? 'login', false) as passphrase_login,
           coalesce(k.blob->'recovery'->>'labels' is null and k.blob->'recovery' is not null,
             false) as recovery_old,
           (u.password_hash is not null and u.password_labels is null) as password_old,
           (select count(*)::int from passkeys p
             where p.user_id = u.id and p.wrapped_key is not null
               and p.wrapped_key->>'labels' is null) as passkeys_old,
           (select count(*)::int from records r
             where r.space_id = u.id and r.ciphertext is not null and {OLD_ID}
               and exists (select 1 from spaces s
                 where s.id = u.id and s.kind = 'personal' and s.deleted_at is null)) as personal_old,
           (select count(*)::int from records r
             join spaces s on s.id = r.space_id and s.kind = 'list' and s.deleted_at is null
             join space_members m on m.space_id = s.id and m.user_id = u.id and m.role = 'owner'
             where r.ciphertext is not null and {OLD_KEYED_ID}) as lists_old,
           (exists (select 1 from reminders rm where rm.user_id = u.id)
             and (u.reminders_protocol is null or u.reminders_protocol < $1::int)
           ) as reminders_old,
           (select count(*)::int from sessions se
             where se.user_id = u.id
               and (se.sync_protocol is null or se.sync_protocol < $1::int)) as sessions_old,
           (select to_char(max(se.last_seen_at) at time zone 'UTC', 'YYYY-MM-DD') from sessions se
             where se.user_id = u.id
               and (se.sync_protocol is null or se.sync_protocol < $1::int)) as sessions_last_seen
         from users u left join key_blobs k on k.user_id = u.id
         order by u.created_at, u.id"
    );
    let rows = db.query(&sql, &[&LABELS_PROTOCOL]).await?;
    rows.iter()
        .map(|r| {
            let sealed: Option<Vec<u8>> = r.try_get("email_enc")?;
            Ok(OldLabels {
                id: r.try_get("id")?,
                email: sealed.map(|s| key.open_email(&s)).transpose()?,
                kind: r.try_get("kind")?,
                passphrase_old: r.try_get("passphrase_old")?,
                passphrase_login: r.try_get("passphrase_login")?,
                recovery_old: r.try_get("recovery_old")?,
                password_old: r.try_get("password_old")?,
                passkeys_old: r.try_get("passkeys_old")?,
                personal_old: r.try_get("personal_old")?,
                lists_old: r.try_get("lists_old")?,
                reminders_old: r.try_get("reminders_old")?,
                sessions_old: r.try_get("sessions_old")?,
                sessions_last_seen: r.try_get("sessions_last_seen")?,
            })
        })
        .collect()
}
