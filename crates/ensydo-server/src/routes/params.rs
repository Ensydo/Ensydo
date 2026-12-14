//! Path parameters that must be ids: routes/context.ts `idParams` with `UuidSchema`, as an
//! extractor.

use std::collections::BTreeMap;

use axum::extract::{FromRequestParts, Path};
use http::request::Parts;
use uuid::Uuid;

use super::checks::{not_found, uuid};
use crate::error::ApiError;

/// Every path parameter of the route, each an id: `idParams(v.object({ id: UuidSchema, … }))`.
/// One that isn't is a 404 (`not_found`), before the body is read, as Hono runs `idParams`
/// before the body's validator.
#[derive(Debug, Clone)]
pub struct Ids(pub BTreeMap<String, Uuid>);

impl Ids {
    /// The parameter `name` (the route has it, or the extractor would have refused).
    ///
    /// # Errors
    /// A route that has no such parameter (a bug): answered as not found.
    pub fn get(&self, name: &str) -> Result<Uuid, ApiError> {
        self.0.get(name).copied().ok_or_else(not_found)
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Ids {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let Path(raw) = Path::<BTreeMap<String, String>>::from_request_parts(parts, state)
            .await
            .map_err(|_| not_found())?;
        raw.into_iter()
            .map(|(name, value)| uuid(&value).map(|id| (name, id)).ok_or_else(not_found))
            .collect::<Result<_, _>>()
            .map(Self)
    }
}
