//! Port of the TS core's `agents.ts` (docs/decisions.md, "Agents"): identities owned by a
//! person, with no login of their own. The person's client makes an agent's master key and keeps
//! it in an `agent` record in their personal space, so the agent can be paired (again) with a
//! one-time code at any time. The server calls are the shell's ([`AgentsApi`]). Tests: `agents.test.ts` on the shim (the pairing's
//! bytes are `keys.rs`' and its fixtures').

use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::api_keys::{KeyRequest, api_key_name};
use crate::encoding::{from_base64, to_base64};
use crate::keys::{
    AgentOwner, AgentPairing, AgentPairingPayload, KeyError, NewAgentKey, SealedKey,
    derive_identity, generate_key, new_agent_key, new_agent_pairing, open_agent_pairing,
    open_api_key_name, record_ids,
};
use crate::merge::{Obj, set_fields};
use crate::nesting::{NestedList, RemoveError, Sharer, remove_from_list, take_waiting};
use crate::pq::derive_kem_identity;
use crate::random::Random;
use crate::repo::{Result, fail, fields_of, iso_string, str_field, truthy, type_of};
use crate::sharing::SharingError;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{SpaceKind, SpaceRole};

/// `AgentRecord`: one of the user's agents, as kept in their personal space.
pub struct AgentRecord {
    /// The agent's user ID.
    pub agent_id: String,
    /// What the user called it.
    pub name: String,
    /// Its master key.
    pub master_key: Zeroizing<Vec<u8>>,
}

/// What `newAgentKeys` returns: a new agent's master key and the identity public keys derived
/// from it (for POST /api/agents).
pub struct NewAgentKeys {
    /// The master key.
    pub master_key: Zeroizing<Vec<u8>>,
    /// X25519 public key, base64.
    pub public_key: String,
    /// X-Wing public key, base64.
    pub kem_public_key: String,
}

/// `newAgentKeys()`.
///
/// # Errors
/// Only if a key can't be derived (never for a fresh key).
pub fn new_agent_keys(rng: &mut impl Random) -> Result<NewAgentKeys, KeyError> {
    let master_key = Zeroizing::new(generate_key(rng).to_vec());
    let public_key = derive_identity(&master_key)?.public_key;
    let kem_public_key = derive_kem_identity(&master_key)?.public_key;
    Ok(NewAgentKeys {
        master_key,
        public_key,
        kem_public_key,
    })
}

/// The agent's record's place in the user's space.
async fn agent_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
) -> Result<RecordRef> {
    Ok(RecordRef {
        space_id: engine.personal_space().to_owned(),
        id: record_ids::agent(engine.id_key().await?.as_slice(), agent_id)?,
        key_id: "master".into(),
    })
}

/// `saveAgent(engine, agentId, name, masterKey?)`: keeps an agent (or a new name for it) in the
/// user's personal space.
///
/// # Errors
/// The engine's; `No key for agent …` for a new agent without `master_key`.
pub async fn save_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    name: &str,
    master_key: Option<&[u8]>,
) -> Result<()> {
    let r = agent_ref(engine, agent_id).await?;
    let clock = engine.edit_clock();
    let key = master_key.map(|k| Zeroizing::new(to_base64(k)));
    let changes = [
        ("name".to_owned(), Some(json!(name))),
        ("deletedAt".to_owned(), Some(Value::Null)),
    ];
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            if let Some(c) = c.filter(|c| type_of(c) == "agent") {
                return Ok(set_fields(c, &changes, &mut clock)?);
            }
            // `!key`: an empty key is none.
            let Some(key) = key.as_ref().filter(|k| !k.is_empty()) else {
                return Err(fail(format!("No key for agent {agent_id}")));
            };
            let mut fields = Obj::new();
            fields.insert("agentId".into(), json!(agent_id));
            fields.insert("name".into(), json!(name));
            fields.insert("key".into(), json!(key.as_str()));
            let mut out = Obj::new();
            out.insert("type".into(), json!("agent"));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await
}

/// `getAgent(engine, agentId)`: the agent's record, unless it's unknown here or was removed.
///
/// # Errors
/// The engine's; a key that isn't base64 (as `fromBase64` throws).
pub async fn get_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
) -> Result<Option<AgentRecord>> {
    let r = agent_ref(engine, agent_id).await?;
    let Some(p) = engine.personal_record(&r.id).await?.and_then(|r| r.payload) else {
        return Ok(None);
    };
    let f = fields_of(&p);
    if type_of(&p) != "agent" || truthy(f.get("deletedAt")) {
        return Ok(None);
    }
    let key = str_field(f, "key").unwrap_or("");
    Ok(Some(AgentRecord {
        agent_id: str_field(f, "agentId").unwrap_or("").to_owned(),
        name: str_field(f, "name").unwrap_or("").to_owned(),
        master_key: Zeroizing::new(from_base64(key).map_err(KeyError::from)?),
    }))
}

/// `forgetAgent(engine, agentId)`: after the server deleted the agent, its record is marked
/// removed (its key isn't needed). `now`: `currentDate()`, in ms, read when it's written.
///
/// # Errors
/// The engine's.
pub async fn forget_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    now: impl Fn() -> f64,
) -> Result<()> {
    let r = agent_ref(engine, agent_id).await?;
    let cur = engine.personal_record(&r.id).await?.and_then(|r| r.payload);
    if cur.as_ref().map(type_of) != Some("agent") {
        return Ok(());
    }
    let clock = engine.edit_clock();
    engine
        .write(&r, |c| {
            let Some(c) = c.filter(|c| type_of(c) == "agent") else {
                return Err(fail("No agent"));
            };
            let changes = [("deletedAt".to_owned(), Some(json!(iso_string(now())?)))];
            let mut clock = |p: &str| clock(p);
            Ok(set_fields(c, &changes, &mut clock)?)
        })
        .await
}

/// What a pairing or an agent key hands the agent (`pairingPayload`): its key and name, and its
/// owner's ID, email and public keys, so the agent pins its owner.
async fn pairing_payload<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    owner_id: &str,
    owner_email: Option<&str>,
) -> Result<AgentPairingPayload> {
    let Some(agent) = get_agent(engine, agent_id).await? else {
        return Err(fail(format!("Unknown agent {agent_id}")));
    };
    Ok(AgentPairingPayload {
        v: Default::default(),
        agent_id: agent_id.to_owned(),
        master_key: to_base64(&agent.master_key),
        name: agent.name,
        owner: AgentOwner {
            id: owner_id.to_owned(),
            email: owner_email.map(str::to_owned),
            public_key: engine.identity()?.public_key,
            kem_public_key: Some(engine.kem_identity()?.public_key),
        },
    })
}

/// `agentPairing(engine, agentId, owner)`: a one-time code for the agent (`keys.ts`
/// `newAgentPairing`): `code` for the agent's machine, `auth` and `sealed` for POST
/// /api/agents/:id/pairing.
///
/// # Errors
/// The engine's; `Unknown agent …`.
pub async fn agent_pairing<St: StorageAdapter, T: Transport, Sh: Shell>(
    rng: &mut impl Random,
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    owner_id: &str,
    owner_email: Option<&str>,
) -> Result<AgentPairing> {
    let pairing = pairing_payload(engine, agent_id, owner_id, owner_email).await?;
    let out = new_agent_pairing(rng, &pairing);
    // The key's base64 is wiped with the payload.
    drop(Zeroizing::new(pairing.master_key));
    Ok(out?)
}

/// The key `addAgentKey` makes (`keys.ts` `newAgentKey`), its name cut as an API key's
/// (`API_KEY_NAME_MAX`): `agent_key` to show once, the rest for POST /api/agents/:id/keys.
///
/// # Errors
/// The engine's; `Unknown agent …`.
pub async fn new_key_for_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    rng: &mut impl Random,
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    owner_id: &str,
    owner_email: Option<&str>,
    name: &str,
) -> Result<NewAgentKey> {
    let payload = pairing_payload(engine, agent_id, owner_id, owner_email).await?;
    let out = new_agent_key(rng, &payload, &api_key_name(name));
    drop(Zeroizing::new(payload.master_key));
    Ok(out?)
}

/// `AgentKeysApi`: the server call [`add_agent_key`] makes (packages/client implements it).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait AgentKeysApi {
    /// `create(agentId, key)`: keeps a new key for the agent (`too_many_api_keys` past the
    /// server's limit).
    ///
    /// # Errors
    /// What the call threw.
    async fn create(&self, agent_id: &str, key: KeyRequest<'_>) -> Result<()>;
}

/// `addAgentKey(engine, api, agentId, owner, name)`: makes a key for the agent
/// ([`new_key_for_agent`]), gives the server what it keeps, and returns its ID and the key (show
/// it once: it can't be had again).
///
/// # Errors
/// The engine's; `Unknown agent …`; the API's.
pub async fn add_agent_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    rng: &mut impl Random,
    engine: &SyncEngine<St, T, Sh>,
    api: &impl AgentKeysApi,
    agent_id: &str,
    owner_id: &str,
    owner_email: Option<&str>,
    name: &str,
) -> Result<(String, Zeroizing<String>)> {
    let mut key = new_key_for_agent(rng, engine, agent_id, owner_id, owner_email, name).await?;
    let agent_key = Zeroizing::new(std::mem::take(&mut key.agent_key));
    let sent = KeyRequest {
        id: &key.id,
        auth: &key.auth,
        sealed: &key.sealed,
        name: &key.name,
    };
    api.create(agent_id, sent).await?;
    Ok((key.id, agent_key))
}

/// The names of the agent's keys (`agentKeys`), each opened with the agent's master key, or
/// `None` where one doesn't open. `keys`: each key's ID and sealed name.
///
/// # Errors
/// The engine's; `Unknown agent …`.
pub async fn agent_key_names<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    agent_id: &str,
    keys: &[(String, SealedKey)],
) -> Result<Vec<Option<String>>> {
    let Some(agent) = get_agent(engine, agent_id).await? else {
        return Err(fail(format!("Unknown agent {agent_id}")));
    };
    Ok(keys
        .iter()
        .map(|(id, sealed)| open_api_key_name(&agent.master_key, id, sealed))
        .collect())
}

/// `openPairing(code, agentId, sealed)`: opens a pairing on the agent's machine, with the master
/// key decoded.
///
/// # Errors
/// [`KeyError::WrongAgentCode`] unless it was sealed with this code for `agent_id`.
pub fn open_pairing(
    code: &str,
    agent_id: &str,
    sealed: &SealedKey,
) -> Result<(AgentPairingPayload, Zeroizing<Vec<u8>>), KeyError> {
    let payload = open_agent_pairing(code, agent_id, sealed)?;
    let key = Zeroizing::new(from_base64(&payload.master_key)?);
    Ok((payload, key))
}

/// `AgentsApi`: the server calls the agent flows make (packages/client implements them).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait AgentsApi {
    /// `create(keys)`: registers a new agent by its public keys; returns its user ID.
    ///
    /// # Errors
    /// What the call threw.
    async fn create(&self, public_key: &str, kem_public_key: &str) -> Result<String>;
    /// `pair(agentId, auth, sealed)`: opens a pairing code (replaces an open one); returns when
    /// it expires (ISO).
    ///
    /// # Errors
    /// What the call threw.
    async fn pair(&self, agent_id: &str, auth: &str, sealed: &SealedKey) -> Result<String>;
    /// `remove(agentId)`: deletes the agent's account.
    ///
    /// # Errors
    /// What the call threw.
    async fn remove(&self, agent_id: &str) -> Result<()>;
}

/// `addAgent(engine, api, name)`: makes an agent: its keys, its account on the server, and its
/// record here. Returns its ID.
///
/// # Errors
/// The engine's and the API's.
pub async fn add_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    rng: &mut impl Random,
    engine: &SyncEngine<St, T, Sh>,
    api: &impl AgentsApi,
    name: &str,
) -> Result<String> {
    let keys = new_agent_keys(rng)?;
    let agent_id = api.create(&keys.public_key, &keys.kem_public_key).await?;
    save_agent(engine, &agent_id, name, Some(&keys.master_key)).await?;
    Ok(agent_id)
}

/// `connectAgent(engine, api, agentId, owner)`: a new one-time code for the agent, and when it
/// expires (ISO).
///
/// # Errors
/// The engine's and the API's.
pub async fn connect_agent<St: StorageAdapter, T: Transport, Sh: Shell>(
    rng: &mut impl Random,
    engine: &SyncEngine<St, T, Sh>,
    api: &impl AgentsApi,
    agent_id: &str,
    owner_id: &str,
    owner_email: Option<&str>,
) -> Result<(String, String)> {
    let AgentPairing { code, auth, sealed } =
        agent_pairing(rng, engine, agent_id, owner_id, owner_email).await?;
    let expires_at = api.pair(agent_id, &auth, &sealed).await?;
    Ok((code, expires_at))
}

/// `removeAgent(s, api, lists, agentId)`: removes an agent: out of every list it's in first
/// (each this user owns gets a new key, as after removing a member; those the agent owns become
/// this user's), then its account, then its record here. `lists`: this user's lists (only its
/// owner adds an agent). `now`: `currentDate()`.
///
/// # Errors
/// [`RemoveError`]: nesting.ts' `removeFromList`'s, the API's and the engine's.
pub async fn remove_agent<S: Sharer>(
    s: &S,
    api: &impl AgentsApi,
    lists: &[NestedList],
    agent_id: &str,
    now: impl Fn() -> f64,
) -> Result<(), RemoveError> {
    let spaces = s.engine().spaces().await.map_err(SharingError::from)?;
    for space in spaces {
        if space.kind != SpaceKind::List || space.members < 2 {
            continue;
        }
        // The agent's own list: an owner can't be taken out. The server hands it to this user, with
        // a mark for a new key, when the account goes. Keys the agent sent go with the account:
        // taken first.
        if space.owner.as_deref() == Some(agent_id) && space.role != SpaceRole::Owner {
            take_waiting(s, &space.id).await?;
            continue;
        }
        if space.role == SpaceRole::Viewer {
            continue;
        }
        remove_from_list(s, lists, &space.id, agent_id).await?;
    }
    api.remove(agent_id).await.map_err(SharingError::from)?;
    forget_agent(s.engine(), agent_id, now)
        .await
        .map_err(SharingError::from)?;
    Ok(())
}
