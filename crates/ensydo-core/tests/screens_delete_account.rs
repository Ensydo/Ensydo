//! Delete account ([`ScreenKey::DeleteAccount`]): which shared lists the user owns must be handed
//! over or deleted, who could take each, and what the delete sends, as `DeleteAccount.svelte`
//! (`delete-account.ts`) works them out: the fixture's vectors, then the screen in a small shell
//! that answers storage from memory and the server from members answers the test sets.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::Handover;
use ensydo_core::features::sharing::Member;
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::delete_account::{DeleteAccount, owned_lists, pick_of};
use ensydo_core::screens::members::{Fetch, People};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Input, Request, Secrets, ServerOp, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::protocol::SpaceInfo;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const T0: i64 = 1_765_000_000_000;
const ME: &str = "u1";

fn member(v: &Value) -> Member {
    Member {
        id: v["id"].as_str().unwrap().to_owned(),
        email: v["email"].as_str().map(str::to_owned),
        public_key: String::new(),
        kem_public_key: None,
        agent_of: v["agentOf"].as_str().map(str::to_owned),
        role: None,
        direct: None,
        groups: Vec::new(),
        invited_by: None,
        key_status: None,
    }
}

/// The web's picks (list → member, "" deletes it) as the screen key's.
fn picks_of(v: &Value) -> Vec<Handover> {
    v.as_object()
        .unwrap()
        .iter()
        .map(|(list, to)| Handover {
            list: list.clone(),
            to: Some(to.as_str().unwrap())
                .filter(|t| !t.is_empty())
                .map(str::to_owned),
        })
        .collect()
}

#[test]
fn the_lists_and_their_picks_are_the_webs() {
    let f: Value =
        serde_json::from_str(include_str!("../fixtures/delete_account.fixture.json")).unwrap();
    let spaces: Vec<SpaceInfo> = serde_json::from_value(f["spaces"].clone()).unwrap();
    let people: BTreeMap<String, People> = f["members"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(list, ms)| {
            let members = ms.as_array().unwrap().iter().map(member).collect();
            (
                list.clone(),
                People {
                    members,
                    ..People::default()
                },
            )
        })
        .collect();
    let of = |list: &str| people.get(list);
    let owned = owned_lists(&spaces, &of, f["me"].as_str());
    let got: Vec<Value> = owned
        .iter()
        .map(|(id, heirs)| json!({ "id": id, "heirs": heirs.iter().map(|m| &m.id).collect::<Vec<_>>() }))
        .collect();
    assert_eq!(Value::Array(got), f["owned"]);
    for case in f["picks"].as_array().unwrap() {
        let picks = picks_of(&case["picks"]);
        let handovers: Vec<Handover> = owned
            .iter()
            .map(|(id, heirs)| {
                let ids: Vec<&str> = heirs.iter().map(|m| m.id.as_str()).collect();
                Handover {
                    list: id.clone(),
                    to: pick_of(id, &ids, &picks),
                }
            })
            .collect();
        assert_eq!(
            serde_json::to_value(&handovers).unwrap(),
            case["handovers"],
            "{}",
            case["picks"]
        );
    }
}

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k", "payload": payload,
        "dirty": false, "rev": 1, "seq": 1, "deleted": false
    }))
    .unwrap()
}

fn list(id: &str, name: &str) -> LocalRecord {
    record(
        id,
        id,
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "name": name, "order": "a" } }),
    )
}

fn person(id: &str, email: &str) -> Value {
    json!({ "id": id, "email": email, "publicKey": "", "role": "editor" })
}

/// The shell: a store in memory, a server that answers each list's members from `members`.
struct Shell {
    core: Core,
    records: Vec<LocalRecord>,
    meta: BTreeMap<String, String>,
    /// What `GET /spaces/<list>/members` answers: status and JSON; others 503.
    members: BTreeMap<String, (u16, Value)>,
    /// What any other request answers (status and JSON); `None`: 503.
    other: Option<(u16, Value)>,
    /// The lists asked for, in order.
    asked: Vec<String>,
    open: Vec<Request>,
}

impl Shell {
    fn started() -> Self {
        let spaces = json!([
            { "id": ME, "kind": "personal", "role": "owner", "members": 1 },
            { "id": "l1", "kind": "list", "role": "owner", "members": 3 },
            { "id": "l2", "kind": "list", "role": "owner", "members": 2 },
            { "id": "l3", "kind": "list", "role": "editor", "members": 2 },
            { "id": "l4", "kind": "list", "role": "owner", "members": 1 },
        ]);
        Self::started_in(&spaces)
    }

    /// Started with these spaces stored.
    fn started_in(spaces: &Value) -> Self {
        let mut s = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([7; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            records: vec![
                list("l1", "Groceries"),
                list("l2", ""),
                list("l3", "Theirs"),
            ],
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("spaces".into(), spaces.to_string()),
            ]),
            members: BTreeMap::from([
                (
                    "l1".into(),
                    (
                        200,
                        json!({ "members": [
                            person(ME, "alice@example.com"),
                            person("u2", "bob@example.com"),
                            { "id": "a1", "email": null, "publicKey": "", "agentOf": ME },
                            person("u3", "carol.miller@example.com"),
                        ], "invited": [] }),
                    ),
                ),
                (
                    "l2".into(),
                    (
                        200,
                        json!({ "members": [person(ME, "alice@example.com"),
                                            person("u4", "dave@example.com")], "invited": [] }),
                    ),
                ),
            ]),
            other: None,
            asked: Vec::new(),
            open: Vec::new(),
        };
        s.event(Event::Sync(SyncEvent::Open {
            now: T0,
            user_id: ME.into(),
            before_merge: false,
        }));
        s.event(Event::Screens(screens::Event::Start {
            now: T0,
            zone: "Europe/Berlin".into(),
            me: Some(ME.into()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
            email: None,
        }));
        s
    }

    fn event(&mut self, e: Event) {
        let step = self.core.step(Input::Event(e));
        self.take(step.output.unwrap());
        self.settle();
    }

    fn take(&mut self, requests: Vec<Request>) {
        self.open
            .extend(requests.into_iter().filter(|r| r.id.is_some()));
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                _ => Answer::Done,
            };
            let step = self.core.step(Input::AnswerAt {
                id: r.id.unwrap(),
                now: T0,
                answer,
            });
            self.take(step.output.unwrap());
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        let all = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.iter().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                all(&|_| true)
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .iter()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::BySpace { space_id } => all(&|r| r.space_id == *space_id),
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids
                    .iter()
                    .map(|id| self.records.iter().find(|r| r.id == *id).cloned())
                    .collect(),
            },
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::PutIfUnchanged { .. } | StorageOp::SetMetaIf { .. } => {
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::Remove { .. } | StorageOp::Clear => Answer::Done,
            _ => Answer::Records { records: vec![] },
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        let list = path
            .strip_suffix("/members")
            .and_then(|p| p.rsplit('/').next())
            .unwrap_or_default();
        let (status, body) = match self.members.get(list) {
            Some(answer) => {
                self.asked.push(list.to_owned());
                answer.clone()
            }
            None => self.other.clone().unwrap_or((503, json!({}))),
        };
        Answer::Response {
            status,
            body: serde_json::to_vec(&body).unwrap(),
        }
    }

    fn show(&mut self, key: &ScreenKey) {
        self.event(Event::Screens(screens::Event::Show { key: key.clone() }));
    }

    fn screen(&self, key: &ScreenKey) -> DeleteAccount {
        match self.core.screen(key) {
            Some(Screen::DeleteAccount(m)) => (**m).clone(),
            other => panic!("not the delete screen: {other:?}"),
        }
    }
}

fn key(picks: Vec<Handover>) -> ScreenKey {
    ScreenKey::DeleteAccount { picks }
}

#[test]
fn the_shared_lists_the_user_owns_go_to_their_first_member() {
    let mut s = Shell::started();
    assert!(
        s.asked.is_empty(),
        "nothing asked before the screen is shown"
    );
    let k = key(Vec::new());
    s.show(&k);
    s.asked.sort();
    assert_eq!(s.asked, ["l1", "l2"], "only the shared lists the user owns");
    let m = s.screen(&k);
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.ready);
    let rows: Vec<_> = m
        .lists
        .iter()
        .map(|l| {
            let heirs: Vec<_> = l
                .heirs
                .iter()
                .map(|h| (h.id.as_str(), h.name.as_str()))
                .collect();
            (l.id.as_str(), l.name.as_str(), heirs, l.to.as_deref())
        })
        .collect();
    assert_eq!(
        rows,
        [
            (
                "l1",
                "Groceries",
                vec![("u2", "bob"), ("u3", "carol.miller")],
                Some("u2")
            ),
            ("l2", "", vec![("u4", "dave")], Some("u4")),
        ]
    );
    assert_eq!(
        serde_json::to_value(&m.handovers).unwrap(),
        json!([{ "list": "l1", "to": "u2" }, { "list": "l2", "to": "u4" }])
    );
    assert_eq!(
        serde_json::to_value(Screen::DeleteAccount(Box::new(m))).unwrap()["screen"],
        "deleteAccount"
    );
}

#[test]
fn a_pick_hands_a_list_to_another_or_deletes_it() {
    let mut s = Shell::started();
    s.show(&key(Vec::new()));
    let picks = vec![
        Handover {
            list: "l1".into(),
            to: Some("u3".into()),
        },
        Handover {
            list: "l2".into(),
            to: None,
        },
    ];
    let k = key(picks);
    // The key as the shell writes it.
    let shell: ScreenKey = serde_json::from_value(json!({
        "screen": "deleteAccount",
        "picks": [{ "list": "l1", "to": "u3" }, { "list": "l2", "to": null }]
    }))
    .unwrap();
    assert_eq!(shell, k);
    s.show(&k);
    let m = s.screen(&k);
    assert_eq!(
        serde_json::to_value(&m.handovers).unwrap(),
        json!([{ "list": "l1", "to": "u3" }, { "list": "l2", "to": null }])
    );
}

#[test]
fn without_the_people_it_is_not_ready() {
    let mut s = Shell::started();
    s.members.remove("l2");
    let k = key(Vec::new());
    s.show(&k);
    let m = s.screen(&k);
    assert_eq!(m.fetch, Fetch::Failed, "offline: the delete waits");
    assert!(!m.ready);
    assert_eq!(m.lists.len(), 1);
}

#[test]
fn nothing_to_decide_without_shared_lists() {
    let mut s = Shell::started_in(&json!([]));
    let k = key(Vec::new());
    s.show(&k);
    let m = s.screen(&k);
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.lists.is_empty() && m.handovers.is_empty());
    assert!(s.asked.is_empty());
}

#[test]
fn a_refusal_over_the_lists_asks_for_their_people_again() {
    let mut s = Shell::started();
    let k = key(Vec::new());
    s.show(&k);
    assert_eq!(s.asked, ["l1", "l2"]);
    // Meanwhile dave left l2 and erin joined: the server refuses the delete (the web's `open()`
    // after `shared_lists`). The refusal comes on the first request the delete makes.
    s.members.insert(
        "l2".into(),
        (
            200,
            json!({ "members": [person(ME, "alice@example.com"),
                                person("u5", "erin@example.com")], "invited": [] }),
        ),
    );
    s.other = Some((409, json!({ "error": "shared_lists" })));
    s.event(
        serde_json::from_value(json!({
            "feature": "account", "event": "deleteAccount", "now": T0,
            "email": "alice@example.com", "password": "pw", "lists": []
        }))
        .unwrap(),
    );
    assert_eq!(s.asked, ["l1", "l2", "l1", "l2"]);
    let m = s.screen(&k);
    let l2 = m.lists.iter().find(|l| l.id == "l2").unwrap();
    assert_eq!(l2.to.as_deref(), Some("u5"));
}
