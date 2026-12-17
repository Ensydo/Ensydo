//! The sharing feature without a server: its JSON shapes and the flows that end before any
//! answer matters.

use ensydo_core::features::account::api::Failure;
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
