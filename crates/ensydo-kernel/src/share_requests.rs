//! Port of the TS core's `share-requests.ts` (docs/architecture/sharing.md, "Share requests";
//! yHxA385P): on a server without user discovery, saying yes to someone's request also says yes
//! to the invitation that follows. The inviter becomes a trusted contact with the key the request
//! showed, and an `expected` record lets that person's invitation to that list, sealed by that
//! key, in without a second question ([`crate::account::receive_shares`]). Tests:
//! `share-requests.test.ts` on the shim.

use serde_json::{Value, json};

use crate::account::{IncomingShare, ShareKind};
use crate::keys::{fingerprint, record_ids};
use crate::merge::{Obj, set_fields};
use crate::repo::{Result, fail, fields_of, iso_string, parse_date, str_field, truthy, type_of};
use crate::sharing::{KeyStatus, UserInfo, check_key, peek_key, trust_contact};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `EXPECTED_MS`: a request lasts as long as its pending share on the server (14 days), and a
/// day's slack.
const EXPECTED_MS: f64 = 15.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// `ShareRequest` (protocol.ts): someone invited the user's confirmed address to a list and waits
/// for the user's yes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareRequest {
    /// The request's ID.
    pub id: String,
    /// The list.
    pub space_id: String,
    /// The inviter, with the keys the server gives for them.
    pub from: UserInfo,
    /// When it expires (ISO).
    pub expires_at: String,
    /// `accepted: true`: the user said yes; the invitation comes once the inviter is online.
    pub accepted: bool,
}

/// An answer to a share request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    /// `'accept'`
    Accept,
    /// `'decline'`
    Decline,
}

impl Answer {
    /// As the API takes it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Accept => "accept",
            Self::Decline => "decline",
        }
    }
}

/// `ShareRequestApi`: the server calls for answering share requests.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait ShareRequestApi {
    /// `answerShareRequest(id, answer)`: false when the request is gone (404): answered on
    /// another device, withdrawn or expired.
    ///
    /// # Errors
    /// What the call threw.
    async fn answer_share_request(&self, id: &str, answer: Answer) -> Result<bool>;
}

/// The `expected` record's place in the user's space.
async fn expected_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    from: &str,
) -> Result<RecordRef> {
    Ok(RecordRef {
        space_id: engine.personal_space().to_owned(),
        id: record_ids::expected(engine.id_key().await?.as_slice(), list_id, from)?,
        key_id: "master".into(),
    })
}

/// `acceptShareRequest(api, engine, request, now, trusted)`: notes the inviter's key (first seen,
/// or a changed one with `trusted`, the security code of the keys the user was warned about) and
/// the list to join once their invitation comes, then tells the server. False when the request
/// was gone (the note is used up then).
///
/// # Errors
/// A changed key without its code (nothing is noted or answered), the engine's and the API's.
pub async fn accept_share_request<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl ShareRequestApi,
    engine: &SyncEngine<St, T, Sh>,
    request: &ShareRequest,
    now: f64,
    trusted: Option<&str>,
) -> Result<bool> {
    let from = &request.from;
    if peek_key(engine, from).await?.status == KeyStatus::Changed
        && trusted != Some(fingerprint(&from.public_key, from.kem_public_key.as_deref())?.as_str())
    {
        return Err(fail("Their key changed since last time"));
    }
    // A known key keeps its mark: security codes compared stay compared.
    if check_key(engine, &request.from).await?.status != KeyStatus::Known {
        trust_contact(engine, &request.from, false).await?;
    }
    let r = expected_ref(engine, &request.space_id, &request.from.id).await?;
    let clock = engine.edit_clock();
    let at = iso_string(now)?;
    let values: Vec<(String, Option<Value>)> = vec![
        ("list".into(), Some(json!(request.space_id))),
        ("from".into(), Some(json!(request.from.id))),
        ("publicKey".into(), Some(json!(request.from.public_key))),
        ("at".into(), Some(json!(at))),
        ("done".into(), Some(json!(false))),
        // Not None: the user's other devices would merge the last yes's invitation back in.
        ("share".into(), Some(json!(""))),
    ];
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            if let Some(c) = c.filter(|c| type_of(c) == "expected") {
                return Ok(set_fields(c, &values, &mut clock)?);
            }
            let mut fields = Obj::new();
            fields.insert("list".into(), json!(request.space_id));
            fields.insert("from".into(), json!(request.from.id));
            fields.insert("publicKey".into(), json!(request.from.public_key));
            fields.insert("at".into(), json!(at));
            let mut out = Obj::new();
            out.insert("type".into(), json!("expected"));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await?;
    // On the server before the answer: the user's other devices may see the invitation first.
    engine.sync().await?;
    if api
        .answer_share_request(&request.id, Answer::Accept)
        .await?
    {
        return Ok(true);
    }
    // Gone (withdrawn, expired, answered elsewhere): nothing to join without asking.
    expected_done(engine, &request.space_id, &request.from.id).await?;
    Ok(false)
}

/// `declineShareRequest(api, request)`: the inviter sees no difference to nobody having the
/// address.
///
/// # Errors
/// The API's.
pub async fn decline_share_request(
    api: &impl ShareRequestApi,
    request: &ShareRequest,
) -> Result<bool> {
    api.answer_share_request(&request.id, Answer::Decline).await
}

/// `expectedInvite(engine, share, now)`: whether the user said yes to this invitation already:
/// it comes from whom they accepted a request of, for that list, sealed by the key that request
/// showed, lately, and neither taken yet nor meant for another invitation ([`expected_for`]).
///
/// # Errors
/// The engine's.
pub async fn expected_invite<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
    now: i64,
) -> Result<bool> {
    if share.kind != ShareKind::Invite {
        return Ok(false);
    }
    let r = expected_ref(engine, &share.space_id, &share.from.id).await?;
    let Some(p) = engine.personal_record(&r.id).await?.and_then(|r| r.payload) else {
        return Ok(false);
    };
    if type_of(&p) != "expected" {
        return Ok(false);
    }
    let f = fields_of(&p);
    #[expect(
        clippy::cast_precision_loss,
        reason = "times in ms stay below 2^53, as in JS"
    )]
    let age = now as f64 - parse_date(str_field(f, "at").unwrap_or(""));
    Ok(str_field(f, "list") == Some(share.space_id.as_str())
        && str_field(f, "from") == Some(share.from.id.as_str())
        && str_field(f, "publicKey") == Some(share.from.public_key.as_str())
        && !truthy(f.get("done"))
        && str_field(f, "share").is_none_or(|id| id.is_empty() || id == share.id)
        && age < EXPECTED_MS)
}

/// The yes goes to this one invitation, noted before joining it: joining may end anywhere (the app
/// closed, the answer lost), and then only the same invitation, still waiting on the server, is
/// joined without asking the next time. The server gives each invitation an ID of its own.
///
/// # Errors
/// The engine's.
pub(crate) async fn expected_for<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    from: &str,
    share: &str,
) -> Result<()> {
    note_expected(engine, list_id, from, ("share", json!(share))).await
}

/// `expectedDone(engine, listId, from)`: the expected invitation came and was joined: the note is
/// used up.
///
/// # Errors
/// The engine's.
pub async fn expected_done<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    from: &str,
) -> Result<()> {
    note_expected(engine, list_id, from, ("done", Value::Bool(true))).await
}

/// [`expected_done`] once the server has the user in: they joined, whatever becomes of the note.
/// One that couldn't be written stays with the invitation just taken, so it joins no other.
pub(crate) async fn expected_joined<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    from: &str,
) {
    if let Err(err) = expected_done(engine, list_id, from).await {
        engine.shell.warn(&format!(
            "using up the yes to a share request failed: {err}"
        ));
    }
}

/// Sets a field of a note that isn't used up.
async fn note_expected<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    from: &str,
    (field, value): (&str, Value),
) -> Result<()> {
    let r = expected_ref(engine, list_id, from).await?;
    let Some(cur) = engine.personal_record(&r.id).await?.and_then(|r| r.payload) else {
        return Ok(());
    };
    if type_of(&cur) != "expected" || truthy(fields_of(&cur).get("done")) {
        return Ok(());
    }
    let clock = engine.edit_clock();
    let change = [(field.to_owned(), Some(value))];
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            match c {
                Some(c) if type_of(c) == "expected" => Ok(set_fields(c, &change, &mut clock)?),
                Some(c) => Ok(c.clone()),
                None => Err(fail("The expected record is gone")),
            }
        })
        .await
}
