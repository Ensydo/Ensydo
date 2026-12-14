//! routes/push.ts: the VAPID key, this device's Web Push and wake subscriptions, and the user's
//! upcoming reminders. Sending isn't ported yet: no reminder push or email goes out, and a new
//! reminder due soon doesn't wake the user's phones.

use axum::Json;
use axum::extract::State;
use axum::response::Response;
use base64ct::{Base64UrlUnpadded, Encoding};
use http::StatusCode;
use p256::elliptic_curve::sec1::ToSec1Point;
use serde_json::{Map, Value, json};

use super::schema::js_len;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, no_content};
use crate::{outbound, random};

/// Registers routes/push.ts's routes.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/push/key", key)?
        .route("GET /api/push/subscription", subscription)?
        .route_with_limit("PUT /api/push/subscription", 8 * 1024, subscribe)?
        .route("DELETE /api/push/subscription", unsubscribe)?
        .route("GET /api/push/wake", wake_info)?
        .route_with_limit("PUT /api/push/wake", 8 * 1024, wake_subscribe)?
        .route("DELETE /api/push/wake", wake_unsubscribe)?
        .route("GET /api/reminders", reminders)?
        .route_with_limit("PUT /api/reminders", 512 * 1024, put_reminders)
}

/// protocol.ts `SYNC_PROTOCOL`: reminders from an app before it are refused.
const SYNC_PROTOCOL: f64 = 5.0;

/// protocol.ts `MAX_SCHEDULED_REMINDERS`, per slot.
const MAX_SCHEDULED_REMINDERS: usize = 2000;

/// The VAPID key pair as web-push's `generateVAPIDKeys` writes it (base64url, unpadded): the
/// public key an uncompressed P-256 point, the private key its 32-byte scalar.
fn new_vapid_keys() -> Result<Value, ApiError> {
    for _ in 0..16 {
        let scalar = random::bytes::<32>();
        // Zero and values past the group order aren't keys (about 2^-32 of draws); draw again.
        let Ok(secret) = p256::SecretKey::from_slice(&scalar) else {
            continue;
        };
        let point = secret.public_key().to_sec1_point(false);
        return Ok(json!({
            "publicKey": Base64UrlUnpadded::encode_string(point.as_bytes()),
            "privateKey": Base64UrlUnpadded::encode_string(&scalar),
        }));
    }
    Err(ApiError::Internal("no VAPID key drawn".to_owned()))
}

/// push.ts `vapidKeys`' public key: generated and stored on first use; when another process
/// stored one first, that one.
async fn vapid_public_key(db: &tokio_postgres::Client) -> Result<String, ApiError> {
    let read = || db.query_opt("select value from server_keys where name = 'vapid'", &[]);
    let mut row = read().await?;
    if row.is_none() {
        let keys = new_vapid_keys()?.to_string();
        db.execute(
            "insert into server_keys (name, value) values ('vapid', $1)
             on conflict (name) do nothing",
            &[&keys],
        )
        .await?;
        row = read().await?;
    }
    let value: String = row
        .ok_or_else(|| ApiError::Internal("no VAPID key stored".to_owned()))?
        .try_get(0)?;
    serde_json::from_str::<Value>(&value)
        .ok()
        .and_then(|keys| keys.get("publicKey")?.as_str().map(str::to_owned))
        .ok_or_else(|| ApiError::Internal("the stored VAPID key isn't readable".to_owned()))
}

/// A key of a `v.object` body, as valibot reads it: missing, null or another type is a 400.
fn field<'a>(map: &'a Map<String, Value>, key: &str) -> Result<&'a Value, ApiError> {
    map.get(key)
        .ok_or_else(|| ApiError::Invalid(format!("{key}: missing")))
}

fn string<'a>(map: &'a Map<String, Value>, key: &str) -> Result<&'a str, ApiError> {
    field(map, key)?
        .as_str()
        .ok_or_else(|| ApiError::Invalid(format!("{key}: expected a string")))
}

fn object<'a>(map: &'a Map<String, Value>, key: &str) -> Result<&'a Map<String, Value>, ApiError> {
    field(map, key)?
        .as_object()
        .ok_or_else(|| ApiError::Invalid(format!("{key}: expected an object")))
}

fn at_most(value: &str, max: usize, key: &str) -> Result<(), ApiError> {
    if js_len(value) > max {
        return Err(ApiError::Invalid(format!("{key}: too long")));
    }
    Ok(())
}

/// The endpoint of `PushSubscriptionSchema` and `WakeSubscriptionSchema`'s UnifiedPush:
/// `v.url()` (`URL.canParse`), `startsWith('https://')`, at most 2048.
fn endpoint(map: &Map<String, Value>) -> Result<String, ApiError> {
    let endpoint = string(map, "endpoint")?;
    if url::Url::parse(endpoint).is_err() || !endpoint.starts_with("https://") {
        return Err(ApiError::Invalid("endpoint: not an https URL".to_owned()));
    }
    at_most(endpoint, 2048, "endpoint")?;
    Ok(endpoint.to_owned())
}

/// `keys: { p256dh (≤ 200), auth (≤ 100) }`.
fn push_keys(map: &Map<String, Value>) -> Result<(String, String), ApiError> {
    let keys = object(map, "keys")?;
    let p256dh = string(keys, "p256dh")?;
    let auth = string(keys, "auth")?;
    at_most(p256dh, 200, "p256dh")?;
    at_most(auth, 100, "auth")?;
    Ok((p256dh.to_owned(), auth.to_owned()))
}

/// GET /api/push/key: the VAPID public key.
async fn key(State(state): State<AppRef>) -> Result<Json<Value>, ApiError> {
    let db = state.pool.get().await?;
    Ok(Json(json!({ "key": vapid_public_key(&db).await? })))
}

/// GET /api/push/subscription: whether this device has one.
async fn subscription(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let db = state.pool.get().await?;
    let row = db
        .query_opt(
            "select 1 from push_subscriptions where session_id = $1",
            &[&caller.session.id],
        )
        .await?;
    Ok(Json(json!({ "subscribed": row.is_some() })))
}

/// PUT /api/push/subscription: this device's Web Push subscription (`PushSubscription.toJSON()`).
async fn subscribe(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<Map<String, Value>>,
) -> Result<Response, ApiError> {
    let endpoint = endpoint(&body)?;
    let (p256dh, auth) = push_keys(&body)?;
    if outbound::blocked_endpoint(&endpoint) {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "blocked"));
    }
    let db = state.pool.get().await?;
    db.execute(
        "insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
         values ($1, $2, $3, $4, $5)
         on conflict (endpoint) do update set session_id = excluded.session_id,
           user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth",
        &[
            &endpoint,
            &caller.session.id,
            &caller.session.user.id,
            &p256dh,
            &auth,
        ],
    )
    .await?;
    Ok(no_content())
}

/// DELETE /api/push/subscription.
async fn unsubscribe(State(state): State<AppRef>, caller: Caller) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    db.execute(
        "delete from push_subscriptions where session_id = $1",
        &[&caller.session.id],
    )
    .await?;
    Ok(no_content())
}

/// GET /api/push/wake: what this server wakes with (`WakeInfo`), and this device's transport.
async fn wake_info(State(state): State<AppRef>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let db = state.pool.get().await?;
    let vapid_key = vapid_public_key(&db).await?;
    let transport: Option<String> = db
        .query_opt(
            "select transport from wake_subscriptions where session_id = $1",
            &[&caller.session.id],
        )
        .await?
        .map(|row| row.try_get(0))
        .transpose()?;
    let fcm_project = state.config.fcm.as_ref().map(|fcm| fcm.project_id.clone());
    Ok(Json(json!({
        "vapidKey": vapid_key,
        "fcmProject": fcm_project,
        "transport": transport,
    })))
}

/// PUT /api/push/wake: how the server wakes this device (`WakeSubscriptionSchema`).
async fn wake_subscribe(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<Map<String, Value>>,
) -> Result<Response, ApiError> {
    let transport = string(&body, "transport")?;
    let (endpoint, p256dh, auth) = match transport {
        "unifiedpush" => {
            let endpoint = endpoint(&body)?;
            let (p256dh, auth) = push_keys(&body)?;
            (endpoint, Some(p256dh), Some(auth))
        }
        "fcm" => {
            let token = string(&body, "token")?;
            if token.is_empty() {
                return Err(ApiError::Invalid("token: empty".to_owned()));
            }
            at_most(token, 4096, "token")?;
            (token.to_owned(), None, None)
        }
        _ => return Err(ApiError::Invalid("transport: unknown".to_owned())),
    };
    if transport == "fcm" && state.config.fcm.is_none() {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "no fcm"));
    }
    if transport == "unifiedpush" && outbound::blocked_endpoint(&endpoint) {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "blocked"));
    }
    let db = state.pool.get().await?;
    db.execute(
        "insert into wake_subscriptions (session_id, user_id, transport, endpoint, p256dh, auth)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (session_id) do update set transport = excluded.transport,
           endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
           updated_at = now()",
        &[
            &caller.session.id,
            &caller.session.user.id,
            &transport,
            &endpoint,
            &p256dh,
            &auth,
        ],
    )
    .await?;
    Ok(no_content())
}

/// DELETE /api/push/wake.
async fn wake_unsubscribe(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    db.execute(
        "delete from wake_subscriptions where session_id = $1",
        &[&caller.session.id],
    )
    .await?;
    Ok(no_content())
}

/// GET /api/reminders: the user's upcoming reminders, as their clients uploaded them.
async fn reminders(State(state): State<AppRef>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let db = state.pool.get().await?;
    let rows = db
        .query(
            "select token, to_char(fire_at at time zone 'UTC',
               'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as fire_at
             from reminders where user_id = $1 and sent_at is null
             order by fire_at, token",
            &[&caller.session.user.id],
        )
        .await?;
    let reminders = rows
        .iter()
        .map(|row| {
            let token: String = row.try_get(0)?;
            let fire_at: String = row.try_get(1)?;
            Ok(json!({ "token": token, "fire_at": fire_at }))
        })
        .collect::<Result<Vec<_>, tokio_postgres::Error>>()?;
    Ok(Json(json!({ "reminders": reminders })))
}

/// valibot's `ISO_TIMESTAMP_REGEX` (`v.isoTimestamp()`), by hand:
/// `^\d{4}-(?:0[1-9]|1[0-2])-(?:[12]\d|0[1-9]|3[01])[T ](?:0\d|1\d|2[0-3])(?::[0-5]\d){2}`
/// `(?:\.\d{1,9})?(?:Z| ?[+-](?:0\d|1\d|2[0-3])(?::?[0-5]\d)?)$`.
fn iso_timestamp(value: &str) -> bool {
    let b = value.as_bytes();
    let digits = |from: usize, n: usize| {
        b.get(from..from + n)
            .is_some_and(|s| s.iter().all(u8::is_ascii_digit))
    };
    let two = |from: usize| -> Option<u8> {
        digits(from, 2).then(|| {
            b.get(from..from + 2)
                .map_or(0, |s| s.iter().fold(0, |n, d| n * 10 + (d - b'0')))
        })
    };
    let at = |i: usize, c: u8| b.get(i) == Some(&c);
    let in_range = |v: Option<u8>, lo: u8, hi: u8| v.is_some_and(|v| (lo..=hi).contains(&v));
    if !(digits(0, 4)
        && at(4, b'-')
        && in_range(two(5), 1, 12)
        && at(7, b'-')
        && in_range(two(8), 1, 31)
        && (at(10, b'T') || at(10, b' '))
        && in_range(two(11), 0, 23)
        && at(13, b':')
        && in_range(two(14), 0, 59)
        && at(16, b':')
        && in_range(two(17), 0, 59))
    {
        return false;
    }
    let mut i = 19;
    if at(i, b'.') {
        let n = b
            .get(i + 1..)
            .map_or(0, |s| s.iter().take_while(|d| d.is_ascii_digit()).count());
        if !(1..=9).contains(&n) {
            return false;
        }
        i += 1 + n;
    }
    if at(i, b'Z') {
        return i + 1 == b.len();
    }
    if at(i, b' ') {
        i += 1;
    }
    if !(at(i, b'+') || at(i, b'-')) || !in_range(two(i + 1), 0, 23) {
        return false;
    }
    i += 3;
    if at(i, b':') {
        i += 1;
        return in_range(two(i), 0, 59) && i + 2 == b.len();
    }
    i == b.len() || (in_range(two(i), 0, 59) && i + 2 == b.len())
}

/// `v.array(ScheduledReminderSchema)` of at most `MAX_SCHEDULED_REMINDERS`: tokens and fire
/// times, as two columns.
fn scheduled(value: &Value, key: &str) -> Result<(Vec<String>, Vec<String>), ApiError> {
    let list = value
        .as_array()
        .ok_or_else(|| ApiError::Invalid(format!("{key}: expected an array")))?;
    if list.len() > MAX_SCHEDULED_REMINDERS {
        return Err(ApiError::Invalid(format!("{key}: too many")));
    }
    let mut tokens = Vec::with_capacity(list.len());
    let mut fire_ats = Vec::with_capacity(list.len());
    for item in list {
        let item = item
            .as_object()
            .ok_or_else(|| ApiError::Invalid(format!("{key}: expected objects")))?;
        let token = string(item, "token")?;
        if token.len() != 32
            || !token
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            return Err(ApiError::Invalid("token: not 32 hex digits".to_owned()));
        }
        let fire_at = string(item, "fire_at")?;
        if !iso_timestamp(fire_at) {
            return Err(ApiError::Invalid(
                "fire_at: not an ISO timestamp".to_owned(),
            ));
        }
        tokens.push(token.to_owned());
        fire_ats.push(fire_at.to_owned());
    }
    Ok((tokens, fire_ats))
}

/// PUT /api/reminders: replaces the user's scheduled reminders (`PutRemindersSchema`), as push.ts
/// `putReminders`: reminders that stay keep their sent state, due ones the scheduler hasn't sent
/// stay, and `events` (Rv6Ratd8) replaces the event slot only when it's sent.
async fn put_reminders(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<Map<String, Value>>,
) -> Result<Response, ApiError> {
    let mut slots = vec![(scheduled(field(&body, "reminders")?, "reminders")?, false)];
    if let Some(events) = body.get("events") {
        slots.push((scheduled(events, "events")?, true));
    }
    let protocol = match body.get("protocol") {
        None => 0.0,
        Some(value) => value
            .as_f64()
            .filter(|p| p.fract() == 0.0 && *p >= 0.0)
            .ok_or_else(|| ApiError::Invalid("protocol: not a whole number".to_owned()))?,
    };
    // An app from before the current protocol schedules reminders from old-label data.
    if protocol < SYNC_PROTOCOL {
        return Err(ApiError::refused(StatusCode::UPGRADE_REQUIRED, "update"));
    }
    let user = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = db.transaction().await?;
    for ((tokens, fire_ats), event) in &slots {
        // Arrays through unnest rather than a temporary table: one of those per PUT bloats the
        // catalog.
        tx.execute(
            "delete from reminders r where r.user_id = $1 and r.event = $2
               and (r.sent_at is not null or r.fire_at > now()) and not exists (
               select 1 from unnest($3::text[], $4::text[]::timestamptz[]) i (token, fire_at)
               where i.token = r.token and i.fire_at = r.fire_at)",
            &[&user, event, tokens, fire_ats],
        )
        .await?;
        tx.execute(
            "insert into reminders (user_id, token, fire_at, event)
             select distinct $1::uuid, token, fire_at, $2::boolean
             from unnest($3::text[], $4::text[]::timestamptz[]) i (token, fire_at)
             on conflict do nothing",
            &[&user, event, tokens, fire_ats],
        )
        .await?;
    }
    tx.commit().await?;
    // Remembered so `cli.js old-labels` can tell when no old app is left uploading. A smallint:
    // one past its range fails as it does in TS.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a whole number checked above; past i64 it saturates and the smallint refuses it"
    )]
    let protocol = protocol as i64;
    db.execute(
        "update users set reminders_protocol = $2::int8
         where id = $1 and reminders_protocol is distinct from $2::int8",
        &[&user, &protocol],
    )
    .await?;
    Ok(no_content())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_timestamps_as_valibot_reads_them() {
        for good in [
            "2026-12-14T09:30:00Z",
            "2026-12-14T09:30:00.123Z",
            "2026-12-14 09:30:00.123456789Z",
            "2026-12-14T09:30:00+01:00",
            "2026-12-14T09:30:00 -0130",
            "2026-12-14T09:30:00+01",
            "2026-02-31T23:59:59Z",
        ] {
            assert!(iso_timestamp(good), "{good}");
        }
        for bad in [
            "tomorrow",
            "2026-12-14",
            "2026-13-14T09:30:00Z",
            "2026-12-00T09:30:00Z",
            "2026-12-14T24:00:00Z",
            "2026-12-14T09:60:00Z",
            "2026-12-14T09:30Z",
            "2026-12-14T09:30:00",
            "2026-12-14T09:30:00.Z",
            "2026-12-14T09:30:00.1234567890Z",
            "2026-12-14T09:30:00Zx",
            "2026-12-14T09:30:00+1",
            "2026-12-14T09:30:00+01:0",
            "2026-12-14T09:30:00+01:60",
            "2026-12-14T09:30:00  +01",
            "2026-12-14t09:30:00Z",
        ] {
            assert!(!iso_timestamp(bad), "{bad}");
        }
    }

    #[test]
    fn vapid_keys_as_web_push_writes_them() {
        let keys = new_vapid_keys().ok().unwrap_or_default();
        let public = keys["publicKey"].as_str().unwrap_or_default();
        let private = keys["privateKey"].as_str().unwrap_or_default();
        let point = Base64UrlUnpadded::decode_vec(public).unwrap_or_default();
        assert_eq!((point.len(), point.first()), (65, Some(&4)));
        assert_eq!(
            Base64UrlUnpadded::decode_vec(private).map(|k| k.len()),
            Ok(32)
        );
    }
}
