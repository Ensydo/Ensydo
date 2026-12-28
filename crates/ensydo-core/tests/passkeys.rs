//! Passkeys (m6z6i52m): the account flows that sign in, unlock, add, remove, re-authenticate and
//! open a reset's data with a passkey, against a scripted server and a fake shell that answers
//! the ceremonies (`Effect::Passkey`) as Credential Manager would.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::passkeys::{PasskeyOp, provider, rp_id_allowed};
use ensydo_core::features::account::{AccountOp, Outcome, Sensitive, safety_code};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp};
use ensydo_kernel::encoding::{from_base64_url, to_base64_url};
use ensydo_kernel::keys::{
    PASSKEY_PRF_INPUT, derive_identity, unwrap_with_passkey, wrap_with_passkey,
};
use ensydo_kernel::legacy_labels::OLD_PASSKEY_PRF_INPUT;
use ensydo_kernel::random::Random;
use ensydo_types::keys::PasskeySlot;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MK: [u8; 32] = [3; 32];
const PRF: [u8; 32] = [9; 32];
const CRED: &str = "Y3JlZC0x";

struct Counter(u8);

impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

fn slot(mk: &[u8], prf: &[u8]) -> PasskeySlot {
    wrap_with_passkey(&mut Counter(1), mk, prf, CRED).unwrap()
}

fn passkey(key: Option<&PasskeySlot>) -> Value {
    json!({"id": CRED, "aaguid": "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4", "backedUp": true,
           "transports": ["internal"], "createdAt": "2026-12-20T12:00:00Z", "lastUsedAt": null,
           "key": key})
}

/// What the authenticator answers: a credential with the PRF results in it.
fn credential(prf: Option<&[u8]>, enabled: bool) -> Answer {
    let mut ext = json!({ "prf": { "enabled": enabled } });
    if let Some(prf) = prf {
        ext["prf"]["results"] = json!({ "first": to_base64_url(prf) });
    }
    let response = json!({"id": CRED, "rawId": CRED, "type": "public-key",
                          "response": {"clientDataJSON": "e30"}, "clientExtensionResults": ext});
    Answer::Passkey {
        response: Sensitive::from(response.to_string()),
    }
}

/// A run's record: the server calls (method, path, body), the ceremonies, the outcomes.
#[derive(Default)]
struct Run {
    calls: Vec<(String, String, Value)>,
    ceremonies: Vec<PasskeyOp>,
    done: Vec<Outcome>,
}

impl Run {
    fn body(&self, path: &str) -> &Value {
        &self.calls.iter().find(|c| c.1 == path).unwrap().2
    }

    fn called(&self, path: &str) -> bool {
        self.calls.iter().any(|c| c.1 == path)
    }

    fn outcome(&self) -> &Outcome {
        assert_eq!(self.done.len(), 1, "{:?}", self.done);
        &self.done[0]
    }
}

/// A core; with `master_key`, opened with it as the shell does after an unlock.
fn core(master_key: Option<[u8; 32]>) -> Core {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([7; 32]),
        master_key: master_key.map(Zeroizing::new),
    });
    if master_key.is_some() {
        let open: Event = serde_json::from_value(
            json!({"feature":"sync","event":"open","now":1,"userId":"u1","beforeMerge":false}),
        )
        .unwrap();
        core.update(open);
    }
    core
}

/// Runs `event` until nothing is open: `server` answers each fetch (status, JSON), `shell`
/// each ceremony, the device's meta is a map.
fn run(
    core: &mut Core,
    event: Value,
    server: impl FnMut(&str, &str, &Value) -> (u16, Value),
    shell: impl FnMut(&PasskeyOp) -> Answer,
) -> Run {
    run_on(&mut BTreeMap::new(), core, event, server, shell)
}

/// [`run`] on a device that keeps `meta` already.
fn run_on(
    meta: &mut BTreeMap<String, String>,
    core: &mut Core,
    event: Value,
    mut server: impl FnMut(&str, &str, &Value) -> (u16, Value),
    mut shell: impl FnMut(&PasskeyOp) -> Answer,
) -> Run {
    let mut out = Run::default();
    let mut open: Vec<Request> = core.update(serde_json::from_value(event).unwrap());
    while !open.is_empty() {
        let mut next = Vec::new();
        for request in open {
            let answer = match &request.effect {
                Effect::Account(AccountOp::Done { result, .. }) => {
                    out.done.push(result.clone());
                    continue;
                }
                Effect::Server(ServerOp::Fetch {
                    method, path, body, ..
                }) => {
                    let body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
                    let (status, json) = server(method.as_str(), path, &body);
                    out.calls
                        .push((method.as_str().to_owned(), path.clone(), body));
                    Answer::Response {
                        status,
                        body: serde_json::to_vec(&json).unwrap(),
                    }
                }
                Effect::Passkey(op) => {
                    out.ceremonies.push(op.clone());
                    shell(op)
                }
                Effect::Storage(StorageOp::GetMeta { key }) => Answer::Meta {
                    value: meta.get(key).cloned(),
                },
                Effect::Storage(StorageOp::SetMeta { key, value }) => {
                    meta.insert(key.clone(), value.clone());
                    Answer::Done
                }
                // The device has no tasks, so nothing unsynced either.
                Effect::Storage(StorageOp::Dirty) => Answer::Records { records: vec![] },
                Effect::Compute(op) => ensydo_core::compute(op.clone()),
                _ => continue,
            };
            next.extend(core.resolve(request.id.unwrap(), answer).unwrap());
        }
        open = next;
    }
    out
}

fn options() -> Value {
    json!({"flow": "f1", "options": {"challenge": "Y2g", "rpId": "example.org",
                                      "rp": {"id": "example.org", "name": "Ensydo"}}})
}

/// The sign-in's server: options, the signed challenge (answering with `key`), `/me`.
fn sign_in_server(key: Option<PasskeySlot>) -> impl FnMut(&str, &str, &Value) -> (u16, Value) {
    move |_, path, _| match path {
        "/auth/passkey/options" => (200, options()),
        "/auth/passkey" => (
            200,
            json!({"token": "tok", "passkey": passkey(key.as_ref())}),
        ),
        // The account's identity, which the opened master key must derive.
        "/me" => (
            200,
            json!({"id": "u1", "email": "a@b",
                   "publicKey": derive_identity(&MK).unwrap().public_key}),
        ),
        _ => (204, Value::Null),
    }
}

fn sign_in_event() -> Value {
    json!({"feature":"account","event":"passkeySignIn","now":1,"serverHost":"example.org"})
}

fn request_json(op: &PasskeyOp) -> Value {
    match op {
        PasskeyOp::Create { request } | PasskeyOp::Get { request, .. } => {
            serde_json::from_str(request).unwrap()
        }
    }
}

/// The safety code of the core's master key (`locked` without one).
fn held_code(core: &mut Core) -> Outcome {
    let r = run(
        core,
        json!({"feature":"account","event":"safetyCode","now":1}),
        |_, _, _| panic!("no server"),
        |_| panic!("no ceremony"),
    );
    r.outcome().clone()
}

// @feature:account.login-passkey
// @feature:account.unlock-passkey
#[test]
fn a_passkey_signs_in_and_its_prf_output_unlocks() {
    let mut core = core(None);
    let r = run(
        &mut core,
        sign_in_event(),
        sign_in_server(Some(slot(&MK, &PRF))),
        |_| credential(Some(&PRF), true),
    );
    let Outcome::PasskeySignedIn {
        user_id,
        token,
        email,
    } = r.outcome()
    else {
        panic!("{:?}", r.done)
    };
    // The address comes from the server: the passkey named none.
    assert_eq!(
        (user_id.as_str(), token.expose(), email.as_str()),
        ("u1", "tok", "a@b")
    );
    // Both PRF inputs asked (todo's as `second`), with the server's options.
    let [PasskeyOp::Get { immediate, .. }] = r.ceremonies.as_slice() else {
        panic!("{:?}", r.ceremonies)
    };
    assert!(!immediate);
    let req = request_json(&r.ceremonies[0]);
    assert_eq!(req["rpId"], "example.org");
    let eval = &req["extensions"]["prf"]["eval"];
    assert_eq!(
        from_base64_url(eval["first"].as_str().unwrap()).unwrap(),
        PASSKEY_PRF_INPUT
    );
    assert_eq!(
        from_base64_url(eval["second"].as_str().unwrap()).unwrap(),
        OLD_PASSKEY_PRF_INPUT
    );
    // The PRF output never reaches the server.
    let sent = r.body("/auth/passkey");
    assert_eq!(sent["credential"]["clientExtensionResults"], json!({}));
    assert_eq!(sent["flow"], "f1");
    assert_eq!(sent["app"], true);
    let prf = to_base64_url(&PRF);
    assert!(r.calls.iter().all(|c| !c.2.to_string().contains(&prf)));
    // The device is bound, and the core holds the master key the slot sealed.
    assert!(!r.called("/auth/logout"));
    assert_eq!(
        held_code(&mut core),
        Outcome::SafetyCode {
            code: safety_code(&MK).unwrap()
        }
    );
}

// A server's passkeys are its own host's or a domain's above it: the web's `isDomainOf`, with
// the cases of apps/web/src/lib/passkeys.test.ts (the shell sends the host without its port).
// @feature:account.login-passkey
#[test]
fn an_rp_id_is_the_servers_host_or_a_domain_above_it() {
    for (host, rp_id) in [
        ("app.ensydo.com", "app.ensydo.com"),
        ("tasks.home.example", "tasks.home.example"),
        ("tasks.home.example", "home.example"),
    ] {
        assert!(rp_id_allowed(rp_id, host), "{rp_id} on {host}");
    }
    for (host, rp_id) in [
        ("tasks.home.example", "tasks.other.example"),
        ("tasks.home.example", "me.example"),
        ("tasks.home.example", "a.tasks.home.example"),
        ("tasks.home.example", ""),
        ("tasks.home.example.other.example", "tasks.home.example"),
        ("tasks.home.example", "e.example"),
        ("", "home.example"),
    ] {
        assert!(!rp_id_allowed(rp_id, host), "{rp_id} on {host}");
    }
}

// The same cases through the events: signing in and adding are asked for the server's own
// domain or one above it, and never for another (`failed`, no ceremony). A sign-in without an
// `rpId` is asked for the server's host (the shell's fill-in); adding without `rp.id` fails, as
// on the web.
// @feature:account.login-passkey
// @feature:account.passkeys
#[test]
fn ceremonies_are_asked_for_the_servers_domain_only() {
    let cases: [(&str, Option<&str>, bool); 9] = [
        ("app.ensydo.com", Some("app.ensydo.com"), true),
        ("tasks.home.example", Some("tasks.home.example"), true),
        ("tasks.home.example", Some("home.example"), true),
        ("tasks.home.example", Some("tasks.other.example"), false),
        ("tasks.home.example", Some("me.example"), false),
        ("tasks.home.example", Some("a.tasks.home.example"), false),
        ("tasks.home.example", Some(""), false),
        ("tasks.home.example", None, false),
        (
            "tasks.home.example.other.example",
            Some("tasks.home.example"),
            false,
        ),
    ];
    for (host, rp_id, allowed) in cases {
        let mut options = json!({"challenge": "Y2g", "rp": {"name": "x"}});
        if let Some(rp_id) = rp_id {
            options["rpId"] = json!(rp_id);
            options["rp"]["id"] = json!(rp_id);
        }
        for event in ["passkeySignIn", "addPasskey"] {
            let mut core = core(Some(MK));
            let mut asked = 0;
            let r = run(
                &mut core,
                json!({"feature":"account","event":event,"now":1,"serverHost":host}),
                |_, path, _| match path {
                    "/auth/passkey/options" | "/passkeys/options" => {
                        (200, json!({"flow": "f1", "options": options.clone()}))
                    }
                    _ => (204, Value::Null),
                },
                |_| {
                    asked += 1;
                    Answer::PasskeyFailed {
                        code: "cancelled".into(),
                    }
                },
            );
            // A sign-in without an `rpId` goes to the server's own host, which is allowed.
            let want = if allowed || (rp_id.is_none() && event == "passkeySignIn") {
                (1, "cancelled")
            } else {
                (0, "failed")
            };
            assert_eq!(
                (asked, r.outcome()),
                (want.0, &Outcome::Failed(Failure::code(want.1))),
                "{event} on {host}: {rp_id:?}"
            );
        }
    }
}

// A server that names another site's RP ID gets no ceremony, whichever the flow.
// @feature:account.login-passkey
// @feature:account.passkeys
#[test]
fn another_sites_rp_id_is_refused_before_any_ceremony() {
    let foreign = || {
        json!({"flow": "f1", "options": {"challenge": "Y2g", "rpId": "app.ensydo.com",
                                                      "rp": {"id": "app.ensydo.com", "name": "x"}}})
    };
    let events = [
        json!({"feature":"account","event":"passkeySignIn","now":1,"serverHost":"tasks.evil.example"}),
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"tasks.evil.example"}),
        json!({"feature":"account","event":"reauthPasskey","now":1,"serverHost":"tasks.evil.example"}),
        // Its `passkeyRpId` too, for the ask that only wants the PRF output.
        json!({"feature":"account","event":"enablePasskeyUnlock","now":1,"id":CRED,
               "serverHost":"tasks.evil.example"}),
    ];
    for event in events {
        let mut core = core(Some(MK));
        let r = run(
            &mut core,
            event.clone(),
            |_, path, _| match path {
                "/auth/passkey/options"
                | "/passkeys/options"
                | "/session/reauth/passkey/options" => (200, foreign()),
                "/passkeys" => (200, json!([passkey(None)])),
                "/auth/methods" => (200, json!({"passkeyRpId": "app.ensydo.com"})),
                _ => (204, Value::Null),
            },
            |_| panic!("asked for a passkey: {event}"),
        );
        assert_eq!(
            r.outcome(),
            &Outcome::Failed(Failure::code("failed")),
            "{event}"
        );
        assert!(!r.called("/auth/passkey") && !r.called("/session/reauth/passkey"));
    }
}

// A slot that opens another account's master key doesn't bind this device to it.
// @feature:account.login-passkey
#[test]
fn a_master_key_of_another_account_fails_closed() {
    let mut core = core(None);
    let mut server = sign_in_server(Some(slot(&MK, &PRF)));
    let r = run(
        &mut core,
        sign_in_event(),
        |m: &str, path: &str, b: &Value| match path {
            "/me" => (
                200,
                json!({"id": "u1", "email": "a@b",
                       "publicKey": derive_identity(&[8; 32]).unwrap().public_key}),
            ),
            _ => server(m, path, b),
        },
        |_| credential(Some(&PRF), true),
    );
    assert_eq!(
        r.outcome(),
        &Outcome::Failed(Failure::code("wrong_passkey"))
    );
    // Its session is ended, nothing is bound, and the core holds no key.
    assert!(r.called("/auth/logout"));
    assert!(!r.called("/session/key"));
    assert_eq!(
        held_code(&mut core),
        Outcome::Failed(Failure::code("locked"))
    );
}

#[test]
fn a_passkey_that_cannot_unlock_ends_its_session() {
    // No slot (signs in only), and a slot with no PRF output from the authenticator.
    for (key, prf) in [(None, Some(PRF)), (Some(slot(&MK, &PRF)), None)] {
        let mut core = core(None);
        let r = run(&mut core, sign_in_event(), sign_in_server(key), |_| {
            credential(prf.as_ref().map(<[u8; 32]>::as_slice), true)
        });
        assert_eq!(
            r.outcome(),
            &Outcome::Failed(Failure::code("passkey_cant_unlock"))
        );
        assert!(r.called("/auth/logout"));
        assert_eq!(
            held_code(&mut core),
            Outcome::Failed(Failure::code("locked"))
        );
    }
}

/// A store still bound to another user: a sign-in there ends its session and binds nothing; the
/// same user signs in again.
// @feature:account.login-passkey
#[test]
fn a_store_bound_to_another_user_takes_no_sign_in() {
    let mut meta = BTreeMap::new();
    let bind = |meta: &mut BTreeMap<String, String>, user: &str| {
        run_on(
            meta,
            &mut core(None),
            json!({"feature":"account","event":"startLocal","now":1,"userId":user}),
            |_, _, _| panic!("no server"),
            |_| panic!("no ceremony"),
        );
    };
    let sign_in = |meta: &mut BTreeMap<String, String>| {
        run_on(
            meta,
            &mut core(None),
            sign_in_event(),
            sign_in_server(Some(slot(&MK, &PRF))),
            |_| credential(Some(&PRF), true),
        )
    };
    bind(&mut meta, "local-profile");
    let before = meta.clone();
    let r = sign_in(&mut meta);
    assert_eq!(r.outcome(), &Outcome::Failed(Failure::code("bound")));
    assert!(r.called("/auth/logout") && !r.called("/session/key"));
    assert_eq!(meta, before);

    // Moved from the old app without its keys: only its owner is known.
    let owned = BTreeMap::from([("storeOwner".to_owned(), "u2".to_owned())]);
    meta.clone_from(&owned);
    let r = sign_in(&mut meta);
    assert_eq!(r.outcome(), &Outcome::Failed(Failure::code("bound")));
    assert!(r.called("/auth/logout") && !r.called("/session/key"));
    assert_eq!(meta, owned);

    meta.clear();
    meta.insert("storeOwner".to_owned(), "u1".to_owned());
    let r = sign_in(&mut meta);
    assert!(matches!(r.outcome(), Outcome::PasskeySignedIn { .. }));

    meta.clear();
    bind(&mut meta, "u1");
    for _ in 0..2 {
        let r = sign_in(&mut meta);
        assert!(
            matches!(r.outcome(), Outcome::PasskeySignedIn { .. }),
            "{:?}",
            r.done
        );
    }
}

#[test]
fn another_prf_output_does_not_open_the_slot() {
    let mut core = core(None);
    let r = run(
        &mut core,
        sign_in_event(),
        sign_in_server(Some(slot(&MK, &PRF))),
        |_| credential(Some(&[1; 32]), true),
    );
    assert_eq!(
        r.outcome(),
        &Outcome::Failed(Failure::code("wrong_passkey"))
    );
    assert!(r.called("/auth/logout"));
}

#[test]
fn ceremony_and_server_failures_carry_their_codes() {
    let cases = [
        ("cancelled", false, "cancelled"),
        ("none", false, "none"),
        // Asked without a tap: no passkey here stays silent.
        ("none", true, "cancelled"),
        ("weird", false, "failed"),
    ];
    for (code, immediate, want) in cases {
        let mut core = core(None);
        let r = run(
            &mut core,
            json!({"feature":"account","event":"passkeySignIn","now":1,"serverHost":"example.org","immediate":immediate}),
            sign_in_server(None),
            |op| {
                assert!(matches!(op, PasskeyOp::Get { immediate: i, .. } if *i == immediate));
                Answer::PasskeyFailed { code: code.into() }
            },
        );
        assert_eq!(r.outcome(), &Outcome::Failed(Failure::code(want)), "{code}");
        assert!(!r.called("/auth/passkey"));
    }
    let mut core = core(None);
    let r = run(
        &mut core,
        sign_in_event(),
        |_, path, _| match path {
            "/auth/passkey/options" => (200, options()),
            _ => (401, json!({"error": "unknown_passkey"})),
        },
        |_| credential(Some(&PRF), true),
    );
    let Outcome::Failed(f) = r.outcome() else {
        panic!()
    };
    assert_eq!(f.code, "unknown_passkey");
}

// @feature:account.passkeys
#[test]
fn adding_a_passkey_with_prf_seals_the_master_key_for_it() {
    let mut core = core(Some(MK));
    let r = run(
        &mut core,
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"example.org"}),
        |_, path, body| match path {
            "/passkeys/options" => (200, options()),
            "/passkeys" => {
                let key: PasskeySlot = serde_json::from_value(body["key"].clone()).unwrap();
                (201, passkey(Some(&key)))
            }
            _ => panic!("{path}"),
        },
        |_| credential(Some(&PRF), true),
    );
    let Outcome::PasskeyAdded { passkey, unlocks } = r.outcome() else {
        panic!("{:?}", r.done)
    };
    assert!(*unlocks);
    assert_eq!(passkey.id, CRED);
    // Registration asks Ensydo's input only.
    let [PasskeyOp::Create { .. }] = r.ceremonies.as_slice() else {
        panic!()
    };
    let eval = &request_json(&r.ceremonies[0])["extensions"]["prf"]["eval"];
    assert!(eval.get("second").is_none());
    let sent = r.body("/passkeys");
    assert_eq!(sent["credential"]["clientExtensionResults"], json!({}));
    let key: PasskeySlot = serde_json::from_value(sent["key"].clone()).unwrap();
    assert_eq!(
        unwrap_with_passkey(&key, &PRF, CRED, None)
            .unwrap()
            .as_slice(),
        MK
    );
}

#[test]
fn prf_only_on_sign_in_asks_once_more_and_saves_the_slot() {
    let mut core = core(Some(MK));
    let mut asked = 0;
    let r = run(
        &mut core,
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"example.org"}),
        |_, path, _| match path {
            "/passkeys/options" => (200, options()),
            "/passkeys" => (201, passkey(None)),
            "/auth/methods" => (200, json!({"passkeyRpId": "example.org"})),
            _ => (204, Value::Null),
        },
        |_| {
            asked += 1;
            // Registration: PRF there but no output; the second ask gives it.
            if asked == 1 {
                credential(None, true)
            } else {
                credential(Some(&PRF), true)
            }
        },
    );
    let Outcome::PasskeyAdded { unlocks, .. } = r.outcome() else {
        panic!("{:?}", r.done)
    };
    assert!(*unlocks);
    let get = request_json(&r.ceremonies[1]);
    assert_eq!(get["rpId"], "example.org");
    assert_eq!(get["allowCredentials"][0]["id"], CRED);
    assert_eq!(get["userVerification"], "required");
    let key: PasskeySlot =
        serde_json::from_value(r.body(&format!("/passkeys/{CRED}/key"))["key"].clone()).unwrap();
    assert_eq!(
        unwrap_with_passkey(&key, &PRF, CRED, None)
            .unwrap()
            .as_slice(),
        MK
    );
}

// @feature:account.passkeys
#[test]
fn a_slot_the_server_refuses_keeps_the_passkey_signing_in_only() {
    let mut core = core(Some(MK));
    let mut asked = 0;
    let r = run(
        &mut core,
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"example.org"}),
        |_, path, _| match path {
            "/passkeys/options" => (200, options()),
            "/passkeys" => (201, passkey(None)),
            // A server that names no RP ID: the shell takes its host.
            "/auth/methods" => (200, json!({})),
            p if p.ends_with("/key") => (500, json!({"error": "internal"})),
            _ => (204, Value::Null),
        },
        |_| {
            asked += 1;
            if asked == 1 {
                credential(None, true)
            } else {
                credential(Some(&PRF), true)
            }
        },
    );
    // As the web's addPasskey: added, it signs in; unlocking can be turned on later.
    let Outcome::PasskeyAdded { unlocks, passkey } = r.outcome() else {
        panic!("{:?}", r.done)
    };
    assert!(!*unlocks);
    assert!(passkey.key.is_none());
    assert!(r.called(&format!("/passkeys/{CRED}/key")));
    assert!(request_json(&r.ceremonies[1]).get("rpId").is_none());
}

#[test]
fn adding_needs_the_master_key_and_a_fresh_sign_in() {
    let mut locked = core(None);
    let r = run(
        &mut locked,
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"example.org"}),
        |_, _, _| panic!("asked the server"),
        |_| panic!("asked for a passkey"),
    );
    assert_eq!(r.outcome(), &Outcome::Failed(Failure::code("locked")));
    let mut core = core(Some(MK));
    let r = run(
        &mut core,
        json!({"feature":"account","event":"addPasskey","now":1,"serverHost":"example.org"}),
        |_, _, _| (403, json!({"error": "reauth_required"})),
        |_| panic!("asked for a passkey"),
    );
    let Outcome::Failed(f) = r.outcome() else {
        panic!()
    };
    assert_eq!(f.code, "reauth_required");
}

#[test]
fn enabling_unlock_without_prf_says_so() {
    let mut core = core(Some(MK));
    let r = run(
        &mut core,
        json!({"feature":"account","event":"enablePasskeyUnlock","now":1,"serverHost":"example.org","id":CRED}),
        |_, path, _| match path {
            "/passkeys" => (200, json!([passkey(None)])),
            "/auth/methods" => (200, json!({"passkeyRpId": "example.org"})),
            _ => panic!("{path}"),
        },
        |_| credential(None, false),
    );
    assert_eq!(r.outcome(), &Outcome::PasskeyUnlock { unlocks: false });
}

#[test]
fn the_list_says_where_each_lives_and_what_it_does() {
    let mut core = core(Some(MK));
    let mut used = passkey(Some(&slot(&MK, &PRF)));
    used["lastUsedAt"] = json!("2026-12-22T11:00:00Z");
    let r = run(
        &mut core,
        json!({"feature":"account","event":"passkeys","now":1_797_940_800_000_i64}),
        move |_, _, _| (200, json!([used.clone(), passkey(None)])),
        |_| panic!("no ceremony"),
    );
    let json = serde_json::to_value(r.outcome()).unwrap();
    let rows = &json["rows"];
    assert_eq!(rows[0]["provider"], "Google Password Manager");
    assert_eq!(rows[0]["unlocks"], true);
    assert_eq!(rows[0]["used"], true);
    assert_eq!(rows[1]["unlocks"], false);
    assert_eq!(rows[1]["used"], false);
    assert_eq!(rows[1]["created"]["unit"], "day");
    assert_eq!(
        provider("EA9B8D66-4D01-1D21-3CE4-B6B48CB575D4"),
        Some("Google Password Manager")
    );
    assert_eq!(provider("00000000-0000-0000-0000-000000000000"), None);
}

#[test]
fn removing_one_already_gone_counts_as_removed() {
    for status in [204, 404] {
        let mut core = core(Some(MK));
        let r = run(
            &mut core,
            json!({"feature":"account","event":"removePasskey","now":1,"id":"a/b"}),
            |method, path, _| {
                assert_eq!((method, path), ("DELETE", "/passkeys/a%2Fb"));
                (status, Value::Null)
            },
            |_| panic!("no ceremony"),
        );
        assert_eq!(r.outcome(), &Outcome::PasskeyRemoved);
    }
}

// @feature:account.reauth
#[test]
fn reauthenticating_with_a_passkey() {
    let mut core = core(Some(MK));
    let r = run(
        &mut core,
        json!({"feature":"account","event":"reauthPasskey","now":1,"serverHost":"example.org"}),
        |_, path, _| match path {
            "/session/reauth/passkey/options" => (200, options()),
            _ => (204, Value::Null),
        },
        |_| credential(Some(&PRF), true),
    );
    assert_eq!(r.outcome(), &Outcome::Reauthed);
    assert_eq!(
        r.body("/session/reauth/passkey")["credential"]["clientExtensionResults"],
        json!({})
    );
    let r = run(
        &mut core,
        json!({"feature":"account","event":"reauthPasskey","now":1,"serverHost":"example.org"}),
        |_, _, _| (400, json!({"error": "no_passkey"})),
        |_| panic!("no ceremony"),
    );
    assert_eq!(r.outcome(), &Outcome::Failed(Failure::code("none")));
}

/// A reset link's check, for an account with data whose identity `mk` derives.
fn reset_check(mk: &[u8]) -> Value {
    json!({"keys": {"recovery": slot(&[5; 32], &[5; 32]), "rev": 4},
           "publicKey": derive_identity(mk).unwrap().public_key, "passkeys": 1, "twoStep": false})
}

// @feature:account.reset-recovery-key
#[test]
fn a_passkey_opens_a_resets_data_and_the_new_password_keeps_it() {
    let mut core = core(None);
    // The key blob the reset saved, as `GET /keys` then answers.
    let mut saved = Value::Null;
    let mut server = move |_: &str, path: &str, body: &Value| match path {
        "/auth/password/reset/check" => (200, reset_check(&MK)),
        "/auth/password/reset" => {
            saved = body["keys"].clone();
            (200, json!({"token": "tok2"}))
        }
        "/auth/password/params" => (404, Value::Null),
        "/keys" => (200, saved.clone()),
        "/me" => (200, json!({"id": "u1"})),
        other => sign_in_server(Some(slot(&MK, &PRF)))("POST", other, &Value::Null),
    };
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPasskey","now":1,"serverHost":"example.org","token":"t","email":"a@b"}),
        &mut server,
        |_| credential(Some(&PRF), true),
    );
    assert_eq!(r.outcome(), &Outcome::ResetPasskeyOpened);
    // The passkey's own session is ended: the reset signs in anew.
    assert!(r.called("/auth/logout"));
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPassword","now":1,"token":"t","email":"a@b",
               "password":"q".repeat(12),"passkey":true}),
        &mut server,
        |_| panic!("no ceremony"),
    );
    let sent = r.body("/auth/password/reset");
    assert_eq!(sent["passkey"], CRED);
    assert_eq!(sent["keys"]["rev"], 4);
    assert!(
        matches!(r.outcome(), Outcome::SignedIn { .. }),
        "{:?}",
        r.done
    );
    // The new login slot holds the same master key.
    let put = r
        .calls
        .iter()
        .rev()
        .find(|c| c.1 == "/auth/password/reset")
        .unwrap();
    assert!(put.2["keys"]["blob"]["passphrase"].is_object());
}

#[test]
fn another_accounts_passkey_does_not_open_a_reset() {
    let mut core = core(None);
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPasskey","now":1,"serverHost":"example.org","token":"t","email":"a@b"}),
        |_, path, _| match path {
            "/auth/password/reset/check" => (200, reset_check(&[8; 32])),
            other => sign_in_server(Some(slot(&MK, &PRF)))("POST", other, &Value::Null),
        },
        |_| credential(Some(&PRF), true),
    );
    assert_eq!(
        r.outcome(),
        &Outcome::Failed(Failure::code("wrong_passkey"))
    );
    // Without it, the new password can't keep the data.
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPassword","now":1,"token":"t","email":"a@b",
               "password":"q".repeat(12),"passkey":true}),
        |_, path, _| match path {
            "/auth/password/reset/check" => (200, reset_check(&[8; 32])),
            _ => panic!("{path}"),
        },
        |_| panic!("no ceremony"),
    );
    let Outcome::Failed(f) = r.outcome() else {
        panic!()
    };
    assert_eq!(f.code, "keys_required");
}

/// A core whose reset link's data a passkey opened, and that link's server (a reset itself is refused).
fn opened_reset() -> (Core, impl FnMut(&str, &str, &Value) -> (u16, Value)) {
    let mut core = core(None);
    let mut server = |_: &str, path: &str, _: &Value| match path {
        "/auth/password/reset/check" => (200, reset_check(&MK)),
        "/auth/password/reset" => (400, json!({"error": "invalid_code"})),
        "/auth/password/params" => (404, Value::Null),
        other => sign_in_server(Some(slot(&MK, &PRF)))("POST", other, &Value::Null),
    };
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPasskey","now":1,"serverHost":"example.org","token":"t","email":"a@b"}),
        &mut server,
        |_| credential(Some(&PRF), true),
    );
    assert_eq!(r.outcome(), &Outcome::ResetPasskeyOpened);
    (core, server)
}

/// What a reset with the passkey's master key says now.
fn reset_with_passkey(
    core: &mut Core,
    server: impl FnMut(&str, &str, &Value) -> (u16, Value),
) -> Outcome {
    let r = run(
        core,
        json!({"feature":"account","event":"resetPassword","now":1,"token":"t","email":"a@b",
               "password":"q".repeat(12),"passkey":true}),
        server,
        |_| panic!("no ceremony"),
    );
    r.outcome().clone()
}

fn failure_code(outcome: &Outcome) -> &str {
    let Outcome::Failed(f) = outcome else {
        panic!("{outcome:?}")
    };
    &f.code
}

// The master key a passkey opened is held only while the reset still goes that way.
// @feature:account.reset-recovery-key
#[test]
fn a_resets_passkey_key_goes_when_the_reset_goes_another_way() {
    // Kept while it's the way: a refused reset can be tried again.
    let (mut core, mut server) = opened_reset();
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "invalid_code"
    );
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "invalid_code"
    );

    // A step back.
    let (mut core, mut server) = opened_reset();
    let r = run(
        &mut core,
        json!({"feature":"account","event":"forgetResetPasskey","now":1}),
        |_, path, _| panic!("{path}"),
        |_| panic!("no ceremony"),
    );
    assert_eq!(r.outcome(), &Outcome::ResetPasskeyForgotten);
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "keys_required"
    );

    // Starting over, even when that reset is refused.
    let (mut core, mut server) = opened_reset();
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPassword","now":1,"token":"t","email":"a@b",
               "password":"q".repeat(12),"startOver":true}),
        &mut server,
        |_| panic!("no ceremony"),
    );
    assert_eq!(failure_code(r.outcome()), "invalid_code");
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "keys_required"
    );

    // The recovery key instead.
    let (mut core, mut server) = opened_reset();
    let r = run(
        &mut core,
        json!({"feature":"account","event":"resetPassword","now":1,"token":"t","email":"a@b",
               "password":"q".repeat(12),"recoveryKey":"not-a-key"}),
        &mut server,
        |_| panic!("no ceremony"),
    );
    assert!(matches!(r.outcome(), Outcome::Failed(_)), "{:?}", r.done);
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "keys_required"
    );

    // The link checked again.
    let (mut core, mut server) = opened_reset();
    run(
        &mut core,
        json!({"feature":"account","event":"checkReset","now":1,"token":"t","email":"a@b"}),
        &mut server,
        |_| panic!("no ceremony"),
    );
    assert_eq!(
        failure_code(&reset_with_passkey(&mut core, &mut server)),
        "keys_required"
    );
}

#[test]
fn ceremony_answers_keep_the_prf_output_out_of_debug() {
    let Answer::Passkey { response } = credential(Some(&PRF), true) else {
        panic!()
    };
    let debug = format!("{:?}", Answer::Passkey { response });
    assert!(!debug.contains(&to_base64_url(&PRF)));
}
