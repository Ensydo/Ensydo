//! Sharing lists (identity, finding people, invitations,
//! members and roles, handing a list on, pending shares and share requests). The work is in
//! [`lists`] (sharing.ts) and [`pending`] (pending-shares.ts); devices hear of changes through
//! [`super::changes`].

pub(super) mod groups;
mod lists;
mod pending;
pub(super) mod view_links;

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use opentelemetry::context::FutureExt as _;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::changes::notify;
use super::checks::{self, path_id, present};
use super::links;
use super::schema;
use crate::auth::User;
use crate::config::discovery_on;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, DEFAULT_BODY_LIMIT, JsonBody, no_content};
use crate::limits::SharedLimiter;
use crate::mail::sharing::{
    InviteWhat, JoinWhat, send_invitation, send_share_join, send_share_notice,
};
use crate::push::invitations;
use crate::push::wake::Changed;
use lists::ShareRequest;
use pending::{Account, Target, Via};

/// core's `SYNC_PROTOCOL` (`ensydo_types`'), as the number a JSON body carries
pub const SYNC_PROTOCOL: f64 = ensydo_types::protocol::SYNC_PROTOCOL as f64;
/// core's `MAX_SHARE_SEALED`: the longest sealed share (base64).
pub const MAX_SHARE_SEALED: usize = 32 * 1024;
/// The body limit of `POST /spaces/:id/shares`: `MAX_SHARE_SEALED + 1024`.
pub const SHARE_BODY_LIMIT: usize = MAX_SHARE_SEALED + 1024;

const HOUR_MS: i64 = 60 * 60_000;
/// quotas.ts `DAY_MS`
const DAY_MS: i64 = 24 * HOUR_MS;

/// The sharing routes' rate limits, by name and number (`DEFAULT_LIMITS`).
struct Limits {
    /// Invitation emails per invitee, from anyone.
    invite_mails: SharedLimiter,
    /// Looking users up by email, per user.
    lookups: SharedLimiter,
    /// Invitations per inviter and day.
    invites: SharedLimiter,
    /// Profile shares per sender and day.
    profile_shares: SharedLimiter,
    /// Invitations for people without an account per inviter and day.
    pending_invites: SharedLimiter,
    /// Notices of an invitation per invitee and hour, from anyone (as the emails).
    invite_notices: SharedLimiter,
    /// The same per day: a handful of accounts can't ring someone's browser all day long.
    invite_notices_day: SharedLimiter,
    /// Of those per inviter, so nobody uses up the others'.
    invite_notices_from: SharedLimiter,
}

impl Limits {
    fn of(state: &AppRef) -> Self {
        let c = || state.counter.clone();
        Self {
            invite_mails: SharedLimiter::new(c(), "invite-mail", 5, HOUR_MS),
            lookups: SharedLimiter::new(c(), "user-lookup", 60, HOUR_MS),
            invites: SharedLimiter::new(c(), "share-invite", 100, DAY_MS),
            profile_shares: SharedLimiter::new(c(), "share-profile", 1000, DAY_MS),
            pending_invites: SharedLimiter::new(c(), "pending-invite", 10, DAY_MS),
            invite_notices: SharedLimiter::new(c(), "invite-notice", 5, HOUR_MS),
            invite_notices_day: SharedLimiter::new(c(), "invite-notice-day", 10, DAY_MS),
            invite_notices_from: SharedLimiter::new(c(), "invite-notice-from", 3, DAY_MS),
        }
    }
}

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

/// invitations.ts `joinLink`: `/join#token=…` on the app.
fn join_link(app_url: &url::Url, token: &str) -> String {
    let mut link = app_url.join("/join").unwrap_or_else(|_| app_url.clone());
    link.set_fragment(Some(&format!("token={token}")));
    link.to_string()
}

/// `mustConfirm`: whether `from` may not invite `to` (`None`: anyone, a pending share) yet: an
/// account whose email isn't confirmed (BePAS4kb). Agents and accounts without an email have none
/// to show; the user's own agents can always be added.
async fn must_confirm(state: &AppRef, from: &User, to: Option<Uuid>) -> Result<bool, ApiError> {
    if from.email.is_none() || from.agent_of.is_some() {
        return Ok(false);
    }
    let db = state.pool.get().await?;
    let row = db
        .query_opt(
            "select not u.email_verified
               and not exists (select 1 from users a where a.id = $2 and a.owner_id = u.id)
               as refused
             from users u where u.id = $1",
            &[&from.id, &to],
        )
        .await?;
    Ok(row
        .map(|r| r.try_get::<_, bool>("refused"))
        .transpose()?
        .unwrap_or(false))
}

/// `mailInvitation`: emails the invitee, if the instance has SMTP and they have an address. Run
/// in the background; failures are logged without the address.
async fn mail_invitation(
    state: AppRef,
    from: User,
    to: Uuid,
    viewer: bool,
) -> Result<(), ApiError> {
    let (Some(mail), Some(from_email)) = (&state.mail, &from.email) else {
        return Ok(());
    };
    if !Limits::of(&state)
        .invite_mails
        .take(&to.to_string(), 1)
        .await?
    {
        return Ok(());
    }
    let db = state.pool.get().await?;
    let Some(row) = db
        .query_opt(
            "select email_enc as email, locale from users where id = $1",
            &[&to],
        )
        .await?
    else {
        return Ok(());
    };
    // The mail server may take its time.
    drop(db);
    let sealed: Option<Vec<u8>> = row.try_get("email")?;
    let locale: String = row.try_get("locale")?;
    let Some(email) = lists::open_email(&state.data_key, sealed.as_deref())? else {
        return Ok(());
    };
    // (6p0xZrPZ) A viewer is invited to watch (a routine), not to a list to work in.
    let what = if viewer {
        InviteWhat::Watch
    } else {
        InviteWhat::List
    };
    send_invitation(
        mail,
        &state.config.app_url,
        &email,
        from_email,
        &locale,
        what,
    )
    .await
    .map_err(|e| ApiError::Internal(e.to_string()))
}

/// `mailPending`: the email a pending share sends, by what the address has: a sign-up link
/// (nobody, open sign-up), a notice without a link (an unconfirmed account), the plain
/// invitation (a confirmed account without a key yet, or any without user discovery).
async fn mail_pending(
    state: AppRef,
    from: User,
    email: String,
    via: Via,
    token: Option<String>,
    locale: String,
    group: bool,
) -> Result<(), ApiError> {
    let (Some(mail), Some(from_email)) = (&state.mail, &from.email) else {
        return Ok(());
    };
    let discovery = discovery_on(&state.config);
    let account = {
        let db = state.pool.get().await?;
        pending::account_state(&**db, &state.data_key, &email).await?
    };
    let skip = match &account {
        Account::Some { kind, .. } => *kind == "ready" && discovery,
        Account::None => via != Via::Email || token.is_none(),
    };
    if skip {
        return Ok(());
    }
    let counted = match &account {
        Account::None => email.clone(),
        Account::Some { id, .. } => id.to_string(),
    };
    if !Limits::of(&state).invite_mails.take(&counted, 1).await? {
        return Ok(());
    }
    let app_url = &state.config.app_url;
    let join = if group {
        JoinWhat::Group
    } else {
        JoinWhat::List
    };
    let sent = match account {
        Account::None => {
            let link = join_link(app_url, token.as_deref().unwrap_or_default());
            send_share_join(mail, app_url, &email, from_email, &link, &locale, join).await
        }
        Account::Some {
            kind: "no_key" | "ready",
            locale,
            email,
            ..
        } => {
            let what = if group {
                InviteWhat::Group
            } else {
                InviteWhat::List
            };
            send_invitation(mail, app_url, &email, from_email, &locale, what).await
        }
        // No confirmation link: it would confirm the address for whoever signed up with it.
        Account::Some { locale, email, .. } => {
            send_share_notice(mail, app_url, &email, from_email, &locale, join).await
        }
    };
    sent.map_err(|e| ApiError::Internal(e.to_string()))
}

/// Runs a mail in the background, as the TS routes' unawaited `void mail…().catch(…)`. Not the
/// address in the log: it's personal data.
fn in_background(
    what: &'static str,
    job: impl Future<Output = Result<(), ApiError>> + Send + 'static,
) {
    tokio::spawn(async move {
        if let Err(err) = job.await {
            tracing::warn!(error = %err, "{what} email failed");
        }
    });
}

/// `to`'s devices pull, and they're told of the invitation (or request) `from` sent them, which
/// waits for their answer (AbsnXt3G): their phones wake for it at high urgency, and their browsers
/// get a push that says no more than that there is one. Over [`Limits`] there's no push and the
/// phones wake at normal urgency, as for any change. In the background, so nothing in the answer
/// (nor how long it took) tells the inviter of it, and a few pushes at a time
/// ([`invitations::push`]).
fn tell_invited(state: &AppRef, from: Uuid, to: Uuid) {
    state.feed.notify(&[to.to_string()], None);
    let state = Arc::clone(state);
    let task = async move {
        let tell = may_tell(&state, from, to).await.unwrap_or_else(|err| {
            tracing::warn!(error = %err, "invitation notice failed");
            false
        });
        let by = tell.then_some(from);
        let changed = Changed {
            by,
            ..Changed::default()
        };
        state.push.waker.notify(vec![to], changed);
        if tell && let Err(err) = invitations::push(&state.pool, &state.push, to).await {
            tracing::warn!(error = %err, "invitation notice failed");
        }
    };
    // In the request's trace, as the wake is elsewhere ([`Waker::notify`]).
    tokio::spawn(task.with_context(crate::otel::current_context()));
}

/// Whether [`Limits`] let `to` be told of one more invitation from `from`; counts it.
async fn may_tell(state: &AppRef, from: Uuid, to: Uuid) -> Result<bool, ApiError> {
    let limits = Limits::of(state);
    let pair = format!("{from}:{to}");
    let to = to.to_string();
    // The inviter's own first: over it, they take none of the invitee's.
    Ok(limits.invite_notices_from.take(&pair, 1).await?
        && limits.invite_notices.take(&to, 1).await?
        && limits.invite_notices_day.take(&to, 1).await?)
}

/// `IdentitySchema`
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct IdentityBody {
    public_key: String,
    kem_public_key: String,
    #[serde(default, deserialize_with = "present")]
    protocol: Option<f64>,
}

/// `PublicKeySchema` (`/^[A-Za-z0-9+/]{43}=$/`) and `KemPublicKeySchema` (1622 and `==`).
fn key_shape(value: &str, digits: usize, pad: &str) -> bool {
    value.len() == digits + pad.len()
        && value.ends_with(pad)
        && value
            .bytes()
            .take(digits)
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// PUT /api/identity: the user's public keys. A build from before the identity reset is told to
/// update (426); someone who was invited by email before having a key gets the invitation now.
pub(super) async fn put_identity(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<IdentityBody>,
) -> Result<Response, ApiError> {
    if !key_shape(&body.public_key, 43, "=") {
        return Err(ApiError::Invalid("publicKey: Invalid format".into()));
    }
    if !key_shape(&body.kem_public_key, 1622, "==") {
        return Err(ApiError::Invalid("kemPublicKey: Invalid format".into()));
    }
    let protocol = checks::protocol(body.protocol)?;
    if protocol.unwrap_or(0.0) < SYNC_PROTOCOL {
        return Err(refused(StatusCode::UPGRADE_REQUIRED, "update"));
    }
    let user = caller.session.user.id;
    let inviters = {
        let db = state.pool.get().await?;
        lists::put_identity(&**db, user, &body.public_key, &body.kem_public_key).await?;
        pending::pending_inviters(&**db, user, discovery_on(&state.config)).await?
    };
    notify(&state, &inviters, None).await;
    Ok(no_content())
}

/// `pendingInviters` for the auth routes: who sent pending shares to this user's address, whose
/// devices send the invitation once the address is confirmed.
pub(super) async fn pending_inviters(
    db: &impl tokio_postgres::GenericClient,
    user: Uuid,
    discovery: bool,
) -> Result<Vec<Uuid>, ApiError> {
    pending::pending_inviters(db, user, discovery).await
}

/// GET /api/users?email=: someone to share with, by email (any case), never the caller.
pub(super) async fn find_user(
    State(state): State<AppRef>,
    caller: Caller,
    Query(query): Query<BTreeMap<String, String>>,
) -> Result<Response, ApiError> {
    let me = caller.session.user.id;
    if !Limits::of(&state).lookups.take(&me.to_string(), 1).await? {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts"));
    }
    let Ok(email) = schema::email(query.get("email").map_or("", String::as_str)) else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_email"));
    };
    let db = state.pool.get().await?;
    match lists::find_user(
        &**db,
        &state.data_key,
        &email,
        me,
        discovery_on(&state.config),
    )
    .await?
    {
        Some(user) => Ok(Json(user).into_response()),
        None => Err(refused(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// GET /api/spaces/:id/members
pub(super) async fn members(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let space = path_id(&id)?;
    let db = state.pool.get().await?;
    let members = lists::members(
        &**db,
        &state.data_key,
        space,
        caller.session.user.id,
        discovery_on(&state.config),
    )
    .await?;
    Ok(Json(members).into_response())
}

/// `ShareRequestSchema`
#[derive(Deserialize)]
pub(super) struct ShareBody {
    to: String,
    kind: String,
    sealed: String,
    #[serde(default, deserialize_with = "present")]
    group: Option<String>,
    #[serde(default, deserialize_with = "present")]
    role: Option<String>,
    #[serde(default, deserialize_with = "present")]
    version: Option<f64>,
    /// The invitee has to answer it (apps from before don't say, and nobody is told).
    #[serde(default)]
    asks: bool,
}

impl ShareBody {
    fn check(self) -> Result<ShareRequest, ApiError> {
        let to = checks::body_uuid(&self.to, "to")?;
        let kind = checks::pick(&self.kind, &["invite", "key", "profile"], "kind")?;
        if self.sealed.len() > MAX_SHARE_SEALED || !checks::base64(&self.sealed) {
            return Err(ApiError::Invalid("sealed: Invalid base64".into()));
        }
        let group = self
            .group
            .map(|g| checks::body_uuid(&g, "group"))
            .transpose()?;
        let role = self
            .role
            .map(|r| checks::pick(&r, &["editor", "viewer"], "role"))
            .transpose()?;
        Ok(ShareRequest {
            to,
            kind,
            sealed: self.sealed,
            group,
            role,
            version: checks::key_version(self.version)?,
            asks: self.asks,
        })
    }
}

/// POST /api/spaces/:id/shares: an invitation, a new key version or a profile key, to someone.
pub(super) async fn share(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<ShareBody>,
) -> Result<Response, ApiError> {
    let req = body.check()?;
    let space = path_id(&id)?;
    let user = &caller.session.user;
    let limits = Limits::of(&state);
    if req.kind == "invite" && must_confirm(&state, user, Some(req.to)).await? {
        return Err(refused(StatusCode::FORBIDDEN, "email_unconfirmed"));
    }
    if req.kind == "invite" && !limits.invites.take(&user.id.to_string(), 1).await? {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many_invites"));
    }
    if req.kind == "profile" && !limits.profile_shares.take(&user.id.to_string(), 1).await? {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_profile_shares",
        ));
    }
    let asks = {
        let mut db = state.pool.get().await?;
        lists::share(&mut db, space, user.id, &req).await?
    };
    if asks {
        tell_invited(&state, user.id, req.to);
    } else {
        notify(&state, &[req.to], None).await;
    }
    if req.kind == "invite" {
        let job = mail_invitation(
            Arc::clone(&state),
            user.clone(),
            req.to,
            req.role == Some("viewer"),
        );
        in_background("invitation", job);
    }
    Ok(no_content())
}

/// `PendingInviteSchema`
#[derive(Deserialize)]
pub(super) struct PendingBody {
    email: String,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
}

/// `invitePending`: invites an address to a list or a group by email, with the same answer
/// whether an account exists or not; the emails go out in the background.
async fn invite_pending(
    state: &AppRef,
    caller: &Caller,
    target: Target,
    body: PendingBody,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let locale = schema::locale(body.locale.as_deref())?.map(str::to_owned);
    let me = &caller.session.user;
    let Some(via) = pending::pending_via(&state.config, state.mail.is_some()) else {
        return Err(refused(StatusCode::CONFLICT, "no_mail"));
    };
    if must_confirm(state, me, None).await? {
        return Err(refused(StatusCode::FORBIDDEN, "email_unconfirmed"));
    }
    if !Limits::of(state)
        .pending_invites
        .take(&me.id.to_string(), 1)
        .await?
    {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many_invites"));
    }
    let (token, fresh) = {
        let mut db = state.pool.get().await?;
        pending::create_pending(&mut db, &state.data_key, target, me, &email, via).await?
    };
    // Without user discovery the invitee's devices are woken for the request (theirs only),
    // after the answer.
    if !discovery_on(&state.config) {
        let state = Arc::clone(state);
        let email = email.clone();
        let from = me.id;
        tokio::spawn(async move {
            let account = match state.pool.get().await {
                Ok(db) => pending::account_state(&**db, &state.data_key, &email).await,
                Err(err) => Err(err.into()),
            };
            match account {
                // One asked again isn't told again: they may have declined it.
                Ok(Account::Some {
                    id, kind: "ready", ..
                }) if fresh => tell_invited(&state, from, id),
                Ok(Account::Some { id, .. }) => notify(&state, &[id], None).await,
                _ => {}
            }
        });
    }
    let job = mail_pending(
        Arc::clone(state),
        me.clone(),
        email,
        via,
        token,
        locale.unwrap_or_else(|| "en".into()),
        matches!(target, Target::Group(_)),
    );
    in_background("pending invitation", job);
    Ok(Json(json!({ "via": via.as_str() })).into_response())
}

/// POST /api/spaces/:id/pending: invites an address nobody with a confirmed email and a key uses
/// yet.
pub(super) async fn space_pending(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<PendingBody>,
) -> Result<Response, ApiError> {
    // The body's schema first, then the path, as the TS route's validators run.
    let email_ok = schema::email(&body.email).and_then(|_| schema::locale(body.locale.as_deref()));
    email_ok?;
    let space = path_id(&id)?;
    invite_pending(&state, &caller, Target::Space(space), body).await
}

/// POST /api/groups/:id/pending: the same for a group (gpdH6hma), by its owner.
pub(super) async fn group_pending(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<PendingBody>,
) -> Result<Response, ApiError> {
    let email_ok = schema::email(&body.email).and_then(|_| schema::locale(body.locale.as_deref()));
    email_ok?;
    let group = path_id(&id)?;
    invite_pending(&state, &caller, Target::Group(group), body).await
}

/// DELETE /api/groups/:id/pending/:pending
pub(super) async fn withdraw_group_pending(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, pending_id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (group, id) = (path_id(&id)?, path_id(&pending_id)?);
    let db = state.pool.get().await?;
    pending::withdraw_pending_group(&**db, group, caller.session.user.id, id).await?;
    Ok(no_content())
}

/// DELETE /api/spaces/:id/pending/:pending
pub(super) async fn withdraw_space_pending(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, pending_id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (space, id) = (path_id(&id)?, path_id(&pending_id)?);
    let db = state.pool.get().await?;
    pending::withdraw_pending(&**db, space, caller.session.user.id, id).await?;
    Ok(no_content())
}

/// DELETE /api/spaces/:id/members/:user: the owner takes someone out (or withdraws an
/// invitation), or a member leaves.
pub(super) async fn remove_member(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, user)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (space, user) = (path_id(&id)?, path_id(&user)?);
    let users = {
        let mut db = state.pool.get().await?;
        lists::remove_member(&mut db, space, caller.session.user.id, user).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// `RoleRequestSchema`
#[derive(Deserialize)]
pub(super) struct RoleBody {
    role: String,
}

/// PUT /api/spaces/:id/members/:user: the owner makes someone an editor or a viewer (6p0xZrPZ).
pub(super) async fn set_role(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, user)): Path<(String, String)>,
    JsonBody(body): JsonBody<RoleBody>,
) -> Result<Response, ApiError> {
    let role = checks::pick(&body.role, &["editor", "viewer"], "role")?;
    let (space, user) = (path_id(&id)?, path_id(&user)?);
    let users = {
        let mut db = state.pool.get().await?;
        lists::set_role(&mut db, space, caller.session.user.id, user, role).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// `OwnerRequestSchema`
#[derive(Deserialize)]
pub(super) struct OwnerBody {
    #[serde(default, deserialize_with = "present")]
    protocol: Option<f64>,
    to: String,
    #[serde(default, deserialize_with = "present")]
    version: Option<f64>,
}

/// POST /api/spaces/:id/owner: the owner hands the list to another member. Apps that don't say
/// their protocol are told to update (uzCAxe9z).
pub(super) async fn make_owner(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<OwnerBody>,
) -> Result<Response, ApiError> {
    let protocol = checks::protocol(body.protocol)?;
    let to = checks::body_uuid(&body.to, "to")?;
    let version = checks::key_version(body.version)?;
    let space = path_id(&id)?;
    if protocol.unwrap_or(0.0) < SYNC_PROTOCOL {
        return Err(refused(StatusCode::UPGRADE_REQUIRED, "update"));
    }
    let users = {
        let mut db = state.pool.get().await?;
        let by = caller.session.user.id;
        let handover = lists::Handover {
            space,
            by,
            to,
            version,
        };
        lists::make_owner(&mut db, state.files.as_deref(), handover, false).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// GET /api/spaces/:id/owner?to=: whether the owner could hand the list to that member now (204,
/// else the refusal POST would give). Apps ask before they tell the members of the next owner.
pub(super) async fn check_owner(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    Query(query): Query<BTreeMap<String, String>>,
) -> Result<Response, ApiError> {
    let to = checks::body_uuid(query.get("to").map_or("", String::as_str), "to")?;
    let (space, by) = (path_id(&id)?, caller.session.user.id);
    let mut db = state.pool.get().await?;
    let handover = lists::Handover {
        space,
        by,
        to,
        version: None,
    };
    lists::make_owner(&mut db, state.files.as_deref(), handover, true).await?;
    Ok(no_content())
}

/// DELETE /api/spaces/:id/rekey?seen=: the owner made a new key version after a member left;
/// clears the mark, unless another member left after the one the app saw.
pub(super) async fn rekeyed(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    Query(query): Query<BTreeMap<String, String>>,
) -> Result<Response, ApiError> {
    let space = path_id(&id)?;
    let Some(seen) = query.get("seen").and_then(|s| checks::iso_timestamp(s)) else {
        return Err(ApiError::Invalid("seen: Invalid timestamp".into()));
    };
    // An Invalid Date: the API has always answered 500.
    let Some(seen) = seen else {
        return Err(ApiError::Internal("seen: Invalid Date".into()));
    };
    let mut db = state.pool.get().await?;
    if lists::rekeyed(&mut db, space, caller.session.user.id, seen).await? {
        Ok(no_content())
    } else {
        Err(refused(StatusCode::NOT_FOUND, "not_found"))
    }
}

/// GET /api/shares: what other users sent this user; without user discovery also the
/// invitations by email that wait for the user's yes.
pub(super) async fn shares(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let me = caller.session.user.id;
    let db = state.pool.get().await?;
    let shares = lists::incoming(&**db, &state.data_key, me).await?;
    if discovery_on(&state.config) {
        return Ok(Json(json!({ "shares": shares })));
    }
    let requests = pending::share_requests(&**db, &state.data_key, me).await?;
    Ok(Json(json!({ "shares": shares, "requests": requests })))
}

/// POST /api/shares/requests/:id/:answer: a share request (no user discovery; yHxA385P).
/// Accepting tells the inviter's devices the account; declining tells nobody anything.
pub(super) async fn answer_request(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, answer)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let id = path_id(&id)?;
    let accept = match answer.as_str() {
        "accept" => true,
        "decline" => false,
        _ => return Err(checks::not_found()),
    };
    let me = caller.session.user.id;
    let inviters = {
        let db = state.pool.get().await?;
        pending::answer_request(&**db, me, id, accept).await?
    };
    notify(&state, &inviters, None).await;
    // The user's other devices: the shares tag changed.
    notify(&state, &[me], Some(caller.session.id)).await;
    Ok(no_content())
}

/// POST /api/shares/:id/accept
pub(super) async fn accept(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let share = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        lists::accept(&mut db, share, caller.session.user.id).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// DELETE /api/shares/:id: declines an invitation, or drops a key.
pub(super) async fn decline(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let share = path_id(&id)?;
    let me = caller.session.user.id;
    {
        let mut db = state.pool.get().await?;
        lists::decline(&mut db, share, me).await?;
    }
    // The user's other devices: their pull's shares tag changed.
    notify(&state, &[me], Some(caller.session.id)).await;
    Ok(no_content())
}

/// A route's own `bodyLimit` (not `largeBody`): `defaultBodyLimit` still caps its body at
/// `DEFAULT_BODY_LIMIT` first, before the session check, so a limit above that never takes.
const fn plain(limit: usize) -> usize {
    if limit < DEFAULT_BODY_LIMIT {
        limit
    } else {
        DEFAULT_BODY_LIMIT
    }
}

/// The sharing routes: routes/sharing.ts, routes/groups.ts, routes/view-links.ts and
/// routes/links.ts (task FTZSgj7r).
///
/// # Errors
/// A route without a policy.
pub(crate) fn add(api: Api) -> Result<Api, BuildError> {
    api.route_with_limit("PUT /api/identity", 4096, put_identity)?
        .route("GET /api/users", find_user)?
        .route("GET /api/spaces/:id/members", members)?
        .route_with_limit(
            "POST /api/spaces/:id/shares",
            SHARE_BODY_LIMIT,
            share,
        )?
        .route_with_limit("POST /api/spaces/:id/pending", 1024, space_pending)?
        .route_with_limit("POST /api/groups/:id/pending", 1024, group_pending)?
        .route(
            "DELETE /api/groups/:id/pending/:pending",
            withdraw_group_pending,
        )?
        .route(
            "DELETE /api/spaces/:id/pending/:pending",
            withdraw_space_pending,
        )?
        .route(
            "DELETE /api/spaces/:id/members/:user",
            remove_member,
        )?
        .route_with_limit("PUT /api/spaces/:id/members/:user", 1024, set_role)?
        .route("GET /api/spaces/:id/owner", check_owner)?
        .route_with_limit("POST /api/spaces/:id/owner", 1024, make_owner)?
        .route("DELETE /api/spaces/:id/rekey", rekeyed)?
        .route("GET /api/shares", shares)?
        .route(
            "POST /api/shares/requests/:id/:answer",
            answer_request,
        )?
        .route("POST /api/shares/:id/accept", accept)?
        .route("DELETE /api/shares/:id", decline)?
        .route_with_limit("POST /api/links", 4096, links::create)?
        .route("GET /api/links/:id/key", links::key)?
        .route("GET /api/links/:id", links::state)?
        .route_with_limit("PUT /api/links/:id", 4096, links::put)?
        .route("DELETE /api/links/:id", links::delete)?
        .route("GET /api/groups", groups::list)?
        .route_with_limit("POST /api/groups", 4096, groups::create)?
        .route_with_limit("PUT /api/groups/:id/names", plain(groups::NAMES_BODY_LIMIT), groups::rename)?
        .route_with_limit("POST /api/groups/:id/invites", plain(groups::INVITE_BODY_LIMIT), groups::invite)?
        .route("DELETE /api/groups/invites/:id", groups::drop_invite)?
        .route("POST /api/groups/invites/:id/accept", groups::accept_invite)?
        .route("DELETE /api/groups/:id/members/:user", groups::leave)?
        .route_with_limit("POST /api/groups/:id/owner", 1024, groups::make_owner)?
        .route("DELETE /api/groups/:id", groups::end)?
        .route_with_limit("POST /api/spaces/:id/groups", 1024, groups::link)?
        .route("DELETE /api/spaces/:id/groups/:group", groups::unlink_route)?
        // Read-only links.
        .route("GET /api/spaces/:id/link", view_links::link_of)?
        .route_with_limit("POST /api/spaces/:id/link", plain(view_links::BODY_LIMIT), view_links::create)?
        .route_with_limit("PUT /api/spaces/:id/link", plain(view_links::BODY_LIMIT), view_links::update)?
        .route("DELETE /api/spaces/:id/link", view_links::delete)?
        .route("GET /api/view/:token", view_links::view)?
        .route("GET /api/view/:token/files/:id", view_links::file)?
        .route("GET /api/view/:token/events", view_links::events)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_shapes() {
        assert!(key_shape(&format!("{}=", "A".repeat(43)), 43, "="));
        assert!(!key_shape(&format!("{}=", "A".repeat(42)), 43, "="));
        assert!(!key_shape(&format!("{}-=", "A".repeat(42)), 43, "="));
        assert!(key_shape(&format!("{}==", "a".repeat(1622)), 1622, "=="));
    }

    #[test]
    fn join_links() {
        let url = url::Url::parse("https://app.example.test/").unwrap();
        assert_eq!(
            join_link(&url, "abc_-"),
            "https://app.example.test/join#token=abc_-"
        );
    }
}
