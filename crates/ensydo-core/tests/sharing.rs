//! The sharing feature without a server: its JSON shapes and the flows that end before any
//! answer matters.
#![cfg(feature = "screens")]

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::groups::Waiting;
use ensydo_core::features::sharing::{Call, Event as SharingEvent, Outcome, SharingOp};
use ensydo_core::{Core, Effect, Event, Request, Secrets};
use serde_json::json;
use zeroize::Zeroizing;

const INVITE: &str =
    r#"{"feature":"sharing","event":"invite","now":5,"list":"l1","email":"b@c","role":"viewer"}"#;

fn done(requests: &[Request]) -> Vec<(Call, Outcome)> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Sharing(SharingOp::Done { call, result }) => {
                assert_eq!(r.id, None, "a notification has no id");
                Some((call.clone(), result.clone()))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn invite_event_shapes() {
    let event: Event = serde_json::from_str(INVITE).unwrap();
    assert!(matches!(
        &event,
        Event::Sharing(SharingEvent::Invite { now: 5, list, trusted_fingerprint: None, .. })
            if list == "l1"
    ));
    assert_eq!(
        serde_json::to_value(&event).unwrap(),
        json!({"feature":"sharing","event":"invite","now":5,"list":"l1","email":"b@c",
               "role":"viewer","trustedFingerprint":null})
    );
}

#[test]
fn done_notification_shape() {
    let op = SharingOp::Done {
        call: Call::Invite {
            list: "l1".into(),
            email: Some("b@c".into()),
        },
        result: Outcome::Invited {
            user_id: "u2".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(&op).unwrap(),
        json!({"op":"done","call":{"call":"invite","list":"l1","email":"b@c"},
               "result":{"outcome":"invited","userId":"u2"}})
    );
    let back: SharingOp = serde_json::from_value(serde_json::to_value(&op).unwrap()).unwrap();
    assert_eq!(back, op);
}

/// The Android app's background sync sends the one and reads the other (`BackgroundSync.kt`,
/// `BackgroundSyncTest`).
#[test]
fn the_end_of_taking_keys_as_the_apps_read_it() {
    let event: Event =
        serde_json::from_str(r#"{"feature":"sharing","event":"takeKeys","now":5}"#).unwrap();
    assert!(matches!(
        event,
        Event::Sharing(SharingEvent::TakeKeys { now: 5 })
    ));
    let effect = Effect::Sharing(SharingOp::Done {
        call: Call::TakeKeys,
        result: Outcome::KeysTaken { lists: 1 },
    });
    assert_eq!(
        serde_json::to_value(&effect).unwrap(),
        json!({"effect":"sharing","op":"done","call":{"call":"takeKeys"},
               "result":{"outcome":"keysTaken","lists":1}})
    );
}

/// The Android app's background run waits for it before it reads what waits (`BackgroundSync.kt`).
#[test]
fn the_end_of_receiving_shares_as_the_apps_read_it() {
    let end = |groups| {
        serde_json::to_value(Effect::Sharing(SharingOp::Done {
            call: Call::ReceiveShares { ask: Some(0) },
            result: Outcome::Received {
                joined: 0,
                got_keys: false,
                invitations: Vec::new(),
                requests: Vec::new(),
                groups,
            },
        }))
        .unwrap()
    };
    assert_eq!(
        end(Some(Waiting::default())),
        json!({"effect":"sharing","op":"done","call":{"call":"receiveShares","ask":0},
               "result":{"outcome":"received","joined":0,"gotKeys":false,"invitations":[],
                         "groups":{}}})
    );
    // The groups not known.
    assert_eq!(end(None)["result"].get("groups"), None);
}

#[test]
fn sharing_before_the_engine_is_open_fails() {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([3; 32]),
        master_key: None,
    });
    let event: Event = serde_json::from_str(INVITE).unwrap();
    let requests = core.update(event);
    assert!(requests.iter().all(|r| r.id.is_none()), "{requests:?}");
    assert_eq!(
        done(&requests),
        vec![(
            Call::Invite {
                list: "l1".into(),
                email: Some("b@c".into()),
            },
            Outcome::Failed(Failure::code("not_open"))
        )]
    );
}

/// What the share sheet reads of `/api/instance` (ShareDialog's `discovery`, ShareInviteNew's
/// `mode`): `discovery ?? true`, and `shareInvites` as the server words it.
#[test]
fn the_instance_says_how_people_are_found_and_invited() {
    use ensydo_core::features::sharing::{InviteMode, invite_modes};
    let modes = |v: serde_json::Value| invite_modes(Some(&v));
    assert_eq!(
        modes(json!({"discovery": false, "shareInvites": "admin"})),
        (false, InviteMode::Admin)
    );
    assert_eq!(
        modes(json!({"shareInvites": "email"})),
        (true, InviteMode::Email)
    );
    assert_eq!(
        modes(json!({"discovery": true, "shareInvites": null})),
        (true, InviteMode::NoMail)
    );
    // An older server says nothing; one that can't be asked finds people.
    assert_eq!(modes(json!({})), (true, InviteMode::Unknown));
    assert_eq!(invite_modes(None), (true, InviteMode::Unknown));
}

/// A contact is named as `app.nameOf(userId, email)`: their profile's name, else the address's.
#[test]
fn contacts_are_named_from_their_profiles() {
    use ensydo_core::features::sharing::contact_name;
    use ensydo_core::screens::members::profile_names;
    use ensydo_kernel::view::ViewData;
    let mut view = ViewData::default();
    view.profile_spaces.insert("u1".into(), json!("p1"));
    view.profile_spaces.insert("u2".into(), json!("p2"));
    view.profiles.insert(
        "p1".into(),
        json!({"name": "Ada Lovelace"}).as_object().unwrap().clone(),
    );
    let names = profile_names(&view);
    assert_eq!(names.get("u1").map(String::as_str), Some("Ada Lovelace"));
    assert_eq!(names.get("u2").map(String::as_str), Some(""));
    assert_eq!(
        contact_name(names.get("u1").map(String::as_str), "ada@example.com"),
        "Ada Lovelace"
    );
    assert_eq!(
        contact_name(names.get("u2").map(String::as_str), "bob@example.com"),
        "bob"
    );
    assert_eq!(contact_name(None, "carol@example.com"), "carol");
}

/// The contacts' end as the share sheet reads it: names, discovery and the invite mode.
#[test]
fn contacts_notification_shape() {
    use ensydo_core::features::sharing::{ContactInfo, InviteMode};
    let op = SharingOp::Done {
        call: Call::Contacts,
        result: Outcome::Contacts {
            contacts: vec![ContactInfo {
                user_id: "u2".into(),
                email: "ada@example.com".into(),
                key_epoch: 1,
                name: "Ada".into(),
            }],
            discovery: false,
            invites: InviteMode::NoMail,
        },
    };
    assert_eq!(
        serde_json::to_value(&op).unwrap(),
        json!({"op":"done","call":{"call":"contacts"},
               "result":{"outcome":"contacts","contacts":[{"userId":"u2","email":"ada@example.com",
               "keyEpoch":1,"name":"Ada"}],"discovery":false,"invites":"noMail"}})
    );
}

/// Each address nobody has here is answered with how the server finds and invites people as it
/// said for that address: a server that couldn't be asked once is asked again the next time.
#[test]
fn no_account_carries_the_servers_modes() {
    use ensydo_core::features::sharing::{InviteMode, no_account};
    let info = json!({"discovery": false, "shareInvites": "email"});
    assert_eq!(
        no_account("Ada@Example.com", Some(&info)),
        Outcome::NoAccount {
            email: "ada@example.com".into(),
            discovery: false,
            invites: InviteMode::Email,
        }
    );
    assert_eq!(
        serde_json::to_value(no_account("b@c", None)).unwrap(),
        json!({"outcome":"noAccount","email":"b@c","discovery":true,"invites":"unknown"})
    );
}
