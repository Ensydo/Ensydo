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
use ensydo_core::screens::invitations::{InvitationsScreen, InviteKind, OwnProfile, guess_name};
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
    /// The shares declined (`DELETE /shares/<id>`).
    declined: Vec<String>,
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
            declined: Vec::new(),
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
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::Remove { .. } | StorageOp::Clear => Answer::Done,
            _ => Answer::Records { records: vec![] },
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, method, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        let ok = |body: &Value| Answer::Response {
            status: 200,
            body: serde_json::to_vec(body).unwrap(),
        };
        let method = format!("{method:?}").to_lowercase();
        if path.ends_with("/shares") && method == "get" {
            self.asked += 1;
            return ok(&self.shares);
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
