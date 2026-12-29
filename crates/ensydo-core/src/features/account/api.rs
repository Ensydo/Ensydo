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

use ensydo_kernel::account::{AccountApi, IncomingShare, Meta, ShareKind, SharesResponse};
use ensydo_kernel::keys::LoginKeyPair;
use ensydo_kernel::legacy_labels::AllLoginKeys;
use ensydo_kernel::share_requests::ShareRequest;
use ensydo_kernel::sharing::UserInfo;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::shell::ShellError;
use ensydo_kernel::sync::storage::StorageAdapter;
use ensydo_kernel::sync::transport::{Method, encode_uri_component};
use ensydo_types::keys::{KeyBlob, KeysResponse, LoginParams};
use serde::Serialize;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::boundary::{Answer, ComputeOp, Computed, Effect, ServerOp};
use crate::features::account::{Password, ResetStep, Sensitive};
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
    /// For `unsynced`: how many changes haven't reached the server (the shell's "3 changes
    /// haven't been synced yet").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u64>,
    /// For a password reset's `checkReset` and `resetPassword`: the step it goes back to (the
    /// recovery key, the code, or the forgot form for a link that no longer works); none to stay.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<ResetStep>,
}

impl Failure {
    /// A failure with a code of the core's own (`wrong_password`, `keys_conflict`, …).
    #[must_use]
    pub fn code(code: &str) -> Self {
        Self {
            code: code.to_owned(),
            status: None,
            message: None,
            count: None,
            step: None,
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
            count: None,
            step: None,
        }
    }

    /// As the kernel's flows carry it: a shell error holding the code, read back by
    /// [`Self::from_engine`].
    #[must_use]
    pub fn into_engine(self) -> EngineError {
        let status = self
            .status
            .map(|s| format!("{STATUS}{s}"))
            .unwrap_or_default();
        EngineError::Shell(ShellError(format!("{PREFIX}{}{status}", self.code)))
    }

    /// The HTTP status a failure carried through a kernel flow ([`Self::into_engine`]), if it
    /// was one of ours and the server had answered.
    #[must_use]
    pub fn status_of(err: &EngineError) -> Option<u16> {
        match err {
            EngineError::Shell(ShellError(m)) => {
                m.strip_prefix(PREFIX)?.split_once(STATUS)?.1.parse().ok()
            }
            _ => None,
        }
    }

    /// The failure a kernel flow ended with: a code of ours back, else what it is.
    #[must_use]
    pub fn from_engine(err: &EngineError) -> Self {
        match err {
            EngineError::Shell(ShellError(m)) if m.starts_with(PREFIX) => {
                let rest = m.trim_start_matches(PREFIX);
                match rest.split_once(STATUS) {
                    Some((code, status)) => Self {
                        status: status.parse().ok(),
                        ..Self::code(code)
                    },
                    None => Self::code(rest),
                }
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

/// Between the code and the HTTP status of a [`Failure`] carried through a kernel flow.
const STATUS: &str = "@";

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

    /// From now on attachments are kept on this device only, as a local profile's are
    /// ([`crate::features::files::Event::Local`]).
    #[cfg(feature = "screens")]
    pub fn keep_files_here(&self) {
        self.bridge.local.set(true);
    }

    /// A notification besides the flow's end (a settings write's, for the screens and the sync).
    #[cfg(feature = "screens")]
    pub fn tell(&self, effect: Effect) {
        self.bridge.tell(effect);
    }

    /// Asks the shell for `effect` (a file's piece, [`crate::boundary::TransferOp`]).
    #[cfg(feature = "screens")]
    pub async fn ask(&self, effect: Effect, expects: Expects) -> Answer {
        self.bridge.ask(effect, expects).await
    }

    /// The session to send from now on (a login's token).
    pub fn sign_in(&self, token: &str) {
        *self.token.borrow_mut() = Some(Zeroizing::new(token.to_owned()));
    }

    /// A login password's keys, derived by the shell off the core's thread
    /// ([`Effect::Compute`]): `deriveAllLoginKeys`, or with `fresh` `newLoginKeys` on the default
    /// parameters.
    ///
    /// # Errors
    /// The derivation's code (`kdf_memory`, `failed`), or `cancelled` when the shell abandoned
    /// it.
    pub async fn login_keys(
        &self,
        email: &str,
        password: &Password,
        params: &LoginParams,
        fresh: bool,
    ) -> Result<AllLoginKeys, Failure> {
        let op = ComputeOp::LoginKeys {
            email: email.to_owned(),
            password: Sensitive::from(password.0.as_str()),
            params: *params,
            fresh,
        };
        match self
            .bridge
            .ask(Effect::Compute(op), Expects::Computed)
            .await
        {
            Answer::Computed(Computed::LoginKeys { now, kdf, old }) => Ok(AllLoginKeys {
                now: LoginKeyPair {
                    auth_key: now.auth_key.expose().to_owned(),
                    wrap_key: now.wrap_key.0.clone(),
                },
                kdf,
                old: old.map(|o| LoginKeyPair {
                    auth_key: o.auth_key.expose().to_owned(),
                    wrap_key: o.wrap_key.0.clone(),
                }),
            }),
            Answer::Computed(Computed::Failed { code, message }) => Err(Failure {
                code,
                status: None,
                message,
                count: None,
                step: None,
            }),
            _ => Err(Failure::code("cancelled")),
        }
    }

    /// A passkey ceremony, run by the shell ([`Effect::Passkey`]): the authenticator's answer as
    /// WebAuthn's JSON.
    ///
    /// # Errors
    /// The shell's code (`cancelled`, `none`, `exists`, `failed`).
    #[cfg(feature = "screens")]
    pub async fn passkey(
        &self,
        op: crate::features::account::passkeys::PasskeyOp,
    ) -> Result<Sensitive, Failure> {
        match self.bridge.ask(Effect::Passkey(op), Expects::Passkey).await {
            Answer::Passkey { response } => Ok(response),
            Answer::PasskeyFailed { code } => Err(Failure::code(match code.as_str() {
                "cancelled" | "none" | "exists" => code.as_str(),
                _ => "failed",
            })),
            _ => Err(Failure::code("failed")),
        }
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
            #[cfg(feature = "screens")]
            anonymous: false,
            #[cfg(feature = "screens")]
            server: None,
        };
        match self.bridge.ask(Effect::Server(op), Expects::Response).await {
            Answer::Response { status, body } => {
                let json = serde_json::from_slice(&body).unwrap_or(Value::Null);
                Ok((status, json))
            }
            _ => Err(Failure::code("unreachable")),
        }
    }

    /// Posts JSON without the session (`screens` feature): the anonymous usage statistics
    /// ([`crate::features::usage`]), which the server ties to no one, and feedback from someone
    /// not signed in where it goes ([`crate::features::feedback`]: `server`, another than the
    /// session's). The status, or `None` when nothing came back.
    #[cfg(feature = "screens")]
    pub async fn post_anonymous(
        &self,
        server: Option<&str>,
        path: &str,
        body: &Value,
    ) -> Option<u16> {
        let (status, _) = self.ask_anonymous(server, path, body).await?;
        Some(status)
    }

    /// [`Self::post_anonymous`], with the answer's JSON body (`null` when empty or not JSON).
    #[cfg(feature = "screens")]
    pub async fn ask_anonymous(
        &self,
        server: Option<&str>,
        path: &str,
        body: &Value,
    ) -> Option<(u16, Value)> {
        let op = ServerOp::Fetch {
            method: Method::Post,
            path: path.to_owned(),
            headers: vec![("content-type".to_owned(), "application/json".to_owned())],
            body: serde_json::to_vec(body).ok()?,
            anonymous: true,
            server: server.map(str::to_owned),
        };
        match self.bridge.ask(Effect::Server(op), Expects::Response).await {
            Answer::Response { status, body } => {
                Some((status, serde_json::from_slice(&body).unwrap_or(Value::Null)))
            }
            _ => None,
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
        let json = self.engine_ok(Method::Get, "/shares", None).await?;
        Ok(shares_of(&json))
    }
    async fn accept_share(&self, id: &str) -> Result<bool, EngineError> {
        let (status, json) = self
            .fetch(
                Method::Post,
                &format!("/shares/{}/accept", encode_uri_component(id)),
                None,
            )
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
            .fetch(
                Method::Delete,
                &format!("/shares/{}", encode_uri_component(id)),
                None,
            )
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

/// `answerShareRequest` (`packages/client`): `POST /shares/requests/:id/:answer`, false when the
/// request is gone (404). Native only: the web answers through its own client.
#[cfg(feature = "screens")]
impl ensydo_kernel::share_requests::ShareRequestApi for Api {
    async fn answer_share_request(
        &self,
        id: &str,
        answer: ensydo_kernel::share_requests::Answer,
    ) -> Result<bool, EngineError> {
        let path = format!(
            "/shares/requests/{}/{}",
            encode_uri_component(id),
            answer.as_str()
        );
        let (status, json) = self
            .fetch(Method::Post, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 => Ok(true),
            404 => Ok(false),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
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

/// A user as the server gives one (`UserInfo`): `id`, `email`, `publicKey`, `kemPublicKey`.
pub(crate) fn user_of(json: &Value) -> UserInfo {
    let text = |key: &str| json.get(key).and_then(Value::as_str).map(str::to_owned);
    UserInfo {
        id: text("id").unwrap_or_default(),
        email: text("email"),
        public_key: text("publicKey").unwrap_or_default(),
        kem_public_key: text("kemPublicKey"),
    }
}

/// `GET /shares`: the shares, and the share requests of a server without user discovery.
fn shares_of(json: &Value) -> SharesResponse {
    let list = |key: &str| {
        json.get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
    };
    SharesResponse {
        shares: shares_from(list("shares")),
        requests: requests_from(list("requests"), "spaceId"),
    }
}

fn text_of(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// Shares as the server lists them (`GET /shares`, a group invitation's).
pub(crate) fn shares_from(shares: &[Value]) -> Vec<IncomingShare> {
    shares
        .iter()
        .map(|s| IncomingShare {
            id: text_of(s, "id"),
            space_id: text_of(s, "spaceId"),
            kind: match s.get("kind").and_then(Value::as_str) {
                Some("invite") => ShareKind::Invite,
                Some("key") => ShareKind::Key,
                Some("profile") => ShareKind::Profile,
                _ => ShareKind::Other,
            },
            from: user_of(s.get("from").unwrap_or(&Value::Null)),
            sealed: text_of(s, "sealed"),
            viewer: s.get("role").and_then(Value::as_str) == Some("viewer"),
        })
        .collect()
}

/// Requests as the server lists them, `space` naming what each is for (`spaceId`; `groupId` in
/// `GET /groups`).
pub(crate) fn requests_from(requests: &[Value], space: &str) -> Vec<ShareRequest> {
    requests
        .iter()
        .map(|r| ShareRequest {
            id: text_of(r, "id"),
            space_id: text_of(r, space),
            from: user_of(r.get("from").unwrap_or(&Value::Null)),
            expires_at: text_of(r, "expiresAt"),
            accepted: r.get("accepted").and_then(Value::as_bool) == Some(true),
        })
        .collect()
}
