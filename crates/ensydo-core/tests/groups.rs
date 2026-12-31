//! Settings › Groups (`features::groups`, `screens::groups`; feature `groups.manage`) on a core
//! whose store a [`World`] keeps in memory and whose server it plays: a group is made with its
//! name sealed (never in the clear), renamed, shown on the Groups screen with its people (the
//! owner first) and what's shared with it; the owner invites by address (a changed key only as
//! the user saw it, an unknown address offered an email invitation), withdraws, removes, hands
//! it over and ends it; a member leaves. Every flow tells one `Done`, and the screen asks the
//! server again after each change.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::groups::{Call, CallKind, Event as GroupsEvent, GroupsOp, Outcome};
use ensydo_core::features::sharing::{InviteMode, Role};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::groups::{GroupsScreen, ShareGroupsScreen};
use ensydo_core::screens::members::Fetch;
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const ME: &str = "00000000-0000-4000-8000-0000000000a1";
const BOB: &str = "00000000-0000-4000-8000-0000000000b2";
const CAROL: &str = "00000000-0000-4000-8000-0000000000c3";
const MASTER: [u8; 32] = [0x5c; 32];
const NOW: i64 = 1_797_418_800_000;

/// Someone with an account: their id, address and keys (from a master key of their own).
fn account(id: &str, email: &str, master: &[u8; 32]) -> Value {
    let identity = ensydo_kernel::keys::derive_identity(master).unwrap();
    let kem = ensydo_kernel::pq::derive_kem_identity(master).unwrap();
    json!({
        "id": id, "email": email,
        "publicKey": identity.public_key, "kemPublicKey": kem.public_key, "agentOf": null,
    })
}

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k", "payload": payload,
        "dirty": false, "rev": 1, "seq": 1, "deleted": false
    }))
    .unwrap()
}

struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    done: Vec<(Call, Outcome)>,
    /// What the server was sent: method, path and body.
    sent: Vec<(String, String, Value)>,
    /// The groups the server keeps, as `GET /groups` lists them.
    groups: Vec<Value>,
    /// The accounts the server finds by address.
    accounts: BTreeMap<String, Value>,
    /// No answer at all.
    offline: bool,
    /// A server from before a group's role in a list (TZUZD20X).
    old: bool,
    /// The screens told changed.
    told: usize,
}

impl World {
    fn new() -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new(MASTER)),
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
            groups: Vec::new(),
            accounts: BTreeMap::from([
                ("bob@x.test".into(), account(BOB, "bob@x.test", &[0x42; 32])),
                (
                    "carol@x.test".into(),
                    account(CAROL, "carol@x.test", &[0x43; 32]),
                ),
            ]),
            offline: false,
            old: false,
            told: 0,
        };
        w.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: ME.into(),
            before_merge: false,
        }));
        w.event(Event::Screens(screens::Event::Start {
            now: NOW,
            zone: "Europe/Berlin".into(),
            me: Some(ME.into()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
            email: Some("me@x.test".into()),
        }));
        w.done.clear();
        w
    }

    fn me() -> Value {
        account(ME, "me@x.test", &MASTER)
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                _ => Answer::Done,
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn groups(&mut self, e: GroupsEvent) -> Outcome {
        self.done.clear();
        self.event(Event::Groups(e));
        let mine: Vec<_> = self
            .done
            .iter()
            .filter(|(c, _)| c.call != CallKind::Load)
            .cloned()
            .collect();
        assert_eq!(mine.len(), 1, "one Done: {:?}", self.done);
        mine[0].1.clone()
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Groups(GroupsOp::Done { call, result })) => {
                    self.done.push((call.clone(), result.clone()));
                }
                (None, Effect::Screens { .. }) => self.told += 1,
                (None, _) => {}
            }
        }
    }

    fn group_mut(&mut self, path: &str) -> &mut Value {
        let id = path.split('/').nth(2).unwrap().to_owned();
        self.groups.iter_mut().find(|g| g["id"] == id).unwrap()
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            method, path, body, ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        let method = serde_json::to_value(method)
            .unwrap()
            .as_str()
            .unwrap()
            .to_uppercase();
        let wire = |bytes: Vec<u8>| Answer::Response {
            status: 200,
            body: bytes,
        };
        if path == "/sync/push" {
            let request: PushRequest = ensydo_types::wire::decode_wire(body).unwrap();
            let response = PushResponse {
                accepted: request
                    .records
                    .iter()
                    .map(|r| Accepted {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: 1,
                    })
                    .collect(),
                conflicts: vec![],
                purged: vec![],
                deleted_spaces: vec![],
                refused: None,
                full: None,
                paused: None,
            };
            return wire(ensydo_types::wire::encode_wire(&response).unwrap());
        }
        if path == "/sync/pull" {
            let response = PullResponse {
                pushed: Vec::new(),
                spaces: serde_json::from_value(
                    json!([{ "id": ME, "kind": "personal", "role": "owner", "members": 1 }]),
                )
                .unwrap(),
                records: vec![],
                purged: vec![],
                cursors: ensydo_types::js::Record(vec![]),
                more: false,
                epoch: Some("e1".into()),
                restart: None,
                shares: Some("s1".into()),
                identity: None,
                trash: None,
            };
            return wire(ensydo_types::wire::encode_wire(&response).unwrap());
        }
        let body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
        self.sent.push((method.clone(), path.clone(), body.clone()));
        let (status, out) = self.route(&method, path, &body);
        Answer::Response {
            status,
            body: serde_json::to_vec(&out).unwrap(),
        }
    }

    fn route(&mut self, method: &str, path: &str, body: &Value) -> (u16, Value) {
        let parts: Vec<&str> = path.split('/').collect();
        match (method, parts.as_slice()) {
            ("GET", ["", "groups"]) => (200, json!({ "groups": self.groups, "invites": [] })),
            ("GET", ["", "instance"]) => {
                (200, json!({ "discovery": true, "shareInvites": "admin" }))
            }
            ("PUT", ["", "identity"]) => (200, json!({})),
            ("GET", ["", users]) if users.starts_with("users?email=") => {
                let email = users
                    .trim_start_matches("users?email=")
                    .replace("%40", "@")
                    .to_lowercase();
                match self.accounts.get(&email) {
                    Some(a) => (200, a.clone()),
                    None => (404, json!({ "error": "not_found" })),
                }
            }
            ("POST", ["", "groups"]) => {
                self.groups.push(json!({
                    "id": body["id"], "owner": ME, "sealed": body["sealed"],
                    "sealedBy": Self::me(), "members": [Self::me()], "invited": [],
                    "spaces": [],
                }));
                (201, json!({}))
            }
            ("PUT", ["", "groups", _, "names"]) => {
                let mine = body["names"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|n| n["user"] == ME)
                    .cloned();
                if let Some(n) = mine {
                    self.group_mut(path)["sealed"] = n["sealed"].clone();
                }
                (200, json!({}))
            }
            ("POST", ["", "groups", _, "invites"]) => {
                let to = body["to"].as_str().unwrap().to_owned();
                let mut person = self
                    .accounts
                    .values()
                    .find(|a| a["id"] == to)
                    .cloned()
                    .unwrap();
                person["inviteId"] = json!(format!("inv-{to}"));
                self.group_mut(path)["invited"]
                    .as_array_mut()
                    .unwrap()
                    .push(person);
                (201, json!({}))
            }
            ("DELETE", ["", "groups", _, "members", user]) => {
                let user = (*user).to_owned();
                let g = self.group_mut(path);
                for list in ["members", "invited"] {
                    g[list].as_array_mut().unwrap().retain(|p| p["id"] != user);
                }
                (204, Value::Null)
            }
            ("POST", ["", "groups", _, "owner"]) => {
                self.group_mut(path)["owner"] = body["to"].clone();
                (200, json!({}))
            }
            ("POST", ["", "groups", _, "pending"]) => {
                if body["email"] == "full@x.test" {
                    return (409, json!({ "error": "group_full" }));
                }
                let pending = json!({
                    "id": "p1", "email": body["email"], "invitedBy": ME, "user": null,
                    "via": "email",
                });
                let g = self.group_mut(path);
                if g.get("pending").is_none() {
                    g["pending"] = json!([]);
                }
                g["pending"].as_array_mut().unwrap().push(pending);
                (201, json!({ "via": "email" }))
            }
            ("DELETE", ["", "groups", _, "pending", id]) => {
                let id = (*id).to_owned();
                self.group_mut(path)["pending"]
                    .as_array_mut()
                    .unwrap()
                    .retain(|p| p["id"] != id);
                (204, Value::Null)
            }
            ("DELETE", ["", "groups", id]) => {
                let id = (*id).to_owned();
                self.groups.retain(|g| g["id"] != id);
                (204, Value::Null)
            }
            ("POST", ["", "spaces", list, "groups"]) => {
                let looks = !self.old && body["role"] == "viewer";
                let mut space = json!({ "id": list, "addedBy": ME, "missing": [] });
                if looks {
                    space["role"] = json!("viewer");
                }
                let id = body["group"].clone();
                let g = self.groups.iter_mut().find(|g| g["id"] == id).unwrap();
                g["spaces"].as_array_mut().unwrap().push(space);
                if looks {
                    return (200, json!({ "role": "viewer" }));
                }
                (204, Value::Null)
            }
            ("PUT", ["", "spaces", list, "groups", group]) => {
                let g = self.groups.iter_mut().find(|g| g["id"] == *group).unwrap();
                let spaces = g["spaces"].as_array_mut().unwrap();
                let space = spaces.iter_mut().find(|s| s["id"] == *list).unwrap();
                space["role"] = body["role"].clone();
                (204, Value::Null)
            }
            ("DELETE", ["", "spaces", list, "groups", group]) => {
                let (list, group) = ((*list).to_owned(), (*group).to_owned());
                let g = self.groups.iter_mut().find(|g| g["id"] == group).unwrap();
                g["spaces"]
                    .as_array_mut()
                    .unwrap()
                    .retain(|s| s["id"] != list);
                (204, Value::Null)
            }
            _ => (404, json!({ "error": "not_found" })),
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
            StorageOp::All | StorageOp::Tagged { .. } => records(&|_| true),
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

    fn show(&mut self) {
        self.event(Event::Screens(screens::Event::Show {
            key: ScreenKey::Groups,
        }));
    }

    fn screen(&self) -> GroupsScreen {
        match self.core.screen(&ScreenKey::Groups) {
            Some(Screen::Groups(m)) => (**m).clone(),
            other => panic!("not the groups screen: {other:?}"),
        }
    }

    /// How often the server was asked for the groups.
    fn asked(&self) -> usize {
        self.sent
            .iter()
            .filter(|(m, p, _)| m == "GET" && p == "/groups")
            .count()
    }

    /// Makes a group named `name`; its id.
    fn create(&mut self, name: &str) -> String {
        let Outcome::Created { id } = self.groups(GroupsEvent::Create {
            now: NOW,
            name: name.into(),
        }) else {
            panic!("not made")
        };
        id
    }
}

fn failed(code: &str) -> Outcome {
    Outcome::Failed(Failure::code(code))
}

#[test]
fn a_group_is_made_with_its_name_sealed_and_shown_with_its_owner() {
    let mut w = World::new();
    w.show();
    assert_eq!(w.asked(), 1, "asked as it's shown");
    assert_eq!(w.screen().fetch, Fetch::Ready);
    assert!(w.screen().groups.is_empty());

    let id = w.create("  Family ");
    let (_, path, body) = w
        .sent
        .iter()
        .find(|(m, p, _)| m == "POST" && p == "/groups")
        .unwrap();
    assert_eq!(path, "/groups");
    assert_eq!(body["id"], json!(id));
    // The server never sees the name.
    assert!(!body.to_string().contains("Family"));

    // Asked again after the change: the new group, named, the user its owner.
    assert_eq!(w.asked(), 2);
    let s = w.screen();
    assert_eq!(s.groups.len(), 1);
    let g = &s.groups[0];
    assert_eq!(g.name.as_deref(), Some("Family"));
    assert!(g.mine);
    assert_eq!(g.count, 1);
    assert_eq!(g.faces.len(), 1);
    assert_eq!(g.people.len(), 1);
    assert!(g.people[0].me && g.people[0].owner && !g.people[0].can_manage);
}

#[test]
fn an_empty_name_makes_no_group() {
    let mut w = World::new();
    assert_eq!(
        w.groups(GroupsEvent::Create {
            now: NOW,
            name: "  ".into()
        }),
        failed("empty_name")
    );
    assert!(w.groups.is_empty());
}

#[test]
fn renaming_seals_the_new_name_again() {
    let mut w = World::new();
    w.show();
    let id = w.create("Family");
    let out = w.groups(GroupsEvent::Rename {
        now: NOW,
        group: id.clone(),
        name: "Home".into(),
    });
    assert_eq!(out, Outcome::Done);
    let (_, _, body) = w
        .sent
        .iter()
        .find(|(m, p, _)| m == "PUT" && p.ends_with("/names"))
        .unwrap();
    assert_eq!(body["names"][0]["user"], json!(ME));
    assert!(!body.to_string().contains("Home"));
    assert_eq!(w.screen().groups[0].name.as_deref(), Some("Home"));
}

#[test]
fn the_owner_invites_by_address_and_withdraws_and_removes() {
    let mut w = World::new();
    w.show();
    let id = w.create("Family");
    let out = w.groups(GroupsEvent::Invite {
        now: NOW,
        group: id.clone(),
        email: " Bob@x.test".into(),
        trusted_fingerprint: None,
    });
    assert_eq!(
        out,
        Outcome::Invited {
            user_id: BOB.into()
        }
    );
    let (_, _, body) = w
        .sent
        .iter()
        .find(|(m, p, _)| m == "POST" && p.ends_with("/invites"))
        .unwrap()
        .clone();
    assert_eq!(body["to"], json!(BOB));
    assert!(body["sealed"].is_string(), "the name sealed for Bob");
    assert!(!body.to_string().contains("Family"));

    // On the screen: the owner, then Bob's invitation, which the owner may withdraw.
    let g = w.screen().groups[0].clone();
    assert_eq!(g.people.len(), 2);
    assert!(g.people[1].invited && g.people[1].can_withdraw && !g.people[1].can_manage);
    assert_eq!(g.people[1].email.as_deref(), Some("bob@x.test"));

    // Invited already: refused.
    assert_eq!(
        w.groups(GroupsEvent::Invite {
            now: NOW,
            group: id.clone(),
            email: "bob@x.test".into(),
            trusted_fingerprint: None,
        }),
        failed("already_member")
    );

    // Withdrawn (the same call as removing).
    assert_eq!(
        w.groups(GroupsEvent::Remove {
            now: NOW,
            group: id.clone(),
            user: BOB.into(),
        }),
        Outcome::Done
    );
    assert!(
        w.sent
            .iter()
            .any(|(m, p, _)| m == "DELETE" && *p == format!("/groups/{id}/members/{BOB}"))
    );
    assert_eq!(w.screen().groups[0].people.len(), 1);
}

#[test]
fn an_address_without_an_account_is_offered_an_invitation_by_email() {
    let mut w = World::new();
    w.show();
    let id = w.create("Family");
    assert_eq!(
        w.groups(GroupsEvent::Invite {
            now: NOW,
            group: id.clone(),
            email: "Dora@x.test".into(),
            trusted_fingerprint: None,
        }),
        // Worded as the server invites: here an invite-only one's admin is asked.
        Outcome::NoAccount {
            email: "dora@x.test".into(),
            discovery: true,
            invites: InviteMode::Admin,
        }
    );
    assert_eq!(
        w.groups(GroupsEvent::InviteByEmail {
            now: NOW,
            group: id.clone(),
            email: "dora@x.test".into(),
            locale: Some("de".into()),
        }),
        Outcome::InvitedByEmail {
            via: Some("email".into())
        }
    );
    let (_, _, body) = w
        .sent
        .iter()
        .find(|(m, p, _)| m == "POST" && p.ends_with("/pending"))
        .unwrap();
    assert_eq!(body, &json!({ "email": "dora@x.test", "locale": "de" }));
    let g = w.screen().groups[0].clone();
    assert_eq!(g.pending.len(), 1);
    assert_eq!(g.pending[0].email, "dora@x.test");
    assert!(g.pending[0].can_withdraw);

    assert_eq!(
        w.groups(GroupsEvent::WithdrawPending {
            now: NOW,
            group: id.clone(),
            pending: "p1".into(),
        }),
        Outcome::Done
    );
    assert!(w.screen().groups[0].pending.is_empty());

    // A full group: the server's code.
    let out = w.groups(GroupsEvent::InviteByEmail {
        now: NOW,
        group: id,
        email: "full@x.test".into(),
        locale: None,
    });
    assert!(matches!(out, Outcome::Failed(f) if f.code == "group_full"));
}

#[test]
fn a_member_is_handed_the_group_and_the_old_owner_leaves() {
    let mut w = World::new();
    w.show();
    let id = w.create("Family");
    // Bob joined meanwhile (his app accepted).
    let bob = w.accounts["bob@x.test"].clone();
    w.groups[0]["members"].as_array_mut().unwrap().push(bob);
    w.show();
    let g = w.screen().groups[0].clone();
    assert!(g.people[1].can_manage, "the owner's menu on Bob");

    assert_eq!(
        w.groups(GroupsEvent::MakeOwner {
            now: NOW,
            group: id.clone(),
            user: BOB.into(),
        }),
        Outcome::Done
    );
    let g = w.screen().groups[0].clone();
    assert!(!g.mine);
    assert_eq!(g.people[0].id, BOB, "the owner first");
    assert!(g.people.iter().all(|p| !p.can_manage && !p.can_withdraw));
    assert_eq!(g.owner_name, "bob", "named from the address");

    // Nothing of the user's shared with it: nothing to hand over.
    assert_eq!(
        w.groups(GroupsEvent::Owned {
            now: NOW,
            group: id.clone(),
        }),
        Outcome::Owned { lists: vec![] }
    );
    assert_eq!(
        w.groups(GroupsEvent::Leave {
            now: NOW,
            group: id.clone(),
            hand_over: vec![],
        }),
        Outcome::Left { kept: vec![] }
    );
    assert!(
        w.sent
            .iter()
            .any(|(m, p, _)| m == "DELETE" && *p == format!("/groups/{id}/members/{ME}"))
    );
    assert!(w.screen().groups[0].people.iter().all(|p| !p.me));
}

#[test]
fn ending_a_group_takes_it_off_the_screen() {
    let mut w = World::new();
    w.show();
    let id = w.create("Family");
    assert_eq!(
        w.groups(GroupsEvent::End {
            now: NOW,
            group: id.clone(),
        }),
        Outcome::Done
    );
    assert!(
        w.sent
            .iter()
            .any(|(m, p, _)| m == "DELETE" && *p == format!("/groups/{id}"))
    );
    assert!(w.screen().groups.is_empty());
    // A group gone meanwhile.
    assert_eq!(
        w.groups(GroupsEvent::Rename {
            now: NOW,
            group: id,
            name: "x".into(),
        }),
        failed("no_such_group")
    );
}

#[test]
fn what_is_shared_with_a_group_shows_when_the_user_sees_it() {
    let mut w = World::new();
    w.records.insert(
        "l1".into(),
        record(
            "l1",
            "l1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Groceries", "order": "a0" } }),
        ),
    );
    w.records.insert(
        "a1".into(),
        record(
            "a1",
            "a1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Home", "order": "a1", "kind": "area" } }),
        ),
    );
    // The records are read again (a start).
    w.event(Event::Screens(screens::Event::Start {
        now: NOW,
        zone: "Europe/Berlin".into(),
        me: Some(ME.into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: Some("me@x.test".into()),
    }));
    w.show();
    w.create("Family");
    w.groups[0]["spaces"] = json!([
        { "id": "a1", "addedBy": ME, "missing": [] },
        { "id": "l1", "addedBy": ME, "missing": [] },
        { "id": "someone-elses", "addedBy": BOB, "missing": [] },
    ]);
    w.show();
    let shared = w.screen().groups[0].shared.clone();
    assert_eq!(shared.len(), 2, "{shared:?}");
    assert_eq!((shared[0].name.as_str(), shared[0].area), ("Home", true));
    assert_eq!(
        (shared[1].name.as_str(), shared[1].area),
        ("Groceries", false)
    );
}

#[test]
fn offline_the_screen_says_so_and_asks_again_when_shown() {
    let mut w = World::new();
    w.offline = true;
    w.show();
    let s = w.screen();
    assert_eq!(s.fetch, Fetch::Failed);
    assert!(s.offline);
    w.offline = false;
    w.show();
    let s = w.screen();
    assert_eq!(s.fetch, Fetch::Ready);
    assert!(!s.offline);
}

#[test]
fn the_json_shapes_the_shells_send_and_read() {
    let e: Event = serde_json::from_value(json!({
        "feature": "groups", "event": "leave", "now": 5, "group": "g1", "handOver": ["l1"]
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Groups(GroupsEvent::Leave {
            now: 5,
            group: "g1".into(),
            hand_over: vec!["l1".into()],
        })
    );
    let op = GroupsOp::Done {
        call: Call {
            call: CallKind::Invite,
            group: Some("g1".into()),
            ask: None,
            list: None,
            invite: None,
        },
        result: Outcome::KeyChanged {
            user_id: "u2".into(),
            email: Some("b@x".into()),
            fingerprint: "ab12".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(Effect::Groups(op)).unwrap(),
        json!({ "effect": "groups", "op": "done", "call": { "call": "invite", "group": "g1" },
                "result": { "outcome": "keyChanged", "userId": "u2", "email": "b@x",
                            "fingerprint": "ab12" } })
    );
    assert_eq!(
        serde_json::to_value(ScreenKey::Groups).unwrap(),
        json!({ "screen": "groups" })
    );
}

#[test]
fn a_changed_key_is_trusted_only_as_the_user_saw_it() {
    let mut w = World::new();
    let id = w.create("Family");
    let invite = |w: &mut World, trusted: Option<String>| {
        w.groups(GroupsEvent::Invite {
            now: NOW,
            group: id.clone(),
            email: "bob@x.test".into(),
            trusted_fingerprint: trusted,
        })
    };
    // First use: trusted.
    assert!(matches!(invite(&mut w, None), Outcome::Invited { .. }));
    w.groups(GroupsEvent::Remove {
        now: NOW,
        group: id.clone(),
        user: BOB.into(),
    });
    // Bob's keys changed (a reset): asked, with the fingerprint shown.
    w.accounts
        .insert("bob@x.test".into(), account(BOB, "bob@x.test", &[0x44; 32]));
    let Outcome::KeyChanged { fingerprint, .. } = invite(&mut w, None) else {
        panic!("not asked")
    };
    assert!(!fingerprint.is_empty());
    assert!(matches!(
        invite(&mut w, Some("another".into())),
        Outcome::KeyChanged { .. }
    ));
    assert_eq!(
        invite(&mut w, Some(fingerprint)),
        Outcome::Invited {
            user_id: BOB.into()
        }
    );
}

/// What the native app's Settings › Groups tests draw (apps/android/native/app/src/test/
/// resources/groups-settings.json, written anew with `UPDATE_FIXTURES=1`): the core's screen with
/// the user's Family (Bob in it, Carol invited, Dora invited by email, an area and a list shared
/// with it) and Bob's Book club, which the user is in.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_groups_sample_is_the_cores() {
    let mut w = World::new();
    w.records.insert(
        "l1".into(),
        record(
            "l1",
            "l1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Groceries", "order": "a0" } }),
        ),
    );
    w.records.insert(
        "a1".into(),
        record(
            "a1",
            "a1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Home", "order": "a1", "kind": "area" } }),
        ),
    );
    w.event(Event::Screens(screens::Event::Start {
        now: NOW,
        zone: "Europe/Berlin".into(),
        me: Some(ME.into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: Some("me@x.test".into()),
    }));
    w.show();
    let family = w.create("Family");
    let bob = w.accounts["bob@x.test"].clone();
    w.groups[0]["members"]
        .as_array_mut()
        .unwrap()
        .push(bob.clone());
    for (email, event) in [("carol@x.test", "invite"), ("dora@x.test", "inviteByEmail")] {
        let e = if event == "invite" {
            GroupsEvent::Invite {
                now: NOW,
                group: family.clone(),
                email: email.into(),
                trusted_fingerprint: None,
            }
        } else {
            GroupsEvent::InviteByEmail {
                now: NOW,
                group: family.clone(),
                email: email.into(),
                locale: None,
            }
        };
        assert!(!matches!(w.groups(e), Outcome::Failed(_)), "{email}");
    }
    w.groups[0]["spaces"] = json!([
        { "id": "a1", "addedBy": ME, "missing": [] },
        { "id": "l1", "addedBy": ME, "missing": [] },
    ]);
    let club = w.create("Book club");
    w.groups[1]["members"].as_array_mut().unwrap().push(bob);
    assert_eq!(
        w.groups(GroupsEvent::MakeOwner {
            now: NOW,
            group: club,
            user: BOB.into(),
        }),
        Outcome::Done
    );
    w.show();
    let screen = w.core.screen(&ScreenKey::Groups).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/groups-settings.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample groups-settings.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

fn share_groups(w: &World, list: &str) -> ShareGroupsScreen {
    match w.core.screen(&ScreenKey::ShareGroups { list: list.into() }) {
        Some(Screen::ShareGroups(m)) => (**m).clone(),
        other => panic!("not the share sheet's groups: {other:?}"),
    }
}

/// share.groups: the share sheet offers the user's groups; Add shares the list with one (noted
/// with the server, its people invited), which then shows as "Everyone in Family" with its
/// people, the user named as themselves; its owner's Remove stops it.
#[test]
fn a_list_is_shared_with_a_group_from_the_share_sheet_and_stopped() {
    let mut w = World::new();
    w.records.insert(
        "l1".into(),
        record(
            "l1",
            "l1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Groceries", "order": "a0" } }),
        ),
    );
    let id = w.create("Family");
    w.groups[0]["members"]
        .as_array_mut()
        .unwrap()
        .push(account(BOB, "bob@x.test", &[0x42; 32]));
    let key = ScreenKey::ShareGroups { list: "l1".into() };
    w.event(Event::Screens(screens::Event::Show { key }));
    let s = share_groups(&w, "l1");
    assert_eq!(s.fetch, Fetch::Ready);
    assert!(s.owner, "a list the pull doesn't name is the user's own");
    assert!(s.linked.is_empty());
    assert_eq!(s.addable.len(), 1);
    assert_eq!(
        (s.addable[0].id.as_str(), s.addable[0].name.as_deref()),
        (id.as_str(), Some("Family"))
    );

    let out = w.groups(GroupsEvent::Share {
        now: NOW,
        group: id.clone(),
        list: "l1".into(),
        role: None,
    });
    assert_eq!(out, Outcome::Done);
    assert!(
        w.sent
            .iter()
            .any(|(m, p, b)| m == "POST" && p == "/spaces/l1/groups" && b["group"] == id)
    );
    let (call, _) = w
        .done
        .iter()
        .find(|(c, _)| c.call == CallKind::Share)
        .unwrap();
    assert_eq!(call.list.as_deref(), Some("l1"));
    // The sheet asked the server again: the group is linked, not offered.
    let s = share_groups(&w, "l1");
    assert!(s.addable.is_empty(), "{s:?}");
    assert_eq!(s.linked.len(), 1);
    assert_eq!(s.linked[0].id, id);
    assert_eq!(s.linked[0].people.len(), 2);
    assert_eq!(s.linked[0].people[0], "", "the user's own: You");
    assert!(!s.linked[0].people[1].is_empty());
    assert_eq!(s.linked[0].faces.len(), 1, "only the others' faces");

    let out = w.groups(GroupsEvent::Unshare {
        now: NOW,
        group: id.clone(),
        list: "l1".into(),
    });
    assert_eq!(out, Outcome::Done);
    assert!(
        w.sent
            .iter()
            .any(|(m, p, _)| m == "DELETE" && *p == format!("/spaces/l1/groups/{id}"))
    );
    let s = share_groups(&w, "l1");
    assert!(s.linked.is_empty());
    assert_eq!(s.addable.len(), 1);
}

// @feature:share.look-only
#[test]
fn a_list_is_shared_with_a_group_to_look_only_and_the_owner_changes_that() {
    let mut w = World::new();
    w.records.insert(
        "l1".into(),
        record(
            "l1",
            "l1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Groceries", "order": "a0" } }),
        ),
    );
    let id = w.create("Family");
    let key = ScreenKey::ShareGroups { list: "l1".into() };
    w.event(Event::Screens(screens::Event::Show { key }));
    let share = || GroupsEvent::Share {
        now: NOW,
        group: id.clone(),
        list: "l1".into(),
        role: Some(Role::Viewer),
    };
    // A server from before would let the group's people change it: not shared then.
    w.old = true;
    assert_eq!(w.groups(share()), failed("look_only_unsupported"));
    assert!(share_groups(&w, "l1").linked.is_empty());

    w.old = false;
    assert_eq!(w.groups(share()), Outcome::Done);
    assert!(share_groups(&w, "l1").linked[0].looks);
    let out = w.groups(GroupsEvent::SetRole {
        now: NOW,
        group: id.clone(),
        list: "l1".into(),
        role: Role::Editor,
    });
    assert_eq!(out, Outcome::Done);
    let (_, _, body) = w.sent.iter().find(|(m, _, _)| m == "PUT").unwrap();
    assert_eq!(body, &json!({ "role": "editor" }));
    assert!(!share_groups(&w, "l1").linked[0].looks);
    let e: Event = serde_json::from_value(json!({
        "feature": "groups", "event": "setRole", "now": 5, "group": "g1", "list": "l1",
        "role": "viewer"
    }))
    .unwrap();
    assert!(matches!(e, Event::Groups(GroupsEvent::SetRole { .. })));
}

#[test]
fn sharing_a_list_this_device_does_not_have_fails_without_a_server_call() {
    let mut w = World::new();
    let id = w.create("Family");
    w.sent.clear();
    let out = w.groups(GroupsEvent::Share {
        now: NOW,
        group: id,
        list: "nope".into(),
        role: None,
    });
    assert_eq!(out, failed("no_such_list"));
    assert!(!w.sent.iter().any(|(m, _, _)| m == "POST"), "{:?}", w.sent);
}

#[test]
fn the_share_and_unshare_events_read_as_the_shells_send_them() {
    let e: Event = serde_json::from_value(json!({
        "feature": "groups", "event": "share", "now": 5, "group": "g1", "list": "l1"
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Groups(GroupsEvent::Share {
            now: 5,
            group: "g1".into(),
            list: "l1".into(),
            role: None,
        })
    );
    assert_eq!(
        serde_json::to_value(ScreenKey::ShareGroups { list: "l1".into() }).unwrap(),
        json!({ "screen": "shareGroups", "list": "l1" })
    );
}

/// The housekeeping after a sync runs the groups step (the web's `syncGroups`) the first time,
/// and again only when the shares changed: a quiet second run asks the server nothing about
/// groups.
#[test]
fn a_quiet_second_housekeeping_run_leaves_the_groups_alone() {
    let mut w = World::new();
    w.create("Family");
    let refresh = |w: &mut World| {
        w.event(Event::Sharing(
            ensydo_core::features::sharing::Event::Refresh { now: NOW },
        ));
    };
    // A pull brings the shares' tag.
    w.event(Event::Sync(SyncEvent::Sync { now: NOW }));
    w.sent.clear();
    refresh(&mut w);
    assert_eq!(w.asked(), 1, "the first run");
    refresh(&mut w);
    assert_eq!(w.asked(), 1, "nothing changed: no /groups");
}
