//! The kernel's [`Sharer`] for the core: `packages/client`'s `sharingApi` (and the web's
//! `api.ts`) as [`ServerOp::Fetch`](crate::ServerOp::Fetch) requests, on the open engine.
//! Mirrors `ensydo-wasm`'s `bind/nesting.rs`, which maps the same answers from JS objects.

use std::rc::Rc;

use ensydo_kernel::account::{AccountApi as _, IncomingShare};
use ensydo_kernel::nesting::{
    LinkRole, MembersResponse, NestingState, PendingInvite, Person, ShareKeyRequest, ShareKind,
    Sharer,
};
use ensydo_kernel::sharing::SharingError;
use ensydo_kernel::sync::engine::{EngineError, SyncEngine};
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use ensydo_types::protocol::{SYNC_PROTOCOL, SpaceRole};
use serde_json::{Value, json};

use crate::features::account::api::{Api, Failure, user_of};
use crate::features::sync::Engine;
use crate::features::sync::host::{HostShell, HostStorage, HostTransport};

/// What the sharing flows work with: the open engine, this user, the per-engine
/// [`NestingState`] and the server.
pub struct CoreSharer {
    /// The open engine.
    pub engine: Rc<Engine>,
    /// This user's id.
    pub me: String,
    /// One per core: the key changes in progress and the rekey marks cleared.
    pub state: Rc<NestingState>,
    /// The server.
    pub api: Api,
}

/// A role as the API names it.
fn role_name(role: SpaceRole) -> &'static str {
    match role {
        SpaceRole::Owner => "owner",
        SpaceRole::Editor => "editor",
        SpaceRole::Viewer => "viewer",
    }
}

/// A role from the API's name for it (anything else: `None`).
pub(crate) fn role_of(json: &Value) -> Option<SpaceRole> {
    serde_json::from_value(json.clone()).ok()
}

/// `linkGroup`: shares a list with a group, its people to do what `role` says. The role the link
/// has on the server (`None` from one before the role).
pub(crate) async fn link_group(
    api: &Api,
    space_id: &str,
    group_id: &str,
    role: LinkRole,
) -> Result<LinkRole, EngineError> {
    let mut body = serde_json::Map::new();
    body.insert("group".into(), json!(group_id));
    if let Some(role) = role {
        body.insert("role".into(), json!(role_name(role)));
    }
    let path = format!("/spaces/{}/groups", enc(space_id));
    let answer = api
        .ok(Method::Post, &path, Some(&Value::Object(body)))
        .await
        .map_err(Failure::into_engine)?;
    Ok(answer.get("role").and_then(role_of))
}

/// The strings of an array (what isn't one is left out).
fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|v| v.as_str().map(str::to_owned))
        .collect()
}

/// A person of `MembersResponse` (`members` or `invited`).
fn person_of(json: &Value) -> Person {
    Person {
        user: user_of(json),
        role: json.get("role").and_then(role_of),
        direct: json.get("direct").and_then(Value::as_bool),
        groups: strings(json.get("groups")),
        invited_by: json
            .get("invitedBy")
            .and_then(Value::as_str)
            .map(str::to_owned),
        bundled: json.get("bundled").and_then(Value::as_bool) == Some(true),
    }
}

/// An entry of `MembersResponse.pending`.
fn pending_of(json: &Value) -> PendingInvite {
    PendingInvite {
        email: json
            .get("email")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        invited_by: json
            .get("invitedBy")
            .and_then(Value::as_str)
            .map(str::to_owned),
        role: json.get("role").and_then(role_of),
        user: json.get("user").filter(|u| u.is_object()).map(user_of),
    }
}

/// `MembersResponse` from the server's answer.
pub(crate) fn members_of(json: &Value) -> MembersResponse {
    let list = |key: &str| {
        json.get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
    };
    MembersResponse {
        members: list("members").iter().map(person_of).collect(),
        groups: strings(json.get("groups")),
        viewer_groups: strings(json.get("viewerGroups")),
        invited: list("invited").iter().map(person_of).collect(),
        pending: list("pending").iter().map(pending_of).collect(),
    }
}

/// Percent-encodes a query value (everything but the unreserved characters).
pub(crate) fn encode_query(value: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(b));
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

impl CoreSharer {
    /// A call that must succeed, as a kernel flow's failure.
    async fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, EngineError> {
        self.api
            .ok(method, path, body)
            .await
            .map_err(Failure::into_engine)
    }
}

impl Sharer for CoreSharer {
    type St = HostStorage;
    type T = HostTransport;
    type Sh = HostShell;

    fn engine(&self) -> &SyncEngine<HostStorage, HostTransport, HostShell> {
        &self.engine
    }

    fn me(&self) -> &str {
        &self.me
    }

    fn state(&self) -> &NestingState {
        &self.state
    }

    async fn members(&self, space_id: &str) -> Result<MembersResponse, EngineError> {
        let path = format!("/spaces/{}/members", enc(space_id));
        let (status, json) = self
            .api
            .fetch(Method::Get, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 => Ok(members_of(&json)),
            // A list the server doesn't know yet has just this user (the web's `load()`).
            404 => Ok(members_of(&json!({}))),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn share_key(&self, space_id: &str, req: &ShareKeyRequest) -> Result<(), EngineError> {
        let kind = match req.kind {
            ShareKind::Invite => "invite",
            ShareKind::Key => "key",
        };
        let mut body = serde_json::Map::new();
        body.insert("to".into(), json!(req.to));
        body.insert("kind".into(), json!(kind));
        body.insert("sealed".into(), json!(req.sealed));
        if let Some(group) = &req.group {
            body.insert("group".into(), json!(group));
        }
        if let Some(role) = req.role {
            body.insert("role".into(), json!(role_name(role)));
        }
        if let Some(version) = req.version {
            body.insert("version".into(), json!(version));
        }
        let body = Value::Object(body);
        self.call(
            Method::Post,
            &format!("/spaces/{}/shares", enc(space_id)),
            Some(&body),
        )
        .await
        .map(drop)
    }

    async fn remove_member(&self, space_id: &str, user_id: &str) -> Result<(), EngineError> {
        let path = format!("/spaces/{}/members/{}", enc(space_id), enc(user_id));
        self.call(Method::Delete, &path, None).await.map(drop)
    }

    fn has_set_role(&self) -> bool {
        true
    }

    async fn set_role(
        &self,
        space_id: &str,
        user_id: &str,
        role: SpaceRole,
    ) -> Result<(), EngineError> {
        let path = format!("/spaces/{}/members/{}", enc(space_id), enc(user_id));
        let body = json!({ "role": role_name(role) });
        self.call(Method::Put, &path, Some(&body)).await.map(drop)
    }

    async fn check_owner(&self, space_id: &str, user_id: &str) -> Result<(), EngineError> {
        let path = format!(
            "/spaces/{}/owner?to={}",
            enc(space_id),
            encode_query(user_id)
        );
        let (status, json) = self
            .api
            .fetch(Method::Get, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            // 404, 405: a server from before the check.
            200..300 | 404 | 405 => Ok(()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn make_owner(
        &self,
        space_id: &str,
        user_id: &str,
        version: u64,
    ) -> Result<(), EngineError> {
        let body = json!({ "protocol": SYNC_PROTOCOL, "to": user_id, "version": version });
        self.call(
            Method::Post,
            &format!("/spaces/{}/owner", enc(space_id)),
            Some(&body),
        )
        .await
        .map(drop)
    }

    async fn rekeyed(&self, space_id: &str, seen: &str) -> Result<(), EngineError> {
        let path = format!(
            "/spaces/{}/rekey?seen={}",
            enc(space_id),
            encode_query(seen)
        );
        let (status, json) = self
            .api
            .fetch(Method::Delete, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            // Cleared already (another device), or a newer mark that the next sync brings.
            200..300 | 404 => Ok(()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn shares(&self) -> Result<Vec<IncomingShare>, EngineError> {
        Ok(self.api.get_shares().await?.shares)
    }

    async fn accept_share(&self, id: &str) -> Result<(), EngineError> {
        self.api.accept_share(id).await.map(drop)
    }

    async fn decline_share(&self, id: &str) -> Result<(), EngineError> {
        self.api.decline_share(id).await
    }

    fn has_link_group(&self) -> bool {
        true
    }

    async fn link_group(
        &self,
        space_id: &str,
        group_id: &str,
        role: LinkRole,
    ) -> Result<LinkRole, EngineError> {
        link_group(&self.api, space_id, group_id, role).await
    }

    fn refused(&self, err: &SharingError) -> bool {
        matches!(
            err,
            SharingError::Engine(e) if matches!(Failure::status_of(e), Some(400 | 403 | 404))
        )
    }

    fn no_room(&self, err: &SharingError) -> bool {
        matches!(err, SharingError::Engine(e) if Failure::status_of(e) == Some(413))
    }

    fn newer_key(&self, err: &SharingError) -> bool {
        matches!(err, SharingError::Engine(e) if Failure::status_of(e) == Some(409))
    }
}
