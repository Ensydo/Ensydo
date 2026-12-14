//! The API's error answers, as app.ts and the routes give them: `{"error": "<code>"}` with the
//! status, and `{"error": "internal"}` (500) for anything unexpected, logged without its
//! request's contents.

use axum::Json;
use axum::response::{IntoResponse, Response};
use http::StatusCode;

/// A refusal or a failure a handler returns: app.ts `onError` and the routes' `c.json({ error })`.
#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    /// A refusal the client is meant to read: its status and code (`{ error: code }`).
    #[error("{code} ({status})")]
    Refused {
        /// The HTTP status.
        status: StatusCode,
        /// The `error` code clients match on.
        code: &'static str,
    },
    /// A request body over its limit: Hono's `bodyLimit` answers `Payload Too Large` as text.
    #[error("payload too large")]
    TooLarge,
    /// A body that isn't JSON: hono/validator's `Malformed JSON in request body` (400, text).
    #[error("malformed JSON")]
    MalformedJson,
    /// A body that doesn't match its schema: @hono/valibot-validator's 400 (`success: false`
    /// with the issues).
    #[error("invalid body: {0}")]
    Invalid(String),
    /// Anything else: logged, answered `{ error: 'internal' }` (500).
    #[error("internal: {0}")]
    Internal(String),
}

impl ApiError {
    /// A refusal with its status and code.
    #[must_use]
    pub const fn refused(status: StatusCode, code: &'static str) -> Self {
        Self::Refused { status, code }
    }
}

/// A JSON error answer: `c.json({ error: code }, status)`.
#[must_use]
pub fn error_json(status: StatusCode, code: &str) -> Response {
    (status, Json(serde_json::json!({ "error": code }))).into_response()
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        match self {
            Self::Refused { status, code } => error_json(status, code),
            Self::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "Payload Too Large").into_response(),
            Self::MalformedJson => {
                (StatusCode::BAD_REQUEST, "Malformed JSON in request body").into_response()
            }
            Self::Invalid(message) => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "success": false,
                    "issues": [{ "kind": "schema", "message": message }],
                })),
            )
                .into_response(),
            Self::Internal(message) => {
                tracing::error!(error = %message, "request failed");
                error_json(StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
        }
    }
}

impl From<crate::db::DbError> for ApiError {
    fn from(err: crate::db::DbError) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<tokio_postgres::Error> for ApiError {
    fn from(err: tokio_postgres::Error) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<deadpool_postgres::PoolError> for ApiError {
    fn from(err: deadpool_postgres::PoolError) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<crate::data_key::DataKeyError> for ApiError {
    fn from(err: crate::data_key::DataKeyError) -> Self {
        Self::Internal(format!("data key: {err}"))
    }
}
