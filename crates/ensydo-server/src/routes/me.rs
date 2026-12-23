//! routes/me.ts: GET /api/me, the profile space, reminder emails and the telemetry switch.
//! With BILLING set, /api/me says the plan, whether the free trial can start, and (with Play)
//! the billing account a store purchase names. Deleting the account: POST /api/me/delete
//! (`crate::accounts`).

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use super::schema;
use crate::accounts::{self, DeleteError, DeleteOptions, ListChoice};
use crate::auth::User;
use crate::error::ApiError;
use crate::http::{AppRef, Caller, ClientInfo, JsonBody, cookies, no_content};
use crate::passwords::{self, ARGON2_SLOTS, LoginCheck, LoginThrottle};

/// feedback.ts `feedbackAccess` ([`crate::feedback::access`]): admins, and agents their admin
/// let draft feedback. Never a person's API key's session.
async fn feedback_access(
    db: &impl deadpool_postgres::GenericClient,
    user: &User,
    api_key: Option<Uuid>,
) -> Result<bool, ApiError> {
    Ok(crate::feedback::access(db, user, api_key).await?.is_some())
}

/// The signed-in account. `?locale=` (the app's language, sent with every start) becomes the
/// account's when it's one this server knows.
pub(super) async fn me(
    State(state): State<AppRef>,
    caller: Caller,
    Query(query): Query<BTreeMap<String, String>>,
) -> Result<Json<Value>, ApiError> {
    let config = &state.config;
    let session = &caller.session;
    let user = &session.user;
    let db = state.pool.get().await?;
    let row = db
        .query_opt(
            "select u.email_verified as verified, u.locale, k.public_key
             from users u left join user_keys k on k.user_id = u.id where u.id = $1",
            &[&user.id],
        )
        .await?;
    let verified = row
        .as_ref()
        .map(|r| r.try_get::<_, bool>("verified"))
        .transpose()?
        .unwrap_or(false);
    let stored: Option<String> = row.as_ref().map(|r| r.try_get("locale")).transpose()?;
    let public_key: Option<String> = row
        .as_ref()
        .map(|r| r.try_get("public_key"))
        .transpose()?
        .flatten();
    if let (Some(stored), Some(locale @ ("en" | "de"))) =
        (&stored, query.get("locale").map(String::as_str))
        && locale != stored
    {
        db.execute(
            "update users set locale = $1 where id = $2",
            &[&locale, &user.id],
        )
        .await?;
    }
    let now = jiff::Timestamp::now().as_millisecond();
    let plan = match &config.billing {
        Some(_) => Some(crate::billing::plan_of(&**db, user.id).await?),
        None => None,
    };
    let keep = config
        .billing
        .as_ref()
        .and_then(|b| i64::try_from(b.trial.keep_days).ok());
    let info = plan
        .as_ref()
        .map(|p| crate::billing::plan_info(Some(p), now, keep));
    let files = match &config.files {
        None => Value::Null,
        Some(files) => {
            let used: i64 = db
                .query_one(
                    "select coalesce(sum(f.size), 0)::bigint as used
                     from space_members m join files f on f.space_id = m.space_id
                     where m.user_id = $1 and m.role = 'owner'",
                    &[&user.id],
                )
                .await?
                .try_get("used")?;
            // On the trial alone: its smaller quota (TRIAL_FILES_MB).
            let quota = match (&plan, &config.billing) {
                (Some(plan), Some(billing)) if crate::billing::trial_only(plan, now) => {
                    files.quota_bytes.min(billing.trial.files_bytes)
                }
                _ => files.quota_bytes,
            };
            json!({
                "maxFileBytes": files.max_file_bytes,
                "quotaBytes": quota,
                "usedBytes": used,
            })
        }
    };
    let telemetry = config.telemetry.as_ref();
    let mut me = Map::new();
    me.insert("id".into(), json!(user.id.to_string()));
    me.insert("email".into(), json!(user.email));
    me.insert("hasPassword".into(), json!(user.has_password));
    // Agents have no address of their own to confirm.
    me.insert(
        "emailVerified".into(),
        json!(verified || user.email.is_none() || user.agent_of.is_some()),
    );
    me.insert(
        "reminderEmails".into(),
        json!({
            "available": config.mail.is_some() && user.email.is_some(),
            "on": user.email_reminders,
        }),
    );
    me.insert(
        "telemetry".into(),
        json!({
            "available": telemetry.is_some(),
            "on": telemetry.is_some_and(|t| user.telemetry.unwrap_or(t.default_on)),
        }),
    );
    me.insert("usageStats".into(), json!(config.usage_stats));
    me.insert("files".into(), files);
    me.insert(
        "agentOf".into(),
        json!(user.agent_of.map(|id| id.to_string())),
    );
    me.insert("admin".into(), json!(user.admin));
    me.insert(
        "apiKey".into(),
        json!(session.api_key_id.map(|id| id.to_string())),
    );
    // The account's identity (`PUT /api/identity`), null before its first: a device that opened
    // the master key some other way (a passkey's slot) checks it's this account's.
    me.insert("publicKey".into(), json!(public_key));
    if let Some(info) = &info {
        me.insert("plan".into(), json!(info));
    }
    // A store purchase names it (Play: obfuscatedAccountId).
    if config.billing.as_ref().is_some_and(|b| b.play.is_some())
        && user.agent_of.is_none()
        && session.api_key_id.is_none()
    {
        let found = db
            .query_opt(
                "select id from billing_accounts where person_id = $1",
                &[&user.id],
            )
            .await?
            .map(|r| r.try_get::<_, Uuid>("id"))
            .transpose()?;
        let account = match found {
            Some(id) => Some(id),
            None => crate::billing::person_account(&**db, user.id).await?,
        };
        me.insert(
            "billingAccount".into(),
            json!(account.map(|id| id.to_string())),
        );
    }
    // No plan yet: whether the free trial can still start (the app offers it only then).
    if let (Some(billing), Some(None)) = (&config.billing, &info) {
        me.insert(
            "trialOpen".into(),
            json!(crate::trial::trial_open(&**db, &state.data_key, &billing.trial, user.id).await?),
        );
    }
    // Admin › Feedback, with its dot.
    if config.feedback && feedback_access(&db, user, session.api_key_id).await? {
        let open: i32 = db
            .query_one(
                "select count(*)::int as n from feedback_threads t
                 where t.status = 'open'
                   and not exists (select 1 from feedback_messages m where m.thread_id = t.id and m.team)",
                &[],
            )
            .await?
            .try_get("n")?;
        me.insert("feedback".into(), json!({ "new": open }));
    }
    Ok(Json(Value::Object(me)))
}

/// POST /api/profile/space: the user's profile space, made on first use (its contents are
/// encrypted): sharing.ts `profileSpace`.
pub(super) async fn profile_space(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let user = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = db.transaction().await?;
    // One at a time per user, so two devices asking at once get the same space.
    tx.execute("select 1 from users where id = $1 for update", &[&user])
        .await?;
    let found = tx
        .query_opt(
            "select s.id from spaces s join space_members m on m.space_id = s.id
             where s.kind = 'profile' and m.user_id = $1 and m.role = 'owner'",
            &[&user],
        )
        .await?;
    let id: Uuid = match found {
        Some(row) => row.try_get("id")?,
        None => {
            let id: Uuid = tx
                .query_one(
                    "insert into spaces (id, kind) values (gen_random_uuid(), 'profile') returning id",
                    &[],
                )
                .await?
                .try_get("id")?;
            tx.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')",
                &[&id, &user],
            )
            .await?;
            id
        }
    };
    tx.commit().await?;
    Ok(Json(json!({ "id": id.to_string() })))
}

#[derive(Deserialize)]
pub(super) struct ReminderEmailsBody {
    on: bool,
    locale: String,
}

/// PUT /api/me/reminder-emails: reminder emails on or off, in the language of the app that
/// turned them on. Only where the instance mails and the account has an address (400
/// `unavailable`), and only to a confirmed one (400 `unverified`): anyone can sign up with
/// someone else's.
pub(super) async fn reminder_emails(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<ReminderEmailsBody>,
) -> Result<Response, ApiError> {
    let locale = schema::locale(Some(&body.locale))?;
    let user = &caller.session.user;
    if body.on && (state.config.mail.is_none() || user.email.is_none()) {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "unavailable"));
    }
    let db = state.pool.get().await?;
    if body.on {
        let verified = db
            .query_opt(
                "select email_verified as verified from users where id = $1",
                &[&user.id],
            )
            .await?
            .map(|r| r.try_get::<_, bool>("verified"))
            .transpose()?
            .unwrap_or(false);
        if !verified {
            return Err(ApiError::refused(StatusCode::BAD_REQUEST, "unverified"));
        }
    }
    db.execute(
        "update users set email_reminders = $1, locale = $2 where id = $3",
        &[&body.on, &locale, &user.id],
    )
    .await?;
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct TelemetryBody {
    on: bool,
}

/// PUT /api/me/telemetry: telemetry about this user on or off (it only means something where
/// the instance collects it).
pub(super) async fn telemetry(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<TelemetryBody>,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    db.execute(
        "update users set telemetry = $1 where id = $2",
        &[&body.on, &caller.session.user.id],
    )
    .await?;
    Ok(no_content())
}

/// `DeleteAccountSchema`: the password (and todo's `oldPassword`) when the account has one, and
/// what becomes of each shared list the person owns.
struct DeleteBody {
    password: Option<String>,
    old_password: Option<String>,
    lists: Vec<ListChoice>,
}

fn invalid(what: &str) -> ApiError {
    ApiError::Invalid(what.to_owned())
}

/// `v.optional(v.pipe(v.string(), v.maxLength(1024)))`: absent, or a string of at most 1024
/// UTF-16 units (`null` isn't absent).
fn short_string(body: &Map<String, Value>, key: &str) -> Result<Option<String>, ApiError> {
    match body.get(key) {
        None => Ok(None),
        Some(Value::String(s)) if schema::js_len(s) <= 1024 => Ok(Some(s.clone())),
        Some(_) => Err(invalid(key)),
    }
}

impl TryFrom<Map<String, Value>> for DeleteBody {
    type Error = ApiError;

    fn try_from(body: Map<String, Value>) -> Result<Self, ApiError> {
        let password = short_string(&body, "password")?;
        let old_password = short_string(&body, "oldPassword")?;
        let lists = match body.get("lists") {
            None => Vec::new(),
            Some(Value::Array(items)) if items.len() <= 1000 => items
                .iter()
                .map(|item| {
                    let item = item.as_object().ok_or_else(|| invalid("lists"))?;
                    let list = item
                        .get("list")
                        .and_then(Value::as_str)
                        .and_then(super::checks::uuid)
                        .ok_or_else(|| invalid("list"))?;
                    let to = match item.get("to") {
                        Some(Value::Null) => None,
                        Some(Value::String(s)) => {
                            Some(super::checks::uuid(s).ok_or_else(|| invalid("to"))?)
                        }
                        _ => return Err(invalid("to")),
                    };
                    Ok(ListChoice { list, to })
                })
                .collect::<Result<_, ApiError>>()?,
            Some(_) => return Err(invalid("lists")),
        };
        Ok(Self {
            password,
            old_password,
            lists,
        })
    }
}

/// POST /api/me/delete: deletes the account, after the password (or, without one, a recent
/// sign-in). The person names what becomes of every list of theirs others are in.
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<Map<String, Value>>,
) -> Result<Response, ApiError> {
    let body = DeleteBody::try_from(body)?;
    let me = caller.session.user.id;
    let hash: Option<String> = {
        let db = state.pool.get().await?;
        db.query_opt("select password_hash from users where id = $1", &[&me])
            .await?
            .and_then(|r| r.get("password_hash"))
    };
    if let Some(hash) = hash {
        let wrong = || ApiError::refused(StatusCode::UNAUTHORIZED, "invalid_credentials");
        // `!password`: an empty one is missing too, and takes no attempt.
        let Some(password) = body.password.as_deref().filter(|p| !p.is_empty()) else {
            return Err(wrong());
        };
        let throttle = LoginThrottle::new(state.counter.clone(), "login");
        let key = format!("change:{me}");
        if !throttle.take(&key).await? {
            return Err(ApiError::refused(
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_attempts",
            ));
        }
        let check = passwords::verify_login_in(
            &ARGON2_SLOTS,
            &hash,
            password,
            body.old_password.as_deref(),
        )
        .await;
        let Some(check) = check else {
            throttle.refund(&key).await?;
            return Err(ApiError::refused(StatusCode::TOO_MANY_REQUESTS, "busy"));
        };
        if check? == LoginCheck::Wrong {
            return Err(wrong());
        }
        throttle.succeed(&key).await?;
    } else if !caller.session.recently_authed {
        return Err(ApiError::refused(StatusCode::FORBIDDEN, "reauth_required"));
    }
    let options = DeleteOptions {
        choose_all: true,
        restart: None,
    };
    let deleted = match accounts::delete_account(&state, me, &body.lists, &options).await? {
        Ok(deleted) => deleted,
        Err(DeleteError::NotFound) => {
            return Err(ApiError::refused(StatusCode::NOT_FOUND, "not_found"));
        }
        Err(refused) => return Err(ApiError::refused(StatusCode::CONFLICT, refused.code())),
    };
    // `feed.notify(…, sessionId, me.id)`: the session is gone with the account, so the author
    // is named rather than looked up.
    super::changes::notify_by(&state, &deleted.notify, Some(caller.session.id), Some(me));
    let mut headers = http::HeaderMap::new();
    cookies::clear(&mut headers, &client, state.secure);
    let handed_over: Map<String, Value> = deleted
        .handed_over
        .iter()
        .map(|(list, to)| (list.to_string(), Value::String(to.to_string())))
        .collect();
    Ok((
        StatusCode::OK,
        headers,
        Json(json!({
            "handedOver": handed_over,
            "deletedLists": deleted.deleted_lists.iter().map(Uuid::to_string).collect::<Vec<_>>(),
        })),
    )
        .into_response())
}
