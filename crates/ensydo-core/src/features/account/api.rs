//! The account flows' server calls as [`ServerOp::Fetch`] requests: `packages/client`'s
//! `accountApi` and the web's `api.ts` (`loginParams`, `passwordLogin`, `changePassword`, …),
//! with the kernel's [`AccountApi`] on top. JSON in and out; the shell sends each request as it
//! is, under the API's base.
//!
//! The session: the web's cookie is the browser's. Elsewhere the token a login answers with is
//! the session, and the shell sends it with every request (`Authorization: Bearer`). Until the
//! shell has it (the flow that signs in tells it at its end), the flow sends it itself.

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::account::{AccountApi, Meta, SharesResponse};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::shell::ShellError;
use ensydo_kernel::sync::storage::StorageAdapter;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::keys::{KeyBlob, KeysResponse};
use serde::Serialize;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::boundary::{Answer, Effect, ServerOp};
use crate::features::sync::host::{Bridge, Expects, HostStorage};

/// `SYNC_PROTOCOL`, sent with the identity as the web's `putIdentity` does.
use ensydo_types::protocol::SYNC_PROTOCOL;

/// What a call failed with, as a code the shell words (the web's `PasswordError` and its
/// siblings): the body's `error` (`invalid_credentials`, `email_taken`, `reauth_required`, …),
/// `too_many_attempts` for a 429, `unreachable` when nothing came back, `http_<status>`
/// otherwise.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    /// The code.
    pub code: String,
    /// The HTTP status, when the server answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    /// For `failed`: what went wrong, for developers (never content or keys).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl Failure {
    /// A failure with a code of the core's own (`wrong_password`, `keys_conflict`, …).
    #[must_use]
    pub fn code(code: &str) -> Self {
        Self {
            code: code.to_owned(),
            status: None,
            message: None,
        }
    }

    /// The failure of a server answer that isn't a success: `passwordError(res)`.
    #[must_use]
    pub fn of(status: u16, body: &Value) -> Self {
        let code = if status == 429 {
            "too_many_attempts".to_owned()
        } else {
            body.get("error")
                .and_then(Value::as_str)
                .map_or_else(|| format!("http_{status}"), str::to_owned)
        };
        Self {
            code,
            status: Some(status),
            message: None,
        }
    }

    /// As the kernel's flows carry it: a shell error holding the code, read back by
    /// [`Self::from_engine`].
    #[must_use]
    pub fn into_engine(self) -> EngineError {
        EngineError::Shell(ShellError(format!("{PREFIX}{}", self.code)))
    }

    /// The failure a kernel flow ended with: a code of ours back, else what it is.
    #[must_use]
    pub fn from_engine(err: &EngineError) -> Self {
        match err {
            EngineError::Shell(ShellError(m)) if m.starts_with(PREFIX) => {
                Self::code(m.trim_start_matches(PREFIX))
            }
            EngineError::Key(ensydo_kernel::keys::KeyError::WrongPassphrase) => {
                Self::code("wrong_password")
            }
            EngineError::Locked => Self::code("locked"),
            other => Self {
                message: Some(other.to_string()),
                ..Self::code("failed")
            },
        }
    }
}

/// Marks a [`Failure`] carried through a kernel flow as a [`ShellError`].
const PREFIX: &str = "account:";

/// The server, for the account flows: JSON requests over the bridge. Its `Debug` leaves the
/// token out.
pub struct Api {
    bridge: Rc<Bridge>,
    /// The session the flow signed in with, sent until the shell has it.
    token: RefCell<Option<Zeroizing<String>>>,
    /// Warnings for developers (never content or keys), told when the flow ends.
    pub warnings: RefCell<Vec<String>>,
}

impl std::fmt::Debug for Api {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Api")
            .field("signed_in", &self.token.borrow().is_some())
            .finish_non_exhaustive()
    }
}

impl Api {
    /// The API over `bridge`.
    #[must_use]
    pub fn new(bridge: Rc<Bridge>) -> Self {
        Self {
            bridge,
            token: RefCell::new(None),
            warnings: RefCell::new(Vec::new()),
        }
    }

    /// The session to send from now on (a login's token).
    pub fn sign_in(&self, token: &str) {
        *self.token.borrow_mut() = Some(Zeroizing::new(token.to_owned()));
    }

    /// Sends a request; the status and the JSON body (`null` when empty or not JSON).
    ///
    /// # Errors
    /// `unreachable` when nothing came back.
    pub async fn fetch(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(u16, Value), Failure> {
        let mut headers = Vec::new();
        if let Some(token) = self.token.borrow().as_ref() {
            headers.push((
                "authorization".to_owned(),
                format!("Bearer {}", token.as_str()),
            ));
        }
        let body = match body {
            Some(json) => {
                headers.push(("content-type".to_owned(), "application/json".to_owned()));
                serde_json::to_vec(json).map_err(|_| Failure::code("encode"))?
            }
            None => Vec::new(),
        };
        let op = ServerOp::Fetch {
            method,
            path: path.to_owned(),
            headers,
            body,
        };
        match self.bridge.ask(Effect::Server(op), Expects::Response).await {
            Answer::Response { status, body } => {
                let json = serde_json::from_slice(&body).unwrap_or(Value::Null);
                Ok((status, json))
            }
            _ => Err(Failure::code("unreachable")),
        }
    }

    /// [`Self::fetch`], with anything but a 2xx as its [`Failure`].
    ///
    /// # Errors
    /// The failure.
    pub async fn ok(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, Failure> {
        let (status, json) = self.fetch(method, path, body).await?;
        if (200..300).contains(&status) {
            Ok(json)
        } else {
            Err(Failure::of(status, &json))
        }
    }

    /// [`Self::ok`] for a kernel flow.
    async fn engine_ok(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, EngineError> {
        self.ok(method, path, body)
            .await
            .map_err(Failure::into_engine)
    }
}

impl AccountApi for Api {
    async fn get_keys(&self) -> Result<Option<KeysResponse>, EngineError> {
        let (status, json) = self
            .fetch(Method::Get, "/keys", None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            404 => Ok(None),
            200 => serde_json::from_value(json)
                .map(Some)
                .map_err(|_| Failure::code("bad_answer").into_engine()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
    async fn put_keys(&self, blob: &KeyBlob, rev: u64) -> Result<Option<u64>, EngineError> {
        let body = json!({ "blob": blob, "rev": rev });
        let (status, json) = self
            .fetch(Method::Put, "/keys", Some(&body))
            .await
            .map_err(Failure::into_engine)?;
        match status {
            409 => Ok(None),
            200 => json
                .get("rev")
                .and_then(Value::as_u64)
                .map(Some)
                .ok_or_else(|| Failure::code("bad_answer").into_engine()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
    async fn get_session_key(&self) -> Result<Option<String>, EngineError> {
        let (status, json) = self
            .fetch(Method::Get, "/session/key", None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200 => Ok(json.get("key").and_then(Value::as_str).map(str::to_owned)),
            404 => Ok(None),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
    async fn put_session_key(&self, key: &str) -> Result<(), EngineError> {
        let body = json!({ "key": key });
        self.engine_ok(Method::Put, "/session/key", Some(&body))
            .await
            .map(drop)
    }
    async fn put_identity(
        &self,
        public_key: &str,
        kem_public_key: &str,
    ) -> Result<(), EngineError> {
        let body = json!({
            "publicKey": public_key,
            "kemPublicKey": kem_public_key,
            "protocol": SYNC_PROTOCOL,
        });
        self.engine_ok(Method::Put, "/identity", Some(&body))
            .await
            .map(drop)
    }
    async fn get_shares(&self) -> Result<SharesResponse, EngineError> {
        Err(Failure::code("not_in_core_yet").into_engine())
    }
    async fn accept_share(&self, id: &str) -> Result<bool, EngineError> {
        let (status, json) = self
            .fetch(Method::Post, &format!("/shares/{id}/accept"), None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 => Ok(true),
            404 => Ok(false),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
    async fn decline_share(&self, id: &str) -> Result<(), EngineError> {
        let (status, json) = self
            .fetch(Method::Delete, &format!("/shares/{id}"), None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 | 404 => Ok(()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
    fn warn(&self, message: &str) {
        self.warnings.borrow_mut().push(message.to_owned());
    }
}

/// The device's meta values ([`Meta`]) through the store's requests.
#[derive(Debug)]
pub struct DeviceMeta(pub HostStorage);

impl Meta for DeviceMeta {
    async fn get_meta(&self, key: &str) -> Result<Option<String>, EngineError> {
        Ok(self.0.get_meta(key).await?)
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<(), EngineError> {
        Ok(self.0.set_meta(key, value).await?)
    }
}
