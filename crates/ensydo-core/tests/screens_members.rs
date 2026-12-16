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

use ensydo_core::features::sharing::{Call, Event as SharingEvent, Outcome, SharingOp};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::members::{
    Fetch, MembersScreen, RowRole, auto_person_color, display_name, initials,
};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Input, Request, Secrets, ServerOp, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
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
    /// How often it was asked.
    asked: usize,
    open: Vec<Request>,
    /// The sharing flows that ended.
    done: Vec<(Call, Outcome)>,
    /// The screens told changed, in the order told.
    told: Vec<Vec<ScreenKey>>,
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
            asked: 0,
            open: Vec::new(),
            done: Vec::new(),
            told: Vec::new(),
        }
    }

    /// Signed in and started: the engine open, the screens' records read.
    fn started() -> Self {
        let mut s = Self::new();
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
        }));
        s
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

    fn store(&mut self, op: &StorageOp) -> Answer {
        let all = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.iter().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::All => all(&|_| true),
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
        let ServerOp::Fetch { path, .. } = op;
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
