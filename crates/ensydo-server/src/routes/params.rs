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

/// A path parameter as Hono gives it (`tryDecode(…, decodeURIComponent)`): decoded, or when that
/// throws, each run of `%XX` that decodes on its own, the rest as it came. axum's `Path` refuses
/// such a parameter (400) where Hono's route goes on with it. `raw` is the parameter as the URL
/// has it.
pub fn hono_param(raw: &str) -> String {
    if !raw.contains('%') {
        return raw.to_owned();
    }
    if let Some(decoded) = crate::config::js::decode_uri_component(raw) {
        return decoded;
    }
    let bytes = raw.as_bytes();
    let escape = |i: usize| {
        bytes.get(i) == Some(&b'%')
            && bytes.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
            && bytes.get(i + 2).is_some_and(u8::is_ascii_hexdigit)
    };
    let mut out = String::with_capacity(raw.len());
    let (mut i, mut plain) = (0, 0);
    while i < bytes.len() {
        if escape(i) {
            let start = i;
            while escape(i) {
                i += 3;
            }
            let run = raw.get(start..i).unwrap_or_default();
            out.push_str(raw.get(plain..start).unwrap_or_default());
            match crate::config::js::decode_uri_component(run) {
                Some(decoded) => out.push_str(&decoded),
                None => out.push_str(run),
            }
            plain = i;
        } else {
            i += 1;
        }
    }
    out.push_str(raw.get(plain..).unwrap_or_default());
    out
}

#[cfg(test)]
mod tests {
    use super::hono_param;

    #[test]
    fn parameters_decode_as_hono_s_try_decode() {
        assert_eq!(hono_param("plain"), "plain");
        assert_eq!(hono_param("a%20b%2Fc"), "a b/c");
        assert_eq!(hono_param("%C3%A9"), "é");
        // `%FF` alone is no UTF-8: kept, the runs around it decoded.
        assert_eq!(hono_param("%FF.apk"), "%FF.apk");
        assert_eq!(hono_param("%41 %FF %C3%A9"), "A %FF é");
        assert_eq!(hono_param("100%"), "100%");
        assert_eq!(hono_param("%zz%41"), "%zzA");
    }
}
