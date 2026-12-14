//! GET /api/me: routes/me.ts' `/me`. Billing isn't ported: with BILLING set, the plan, the store
//! account and the trial are left out of the answer.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Query, State};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::auth::User;
use crate::error::ApiError;
use crate::http::{AppRef, Caller};

/// feedback.ts `feedbackAccess`: admins, and agents their admin let draft feedback. Never an
/// API key's session.
async fn feedback_access(
    db: &tokio_postgres::Client,
    user: &User,
    api_key: Option<Uuid>,
) -> Result<bool, ApiError> {
    if api_key.is_some() {
        return Ok(false);
    }
    if user.admin && user.agent_of.is_none() {
        return Ok(true);
    }
    if user.agent_of.is_none() {
        return Ok(false);
    }
    Ok(db
        .query_opt(
            "select 1 from users a join users o on o.id = a.owner_id
             where a.id = $1 and a.feedback_drafts and o.role = 'admin' and o.blocked_at is null",
            &[&user.id],
        )
        .await?
        .is_some())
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
            "select email_verified as verified, locale from users where id = $1",
            &[&user.id],
        )
        .await?;
    let verified = row
        .as_ref()
        .map(|r| r.try_get::<_, bool>("verified"))
        .transpose()?
        .unwrap_or(false);
    let stored: Option<String> = row.as_ref().map(|r| r.try_get("locale")).transpose()?;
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
            json!({
                "maxFileBytes": files.max_file_bytes,
                "quotaBytes": files.quota_bytes,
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
