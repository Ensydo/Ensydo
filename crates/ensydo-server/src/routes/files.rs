//! Attachments: encrypted files, per list (routes/files.ts; the work is in [`crate::files`]).

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use super::keys::is_uuid;
use super::schema::objects;
use crate::error::ApiError;
use crate::files::{self, Copy, Files, Upload};
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, no_content};

/// Files asked about at a time (core's restoreFiles asks 500).
const MAX_ASKED: usize = 500;

/// fileRoutes.
///
/// # Errors
/// A route without a policy.
pub(super) fn routes(api: Api) -> Result<Api, BuildError> {
    // `streamedBody`: put_file stops the stream at the file size limit itself, with its own
    // answer (`too_large`).
    api.route_with_limit("PUT /api/spaces/:space/files/:id", usize::MAX, put_file)?
        .route("GET /api/spaces/:space/files/:id", get_file)?
        .route("DELETE /api/spaces/:space/files/:id", delete_file)?
        .route("POST /api/spaces/:space/files/:id/copy", copy_file)?
        .route("POST /api/files/missing", missing_files)
}

/// `filesOn`: without FILES_DIR, attachments are off.
fn files_on(state: &AppRef) -> Result<&Arc<Files>, ApiError> {
    state
        .files
        .as_ref()
        .ok_or(ApiError::refused(StatusCode::NOT_FOUND, "files_off"))
}

/// With billing on, a list whose owner's plan doesn't sync takes no new files: 402 `sync_paused`.
async fn paused(state: &AppRef, user: Uuid, space: Uuid) -> Result<(), ApiError> {
    if state.config.billing.is_none() {
        return Ok(());
    }
    let db = state.pool.get().await?;
    let now = jiff::Timestamp::now().as_millisecond();
    if crate::billing::paused_spaces(&**db, user, &[space], now)
        .await?
        .contains(&space)
    {
        return Err(ApiError::refused(
            StatusCode::PAYMENT_REQUIRED,
            "sync_paused",
        ));
    }
    Ok(())
}

/// `UuidSchema` on one value: a UUID, any case.
fn uuid(value: &str, name: &str) -> Result<Uuid, ApiError> {
    if !is_uuid(value) {
        return Err(ApiError::Invalid(format!("{name}: Invalid UUID")));
    }
    Uuid::parse_str(value).map_err(|_| ApiError::Invalid(format!("{name}: Invalid UUID")))
}

/// `FileParams`: the list and the file, both UUIDs (paths are IDs only).
fn params((space, id): &(String, String)) -> Result<(Uuid, Uuid), ApiError> {
    Ok((uuid(space, "space")?, uuid(id, "id")?))
}

/// PUT /api/spaces/:space/files/:id?item=
async fn put_file(
    State(state): State<AppRef>,
    caller: Caller,
    Path(path): Path<(String, String)>,
    Query(query): Query<BTreeMap<String, String>>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, ApiError> {
    let (space, id) = params(&path)?;
    let item = uuid(query.get("item").map_or("", String::as_str), "item")?;
    let cfg = files_on(&state)?;
    paused(&state, caller.session.user.id, space).await?;
    let length = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let upload = Upload {
        space,
        id,
        item,
        user: caller.session.user.id,
        length,
    };
    files::put_file(&state.pool, cfg, upload, body).await?;
    Ok(no_content())
}

/// GET /api/spaces/:space/files/:id
async fn get_file(
    State(state): State<AppRef>,
    caller: Caller,
    Path(path): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (space, id) = params(&path)?;
    let file = files::get_file(
        &state.pool,
        files_on(&state)?,
        space,
        id,
        caller.session.user.id,
    )
    .await?;
    let mut res = (StatusCode::OK, file.stream).into_response();
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(file.size));
    // A file never changes under its ID.
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(res)
}

/// DELETE /api/spaces/:space/files/:id?item= (the record it was removed from; apps before 073 send
/// none)
async fn delete_file(
    State(state): State<AppRef>,
    caller: Caller,
    Path(path): Path<(String, String)>,
    Query(query): Query<BTreeMap<String, String>>,
) -> Result<Response, ApiError> {
    let (space, id) = params(&path)?;
    let item = query
        .get("item")
        .map(|item| uuid(item, "item"))
        .transpose()?;
    files::delete_file(
        &state.pool,
        files_on(&state)?,
        space,
        id,
        item,
        caller.session.user.id,
    )
    .await?;
    Ok(no_content())
}

#[derive(Deserialize)]
struct CopyBody {
    from: String,
    item: String,
    /// The file it's a copy of, when that's another ID (a duplicate's); else `:id`.
    source: Option<String>,
}

/// POST /api/spaces/:space/files/:id/copy
async fn copy_file(
    State(state): State<AppRef>,
    caller: Caller,
    Path(path): Path<(String, String)>,
    JsonBody(body): JsonBody<CopyBody>,
) -> Result<Response, ApiError> {
    let (space, id) = params(&path)?;
    let copy = Copy {
        from: uuid(&body.from, "from")?,
        item: uuid(&body.item, "item")?,
        source: body
            .source
            .as_deref()
            .map(|s| uuid(s, "source"))
            .transpose()?
            .unwrap_or(id),
        space,
        id,
        user: caller.session.user.id,
    };
    paused(&state, copy.user, space).await?;
    let cfg = files_on(&state)?;
    files::copy_file_to(&state.pool, cfg, copy).await?;
    Ok(no_content())
}

#[derive(Deserialize)]
struct FileRef {
    space: String,
    id: String,
}

#[derive(Deserialize)]
struct MissingBody {
    #[serde(deserialize_with = "objects")]
    files: Vec<FileRef>,
}

/// POST /api/files/missing
async fn missing_files(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<MissingBody>,
) -> Result<Response, ApiError> {
    if body.files.len() > MAX_ASKED {
        return Err(ApiError::Invalid(format!(
            "files: Invalid length: Expected <={MAX_ASKED} but received {}",
            body.files.len()
        )));
    }
    let asked = body
        .files
        .iter()
        .map(|f| Ok((uuid(&f.space, "space")?, uuid(&f.id, "id")?)))
        .collect::<Result<Vec<_>, ApiError>>()?;
    files_on(&state)?;
    let db = state.pool.get().await?;
    let missing = files::missing_files(&**db, caller.session.user.id, &asked).await?;
    let missing: Vec<_> = missing
        .iter()
        .map(|(space, id)| json!({ "space": space.to_string(), "id": id.to_string() }))
        .collect();
    Ok(axum::Json(json!({ "missing": missing })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_params_are_uuids() {
        let id = "0190A6F2-7B7C-7CC2-8F6E-3A1B2C3D4E5F".to_owned();
        let (space, file) = params(&(id.clone(), id.clone())).unwrap();
        assert_eq!(space.to_string(), id.to_lowercase());
        assert_eq!(file, space);
        assert!(params(&(id, "../../etc".into())).is_err());
    }

    #[test]
    fn asked_files_are_objects() {
        let id = "0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f";
        let body = |file: serde_json::Value| {
            serde_json::from_value::<MissingBody>(json!({ "files": [file] })).is_ok()
        };
        assert!(body(json!({ "space": id, "id": id })));
        assert!(!body(json!([id, id])));
    }
}
