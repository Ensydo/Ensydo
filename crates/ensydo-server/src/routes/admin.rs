//! Admin: invitations, join requests and accounts (routes/admin.ts). The gate lets only the
//! instance's admins through, signed in themselves: never agents, never a session made with an
//! API key (`Access::Admin`). Deleting someone else's account goes through the same deletion as
//! one's own (`crate::accounts`), without the lists' choices: shared lists they own go to the
//! member who's been in them longest, as in TS.

use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::changes;
use super::later;
use super::schema::{self, js_len, present};
use crate::accounts::{self, DeleteError, DeleteOptions};
use crate::admin;
use crate::billing;
use crate::config::js;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, no_content};
use crate::limits::SharedLimiter;
use crate::mail::templates;

const DAY_MS: i64 = 24 * 60 * 60_000;
/// Invitation emails per admin and day: enough for a few people, not a mailing list.
const INVITE_MAILS_PER_DAY: i32 = 30;
/// `DEFAULT_LIMITS.joinInvitations`: invitations per admin and day, emailed or not, so a stolen
/// admin session can't mint thousands.
const INVITATIONS_PER_DAY: i32 = 50;

/// The admin's daily limits, counted in the database (all instances): `SharedLimiter`s.
fn limit(state: &AppRef, name: &str, max: i32) -> SharedLimiter {
    SharedLimiter::new(state.counter.clone(), name, max, DAY_MS)
}

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.to_owned())
}

/// `idParams(v.object({ id: UuidSchema }))`: anything else is a 404.
fn path_id(id: &str) -> Result<Uuid, ApiError> {
    schema::uuid(id, "id")
        .ok()
        .ok_or_else(|| refused(StatusCode::NOT_FOUND, "not_found"))
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

/// `CreateInvitationSchema`; unknown fields are dropped, as `v.object` does.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InvitationBody {
    email: String,
    #[serde(default, deserialize_with = "present")]
    name: Option<String>,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
    #[serde(default, deserialize_with = "present")]
    free_plan: Option<bool>,
}

/// `JoinRequestSchema`
#[derive(Deserialize)]
struct JoinRequestBody {
    email: String,
}

/// `UpdateAccountSchema`; `freePlan` is checked by hand ([`free_plan`]).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountBody {
    #[serde(default, deserialize_with = "present")]
    admin: Option<bool>,
    #[serde(default, deserialize_with = "present")]
    blocked: Option<bool>,
    #[serde(default, deserialize_with = "present")]
    free_plan: Option<Value>,
}

/// What an admin does with someone's free plan.
enum FreePlan {
    /// Takes it away (`false`).
    Remove,
    /// Gives it, for good (None) or until a time (`{ until }`, ms since the epoch).
    Give(Option<i64>),
}

/// `v.union([v.literal(false), v.object({ until: v.nullable(isoTimestamp) })])`
fn free_plan(value: &Value) -> Result<FreePlan, ApiError> {
    match value {
        Value::Bool(false) => Ok(FreePlan::Remove),
        Value::Object(fields) => match fields.get("until") {
            Some(Value::Null) => Ok(FreePlan::Give(None)),
            Some(Value::String(until)) if iso_timestamp(until) => js_date_ms(until)
                .map(|ms| FreePlan::Give(Some(ms)))
                .ok_or_else(|| invalid("freePlan: Invalid date")),
            _ => Err(invalid("freePlan: Invalid type")),
        },
        _ => Err(invalid("freePlan: Invalid type")),
    }
}

/// valibot's `ISO_TIMESTAMP_REGEX`:
/// `^\d{4}-(?:0[1-9]|1[0-2])-(?:[12]\d|0[1-9]|3[01])[T ](?:0\d|1\d|2[0-3])(?::[0-5]\d){2}`
/// `(?:\.\d{1,9})?(?:Z| ?[+-](?:0\d|1\d|2[0-3])(?::?[0-5]\d)?)$`.
fn iso_timestamp(value: &str) -> bool {
    /// Two digits at most `max` (and, with `nonzero`, not `00`); the rest after them.
    fn two(b: &[u8], max: u8, nonzero: bool) -> Option<&[u8]> {
        let [x @ b'0'..=b'9', y @ b'0'..=b'9', rest @ ..] = b else {
            return None;
        };
        let n = (x - b'0') * 10 + (y - b'0');
        (n <= max && !(nonzero && n == 0)).then_some(rest)
    }
    fn byte(b: &[u8], c: u8) -> Option<&[u8]> {
        b.strip_prefix(&[c])
    }
    fn check(b: &[u8]) -> Option<()> {
        let (year, rest) = b.split_at_checked(4)?;
        if !year.iter().all(u8::is_ascii_digit) {
            return None;
        }
        let rest = two(byte(rest, b'-')?, 12, true)?;
        let rest = two(byte(rest, b'-')?, 31, true)?;
        let rest = byte(rest, b'T').or_else(|| byte(rest, b' '))?;
        let rest = two(rest, 23, false)?;
        let rest = two(byte(rest, b':')?, 59, false)?;
        let mut rest = two(byte(rest, b':')?, 59, false)?;
        if let Some(fraction) = byte(rest, b'.') {
            let digits = fraction.iter().take_while(|c| c.is_ascii_digit()).count();
            if !(1..=9).contains(&digits) {
                return None;
            }
            rest = fraction.get(digits..)?;
        }
        if rest == b"Z" {
            return Some(());
        }
        let rest = byte(rest, b' ').unwrap_or(rest);
        let rest = byte(rest, b'+').or_else(|| byte(rest, b'-'))?;
        let rest = two(rest, 23, false)?;
        let minutes = byte(rest, b':').unwrap_or(rest);
        if rest.is_empty() || two(minutes, 59, false)?.is_empty() {
            Some(())
        } else {
            None
        }
    }
    check(value.as_bytes()).is_some()
}

/// The time `new Date(value)` makes of a string [`iso_timestamp`] passed, in ms since the epoch,
/// or None where V8 makes an Invalid Date (TS then fails with a 500; here it's a 400). As V8: a
/// day past the month's end runs into the next month, a fraction is cut to ms, and an offset
/// may be up to 23:59. With `T`, the ISO form: `Z`, or `±HH:MM`/`±HHMM` right after the seconds.
/// With a space, V8's fallback parser also takes a space before the offset and `±HH` alone,
/// and reads a year below 100 as two digits: 0–49 as 2000–2049, 50–99 as 1950–1999.
fn js_date_ms(value: &str) -> Option<i64> {
    fn num(b: &[u8]) -> Option<i64> {
        b.iter().try_fold(0_i64, |n, c| {
            c.is_ascii_digit().then(|| n * 10 + i64::from(c - b'0'))
        })
    }
    let b = value.as_bytes();
    let (date, rest) = b.split_at_checked(10)?;
    let [y0, y1, y2, y3, b'-', m0, m1, b'-', d0, d1] = *date else {
        return None;
    };
    let (sep, rest) = rest.split_first()?;
    let (time, rest) = rest.split_at_checked(8)?;
    let [h0, h1, b':', i0, i1, b':', s0, s1] = *time else {
        return None;
    };
    let mut rest = rest;
    let mut ms = 0;
    if let Some(fraction) = rest.strip_prefix(b".") {
        let digits = fraction.iter().take_while(|c| c.is_ascii_digit()).count();
        let (all, after) = fraction.split_at_checked(digits)?;
        let mut padded = [b'0'; 3];
        for (to, from) in padded.iter_mut().zip(all) {
            *to = *from;
        }
        ms = num(&padded)?;
        rest = after;
    }
    let offset_minutes = if rest == b"Z" {
        0
    } else {
        let spaced = rest.strip_prefix(b" ");
        if spaced.is_some() && *sep == b'T' {
            return None;
        }
        let rest = spaced.unwrap_or(rest);
        let (sign, rest) = rest.split_first()?;
        let sign = match sign {
            b'+' => 1,
            b'-' => -1,
            _ => return None,
        };
        let (hours, rest) = rest.split_at_checked(2)?;
        let minutes = rest.strip_prefix(b":").unwrap_or(rest);
        let minutes = match minutes {
            [] if *sep == b' ' => 0,
            [a, b] => num(&[*a, *b])?,
            _ => return None,
        };
        sign * (num(hours)? * 60 + minutes)
    };
    let year = match num(&[y0, y1, y2, y3])? {
        y @ 0..=49 if *sep == b' ' => y + 2000,
        y @ 50..=99 if *sep == b' ' => y + 1900,
        y => y,
    };
    let days = billing::days_from_civil(year, num(&[m0, m1])?, num(&[d0, d1])?);
    let seconds = num(&[h0, h1])? * 3600 + num(&[i0, i1])? * 60 + num(&[s0, s1])?;
    Some((days * 86_400 + seconds) * 1000 + ms - offset_minutes * 60_000)
}

/// GET /api/admin/invitations
async fn invitations(State(state): State<AppRef>) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    Ok(Json(admin::list_invitations(&db, &state.data_key).await?).into_response())
}

/// POST /api/admin/invitations: a new invitation, emailed when the instance has SMTP and the
/// admin's daily mails allow.
async fn invite(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<InvitationBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let name = body.name.as_deref().map(js::trim);
    if name.is_some_and(|n| js_len(n) > 100) {
        return Err(invalid("name: Invalid length"));
    }
    let locale = schema::locale(body.locale.as_deref())?;
    let me = &caller.session.user;
    if !limit(&state, "join-invitation", INVITATIONS_PER_DAY)
        .take(&me.id.to_string(), 1)
        .await?
    {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_invitations",
        ));
    }
    // An empty name is no name.
    let name = name.filter(|n| !n.is_empty());
    let mut db = state.pool.get().await?;
    let made = admin::create_invitation(
        &mut db,
        &state.data_key,
        &email,
        Some(me.id),
        name,
        body.free_plan == Some(true) && state.config.billing.is_some(),
    )
    .await?;
    drop(db);
    let link = admin::join_link(&state.config.app_url, &made.token);
    let mut emailed = false;
    if let Some(mail) = state.mail.clone()
        && limit(&state, "join-mail", INVITE_MAILS_PER_DAY)
            .take(&me.id.to_string(), 1)
            .await?
    {
        emailed = true;
        // `name || me.email || appUrl.host`: an empty email falls through as in JavaScript.
        let from = name
            .map(str::to_owned)
            .or_else(|| me.email.clone().filter(|email| !email.is_empty()))
            .unwrap_or_else(|| templates::host(&state.config.app_url));
        let locale = locale.unwrap_or("en").to_owned();
        let link = link.clone();
        let st = state.clone();
        // Not the address in the log: it's personal data.
        later("join invitation email", async move {
            templates::send_join_invitation(
                &mail,
                &st.config.app_url,
                &email,
                &from,
                &link,
                &locale,
                st.config.android_releases.is_some(),
            )
            .await
            .map_err(|err| ApiError::Internal(err.to_string()))
        });
    }
    Ok(
        Json(json!({ "id": made.id.to_string(), "link": link, "emailed": emailed }))
            .into_response(),
    )
}

/// DELETE /api/admin/invitations/:id
async fn withdraw(
    State(state): State<AppRef>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = path_id(&id)?;
    let db = state.pool.get().await?;
    if admin::withdraw_invitation(&db, id).await? {
        Ok(no_content())
    } else {
        Err(refused(StatusCode::NOT_FOUND, "not_found"))
    }
}

/// GET /api/admin/join-requests
async fn join_requests(State(state): State<AppRef>) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    Ok(Json(admin::join_requests(&db, &state.data_key).await?).into_response())
}

/// POST /api/admin/join-requests/dismiss
async fn dismiss(
    State(state): State<AppRef>,
    JsonBody(body): JsonBody<JoinRequestBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let db = state.pool.get().await?;
    if admin::dismiss_join_request(&db, &state.data_key, &email).await? {
        Ok(no_content())
    } else {
        Err(refused(StatusCode::NOT_FOUND, "not_found"))
    }
}

/// GET /api/admin/users
async fn accounts(State(state): State<AppRef>) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    Ok(Json(admin::list_accounts(&**db, &state.data_key, now_ms()).await?).into_response())
}

/// PUT /api/admin/users/:id: make or remove an admin, block or unblock, give or take a free
/// plan.
async fn update(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<AccountBody>,
) -> Result<Response, ApiError> {
    // The body's schema first, then the path's (the validators' order).
    let plan = body.free_plan.as_ref().map(free_plan).transpose()?;
    let id = path_id(&id)?;
    // Making or removing an admin, blocking or unblocking: like a sign-in change, a session
    // alone (a borrowed browser) doesn't do; the admin confirms it's them first.
    if (body.admin.is_some() || body.blocked.is_some()) && !caller.session.recently_authed {
        return Err(refused(StatusCode::FORBIDDEN, "reauth_required"));
    }
    let me = caller.session.user.id;
    let mut db = state.pool.get().await?;
    match admin::update_account(&mut db, me, id, body.admin, body.blocked).await? {
        Some(admin::ChangeError::NotFound) => {
            return Err(refused(StatusCode::NOT_FOUND, "not_found"));
        }
        Some(err) => return Err(refused(StatusCode::CONFLICT, err.code())),
        None => {}
    }
    match plan {
        Some(FreePlan::Remove) => billing::remove_free_plan(&**db, id).await?,
        Some(FreePlan::Give(until))
            if !billing::set_free_plan(&mut db, id, Some(me), until).await? =>
        {
            return Err(refused(StatusCode::NOT_FOUND, "not_found"));
        }
        Some(FreePlan::Give(_)) | None => {}
    }
    drop(db);
    if plan.is_some() {
        // Their devices hear that sync may have started or stopped.
        changes::notify(&state, &[id], Some(caller.session.id)).await;
    }
    Ok(no_content())
}

/// DELETE /api/admin/users/:id: deletes someone else's account (their own goes through
/// POST /api/me/delete). Their shared lists are handed over or deleted as they would be when
/// they leave; the answer says which.
async fn delete_account(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = path_id(&id)?;
    let me = caller.session.user.id;
    if id == me {
        return Err(refused(StatusCode::CONFLICT, "self"));
    }
    let deleted = match accounts::delete_account(&state, id, &[], &DeleteOptions::default()).await?
    {
        Ok(deleted) => deleted,
        Err(DeleteError::NotFound) => return Err(refused(StatusCode::NOT_FOUND, "not_found")),
        Err(err) => return Err(refused(StatusCode::CONFLICT, err.code())),
    };
    changes::notify_by(&state, &deleted.notify, Some(caller.session.id), Some(me));
    let handed_over: serde_json::Map<String, Value> = deleted
        .handed_over
        .iter()
        .map(|(list, to)| (list.to_string(), Value::String(to.to_string())))
        .collect();
    Ok(Json(json!({
        "handedOver": handed_over,
        "deletedLists": deleted.deleted_lists.iter().map(Uuid::to_string).collect::<Vec<_>>(),
    }))
    .into_response())
}

pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/admin/invitations", invitations)?
        .route_with_limit("POST /api/admin/invitations", 4096, invite)?
        .route("DELETE /api/admin/invitations/:id", withdraw)?
        .route("GET /api/admin/join-requests", join_requests)?
        .route_with_limit("POST /api/admin/join-requests/dismiss", 1024, dismiss)?
        .route("GET /api/admin/users", accounts)?
        .route_with_limit("PUT /api/admin/users/:id", 1024, update)?
        .route("DELETE /api/admin/users/:id", delete_account)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_timestamps_are_valibots() {
        for ok in [
            "2027-01-31T23:59:59Z",
            "2027-01-31 00:00:00.123456789Z",
            "2027-12-01T10:00:00+01:00",
            "2027-12-01T10:00:00 -0130",
            "2027-12-01T10:00:00+23",
        ] {
            assert!(iso_timestamp(ok), "{ok}");
        }
        for bad in [
            "2027-00-01T00:00:00Z",
            "2027-01-32T00:00:00Z",
            "2027-01-01T24:00:00Z",
            "2027-01-01T00:00:00",
            "2027-01-01T00:00:00.Z",
            "2027-01-01T00:00:00.1234567890Z",
            "2027-01-01T00:00:00+24:00",
            "2027-01-01T00:00:00+01:60",
            "2027-01-01",
        ] {
            assert!(!iso_timestamp(bad), "{bad}");
        }
    }

    /// `new Date(value).toISOString()` in Node 22, or None for an Invalid Date.
    #[test]
    fn free_plan_times_are_what_javascripts_date_makes() {
        let cases = [
            ("2027-02-31T00:00:00Z", Some("2027-03-03T00:00:00.000Z")),
            ("2027-04-31T12:00:00Z", Some("2027-05-01T12:00:00.000Z")),
            ("2027-01-01 00:00:00Z", Some("2027-01-01T00:00:00.000Z")),
            ("2027-01-01T00:00:00.5Z", Some("2027-01-01T00:00:00.500Z")),
            (
                "2027-01-01T00:00:00.9999996Z",
                Some("2027-01-01T00:00:00.999Z"),
            ),
            (
                "2027-01-01T00:00:00+20:00",
                Some("2026-12-31T04:00:00.000Z"),
            ),
            ("2027-01-01T00:00:00+2000", Some("2026-12-31T04:00:00.000Z")),
            (
                "2027-01-01T00:00:00-01:30",
                Some("2027-01-01T01:30:00.000Z"),
            ),
            (
                "2027-01-01T00:00:00+23:59",
                Some("2026-12-31T00:01:00.000Z"),
            ),
            ("2027-01-01 00:00:00+01", Some("2026-12-31T23:00:00.000Z")),
            (
                "2027-01-01 00:00:00 +01:30",
                Some("2026-12-31T22:30:00.000Z"),
            ),
            (
                "2027-01-01 00:00:00-23:59",
                Some("2027-01-01T23:59:00.000Z"),
            ),
            (
                "2027-01-01 00:00:00.123+05:00",
                Some("2026-12-31T19:00:00.123Z"),
            ),
            ("2027-02-30 00:00:00+0130", Some("2027-03-01T22:30:00.000Z")),
            ("0000-01-01T00:00:00Z", Some("0000-01-01T00:00:00.000Z")),
            ("0049-01-01T00:00:00Z", Some("0049-01-01T00:00:00.000Z")),
            // V8's fallback parser reads a year below 100 as two digits.
            ("0000-01-01 00:00:00Z", Some("2000-01-01T00:00:00.000Z")),
            ("0049-01-01 00:00:00Z", Some("2049-01-01T00:00:00.000Z")),
            ("0050-06-30 12:00:00+01", Some("1950-06-30T11:00:00.000Z")),
            ("0099-01-01 00:00:00Z", Some("1999-01-01T00:00:00.000Z")),
            ("0100-01-01 00:00:00Z", Some("0100-01-01T00:00:00.000Z")),
            (
                "9999-12-31T23:59:59-15:00",
                Some("+010000-01-01T14:59:59.000Z"),
            ),
            ("1969-12-31T23:59:59.999Z", Some("1969-12-31T23:59:59.999Z")),
            ("2027-01-01T00:00:00+20", None),
            ("2027-01-01T00:00:00 +01:30", None),
            ("2027-01-01T00:00:00 -0130", None),
        ];
        for (value, want) in cases {
            assert!(iso_timestamp(value), "{value}");
            assert_eq!(
                js_date_ms(value).map(billing::iso_ms).as_deref(),
                want,
                "{value}"
            );
        }
    }

    #[test]
    fn a_free_plan_is_false_or_an_until() {
        assert!(matches!(free_plan(&json!(false)), Ok(FreePlan::Remove)));
        assert!(matches!(
            free_plan(&json!({"until": null})),
            Ok(FreePlan::Give(None))
        ));
        assert!(matches!(
            free_plan(&json!({"until": "2027-01-01T00:00:00Z"})),
            Ok(FreePlan::Give(Some(_)))
        ));
        assert!(free_plan(&json!(true)).is_err());
        assert!(free_plan(&json!({})).is_err());
        assert!(free_plan(&json!({"until": "soon"})).is_err());
        // valibot passes it; JavaScript's Date can't read it.
        assert!(free_plan(&json!({"until": "2027-01-01T00:00:00+20"})).is_err());
    }
}
