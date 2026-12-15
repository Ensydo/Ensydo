//! The account feature without a server: its JSON shapes and the flows that end before any
//! answer matters.

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::{AccountOp, Call, Event as AccountEvent, Outcome};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp};
use serde_json::json;
use zeroize::Zeroizing;

/// The test's password, made at run time.
fn secret() -> String {
    "q".repeat(12)
}

/// A sign-in event as the shell sends it.
fn sign_in() -> String {
    json!({"feature":"account","event":"signIn","now":1,"email":"a@b","password":secret()})
        .to_string()
}

fn done(requests: &[Request]) -> Vec<(Call, Outcome)> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Account(AccountOp::Done { call, result }) => {
                assert_eq!(r.id, None, "a notification has no id");
                Some((call.clone(), result.clone()))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn sign_in_event_shapes() {
    let event: Event = serde_json::from_str(&sign_in()).unwrap();
    assert!(
        matches!(&event, Event::Account(AccountEvent::SignIn { now: 1, email, .. }) if email == "a@b")
    );
    let back = serde_json::to_value(&event).unwrap();
    assert_eq!(
        back,
        json!({"feature":"account","event":"signIn","now":1,"email":"a@b","password":"","device":null})
    );
    assert!(!format!("{event:?}").contains(&secret()));
}

#[test]
fn done_notification_shape() {
    let op = AccountOp::Done {
        call: Call::SignIn,
        result: Outcome::Failed(Failure::code("invalid_credentials")),
    };
    assert_eq!(
        serde_json::to_value(&op).unwrap(),
        json!({"op":"done","call":{"call":"signIn"},
               "result":{"outcome":"failed","code":"invalid_credentials"}})
    );
    let back: AccountOp = serde_json::from_value(serde_json::to_value(&op).unwrap()).unwrap();
    assert_eq!(back, op);
}

#[test]
fn no_secrets_fails_at_once() {
    let mut core = Core::new();
    let event: Event = serde_json::from_str(&sign_in()).unwrap();
    let requests = core.update(event);
    assert!(requests.iter().all(|r| r.id.is_none()), "{requests:?}");
    let results = done(&requests);
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].0, Call::SignIn);
    assert_eq!(results[0].1, Outcome::Failed(Failure::code("no_secrets")));
}

#[test]
fn unreachable_server_ends_sign_in() {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    });
    let event: Event = serde_json::from_str(&sign_in()).unwrap();
    let requests = core.update(event);
    let [request] = requests.as_slice() else {
        panic!("one request: {requests:?}")
    };
    let id = request.id.unwrap();
    match &request.effect {
        Effect::Server(ServerOp::Fetch { path, .. }) => assert_eq!(path, "/auth/password/params"),
        other => panic!("{other:?}"),
    }
    let next = core
        .resolve(
            id,
            Answer::Failed {
                message: "offline".into(),
            },
        )
        .unwrap();
    let results = done(&next);
    assert_eq!(results.len(), 1, "{next:?}");
    assert_eq!(results[0].1, Outcome::Failed(Failure::code("unreachable")));
    assert!(next.iter().all(|r| r.id.is_none()));
}

#[test]
fn secrets_stay_out_of_debug_but_not_out_of_json() {
    let outcome: Outcome = serde_json::from_value(json!({
        "outcome": "signedIn", "token": "tok-secret", "userId": "u1",
        "recoveryKey": "rk-secret"
    }))
    .unwrap();
    let debug = format!("{outcome:?}");
    assert!(
        !debug.contains("tok-secret") && !debug.contains("rk-secret"),
        "{debug}"
    );
    let wire = serde_json::to_string(&outcome).unwrap();
    assert!(
        wire.contains("tok-secret") && wire.contains("rk-secret"),
        "{wire}"
    );

    let event = AccountEvent::TwoStep {
        now: 1,
        challenge: "c".into(),
        code: "123456".into(),
    };
    assert!(!format!("{event:?}").contains("123456"));
}
