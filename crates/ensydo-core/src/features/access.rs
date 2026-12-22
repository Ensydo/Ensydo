//! Settings › External access (FBi7xRUQ): the user's API keys, their agents (adding one, pairing
//! it with a one-time code, renaming, signing it out, removing it) and each agent's keys. Mirrors
//! the web's `api-keys.svelte.ts` and `agents.svelte.ts` (`ApiKeyList.svelte`,
//! `AgentList.svelte`), `packages/client`'s `apiKeysApi`, `agentKeysApi` and `agentsApi` for the
//! server calls, and `ReauthDialog.svelte`'s password for the fresh sign-in a new key or agent
//! needs. The writes are the kernel's own flows, the ones the web calls too (DR-2):
//! [`add_api_key`], [`agents::add_agent`], [`agents::connect_agent`], [`agents::save_agent`],
//! [`agents::add_agent_key`] and [`agents::remove_agent`].
//!
//! Like the sharing flows these are futures on the core's executor that need the open engine
//! (the keys are sealed with the master key, the agents' own keys live in the user's space): a
//! flow fails with `not_open` when there is none. Their server calls are
//! [`crate::ServerOp::Fetch`] requests ([`Api`]). Each ends with one notification,
//! [`AccessOp::Done`], holding its [`Outcome`]. A new key and a pairing code are
//! [`Sensitive`]: shown once, never in `Debug`.

use std::rc::Rc;

use ensydo_kernel::agents::{self, AgentKeysApi, AgentsApi};
use ensydo_kernel::api_keys::{ApiKeysApi, KeyRequest, add_api_key};
use ensydo_kernel::keys::SealedKey;
use ensydo_kernel::nesting::RemoveError;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::ago::{Ago, ago};
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::{Api, Failure};
use crate::features::account::devices::{DeviceName, device_name};
use crate::features::account::{Password, Sensitive, login_params};
use crate::features::sharing::{self, lists_of, sharing_failure};
use crate::features::sync::host::Bridge;
use crate::features::sync::{Engine, Host};

/// What the shell asks of this feature. Each carries the time (ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The user's API keys (`apiKeys`): [`Outcome::Keys`].
    ApiKeys {
        /// The time.
        now: i64,
    },
    /// A new API key named `name` (`addApiKey`): [`Outcome::KeyAdded`], the key to show once.
    /// Without a fresh sign-in it fails with `reauth_required` ([`Event::Reauth`], then again).
    AddApiKey {
        /// The time.
        now: i64,
        /// Its name (trimmed, cut at 100 characters).
        name: String,
    },
    /// Revokes an API key: it and every session made with it end.
    RevokeApiKey {
        /// The time.
        now: i64,
        /// The key.
        id: String,
    },
    /// The user's agents, with the names kept in their space (`agents.load`):
    /// [`Outcome::Agents`].
    Agents {
        /// The time.
        now: i64,
    },
    /// A new agent named `name` (`addAgent`): its keys, its account on the server and its
    /// record here; [`Outcome::AgentAdded`]. Needs a fresh sign-in, like a key.
    AddAgent {
        /// The time.
        now: i64,
        /// Its name.
        name: String,
    },
    /// A new name for the agent, kept in the user's space only (`saveAgent`).
    RenameAgent {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
        /// Its new name.
        name: String,
    },
    /// A new one-time code for the agent (`connectAgent`), replacing an open one:
    /// [`Outcome::Paired`]. Needs a fresh sign-in.
    ConnectAgent {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
        /// The user's address, which the agent pins with their id (`app.me.email`).
        #[serde(default)]
        email: Option<String>,
    },
    /// Closes the agent's open code (`cancelPairing`).
    CancelPairing {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
    },
    /// Signs the agent out everywhere, or on the machine of `session` only.
    SignOutAgent {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
        /// One of its sessions; none: all of them.
        #[serde(default)]
        session: Option<String>,
    },
    /// Removes the agent (`removeAgent`): out of every list it's in (each gets a new key), then
    /// its account, then its record here.
    RemoveAgent {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
    },
    /// The agent's keys (`agentKeys`): [`Outcome::Keys`].
    AgentKeys {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
    },
    /// A new key for the agent (`addAgentKey`): [`Outcome::KeyAdded`]. Needs a fresh sign-in.
    AddAgentKey {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
        /// Its name.
        name: String,
        /// The user's address, as [`Event::ConnectAgent`]'s.
        #[serde(default)]
        email: Option<String>,
    },
    /// Revokes one of the agent's keys.
    RevokeAgentKey {
        /// The time.
        now: i64,
        /// The agent.
        agent: String,
        /// The key.
        id: String,
    },
    /// The fresh sign-in a new key, agent or code needs (`ReauthDialog`'s password: the login
    /// key goes to `POST /auth/password/verify`): [`Outcome::Reauthed`], or
    /// `invalid_credentials` for a wrong password.
    Reauth {
        /// The time.
        now: i64,
        /// The account's address.
        email: String,
        /// Its password.
        password: Password,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::ApiKeys { now }
            | Self::AddApiKey { now, .. }
            | Self::RevokeApiKey { now, .. }
            | Self::Agents { now }
            | Self::AddAgent { now, .. }
            | Self::RenameAgent { now, .. }
            | Self::ConnectAgent { now, .. }
            | Self::CancelPairing { now, .. }
            | Self::SignOutAgent { now, .. }
            | Self::RemoveAgent { now, .. }
            | Self::AgentKeys { now, .. }
            | Self::AddAgentKey { now, .. }
            | Self::RevokeAgentKey { now, .. }
            | Self::Reauth { now, .. } => *now,
        }
    }

    fn call(&self) -> Call {
        let (call, agent) = match self {
            Self::ApiKeys { .. } => (CallKind::ApiKeys, None),
            Self::AddApiKey { .. } => (CallKind::AddApiKey, None),
            Self::RevokeApiKey { .. } => (CallKind::RevokeApiKey, None),
            Self::Agents { .. } => (CallKind::Agents, None),
            Self::AddAgent { .. } => (CallKind::AddAgent, None),
            Self::RenameAgent { agent, .. } => (CallKind::RenameAgent, Some(agent)),
            Self::ConnectAgent { agent, .. } => (CallKind::ConnectAgent, Some(agent)),
            Self::CancelPairing { agent, .. } => (CallKind::CancelPairing, Some(agent)),
            Self::SignOutAgent { agent, .. } => (CallKind::SignOutAgent, Some(agent)),
            Self::RemoveAgent { agent, .. } => (CallKind::RemoveAgent, Some(agent)),
            Self::AgentKeys { agent, .. } => (CallKind::AgentKeys, Some(agent)),
            Self::AddAgentKey { agent, .. } => (CallKind::AddAgentKey, Some(agent)),
            Self::RevokeAgentKey { agent, .. } => (CallKind::RevokeAgentKey, Some(agent)),
            Self::Reauth { .. } => (CallKind::Reauth, None),
        };
        Call {
            call,
            agent: agent.cloned(),
        }
    }
}

/// Which event an [`AccessOp::Done`] is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CallKind {
    /// [`Event::ApiKeys`]
    ApiKeys,
    /// [`Event::AddApiKey`]
    AddApiKey,
    /// [`Event::RevokeApiKey`]
    RevokeApiKey,
    /// [`Event::Agents`]
    Agents,
    /// [`Event::AddAgent`]
    AddAgent,
    /// [`Event::RenameAgent`]
    RenameAgent,
    /// [`Event::ConnectAgent`]
    ConnectAgent,
    /// [`Event::CancelPairing`]
    CancelPairing,
    /// [`Event::SignOutAgent`]
    SignOutAgent,
    /// [`Event::RemoveAgent`]
    RemoveAgent,
    /// [`Event::AgentKeys`]
    AgentKeys,
    /// [`Event::AddAgentKey`]
    AddAgentKey,
    /// [`Event::RevokeAgentKey`]
    RevokeAgentKey,
    /// [`Event::Reauth`]
    Reauth,
}

/// Which event an [`AccessOp::Done`] is for, and its agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    /// The event.
    pub call: CallKind,
    /// The agent it was about, if one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
}

/// One API key (the user's or an agent's), as the list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyRow {
    /// The key, for revoking it.
    pub id: String,
    /// Its name; none when it doesn't open here (made under another master key), or empty.
    pub name: Option<String>,
    /// When it was made; none for just now.
    pub created: Option<Ago>,
    /// It was used to log in.
    pub used_ever: bool,
    /// When it was last used; none for just now (or never: [`Self::used_ever`]).
    pub used: Option<Ago>,
}

/// One machine an agent is signed in on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    /// The session, for [`Event::SignOutAgent`].
    pub id: String,
    /// Where (`deviceLabel`'s case).
    pub name: DeviceName,
    /// When it was last active; none for just now.
    pub active: Option<Ago>,
}

/// One agent, as the list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRow {
    /// Its user id.
    pub id: String,
    /// What the user called it (empty: "Unnamed agent").
    pub name: String,
    /// Each machine it's signed in on.
    pub sessions: Vec<AgentSession>,
    /// An open code waits (until when, ISO).
    pub pairing_expires_at: Option<String>,
}

/// How an access flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// [`Event::ApiKeys`], [`Event::AgentKeys`]: the keys, oldest first.
    Keys {
        /// The rows.
        keys: Vec<KeyRow>,
    },
    /// [`Event::AddApiKey`], [`Event::AddAgentKey`]: the new key, to show once.
    KeyAdded {
        /// Its id.
        id: String,
        /// The key itself.
        key: Sensitive,
    },
    /// [`Event::Agents`]: the agents, in the server's order.
    Agents {
        /// The rows.
        agents: Vec<AgentRow>,
    },
    /// [`Event::AddAgent`]: the new agent's id (the shell connects it next).
    AgentAdded {
        /// Its id.
        id: String,
    },
    /// [`Event::ConnectAgent`]: the code (for `ensydo login <server> --agent <code>`) and when it
    /// expires (ISO).
    Paired {
        /// The one-time code.
        code: Sensitive,
        /// When it expires.
        expires_at: String,
    },
    /// Done, with nothing to show: a revoke, a rename, a sign-out, a removal, a closed code.
    Done,
    /// [`Event::Reauth`]: the session counts as freshly signed in.
    Reauthed,
    /// It failed: `not_open`, `reauth_required`, `too_many_api_keys`, `too_many_agents`,
    /// `invalid_credentials`, `still_in_lists`, `unreachable`, the server's.
    Failed(Failure),
}

/// The feature's notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AccessOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
}

/// Handles an event: starts its flow on the host's executor, behind an `Open` in progress, and
/// runs it as far as it goes.
pub fn update(sharing: &sharing::State, host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    // These change the agent's record, which holds its master key: until it's pushed, only this
    // device has it.
    let writes = matches!(
        event,
        Event::AddAgent { .. } | Event::RenameAgent { .. } | Event::RemoveAgent { .. }
    );
    let bridge = host.bridge();
    let flows = sharing.flows();
    host.spawn_with_engine(move |engine| async move {
        let result = match engine {
            None => Outcome::Failed(Failure::code("not_open")),
            Some(engine) => run(&flows, engine, &bridge, event)
                .await
                .unwrap_or_else(Outcome::Failed),
        };
        // Failed too: the record may be written and only the server's part be missing.
        let push = writes && result != Outcome::Failed(Failure::code("not_open"));
        bridge.tell(Effect::Access(AccessOp::Done { call, result }));
        if push {
            bridge.tell(Effect::Sync(SyncOp::PushSoon));
        }
    });
    host.run_tasks(fx);
}

/// The server's API for the kernel's flows: [`Api`] with each call's failure carried as the
/// engine's error ([`Failure::into_engine`]).
struct Server<'a>(&'a Api);

impl Server<'_> {
    async fn ok(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, EngineError> {
        self.0
            .ok(method, path, body)
            .await
            .map_err(Failure::into_engine)
    }
}

/// A sealed value as JSON.
fn sealed_json(s: &SealedKey) -> Result<Value, EngineError> {
    serde_json::to_value(s).map_err(|_| Failure::code("encode").into_engine())
}

/// `{ id, auth, sealed, name }`.
fn key_body(key: &KeyRequest<'_>) -> Result<Value, EngineError> {
    Ok(json!({
        "id": key.id,
        "auth": key.auth,
        "sealed": sealed_json(key.sealed)?,
        "name": sealed_json(key.name)?,
    }))
}

impl ApiKeysApi for Server<'_> {
    async fn create(&self, key: KeyRequest<'_>) -> Result<(), EngineError> {
        self.ok(Method::Post, "/api-keys", Some(&key_body(&key)?))
            .await
            .map(drop)
    }
}

impl AgentKeysApi for Server<'_> {
    async fn create(&self, agent_id: &str, key: KeyRequest<'_>) -> Result<(), EngineError> {
        let path = format!("/agents/{}/keys", enc(agent_id));
        self.ok(Method::Post, &path, Some(&key_body(&key)?))
            .await
            .map(drop)
    }
}

impl AgentsApi for Server<'_> {
    async fn create(&self, public_key: &str, kem_public_key: &str) -> Result<String, EngineError> {
        let body = json!({ "publicKey": public_key, "kemPublicKey": kem_public_key });
        let json = self.ok(Method::Post, "/agents", Some(&body)).await?;
        text(&json, "id")
    }

    async fn pair(
        &self,
        agent_id: &str,
        auth: &str,
        sealed: &SealedKey,
    ) -> Result<String, EngineError> {
        let path = format!("/agents/{}/pairing", enc(agent_id));
        let body = json!({ "auth": auth, "sealed": sealed_json(sealed)? });
        let json = self.ok(Method::Post, &path, Some(&body)).await?;
        text(&json, "expiresAt")
    }

    async fn remove(&self, agent_id: &str) -> Result<(), EngineError> {
        gone_ok(self.0, &format!("/agents/{}", enc(agent_id)))
            .await
            .map_err(Failure::into_engine)
    }
}

/// A string field of an answer; `bad_answer` without it.
fn text(json: &Value, field: &str) -> Result<String, EngineError> {
    str_of(json, field)
        .map(str::to_owned)
        .ok_or_else(|| Failure::code("bad_answer").into_engine())
}

/// A DELETE that is done when it went or was gone already (204, 404), as the web's API takes it.
async fn gone_ok(api: &Api, path: &str) -> Result<(), Failure> {
    let (status, json) = api.fetch(Method::Delete, path, None).await?;
    match status {
        200..300 | 404 => Ok(()),
        _ => Err(Failure::of(status, &json)),
    }
}

/// The items of an answer's array field.
fn items<'a>(json: &'a Value, field: &str) -> &'a [Value] {
    json.get(field)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn str_of<'a>(json: &'a Value, field: &str) -> Option<&'a str> {
    json.get(field).and_then(Value::as_str)
}

#[expect(
    clippy::cast_precision_loss,
    reason = "a time in ms is well inside f64's exact integers"
)]
fn ms(now: i64) -> f64 {
    now as f64
}

/// A key's sealed name, if the answer has one.
fn sealed_name(k: &Value) -> Option<SealedKey> {
    serde_json::from_value(k.get("name")?.clone()).ok()
}

/// The keys of an answer (`{ keys: ApiKeyInfo[] }`), with `names` (by position) opened.
fn key_rows(json: &Value, now: i64, names: Vec<Option<String>>) -> Vec<KeyRow> {
    let now = ms(now);
    items(json, "keys")
        .iter()
        .zip(names.into_iter().chain(std::iter::repeat(None)))
        .map(|(k, name)| {
            let used_at = str_of(k, "lastUsedAt");
            KeyRow {
                id: str_of(k, "id").unwrap_or_default().to_owned(),
                name: name.filter(|n| !n.is_empty()),
                created: str_of(k, "createdAt").and_then(|c| ago(c, now)),
                used_ever: used_at.is_some(),
                used: used_at.and_then(|u| ago(u, now)),
            }
        })
        .collect()
}

/// The engine's error as the flow's failure.
fn engine_failure(err: &EngineError) -> Failure {
    Failure::from_engine(err)
}

#[expect(
    clippy::too_many_lines,
    reason = "one arm per event, each a call or two"
)]
async fn run(
    flows: &sharing::Flows,
    engine: Rc<Engine>,
    bridge: &Rc<Bridge>,
    event: Event,
) -> Result<Outcome, Failure> {
    let now = event.now();
    let api = Api::new(Rc::clone(bridge));
    let server = Server(&api);
    let me = engine.personal_space().to_owned();
    match event {
        Event::ApiKeys { .. } => {
            let json = api.ok(Method::Get, "/api-keys", None).await?;
            let mut names = Vec::new();
            for k in items(&json, "keys") {
                let id = str_of(k, "id").unwrap_or_default();
                names.push(match sealed_name(k) {
                    Some(s) => engine
                        .api_key_name(id, &s)
                        .map_err(|e| engine_failure(&e))?,
                    None => None,
                });
            }
            Ok(Outcome::Keys {
                keys: key_rows(&json, now, names),
            })
        }
        Event::AddApiKey { name, .. } => {
            let (id, key) = add_api_key(&engine, &server, &name)
                .await
                .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::KeyAdded {
                id,
                key: Sensitive(key),
            })
        }
        Event::RevokeApiKey { id, .. } => {
            gone_ok(&api, &format!("/api-keys/{}", enc(&id))).await?;
            Ok(Outcome::Done)
        }
        Event::Agents { .. } => {
            let json = api.ok(Method::Get, "/agents", None).await?;
            let mut rows = Vec::new();
            for a in items(&json, "agents") {
                let id = str_of(a, "id").unwrap_or_default().to_owned();
                let kept = agents::get_agent(&engine, &id)
                    .await
                    .map_err(|e| engine_failure(&e))?;
                let sessions = items(a, "sessions")
                    .iter()
                    .map(|s| AgentSession {
                        id: str_of(s, "id").unwrap_or_default().to_owned(),
                        name: device_name(str_of(s, "userAgent")),
                        active: str_of(s, "lastSeenAt").and_then(|l| ago(l, ms(now))),
                    })
                    .collect();
                rows.push(AgentRow {
                    name: kept.map(|k| k.name).unwrap_or_default(),
                    id,
                    sessions,
                    pairing_expires_at: str_of(a, "pairingExpiresAt").map(str::to_owned),
                });
            }
            Ok(Outcome::Agents { agents: rows })
        }
        Event::AddAgent { name, .. } => {
            let id = agents::add_agent(&mut ShellRandom(&engine.shell), &engine, &server, &name)
                .await
                .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::AgentAdded { id })
        }
        Event::RenameAgent { agent, name, .. } => {
            agents::save_agent(&engine, &agent, &name, None)
                .await
                .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::Done)
        }
        Event::ConnectAgent { agent, email, .. } => {
            let (code, expires_at) = agents::connect_agent(
                &mut ShellRandom(&engine.shell),
                &engine,
                &server,
                &agent,
                &me,
                email.as_deref(),
            )
            .await
            .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::Paired {
                code: Sensitive::from(code),
                expires_at,
            })
        }
        Event::CancelPairing { agent, .. } => {
            let path = format!("/agents/{}/pairing", enc(&agent));
            // As the web's `cancelPairing`: whatever the answer, the code is closed for the user.
            api.fetch(Method::Delete, &path, None).await?;
            Ok(Outcome::Done)
        }
        Event::SignOutAgent { agent, session, .. } => {
            let path = match session {
                Some(s) => format!("/agents/{}/sessions/{}", enc(&agent), enc(&s)),
                None => format!("/agents/{}/sessions", enc(&agent)),
            };
            gone_ok(&api, &path).await?;
            Ok(Outcome::Done)
        }
        Event::RemoveAgent { agent, .. } => {
            let s = flows.sharer(Rc::clone(&engine), bridge);
            let lists = lists_of(&s).await?;
            match agents::remove_agent(&s, &server, &lists, &agent, move || ms(now)).await {
                Ok(()) => Ok(Outcome::Done),
                Err(RemoveError::StillInLists { lists, .. }) => Err(Failure {
                    message: Some(lists.join(",")),
                    ..Failure::code("still_in_lists")
                }),
                Err(RemoveError::Sharing(e)) => Err(sharing_failure(&e)),
            }
        }
        Event::AgentKeys { agent, .. } => {
            let path = format!("/agents/{}/keys", enc(&agent));
            let json = api.ok(Method::Get, &path, None).await?;
            let mut sealed = Vec::new();
            let mut at = Vec::new();
            for (i, k) in items(&json, "keys").iter().enumerate() {
                if let Some(s) = sealed_name(k) {
                    sealed.push((str_of(k, "id").unwrap_or_default().to_owned(), s));
                    at.push(i);
                }
            }
            let opened = agents::agent_key_names(&engine, &agent, &sealed)
                .await
                .map_err(|e| engine_failure(&e))?;
            let mut names = vec![None; items(&json, "keys").len()];
            for (i, n) in at.into_iter().zip(opened) {
                if let Some(slot) = names.get_mut(i) {
                    *slot = n;
                }
            }
            Ok(Outcome::Keys {
                keys: key_rows(&json, now, names),
            })
        }
        Event::AddAgentKey {
            agent, name, email, ..
        } => {
            let (id, key) = agents::add_agent_key(
                &mut ShellRandom(&engine.shell),
                &engine,
                &server,
                &agent,
                &me,
                email.as_deref(),
                &name,
            )
            .await
            .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::KeyAdded {
                id,
                key: Sensitive(key),
            })
        }
        Event::RevokeAgentKey { agent, id, .. } => {
            gone_ok(&api, &format!("/agents/{}/keys/{}", enc(&agent), enc(&id))).await?;
            Ok(Outcome::Done)
        }
        Event::Reauth {
            email, password, ..
        } => {
            let params = login_params(&api, &email).await?;
            let keys = api.login_keys(&email, &password, &params, false).await?;
            let mut body = Map::new();
            body.insert("password".into(), keys.now.auth_key.clone().into());
            if let Some(old) = &keys.old {
                body.insert("oldPassword".into(), old.auth_key.clone().into());
            }
            api.ok(
                Method::Post,
                "/auth/password/verify",
                Some(&Value::Object(body)),
            )
            .await?;
            Ok(Outcome::Reauthed)
        }
    }
}
