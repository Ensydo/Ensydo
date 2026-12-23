//! Settings › Two-step sign-in and "Confirm it's you" without a server: the requests the core
//! makes and the outcomes it gives for the server's answers (the real server's in
//! `ensydo-sync-e2e`'s `two_step_settings`).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::two_step::{TwoStepInfo, TwoStepSetup};
use ensydo_core::features::account::{AccountOp, Call, Outcome, Sensitive};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp};
use ensydo_kernel::sync::transport::Method;
use serde_json::{Value, json};
use zeroize::Zeroizing;

fn core() -> Core {
    Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    })
}

fn done(requests: &[Request]) -> Vec<(Call, Outcome)> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Account(AccountOp::Done { call, result }) => {
                Some((call.clone(), result.clone()))
            }
            _ => None,
        })
        .collect()
}

/// The one request in `requests`: a fetch's method, path, body and id.
fn fetch(requests: &[Request]) -> (Method, String, Value, ensydo_core::RequestId) {
    let [request] = requests else {
        panic!("one request: {requests:?}")
    };
    match &request.effect {
        Effect::Server(ServerOp::Fetch {
            method, path, body, ..
        }) => {
            let body = serde_json::from_slice(body).unwrap_or(Value::Null);
            (*method, path.clone(), body, request.id.unwrap())
        }
        other => panic!("{other:?}"),
    }
}

fn answer(status: u16, body: &Value) -> Answer {
    Answer::Response {
        status,
        body: serde_json::to_vec(body).unwrap(),
    }
}

/// Sends `event`, checks its one request, answers it; the flow's end.
fn one_call(
    event: Value,
    method: Method,
    path: &str,
    status: u16,
    body: &Value,
) -> (Value, (Call, Outcome)) {
    let mut core = core();
    let requests = core.update(serde_json::from_value(event).unwrap());
    let (m, p, sent, id) = fetch(&requests);
    assert_eq!((m, p.as_str()), (method, path));
    let next = core.resolve(id, answer(status, body)).unwrap();
    let mut results = done(&next);
    assert_eq!(results.len(), 1, "{next:?}");
    (sent, results.remove(0))
}

#[test]
fn info_says_whether_it_is_on_and_since_when() {
    let (_, (call, out)) = one_call(
        json!({"feature":"account","event":"twoStepInfo","now":1}),
        Method::Get,
        "/two-step",
        200,
        &json!({"on":true,"since":"2026-12-03T10:00:00.000Z","backupCodes":7}),
    );
    assert_eq!(call, Call::TwoStepInfo);
    assert_eq!(
        out,
        Outcome::TwoStepInfo {
            info: TwoStepInfo {
                on: true,
                since: Some(1_796_292_000_000),
                backup_codes: 7
            }
        }
    );
    assert_eq!(
        serde_json::to_value(&out).unwrap(),
        json!({"outcome":"twoStepInfo","info":{"on":true,"since":1_796_292_000_000_i64,"backupCodes":7}})
    );
    let (_, (_, out)) = one_call(
        json!({"feature":"account","event":"twoStepInfo","now":1}),
        Method::Get,
        "/two-step",
        200,
        &json!({"on":false,"since":null,"backupCodes":0}),
    );
    assert_eq!(
        serde_json::to_value(&out).unwrap(),
        json!({"outcome":"twoStepInfo","info":{"on":false,"backupCodes":0}})
    );
}

#[test]
fn setting_up_gives_the_secret_grouped_and_its_link() {
    let uri = "otpauth://totp/Ensydo:a%40b?secret=JBSWY3DPEHPK3PXPJBSW&issuer=Ensydo";
    let (_, (call, out)) = one_call(
        json!({"feature":"account","event":"startTwoStep","now":1}),
        Method::Post,
        "/two-step/setup",
        200,
        &json!({"secret":"JBSWY3DPEHPK3PXPJBSW","uri":uri}),
    );
    assert_eq!(call, Call::StartTwoStep);
    let Outcome::TwoStepSetup { setup } = &out else {
        panic!("{out:?}")
    };
    assert_eq!(setup.secret.expose(), "JBSWY3DPEHPK3PXPJBSW");
    assert_eq!(setup.grouped.expose(), "JBSW Y3DP EHPK 3PXP JBSW");
    assert_eq!(setup.uri.expose(), uri);
    // The shell reads them from the JSON; Debug never shows them.
    let wire = serde_json::to_value(&out).unwrap();
    assert_eq!(wire["setup"]["uri"], uri);
    assert_eq!(wire["setup"]["grouped"], "JBSW Y3DP EHPK 3PXP JBSW");
    let debug = format!("{out:?} {setup:?}");
    assert!(
        !debug.contains("JBSW") && !debug.contains("otpauth"),
        "{debug}"
    );
    let back: TwoStepSetup = serde_json::from_value(wire["setup"].clone()).unwrap();
    assert_eq!(&back, setup);
}

#[test]
fn an_old_sign_in_is_asked_to_confirm_first() {
    for (event, method, path) in [
        ("startTwoStep", Method::Post, "/two-step/setup"),
        ("newBackupCodes", Method::Post, "/two-step/backup-codes"),
        ("turnOffTwoStep", Method::Delete, "/two-step"),
    ] {
        let (_, (_, out)) = one_call(
            json!({"feature":"account","event":event,"now":1}),
            method,
            path,
            403,
            &json!({"error":"reauth_required"}),
        );
        let Outcome::Failed(failure) = out else {
            panic!("{event}: {out:?}")
        };
        assert_eq!(failure.code, "reauth_required", "{event}");
    }
}

#[test]
fn the_first_code_turns_it_on_and_gives_the_backup_codes() {
    let (sent, (call, out)) = one_call(
        json!({"feature":"account","event":"confirmTwoStep","now":1,"code":"123 456"}),
        Method::Post,
        "/two-step/confirm",
        200,
        &json!({"codes":["aaaa-bbbb","cccc-dddd"]}),
    );
    assert_eq!(call, Call::ConfirmTwoStep);
    assert_eq!(sent, json!({"code":"123456"}));
    let Outcome::BackupCodes { codes } = &out else {
        panic!("{out:?}")
    };
    let codes: Vec<&str> = codes.iter().map(Sensitive::expose).collect();
    assert_eq!(codes, ["aaaa-bbbb", "cccc-dddd"]);
    assert!(!format!("{out:?}").contains("aaaa"));
    assert_eq!(
        serde_json::to_value(&out).unwrap(),
        json!({"outcome":"backupCodes","codes":["aaaa-bbbb","cccc-dddd"]})
    );
}

#[test]
fn a_wrong_first_code_or_too_many_say_so() {
    let event = json!({"feature":"account","event":"confirmTwoStep","now":1,"code":"000000"});
    let (_, (_, out)) = one_call(
        event.clone(),
        Method::Post,
        "/two-step/confirm",
        400,
        &json!({"error":"wrong_code"}),
    );
    assert!(
        matches!(&out, Outcome::Failed(f) if f.code == "wrong_code"),
        "{out:?}"
    );
    let (_, (_, out)) = one_call(
        event.clone(),
        Method::Post,
        "/two-step/confirm",
        400,
        &json!({"error":"invalid"}),
    );
    assert!(
        matches!(&out, Outcome::Failed(f) if f.code == "wrong_code"),
        "{out:?}"
    );
    let (_, (_, out)) = one_call(
        event,
        Method::Post,
        "/two-step/confirm",
        429,
        &json!({"error":"too_many_attempts"}),
    );
    assert!(
        matches!(&out, Outcome::Failed(f) if f.code == "too_many_attempts"),
        "{out:?}"
    );
    let debug = format!(
        "{:?}",
        serde_json::from_value::<Event>(
            json!({"feature":"account","event":"confirmTwoStep","now":1,"code":"987654"})
        )
        .unwrap()
    );
    assert!(!debug.contains("987654"), "{debug}");
}

#[test]
fn new_backup_codes_and_turning_off() {
    let (_, (call, out)) = one_call(
        json!({"feature":"account","event":"newBackupCodes","now":1}),
        Method::Post,
        "/two-step/backup-codes",
        200,
        &json!({"codes":["x1","x2"]}),
    );
    assert_eq!(call, Call::NewBackupCodes);
    assert!(matches!(&out, Outcome::BackupCodes { codes } if codes.len() == 2));
    let (_, (call, out)) = one_call(
        json!({"feature":"account","event":"turnOffTwoStep","now":1}),
        Method::Delete,
        "/two-step",
        204,
        &Value::Null,
    );
    assert_eq!(call, Call::TurnOffTwoStep);
    assert_eq!(out, Outcome::TwoStepOff);
    assert_eq!(
        serde_json::to_value(&out).unwrap(),
        json!({"outcome":"twoStepOff"})
    );
}

/// The password is derived as a sign-in derives it, by the shell's `compute`, and only the
/// derived login key goes to the server.
#[test]
fn confirming_with_the_password_sends_its_login_key() {
    let password = "p".repeat(12);
    let mut core = core();
    let event = json!({"feature":"account","event":"reauthPassword","now":1,
                       "email":"a@b","password":password});
    let event: Event = serde_json::from_value(event).unwrap();
    assert!(!format!("{event:?}").contains(&password));
    let requests = core.update(event);
    let (_, path, sent, id) = fetch(&requests);
    assert_eq!(path, "/auth/password/params");
    assert_eq!(sent, json!({"email":"a@b"}));
    // An older server: the parameters from before.
    let next = core.resolve(id, answer(404, &Value::Null)).unwrap();
    let [request] = next.as_slice() else {
        panic!("{next:?}")
    };
    let Effect::Compute(op) = &request.effect else {
        panic!("{next:?}")
    };
    let keys = ensydo_core::compute(op.clone());
    let Answer::Computed(ensydo_core::Computed::LoginKeys { now, old, .. }) = &keys else {
        panic!("no keys")
    };
    let auth_key = now.auth_key.expose().to_owned();
    let old_key = old.as_ref().map(|o| o.auth_key.expose().to_owned());
    let next = core.resolve(request.id.unwrap(), keys).unwrap();
    let (method, path, sent, id) = fetch(&next);
    assert_eq!(
        (method, path.as_str()),
        (Method::Post, "/auth/password/verify")
    );
    assert_eq!(sent["password"], auth_key.as_str());
    assert_eq!(
        sent.get("oldPassword").and_then(Value::as_str),
        old_key.as_deref()
    );
    assert!(!sent.to_string().contains(&password));

    // Wrong: the server's `invalid_credentials`.
    let next = core
        .resolve(id, answer(401, &json!({"error":"invalid_credentials"})))
        .unwrap();
    assert_eq!(
        done(&next),
        [(
            Call::ReauthPassword,
            Outcome::Failed(Failure {
                status: Some(401),
                ..Failure::code("invalid_credentials")
            })
        )]
    );
}

#[test]
fn a_right_password_confirms_it_is_them() {
    let mut core = core();
    let event = json!({"feature":"account","event":"reauthPassword","now":1,
                       "email":"a@b","password":"q".repeat(12)});
    let requests = core.update(serde_json::from_value(event).unwrap());
    let (_, _, _, id) = fetch(&requests);
    let next = core.resolve(id, answer(404, &Value::Null)).unwrap();
    let Effect::Compute(op) = &next[0].effect else {
        panic!("{next:?}")
    };
    let keys = ensydo_core::compute(op.clone());
    let next = core.resolve(next[0].id.unwrap(), keys).unwrap();
    let (_, _, _, id) = fetch(&next);
    let next = core.resolve(id, answer(204, &Value::Null)).unwrap();
    assert_eq!(done(&next), [(Call::ReauthPassword, Outcome::Reauthed)]);
    assert_eq!(
        serde_json::to_value(Outcome::Reauthed).unwrap(),
        json!({"outcome":"reauthed"})
    );
}

#[test]
fn an_empty_password_asks_nothing() {
    let mut core = core();
    let event = json!({"feature":"account","event":"reauthPassword","now":1,
                       "email":"a@b","password":""});
    let requests = core.update(serde_json::from_value(event).unwrap());
    assert_eq!(
        done(&requests),
        [(
            Call::ReauthPassword,
            Outcome::Failed(Failure::code("invalid_credentials"))
        )]
    );
}
