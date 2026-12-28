//! When this user, as a list's owner, invited someone and when they were gone from it: a record
//! in the personal space per list, person, public key and generation of identity keys, so that
//! nothing from before an identity reset counts (7sJk3b7t). One device of the owner may
//! note someone as gone, while it makes the new key for their leaving, just when another device
//! invites them again. The list's member record can't tell the two apart: someone taken out still
//! holds the key before, and could write themselves back in. Neither they nor the server can
//! write this record. Tests: `reinvite.test.ts` on the shim.

use serde_json::{Value, json};

use crate::hlc::parse_hlc;
use crate::keys::record_ids;
use crate::merge::{Obj, set_fields};
use crate::repo::{Result, fail, fields_of, type_of};
use crate::sharing::UserInfo;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

const TYPE: &str = "inviteTimes";

/// What the record says (0: nothing).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Times {
    invited: f64,
    gone: f64,
}

/// This device's clock, never behind what it saw of others' (ms).
///
/// # Errors
/// A malformed timestamp (never one of its own).
pub(crate) fn clock_ms<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<f64> {
    let at = parse_hlc(&engine.edit_clock()("")).map_err(|e| fail(e.to_string()))?;
    #[expect(clippy::cast_precision_loss, reason = "milliseconds stay below 2^53")]
    let ms = at.wall as f64;
    Ok(ms)
}

async fn place<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
) -> Result<RecordRef> {
    let id_key = engine.id_key().await?;
    let epoch = engine.identity_epoch().await?;
    Ok(RecordRef {
        space_id: engine.personal_space().to_owned(),
        id: record_ids::invite_times(id_key.as_slice(), list_id, user_id, public_key, epoch)?,
        key_id: "master".into(),
    })
}

async fn times<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    r: &RecordRef,
) -> Result<Times> {
    let Some(p) = engine.personal_record(&r.id).await?.and_then(|r| r.payload) else {
        return Ok(Times::default());
    };
    let f = fields_of(&p);
    let number = |name: &str| f.get(name).and_then(Value::as_f64).unwrap_or(0.0);
    if type_of(&p) != TYPE {
        return Ok(Times::default());
    }
    Ok(Times {
        invited: number("invitedAt"),
        gone: number("goneAt"),
    })
}

/// Notes one of the two times, if it's later than the one noted.
async fn note<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    (list_id, user_id, public_key): (&str, &str, &str),
    field: &str,
    at: impl Fn(Times) -> f64,
) -> Result<()> {
    let r = place(engine, list_id, user_id, public_key).await?;
    let known = times(engine, &r).await?;
    let at = at(known);
    let noted = if field == "goneAt" {
        known.gone
    } else {
        known.invited
    };
    if at <= noted {
        return Ok(());
    }
    let epoch = engine.identity_epoch().await?;
    let clock = engine.edit_clock();
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            if let Some(c) = c.filter(|c| type_of(c) == TYPE) {
                let values = [(field.to_owned(), Some(json!(at)))];
                return Ok(set_fields(c, &values, &mut clock)?);
            }
            let mut fields = Obj::new();
            fields.insert("list".into(), json!(list_id));
            fields.insert("user".into(), json!(user_id));
            fields.insert("publicKey".into(), json!(public_key));
            fields.insert(field.to_owned(), json!(at));
            fields.insert("keyEpoch".into(), json!(epoch));
            let mut out = Obj::new();
            out.insert("type".into(), json!(TYPE));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await
}

/// The owner invited someone: later than whatever was noted of their being gone.
///
/// # Errors
/// The engine's.
pub(crate) async fn note_invited_now<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<()> {
    let now = clock_ms(engine)?;
    let who = (list_id, user.id.as_str(), user.public_key.as_str());
    note(engine, who, "invitedAt", |t| now.max(t.gone + 1.0)).await
}

/// Someone was no longer in the list at `at`, a clock from before the server was asked: an
/// invitation from after that isn't undone by it.
///
/// # Errors
/// The engine's.
pub(crate) async fn note_gone_at<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
    at: f64,
) -> Result<()> {
    note(engine, (list_id, user_id, public_key), "goneAt", |_| at).await
}

/// As [`note_gone_at`], for someone the list already said is gone: only if an invitation from
/// before `at` still counts, so that a new key writes nothing for everyone who ever left.
///
/// # Errors
/// The engine's.
pub(crate) async fn end_invitation_at<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
    at: f64,
) -> Result<()> {
    let who = (list_id, user_id, public_key);
    note(engine, who, "goneAt", |t| {
        if t.invited > t.gone { at } else { t.gone }
    })
    .await
}

/// Someone invited is in the list and has its newest key: the invitation has done its job and
/// brings them back no more, however they're taken out later.
///
/// # Errors
/// The engine's.
pub(crate) async fn invitation_done<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<()> {
    let who = (list_id, user.id.as_str(), user.public_key.as_str());
    note(engine, who, "goneAt", |t| t.invited).await
}

/// Someone is out of the list now, whatever invitation is known: the owner took them out, or the
/// server doesn't name them.
///
/// # Errors
/// The engine's.
pub(crate) async fn note_out<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
) -> Result<()> {
    let now = clock_ms(engine)?;
    let who = (list_id, user_id, public_key);
    note(engine, who, "goneAt", |t| now.max(t.invited)).await
}

/// Whether someone was taken out of the list, or left it, at `at` or later, and not invited
/// again after that.
///
/// # Errors
/// The engine's.
pub(crate) async fn out_since<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
    at: f64,
) -> Result<bool> {
    let r = place(engine, list_id, &user.id, &user.public_key).await?;
    let t = times(engine, &r).await?;
    // (An invitation that did its job is noted as gone at its own time: [`invitation_done`].)
    Ok(t.gone >= at && t.gone > t.invited)
}

/// Whether the owner invited someone again after they were gone, with this public key. Only where
/// both are noted: gone in an app from before this record says nothing of when.
///
/// # Errors
/// The engine's.
pub(crate) async fn invited_since<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<bool> {
    let t = times(
        engine,
        &place(engine, list_id, &user.id, &user.public_key).await?,
    )
    .await?;
    Ok(t.gone > 0.0 && t.invited > t.gone)
}
