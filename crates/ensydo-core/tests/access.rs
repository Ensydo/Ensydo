//! Settings › External access (`features::access`, FBi7xRUQ) on a core whose store a [`World`]
//! keeps in memory and whose server it plays: a new API key goes to the server sealed (never the
//! key itself) and its name opens in the list; an agent is made, named in the user's space,
//! renamed and given a code and a key; revoking, signing out and removing call the server's
//! routes; and every flow tells one `Done`.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::access::{AccessOp, Call, CallKind, Event as AccessEvent, Outcome};
use ensydo_core::features::account::api::Failure;
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const ME: &str = "00000000-0000-4000-8000-0000000000a1";
const AGENT: &str = "00000000-0000-4000-8000-0000000000b7";
const NOW: i64 = 1_797_418_800_000;

struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    done: Vec<(Call, Outcome)>,
    /// What the server was sent: method, path and body.
    sent: Vec<(String, String, Value)>,
    /// The API keys the server keeps.
    keys: Vec<Value>,
    /// The agent keys the server keeps.
    agent_keys: Vec<Value>,
    /// The status the next POST gets (then 200 again).
    refuse: Option<(u16, &'static str)>,
    /// `PushSoon`s so far.
    pushes: usize,
}

impl World {
    fn new() -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            records: BTreeMap::new(),
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            done: Vec::new(),
            sent: Vec::new(),
            keys: Vec::new(),
            agent_keys: Vec::new(),
            refuse: None,
            pushes: 0,
        };
        w.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: ME.into(),
            before_merge: false,
        }));
        w.done.clear();
        w
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                other => panic!("not asked here: {other:?}"),
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn access(&mut self, e: AccessEvent) -> Outcome {
        self.done.clear();
        self.event(Event::Access(e));
        assert_eq!(self.done.len(), 1, "one Done: {:?}", self.done);
        self.done.remove(0).1
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Access(AccessOp::Done { call, result })) => {
                    self.done.push((call.clone(), result.clone()));
                }
                (None, Effect::Sync(SyncOp::PushSoon)) => self.pushes += 1,
                (None, _) => {}
            }
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            method, path, body, ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        let body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
        let method = serde_json::to_value(method)
            .unwrap()
            .as_str()
            .unwrap()
            .to_uppercase();
        self.sent.push((method.clone(), path.clone(), body.clone()));
        let at = "2026-12-16T10:00:00.000Z";
        let (status, out) = match (method.as_str(), path.as_str()) {
            ("POST", _) if self.refuse.is_some() => {
                let (status, code) = self.refuse.take().unwrap();
                (status, json!({ "error": code }))
            }
            ("GET", "/api-keys") => (200, json!({ "keys": self.keys })),
            ("POST", "/api-keys") => {
                let mut k = body.clone();
                k["createdAt"] = json!(at);
                k["lastUsedAt"] = Value::Null;
                self.keys.push(k);
                (201, json!({}))
            }
            ("POST", "/agents") => (201, json!({ "id": AGENT })),
            ("GET", "/agents") => (
                200,
                json!({ "agents": [{
                    "id": AGENT, "publicKey": "", "createdAt": at, "pairingExpiresAt": null,
                    "sessions": [{ "id": "s1", "createdAt": at, "lastSeenAt": at,
                                   "userAgent": "CLI" }],
                }]}),
            ),
            ("POST", p) if p.ends_with("/pairing") => {
                (200, json!({ "expiresAt": "2026-12-16T12:10:00.000Z" }))
            }
            ("GET", p) if p.ends_with("/keys") => (200, json!({ "keys": self.agent_keys })),
            ("POST", p) if p.ends_with("/keys") => {
                let mut k = body.clone();
                k["createdAt"] = json!(at);
                k["lastUsedAt"] = json!(at);
                self.agent_keys.push(k);
                (201, json!({}))
            }
            ("DELETE", _) => (204, Value::Null),
            _ => (404, json!({ "error": "not_found" })),
        };
        Answer::Response {
            status,
            body: serde_json::to_vec(&out).unwrap(),
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::BySpace { space_id } => records(&|r| r.space_id == *space_id),
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                records(&|_| true)
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records
                        .insert(row.record.id.clone(), row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf { key, value, .. } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::Remove { .. } => Answer::Done,
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            _ => Answer::Records { records: vec![] },
        }
    }

    /// The agent's record in the user's space: its name and whether it's removed.
    fn agent_record(&self) -> Option<(String, bool)> {
        self.records.values().find_map(|r| {
            let p = r.payload.as_ref()?;
            (p["type"] == "agent").then(|| {
                (
                    p["fields"]["name"].as_str().unwrap_or("").to_owned(),
                    p["fields"]["deletedAt"].is_string(),
                )
            })
        })
    }
}

fn failed(code: &str) -> Outcome {
    Outcome::Failed(Failure {
        status: Some(409),
        ..Failure::code(code)
    })
}

#[test]
fn an_api_key_is_made_sealed_shown_once_and_listed_with_its_name() {
    let mut w = World::new();
    let Outcome::KeyAdded { id, key } = w.access(AccessEvent::AddApiKey {
        now: NOW,
        name: "  Backup script \n".into(),
    }) else {
        panic!("no key")
    };
    assert!(key.expose().starts_with("ensydo_key_"), "an API key");
    let (method, path, body) = w.sent.last().unwrap().clone();
    assert_eq!((method.as_str(), path.as_str()), ("POST", "/api-keys"));
    assert_eq!(body["id"], json!(id));
    // The server gets neither the key nor the name in the clear.
    let sent = body.to_string();
    let secret = key.expose().strip_prefix("ensydo_key_").expect("a key");
    assert!(!sent.contains(secret));
    assert!(!sent.contains("Backup"));

    let Outcome::Keys { keys } = w.access(AccessEvent::ApiKeys { now: NOW }) else {
        panic!("no keys")
    };
    assert_eq!(keys.len(), 1);
    assert_eq!(keys[0].id, id);
    assert_eq!(keys[0].name.as_deref(), Some("Backup script"));
    assert!(!keys[0].used_ever);
    assert_eq!(keys[0].created.unwrap().count, 1, "an hour ago");

    assert_eq!(
        w.access(AccessEvent::RevokeApiKey {
            now: NOW,
            id: id.clone()
        }),
        Outcome::Done
    );
    assert_eq!(w.sent.last().unwrap().1, format!("/api-keys/{id}"));
}

#[test]
fn a_key_past_the_limit_or_without_a_fresh_sign_in_says_why() {
    let mut w = World::new();
    w.refuse = Some((409, "too_many_api_keys"));
    let out = w.access(AccessEvent::AddApiKey {
        now: NOW,
        name: "x".into(),
    });
    assert_eq!(out, failed("too_many_api_keys"));
    w.refuse = Some((403, "reauth_required"));
    let out = w.access(AccessEvent::AddApiKey {
        now: NOW,
        name: "x".into(),
    });
    assert_eq!(
        out,
        Outcome::Failed(Failure {
            status: Some(403),
            ..Failure::code("reauth_required")
        })
    );
}

#[test]
fn an_agent_is_added_named_renamed_paired_keyed_signed_out_and_removed() {
    let mut w = World::new();
    let out = w.access(AccessEvent::AddAgent {
        now: NOW,
        name: "Build bot".into(),
    });
    assert_eq!(out, Outcome::AgentAdded { id: AGENT.into() });
    assert_eq!(w.agent_record(), Some(("Build bot".into(), false)));
    assert_eq!(w.pushes, 1, "its key is only on this device");

    let Outcome::Agents { agents } = w.access(AccessEvent::Agents { now: NOW }) else {
        panic!("no agents")
    };
    assert_eq!(agents.len(), 1);
    assert_eq!(agents[0].name, "Build bot");
    assert_eq!(agents[0].sessions[0].id, "s1");
    assert_eq!(w.pushes, 1, "reading pushes nothing");

    w.access(AccessEvent::RenameAgent {
        now: NOW,
        agent: AGENT.into(),
        name: "CI".into(),
    });
    assert_eq!(w.agent_record(), Some(("CI".into(), false)));
    assert_eq!(w.pushes, 2);

    let Outcome::Paired { code, expires_at } = w.access(AccessEvent::ConnectAgent {
        now: NOW,
        agent: AGENT.into(),
        email: Some("ann@example.com".into()),
    }) else {
        panic!("no code")
    };
    assert!(!code.expose().is_empty());
    assert_eq!(expires_at, "2026-12-16T12:10:00.000Z");
    let (_, path, body) = w.sent.last().unwrap().clone();
    assert_eq!(path, format!("/agents/{AGENT}/pairing"));
    assert!(
        !body.to_string().contains(code.expose()),
        "the code stays here"
    );

    let Outcome::KeyAdded { id, key } = w.access(AccessEvent::AddAgentKey {
        now: NOW,
        agent: AGENT.into(),
        name: "laptop".into(),
        email: None,
    }) else {
        panic!("no key")
    };
    assert!(!key.expose().is_empty());
    let Outcome::Keys { keys } = w.access(AccessEvent::AgentKeys {
        now: NOW,
        agent: AGENT.into(),
    }) else {
        panic!("no keys")
    };
    assert_eq!(keys[0].id, id);
    assert_eq!(keys[0].name.as_deref(), Some("laptop"));
    assert!(keys[0].used_ever);

    w.access(AccessEvent::RevokeAgentKey {
        now: NOW,
        agent: AGENT.into(),
        id: id.clone(),
    });
    assert_eq!(
        w.sent.last().unwrap().1,
        format!("/agents/{AGENT}/keys/{id}")
    );
    w.access(AccessEvent::SignOutAgent {
        now: NOW,
        agent: AGENT.into(),
        session: Some("s1".into()),
    });
    assert_eq!(
        w.sent.last().unwrap().1,
        format!("/agents/{AGENT}/sessions/s1")
    );
    w.access(AccessEvent::CancelPairing {
        now: NOW,
        agent: AGENT.into(),
    });
    assert_eq!(w.sent.last().unwrap().0, "DELETE");

    let out = w.access(AccessEvent::RemoveAgent {
        now: NOW,
        agent: AGENT.into(),
    });
    assert_eq!(out, Outcome::Done);
    assert_eq!(
        w.sent.last().unwrap().clone(),
        ("DELETE".into(), format!("/agents/{AGENT}"), Value::Null)
    );
    assert_eq!(
        w.agent_record(),
        Some(("CI".into(), true)),
        "marked removed"
    );
}

#[test]
fn the_done_names_the_call_and_its_agent() {
    let op = AccessOp::Done {
        call: Call {
            call: CallKind::ConnectAgent,
            agent: Some("a1".into()),
        },
        result: Outcome::Paired {
            code: "abc".into(),
            expires_at: "x".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(&op).unwrap(),
        json!({"op":"done","call":{"call":"connectAgent","agent":"a1"},
               "result":{"outcome":"paired","code":"abc","expiresAt":"x"}})
    );
    let event: Event = serde_json::from_value(json!({
        "feature": "access", "event": "addApiKey", "now": 1, "name": "n"
    }))
    .unwrap();
    assert!(matches!(
        event,
        Event::Access(AccessEvent::AddApiKey { .. })
    ));
}

#[test]
fn without_an_open_engine_it_fails() {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([3; 32]),
        master_key: None,
    });
    let requests = core.update(Event::Access(AccessEvent::ApiKeys { now: NOW }));
    let done: Vec<_> = requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Access(AccessOp::Done { result, .. }) => Some(result.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(done, vec![Outcome::Failed(Failure::code("not_open"))]);
}

/// What the native app's Settings › API keys & agents tests read (apps/android/native/app/src/
/// test/resources/access-done.json, written anew with `UPDATE_FIXTURES=1`): the core's `Done` for
/// the user's keys, the agents (one connected on a machine) and a key past the limit.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_access_sample_is_the_cores() {
    let mut w = World::new();
    let done = |call, agent: Option<&str>, result| AccessOp::Done {
        call: Call {
            call,
            agent: agent.map(Into::into),
        },
        result,
    };
    w.access(AccessEvent::AddApiKey {
        now: NOW,
        name: "Backup script".into(),
    });
    let keys = w.access(AccessEvent::ApiKeys { now: NOW });
    w.access(AccessEvent::AddAgent {
        now: NOW,
        name: "Build bot".into(),
    });
    let agents = w.access(AccessEvent::Agents { now: NOW });
    w.refuse = Some((409, "too_many_api_keys"));
    let refused = w.access(AccessEvent::AddApiKey {
        now: NOW,
        name: "x".into(),
    });
    let ops = vec![
        done(CallKind::ApiKeys, None, keys),
        done(CallKind::Agents, None, agents),
        done(CallKind::AddApiKey, None, refused),
    ];
    let json = serde_json::to_string_pretty(&ops).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/access-done.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample access-done.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}
