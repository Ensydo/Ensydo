//! `agents.ts` on `ensydo-kernel`'s `agents`. The `AgentsApi` is the account binding's
//! [`JsApi`](super::account): what it throws reaches the caller as it is. `removeAgent` takes
//! nesting's [`JsSharer`].

use std::rc::Rc;

use ensydo_kernel::agents;
use ensydo_kernel::keys::SealedKey;
use ensydo_kernel::nesting::Sharer;
use ensydo_kernel::sync::engine::EngineError;
use wasm_bindgen::prelude::*;

use super::account::{JsApi, alone_with, with_engine};
use super::nesting::{JsSharer, lists_in, remove_error};
use super::sync::{SyncEngineJs, thrown_of};
use crate::convert::{bytes, from_js, get, object, opt_bytes, promise, to_js};
use crate::host::{self, HostRandom};

/// `{ masterKey, publicKey, kemPublicKey }`.
#[wasm_bindgen(js_name = "agents__newAgentKeys")]
pub fn new_agent_keys() -> js_sys::Promise {
    alone_with(JsValue::UNDEFINED, |api| async move {
        let keys = agents::new_agent_keys(&mut HostRandom).map_err(EngineError::from)?;
        object(&[
            ("masterKey", bytes(&keys.master_key)),
            ("publicKey", keys.public_key.into()),
            ("kemPublicKey", keys.kem_public_key.into()),
        ])
        .map_err(|e| api.keep(e))
    })
}

/// `saveAgent(engine, agentId, name, masterKey?)`
#[wasm_bindgen(js_name = "agents__saveAgent")]
pub fn save_agent(
    engine: &SyncEngineJs,
    agent_id: String,
    name: String,
    master_key: &JsValue,
) -> js_sys::Promise {
    let key = opt_bytes(master_key);
    with_engine(engine, JsValue::UNDEFINED, |e, _| async move {
        agents::save_agent(&e, &agent_id, &name, key.as_deref()).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `getAgent(engine, agentId)`: `{ agentId, name, masterKey }` or `null`.
#[wasm_bindgen(js_name = "agents__getAgent")]
pub fn get_agent(engine: &SyncEngineJs, agent_id: String) -> js_sys::Promise {
    with_engine(engine, JsValue::UNDEFINED, |e, api| async move {
        let Some(agent) = agents::get_agent(&e, &agent_id).await? else {
            return Ok(JsValue::NULL);
        };
        object(&[
            ("agentId", agent.agent_id.into()),
            ("name", agent.name.into()),
            ("masterKey", bytes(&agent.master_key)),
        ])
        .map_err(|err| api.keep(err))
    })
}

/// `forgetAgent(engine, agentId)`
#[wasm_bindgen(js_name = "agents__forgetAgent")]
pub fn forget_agent(engine: &SyncEngineJs, agent_id: String) -> js_sys::Promise {
    with_engine(engine, JsValue::UNDEFINED, |e, _| async move {
        agents::forget_agent(&e, &agent_id, host::now).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `owner`: `{ id, email }`.
fn owner_in(owner: &JsValue) -> Result<(String, Option<String>), JsValue> {
    let id = get(owner, "id")?.as_string().unwrap_or_default();
    Ok((id, get(owner, "email")?.as_string()))
}

/// `agentPairing(engine, agentId, owner)`: `{ code, auth, sealed }`.
#[wasm_bindgen(js_name = "agents__agentPairing")]
pub fn agent_pairing(engine: &SyncEngineJs, agent_id: String, owner: &JsValue) -> js_sys::Promise {
    let owner = owner_in(owner);
    with_engine(engine, JsValue::UNDEFINED, |e, api| async move {
        let (id, email) = owner.map_err(|err| api.keep(err))?;
        let p =
            agents::agent_pairing(&mut HostRandom, &e, &agent_id, &id, email.as_deref()).await?;
        let sealed = to_js(&p.sealed).map_err(|err| api.keep(err))?;
        object(&[
            ("code", p.code.into()),
            ("auth", p.auth.into()),
            ("sealed", sealed),
        ])
        .map_err(|err| api.keep(err))
    })
}

/// `addAgentKey(engine, api, agentId, owner, name)`: `{ id, agentKey }`. `api` is the TS
/// `AgentKeysApi`.
#[wasm_bindgen(js_name = "agents__addAgentKey")]
pub fn add_agent_key(
    engine: &SyncEngineJs,
    api: JsValue,
    agent_id: String,
    owner: &JsValue,
    name: String,
) -> js_sys::Promise {
    let owner = owner_in(owner);
    with_engine(engine, api, |e, api| async move {
        let (id, email) = owner.map_err(|err| api.keep(err))?;
        let key =
            agents::new_key_for_agent(&mut HostRandom, &e, &agent_id, &id, email.as_deref(), &name)
                .await?;
        let sent = (|| {
            object(&[
                ("id", key.id.clone().into()),
                ("auth", key.auth.clone().into()),
                ("sealed", to_js(&key.sealed)?),
                ("name", to_js(&key.name)?),
            ])
        })()
        .map_err(|err| api.keep(err))?;
        api.ask("create", &[&agent_id.into(), &sent]).await?;
        object(&[("id", key.id.into()), ("agentKey", key.agent_key.into())])
            .map_err(|err| api.keep(err))
    })
}

/// `agentKeys(engine, api, agentId)`: the agent's keys with their names, oldest first.
#[wasm_bindgen(js_name = "agents__agentKeys")]
pub fn agent_keys(engine: &SyncEngineJs, api: JsValue, agent_id: String) -> js_sys::Promise {
    with_engine(engine, api, |e, api| async move {
        let listed = js_sys::Array::from(&api.ask("list", &[&agent_id.clone().into()]).await?);
        let keys = listed
            .iter()
            .map(|k| -> Result<(String, SealedKey), JsValue> {
                let id = get(&k, "id")?.as_string().unwrap_or_default();
                Ok((id, from_js(get(&k, "name")?)?))
            })
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| api.keep(err))?;
        let names = agents::agent_key_names(&e, &agent_id, &keys).await?;
        let out = js_sys::Array::new();
        for (k, name) in listed.iter().zip(names) {
            // `{ ...k, name }`
            let copy = js_sys::Object::assign(&js_sys::Object::new(), &k.into());
            let name = name.map_or(JsValue::NULL, JsValue::from);
            js_sys::Reflect::set(&copy, &"name".into(), &name).map_err(|err| api.keep(err))?;
            out.push(&copy);
        }
        Ok(out.into())
    })
}

/// `openPairing(code, agentId, sealed)`: the payload and `key`.
#[wasm_bindgen(js_name = "agents__openPairing")]
pub fn open_pairing(code: String, agent_id: String, sealed: JsValue) -> js_sys::Promise {
    alone_with(JsValue::UNDEFINED, |api| async move {
        let sealed: SealedKey = from_js(sealed).map_err(|err| api.keep(err))?;
        let (payload, key) =
            agents::open_pairing(&code, &agent_id, &sealed).map_err(EngineError::from)?;
        let out = to_js(&payload).map_err(|err| api.keep(err))?;
        js_sys::Reflect::set(&out, &"key".into(), &bytes(&key)).map_err(|err| api.keep(err))?;
        Ok(out)
    })
}

/// `addAgent(engine, api, name)`: the new agent's ID.
#[wasm_bindgen(js_name = "agents__addAgent")]
pub fn add_agent(engine: &SyncEngineJs, api: JsValue, name: String) -> js_sys::Promise {
    with_engine(engine, api, |e, api| async move {
        Ok(agents::add_agent(&mut HostRandom, &e, api.as_ref(), &name)
            .await?
            .into())
    })
}

/// `connectAgent(engine, api, agentId, owner)`: `{ code, expiresAt }`.
#[wasm_bindgen(js_name = "agents__connectAgent")]
pub fn connect_agent(
    engine: &SyncEngineJs,
    api: JsValue,
    agent_id: String,
    owner: &JsValue,
) -> js_sys::Promise {
    let owner = owner_in(owner);
    with_engine(engine, api, |e, api| async move {
        let (id, email) = owner.map_err(|err| api.keep(err))?;
        let (code, expires_at) = agents::connect_agent(
            &mut HostRandom,
            &e,
            api.as_ref(),
            &agent_id,
            &id,
            email.as_deref(),
        )
        .await?;
        object(&[("code", code.into()), ("expiresAt", expires_at.into())])
            .map_err(|err| api.keep(err))
    })
}

/// `removeAgent(s, api, lists, agentId)`: `StillInListsError` as nesting's `removeFromList`.
#[wasm_bindgen(js_name = "agents__removeAgent")]
pub fn remove_agent(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    agent_id: String,
) -> js_sys::Promise {
    let lists = lists_in(lists);
    let s = JsSharer::new(s).map(Rc::new);
    promise(async move {
        let s = s?;
        let api = JsApi::new(api, thrown_of(s.engine()));
        let lists = lists?.0;
        match agents::remove_agent(&*s, &api, &lists, &agent_id, host::now).await {
            Ok(()) => Ok(JsValue::UNDEFINED),
            Err(err) => Err(remove_error(&s, err)?),
        }
    })
}
