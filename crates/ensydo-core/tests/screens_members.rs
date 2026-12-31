//! The members screen ([`ScreenKey::Members`]): the core asks the server for a shared list's
//! people while the screen is shown, again after a flow changed them, and works out the rows
//! as `ShareDialog.svelte` does. A small shell answers storage from memory and the server from
//! a members answer the test sets.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::sharing::{Call, Event as SharingEvent, Outcome, Role, SharingOp};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::members::{
    Fetch, MembersScreen, RowRole, auto_person_color, display_name, initials,
};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Input, Request, Secrets, ServerOp, StorageOp};
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::protocol::PullResponse;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const T0: i64 = 1_765_000_000_000;
const ME: &str = "u1";

fn key() -> ScreenKey {
    ScreenKey::Members { list: "l1".into() }
}

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k", "payload": payload,
        "dirty": false, "rev": 1, "seq": 1, "deleted": false
    }))
    .unwrap()
}

/// Bob's profile, shared with the user through his contact record.
fn profile_records() -> Vec<LocalRecord> {
    vec![
        record(
            "c-bob",
            ME,
            &json!({ "type": "contact", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "userId": "u2", "profile": "p-bob" } }),
        ),
        record(
            "p-bob",
            "p-bob",
            &json!({ "type": "profile", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Bob Builder", "initials": "", "color": "teal",
                                "avatar": null } }),
        ),
    ]
}

fn person(id: &str, email: Option<&str>, role: Option<&str>) -> Value {
    let mut p = json!({ "id": id, "email": email, "publicKey": "" });
    if let Some(role) = role {
        p["role"] = json!(role);
    }
    p
}

/// The shell: a store in memory, a server that answers the members of `l1` and nothing else.
struct Shell {
    core: Core,
    records: Vec<LocalRecord>,
    meta: BTreeMap<String, String>,
    /// What `GET /spaces/l1/members` answers: status and JSON.
    members: (u16, Value),
    /// What the check before a handover answers.
    owner_check: u16,
    /// The spaces a pull answers (`None`: it fails).
    pulls: Option<Value>,
    /// How often the members were asked.
    asked: usize,
    open: Vec<Request>,
    /// The sharing flows that ended.
    done: Vec<(Call, Outcome)>,
    /// The screens told changed, in the order told.
    told: Vec<Vec<ScreenKey>>,
    /// The records written, in order.
    put: Vec<LocalRecord>,
    /// The server's other calls, as `METHOD path`.
    calls: Vec<String>,
}

impl Shell {
    fn new() -> Self {
        Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([7; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            records: profile_records(),
            meta: BTreeMap::from([("keyedIds".into(), "2".into())]),
            members: (200, json!({ "members": [], "invited": [] })),
            owner_check: 204,
            pulls: None,
            asked: 0,
            open: Vec::new(),
            done: Vec::new(),
            told: Vec::new(),
            put: Vec::new(),
            calls: Vec::new(),
        }
    }

    /// Signed in and started: the engine open, the screens' records read.
    fn started() -> Self {
        Self::new().start()
    }

    /// Opens the engine and starts the screens over the records it has.
    fn start(mut self) -> Self {
        let s = &mut self;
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
        self
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sharing(SharingOp::Done { call, result })) => {
                    self.done.push((call.clone(), result.clone()));
                }
                (None, Effect::Screens { changed }) => self.told.push(changed.clone()),
                (None, _) => {}
            }
        }
    }

    /// Sends `e`, then answers everything it leads to.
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
            let step = self.core.step(Input::AnswerAt {
                id: r.id.unwrap(),
                now: T0,
                answer,
            });
            self.take(step.output.unwrap());
        }
    }

    /// Answers what the store is asked, and nothing of the server.
    fn settle_storage(&mut self) {
        while let Some((i, op)) = self
            .open
            .iter()
            .enumerate()
            .find_map(|(i, r)| match &r.effect {
                Effect::Storage(op) => Some((i, op.clone())),
                _ => None,
            })
        {
            let r = self.open.remove(i);
            let answer = self.store(&op);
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
            StorageOp::Calendars => Answer::Calendars { calendars: vec![] },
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
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records.retain(|r| r.id != row.record.id);
                    self.records.push(row.record.clone());
                    self.put.push(row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::SetMetaIf {
                key,
                value,
                expected,
            } => {
                if self.meta.get(key) != expected.as_ref() {
                    return Answer::Put {
                        conflicts: vec![key.clone()],
                    };
                }
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::Remove { .. } | StorageOp::Clear => Answer::Done,
            _ => Answer::Records { records: vec![] },
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, method, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        self.calls.push(format!("{method:?} {path}"));
        if path.ends_with("/spaces/l1/pending/p1") {
            return Answer::Response {
                status: 200,
                body: b"{}".to_vec(),
            };
        }
        if path.ends_with("/spaces/l1/owner?to=u2") {
            return Answer::Response {
                status: self.owner_check,
                body: br#"{"error":"no_room"}"#.to_vec(),
            };
        }
        if let Some(spaces) = &self.pulls
            && path == "/sync/pull"
        {
            let pulled: PullResponse = serde_json::from_value(json!({
                "spaces": spaces, "records": [], "purged": [], "cursors": {}, "more": false
            }))
            .unwrap();
            return Answer::Response {
                status: 200,
                body: ensydo_types::wire::encode_wire(&pulled).unwrap(),
            };
        }
        if path.ends_with("/spaces/l1/members") {
            self.asked += 1;
            let (status, body) = &self.members;
            return Answer::Response {
                status: *status,
                body: serde_json::to_vec(body).unwrap(),
            };
        }
        Answer::Response {
            status: 503,
            body: b"{}".to_vec(),
        }
    }

    fn show(&mut self) {
        self.event(Event::Screens(screens::Event::Show { key: key() }));
    }

    fn screen(&self) -> MembersScreen {
        match self.core.screen(&key()) {
            Some(Screen::Members(m)) => (**m).clone(),
            other => panic!("not the members screen: {other:?}"),
        }
    }
}

/// Alice (the user) owns `l1`; Bob edits it; Carol watches; Dave is invited to watch; an agent
/// of the user's is in it; an address waits for an account.
fn alice_owns() -> Value {
    let mut agent = person("a1", None, Some("editor"));
    agent["agentOf"] = json!(ME);
    json!({
        "members": [
            person(ME, Some("alice@example.com"), Some("owner")),
            person("u2", Some("bob@example.com"), Some("editor")),
            person("u3", Some("carol.miller@example.com"), Some("viewer")),
            agent,
        ],
        "invited": [ { "id": "u4", "email": "dave@example.com", "publicKey": "",
                       "role": "viewer", "invitedBy": "u2" } ],
        "pending": [ { "id": "p1", "email": "erin@example.com", "via": "admin",
                       "invitedBy": ME, "expiresAt": "2026-12-30T00:00:00.000Z" } ],
    })
}

#[test]
fn the_people_come_from_the_server_once_shown() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    assert_eq!(s.asked, 0, "nothing asked before the screen is shown");
    s.show();
    assert_eq!(s.asked, 1);
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(
        m.can_invite && !m.can_leave,
        "the owner invites and can't leave"
    );
    let names: Vec<_> = m.people.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["alice", "Bob Builder", "carol.miller", "", "dave"]);
    let roles: Vec<_> = m.people.iter().map(|p| p.role).collect();
    assert_eq!(
        roles,
        [
            RowRole::Owner,
            RowRole::Editor,
            RowRole::Viewer,
            RowRole::Editor,
            RowRole::InvitedToWatch
        ]
    );
    let [me, bob, carol, agent, dave] = &m.people[..] else {
        panic!("{m:?}")
    };
    assert!(me.me && !me.can_remove && !me.can_make_owner);
    assert_eq!(
        bob.email.as_deref(),
        Some("bob@example.com"),
        "his name isn't his address"
    );
    assert_eq!(bob.avatar.color, "teal");
    assert_eq!(bob.avatar.letters, "BB");
    assert!(bob.can_remove && bob.can_make_owner);
    assert_eq!(carol.avatar.letters, "CM");
    assert_eq!(carol.avatar.color, auto_person_color("u3"));
    assert!(agent.agent && agent.email.is_none() && !agent.can_make_owner && agent.can_remove);
    assert!(dave.invited && dave.can_remove && !dave.can_make_owner);
    assert_eq!(m.pending.len(), 1);
    assert_eq!(m.pending[0].via.as_deref(), Some("admin"));
    assert!(m.pending[0].can_withdraw);
}

#[test]
fn an_editor_withdraws_only_their_own_invitations() {
    let mut s = Shell::started();
    let mut people = alice_owns();
    people["members"][0]["role"] = json!("editor");
    people["members"][1]["role"] = json!("owner");
    people["invited"][0]["invitedBy"] = json!(ME);
    people["pending"][0]["invitedBy"] = json!("u2");
    s.members = (200, people);
    s.show();
    let m = s.screen();
    assert!(m.can_invite && m.can_leave);
    let removable: Vec<_> = m.people.iter().map(|p| p.can_remove).collect();
    // Not the owner, not Carol; their own agent and their own invitation.
    assert_eq!(removable, [false, false, false, true, true]);
    assert!(m.people.iter().all(|p| !p.can_make_owner));
    assert!(!m.pending[0].can_withdraw);
}

#[test]
fn a_viewer_cannot_invite() {
    let mut s = Shell::started();
    let mut people = alice_owns();
    people["members"][0]["role"] = json!("viewer");
    s.members = (200, people);
    s.show();
    let m = s.screen();
    assert!(!m.can_invite && m.can_leave);
}

#[test]
fn a_list_the_server_does_not_know_has_only_the_user() {
    let mut s = Shell::started();
    s.members = (404, json!({}));
    s.show();
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.people.is_empty() && m.can_invite && !m.can_leave);
}

#[test]
fn the_members_are_whom_its_tasks_go_to() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    s.show();
    let m = s.screen();
    // Dave is only invited: not one to assign to.
    let ids: Vec<_> = m.assignees.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["u1", "u2", "u3", "a1"]);
    assert!(m.can_assign);
    let mut alone = Shell::started();
    alone.members = (404, json!({}));
    alone.show();
    let m = alone.screen();
    assert!(
        m.assignees.is_empty() && !m.can_assign,
        "a list of one's own"
    );
}

// @feature:tasks.follow
#[test]
fn a_shared_lists_tasks_can_be_followed() {
    // The web's `members.length > 1`: anyone of two members or more, invited ones not counted.
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    s.show();
    assert!(s.screen().can_follow);
    let mut invited = Shell::started();
    invited.members = (
        200,
        json!({
            "members": [person(ME, Some("alice@example.com"), Some("owner"))],
            "invited": [ { "id": "u4", "email": "dave@example.com", "publicKey": "",
                           "role": "viewer", "invitedBy": ME } ],
            "pending": [],
        }),
    );
    invited.show();
    assert!(
        !invited.screen().can_follow,
        "one member and one only invited"
    );
    let mut alone = Shell::started();
    alone.members = (404, json!({}));
    alone.show();
    assert!(!alone.screen().can_follow, "a list of one's own");
}

#[test]
fn a_change_to_the_people_asks_again_and_keeps_the_rows_meanwhile() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    s.show();
    assert_eq!(s.asked, 1);
    // Withdrawing an invitation by email: the flow drops what it kept, the screen asks again.
    let step = s
        .core
        .step(Input::Event(Event::Sharing(SharingEvent::WithdrawInvite {
            now: T0,
            list: "l1".into(),
            pending: "p1".into(),
        })));
    s.take(step.output.unwrap());
    // The withdrawal goes to the server; answer it, but not yet the members asked after it.
    let r = s.open.remove(0);
    let step = s.core.step(Input::AnswerAt {
        id: r.id.unwrap(),
        now: T0,
        answer: Answer::Response {
            status: 200,
            body: b"{}".to_vec(),
        },
    });
    s.take(step.output.unwrap());
    s.settle_storage();
    assert!(
        s.done
            .iter()
            .any(|(c, _)| matches!(c, Call::WithdrawInvite { .. })),
        "{:?}",
        s.done
    );
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Refreshing);
    assert_eq!(m.people.len(), 5, "the rows stay until the answer comes");
    let mut people = alice_owns();
    people["pending"] = json!([]);
    s.members = (200, people);
    s.settle();
    assert_eq!(s.asked, 2);
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.pending.is_empty());
}

/// The spaces a pull stored, with `l1`'s people as `members` and `tag` say.
fn pulled(s: &mut Shell, members: u32, tag: &str) {
    let spaces = json!([{ "id": "l1", "kind": "list", "role": "owner",
                          "members": members, "membersTag": tag }]);
    s.meta.insert("spaces".into(), spaces.to_string());
}

// @feature:share.live
#[test]
fn a_pull_that_says_the_people_changed_asks_again_and_one_that_does_not_asks_nothing() {
    let mut s = Shell::new();
    s.members = (200, alice_owns());
    pulled(&mut s, 4, "a");
    let mut s = s.start();
    s.show();
    assert_eq!(s.asked, 1);
    // Syncs that bring no change to who's in it (the server's "sync" for a task): not asked.
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.asked, 1, "{:?}", s.calls);
    // Someone accepted on another device: the pull's `membersTag` moved, the people are asked
    // again, and the new member shows without the screen being shown again.
    let mut people = alice_owns();
    people["members"].as_array_mut().unwrap().push(person(
        "u5",
        Some("fay@example.com"),
        Some("editor"),
    ));
    s.members = (200, people);
    pulled(&mut s, 5, "b");
    s.told.clear();
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.asked, 2);
    assert!(s.told.iter().flatten().any(|k| *k == key()), "{:?}", s.told);
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.people.iter().any(|p| p.name == "fay"), "{:?}", m.people);
    // Removed meanwhile on another device: asked again, by the count alone on a server without
    // the tag.
    s.meta.insert(
        "spaces".into(),
        json!([{ "id": "l1", "kind": "list", "role": "owner", "members": 4 }]).to_string(),
    );
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.asked, 3);
}

#[test]
fn offline_it_fails_once_and_asks_again_when_shown_again() {
    let mut s = Shell::started();
    s.members = (503, json!({}));
    s.show();
    assert_eq!(s.asked, 1);
    assert_eq!(s.screen().fetch, Fetch::Failed);
    // Other steps don't ask again.
    s.event(Event::Screens(screens::Event::Tick { now: T0 + 1 }));
    assert_eq!(s.asked, 1);
    s.members = (200, alice_owns());
    s.show();
    assert_eq!(s.asked, 2);
    assert_eq!(s.screen().fetch, Fetch::Ready);
}

#[test]
fn each_time_it_is_shown_it_asks_again() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    s.show();
    s.event(Event::Screens(screens::Event::Hide { key: key() }));
    s.event(Event::Screens(screens::Event::Tick { now: T0 + 1 }));
    assert_eq!(s.asked, 1, "hidden, nothing is asked");
    // Meanwhile Dave accepted on his phone: the next time it's shown he's a member.
    let mut people = alice_owns();
    let dave = people["invited"][0].clone();
    people["members"].as_array_mut().unwrap().push(dave);
    people["members"][4]["role"] = json!("viewer");
    people["invited"] = json!([]);
    s.members = (200, people);
    s.show();
    assert_eq!(s.asked, 2);
    let m = s.screen();
    assert_eq!(m.fetch, Fetch::Ready);
    assert!(m.people.iter().all(|p| !p.invited));
    // Shown again while shown: asked again, the rows kept meanwhile.
    let step = s
        .core
        .step(Input::Event(Event::Screens(screens::Event::Show {
            key: key(),
        })));
    s.take(step.output.unwrap());
    assert_eq!(s.screen().fetch, Fetch::Refreshing);
    assert_eq!(s.screen().people.len(), 5);
    s.settle();
    assert_eq!(s.asked, 3);
}

#[test]
fn shown_again_before_the_answer_it_asks_once() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    for e in [
        screens::Event::Show { key: key() },
        screens::Event::Hide { key: key() },
        screens::Event::Show { key: key() },
    ] {
        let step = s.core.step(Input::Event(Event::Screens(e)));
        s.take(step.output.unwrap());
    }
    s.settle();
    assert_eq!(s.asked, 1);
    assert_eq!(s.screen().fetch, Fetch::Ready);
    assert_eq!(s.screen().people.len(), 5);
}

#[test]
fn a_change_while_asking_asks_again_after_the_answer() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    let step = s
        .core
        .step(Input::Event(Event::Screens(screens::Event::Show {
            key: key(),
        })));
    s.take(step.output.unwrap());
    // The members ask is out; a withdrawal starts and finishes before it's answered.
    let step = s
        .core
        .step(Input::Event(Event::Sharing(SharingEvent::WithdrawInvite {
            now: T0,
            list: "l1".into(),
            pending: "p1".into(),
        })));
    s.take(step.output.unwrap());
    // With nothing kept yet, the withdrawal asks for the people itself (the newest ask).
    let own = s
        .open
        .iter()
        .rposition(|r| matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path.ends_with("/members")))
        .unwrap();
    let r = s.open.remove(own);
    let step = s.core.step(Input::AnswerAt {
        id: r.id.unwrap(),
        now: T0,
        answer: Answer::Response {
            status: 200,
            body: serde_json::to_vec(&alice_owns()).unwrap(),
        },
    });
    s.take(step.output.unwrap());
    s.settle_storage();
    let withdraw = s
        .open
        .iter()
        .position(|r| matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path.contains("/pending")))
        .unwrap_or_else(|| panic!("no withdrawal asked: {:?}", s.open));
    let r = s.open.remove(withdraw);
    let step = s.core.step(Input::AnswerAt {
        id: r.id.unwrap(),
        now: T0,
        answer: Answer::Response {
            status: 200,
            body: b"{}".to_vec(),
        },
    });
    s.take(step.output.unwrap());
    // The first answer may be from before the withdrawal: once it's in, it's asked again.
    s.settle();
    assert_eq!(s.asked, 2, "asked again after the change");
    assert_eq!(s.screen().fetch, Fetch::Ready);
}

#[test]
fn showing_tells_the_screen_once() {
    let mut s = Shell::started();
    s.members = (200, alice_owns());
    s.told.clear();
    let step = s
        .core
        .step(Input::Event(Event::Screens(screens::Event::Show {
            key: key(),
        })));
    s.take(step.output.unwrap());
    assert_eq!(s.told, [vec![key()]], "one notification in the step");
    assert_eq!(s.screen().fetch, Fetch::Loading);
    s.told.clear();
    s.settle();
    assert_eq!(s.told.iter().flatten().count(), 1, "{:?}", s.told);
    // A failed screen shown again is told once too, already asking.
    s.members = (503, json!({}));
    s.show();
    assert_eq!(s.screen().fetch, Fetch::Failed);
    assert!(s.screen().people.is_empty(), "a failed ask has no rows");
    s.told.clear();
    let step = s
        .core
        .step(Input::Event(Event::Screens(screens::Event::Show {
            key: key(),
        })));
    s.take(step.output.unwrap());
    assert_eq!(s.told, [vec![key()]]);
    assert_eq!(s.screen().fetch, Fetch::Loading);
}

#[test]
fn before_the_engine_is_open_the_screen_fails_without_a_loop() {
    let mut s = Shell::new();
    s.event(Event::Screens(screens::Event::Start {
        now: T0,
        zone: "UTC".into(),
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
    s.show();
    assert_eq!(s.screen().fetch, Fetch::Failed);
    assert_eq!(
        s.done
            .iter()
            .filter(|(c, _)| matches!(c, Call::Members { .. }))
            .count(),
        1
    );
}

/// `people.ts` and `colors.ts` as the web computes them: `fixtures/people.fixture.json`, made
/// by `apps/web/src/lib/rust-people-fixtures.test.ts`.
#[test]
fn names_letters_and_colours_match_the_web() {
    let text = include_str!("../fixtures/people.fixture.json");
    let fixture: Value = serde_json::from_str(text).unwrap();
    let cases = fixture["cases"].as_array().unwrap();
    assert!(cases.len() > 10);
    for c in cases {
        let input = c["input"].as_str();
        assert_eq!(display_name(input), c["displayName"], "displayName {c}");
        assert_eq!(initials(input), c["initials"], "initials {c}");
        assert_eq!(
            auto_person_color(input.unwrap_or("")),
            c["autoPersonColor"],
            "autoPersonColor {c}"
        );
    }
}

/// The list `l1` and a chore in it that takes turns between `u3` (gone from the list since)
/// and the user: `u3`'s turn by the routine alone, the user's among the list's people now.
fn chore_records() -> Vec<LocalRecord> {
    vec![
        record(
            "l1",
            "l1",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Home", "order": "a" } }),
        ),
        record(
            "h1",
            "l1",
            &json!({ "type": "habit", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "name": "Bins", "kind": "chore", "order": "a",
                                "goal": { "per": "day", "count": 1 },
                                "often": { "type": "every", "n": 1, "unit": "week", "from": "done" },
                                "who": { "mode": "turns", "members": ["u3", ME] } } }),
        ),
    ]
}

fn today_routines(s: &Shell) -> Vec<String> {
    match s.core.screen(&ScreenKey::today()) {
        Some(Screen::Today(t)) => t.routines.iter().map(|r| r.id.clone()).collect(),
        other => panic!("not Today: {other:?}"),
    }
}

fn today(s: &mut Shell, show: bool) {
    let key = ScreenKey::today();
    s.event(Event::Screens(if show {
        screens::Event::Show { key }
    } else {
        screens::Event::Hide { key }
    }));
}

#[test]
fn today_asks_the_people_of_a_list_whose_chore_takes_turns() {
    let mut s = Shell::new();
    s.records.extend(chore_records());
    let mut s = s.start();
    s.members = (200, alice_owns());
    today(&mut s, true);
    assert_eq!(s.asked, 1, "the list's people are asked once");
    assert_eq!(
        today_routines(&s),
        ["h1"],
        "the user's turn among the list's people"
    );
    // Hidden, they're let go; shown again, asked again.
    today(&mut s, false);
    today(&mut s, true);
    assert_eq!(s.asked, 2);
}

#[test]
fn without_the_people_the_turn_is_the_routines() {
    let mut s = Shell::new();
    s.records.extend(chore_records());
    let mut s = s.start();
    s.members = (503, json!({}));
    today(&mut s, true);
    assert_eq!(s.asked, 1);
    assert!(
        today_routines(&s).is_empty(),
        "u3's turn while the list's people aren't known"
    );
}

#[test]
fn hiding_the_members_screen_keeps_the_people_today_needs() {
    let mut s = Shell::new();
    s.records.extend(chore_records());
    let mut s = s.start();
    s.members = (200, alice_owns());
    today(&mut s, true);
    s.show();
    assert_eq!(s.asked, 2, "the members screen asks each time it's shown");
    s.event(Event::Screens(screens::Event::Hide { key: key() }));
    assert_eq!(today_routines(&s), ["h1"]);
    // Today keeps them: shown again, the members screen asks once more, Today doesn't.
    s.show();
    assert_eq!(s.asked, 3);
}

#[test]
fn a_routines_day_has_the_people_its_details_asked_for() {
    let mut s = Shell::new();
    let mut records = chore_records();
    // (A routine to build: its day asks for nobody itself.)
    let fields = records[1].payload.as_mut().unwrap();
    fields["fields"]["kind"] = json!("build");
    fields["fields"]["who"] = json!({ "mode": "each" });
    s.records.extend(records);
    let mut s = s.start();
    s.members = (200, alice_owns());
    let day = ScreenKey::RoutineDay {
        id: "h1".into(),
        date: "2026-11-01".into(),
    };
    s.event(Event::Screens(screens::Event::Show { key: day.clone() }));
    assert_eq!(s.asked, 0);
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Routine { id: "h1".into() },
    }));
    assert_eq!(s.asked, 1);
    match s.core.screen(&day) {
        Some(Screen::RoutineDay(d)) => assert!(!d.people.is_empty(), "nobody on its day"),
        other => panic!("not the day: {other:?}"),
    }
}

#[test]
fn a_new_start_keeps_the_people_today_has() {
    let mut s = Shell::new();
    s.records.extend(chore_records());
    let mut s = s.start();
    s.members = (200, alice_owns());
    today(&mut s, true);
    assert_eq!(s.asked, 1);
    s.event(Event::Screens(screens::Event::Start {
        now: T0,
        zone: "Europe/Berlin".into(),
        me: Some(ME.into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_starts_on: Some(0),
        server: None,
        email: None,
    }));
    assert_eq!(s.asked, 1, "not asked again");
    assert_eq!(today_routines(&s), ["h1"]);
}

/// A key of 32 equal bytes, base64.
fn key_of(byte: u8) -> String {
    use base64ct::Encoding as _;
    base64ct::Base64::encode_string(&[byte; 32])
}

/// The contact record the user's devices keep for `user` (its id worked out from the master
/// key, as the kernel's), with `public_key` pinned.
fn contact_for(user: &str, public_key: &str) -> LocalRecord {
    let id_key = derive_id_key(&[0x5c; 32]).unwrap();
    let id = record_ids::contact(id_key.as_slice(), user).unwrap();
    record(
        &id,
        ME,
        &json!({ "type": "contact", "schema": 4, "t": "0000000070000dev1",
                "fields": { "userId": user, "publicKey": public_key, "verified": true,
                            "keyEpoch": 99 } }),
    )
}

#[test]
fn a_row_warns_when_the_persons_key_changed() {
    let mut s = Shell::new();
    // Carol's key is pinned as A; the server gives B now. Dave's is pinned as it is.
    s.records.push(contact_for("u3", &key_of(1)));
    s.records.push(contact_for("u4", &key_of(4)));
    let mut s = s.start();
    let mut people = alice_owns();
    people["members"][0]["publicKey"] = json!(key_of(9));
    people["members"][2]["publicKey"] = json!(key_of(2));
    people["invited"][0]["publicKey"] = json!(key_of(4));
    s.members = (200, people);
    s.show();
    let m = s.screen();
    let changed: Vec<_> = m.people.iter().map(|p| p.key_changed).collect();
    // The user's own row, Bob (no key: new), Carol (changed), the agent, Dave (known).
    assert_eq!(changed, [false, false, true, false, false]);
    assert!(!m.people[2].fingerprint.is_empty(), "her code to compare");
    // The check is the kernel's peekKey: it leaves a changed key as it was pinned.
    assert!(s.put.is_empty(), "nothing trusted by looking: {:?}", s.put);
}

#[test]
fn the_leave_question_names_the_owner() {
    let mut s = Shell::started();
    let mut people = alice_owns();
    people["members"][0]["role"] = json!("viewer");
    people["members"][1]["role"] = json!("owner");
    s.members = (200, people);
    s.show();
    let m = s.screen();
    // A list to look at is left; only a routine is watched.
    assert!(m.can_leave && !m.watching && !m.routine);
    assert_eq!(m.owner_name.as_deref(), Some("Bob Builder"));
}

#[test]
fn a_routines_list_is_watched_and_its_share_asks_the_roles() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Read", "order": "a", "forRoutine": true } }),
    ));
    let mut s = s.start();
    s.members = (200, alice_owns());
    s.show();
    let m = s.screen();
    assert!(m.routine && !m.watching);
    assert!(m.people.iter().all(|p| !p.can_set_role));
    assert!(m.pending.iter().all(|p| !p.can_set_role));

    let mut people = alice_owns();
    people["members"][0]["role"] = json!("viewer");
    people["members"][1]["role"] = json!("owner");
    s.members = (200, people);
    s.event(Event::Screens(screens::Event::Hide { key: key() }));
    s.show();
    let m = s.screen();
    assert!(m.can_leave && m.watching);
}

// @feature:share.look-only
#[test]
fn the_owner_says_what_an_invited_address_may_do() {
    let mut s = Shell::started();
    let mut people = alice_owns();
    people["pending"][0]["role"] = json!("viewer");
    s.members = (200, people.clone());
    s.show();
    let row = &s.screen().pending[0];
    assert!(row.looks && row.can_set_role, "{row:?}");
    s.event(Event::Sharing(SharingEvent::SetInviteRole {
        now: T0,
        list: "l1".into(),
        pending: "p1".into(),
        role: Role::Editor,
    }));
    assert!(s.calls.contains(&"Put /spaces/l1/pending/p1".to_owned()));
    assert!(
        s.done
            .iter()
            .any(|d| matches!(d, (Call::SetInviteRole { .. }, Outcome::RoleSet))),
        "{:?}",
        s.done
    );
    // Bob, an editor, may invite but not say that.
    people["members"][0]["role"] = json!("editor");
    people["members"][1]["role"] = json!("owner");
    let mut s = Shell::started();
    s.members = (200, people);
    s.show();
    let m = s.screen();
    assert!(m.pending.iter().all(|p| !p.can_set_role));
    assert!(m.people.iter().all(|p| !p.can_set_role));
}

#[test]
fn withdrawing_an_invitation_the_user_sent_marks_it_done() {
    let id_key = derive_id_key(&[0x5c; 32]).unwrap();
    let noted = record_ids::invited(id_key.as_slice(), "l1", "erin@example.com").unwrap();
    let mut s = Shell::new();
    s.records.push(record(
        &noted,
        ME,
        &json!({ "type": "invited", "schema": 4, "t": "0000000070000dev1",
                "fields": { "list": "l1", "email": "erin@example.com",
                            "at": "2026-12-01T00:00:00.000Z" } }),
    ));
    let mut s = s.start();
    s.members = (200, alice_owns());
    s.show();
    s.event(Event::Sharing(SharingEvent::WithdrawInvite {
        now: T0,
        list: "l1".into(),
        pending: "p1".into(),
    }));
    assert!(s.calls.iter().any(|c| c.ends_with("/spaces/l1/pending/p1")));
    assert!(
        s.done
            .iter()
            .any(|(c, o)| matches!(c, Call::WithdrawInvite { .. })
                && matches!(o, Outcome::Withdrawn)),
        "{:?}",
        s.done
    );
    let done = s
        .put
        .iter()
        .find(|r| r.id == noted)
        .expect("the note written");
    let fields = done.payload.as_ref().unwrap()["fields"].clone();
    assert_eq!(fields["done"], json!(true), "not sent later: {fields}");
}

#[test]
fn withdrawing_someone_elses_invitation_leaves_the_users_notes() {
    let mut s = Shell::started();
    let mut people = alice_owns();
    people["pending"][0]["invitedBy"] = json!("u2");
    s.members = (200, people);
    s.show();
    s.event(Event::Sharing(SharingEvent::WithdrawInvite {
        now: T0,
        list: "l1".into(),
        pending: "p1".into(),
    }));
    assert!(s.done.iter().any(|(_, o)| matches!(o, Outcome::Withdrawn)));
    assert!(s.put.is_empty(), "{:?}", s.put);
}

fn task(id: &str, assignee: &str) -> LocalRecord {
    record(
        id,
        "l1",
        &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "kind": "task", "title": id, "order": id, "listId": "l1",
                            "assignee": assignee } }),
    )
}

#[test]
fn leaving_unassigns_the_users_tasks_first() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    s.records.push(task("t-mine", ME));
    s.records.push(task("t-bob", "u2"));
    let mut s = s.start();
    s.event(Event::Sharing(SharingEvent::Leave {
        now: T0,
        list: "l1".into(),
    }));
    let written: Vec<_> = s.put.iter().map(|r| r.id.as_str()).collect();
    assert!(written.contains(&"t-mine"), "{written:?}");
    assert!(!written.contains(&"t-bob"), "{written:?}");
    let mine = s.put.iter().rfind(|r| r.id == "t-mine").unwrap();
    assert_eq!(
        mine.payload.as_ref().unwrap()["fields"]["assignee"],
        Value::Null
    );
    // Offline (this server answers nothing), the sync fails: the user stays in the list.
    assert!(
        s.done
            .iter()
            .any(|(c, o)| matches!(c, Call::Leave { .. }) && matches!(o, Outcome::Failed(_))),
        "{:?}",
        s.done
    );
    assert!(
        !s.calls.iter().any(|c| c.contains("/members/")),
        "{:?}",
        s.calls
    );
}

#[test]
fn a_viewer_leaving_writes_nothing_first() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    s.records.push(task("t-mine", ME));
    s.meta.insert(
        "spaces".into(),
        json!([{ "id": "l1", "kind": "list", "role": "viewer", "members": 2 }]).to_string(),
    );
    let mut s = s.start();
    s.calls.clear();
    s.event(Event::Sharing(SharingEvent::Leave {
        now: T0,
        list: "l1".into(),
    }));
    assert!(!s.put.iter().any(|r| r.id == "t-mine"), "{:?}", s.put);
    assert!(
        !s.calls.iter().any(|c| c.contains("/sync/")),
        "{:?}",
        s.calls
    );
    // Straight to leaving (this server refuses it).
    assert!(
        s.calls.iter().any(|c| c.contains("/spaces/l1/members/")),
        "{:?}",
        s.calls
    );
}

#[test]
fn withdrawing_with_no_people_kept_asks_for_them_and_marks_it_done() {
    let id_key = derive_id_key(&[0x5c; 32]).unwrap();
    let noted = record_ids::invited(id_key.as_slice(), "l1", "erin@example.com").unwrap();
    let mut s = Shell::new();
    s.records.push(record(
        &noted,
        ME,
        &json!({ "type": "invited", "schema": 4, "t": "0000000070000dev1",
                "fields": { "list": "l1", "email": "erin@example.com",
                            "at": "2026-12-01T00:00:00.000Z" } }),
    ));
    let mut s = s.start();
    s.members = (200, alice_owns());
    // The screen isn't shown: nothing kept.
    s.event(Event::Sharing(SharingEvent::WithdrawInvite {
        now: T0,
        list: "l1".into(),
        pending: "p1".into(),
    }));
    assert_eq!(s.asked, 1);
    assert!(s.done.iter().any(|(_, o)| matches!(o, Outcome::Withdrawn)));
    let done = s
        .put
        .iter()
        .find(|r| r.id == noted)
        .expect("the note written");
    assert_eq!(
        done.payload.as_ref().unwrap()["fields"]["done"],
        json!(true)
    );
}

#[test]
fn a_list_isnt_handed_to_someone_without_room_for_it() {
    // What the server was asked for after the check, and how the handover ended.
    let hand_over = |owner_check: u16| {
        let mut s = Shell::started();
        s.members = (200, alice_owns());
        s.owner_check = owner_check;
        s.calls.clear();
        s.event(Event::Sharing(SharingEvent::MakeOwner {
            now: T0,
            list: "l1".into(),
            user: "u2".into(),
        }));
        let at = s.calls.iter().position(|c| c.contains("/owner?to=u2"));
        let after = s.calls.split_off(at.expect("asked first") + 1);
        let failed = s.done.iter().find_map(|(c, o)| match (c, o) {
            (Call::MakeOwner { .. }, Outcome::Failed(f)) => Some(f.clone()),
            _ => None,
        });
        (after, failed)
    };
    let (after, failed) = hand_over(413);
    assert!(after.is_empty(), "nobody is told of it: {after:?}");
    let failed = failed.expect("refused");
    assert_eq!(
        (failed.code.as_str(), failed.status),
        ("no_room", Some(413))
    );
    // With room, and at a server from before the check, it goes on.
    for status in [204, 404, 405] {
        let (after, _) = hand_over(status);
        assert!(!after.is_empty(), "{status}");
    }
}

// A handover pulls within its own call. A task added right after the user handed their Inbox over
// went to the list's new owner: which list is the Inbox was only worked out anew after a sync.
// @feature:share.members
#[test]
fn a_list_handed_over_is_the_inbox_no_longer_before_the_next_sync() {
    let own = json!({ "id": "l1", "kind": "list", "role": "owner", "members": 2 });
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Inbox", "order": "a", "inbox": true } }),
    ));
    s.meta.insert("spaces".into(), json!([own]).to_string());
    let mut s = s.start();
    let inbox = |s: &Shell| match s.core.screen(&ScreenKey::Browse) {
        Some(Screen::Browse(b)) => serde_json::to_value(b).unwrap()["inbox"]["id"].clone(),
        other => panic!("not Browse: {other:?}"),
    };
    s.event(Event::Screens(screens::Event::Show {
        key: ScreenKey::Browse,
    }));
    assert_eq!(inbox(&s), "l1");
    s.members = (200, alice_owns());
    s.pulls = Some(json!([
        { "id": "l1", "kind": "list", "role": "editor", "members": 2, "owner": "u2" }
    ]));
    s.event(Event::Sharing(SharingEvent::MakeOwner {
        now: T0,
        list: "l1".into(),
        user: "u2".into(),
    }));
    assert!(
        s.meta["spaces"].contains("editor"),
        "{:?}",
        s.meta["spaces"]
    );
    assert_eq!(inbox(&s), Value::Null);
}

// Someone taken out of a shared list stays on its tasks' records: rows and the card show nobody
// (the web's `assigneeOf`), without the list's people being shown anywhere.
// @feature:share.assign
#[test]
fn someone_who_left_the_list_no_longer_shows_on_its_tasks() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    s.records.push(task("t-bob", "u2"));
    s.records.push(task("t-carol", "u3"));
    s.members = (200, alice_owns());
    pulled(&mut s, 4, "a");
    let mut s = s.start();
    let list = ScreenKey::List {
        id: "l1".into(),
        look: screens::list::ListLook::default(),
    };
    let card = ScreenKey::Task { id: "t-bob".into() };
    for key in [&list, &card] {
        s.event(Event::Screens(screens::Event::Show { key: key.clone() }));
    }
    let read = |s: &Shell| -> Value {
        serde_json::from_str(&s.core.screens().shell_json(&list).unwrap().unwrap()).unwrap()
    };
    let assignee = |s: &Shell| match s.core.screen(&card) {
        Some(Screen::Task(t)) => t.assignee.as_ref().map(|a| a.name.clone()),
        other => panic!("not the card: {other:?}"),
    };
    assert_eq!(s.asked, 1, "asked once, whatever is shown");
    let before = read(&s);
    assert_eq!(before["rowPeople"]["u2"]["name"], json!("Bob Builder"));
    assert!(before.get("rowGone").is_none(), "{before}");
    assert_eq!(assignee(&s).as_deref(), Some("Bob Builder"));

    // Bob is taken out on another device.
    let mut people = alice_owns();
    people["members"].as_array_mut().unwrap().remove(1);
    s.members = (200, people);
    pulled(&mut s, 3, "b");
    s.told.clear();
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.asked, 2);
    for key in [&list, &card] {
        assert!(s.told.iter().flatten().any(|k| k == key), "{:?}", s.told);
    }
    assert_eq!(read(&s)["rowGone"], json!({ "u2": ["l1"] }));
    assert_eq!(assignee(&s), None);

    // The list no longer shared: nobody, though the server can't be asked who is in it.
    s.members = (503, json!({}));
    pulled(&mut s, 1, "c");
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(read(&s)["rowGone"], json!({ "u2": ["l1"], "u3": ["l1"] }));
}

/// The list `l1` as the shell reads it: who left it, by its rows' people.
fn rows_gone(s: &Shell, list: &ScreenKey) -> Value {
    let json = s.core.screens().shell_json(list).unwrap().unwrap();
    serde_json::from_str::<Value>(&json).unwrap()["rowGone"].clone()
}

// Who left stays known for the next start without a server, and a task assigned to them that
// comes in later asks who is in its list.
// @feature:share.assign
#[test]
fn who_left_is_known_offline_and_for_tasks_that_come_later() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    let mut people = alice_owns();
    people["members"].as_array_mut().unwrap().remove(1);
    s.members = (200, people);
    pulled(&mut s, 3, "a");
    let mut s = s.start();
    let list = ScreenKey::List {
        id: "l1".into(),
        look: screens::list::ListLook::default(),
    };
    s.event(Event::Screens(screens::Event::Show { key: list.clone() }));
    assert_eq!(s.asked, 0, "nobody assigned: nobody asked for");
    // Someone's edit from before Bob was taken out comes in.
    s.records.push(task("t-bob", "u2"));
    s.event(Event::Screens(screens::Event::Changed {
        ids: vec!["t-bob".into()],
    }));
    assert_eq!(s.asked, 1);
    assert_eq!(rows_gone(&s, &list), json!({ "u2": ["l1"] }));

    // To the background, and started again without the server.
    s.event(Event::Screens(screens::Event::Keep));
    let mut next = Shell::new();
    next.records.clone_from(&s.records);
    next.meta.clone_from(&s.meta);
    next.members = (503, json!({}));
    let mut next = next.start();
    next.event(Event::Screens(screens::Event::Show { key: list.clone() }));
    assert_eq!(rows_gone(&next, &list), json!({ "u2": ["l1"] }));
}

// Someone who accepted since the last pull and was just seen by the assign menu isn't hidden.
// @feature:share.assign
#[test]
fn someone_who_just_joined_shows_before_the_next_pull() {
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    s.records.push(task("t-bob", "u2"));
    s.members = (200, alice_owns());
    pulled(&mut s, 1, "a");
    let mut s = s.start();
    let list = ScreenKey::List {
        id: "l1".into(),
        look: screens::list::ListLook::default(),
    };
    s.event(Event::Screens(screens::Event::Show { key: list.clone() }));
    assert_eq!(rows_gone(&s, &list), json!({ "u2": ["l1"] }));
    s.show();
    assert_eq!(rows_gone(&s, &list), Value::Null);
}

// The filter's "Assigned to" doesn't offer someone who left, and their tasks are nobody's there
// (`TagFilterBar`, `TaskFilter` over `assigneeOf`).
// @feature:share.assign
#[test]
fn someone_who_left_is_not_in_the_filter_and_their_tasks_are_nobodys() {
    use screens::list_filter::{FilterPick, ListFilter, ListFilters};
    let mut s = Shell::new();
    s.records.push(record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Groceries", "order": "a" } }),
    ));
    s.records.push(task("t-bob", "u2"));
    s.records.push(task("t-carol", "u3"));
    s.members = (200, alice_owns());
    pulled(&mut s, 4, "a");
    let mut s = s.start();
    let look = |who: Option<&str>| screens::list::ListLook {
        filter: who.map(|w| ListFilter {
            assignees: [(w.to_owned(), FilterPick::In)].into(),
            ..ListFilter::default()
        }),
        ..screens::list::ListLook::default()
    };
    let list = |who| ScreenKey::List {
        id: "l1".into(),
        look: look(who),
    };
    let (all, nobodys, bobs) = (list(None), list(Some("none")), list(Some("u2")));
    for key in [&all, &nobodys, &bobs] {
        s.event(Event::Screens(screens::Event::Show { key: key.clone() }));
    }
    let model = |s: &Shell, key: &ScreenKey| -> (Vec<String>, Vec<String>) {
        let json = s.core.screens().shell_json(key).unwrap().unwrap();
        let v: Value = serde_json::from_str(&json).unwrap();
        let filters: ListFilters = serde_json::from_value(v["filters"].clone()).unwrap();
        let rows = ["t-bob", "t-carol"].map(str::to_owned);
        (
            filters.assignees.into_iter().map(|a| a.id).collect(),
            rows.into_iter()
                .filter(|id| json.contains(&format!("\"id\":\"{id}\"")))
                .collect(),
        )
    };
    // By name: Bob Builder, then carol.miller (named by her address, 0mn7OSZk).
    assert_eq!(model(&s, &all).0, ["u2", "u3"]);
    assert_eq!(model(&s, &nobodys).1, [""; 0]);
    assert_eq!(model(&s, &bobs).1, ["t-bob"]);

    let mut people = alice_owns();
    people["members"].as_array_mut().unwrap().remove(1);
    s.members = (200, people);
    pulled(&mut s, 3, "b");
    s.told.clear();
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    for key in [&all, &nobodys, &bobs] {
        assert!(s.told.iter().flatten().any(|k| k == key), "{:?}", s.told);
    }
    assert_eq!(model(&s, &all).0, ["u3", "none"]);
    assert_eq!(model(&s, &nobodys).1, ["t-bob"]);
    // (Chosen before: still offered, to let go of; by name, as above.)
    assert_eq!(model(&s, &bobs).0, ["u2", "u3", "none"]);
    assert_eq!(model(&s, &bobs).1, [""; 0]);

    // A change to one task patches the list's filter bar.
    s.records.retain(|r| r.id != "t-carol");
    s.records.push(task("t-carol", "u2"));
    s.event(Event::Screens(screens::Event::Changed {
        ids: vec!["t-carol".into()],
    }));
    assert_eq!(model(&s, &nobodys).1, ["t-bob", "t-carol"]);
    assert_eq!(model(&s, &all).0, [""; 0]);
}
