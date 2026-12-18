//! In-app feedback (migration 043, routes/feedback.rs).
//! Threads people start from the app's Send feedback, and the team's replies. Anyone may send,
//! signed in or not: the sender's device keeps a random reply key, the server its SHA-256, and
//! only that key reads the thread's replies. Only admins and the agents they allow read the
//! inbox; agents only draft, an admin sends.
//!
//! What people write (text, error, screenshot, device info) and the reply drafts are stored
//! sealed with the data key (054: `*_enc`), under `feedback.<field>:<id>`; this code never names
//! the plain columns of 043.

use deadpool_postgres::GenericClient;
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::User;
use crate::data_key::DataKey;
use crate::db::iso;
use crate::error::ApiError;

/// A thread goes this long after its last message (the sheet's privacy line says 180 days):
/// `FEEDBACK_KEEP_DAYS`.
pub const FEEDBACK_KEEP_DAYS: i32 = 180;
/// The inbox's preview of the sender's latest message, in characters (code points).
const PREVIEW_CHARS: usize = 200;

/// The SHA-256 of a reply key: `feedbackKeyHash`.
#[must_use]
pub fn key_hash(key: &str) -> Vec<u8> {
    Sha256::digest(key.as_bytes()).to_vec()
}

/// A picture someone attached.
#[derive(Debug, Clone)]
pub struct Screenshot {
    /// Its media type (`image/png`, `image/jpeg`, `image/webp`).
    pub media_type: String,
    /// Its bytes.
    pub data: Vec<u8>,
}

/// One message from the sender or the team: `FeedbackMessageIn`.
#[derive(Debug, Clone, Default)]
pub struct MessageIn {
    /// The text.
    pub text: String,
    /// The error a banner's "Tell us" attached.
    pub error: Option<String>,
    /// A screenshot.
    pub screenshot: Option<Screenshot>,
}

/// What "Include device info" sends, in `FeedbackDeviceSchema`'s order (it's stored as its
/// JSON, as `JSON.stringify` writes valibot's output).
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Device {
    /// The app's version.
    pub version: String,
    /// The platform.
    pub platform: String,
    /// The device's name (`v.optional`: left out, never null).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::routes::schema::present"
    )]
    pub device: Option<String>,
    /// The app's language.
    pub language: String,
    /// The last client errors, redacted on the device.
    pub errors: Vec<String>,
}

/// Who may read Admin › Feedback: `FeedbackAccess`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// An admin, signed in themselves: reads, drafts and sends.
    Admin,
    /// An agent its admin allowed: reads and drafts.
    Drafts,
}

/// `feedbackAccess`: an admin, or an agent of one that was allowed (paired or with an agent key);
/// never a person's API key's session.
///
/// # Errors
/// The database fails.
pub async fn access(
    db: &impl GenericClient,
    user: &User,
    api_key: Option<Uuid>,
) -> Result<Option<Access>, ApiError> {
    if api_key.is_some() && user.agent_of.is_none() {
        return Ok(None);
    }
    if user.admin && user.agent_of.is_none() {
        return Ok(Some(Access::Admin));
    }
    if user.agent_of.is_none() {
        return Ok(None);
    }
    let row = db
        .query_opt(
            "select 1 from users a join users o on o.id = a.owner_id
             where a.id = $1 and a.feedback_drafts and o.role = 'admin' and o.blocked_at is null",
            &[&user.id],
        )
        .await?;
    Ok(row.map(|_| Access::Drafts))
}

/// Threads without a message for [`FEEDBACK_KEEP_DAYS`], gone with their messages:
/// `purgeFeedback`.
///
/// # Errors
/// The database fails.
pub async fn purge(db: &impl GenericClient) -> Result<(), ApiError> {
    db.execute(
        "delete from feedback_threads
         where last_message_at < now() - $1::int * interval '1 day'",
        &[&FEEDBACK_KEEP_DAYS],
    )
    .await?;
    Ok(())
}

fn context(field: &str, id: &Uuid) -> String {
    format!("feedback.{field}:{id}")
}

/// `sealFeedbackText`: None stays None.
fn seal_text(
    key: &DataKey,
    field: &str,
    id: &Uuid,
    text: Option<&str>,
) -> Result<Option<Vec<u8>>, ApiError> {
    text.map(|t| key.seal(&context(field, id), t.as_bytes()))
        .transpose()
        .map_err(ApiError::from)
}

/// `openFeedbackText`: None stays None.
fn open_text(
    key: &DataKey,
    field: &str,
    id: &Uuid,
    sealed: Option<&[u8]>,
) -> Result<Option<String>, ApiError> {
    sealed
        .map(|s| key.open_text(&context(field, id), s))
        .transpose()
        .map_err(ApiError::from)
}

/// A message's text from its sealed column ('' while a row from an older release waits for the
/// seal): `bodyOf`.
fn body_of(key: &DataKey, id: &Uuid, sealed: Option<&[u8]>) -> Result<String, ApiError> {
    Ok(open_text(key, "body", id, sealed)?.unwrap_or_default())
}

/// `insertMessage`: one message of a thread, once (`on conflict (id) do nothing`). Whether it's
/// new.
async fn insert_message(
    db: &impl GenericClient,
    key: &DataKey,
    thread: &Uuid,
    msg: &MessageIn,
    id: Option<Uuid>,
    team: bool,
    by: Option<Uuid>,
) -> Result<bool, ApiError> {
    let id = id.unwrap_or_else(random_uuid);
    let body = seal_text(key, "body", &id, Some(&msg.text))?;
    let error = seal_text(key, "error", &id, msg.error.as_deref())?;
    let shot = msg
        .screenshot
        .as_ref()
        .map(|s| key.seal(&context("screenshot", &id), &s.data))
        .transpose()?;
    let shot_type = msg.screenshot.as_ref().map(|s| s.media_type.as_str());
    let rows = db
        .query(
            "insert into feedback_messages
               (id, thread_id, team, body_enc, error_enc, screenshot_enc, screenshot_type, sent_by)
             values ($1, $2, $3, $4, $5, $6, $7, $8)
             on conflict (id) do nothing
             returning id",
            &[&id, thread, &team, &body, &error, &shot, &shot_type, &by],
        )
        .await?;
    Ok(!rows.is_empty())
}

/// A version 4 UUID from the OS's randomness: `randomUUID()`.
pub(crate) fn random_uuid() -> Uuid {
    uuid::Builder::from_random_bytes(crate::random::bytes()).into_uuid()
}

/// A new thread: `createFeedback`'s `thread`.
#[derive(Debug, Clone)]
pub struct NewThread {
    /// Made on the device.
    pub id: Uuid,
    /// The reply key's SHA-256.
    pub key_hash: Vec<u8>,
    /// The sender's account, when a person sent it signed in.
    pub user_id: Option<Uuid>,
    /// An address typed in for a reply by email (no account here).
    pub email: Option<String>,
    /// The app's language.
    pub locale: String,
    /// `local` or `synced`.
    pub mode: String,
    /// Device info, when included.
    pub device: Option<Device>,
}

/// What [`create`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Created {
    /// A new thread.
    New,
    /// The same thread sent again (the outbox tried twice): nothing new.
    Again,
    /// The id belongs to another key.
    Taken,
}

/// A new thread with its first message: `createFeedback`.
///
/// # Errors
/// The database fails.
pub async fn create(
    db: &mut deadpool_postgres::Object,
    key: &DataKey,
    thread: &NewThread,
    msg: &MessageIn,
) -> Result<Created, ApiError> {
    let tx = db.transaction().await?;
    let email = thread
        .email
        .as_deref()
        .map(|e| key.seal_email(e))
        .transpose()?;
    let device = thread
        .device
        .as_ref()
        .map(|d| serde_json::to_string(d).map_err(|e| ApiError::Internal(e.to_string())))
        .transpose()?;
    let device = seal_text(key, "device", &thread.id, device.as_deref())?;
    let made = tx
        .query(
            "insert into feedback_threads (id, key_hash, user_id, email_enc, locale, mode, device_enc)
             values ($1, $2, $3, $4, $5, $6, $7)
             on conflict (id) do nothing
             returning id",
            &[
                &thread.id,
                &thread.key_hash,
                &thread.user_id,
                &email,
                &thread.locale,
                &thread.mode,
                &device,
            ],
        )
        .await?;
    if made.is_empty() {
        let had = tx
            .query_opt(
                "select key_hash from feedback_threads where id = $1",
                &[&thread.id],
            )
            .await?;
        let had: Option<Vec<u8>> = had.map(|r| r.try_get("key_hash")).transpose()?;
        tx.commit().await?;
        return Ok(if had.as_deref() == Some(thread.key_hash.as_slice()) {
            Created::Again
        } else {
            Created::Taken
        });
    }
    insert_message(&tx, key, &thread.id, msg, None, false, None).await?;
    tx.commit().await?;
    Ok(Created::New)
}

/// The sender answers in their thread: it waits for us again (a closed or fixed one opens
/// again). False if the thread isn't theirs (or is gone): `answerFeedback`.
///
/// # Errors
/// The database fails.
pub async fn answer(
    db: &mut deadpool_postgres::Object,
    key: &DataKey,
    thread: &Uuid,
    key_hash: &[u8],
    message_id: Uuid,
    msg: &MessageIn,
) -> Result<bool, ApiError> {
    let tx = db.transaction().await?;
    let found = tx
        .query_opt(
            "select 1 from feedback_threads where id = $1 and key_hash = $2 for update",
            &[thread, &key_hash],
        )
        .await?;
    if found.is_none() {
        tx.commit().await?;
        return Ok(false);
    }
    if insert_message(&tx, key, thread, msg, Some(message_id), false, None).await? {
        tx.execute(
            "update feedback_threads set status = 'open', last_message_at = now() where id = $1",
            &[thread],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(true)
}

/// The sender's threads (by their key), as they see them: `feedbackFor`.
///
/// # Errors
/// The database fails, or a sealed column doesn't open.
pub async fn threads_for(
    db: &impl GenericClient,
    key: &DataKey,
    key_hash: &[u8],
) -> Result<Vec<Value>, ApiError> {
    let threads = db
        .query(
            &format!(
                "select id, status, fixed_in, {} as created_at from feedback_threads
                 where key_hash = $1 order by feedback_threads.created_at desc",
                iso("created_at")
            ),
            &[&key_hash],
        )
        .await?;
    if threads.is_empty() {
        return Ok(Vec::new());
    }
    let ids = threads
        .iter()
        .map(|t| t.try_get::<_, Uuid>("id"))
        .collect::<Result<Vec<_>, _>>()?;
    let messages = db
        .query(
            &format!(
                "select id, thread_id, team, body_enc, {} as at,
                   screenshot_enc is not null as screenshot, error_enc is not null as error
                 from feedback_messages where thread_id = any($1)
                 order by created_at, id",
                iso("created_at")
            ),
            &[&ids],
        )
        .await?;
    let mut out = Vec::with_capacity(threads.len());
    for t in &threads {
        let id: Uuid = t.try_get("id")?;
        let status: String = t.try_get("status")?;
        let fixed_in: Option<String> = t.try_get("fixed_in")?;
        let mut mine = Vec::new();
        let mut answered = false;
        for m in &messages {
            if m.try_get::<_, Uuid>("thread_id")? != id {
                continue;
            }
            let mid: Uuid = m.try_get("id")?;
            let team: bool = m.try_get("team")?;
            answered |= team;
            let body: Option<Vec<u8>> = m.try_get("body_enc")?;
            mine.push(json!({
                "id": mid.to_string(),
                "team": team,
                "text": body_of(key, &mid, body.as_deref())?,
                "at": m.try_get::<_, String>("at")?,
                "screenshot": m.try_get::<_, bool>("screenshot")?,
                "error": m.try_get::<_, bool>("error")?,
            }));
        }
        let fixed = status == "fixed";
        // Closed shows as what the sender last saw happen.
        let shown = if fixed {
            "fixed"
        } else if answered {
            "replied"
        } else {
            "sent"
        };
        out.push(json!({
            "id": id.to_string(),
            "status": shown,
            "fixedIn": if fixed { fixed_in } else { None },
            "createdAt": t.try_get::<_, String>("created_at")?,
            "messages": mine,
        }));
    }
    Ok(out)
}

/// `inboxStatus`: an open thread is `new` until the team answered, then `waiting`.
fn inbox_status(status: &str, answered: bool) -> String {
    match status {
        "open" if answered => "waiting".into(),
        "open" => "new".into(),
        other => other.into(),
    }
}

/// Admin › Feedback: every thread, newest message first: `feedbackInbox`.
///
/// # Errors
/// The database fails, or a sealed column doesn't open.
pub async fn inbox(db: &impl GenericClient, key: &DataKey) -> Result<Vec<Value>, ApiError> {
    let rows = db
        .query(
            &format!(
                "select t.id, t.status, t.fixed_in, t.locale, t.mode, {} as created_at,
                   {} as last_message_at, t.draft_enc is not null as draft,
                   exists (select 1 from feedback_messages m where m.thread_id = t.id and m.team)
                     as answered,
                   latest.id as latest_id, latest.body_enc as latest_body
                 from feedback_threads t
                 left join lateral (select m.id, m.body_enc from feedback_messages m
                     where m.thread_id = t.id and not m.team
                     order by m.created_at desc, m.id desc limit 1) latest on true
                 order by t.last_message_at desc",
                iso("t.created_at"),
                iso("t.last_message_at")
            ),
            &[],
        )
        .await?;
    rows.iter()
        .map(|r| {
            let latest: Option<Uuid> = r.try_get("latest_id")?;
            let preview = match latest {
                Some(id) => {
                    let body: Option<Vec<u8>> = r.try_get("latest_body")?;
                    body_of(key, &id, body.as_deref())?
                        .chars()
                        .take(PREVIEW_CHARS)
                        .collect()
                }
                None => String::new(),
            };
            Ok(json!({
                "id": r.try_get::<_, Uuid>("id")?.to_string(),
                "status": inbox_status(&r.try_get::<_, String>("status")?, r.try_get("answered")?),
                "fixedIn": r.try_get::<_, Option<String>>("fixed_in")?,
                "locale": r.try_get::<_, String>("locale")?,
                "mode": r.try_get::<_, String>("mode")?,
                "createdAt": r.try_get::<_, String>("created_at")?,
                "lastMessageAt": r.try_get::<_, String>("last_message_at")?,
                "preview": preview,
                "draft": r.try_get::<_, bool>("draft")?,
            }))
        })
        .collect()
}

/// How many threads are new (never answered, open): the dot on Admin › Feedback,
/// `newFeedbackCount`.
///
/// # Errors
/// The database fails.
pub async fn new_count(db: &impl GenericClient) -> Result<i32, ApiError> {
    Ok(db
        .query_one(
            "select count(*)::int as n from feedback_threads t
             where t.status = 'open'
               and not exists (select 1 from feedback_messages m where m.thread_id = t.id and m.team)",
            &[],
        )
        .await?
        .try_get("n")?)
}

/// One thread for the inbox; None if it's gone: `feedbackThread`.
///
/// # Errors
/// The database fails, or a sealed column doesn't open.
pub async fn thread(
    db: &impl GenericClient,
    key: &DataKey,
    id: &Uuid,
) -> Result<Option<Value>, ApiError> {
    let Some(t) = db
        .query_opt(
            &format!(
                "select t.id, t.status, t.fixed_in, t.locale, t.mode, t.device_enc,
                   {} as created_at, {} as last_message_at, t.email_enc as typed,
                   u.email_enc as account, t.draft_enc, t.draft_by,
                   {} as draft_at
                 from feedback_threads t left join users u on u.id = t.user_id
                 where t.id = $1",
                iso("t.created_at"),
                iso("t.last_message_at"),
                iso("coalesce(t.draft_at, t.last_message_at)")
            ),
            &[id],
        )
        .await?
    else {
        return Ok(None);
    };
    let messages = db
        .query(
            &format!(
                "select id, team, body_enc, {} as at, error_enc,
                   screenshot_enc is not null as screenshot
                 from feedback_messages where thread_id = $1 order by created_at, id",
                iso("created_at")
            ),
            &[id],
        )
        .await?;
    let mut answered = false;
    let mut list = Vec::with_capacity(messages.len());
    for m in &messages {
        let mid: Uuid = m.try_get("id")?;
        let team: bool = m.try_get("team")?;
        answered |= team;
        let body: Option<Vec<u8>> = m.try_get("body_enc")?;
        let error: Option<Vec<u8>> = m.try_get("error_enc")?;
        list.push(json!({
            "id": mid.to_string(),
            "team": team,
            "text": body_of(key, &mid, body.as_deref())?,
            "at": m.try_get::<_, String>("at")?,
            "error": open_text(key, "error", &mid, error.as_deref())?,
            "screenshot": m.try_get::<_, bool>("screenshot")?,
        }));
    }
    let device_enc: Option<Vec<u8>> = t.try_get("device_enc")?;
    let device = open_text(key, "device", id, device_enc.as_deref())?
        .map(|d| serde_json::from_slice::<Value>(&crate::http::lenient_json(d.as_bytes())))
        .transpose()
        .map_err(|e| ApiError::Internal(format!("feedback device: {e}")))?;
    let draft_enc: Option<Vec<u8>> = t.try_get("draft_enc")?;
    let draft = match open_text(key, "draft", id, draft_enc.as_deref())? {
        Some(text) => json!({
            "text": text,
            "by": t.try_get::<_, Option<Uuid>>("draft_by")?.map(|u| u.to_string()),
            "at": t.try_get::<_, String>("draft_at")?,
        }),
        None => Value::Null,
    };
    let account: Option<Vec<u8>> = t.try_get("account")?;
    let typed: Option<Vec<u8>> = t.try_get("typed")?;
    let email = match (account, typed) {
        (Some(sealed), _) => json!({ "address": key.open_email(&sealed)?, "account": true }),
        (None, Some(sealed)) => json!({ "address": key.open_email(&sealed)?, "account": false }),
        (None, None) => Value::Null,
    };
    Ok(Some(json!({
        "id": id.to_string(),
        "status": inbox_status(&t.try_get::<_, String>("status")?, answered),
        "fixedIn": t.try_get::<_, Option<String>>("fixed_in")?,
        "locale": t.try_get::<_, String>("locale")?,
        "mode": t.try_get::<_, String>("mode")?,
        "createdAt": t.try_get::<_, String>("created_at")?,
        "lastMessageAt": t.try_get::<_, String>("last_message_at")?,
        "email": email,
        "device": device,
        "messages": list,
        "draft": draft,
    })))
}

/// A message's screenshot: `feedbackScreenshot`.
///
/// # Errors
/// The database fails, or the sealed column doesn't open.
pub async fn screenshot(
    db: &impl GenericClient,
    key: &DataKey,
    thread: &Uuid,
    message: &Uuid,
) -> Result<Option<Screenshot>, ApiError> {
    let row = db
        .query_opt(
            "select screenshot_enc, screenshot_type from feedback_messages
             where id = $1 and thread_id = $2",
            &[message, thread],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let sealed: Option<Vec<u8>> = row.try_get("screenshot_enc")?;
    let media_type: Option<String> = row.try_get("screenshot_type")?;
    match (sealed, media_type) {
        (Some(sealed), Some(media_type)) if !media_type.is_empty() => Ok(Some(Screenshot {
            media_type,
            data: key.open(&context("screenshot", message), &sealed)?,
        })),
        _ => Ok(None),
    }
}

/// An agent's (or an admin's) reply draft; None throws it away. False if the thread is gone:
/// `setFeedbackDraft`.
///
/// # Errors
/// The database fails.
pub async fn set_draft(
    db: &impl GenericClient,
    key: &DataKey,
    id: &Uuid,
    text: Option<&str>,
    by: &Uuid,
) -> Result<bool, ApiError> {
    let sealed = seal_text(key, "draft", id, text)?;
    let by = text.map(|_| *by);
    let rows = db
        .query(
            "update feedback_threads
             set draft_enc = $2, draft_by = $3,
               draft_at = case when $3::uuid is null then null else now() end
             where id = $1 returning id",
            &[id, &sealed, &by],
        )
        .await?;
    Ok(!rows.is_empty())
}

/// Where an admin's reply can be emailed to.
#[derive(Debug, Clone)]
pub struct ReplyTo {
    /// The account's address, or the one typed in.
    pub email: Option<String>,
    /// The thread's language.
    pub locale: String,
}

/// An admin's reply, as "Ensydo team": the draft goes, a fixed thread stays fixed. None if the
/// thread is gone: `replyFeedback`.
///
/// # Errors
/// The database fails.
pub async fn reply(
    db: &mut deadpool_postgres::Object,
    key: &DataKey,
    id: &Uuid,
    text: &str,
    by: &Uuid,
) -> Result<Option<ReplyTo>, ApiError> {
    let tx = db.transaction().await?;
    let row = tx
        .query_opt(
            "select coalesce(u.email_enc, t.email_enc) as email_enc, t.locale
             from feedback_threads t left join users u on u.id = t.user_id
             where t.id = $1 for update of t",
            &[id],
        )
        .await?;
    let Some(row) = row else {
        tx.commit().await?;
        return Ok(None);
    };
    let msg = MessageIn {
        text: text.to_owned(),
        ..MessageIn::default()
    };
    insert_message(&tx, key, id, &msg, None, true, Some(*by)).await?;
    tx.execute(
        "update feedback_threads
         set status = case when status = 'fixed' then 'fixed' else 'replied' end,
           last_message_at = now(), draft_enc = null, draft_by = null, draft_at = null
         where id = $1",
        &[id],
    )
    .await?;
    tx.commit().await?;
    let sealed: Option<Vec<u8>> = row.try_get("email_enc")?;
    Ok(Some(ReplyTo {
        email: sealed.map(|s| key.open_email(&s)).transpose()?,
        locale: row.try_get("locale")?,
    }))
}

/// Mark fixed in a version, close, or open again. False if the thread is gone:
/// `setFeedbackStatus`.
///
/// # Errors
/// The database fails.
pub async fn set_status(
    db: &impl GenericClient,
    id: &Uuid,
    status: &str,
    version: Option<&str>,
) -> Result<bool, ApiError> {
    let fixed = status == "fixed";
    let rows = db
        .query(
            "update feedback_threads
             set status = $2, fixed_in = case when $3 then $4 else fixed_in end
             where id = $1 returning id",
            &[id, &status, &fixed, &version],
        )
        .await?;
    Ok(!rows.is_empty())
}

/// An admin a new thread's notice goes to.
#[derive(Debug, Clone)]
pub struct Admin {
    /// Their address.
    pub email: String,
    /// Their language.
    pub locale: String,
}

/// Where a new thread's notice goes: the admins with an address, in their language:
/// `feedbackAdmins`.
///
/// # Errors
/// The database fails.
pub async fn admins(db: &impl GenericClient, key: &DataKey) -> Result<Vec<Admin>, ApiError> {
    let rows = db
        .query(
            "select email_enc, locale from users
             where role = 'admin' and owner_id is null and blocked_at is null
               and email_enc is not null",
            &[],
        )
        .await?;
    rows.iter()
        .map(|r| {
            let sealed: Vec<u8> = r.try_get("email_enc")?;
            Ok(Admin {
                email: key.open_email(&sealed)?,
                locale: r.try_get("locale")?,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_as_the_inbox_shows_them() {
        assert_eq!(inbox_status("open", false), "new");
        assert_eq!(inbox_status("open", true), "waiting");
        assert_eq!(inbox_status("replied", true), "replied");
        assert_eq!(inbox_status("fixed", false), "fixed");
    }

    #[test]
    fn devices_serialize_in_the_schemas_order() {
        let device = Device {
            version: "1.2".into(),
            platform: "web".into(),
            device: None,
            language: "en".into(),
            errors: vec!["e".into()],
        };
        assert_eq!(
            serde_json::to_string(&device).unwrap(),
            r#"{"version":"1.2","platform":"web","language":"en","errors":["e"]}"#
        );
    }

    #[test]
    fn key_hashes_are_sha256() {
        assert_eq!(
            hex(&key_hash("abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}
