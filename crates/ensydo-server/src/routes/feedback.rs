//! In-app feedback: routes/feedback.ts. The sender's side is open to anyone on a server that
//! takes feedback (`FEEDBACK`), from any origin and without cookies: the apps of every server and
//! local mode send here. The server keeps no IP address: the limits count in this process'
//! memory only. The inbox (`/feedback/admin`) is for admins and the agents they allowed
//! (`feedback::access`); sending a reply, marking fixed and closing are for admins themselves,
//! never for an agent or an API key (agents only draft).

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use base64ct::Encoding;
use http::{HeaderMap, HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::schema::{self, js_len, present, present_object};
use crate::config::js;
use crate::error::ApiError;
use crate::feedback::{self, Access, Created, Device, MessageIn, NewThread, Screenshot};
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, JsonBody, LaterJson, no_content};
use crate::limits::RateLimiter;
use crate::mail::templates;

/// A message's body: the text, an error and a screenshot of 2 MB (base64: 4/3 of it):
/// `FEEDBACK_BODY_LIMIT`.
pub const FEEDBACK_BODY_LIMIT: usize = 3 * 1024 * 1024;
/// Asking for replies: at app start and every 6 hours, and when Your feedback opens.
const READS_PER_HOUR: u64 = 60;
/// `DEFAULT_LIMITS.feedbackSends` (quotas.ts): messages per address and hour.
const SENDS_PER_HOUR: u64 = 5;
const HOUR: Duration = Duration::from_secs(60 * 60);
/// `FEEDBACK_TEXT_MAX`
const TEXT_MAX: usize = 8000;
/// `FEEDBACK_SCREENSHOT_BYTES` as base64: `Math.ceil(FEEDBACK_SCREENSHOT_BYTES / 3) * 4`.
const SCREENSHOT_BASE64_MAX: usize = (2 * 1024 * 1024usize).div_ceil(3) * 4;

/// The routes' limits, in memory (no IP address is stored).
struct Limits {
    sends: RateLimiter,
    reads: RateLimiter,
}

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.to_owned())
}

/// `FeedbackScreenshotSchema` as it comes in.
#[derive(Deserialize)]
struct ScreenshotIn {
    #[serde(rename = "type")]
    media_type: String,
    data: String,
}

/// `FeedbackMessageFields` plus what `NewFeedbackSchema` and `FeedbackAnswerSchema` add; unknown
/// fields are dropped, as `v.object` does.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MessageBody {
    key: String,
    text: String,
    #[serde(default, deserialize_with = "present")]
    error: Option<String>,
    #[serde(default, deserialize_with = "present_object")]
    screenshot: Option<ScreenshotIn>,
}

#[derive(Deserialize)]
struct NewBody {
    #[serde(flatten)]
    message: MessageBody,
    id: String,
    locale: String,
    mode: String,
    #[serde(default, deserialize_with = "present_object")]
    device: Option<Device>,
    #[serde(default, deserialize_with = "present")]
    email: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnswerBody {
    #[serde(flatten)]
    message: MessageBody,
    message_id: String,
}

#[derive(Deserialize)]
struct KeyBody {
    key: String,
}

#[derive(Deserialize)]
struct TextBody {
    text: String,
}

#[derive(Deserialize)]
struct StatusBody {
    status: String,
    /// Only `fixed` has one: the other variants drop it, whatever it is (`v.variant`).
    #[serde(default)]
    version: Option<Value>,
}

/// `v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max))`: the trimmed text.
fn trimmed(value: &str, max: usize, what: &str) -> Result<String, ApiError> {
    let text = js::trim(value);
    if text.is_empty() || js_len(text) > max {
        return Err(invalid(&format!("{what}: Invalid length")));
    }
    Ok(text.to_owned())
}

/// `FeedbackKeySchema`: 32 random bytes, base64url without padding.
fn key(value: &str) -> Result<&str, ApiError> {
    if schema::token43(value) {
        Ok(value)
    } else {
        Err(invalid("key: Invalid format"))
    }
}

/// valibot's `base64()`: `/^(?:[\da-z+/]{4})*(?:[\da-z+/]{2}==|[\da-z+/]{3}=)?$/iu`.
fn base64_shaped(value: &str) -> bool {
    let bytes = value.as_bytes();
    if !bytes.len().is_multiple_of(4) {
        return false;
    }
    let symbol = |b: u8| b.is_ascii_alphanumeric() || b == b'+' || b == b'/';
    let pad = bytes.iter().rev().take_while(|&&b| b == b'=').count();
    pad <= 2
        && bytes
            .get(..bytes.len() - pad)
            .is_some_and(|body| body.iter().all(|&b| symbol(b)))
}

impl MessageBody {
    /// The fields `FeedbackMessageFields` checks, as `messageIn` makes them a message. A
    /// screenshot's base64 with non-zero trailing bits (which Node decodes) is refused: browsers
    /// never write one.
    fn checked(&self) -> Result<MessageIn, ApiError> {
        key(&self.key)?;
        let text = trimmed(&self.text, TEXT_MAX, "text")?;
        if let Some(error) = &self.error {
            schema::at_most(error, 2000, "error")?;
        }
        let screenshot = match &self.screenshot {
            None => None,
            Some(shot) => {
                if !matches!(
                    shot.media_type.as_str(),
                    "image/png" | "image/jpeg" | "image/webp"
                ) {
                    return Err(invalid("screenshot.type: Invalid type"));
                }
                if shot.data.len() > SCREENSHOT_BASE64_MAX || !base64_shaped(&shot.data) {
                    return Err(invalid("screenshot.data: Invalid Base64"));
                }
                let data = base64ct::Base64::decode_vec(&shot.data)
                    .map_err(|_| invalid("screenshot.data: Invalid Base64"))?;
                Some(Screenshot {
                    media_type: shot.media_type.clone(),
                    data,
                })
            }
        };
        Ok(MessageIn {
            text,
            // `...(body.error ? { error } : {})`: an empty one is none.
            error: self.error.clone().filter(|e| !e.is_empty()),
            screenshot,
        })
    }
}

/// `FeedbackDeviceSchema`'s lengths.
fn check_device(device: &Device) -> Result<(), ApiError> {
    schema::at_most(&device.version, 100, "device.version")?;
    schema::at_most(&device.platform, 200, "device.platform")?;
    if let Some(name) = &device.device {
        schema::at_most(name, 200, "device.device")?;
    }
    schema::at_most(&device.language, 50, "device.language")?;
    if device.errors.len() > 20 {
        return Err(invalid("device.errors: Invalid length"));
    }
    for error in &device.errors {
        schema::at_most(error, 600, "device.errors")?;
    }
    Ok(())
}

/// `idParams`: a path id that isn't a UUID is a 404.
fn path_id(id: &str) -> Result<Uuid, ApiError> {
    schema::uuid(id, "id").ok().ok_or_else(not_found)
}

/// Off unless the instance takes feedback.
fn on(state: &AppRef) -> Result<(), ApiError> {
    if state.config.feedback {
        Ok(())
    } else {
        Err(not_found())
    }
}

/// `requireReader`: the instance takes feedback, and the caller reads the inbox.
async fn reader(state: &AppRef, caller: &Caller) -> Result<Access, ApiError> {
    on(state)?;
    let db = state.pool.get().await?;
    feedback::access(&db, &caller.session.user, caller.session.api_key_id)
        .await?
        .ok_or_else(|| refused(StatusCode::FORBIDDEN, "not_allowed"))
}

/// `no-store`, as the inbox's and the replies' answers set it.
fn no_store(mut res: Response) -> Response {
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// Runs `job` after the answer, logging its failure as TS's `void …catch(console.warn)` does.
fn later<F>(what: &'static str, job: F)
where
    F: Future<Output = Result<(), ApiError>> + Send + 'static,
{
    tokio::spawn(async move {
        if let Err(err) = job.await {
            tracing::warn!(error = %err, "{what} failed");
        }
    });
}

/// POST /api/feedback: a new thread. Signed in on this server, a person's account goes along
/// (its email for the reply); an agent or an API key sending feedback is nobody's feedback.
async fn create(
    state: &AppRef,
    limits: &Limits,
    client: &ClientInfo,
    headers: &HeaderMap,
    body: NewBody,
) -> Result<Response, ApiError> {
    let message = body.message.checked()?;
    let id_text = body.id;
    let id = schema::uuid(&id_text, "id")
        .ok()
        .ok_or_else(|| invalid("id: Invalid UUID"))?;
    schema::at_most(&body.locale, 20, "locale")?;
    if !matches!(body.mode.as_str(), "local" | "synced") {
        return Err(invalid("mode: Invalid type"));
    }
    if let Some(device) = &body.device {
        check_device(device)?;
    }
    let email = body.email.as_deref().map(schema::email).transpose()?;
    on(state)?;
    if !limits.sends.take(client.ip.as_deref().unwrap_or("unknown")) {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many"));
    }
    let found = state.current_session(headers).await?;
    let user = found
        .map(|c| c.session)
        .filter(|s| s.user.agent_of.is_none() && s.api_key_id.is_none())
        .map(|s| s.user.id);
    let thread = NewThread {
        id,
        key_hash: feedback::key_hash(&body.message.key),
        user_id: user,
        email: if user.is_some() { None } else { email },
        locale: body.locale,
        mode: body.mode,
        device: body.device,
    };
    let mut db = state.pool.get().await?;
    let made = feedback::create(&mut db, &state.data_key, &thread, &message).await?;
    drop(db);
    if made == Created::Taken {
        return Err(refused(StatusCode::CONFLICT, "conflict"));
    }
    if made == Created::New {
        let st = Arc::clone(state);
        later("feedback purge", async move {
            feedback::purge(&st.pool.get().await?).await
        });
        if let Some(mail) = state.mail.clone() {
            let st = Arc::clone(state);
            later("feedback notice", async move {
                let admins = feedback::admins(&st.pool.get().await?, &st.data_key).await?;
                let inbox = st
                    .config
                    .app_url
                    .join("/settings/feedback")
                    .map_err(|e| ApiError::Internal(e.to_string()))?;
                // Each admin's mail on its own, as `Promise.all`: one failing stops no other.
                for admin in admins {
                    let (mail, st, inbox) = (mail.clone(), Arc::clone(&st), inbox.clone());
                    later("feedback notice", async move {
                        templates::send_new_feedback(
                            &mail,
                            &st.config.app_url,
                            &admin.email,
                            &admin.locale,
                            inbox.as_str(),
                        )
                        .await
                        .map_err(|e| ApiError::Internal(e.to_string()))
                    });
                }
                Ok(())
            });
        }
    }
    let status = if made == Created::New {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(json!({ "id": id_text }))).into_response())
}

/// POST /api/feedback/threads/:id: the sender answers in one of their threads.
async fn answer(
    state: &AppRef,
    limits: &Limits,
    client: &ClientInfo,
    id: &str,
    body: LaterJson,
) -> Result<Response, ApiError> {
    // `idParams` before the body's validator.
    let id = path_id(id)?;
    let body: AnswerBody = body.parse()?;
    let message = body.message.checked()?;
    let message_id = schema::uuid(&body.message_id, "messageId")
        .ok()
        .ok_or_else(|| invalid("messageId: Invalid UUID"))?;
    on(state)?;
    if !limits.sends.take(client.ip.as_deref().unwrap_or("unknown")) {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many"));
    }
    let mut db = state.pool.get().await?;
    let hash = feedback::key_hash(&body.message.key);
    if feedback::answer(&mut db, &state.data_key, &id, &hash, message_id, &message).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// POST /api/feedback/replies: the sender's threads, by their key (in the body, not the URL:
/// URLs end up in logs).
async fn replies(
    state: &AppRef,
    limits: &Limits,
    client: &ClientInfo,
    body: &KeyBody,
) -> Result<Response, ApiError> {
    key(&body.key)?;
    on(state)?;
    if !limits.reads.take(client.ip.as_deref().unwrap_or("unknown")) {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many"));
    }
    let db = state.pool.get().await?;
    let threads =
        feedback::threads_for(&db, &state.data_key, &feedback::key_hash(&body.key)).await?;
    Ok(no_store(
        Json(json!({ "threads": threads })).into_response(),
    ))
}

/// GET /api/feedback/admin: Admin › Feedback, and the CLI's `ensydo feedback`.
async fn inbox(State(state): State<AppRef>, caller: Caller) -> Result<Response, ApiError> {
    reader(&state, &caller).await?;
    let db = state.pool.get().await?;
    let items = feedback::inbox(&db, &state.data_key).await?;
    Ok(no_store(Json(json!({ "items": items })).into_response()))
}

/// GET /api/feedback/admin/:id
async fn thread(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    reader(&state, &caller).await?;
    let id = path_id(&id)?;
    let db = state.pool.get().await?;
    let thread = feedback::thread(&db, &state.data_key, &id)
        .await?
        .ok_or_else(not_found)?;
    Ok(no_store(Json(thread).into_response()))
}

/// GET /api/feedback/admin/:id/screenshot/:message: a picture someone sent, never run as
/// anything else.
async fn screenshot(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, message)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    reader(&state, &caller).await?;
    let (id, message) = (path_id(&id)?, path_id(&message)?);
    let db = state.pool.get().await?;
    let shot = feedback::screenshot(&db, &state.data_key, &id, &message)
        .await?
        .ok_or_else(not_found)?;
    let media_type =
        HeaderValue::from_str(&shot.media_type).map_err(|e| ApiError::Internal(e.to_string()))?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, media_type),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, no-store"),
            ),
            (
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("default-src 'none'; sandbox"),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
        ],
        shot.data,
    )
        .into_response())
}

/// PUT /api/feedback/admin/:id/draft: agents draft (and admins, when they edit a draft before
/// sending it).
async fn set_draft(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    body: LaterJson,
) -> Result<Response, ApiError> {
    // The reader's gate and `idParams` before the body's validator.
    reader(&state, &caller).await?;
    let id = path_id(&id)?;
    let body: TextBody = body.parse()?;
    let text = trimmed(&body.text, TEXT_MAX, "text")?;
    let db = state.pool.get().await?;
    let user = caller.session.user.id;
    if feedback::set_draft(&db, &state.data_key, &id, Some(&text), &user).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// DELETE /api/feedback/admin/:id/draft
async fn drop_draft(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    reader(&state, &caller).await?;
    let id = path_id(&id)?;
    let db = state.pool.get().await?;
    let user = caller.session.user.id;
    if feedback::set_draft(&db, &state.data_key, &id, None, &user).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// `requireSender`: only an admin sends, as "Ensydo team".
async fn sender(state: &AppRef, caller: &Caller) -> Result<(), ApiError> {
    if reader(state, caller).await? == Access::Admin {
        Ok(())
    } else {
        Err(refused(StatusCode::FORBIDDEN, "not_allowed"))
    }
}

/// POST /api/feedback/admin/:id/reply: emailed to the address the thread has (account or typed
/// in).
async fn reply(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    body: LaterJson,
) -> Result<Response, ApiError> {
    // The reader's gate and `idParams` before the body's validator.
    sender(&state, &caller).await?;
    let id = path_id(&id)?;
    let body: TextBody = body.parse()?;
    let text = trimmed(&body.text, TEXT_MAX, "text")?;
    let mut db = state.pool.get().await?;
    let to = feedback::reply(
        &mut db,
        &state.data_key,
        &id,
        &text,
        &caller.session.user.id,
    )
    .await?
    .ok_or_else(not_found)?;
    if let (Some(mail), Some(email)) = (state.mail.clone(), to.email) {
        let st = Arc::clone(&state);
        later("feedback reply email", async move {
            templates::send_feedback_reply(&mail, &st.config.app_url, &email, &to.locale, &text)
                .await
                .map_err(|e| ApiError::Internal(e.to_string()))
        });
    }
    Ok(no_content())
}

/// POST /api/feedback/admin/:id/status: mark fixed in a version, close, or open again
/// (`FeedbackStatusSchema`).
async fn set_status(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    body: LaterJson,
) -> Result<Response, ApiError> {
    // The reader's gate and `idParams` before the body's validator.
    sender(&state, &caller).await?;
    let id = path_id(&id)?;
    let body: StatusBody = body.parse()?;
    let version = match body.status.as_str() {
        "fixed" => {
            let Some(Value::String(version)) = &body.version else {
                return Err(invalid("version: Invalid type"));
            };
            Some(trimmed(version, 30, "version")?)
        }
        "closed" | "open" => None,
        _ => return Err(invalid("status: Invalid type")),
    };
    let db = state.pool.get().await?;
    if feedback::set_status(&db, &id, &body.status, version.as_deref()).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// The feedback routes, with their limits.
///
/// # Errors
/// A route without a policy.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let limits = Arc::new(Limits {
        sends: RateLimiter::new(SENDS_PER_HOUR, HOUR),
        reads: RateLimiter::new(READS_PER_HOUR, HOUR),
    });
    let (l1, l2, l3) = (
        Arc::clone(&limits),
        Arc::clone(&limits),
        Arc::clone(&limits),
    );
    api.route_with_limit(
        "POST /api/feedback",
        FEEDBACK_BODY_LIMIT,
        move |State(state): State<AppRef>,
              client: ClientInfo,
              headers: HeaderMap,
              JsonBody(body): JsonBody<NewBody>| async move {
            create(&state, &l1, &client, &headers, body).await
        },
    )?
    .route_with_limit(
        "POST /api/feedback/threads/:id",
        FEEDBACK_BODY_LIMIT,
        move |State(state): State<AppRef>,
              client: ClientInfo,
              Path(id): Path<String>,
              body: LaterJson| async move { answer(&state, &l2, &client, &id, body).await },
    )?
    .route(
        "POST /api/feedback/replies",
        move |State(state): State<AppRef>,
              client: ClientInfo,
              JsonBody(body): JsonBody<KeyBody>| async move {
            replies(&state, &l3, &client, &body).await
        },
    )?
    .route("GET /api/feedback/admin", inbox)?
    .route("GET /api/feedback/admin/:id", thread)?
    .route(
        "GET /api/feedback/admin/:id/screenshot/:message",
        screenshot,
    )?
    .route("PUT /api/feedback/admin/:id/draft", set_draft)?
    .route("DELETE /api/feedback/admin/:id/draft", drop_draft)?
    .route("POST /api/feedback/admin/:id/reply", reply)?
    .route("POST /api/feedback/admin/:id/status", set_status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_as_valibot_checks_it() {
        for ok in ["", "QUJD", "QUI=", "QQ==", "a+/9"] {
            assert!(base64_shaped(ok), "{ok}");
        }
        for bad in ["QUJ", "Q===", "QU=D", "QUJD!", "QU-_"] {
            assert!(!base64_shaped(bad), "{bad}");
        }
    }

    #[test]
    fn texts_are_trimmed_and_counted_in_utf16() {
        assert_eq!(trimmed("  hi \n", 10, "t").ok().as_deref(), Some("hi"));
        assert!(trimmed("   ", 10, "t").is_err());
        assert!(trimmed(&"😀".repeat(5), 10, "t").is_ok());
        assert!(trimmed(&"😀".repeat(6), 10, "t").is_err());
    }

    #[test]
    fn the_screenshot_limit_is_tss() {
        assert_eq!(SCREENSHOT_BASE64_MAX, 2_796_204);
    }
}
