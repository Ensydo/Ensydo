//! Invitations ([`ScreenKey::Invitations`]): the core asks the server for the invitations while
//! the screen is shown, again after a sync and an answer, words them as `InvitationBanner.svelte`
//! does, and asks for a name while the user's profile has none. Accepting keeps its checks
//! (the fingerprint the user compared or saw, a share gone meanwhile). Sharing's `UpdateProfile`
//! writes the user's own profile, in their profile space with its key on this device, which
//! Settings shows (and refuses without that key, rather than mint one). A small
//! shell answers storage from memory and the server from what the test sets.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::sharing::{Call, Event as SharingEvent, Outcome, SharingOp};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::invitations::{
    InvitationsScreen, InviteKind, OwnProfile, RequestRow, guess_name,
};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{
    Answer, Core, Effect, Event, Input, Request, RequestId, Secrets, ServerOp, StorageOp,
};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const T0: i64 = 1_765_000_000_000;
const ME: &str = "u1";
/// A public key (32 bytes, base64) for a sender with a fingerprint.
const KEY: &str = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=";

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k", "payload": payload,
        "dirty": false, "rev": 1, "seq": 1, "deleted": false
    }))
    .unwrap()
}

/// The user's profile space as the last pull stored it.
const MY_SPACE: &str = r#"[{ "id": "p-me", "kind": "profile", "role": "owner", "members": 1 }]"#;

/// The user's profile space's key (version 1), in their own space, as their first device made it.
fn my_profile_key() -> LocalRecord {
    let id = record_ids::key(derive_id_key(&[0x5c; 32]).unwrap().as_slice(), "p-me", 1).unwrap();
    let mut r = record(
        &id,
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

/// Bob's profile, shared with the user through his contact record.
fn bob_profile() -> Vec<LocalRecord> {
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

/// An invitation to list `space`, from `from` (`u2`: Bob, with a profile).
fn invite(id: &str, space: &str, from: &str, email: &str, role: Option<&str>) -> Value {
    let mut s = json!({
        "id": id, "spaceId": space, "kind": "invite", "sealed": "not-sealed-to-this-user",
        "from": { "id": from, "email": email, "publicKey": KEY },
    });
    if let Some(role) = role {
        s["role"] = json!(role);
    }
    s
}

/// The shell: a store in memory, a server that answers `/shares`, `/profile/space` and nothing
/// else.
struct Shell {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    /// What `GET /shares` answers.
    shares: Value,
    /// How often `GET /shares` was asked.
    asked: usize,
    /// What `GET /groups` answers; none: it fails.
    groups: Option<Value>,
    /// The shares declined (`DELETE /shares/<id>`).
    declined: Vec<String>,
    /// The share requests answered (`POST /shares/requests/<id>/<answer>`): `<id>/<answer>`.
    answered: Vec<String>,
    /// How often `POST /profile/space` was asked.
    made_profile: usize,
    /// `GET /shares` is answered later: kept here, with what the server said then.
    hold_shares: bool,
    held: Vec<(RequestId, Answer)>,
    open: Vec<Request>,
    done: Vec<(Call, Outcome)>,
    told: Vec<Vec<ScreenKey>>,
}

impl Shell {
    fn started() -> Self {
        Self::with(vec![])
    }

    /// Started with `records` stored besides Bob's profile.
    fn with(records: Vec<LocalRecord>) -> Self {
        let mut s = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([7; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            records: bob_profile()
                .into_iter()
                .chain(records)
                .map(|r| (r.id.clone(), r))
                .collect(),
            meta: BTreeMap::from([("keyedIds".into(), "2".into())]),
            shares: json!({ "shares": [] }),
            asked: 0,
            groups: None,
            declined: Vec::new(),
            answered: Vec::new(),
            made_profile: 0,
            hold_shares: false,
            held: Vec::new(),
            open: Vec::new(),
            done: Vec::new(),
            told: Vec::new(),
        };
        s.event(Event::Sync(SyncEvent::Open {
            now: T0,
            user_id: ME.into(),
            before_merge: false,
        }));
        s.start(ME, "alice.smith@example.com");
        s
    }

    /// The screens start for the account `me`, `email`.
    fn start(&mut self, me: &str, email: &str) {
        self.event(Event::Screens(screens::Event::Start {
            now: T0,
            zone: "Europe/Berlin".into(),
            me: Some(me.into()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
            email: Some(email.into()),
        }));
    }

    /// The `GET /shares` held back arrive now, with what the server said when they were asked.
    fn release(&mut self) {
        for (id, answer) in std::mem::take(&mut self.held) {
            let step = self.core.step(Input::AnswerAt {
                id,
                now: T0,
                answer,
            });
            self.take(step.output.unwrap());
        }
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
                (None, Effect::Screens { changed }) => self.told.push(changed.clone()),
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
            if self.hold_shares
                && matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path.ends_with("/shares"))
            {
                self.held.push((r.id.unwrap(), answer));
                continue;
            }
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
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                all(&|_| true)
            }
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
        use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
        let ServerOp::Fetch {
            path, method, body, ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        let wire = |bytes: Vec<u8>| Answer::Response {
            status: 200,
            body: bytes,
        };
        // A sync (an accepted share request's note goes up before the answer).
        if path == "/sync/push" {
            let request: PushRequest = ensydo_types::wire::decode_wire(body).unwrap();
            let accepted = request
                .records
                .iter()
                .map(|r| Accepted {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                    seq: 2,
                })
                .collect();
            let response = PushResponse {
                accepted,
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
                shares: None,
                identity: None,
                trash: None,
            };
            return wire(ensydo_types::wire::encode_wire(&response).unwrap());
        }
        let ok = |body: &Value| Answer::Response {
            status: 200,
            body: serde_json::to_vec(body).unwrap(),
        };
        let method = format!("{method:?}").to_lowercase();
        if path == "/groups"
            && method == "get"
            && let Some(groups) = &self.groups
        {
            return ok(groups);
        }
        if path.ends_with("/shares") && method == "get" {
            self.asked += 1;
            return ok(&self.shares);
        }
        if let Some(answer) = path.split("/shares/requests/").nth(1)
            && method == "post"
        {
            // Answered: gone, or accepted (as the server lists it then).
            let id = answer.split('/').next().unwrap();
            let known = self.shares["requests"]
                .as_array()
                .is_some_and(|r| r.iter().any(|r| r["id"] == id));
            if !known {
                return Answer::Response {
                    status: 404,
                    body: b"{}".to_vec(),
                };
            }
            self.answered.push(answer.to_owned());
            let accepted = answer.ends_with("/accept");
            if let Some(requests) = self.shares["requests"].as_array_mut() {
                requests.retain(|r| accepted || r["id"] != id);
                for r in requests.iter_mut().filter(|r| r["id"] == id) {
                    r["accepted"] = json!(true);
                }
            }
            return ok(&json!({}));
        }
        if let Some(id) = path.split("/shares/").nth(1)
            && method == "delete"
        {
            self.declined.push(id.to_owned());
            return ok(&json!({}));
        }
        if path.ends_with("/profile/space") {
            self.made_profile += 1;
            return ok(&json!({ "id": "p-me" }));
        }
        Answer::Response {
            status: 503,
            body: b"{}".to_vec(),
        }
    }

    fn show(&mut self, key: ScreenKey) {
        self.event(Event::Screens(screens::Event::Show { key }));
    }

    fn screen(&self) -> InvitationsScreen {
        match self.core.screen(&ScreenKey::Invitations) {
            Some(Screen::Invitations(m)) => (**m).clone(),
            other => panic!("not the invitations screen: {other:?}"),
        }
    }

    /// Settings' profile.
    fn settings_profile(&self) -> Option<OwnProfile> {
        match self.core.screen(&ScreenKey::Settings) {
            Some(Screen::Settings(m)) => m.profile.clone(),
            other => panic!("not settings: {other:?}"),
        }
    }

    /// The key records stored, by id.
    fn keys(&self) -> Vec<String> {
        self.records
            .values()
            .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "key"))
            .map(|r| r.id.clone())
            .collect()
    }

    fn sharing(&mut self, e: SharingEvent) -> Outcome {
        self.done.clear();
        self.event(Event::Sharing(e));
        // Its own end comes first (then the invitations asked again after it).
        self.done.first().unwrap().1.clone()
    }
}

#[test]
fn the_invitations_come_from_the_server_once_shown() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [
        invite("s1", "l1", "u2", "bob@example.com", None),
        invite("s2", "l2", "u3", "carol.miller@example.com", Some("viewer")),
    ] });
    assert_eq!(s.asked, 0, "nothing asked before the screen is shown");
    s.show(ScreenKey::Invitations);
    assert_eq!(s.asked, 1);
    assert!(s.told.iter().any(|k| k.contains(&ScreenKey::Invitations)));
    let m = s.screen();
    let [bob, carol] = &m.invitations[..] else {
        panic!("{m:?}")
    };
    assert_eq!(bob.share_id, "s1");
    assert_eq!(bob.name, "Bob Builder", "his profile's name");
    assert_eq!(bob.shown_email.as_deref(), Some("bob@example.com"));
    assert_eq!(bob.avatar.color, "teal");
    assert_eq!(bob.kind, InviteKind::List);
    assert!(!bob.opens_routines);
    // Sealed for someone else: shown, but it can't be accepted.
    assert_eq!(bob.list, None);
    assert!(!bob.can_accept);
    assert!(!bob.key_changed, "a new key isn't a changed one");
    assert_eq!(carol.name, "carol.miller", "no profile: her address's name");
    assert_eq!(carol.email.as_deref(), Some("carol.miller@example.com"));
    assert_eq!(carol.kind, InviteKind::Watch);
    assert!(carol.opens_routines);
    // Showing it again doesn't ask again; a sync does.
    s.event(Event::Screens(screens::Event::Hide {
        key: ScreenKey::Invitations,
    }));
    s.show(ScreenKey::Invitations);
    assert_eq!(s.asked, 1);
}

/// An answer asked for the account signed out meanwhile never shows: the next account on the
/// device doesn't see who invited the last one, nor to what.
#[test]
fn an_answer_for_the_last_account_is_dropped() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.hold_shares = true;
    s.show(ScreenKey::Invitations);
    assert_eq!(s.held.len(), 1, "Alice's ask is on its way");
    // Another account starts while it is.
    s.shares = json!({ "shares": [invite("s5", "l5", "u3", "carol.miller@example.com", None)] });
    s.start("u9", "dave@example.com");
    s.done.clear();
    s.release();
    s.settle();
    assert!(
        s.done.iter().any(
            |(_, o)| matches!(o, Outcome::Received { invitations, .. } if invitations.len() == 1)
        ),
        "Alice's answer arrived: {:?}",
        s.done
    );
    assert_eq!(s.screen().invitations, vec![], "and isn't Dave's");
    // Dave's own ask (behind Alice's) brings his.
    assert_eq!(s.held.len(), 1, "Dave's ask is on its way");
    s.hold_shares = false;
    s.release();
    s.settle();
    assert_eq!(s.asked, 2);
    let rows: Vec<_> = s
        .screen()
        .invitations
        .into_iter()
        .map(|i| i.share_id)
        .collect();
    assert_eq!(rows, ["s5"]);
}

#[test]
fn a_declined_invitation_goes_and_the_server_is_asked_again() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.show(ScreenKey::Invitations);
    assert_eq!(s.screen().invitations.len(), 1);
    s.shares = json!({ "shares": [] });
    let out = s.sharing(SharingEvent::Decline {
        now: T0,
        share_id: "s1".into(),
    });
    assert_eq!(out, Outcome::Declined);
    assert_eq!(s.declined, ["s1"]);
    assert!(s.screen().invitations.is_empty());
    assert_eq!(s.asked, 2, "asked again after the answer");
}

#[test]
fn hidden_it_asks_nothing() {
    let mut s = Shell::started();
    s.event(Event::Sharing(SharingEvent::Decline {
        now: T0,
        share_id: "s1".into(),
    }));
    assert_eq!(s.asked, 0);
}

#[test]
fn accepting_keeps_its_checks() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    // Vouched for keys other than the ones compared: refused before anything is taken.
    let out = s.sharing(SharingEvent::Accept {
        now: T0,
        share_id: "s1".into(),
        verified: true,
        expected_fingerprint: Some("another".into()),
        space_id: None,
    });
    assert_eq!(out, Outcome::Failed(Failure::code("key_changed")));
    let out = s.sharing(SharingEvent::Accept {
        now: T0,
        share_id: "s1".into(),
        verified: true,
        expected_fingerprint: None,
        space_id: None,
    });
    assert_eq!(out, Outcome::Failed(Failure::code("key_changed")));
    // Gone meanwhile.
    let out = s.sharing(SharingEvent::Accept {
        now: T0,
        share_id: "s9".into(),
        verified: false,
        expected_fingerprint: None,
        space_id: None,
    });
    assert_eq!(out, Outcome::Failed(Failure::code("share_gone")));
    // Sealed for someone else: it fails, and the invitation stays.
    s.show(ScreenKey::Invitations);
    let out = s.sharing(SharingEvent::Accept {
        now: T0,
        share_id: "s1".into(),
        verified: false,
        expected_fingerprint: None,
        space_id: None,
    });
    assert!(matches!(out, Outcome::Failed(_)), "{out:?}");
    assert_eq!(s.screen().invitations.len(), 1);
}

/// The keys shown are the keys joined: the server can't swap the sender's key between showing
/// the invitation and the Accept (the row's fingerprint goes back with it), even unverified.
#[test]
fn a_key_swapped_after_it_was_shown_is_refused() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.show(ScreenKey::Invitations);
    let shown = s.screen().invitations[0].fingerprint.clone();
    assert!(!shown.is_empty());
    let mut swapped = invite("s1", "l1", "u2", "bob@example.com", None);
    swapped["from"]["publicKey"] = json!("ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=");
    s.shares = json!({ "shares": [swapped] });
    let out = s.sharing(SharingEvent::Accept {
        now: T0,
        share_id: "s1".into(),
        verified: false,
        expected_fingerprint: Some(shown),
        space_id: None,
    });
    assert_eq!(out, Outcome::Failed(Failure::code("key_changed")));
    assert_eq!(s.records.len(), 2, "nothing taken: no key, no contact");
}

/// The list shown is the list joined: the server can't point the invitation at another list
/// between showing it and the Accept (the row's list goes back with it).
#[test]
fn a_list_swapped_after_it_was_shown_is_refused() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.show(ScreenKey::Invitations);
    let row = s.screen().invitations[0].clone();
    assert_eq!(row.space_id, "l1");
    s.shares = json!({ "shares": [invite("s1", "l9", "u2", "bob@example.com", None)] });
    let accept = |space_id: &str| SharingEvent::Accept {
        now: T0,
        share_id: "s1".into(),
        verified: false,
        expected_fingerprint: Some(row.fingerprint.clone()),
        space_id: Some(space_id.into()),
    };
    let out = s.sharing(accept(&row.space_id));
    assert_eq!(out, Outcome::Failed(Failure::code("share_gone")));
    assert_eq!(s.records.len(), 2, "nothing taken: no key, no contact");
    // For the list it's for now, it goes on to the join (which this share, sealed for someone
    // else, fails).
    let out = s.sharing(accept("l9"));
    assert!(
        matches!(&out, Outcome::Failed(f) if f.code != "share_gone"),
        "{out:?}"
    );
}

#[test]
fn a_name_is_asked_while_the_profile_has_none() {
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.show(ScreenKey::Invitations);
    let m = s.screen();
    assert!(m.ask_name, "a profile without a name");
    assert_eq!(m.name_guess, "Alice");
    let keys = s.keys();
    let out = s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "  Alice  " }).as_object().unwrap().clone(),
    });
    assert_eq!(
        out,
        Outcome::ProfileUpdated {
            space_id: "p-me".into()
        }
    );
    assert_eq!(s.made_profile, 0, "nothing asked of the server");
    assert_eq!(s.keys(), keys, "written with the key it had");
    assert!(!s.screen().ask_name, "named now");
    let profile = s.records["p-me"].payload.clone().unwrap();
    assert_eq!(profile["type"], "profile");
    assert_eq!(profile["fields"]["name"], "Alice");
}

/// Without the profile record (another device made it, not synced here yet), nothing asks for a
/// name and Settings has no profile to change; a change is refused rather than written with a
/// key minted here (a second version 1 nobody else could read).
#[test]
fn without_the_profile_nothing_asks_and_nothing_is_written() {
    let mut s = Shell::started();
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.shares = json!({ "shares": [invite("s1", "l1", "u2", "bob@example.com", None)] });
    s.show(ScreenKey::Invitations);
    s.show(ScreenKey::Settings);
    assert!(!s.screen().ask_name);
    assert_eq!(s.settings_profile(), None);
    let out = s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "Alice" }).as_object().unwrap().clone(),
    });
    assert_eq!(out, Outcome::Failed(Failure::code("no_profile")));
    assert!(s.keys().is_empty(), "no key minted");
    assert!(!s.records.contains_key("p-me"));
    assert_eq!(s.made_profile, 0);
    // No profile space stored at all: the same, and the server isn't asked to make one.
    s.spaces(&json!([]));
    let out = s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "Alice" }).as_object().unwrap().clone(),
    });
    assert_eq!(out, Outcome::Failed(Failure::code("no_profile")));
    assert_eq!(s.made_profile, 0);
}

/// The profile record came, its key not (yet): shown, but not written.
#[test]
fn a_profile_without_its_key_here_isnt_written() {
    let mut s = Shell::with(vec![my_profile(&json!({ "name": "Alice" }))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.show(ScreenKey::Settings);
    assert_eq!(s.settings_profile().unwrap().name, "Alice");
    let out = s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "Ally" }).as_object().unwrap().clone(),
    });
    assert_eq!(out, Outcome::Failed(Failure::code("no_profile")));
    assert!(s.keys().is_empty(), "no key minted");
    assert_eq!(
        s.records["p-me"].payload.clone().unwrap()["fields"]["name"],
        "Alice"
    );
}

#[test]
fn no_invitations_ask_no_name() {
    let mut s = Shell::started();
    s.spaces(&json!([]));
    s.show(ScreenKey::Invitations);
    assert!(!s.screen().ask_name);
}

#[test]
fn settings_shows_the_profile_the_user_changed() {
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.show(ScreenKey::Settings);
    assert_eq!(s.settings_profile().unwrap().name, "");
    let out = s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "Alice", "initials": " al ", "color": "teal" })
            .as_object()
            .unwrap()
            .clone(),
    });
    assert_eq!(
        out,
        Outcome::ProfileUpdated {
            space_id: "p-me".into()
        }
    );
    let fields = s.records["p-me"].payload.clone().unwrap()["fields"].clone();
    assert_eq!(fields["name"], "Alice");
    assert_eq!(fields["initials"], "AL");
    let p = s.settings_profile().unwrap();
    assert_eq!((p.name.as_str(), p.initials.as_str()), ("Alice", "AL"));
    assert_eq!(p.avatar.letters, "AL");
    assert_eq!(p.avatar.color, "teal");
    // Emptied: no name.
    s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "name": "   " }).as_object().unwrap().clone(),
    });
    assert_eq!(s.settings_profile().unwrap().name, "");
}

/// The account button's circle (Browse's `me`): the profile's letters and colour, following a
/// change at once; none before the profile is on this device.
#[test]
fn browse_shows_the_users_own_circle_as_the_profile_has_it() {
    let browse_me = |s: &Shell| match s.core.screen(&ScreenKey::Browse) {
        Some(Screen::Browse(b)) => b.me.clone(),
        other => panic!("not browse: {other:?}"),
    };
    let mut s = Shell::started();
    s.show(ScreenKey::Browse);
    assert_eq!(browse_me(&s), None, "no profile yet");
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.show(ScreenKey::Browse);
    assert!(browse_me(&s).is_some(), "the profile's circle");
    s.sharing(SharingEvent::UpdateProfile {
        now: T0,
        changes: json!({ "initials": "al", "color": "teal" })
            .as_object()
            .unwrap()
            .clone(),
    });
    let me = browse_me(&s).unwrap();
    assert_eq!((me.letters.as_str(), me.color.as_str()), ("AL", "teal"));
    assert_eq!(me.picture, None);
}

/// The account button's name (Browse's `me_name`): the profile's, at once after a rename, else the
/// address's without its server; none without an account.
#[test]
fn browse_calls_the_user_by_their_profiles_name() {
    let name = |s: &Shell| match s.core.screen(&ScreenKey::Browse) {
        Some(Screen::Browse(b)) => b.me_name.clone(),
        other => panic!("not browse: {other:?}"),
    };
    let mut s = Shell::started();
    s.show(ScreenKey::Browse);
    assert_eq!(name(&s).as_deref(), Some("alice.smith"), "no profile yet");

    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.show(ScreenKey::Browse);
    assert_eq!(name(&s).as_deref(), Some("alice.smith"), "no name set");
    for (typed, shown) in [
        ("Alice", "Alice"),
        ("Alice Smith", "Alice Smith"),
        ("  ", "alice.smith"),
    ] {
        s.told.clear();
        s.sharing(SharingEvent::UpdateProfile {
            now: T0,
            changes: json!({ "name": typed }).as_object().unwrap().clone(),
        });
        assert_eq!(name(&s).as_deref(), Some(shown));
        assert!(
            s.told.iter().flatten().any(|k| *k == ScreenKey::Browse),
            "{typed:?}: the shell is told"
        );
    }
    // Only on this device: no account, no name (the shell says so itself).
    s.start(ME, "");
    s.show(ScreenKey::Browse);
    assert_eq!(name(&s), None);
}

#[test]
fn a_profile_change_takes_only_the_profiles_fields() {
    let mut s = Shell::started();
    for changes in [json!({ "email": "x" }), json!({ "name": 3 })] {
        let out = s.sharing(SharingEvent::UpdateProfile {
            now: T0,
            changes: changes.as_object().unwrap().clone(),
        });
        assert_eq!(out, Outcome::Failed(Failure::code("bad_profile")));
    }
    assert_eq!(s.made_profile, 0);
}

#[test]
fn update_profile_event_shape() {
    let e: Event = serde_json::from_value(json!({
        "feature": "sharing", "event": "updateProfile", "now": 1, "changes": { "name": "Ann" }
    }))
    .unwrap();
    assert!(matches!(
        e,
        Event::Sharing(SharingEvent::UpdateProfile { .. })
    ));
    assert_eq!(
        serde_json::to_value(ScreenKey::Invitations).unwrap(),
        json!({ "screen": "invitations" })
    );
}

/// `ask-name.svelte.test.ts`'s cases.
#[test]
fn guess_name_takes_the_first_name_like_part() {
    assert_eq!(guess_name(Some("bob.smith@example.com")), "Bob");
    assert_eq!(guess_name(Some("ux-bob-1101@example.com")), "Bob");
    assert_eq!(guess_name(Some("ANNA_lena@example.com")), "Anna");
    assert_eq!(guess_name(Some("jo@example.com")), "Jo");
    assert_eq!(guess_name(Some("élodie+ensydo@example.com")), "Élodie");
    assert_eq!(guess_name(Some("1234@example.com")), "");
    assert_eq!(guess_name(None), "");
    assert_eq!(guess_name(Some("")), "");
}

/// What the native app's invitation tests draw (apps/android/native/app/src/test/resources/
/// invitations.json, written anew with `UPDATE_FIXTURES=1`): the core's screen with Bob's
/// invitation (his profile names him) and Carol's to watch a list (none: her address's name),
/// while the user's profile has no name.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_invitations_sample_is_the_cores() {
    let mut s = Shell::with(vec![my_profile_key(), my_profile(&json!({}))]);
    s.spaces(&serde_json::from_str(MY_SPACE).unwrap());
    s.shares = json!({ "shares": [
        invite("s1", "l1", "u2", "bob@example.com", None),
        invite("s2", "l2", "u3", "carol.miller@example.com", Some("viewer")),
    ] });
    s.show(ScreenKey::Invitations);
    let screen = s.core.screen(&ScreenKey::Invitations).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/invitations.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample invitations.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

/// What the native app's share request tests draw (apps/android/native/app/src/test/resources/
/// share-requests.json, written anew with `UPDATE_FIXTURES=1`): Bob's request, not answered
/// yet, and Carol's, accepted and waiting for her invitation.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_share_requests_sample_is_the_cores() {
    let mut s = Shell::started();
    let mut carol = share_request("r2", "l2", KEY);
    carol["from"] = json!({ "id": "u3", "email": "carol.miller@example.com", "publicKey": KEY });
    carol["accepted"] = json!(true);
    s.shares = json!({ "shares": [], "requests": [share_request("r1", "l1", KEY), carol] });
    s.show(ScreenKey::Invitations);
    let screen = s.core.screen(&ScreenKey::Invitations).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/share-requests.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample share-requests.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

/// What `GET /groups` has waiting: Bob's invitation to a group with two lists (sealed to someone
/// else, so its name can't be opened here), and Carol's request to add the user to one of hers.
fn waiting_groups() -> Value {
    json!({
        "groups": [],
        "invites": [{
            "id": "i1", "groupId": "g1", "sealed": "not-sealed-to-this-user",
            "from": { "id": "u2", "email": "bob@example.com", "publicKey": KEY },
            "shares": [
                invite("s1", "l1", "u2", "bob@example.com", None),
                invite("s2", "l2", "u2", "bob@example.com", None),
            ],
        }],
        "requests": [{
            "id": "q1", "groupId": "g2", "expiresAt": "2025-12-20T00:00:00.000Z",
            "from": { "id": "u3", "email": "carol.miller@example.com", "publicKey": KEY },
        }],
    })
}

#[test]
fn invitations_and_requests_to_groups_stand_next_to_the_lists() {
    let mut s = Shell::started();
    s.groups = Some(waiting_groups());
    s.show(ScreenKey::Invitations);
    let screen = s.screen();
    assert!(screen.invitations.is_empty() && screen.requests.is_empty());
    let [bob] = &screen.groups[..] else {
        panic!("one invitation to a group: {:?}", screen.groups)
    };
    assert_eq!(
        (bob.invite_id.as_str(), bob.group_id.as_str()),
        ("i1", "g1")
    );
    assert_eq!((bob.name.as_str(), bob.lists), ("Bob Builder", 2));
    assert!(!bob.fingerprint.is_empty() && !bob.key_changed);
    assert!(bob.group.is_none() && !bob.can_accept, "can't be opened");
    let [carol] = &screen.group_requests[..] else {
        panic!("one request: {:?}", screen.group_requests)
    };
    assert_eq!(
        (carol.request_id.as_str(), carol.space_id.as_str()),
        ("q1", "g2")
    );
    // The server can't say now: what was shown stays.
    s.groups = None;
    s.event(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(s.screen().groups, screen.groups);
}

/// The apps send their answers as JSON: the names and fields they use.
#[test]
fn the_apps_answers_about_groups_are_the_cores_events() {
    for event in [
        json!({ "feature": "groups", "event": "acceptInvitation", "now": T0, "invite": "i1",
                "group": "g1", "expectedFingerprint": "9234", "keyChanged": false }),
        json!({ "feature": "groups", "event": "declineInvitation", "now": T0, "invite": "i1" }),
        json!({ "feature": "groups", "event": "acceptRequest", "now": T0, "request": "q1",
                "group": "g2", "from": "u3", "email": "carol.miller@example.com",
                "expectedFingerprint": "9234", "keyChanged": true }),
        json!({ "feature": "groups", "event": "declineRequest", "now": T0, "request": "q1" }),
    ] {
        let read: Result<Event, _> = serde_json::from_value(event.clone());
        assert!(matches!(read, Ok(Event::Groups(_))), "{event}: {read:?}");
    }
}

/// What the native app's tests of group invitations draw (apps/android/native/app/src/test/
/// resources/invitations-groups.json, written anew with `UPDATE_FIXTURES=1`): [`waiting_groups`].
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_group_invitations_sample_is_the_cores() {
    let mut s = Shell::started();
    s.groups = Some(waiting_groups());
    s.show(ScreenKey::Invitations);
    let screen = s.core.screen(&ScreenKey::Invitations).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/invitations-groups.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample invitations-groups.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

/// A share request (a server without user discovery) to list `space`, from Bob (`u2`) with `key`.
fn share_request(id: &str, space: &str, key: &str) -> Value {
    json!({
        "id": id, "spaceId": space, "expiresAt": "2025-12-20T00:00:00.000Z",
        "from": { "id": "u2", "email": "bob@example.com", "publicKey": key },
    })
}

/// The `expected` records stored: the lists to join when their invitation comes.
fn expected(s: &Shell) -> Vec<Value> {
    s.records
        .values()
        .filter_map(|r| r.payload.clone().map(Value::Object))
        .filter(|p| p["type"] == "expected")
        .collect()
}

/// The Accept of share request `row` as the screen showed it.
fn accept(row: &RequestRow) -> SharingEvent {
    SharingEvent::AcceptRequest {
        now: T0,
        request_id: row.request_id.clone(),
        expected_fingerprint: row.fingerprint.clone(),
        from: row.from_id.clone(),
        email: row.email.clone(),
        space_id: row.space_id.clone(),
        key_changed: row.key_changed,
    }
}

/// Share requests (`ShareRequests.svelte`): shown with who asks and their security code; Accept
/// is for the keys shown, trusts them as the web's `acceptShareRequest` does and notes the list
/// to join (then "Joining …"); Decline and a request gone meanwhile take it off.
// @feature:share.admin-invite
#[test]
fn share_requests_are_shown_and_answered_with_the_keys_shown() {
    let mut s = Shell::started();
    s.shares = json!({ "shares": [], "requests": [share_request("r1", "l1", KEY)] });
    s.show(ScreenKey::Invitations);
    let [row] = &s.screen().requests[..] else {
        panic!("{:?}", s.screen())
    };
    let row = row.clone();
    assert_eq!(row.request_id, "r1");
    assert_eq!((row.from_id.as_str(), row.space_id.as_str()), ("u2", "l1"));
    assert_eq!(row.name, "Bob Builder", "his profile's name");
    assert_eq!(row.email.as_deref(), Some("bob@example.com"));
    let code = ensydo_kernel::keys::fingerprint(KEY, None).unwrap();
    assert_eq!(
        row.fingerprint, code,
        "the security code of the keys the server gave"
    );
    assert!(!row.key_changed, "a new key isn't a changed one");
    assert!(!row.accepted);
    // The server swapped the key after it was shown: refused, nothing taken or answered.
    let swapped = "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=";
    s.shares = json!({ "shares": [], "requests": [share_request("r1", "l1", swapped)] });
    let out = s.sharing(accept(&row));
    assert_eq!(out, Outcome::Failed(Failure::code("key_changed")));
    assert!(s.answered.is_empty());
    assert!(expected(&s).is_empty());
    // The keys shown: trusted (unverified), the list noted for that key, the server told.
    s.shares = json!({ "shares": [], "requests": [share_request("r1", "l1", KEY)] });
    let out = s.sharing(accept(&row));
    assert_eq!(out, Outcome::RequestAccepted);
    assert_eq!(s.answered, ["r1/accept"]);
    let [note] = &expected(&s)[..] else {
        panic!("{:?}", expected(&s))
    };
    assert_eq!(note["fields"]["list"], "l1");
    assert_eq!(note["fields"]["from"], "u2");
    assert_eq!(note["fields"]["publicKey"], KEY);
    let contact = contact_of(&s, "u2").expect("Bob's key remembered");
    assert_eq!(contact["fields"]["publicKey"], KEY);
    assert_ne!(
        contact["fields"]["verified"],
        json!(true),
        "not vouched for"
    );
    // "Joining Bob's list…" until the invitation comes.
    let rows = s.screen().requests;
    assert_eq!(rows.len(), 1);
    assert!(rows[0].accepted);
    // Answered on another device meanwhile: gone, nothing sent.
    let gone = RequestRow {
        request_id: "r9".into(),
        ..row.clone()
    };
    assert_eq!(s.sharing(accept(&gone)), Outcome::RequestGone);
    // A second request from Bob with another key: shown as changed.
    s.shares["requests"]
        .as_array_mut()
        .unwrap()
        .push(share_request("r2", "l2", swapped));
    s.event(Event::Sharing(SharingEvent::DeclineRequest {
        now: T0,
        request_id: "r9".into(),
    }));
    let changed = s
        .screen()
        .requests
        .into_iter()
        .find(|r| r.request_id == "r2")
        .unwrap();
    assert!(changed.key_changed, "Bob's key isn't the one remembered");
    // Declined: off the screen, and the inviter is told no.
    let out = s.sharing(SharingEvent::DeclineRequest {
        now: T0,
        request_id: "r2".into(),
    });
    assert_eq!(out, Outcome::RequestDeclined);
    assert_eq!(s.answered, ["r1/accept", "r2/decline"]);
    let ids: Vec<_> = s
        .screen()
        .requests
        .into_iter()
        .map(|r| r.request_id)
        .collect();
    assert_eq!(ids, ["r1"]);
}

/// The contact record the user's devices keep for `user`, if any.
fn contact_of(s: &Shell, user: &str) -> Option<Value> {
    s.records
        .values()
        .filter_map(|r| r.payload.clone().map(Value::Object))
        .find(|p| {
            p["type"] == "contact"
                && p["fields"]["userId"] == user
                && p["fields"]["publicKey"].is_string()
        })
}

/// Carol (`u3`), a contact whose key the user compared: verified, with [`KEY`], of the current
/// identity generation (an older one gives way to the server's once, as `checkKey` does).
fn carol_verified() -> LocalRecord {
    contact("u3", "carol@example.com", 2)
}

/// A verified contact `user` with [`KEY`], of identity generation `epoch`.
fn contact(user: &str, email: &str, epoch: u32) -> LocalRecord {
    let id = record_ids::contact(derive_id_key(&[0x5c; 32]).unwrap().as_slice(), user).unwrap();
    let mut r = record(
        &id,
        ME,
        &json!({ "type": "contact", "schema": 4, "t": "0000000070000dev1",
                "fields": { "userId": user, "email": email, "publicKey": KEY,
                            "verified": true, "keyEpoch": epoch } }),
    );
    r.key_id = "master".into();
    r
}

/// A post-quantum public key (X-Wing), from `seed`.
fn kem_key(seed: u8) -> String {
    ensydo_kernel::pq::derive_kem_identity(&[seed; 32])
        .unwrap()
        .public_key
}

/// Listing a request never writes a key: one "from" a contact from before an identity reset,
/// with another key, would make `checkKey` take that key in its place, untapped. It's shown as
/// new (that contact's key is from an older generation: no false warning), and the contact keeps
/// its key until an Accept. One from this generation with another key is shown as changed.
// @feature:share.admin-invite
#[test]
fn listing_a_share_request_writes_no_key() {
    let mut s = Shell::with(vec![contact("u3", "carol@example.com", 1)]);
    let mut carol = share_request("r1", "l1", "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=");
    carol["from"]["id"] = json!("u3");
    carol["from"]["email"] = json!("carol@example.com");
    s.shares = json!({ "shares": [], "requests": [carol] });
    let before = s.records.clone();
    s.show(ScreenKey::Invitations);
    let rows = s.screen().requests;
    assert_eq!(rows.len(), 1);
    assert!(
        !rows[0].key_changed,
        "a key from before the reset: new, not changed"
    );
    assert_eq!(s.records, before, "nothing written");
    let kept = contact_of(&s, "u3").unwrap();
    assert_eq!(kept["fields"]["publicKey"], KEY);
    assert_eq!(kept["fields"]["verified"], json!(true));

    // The same from a contact of this generation: warned of, and still nothing written.
    let mut s = Shell::with(vec![contact("u3", "carol@example.com", 2)]);
    s.shares = json!({ "shares": [], "requests": [s_req_carol()] });
    let before = s.records.clone();
    s.show(ScreenKey::Invitations);
    assert!(
        s.screen().requests[0].key_changed,
        "another key than the one kept"
    );
    assert_eq!(s.records, before, "nothing written");
}

fn s_req_carol() -> Value {
    let mut carol = share_request("r1", "l1", "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=");
    carol["from"]["id"] = json!("u3");
    carol["from"]["email"] = json!("carol@example.com");
    carol
}

/// Shown with the warning (Dave's key changed), then the same key "from" Carol: her id is not
/// the one shown, whatever the warning said.
// @feature:share.admin-invite
#[test]
fn a_warned_share_request_swapped_to_another_sender_is_refused() {
    let mut s = Shell::with(vec![carol_verified(), contact("u4", "dave@example.com", 2)]);
    let attacker = "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=";
    let mut dave = share_request("r5", "l5", attacker);
    dave["from"] = json!({ "id": "u4", "email": "dave@example.com", "publicKey": attacker });
    s.shares = json!({ "shares": [], "requests": [dave.clone()] });
    s.show(ScreenKey::Invitations);
    let warned = s.screen().requests[0].clone();
    assert!(warned.key_changed, "Dave's key isn't the one kept");
    dave["from"]["id"] = json!("u3");
    s.shares = json!({ "shares": [], "requests": [dave] });
    assert_eq!(
        s.sharing(accept(&warned)),
        Outcome::Failed(Failure::code("key_changed"))
    );
    assert!(s.answered.is_empty(), "nothing answered");
    assert!(expected(&s).is_empty(), "nothing noted");
    let carol = contact_of(&s, "u3").unwrap();
    assert_eq!(carol["fields"]["publicKey"], KEY, "Carol's key kept");
    assert_eq!(carol["fields"]["verified"], json!(true));
}

/// A post-quantum key swapped alone (the same X25519 key) changes the security code: refused.
// @feature:share.admin-invite
#[test]
fn a_share_request_with_its_kem_key_swapped_is_refused() {
    let mut s = Shell::started();
    let mut erin = share_request("r7", "l7", KEY);
    erin["from"] = json!({ "id": "u5", "email": "erin@example.com", "publicKey": KEY,
                           "kemPublicKey": kem_key(1) });
    s.shares = json!({ "shares": [], "requests": [erin.clone()] });
    s.show(ScreenKey::Invitations);
    let row = s.screen().requests[0].clone();
    erin["from"]["kemPublicKey"] = json!(kem_key(2));
    s.shares = json!({ "shares": [], "requests": [erin] });
    assert_eq!(
        s.sharing(accept(&row)),
        Outcome::Failed(Failure::code("key_changed"))
    );
    assert!(s.answered.is_empty());
    assert!(expected(&s).is_empty());
    assert!(contact_of(&s, "u5").is_none(), "nobody trusted");
}

/// No address and an empty one are the same (the shell drops an empty one): still acceptable.
// @feature:share.admin-invite
#[test]
fn a_share_request_without_an_address_can_be_accepted() {
    let mut s = Shell::started();
    let mut bob = share_request("r1", "l1", KEY);
    bob["from"]["email"] = json!("");
    s.shares = json!({ "shares": [], "requests": [bob] });
    s.show(ScreenKey::Invitations);
    let row = RequestRow {
        email: None,
        ..s.screen().requests[0].clone()
    };
    assert_eq!(s.sharing(accept(&row)), Outcome::RequestAccepted);
}

/// The request accepted is the one shown: the server can't hand a stranger's key, shown as a
/// new one, to a contact the user verified (it would replace theirs unwarned), nor point the
/// request at another list. Nothing is trusted, noted or answered then.
// @feature:share.admin-invite
#[test]
fn a_share_request_swapped_after_it_was_shown_is_refused() {
    let mut s = Shell::with(vec![carol_verified()]);
    let attacker = "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=";
    let mut dave = share_request("r5", "l5", attacker);
    dave["from"] = json!({ "id": "u4", "email": "dave@example.com", "publicKey": attacker });
    s.shares = json!({ "shares": [], "requests": [dave.clone()] });
    s.show(ScreenKey::Invitations);
    let row = s.screen().requests[0].clone();
    assert_eq!(row.from_id, "u4");
    assert!(!row.key_changed, "a stranger's new key: no warning");
    let untouched = |s: &Shell| {
        assert!(s.answered.is_empty(), "nothing answered");
        assert!(expected(s).is_empty(), "nothing noted");
        let carol = contact_of(s, "u3").unwrap();
        assert_eq!(carol["fields"]["publicKey"], KEY, "Carol's key kept");
        assert_eq!(carol["fields"]["verified"], json!(true));
        assert!(contact_of(s, "u4").is_none(), "nobody trusted");
    };
    // The same id and keys, now "from" Carol (her id, her address, or both).
    for (id, email) in [
        ("u3", "carol@example.com"),
        ("u3", "dave@example.com"),
        ("u4", "carol@example.com"),
    ] {
        let mut carol = dave.clone();
        carol["from"]["id"] = json!(id);
        carol["from"]["email"] = json!(email);
        s.shares = json!({ "shares": [], "requests": [carol] });
        let out = s.sharing(accept(&row));
        assert_eq!(
            out,
            Outcome::Failed(Failure::code("key_changed")),
            "{id} {email}"
        );
        untouched(&s);
    }
    // Shown as Carol's but without the warning her changed key needs.
    let mut carol = dave.clone();
    carol["from"] = json!({ "id": "u3", "email": "carol@example.com", "publicKey": attacker });
    s.shares = json!({ "shares": [], "requests": [carol] });
    let unwarned = RequestRow {
        from_id: "u3".into(),
        email: Some("carol@example.com".into()),
        key_changed: false,
        ..row.clone()
    };
    let out = s.sharing(accept(&unwarned));
    assert_eq!(out, Outcome::Failed(Failure::code("key_changed")));
    untouched(&s);
    // Another list than the one shown.
    let mut elsewhere = dave.clone();
    elsewhere["spaceId"] = json!("l9");
    s.shares = json!({ "shares": [], "requests": [elsewhere] });
    let out = s.sharing(accept(&row));
    assert_eq!(out, Outcome::Failed(Failure::code("share_gone")));
    untouched(&s);
    // As shown: accepted.
    s.shares = json!({ "shares": [], "requests": [dave] });
    assert_eq!(s.sharing(accept(&row)), Outcome::RequestAccepted);
    assert_eq!(s.answered, ["r5/accept"]);
}
