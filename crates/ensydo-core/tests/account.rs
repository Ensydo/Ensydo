//! The account feature without a server: its JSON shapes and the flows that end before any
//! answer matters.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::{
    AccountOp, Call, Event as AccountEvent, Outcome, safety_code,
};
use ensydo_core::{
    Answer, ComputeOp, Computed, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp,
};
use ensydo_kernel::keys::PARAMS_BEFORE;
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

/// A core that asked for the account's parameters (an older server: 404) and so reached its key
/// derivation, with the request it asked.
#[expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test helper: a mistake of the test fails it"
)]
fn reach_derivation() -> (Core, u32, ComputeOp) {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    });
    let event: Event = serde_json::from_str(&sign_in()).unwrap();
    let requests = core.update(event);
    let id = requests[0].id.unwrap();
    let next = core
        .resolve(
            id,
            Answer::Response {
                status: 404,
                body: Vec::new(),
            },
        )
        .unwrap();
    let [request] = next.as_slice() else {
        panic!("one request: {} requests", next.len())
    };
    assert!(done(&next).is_empty(), "the flow waits for the keys");
    match &request.effect {
        Effect::Compute(op) => (core, request.id.unwrap(), op.clone()),
        _ => panic!("the core didn't ask for a computation"),
    }
}

#[test]
fn sign_in_asks_the_shell_to_derive_the_keys() {
    let (_core, _id, op) = reach_derivation();
    let ComputeOp::LoginKeys {
        email,
        password,
        params,
        fresh,
    } = op;
    assert_eq!(email, "a@b");
    assert_eq!(password.expose(), secret());
    assert_eq!(params, PARAMS_BEFORE);
    assert!(!fresh);
}

/// A new password's keys are on today's parameters whatever the account's are now; only a server
/// that doesn't know the parameters (404) gets the ones from before them.
#[test]
fn a_new_password_is_on_the_strongest_parameters() {
    let body = serde_json::to_vec(&PARAMS_BEFORE).unwrap();
    for (status, body, strongest) in [(200, body, true), (404, Vec::new(), false)] {
        let mut core = Core::with_secrets(Secrets {
            seed: Zeroizing::new([7; 32]),
            master_key: None,
        });
        let event = json!({"feature":"account","event":"signUp","now":1,"email":"a@b",
            "password":secret()});
        let requests = core.update(serde_json::from_value(event).unwrap());
        let id = requests[0].id.unwrap();
        let next = core.resolve(id, Answer::Response { status, body }).unwrap();
        match &next[0].effect {
            Effect::Compute(ComputeOp::LoginKeys { fresh, .. }) => assert_eq!(*fresh, strongest),
            other => panic!("{other:?}"),
        }
    }
}

#[test]
fn abandoning_the_computation_cancels_the_flow() {
    let (mut core, id, _op) = reach_derivation();
    let next = core
        .resolve(
            id,
            Answer::Failed {
                message: "shell closed".into(),
            },
        )
        .unwrap();
    let results = done(&next);
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].1, Outcome::Failed(Failure::code("cancelled")));
}

#[test]
fn a_failed_derivation_ends_with_its_code() {
    let (mut core, id, _op) = reach_derivation();
    let next = core
        .resolve(
            id,
            Answer::Computed(Computed::Failed {
                code: "kdf_memory".into(),
                message: None,
            }),
        )
        .unwrap();
    let results = done(&next);
    assert_eq!(results[0].1, Outcome::Failed(Failure::code("kdf_memory")));
}

#[test]
fn the_wrong_kind_of_answer_is_refused() {
    let (mut core, id, _op) = reach_derivation();
    assert!(core.resolve(id, Answer::Done).is_err());
}

#[test]
fn compute_answers_with_keys_the_flow_goes_on_with() {
    let (mut core, id, op) = reach_derivation();
    let answer = ensydo_core::compute(op);
    assert!(matches!(
        answer,
        Answer::Computed(Computed::LoginKeys { old: Some(_), .. })
    ));
    // Back through the wire as a shell hands it over.
    let wire = serde_json::to_string(&answer).unwrap();
    let answer: Answer = serde_json::from_str(&wire).unwrap();
    let next = core.resolve(id, answer).unwrap();
    // On to the login call.
    let [request] = next.as_slice() else {
        panic!("one request")
    };
    match &request.effect {
        Effect::Server(ServerOp::Fetch { path, .. }) => assert_eq!(path, "/auth/password/login"),
        _ => panic!("not the login call"),
    }
}

#[test]
fn compute_types_keep_secrets_out_of_debug() {
    let (_core, _id, op) = reach_derivation();
    let debug = format!("{op:?} {:?}", Effect::Compute(op.clone()));
    assert!(!debug.contains(&secret()), "the password is in Debug");
    let answer = ensydo_core::compute(op);
    let Answer::Computed(Computed::LoginKeys { now, .. }) = &answer else {
        panic!("no keys")
    };
    let debug = format!("{answer:?} {now:?}");
    assert!(!debug.contains(now.auth_key.expose()), "the auth key");
    let wrap = serde_json::to_value(&now.wrap_key).unwrap();
    assert!(!debug.contains(wrap.as_str().unwrap()), "the wrap key");
    assert!(!debug.contains(&format!("{:?}", now.wrap_key.0.as_slice())));
}

/// A wrapping key that isn't exactly 32 bytes is refused, not padded with zeros.
#[test]
fn a_short_or_long_wrap_key_is_refused() {
    use ensydo_core::SecretKey;
    use ensydo_kernel::encoding::to_base64;
    for len in [0_usize, 1, 16, 31, 33, 48] {
        let text = serde_json::to_string(&to_base64(&vec![7_u8; len])).unwrap();
        assert!(
            serde_json::from_str::<SecretKey>(&text).is_err(),
            "{len} bytes passed as a key"
        );
    }
    let text = serde_json::to_string(&to_base64(&[7_u8; 32])).unwrap();
    let key: SecretKey = serde_json::from_str(&text).unwrap();
    assert_eq!(serde_json::to_string(&key).unwrap(), text);
}

#[cfg(feature = "screens")]
#[test]
fn instance_asks_the_server_about_itself() {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    });
    let event: Event =
        serde_json::from_value(json!({"feature":"account","event":"instance","now":1})).unwrap();
    let requests = core.update(event);
    let [request] = requests.as_slice() else {
        panic!("one request: {requests:?}")
    };
    match &request.effect {
        Effect::Server(ServerOp::Fetch { path, .. }) => assert_eq!(path, "/instance"),
        other => panic!("{other:?}"),
    }
    let body = json!({"operator":{"name":"Ada","email":"ada@example.org"},"telemetry":"on",
                      "usageStats":true,"email":true,"files":true,"fcm":false});
    let next = core
        .resolve(
            request.id.unwrap(),
            Answer::Response {
                status: 200,
                body: serde_json::to_vec(&body).unwrap(),
            },
        )
        .unwrap();
    let results = done(&next);
    assert_eq!(results.len(), 1, "{next:?}");
    assert_eq!(results[0].0, Call::Instance);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"instance","info":{"operatorName":"Ada","operatorEmail":"ada@example.org",
               "telemetry":"on","usageStats":true,"email":true,"fcm":false}})
    );
}

#[cfg(feature = "screens")]
/// A fetch: method, path and JSON body.
type Fetched = (String, String, Option<serde_json::Value>);

#[cfg(feature = "screens")]
/// Sends `event` with no secrets; the one fetch it makes (method, path, JSON body) and the Done
/// after the server answers `status` with `answer`.
fn one_fetch(
    event: serde_json::Value,
    status: u16,
    answer: &serde_json::Value,
) -> (Fetched, Vec<(Call, Outcome)>) {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    });
    let requests = core.update(serde_json::from_value(event).unwrap());
    let [request] = requests.as_slice() else {
        panic!("one request: {requests:?}")
    };
    let fetch = match &request.effect {
        Effect::Server(ServerOp::Fetch {
            method, path, body, ..
        }) => (
            serde_json::to_value(method)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned(),
            path.clone(),
            serde_json::from_slice(body).ok(),
        ),
        other => panic!("{other:?}"),
    };
    let body = if answer.is_null() {
        Vec::new()
    } else {
        serde_json::to_vec(answer).unwrap()
    };
    let next = core
        .resolve(request.id.unwrap(), Answer::Response { status, body })
        .unwrap();
    (fetch, done(&next))
}

#[cfg(feature = "screens")]
#[test]
fn reminder_emails_read_what_me_says() {
    let me = json!({"id":"u","email":"a@b.c","emailVerified":false,
                    "reminderEmails":{"available":true,"on":true}});
    let (fetch, results) = one_fetch(
        json!({"feature":"account","event":"reminderEmails","now":1}),
        200,
        &me,
    );
    assert_eq!(fetch, ("GET".to_owned(), "/me".to_owned(), None));
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].0, Call::ReminderEmails);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"reminderEmails","available":true,"on":true,"verified":false,
               "email":"a@b.c"})
    );
    // An older server without them: not available.
    let (_, results) = one_fetch(
        json!({"feature":"account","event":"reminderEmails","now":1}),
        200,
        &json!({"id":"u","emailVerified":true}),
    );
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"reminderEmails","available":false,"on":false,"verified":true})
    );
}

#[cfg(feature = "screens")]
#[test]
fn setting_reminder_emails_sends_what_the_web_sends() {
    let (fetch, results) = one_fetch(
        json!({"feature":"account","event":"setReminderEmails","now":1,"on":true,"locale":"de"}),
        204,
        &serde_json::Value::Null,
    );
    assert_eq!(
        fetch,
        (
            "PUT".to_owned(),
            "/me/reminder-emails".to_owned(),
            Some(json!({"on":true,"locale":"de"}))
        )
    );
    assert_eq!(results[0].0, Call::SetReminderEmails);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"reminderEmailsSet","on":true})
    );
    // Any other language is English, as on the web; a refusal ends with its code.
    let (fetch, results) = one_fetch(
        json!({"feature":"account","event":"setReminderEmails","now":1,"on":false,"locale":"fr"}),
        400,
        &json!({"error":"unverified"}),
    );
    assert_eq!(fetch.2, Some(json!({"on":false,"locale":"en"})));
    assert_eq!(results.len(), 1);
    let failed = serde_json::to_value(&results[0].1).unwrap();
    assert_eq!(failed["code"], "unverified", "{failed}");
}

#[cfg(feature = "screens")]
#[test]
fn telemetry_is_read_from_me_and_set_there() {
    let (fetch, results) = one_fetch(
        json!({"feature":"account","event":"telemetry","now":1}),
        200,
        &json!({"emailVerified":true,"telemetry":{"available":true,"on":false},"usageStats":true}),
    );
    assert_eq!(fetch, ("GET".to_owned(), "/me".to_owned(), None));
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].0, Call::Telemetry);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"telemetry","available":true,"on":false,"usageStats":true})
    );
    // A server without it says nothing of it: not available.
    let (_, results) = one_fetch(
        json!({"feature":"account","event":"telemetry","now":1}),
        200,
        &json!({}),
    );
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"telemetry","available":false,"on":false,"usageStats":false})
    );
    let (fetch, results) = one_fetch(
        json!({"feature":"account","event":"setTelemetry","now":1,"on":true}),
        204,
        &serde_json::Value::Null,
    );
    assert_eq!(
        fetch,
        (
            "PUT".to_owned(),
            "/me/telemetry".to_owned(),
            Some(json!({"on":true}))
        )
    );
    assert_eq!(results[0].0, Call::SetTelemetry);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"telemetry","available":true,"on":true})
    );
    let (_, results) = one_fetch(
        json!({"feature":"account","event":"setTelemetry","now":1,"on":true}),
        500,
        &json!({}),
    );
    assert_eq!(results.len(), 1);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap()["outcome"],
        "failed"
    );
}

/// Runs `event` against a device's stored `meta` until nothing is open; its one Done. Local mode
/// has no server, so any other request fails the test.
fn on_device(meta: &mut BTreeMap<String, String>, seed: u8, event: serde_json::Value) -> Outcome {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([seed; 32]),
        master_key: None,
    });
    let mut open = core.update(serde_json::from_value(event).unwrap());
    let mut results = Vec::new();
    while !open.is_empty() {
        results.extend(done(&open));
        let mut next = Vec::new();
        for request in open {
            let Some(id) = request.id else { continue };
            let Effect::Storage(op) = &request.effect else {
                panic!("only storage is asked: {request:?}")
            };
            let answer = match op {
                StorageOp::GetMeta { key } => Answer::Meta {
                    value: meta.get(key).cloned(),
                },
                StorageOp::SetMeta { key, value } => {
                    meta.insert(key.clone(), value.clone());
                    Answer::Done
                }
                StorageOp::Clear => {
                    meta.clear();
                    Answer::Done
                }
                other => panic!("not asked here: {other:?}"),
            };
            next.extend(core.resolve(id, answer).unwrap());
        }
        open = next;
    }
    assert_eq!(results.len(), 1, "{results:?}");
    results.remove(0).1
}

fn start_local(user: &str) -> serde_json::Value {
    json!({"feature":"account","event":"startLocal","now":1,"userId":user})
}

fn unlock(user: &str) -> serde_json::Value {
    json!({"feature":"account","event":"unlock","now":1,"userId":user})
}

#[test]
fn local_mode_starts_without_a_server_and_opens_again() {
    let mut meta = BTreeMap::new();
    let opened = Outcome::Unlocked { unlocked: true };
    // Nothing to unlock before Get started.
    assert_eq!(
        on_device(&mut meta, 1, unlock("u1")),
        Outcome::Unlocked { unlocked: false }
    );
    assert_eq!(on_device(&mut meta, 2, start_local("u1")), opened);
    assert!(!meta.is_empty());
    // The next cold start.
    let kept = meta.clone();
    assert_eq!(on_device(&mut meta, 3, unlock("u1")), opened);
    // A second Get started opens the same key and writes no other.
    assert_eq!(on_device(&mut meta, 4, start_local("u1")), opened);
    assert_eq!(meta, kept);
}

#[test]
fn local_mode_never_writes_over_a_key_it_cannot_open() {
    let mut meta = BTreeMap::new();
    on_device(&mut meta, 1, start_local("u1"));
    let kept = meta.clone();
    // Sealed for u1: another user id doesn't open it.
    assert_eq!(
        on_device(&mut meta, 2, start_local("u2")),
        Outcome::Unlocked { unlocked: false }
    );
    assert_eq!(meta, kept);
}

/// An account's store moved from the old app without its keys: Get started makes no profile of
/// its own in it.
#[test]
fn local_mode_starts_in_nobody_elses_store() {
    let owned = BTreeMap::from([("storeOwner".to_owned(), "u1".to_owned())]);
    let mut meta = owned.clone();
    assert_eq!(
        on_device(&mut meta, 1, start_local("u2")),
        Outcome::Failed(Failure::code("bound"))
    );
    assert_eq!(meta, owned);
    assert_eq!(
        on_device(&mut meta, 2, start_local("u1")),
        Outcome::Unlocked { unlocked: true }
    );
}

#[test]
fn deleting_a_local_profile_clears_it_without_a_server() {
    let mut meta = BTreeMap::new();
    on_device(&mut meta, 1, start_local("u1"));
    assert!(!meta.is_empty());
    let deleted = on_device(
        &mut meta,
        2,
        json!({"feature":"account","event":"deleteLocal","now":2}),
    );
    assert_eq!(deleted, Outcome::SignedOut);
    assert!(meta.is_empty(), "{meta:?}");
    // Get started again makes a new profile: nothing of the old one is left to open.
    assert_eq!(
        on_device(&mut meta, 3, unlock("u1")),
        Outcome::Unlocked { unlocked: false }
    );
    assert_eq!(
        on_device(&mut meta, 4, start_local("u2")),
        Outcome::Unlocked { unlocked: true }
    );
}

/// The user's own safety code: the web's `fingerprint(await engine.shareIdentity())` for the
/// master key of `pq.fixture.json` (written by `packages/kernel/test/rust-pq-fixtures.test.ts`).
#[test]
fn the_safety_code_is_the_webs_for_the_master_key() {
    let f: serde_json::Value =
        serde_json::from_str(include_str!("../../ensydo-kernel/fixtures/pq.fixture.json")).unwrap();
    let master: Vec<u8> = f["masterKey"]
        .as_str()
        .unwrap()
        .as_bytes()
        .chunks(2)
        .map(|h| u8::from_str_radix(std::str::from_utf8(h).unwrap(), 16).unwrap())
        .collect();
    let want = f["safetyCode"].as_str().unwrap();
    assert_eq!(safety_code(&master).unwrap(), want);
    assert_eq!(safety_code(&[1; 16]), Err(Failure::code("bad_key")));

    // As the shell asks it: from the core's master key (the engine opened with it), at once.
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: Some(Zeroizing::new(master.clone().try_into().unwrap())),
    });
    let open: Event = serde_json::from_value(
        json!({"feature":"sync","event":"open","now":1,"userId":"u1","beforeMerge":false}),
    )
    .unwrap();
    core.update(open);
    let event: Event =
        serde_json::from_value(json!({"feature":"account","event":"safetyCode","now":1})).unwrap();
    let requests = core.update(event);
    let results = done(&requests);
    assert_eq!(results.len(), 1, "{requests:?}");
    assert_eq!(results[0].0, Call::SafetyCode);
    assert_eq!(
        serde_json::to_value(&results[0].1).unwrap(),
        json!({"outcome":"safetyCode","code":want})
    );

    // Locked (no master key): it says so.
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: None,
    });
    let event: Event =
        serde_json::from_value(json!({"feature":"account","event":"safetyCode","now":1})).unwrap();
    let results = done(&core.update(event));
    assert_eq!(results[0].1, Outcome::Failed(Failure::code("locked")));
}

/// A password sign-in (a new account's first) on a store still bound to a local profile: refused
/// before the account's keys are made or saved, its session ended, the binding as it was.
#[test]
fn a_store_bound_to_another_user_takes_no_password_sign_in() {
    let mut meta = BTreeMap::new();
    on_device(&mut meta, 1, start_local("local-profile"));
    refuses_password_sign_in(meta);
}

/// The same for one that only says whose it is: moved from the old app without its keys.
#[test]
fn a_store_owned_by_another_user_takes_no_password_sign_in() {
    let owned = [("storeOwner".to_owned(), "u2".to_owned())];
    refuses_password_sign_in(BTreeMap::from(owned));
}

fn end_session(user: &str) -> serde_json::Value {
    json!({"feature":"account","event":"endSession","now":2,"userId":user})
}

/// The server ended the session: the key goes, the store stays that account's. Another one signing
/// in would take its records over, unsynced ones among them (Kg28w9cn).
#[test]
fn a_store_whose_session_ended_opens_for_nobody_and_takes_no_other_account() {
    let mut meta = BTreeMap::new();
    // (Bound as an account's is, without a server to ask.)
    on_device(&mut meta, 1, start_local("u2"));
    meta.insert("cursors".to_owned(), "kept".to_owned());
    assert_eq!(
        on_device(&mut meta, 2, end_session("u2")),
        Outcome::SignedOut
    );
    assert_eq!(
        meta,
        BTreeMap::from(
            [
                ("cursors", "kept"),
                ("sealedMasterKey", ""),
                ("sessionKeyCopy", ""),
                ("storeOwner", "u2"),
            ]
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
        )
    );
    // Dropped by an unlock before (the server has no key for the session): marked all the same.
    let mut dropped = meta.clone();
    dropped.remove("storeOwner");
    on_device(&mut dropped, 3, end_session("u2"));
    assert_eq!(dropped, meta);
    // Told twice (the app closed in between): the same.
    let once = meta.clone();
    on_device(&mut meta, 3, end_session("u2"));
    assert_eq!(meta, once);
    // Nor by the browser, nor as a new profile of this device ("Get started"). (A passkey:
    // passkeys.rs, a store that only says whose it is.)
    #[cfg(feature = "screens")]
    refuses_browser_sign_in(meta.clone());
    assert_eq!(
        on_device(&mut meta, 4, start_local("u1")),
        Outcome::Failed(Failure::code("bound"))
    );
    assert_eq!(meta, once);
    refuses_password_sign_in(meta);
}

/// Stopped after any of its writes, or with one that fails: never without both its keys and its
/// owner, and told again it ends the same.
#[test]
fn an_ended_session_cut_off_anywhere_ends_the_same_the_next_time() {
    let mut bound = BTreeMap::new();
    on_device(&mut bound, 1, start_local("u2"));
    let mut ended = bound.clone();
    on_device(&mut ended, 2, end_session("u2"));

    let mut cut_off = 0;
    for writes in 0.. {
        let mut meta = bound.clone();
        let got = with_writes(&mut meta, end_session("u2"), writes);
        if got == Outcome::SignedOut {
            break;
        }
        cut_off += 1;
        assert!(matches!(got, Outcome::Failed(_)), "{got:?}");
        if writes == 0 {
            assert_eq!(meta, bound, "without its owner noted the keys stay");
        } else {
            assert_eq!(meta.get("storeOwner").map(String::as_str), Some("u2"));
        }
        on_device(&mut meta, 3, end_session("u2"));
        assert_eq!(meta, ended, "after {writes} writes");
    }
    assert!(cut_off >= 2, "{cut_off}");
}

/// [`on_device`] on a disk that takes only the first `writes`.
fn with_writes(
    meta: &mut BTreeMap<String, String>,
    event: serde_json::Value,
    mut writes: usize,
) -> Outcome {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([2; 32]),
        master_key: None,
    });
    let mut open = core.update(serde_json::from_value(event).unwrap());
    loop {
        if let Some((_, outcome)) = done(&open).pop() {
            return outcome;
        }
        let mut next = Vec::new();
        for request in open {
            let Some(id) = request.id else { continue };
            let answer = match &request.effect {
                Effect::Storage(StorageOp::GetMeta { key }) => Answer::Meta {
                    value: meta.get(key).cloned(),
                },
                Effect::Storage(StorageOp::SetMeta { key, value }) if writes > 0 => {
                    writes -= 1;
                    meta.insert(key.clone(), value.clone());
                    Answer::Done
                }
                _ => Answer::Failed {
                    message: "disk full".to_owned(),
                },
            };
            next.extend(core.resolve(id, answer).unwrap());
        }
        open = next;
    }
}

#[test]
fn an_ended_session_leaves_anothers_store_and_an_empty_one_as_they_say() {
    let mut fresh = BTreeMap::new();
    on_device(&mut fresh, 1, end_session("u1"));
    assert!(fresh.is_empty(), "{fresh:?}");

    let mut owned = BTreeMap::new();
    on_device(&mut owned, 1, start_local("u2"));
    owned.insert("storeOwner".to_owned(), "u2".to_owned());
    on_device(&mut owned, 2, end_session("u1"));
    assert_eq!(owned.get("storeOwner").map(String::as_str), Some("u2"));
}

fn refuses_password_sign_in(mut meta: BTreeMap<String, String>) {
    let before = meta.clone();
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([2; 32]),
        master_key: None,
    });
    let (outcome, calls) = as_u1(&mut core, &mut meta, &sign_in());
    assert_eq!(outcome, Outcome::Failed(Failure::code("bound")));
    // (Before its key blob: a sign-in that needs the recovery key is refused here too.)
    assert_eq!(
        calls.get(2..).unwrap_or_default(),
        ["GET /me", "POST /auth/logout"],
        "{calls:?}"
    );
    assert_eq!(meta, before);
    #[cfg(feature = "screens")]
    {
        let key =
            json!({"feature":"account","event":"unlockWithRecoveryKey","now":3,"recoveryKey":"k"});
        let (outcome, _) = as_u1(&mut core, &mut meta, &key.to_string());
        assert_eq!(outcome, Outcome::Failed(Failure::code("no_sign_in")));
        assert_eq!(meta, before);
    }
}

#[cfg(feature = "screens")]
fn refuses_browser_sign_in(mut meta: BTreeMap<String, String>) {
    let before = meta.clone();
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([2; 32]),
        master_key: None,
    });
    let start = json!({"feature":"account","event":"startHandoff","now":1,
        "server":"https://ensydo.example","package":"com.ensydo.nativeapp"});
    let (outcome, _) = as_u1(&mut core, &mut meta, &start.to_string());
    let Outcome::HandoffAsked { url } = outcome else {
        panic!("{outcome:?}")
    };
    let state = url
        .expose()
        .split(['#', '&'])
        .find_map(|p| p.strip_prefix("s="))
        .unwrap();
    let back = json!({"feature":"account","event":"finishHandoff","now":2,
        "url":format!("com.ensydo.app://auth?code=c&link=l&state={state}")});
    let (outcome, calls) = as_u1(&mut core, &mut meta, &back.to_string());
    assert_eq!(outcome, Outcome::Failed(Failure::code("bound")));
    assert_eq!(
        calls,
        ["POST /auth/app-token", "GET /me", "POST /auth/logout"]
    );
    assert_eq!(meta, before);
}

/// Runs `event` over `meta` with a server that signs everyone in as u1: its one Done, and what
/// the server was asked.
fn as_u1(
    core: &mut Core,
    meta: &mut BTreeMap<String, String>,
    event: &str,
) -> (Outcome, Vec<String>) {
    let mut open = core.update(serde_json::from_str(event).unwrap());
    let (mut results, mut calls) = (Vec::new(), Vec::new());
    while !open.is_empty() {
        results.extend(done(&open));
        let mut next = Vec::new();
        for request in open {
            let Some(id) = request.id else { continue };
            let answer = match &request.effect {
                Effect::Compute(op) => ensydo_core::compute(op.clone()),
                Effect::Storage(StorageOp::GetMeta { key }) => Answer::Meta {
                    value: meta.get(key).cloned(),
                },
                Effect::Storage(StorageOp::SetMeta { key, value }) => {
                    meta.insert(key.clone(), value.clone());
                    Answer::Done
                }
                Effect::Server(ServerOp::Fetch { method, path, .. }) => {
                    calls.push(format!("{} {path}", method.as_str()));
                    let (status, body) = match path.as_str() {
                        "/auth/password/params" => {
                            (200, serde_json::to_value(PARAMS_BEFORE).unwrap())
                        }
                        "/auth/password/login" | "/auth/app-token" => {
                            (200, json!({"token": "tok"}))
                        }
                        "/me" => (200, json!({"id": "u1", "email": "a@b"})),
                        _ => (200, json!({})),
                    };
                    Answer::Response {
                        status,
                        body: serde_json::to_vec(&body).unwrap(),
                    }
                }
                other => panic!("not asked here: {other:?}"),
            };
            next.extend(core.resolve(id, answer).unwrap());
        }
        open = next;
    }
    assert_eq!(results.len(), 1, "{results:?}");
    (results.remove(0).1, calls)
}
