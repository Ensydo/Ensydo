//! The user's own profile space (sharing's `SyncProfile`, the web's `Profiles.sync`): made once
//! after a sync (the server hands it out; once a pull lists it empty, this device mints its key
//! and writes the profile), found again rather than made twice, never given a second key where
//! another device's may be on its way, and shared with the people of the user's shared lists that the lists name. Sharing's
//! `UpdateProfile` makes it too when there's none yet (Settings › Profile, the name prompt). A
//! small shell answers storage from memory and the server from what the test sets.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use std::collections::{BTreeMap, BTreeSet};

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::sharing::{Call, Event as SharingEvent, Outcome, SharingOp};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{
    Answer, Core, Effect, Event, Input, Request, RequestId, Secrets, ServerOp, StorageOp, SyncOp,
};
use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::keys::{derive_id_key, derive_identity, record_ids};
use ensydo_kernel::legacy_labels::legacy_record_ids;
use ensydo_kernel::pq::{Recipient, derive_kem_identity, open_from_user};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::js::Record;
use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
use ensydo_types::wire::{decode_wire, encode_wire};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const T0: i64 = 1_765_000_000_000;
const ME: &str = "u1";
const MASTER: [u8; 32] = [0x5c; 32];
/// Bob's seed: his identity and post-quantum keys.
const BOB: [u8; 32] = [0x42; 32];

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k", "payload": payload,
        "dirty": false, "rev": 1, "seq": 1, "deleted": false
    }))
    .unwrap()
}

/// The id of the user's key record for version 1 of space `space`.
fn key_id(space: &str) -> String {
    record_ids::key(derive_id_key(&MASTER).unwrap().as_slice(), space, 1).unwrap()
}

/// The profile space's key (version 1), as another device of the user made it.
fn my_profile_key() -> LocalRecord {
    let mut r = record(
        &key_id("p-me"),
        ME,
        &json!({ "type": "key", "schema": 4, "spaceId": "p-me", "version": 1,
                "key": to_base64(&[9; 32]), "t": "00000000100aadev1" }),
    );
    r.key_id = "master".into();
    r
}

/// The user's profile record, with `fields`.
fn my_profile(fields: &Value) -> LocalRecord {
    record(
        "p-me",
        "p-me",
        &json!({ "type": "profile", "schema": 4, "t": "0000000070000dev1", "fields": fields }),
    )
}

/// Bob as the server gives him: his keys.
fn bob() -> Value {
    let id = derive_identity(&BOB).unwrap();
    let kem = derive_kem_identity(&BOB).unwrap();
    json!({ "id": "u2", "email": "bob@example.com", "publicKey": id.public_key,
            "kemPublicKey": kem.public_key })
}

/// List `list`'s member record naming Bob with his key, as its owner wrote it.
fn bob_in(list: &str) -> LocalRecord {
    record(
        &legacy_record_ids::member(list, "u2").unwrap(),
        list,
        &json!({ "type": "member", "schema": 4, "t": "0000000070000dev1",
                "fields": { "user": "u2", "publicKey": bob()["publicKey"] } }),
    )
}

/// The shell: a store in memory, and a server that hands out the profile space and keeps the
/// members and shares the test gives it.
struct Shell {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    /// How often `POST /profile/space` was asked.
    made_profile: usize,
    /// `GET /spaces/<id>/members`' answers, by space.
    members: BTreeMap<String, Value>,
    /// The shares sent: the space and the body.
    shares: Vec<(String, Value)>,
    /// The members taken out: the space and the user.
    removed: Vec<(String, String)>,
    /// How often each space's members were asked.
    asked: BTreeMap<String, usize>,
    /// The spaces whose members the server won't give (403: the user just left).
    forbidden: BTreeSet<String>,
    /// What a pull brings: the spaces.
    pull_spaces: Value,
    open: Vec<Request>,
    done: Vec<(Call, Outcome)>,
    /// How often a push soon was asked for.
    pushes: usize,
    /// The server answers no pull (503).
    down: bool,
}

impl Shell {
    /// Started with `records` stored; everything pulled when `pulled`.
    fn with(records: Vec<LocalRecord>, pulled: bool) -> Self {
        let mut meta = BTreeMap::from([("keyedIds".into(), "2".into())]);
        if pulled {
            meta.insert("pulledAll".into(), "1".into());
        }
        let mut s = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([7; 32]),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records: records.into_iter().map(|r| (r.id.clone(), r)).collect(),
            meta,
            made_profile: 0,
            members: BTreeMap::new(),
            shares: Vec::new(),
            removed: Vec::new(),
            asked: BTreeMap::new(),
            forbidden: BTreeSet::new(),
            pull_spaces: json!([]),
            open: Vec::new(),
            done: Vec::new(),
            pushes: 0,
            down: false,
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
            email: Some("alice@example.com".into()),
        }));
        s
    }

    /// The spaces the last pull stored.
    fn spaces(&mut self, spaces: &Value) {
        self.meta.insert("spaces".into(), spaces.to_string());
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sharing(SharingOp::Done { call, result })) => {
                    self.done.push((call.clone(), result.clone()));
                }
                (None, Effect::Sync(SyncOp::PushSoon)) => self.pushes += 1,
                (None, _) => {}
            }
        }
    }

    fn event(&mut self, e: Event) {
        let step = self.core.step(Input::Event(e));
        self.take(step.output.unwrap());
        self.settle();
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                _ => Answer::Done,
            };
            let id: RequestId = r.id.unwrap();
            let step = self.core.step(Input::AnswerAt {
                id,
                now: T0,
                answer,
            });
            self.take(step.output.unwrap());
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        let all = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::All | StorageOp::Tagged { .. } => all(&|_| true),
            StorageOp::BySpace { space_id } => all(&|r| r.space_id == *space_id),
            StorageOp::Dirty => all(&|r| r.dirty && r.payload.is_some()),
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records
                        .insert(row.record.id.clone(), row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::SetMetaIf { key, value, .. } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::Pending => all(&|r| r.pending.is_some()),
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::Remove { .. } | StorageOp::Clear => Answer::Done,
            _ => Answer::Records { records: vec![] },
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            path, method, body, ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        let ok = |body: &Value| Answer::Response {
            status: 200,
            body: serde_json::to_vec(body).unwrap(),
        };
        let method = format!("{method:?}").to_lowercase();
        let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
        match (method.as_str(), parts.as_slice()) {
            ("post", ["profile", "space"]) => {
                self.made_profile += 1;
                ok(&json!({ "id": "p-me" }))
            }
            ("get", ["spaces", space, "members"]) => {
                *self.asked.entry((*space).to_owned()).or_default() += 1;
                if self.forbidden.contains(*space) {
                    return Answer::Response {
                        status: 403,
                        body: br#"{"error":"forbidden"}"#.to_vec(),
                    };
                }
                let empty = json!({ "members": [], "invited": [] });
                ok(self.members.get(*space).unwrap_or(&empty))
            }
            ("post", ["spaces", space, "shares"]) => {
                let body: Value = serde_json::from_slice(body).unwrap();
                self.shares.push(((*space).to_owned(), body));
                ok(&json!({}))
            }
            ("delete", ["spaces", space, "members", user]) => {
                self.removed.push(((*space).to_owned(), (*user).to_owned()));
                ok(&json!({}))
            }
            ("post", ["sync", "pull"]) if !self.down => {
                let page = PullResponse {
                    pushed: Vec::new(),
                    spaces: serde_json::from_value(self.pull_spaces.clone()).unwrap(),
                    records: vec![],
                    purged: vec![],
                    cursors: Record(vec![(ME.into(), 0)]),
                    more: false,
                    epoch: Some("e1".into()),
                    restart: None,
                    shares: None,
                    identity: None,
                    trash: None,
                };
                Answer::Response {
                    status: 200,
                    body: encode_wire(&page).unwrap(),
                }
            }
            // This device's entry on the list of devices, after the first sync.
            ("post", ["sync", "push"]) => {
                let request: PushRequest = decode_wire(body).unwrap();
                let response = PushResponse {
                    accepted: request
                        .records
                        .iter()
                        .map(|r| Accepted {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            seq: 2,
                        })
                        .collect(),
                    conflicts: vec![],
                    purged: vec![],
                    deleted_spaces: vec![],
                    refused: None,
                    full: None,
                    paused: None,
                };
                Answer::Response {
                    status: 200,
                    body: encode_wire(&response).unwrap(),
                }
            }
            _ => Answer::Response {
                status: 503,
                body: b"{}".to_vec(),
            },
        }
    }

    fn sharing(&mut self, e: SharingEvent) -> Outcome {
        self.done.clear();
        self.event(Event::Sharing(e));
        self.done.first().unwrap().1.clone()
    }

    fn sync_profile(&mut self) -> Outcome {
        self.sharing(SharingEvent::SyncProfile { now: T0 })
    }

    /// The key records stored for space `space`.
    fn keys_of(&self, space: &str) -> Vec<Value> {
        self.records
            .values()
            .filter_map(|r| r.payload.clone().map(Value::Object))
            .filter(|p| p["type"] == "key" && p["spaceId"] == space)
            .collect()
    }

    /// The key made for space `space` reaches the server, as a push leaves it.
    fn key_pushed(&mut self, space: &str) {
        let r = self.records.get_mut(&key_id(space)).unwrap();
        r.dirty = false;
        r.seq = 7;
        r.rev += 1;
    }

    /// The profile space's key, as minted here.
    fn profile_key(&self) -> String {
        self.keys_of("p-me")[0]["key"].as_str().unwrap().to_owned()
    }
}

/// The profile space, as a pull lists it.
fn profile_space(members: u32) -> Value {
    json!({ "id": "p-me", "kind": "profile", "role": "owner", "members": members })
}

fn synced(space_id: &str, made: bool, shared: u32, removed: u32) -> Outcome {
    Outcome::ProfileSynced {
        space_id: space_id.into(),
        made,
        shared,
        removed,
    }
}

/// An account that never had a profile: the server hands one out, but its key waits until a pull
/// lists the space (it may be another device's, made a moment ago, whose key is on its way). Once
/// a pull shows it empty, this device mints its key and writes an empty profile; asked again,
/// it's the same, and the server isn't asked again.
#[test]
fn a_profile_is_made_once() {
    let no_profile = Outcome::Failed(Failure::code("no_profile"));
    let mut s = Shell::with(vec![], true);
    s.spaces(&json!([]));
    assert_eq!(s.sync_profile(), no_profile);
    assert_eq!(s.made_profile, 1);
    assert!(
        s.keys_of("p-me").is_empty(),
        "no key before a pull lists it"
    );
    assert!(!s.records.contains_key("p-me"));
    // Remembered: the server isn't asked again, and still nothing is minted.
    assert_eq!(s.sync_profile(), no_profile);
    assert_eq!(s.made_profile, 1);
    assert!(s.keys_of("p-me").is_empty());
    // A pull lists it, empty: made.
    s.spaces(&json!([profile_space(1)]));
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 0));
    assert_eq!(s.keys_of("p-me").len(), 1, "one key, version 1");
    assert_eq!(s.keys_of("p-me")[0]["version"], 1);
    let profile = Value::Object(s.records["p-me"].payload.clone().unwrap());
    assert_eq!(profile["type"], "profile");
    let key = s.profile_key();
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.made_profile, 1, "made once");
    assert_eq!(s.profile_key(), key, "the same key");
    assert_eq!(s.keys_of("p-me").len(), 1);
}

/// Another device made it: its key and profile came with the sync. Nothing is made or minted.
#[test]
fn another_devices_profile_is_found() {
    let mut s = Shell::with(
        vec![my_profile_key(), my_profile(&json!({ "name": "Alice" }))],
        true,
    );
    s.spaces(&json!([profile_space(1)]));
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.made_profile, 0, "the server isn't asked");
    assert_eq!(s.keys_of("p-me").len(), 1);
    assert_eq!(s.profile_key(), to_base64(&[9; 32]), "its key kept");
    let profile = Value::Object(s.records["p-me"].payload.clone().unwrap());
    assert_eq!(profile["fields"]["name"], "Alice", "its profile kept");
}

/// The server hands out the space another device made (two devices asking at once get the same
/// one), and this device already pulled its records but not its key: no key is minted here (a
/// second version 1 nobody else could read); it waits for the key.
#[test]
fn no_second_key_for_a_space_whose_key_is_on_its_way() {
    let mut s = Shell::with(vec![], true);
    s.spaces(&json!([]));
    s.meta
        .insert("cursors".into(), json!({ "p-me": 3 }).to_string());
    assert_eq!(
        s.sync_profile(),
        Outcome::Failed(Failure::code("no_profile"))
    );
    assert_eq!(s.made_profile, 1);
    assert!(s.keys_of("p-me").is_empty(), "no key minted");
    assert!(!s.records.contains_key("p-me"));
    // Stored among the spaces, with its profile here: the same, and the server isn't asked.
    s.spaces(&json!([profile_space(1)]));
    s.records
        .insert("p-me".into(), my_profile(&json!({ "name": "Alice" })));
    s.meta.remove("cursors");
    assert_eq!(
        s.sync_profile(),
        Outcome::Failed(Failure::code("no_profile"))
    );
    assert_eq!(s.made_profile, 1);
    assert!(s.keys_of("p-me").is_empty(), "no key minted");
}

/// Before this device pulled everything, another device's key may still come: nothing is made.
#[test]
fn nothing_is_made_before_everything_is_pulled() {
    let mut s = Shell::with(vec![], false);
    s.spaces(&json!([]));
    assert_eq!(
        s.sync_profile(),
        Outcome::Failed(Failure::code("no_profile"))
    );
    assert_eq!(s.made_profile, 0);
    assert!(s.keys_of("p-me").is_empty());
}

/// Settings › Profile (or the name asked before accepting an invitation) on an account without a
/// profile: it's made, then named.
#[test]
fn naming_an_account_without_a_profile_makes_it() {
    let mut s = Shell::with(vec![], true);
    s.spaces(&json!([]));
    let name = |s: &mut Shell| {
        s.sharing(SharingEvent::UpdateProfile {
            now: T0,
            changes: json!({ "name": " Alice ", "color": "teal" })
                .as_object()
                .unwrap()
                .clone(),
        })
    };
    // Handed out, not pulled yet: it waits.
    assert_eq!(name(&mut s), Outcome::Failed(Failure::code("no_profile")));
    assert!(s.keys_of("p-me").is_empty());
    s.spaces(&json!([profile_space(1)]));
    let out = name(&mut s);
    assert_eq!(
        out,
        Outcome::ProfileUpdated {
            space_id: "p-me".into()
        }
    );
    assert_eq!(s.made_profile, 1);
    assert_eq!(s.keys_of("p-me").len(), 1);
    let profile = Value::Object(s.records["p-me"].payload.clone().unwrap());
    assert_eq!(profile["fields"]["name"], "Alice");
    assert_eq!(profile["fields"]["color"], "teal");
}

/// The people of a shared list get the profile's key, sealed to them, when the list names them
/// with their keys; once, until the people change. Someone in the profile who shares no list
/// with the user any more is taken out of it.
#[test]
fn the_profile_goes_to_the_people_of_shared_lists() {
    let mut s = Shell::with(vec![bob_in("l1")], true);
    s.spaces(&json!([
        { "id": "p-me", "kind": "profile", "role": "owner", "members": 2 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
    ]));
    s.members.insert(
        "l1".into(),
        json!({ "members": [{ "id": ME, "email": "alice@example.com", "publicKey": "" }, bob()],
                "invited": [] }),
    );
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, { "id": "u3", "email": "carol@example.com" }],
                "invited": [] }),
    );
    // Made now: until its key is on the server another device's may still win, so it isn't sent
    // yet (d34ycVJj). Who shares no list any more goes all the same.
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 1));
    assert_eq!(s.made_profile, 0, "stored: the server isn't asked for it");
    assert_eq!(s.shares.len(), 0);
    s.members.remove("p-me");
    s.key_pushed("p-me");
    assert_eq!(s.sync_profile(), synced("p-me", false, 1, 0));
    assert_eq!(s.shares.len(), 1);
    let (space, body) = &s.shares[0];
    assert_eq!(space, "p-me");
    assert_eq!(body["to"], "u2");
    assert_eq!(body["kind"], "profile");
    // Sealed from the user to Bob: the profile space's key.
    let me = derive_identity(&MASTER).unwrap();
    let identity = derive_identity(&BOB).unwrap();
    let kem = derive_kem_identity(&BOB).unwrap();
    let bob_keys = Recipient {
        public_key: &identity.public_key,
        secret_key: identity.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let text = open_from_user(body["sealed"].as_str().unwrap(), &me.public_key, &bob_keys).unwrap();
    let message: Value = serde_json::from_slice(&text).unwrap();
    assert_eq!(message["spaceId"], "p-me");
    assert_eq!(
        from_base64(message["key"].as_str().unwrap()).unwrap(),
        from_base64(&s.profile_key()).unwrap()
    );
    assert_eq!(s.removed, [("p-me".to_owned(), "u3".to_owned())]);
    // Again, the lists unchanged: the server isn't asked.
    let asked = s.asked.clone();
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.asked, asked);
    assert_eq!(s.shares.len(), 1);
    // The list's people changed but it can't be read (a 403 just after leaving it): those known
    // are kept, nobody is taken out, and nothing fails.
    s.spaces(&json!([
        profile_space(2),
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t2" },
    ]));
    s.forbidden.insert("l1".into());
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.asked["l1"], asked["l1"] + 1, "asked again");
    assert_eq!(s.removed.len(), 1, "Bob stays");
}

/// Right after the app starts, a list whose people can't be read yet: someone in the profile
/// may be in it, so nobody is taken out in that run, even though the people of another list
/// changed what's sent. Once it's read, those in no shared list are taken out.
#[test]
fn nobody_is_taken_out_while_a_lists_people_are_unknown() {
    let mut s = Shell::with(vec![bob_in("l2"), my_profile_key()], true);
    s.spaces(&json!([
        profile_space(3),
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
        { "id": "l2", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
    ]));
    s.members
        .insert("l2".into(), json!({ "members": [bob()], "invited": [] }));
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, { "id": "u3", "email": "carol@example.com" }],
                "invited": [] }),
    );
    s.forbidden.insert("l1".into());
    assert_eq!(s.sync_profile(), synced("p-me", true, 1, 0));
    assert!(s.removed.is_empty(), "Carol may be in l1");
    // l1 read, without Carol: she's taken out now.
    s.forbidden.clear();
    s.members.insert(
        "l1".into(),
        json!({ "members": [{ "id": ME }], "invited": [] }),
    );
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, bob(), { "id": "u3", "email": "carol@example.com" }],
                "invited": [] }),
    );
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 1));
    assert_eq!(s.removed, [("p-me".to_owned(), "u3".to_owned())]);
}

/// The profile's people follow the shared lists': someone the list no longer names stays while
/// they're in it, and goes with the list (AfgZ1ESQ).
#[test]
fn the_profiles_people_follow_the_shared_lists() {
    let mut s = Shell::with(vec![bob_in("l1"), my_profile_key()], true);
    s.spaces(&json!([
        profile_space(2),
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
    ]));
    s.members.insert(
        "l1".into(),
        json!({ "members": [{ "id": ME }, bob()], "invited": [] }),
    );
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, bob()], "invited": [] }),
    );
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 0));
    s.records.remove(&bob_in("l1").id);
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert!(s.removed.is_empty(), "still in the list");
    s.spaces(&json!([profile_space(2)]));
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 1));
    assert_eq!(s.removed, [("p-me".to_owned(), "u2".to_owned())]);
}

/// A device that knows an old list of people takes Bob out; once it has read the list as it is
/// now, he gets the profile again, without a new key (AfgZ1ESQ).
#[test]
fn someone_an_old_list_of_people_lacked_gets_the_profile_again() {
    let mut s = Shell::with(vec![bob_in("l1"), my_profile_key()], true);
    let list = |tag: &str| {
        json!([
            profile_space(2),
            { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": tag },
        ])
    };
    s.spaces(&list("t1"));
    s.members.insert(
        "l1".into(),
        json!({ "members": [{ "id": ME }], "invited": [] }),
    );
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, bob()], "invited": [] }),
    );
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 1));
    let keys = |s: &Shell| s.records.values().filter(|r| r.key_id == "master").count();
    let before = keys(&s);
    s.spaces(&list("t2"));
    for (space, people) in [
        ("l1", json!([{ "id": ME }, bob()])),
        ("p-me", json!([{ "id": ME }])),
    ] {
        s.members
            .insert(space.into(), json!({ "members": people, "invited": [] }));
    }
    assert_eq!(s.sync_profile(), synced("p-me", false, 1, 0));
    assert_eq!(s.shares[0].1["to"], "u2");
    assert_eq!(keys(&s), before, "no new key");
}

/// Someone left in the profile while the user shares no list with anyone any more (the last one
/// left on another device): the first run after the app starts takes them out.
#[test]
fn someone_left_in_the_profile_with_no_shared_list_is_taken_out() {
    let mut s = Shell::with(vec![], true);
    s.spaces(&json!([profile_space(2)]));
    s.members.insert(
        "p-me".into(),
        json!({ "members": [{ "id": ME }, { "id": "u3", "email": "carol@example.com" }],
                "invited": [] }),
    );
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 1));
    assert_eq!(s.removed, [("p-me".to_owned(), "u3".to_owned())]);
    // Checked once: the next run doesn't ask again.
    let asked = s.asked.clone();
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.asked, asked);
}

/// Someone the server says is in a list, but whom the list's own records don't name with that
/// key, gets nothing: the server's word isn't enough.
#[test]
fn the_profile_goes_only_to_people_the_list_names() {
    let mut s = Shell::with(vec![my_profile_key()], true);
    s.spaces(&json!([
        profile_space(1),
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
    ]));
    s.members
        .insert("l1".into(), json!({ "members": [bob()], "invited": [] }));
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 0));
    assert!(s.shares.is_empty());
}

/// The list names Bob only a pull later (his member record comes after the list's members tag
/// changed): the next run gives him the profile, without asking the server for the list's people
/// again.
#[test]
fn someone_the_list_names_later_gets_it() {
    let mut s = Shell::with(vec![my_profile_key()], true);
    s.spaces(&json!([
        profile_space(1),
        { "id": "l1", "kind": "list", "role": "owner", "members": 2, "membersTag": "t1" },
    ]));
    s.members
        .insert("l1".into(), json!({ "members": [bob()], "invited": [] }));
    assert_eq!(s.sync_profile(), synced("p-me", true, 0, 0));
    assert!(s.shares.is_empty());
    s.records.insert(bob_in("l1").id.clone(), bob_in("l1"));
    assert_eq!(s.sync_profile(), synced("p-me", false, 1, 0));
    assert_eq!(s.shares.len(), 1);
    assert_eq!(s.shares[0].1["to"], "u2");
    assert_eq!(s.asked["l1"], 1, "the list's people read once");
}

/// After a sync that reached the server the core makes the profile by itself, as the web's
/// `#sync` runs `profiles.sync`: the server hands it out after the first, and the next, whose pull
/// lists it empty, mints its key.
#[test]
fn a_sync_makes_the_profile() {
    let mut s = Shell::with(vec![], true);
    // The app in front: its window shows the invitations.
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Invitations,
    }));
    s.done.clear();
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    let asked = |s: &Shell| {
        s.done
            .iter()
            .filter(|(c, _)| *c == Call::SyncProfile)
            .map(|(_, o)| o.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        asked(&s),
        [Outcome::Failed(Failure::code("no_profile"))],
        "handed out, its key waits for a pull"
    );
    assert_eq!(s.made_profile, 1);
    assert!(s.keys_of("p-me").is_empty());
    s.pull_spaces = json!([profile_space(1)]);
    s.done.clear();
    s.pushes = 0;
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(asked(&s), [synced("p-me", true, 0, 0)]);
    assert_eq!(s.keys_of("p-me").len(), 1);
    // The key minted goes out at once, not with the next change.
    assert_eq!(s.pushes, 1, "a push soon for the new key");
    s.pushes = 0;
    assert_eq!(s.sync_profile(), synced("p-me", false, 0, 0));
    assert_eq!(s.pushes, 0, "nothing new to push");
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Settings,
    }));
    let Some(Screen::Settings(m)) = s.core.screen(&ScreenKey::Settings) else {
        panic!("not settings")
    };
    assert_eq!(m.profile.as_ref().map(|p| p.name.as_str()), Some(""));
    assert_eq!(s.made_profile, 1, "made once");
}

/// A core woken in the background (a reminder, a background sync) starts the screens for the
/// account but shows none of the app's: its syncs leave the profile alone, as the web runs
/// `profiles.sync` only in the open app, and the list of devices.
#[test]
fn a_background_sync_leaves_the_profile_alone() {
    let mut s = Shell::with(vec![], true);
    s.done.clear();
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert!(
        s.done.iter().all(|(c, _)| *c != Call::SyncProfile),
        "{:?}",
        s.done
    );
    assert_eq!(s.made_profile, 0);
    assert!(s.asked.is_empty(), "no list's people asked");
    assert!(devices(&s).is_empty());
}

/// The devices listed as the user's: what they say they are.
fn devices(s: &Shell) -> Vec<Value> {
    s.records
        .values()
        .filter_map(|r| r.payload.clone().map(Value::Object))
        .filter(|p| p["type"] == "device")
        .map(|p| p["fields"]["ua"].clone())
        .collect()
}

/// The first sync that works while the app is in front puts this device on the user's list of
/// their devices, so their other devices can tell its edits from someone else's, and asks for a
/// push of it. One that failed doesn't, and no later sync writes it again, an engine opened again
/// neither.
#[test]
fn the_app_in_front_lists_this_device() {
    let mut s = Shell::with(vec![], true);
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Invitations,
    }));
    s.down = true;
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(devices(&s), Vec::<Value>::new(), "the sync failed");
    s.down = false;
    s.pushes = 0;
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(devices(&s), [json!("Android app")]);
    assert_eq!(s.pushes, 1, "a push soon for it");
    let written = |s: &Shell| {
        let own = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "device");
        let r = s.records.values().find(own).unwrap();
        (r.rev, r.payload.clone())
    };
    // The next one brings it to the server; it is not written again.
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    let before = written(&s);
    s.pushes = 0;
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    s.event(Event::Sync(SyncEvent::Open {
        now: T0,
        user_id: ME.into(),
        before_merge: false,
    }));
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.pushes, 0, "nothing new to push");
    assert_eq!(devices(&s).len(), 1);
    assert_eq!(written(&s), before);
}

/// The settings record's fields, if it was written.
fn settings_of(s: &Shell) -> Option<Value> {
    s.records
        .values()
        .filter_map(|r| r.payload.clone().map(Value::Object))
        .find(|p| p["type"] == "settings")
        .map(|p| p["fields"].clone())
}

/// A picture picked shows on the profile and is kept in the user's settings; Letters takes it
/// off the profile but keeps it there, so Picture brings it back (ProfileSettings.svelte).
#[test]
fn a_picture_is_kept_while_the_letters_show() {
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))], true);
    s.spaces(&json!([profile_space(1)]));
    // The settings record is there (Settings reads it again after a change of the profile).
    s.event(Event::Settings(
        ensydo_core::features::settings::Event::Update {
            now: T0,
            changes: json!({ "tips": true }).as_object().unwrap().clone(),
        },
    ));
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Settings,
    }));
    let picture = "data:image/webp;base64,UklGRg==";
    let update = |s: &mut Shell, avatar: Value| {
        s.sharing(SharingEvent::UpdateProfile {
            now: T0,
            changes: json!({ "avatar": avatar }).as_object().unwrap().clone(),
        })
    };
    let updated = Outcome::ProfileUpdated {
        space_id: "p-me".into(),
    };
    assert_eq!(update(&mut s, json!(picture)), updated);
    assert_eq!(
        Value::Object(s.records["p-me"].payload.clone().unwrap())["fields"]["avatar"],
        picture
    );
    assert_eq!(settings_of(&s).unwrap()["ownAvatar"], picture);
    assert_eq!(update(&mut s, Value::Null), updated);
    assert_eq!(
        Value::Object(s.records["p-me"].payload.clone().unwrap())["fields"]["avatar"],
        Value::Null
    );
    assert_eq!(settings_of(&s).unwrap()["ownAvatar"], picture, "kept");
    let Some(Screen::Settings(m)) = s.core.screen(&ScreenKey::Settings) else {
        panic!("not settings")
    };
    assert_eq!(m.own_avatar.as_deref(), Some(picture));
    assert_eq!(m.profile_colors.first().map(String::as_str), Some("red"));
    assert_eq!(m.profile_colors.last().map(String::as_str), Some("gray"));
}

/// Only an image's `data:` URL no longer than the web's limit is a picture.
#[test]
fn a_picture_must_be_an_image() {
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))], true);
    s.spaces(&json!([profile_space(1)]));
    for bad in [
        "https://example.com/a.png".to_owned(),
        format!("data:image/png;base64,{}", "A".repeat(90_000)),
    ] {
        let out = s.sharing(SharingEvent::UpdateProfile {
            now: T0,
            changes: json!({ "avatar": bad }).as_object().unwrap().clone(),
        });
        assert_eq!(out, Outcome::Failed(Failure::code("bad_profile")));
    }
    assert!(settings_of(&s).is_none());
}
