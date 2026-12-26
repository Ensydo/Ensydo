//! "Continue with the browser" (`account.app-handoff`): the app signs in with the browser's
//! session, the master key sealed to its one-time key by the browser, against the real server.
//! The browser's half (the web's `app-handoff.ts`) is played here with the first device's session.
//! Needs `TEST_DATABASE_URL`; without it every test passes doing nothing.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::sync::LazyLock;

use common::{Clock, OsRandom, Phone, Server};
use ensydo_core::features::account::{Event as AccountEvent, Outcome};
use ensydo_kernel::keys::{derive_identity, unwrap_recovery_slot};
use ensydo_kernel::pq::{derive_kem_identity, seal_for_device};
use ensydo_server::auth::new_token;
use ensydo_types::keys::KeyBlob;
use ensydo_types::protocol::SYNC_PROTOCOL;
use serde_json::{Value, json};

const TASK: &str = "00000000-0000-4000-8000-000000000001";
/// Test passwords: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));

fn failed(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(f) => &f.code,
        other => panic!("not failed: {other:?}"),
    }
}

/// The browser: signed in and unlocked, with a synced task; its email and master key.
fn browser(server: &Server, clock: &Clock, name: &str) -> (Phone, String, Vec<u8>) {
    let email = format!("{name}@example.test");
    let mut phone = Phone::new(clock, name);
    let Outcome::SignedIn { recovery_key, .. } = phone.sign_up(server, &email, &PW) else {
        panic!("not signed up");
    };
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(server), None);
    let (status, body) = server.json("GET", "/api/keys", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200, "{body}");
    let blob: KeyBlob = serde_json::from_value(body["blob"].clone()).unwrap();
    let recovery = recovery_key.expect("a recovery key");
    let master = unwrap_recovery_slot(&blob.recovery, recovery.expose()).unwrap();
    (phone, email, master.to_vec())
}

/// The app's "Continue with the browser": the page it opens, as (challenge, state, key).
fn start(app: &mut Phone, server: &Server) -> (String, String, String) {
    let (c, s, k, to) = start_as(app, server, "com.ensydo.nativeapp");
    // The native app comes back by its scheme (see `login_done`).
    assert_eq!(to.as_deref(), Some("native"));
    (c, s, k)
}

/// [`start`] for the app installed as `package`: (challenge, state, key, the page's `t`).
fn start_as(
    app: &mut Phone,
    server: &Server,
    package: &str,
) -> (String, String, String, Option<String>) {
    let now = app.now();
    let Outcome::HandoffAsked { url } = app.account(
        server,
        AccountEvent::StartHandoff {
            now,
            server: "https://ensydo.test/".to_owned(),
            package: package.to_owned(),
        },
    ) else {
        panic!("not asked");
    };
    let (page, hash) = url.expose().split_once('#').unwrap();
    assert_eq!(page, "https://ensydo.test/app-signin");
    // base64url values: nothing in them is encoded.
    let get = |k: &str| {
        hash.split('&')
            .find_map(|p| p.strip_prefix(&format!("{k}=")))
            .map(str::to_owned)
    };
    (
        get("c").unwrap(),
        get("s").unwrap(),
        get("k").unwrap(),
        get("t"),
    )
}

/// The browser's yes (`handOff`, passing on the page's `t=native`): the redirect back into the
/// app as Android delivers it, and the link's id.
fn hand_off(server: &Server, browser: &Phone, challenge: &str, state: &str) -> (String, String) {
    let (redirect, link) = hand_off_to(server, browser, challenge, state, Some("native"));
    (delivered(&redirect), link)
}

/// What Android hands the native app for the server's intent: the scheme's URL. The intent is
/// bound to the native app's package, never a bare `com.ensydo.app://` any app could take.
fn delivered(intent: &str) -> String {
    assert!(!intent.starts_with("com.ensydo.app:"), "{intent}");
    let (query, extras) = intent
        .strip_prefix("intent://auth?")
        .and_then(|rest| rest.split_once("#Intent;"))
        .unwrap_or_else(|| panic!("not an intent: {intent}"));
    let extras: Vec<&str> = extras.split(';').collect();
    assert!(extras.contains(&"scheme=com.ensydo.app"), "{intent}");
    assert!(extras.contains(&"package=com.ensydo.nativeapp"), "{intent}");
    assert_eq!(extras.last(), Some(&"end"), "{intent}");
    // Where the browser can't open the app: this server's page, with the same answer.
    let page = url_encode(&format!("/api/auth/app-native?{query}"));
    let fallback = extras
        .iter()
        .find_map(|e| e.strip_prefix("S.browser_fallback_url="));
    assert!(fallback.is_some_and(|f| f.ends_with(&page)), "{intent}");
    format!("com.ensydo.app://auth?{query}")
}

fn hand_off_to(
    server: &Server,
    browser: &Phone,
    challenge: &str,
    state: &str,
    to: Option<&str>,
) -> (String, String) {
    let mut ask = json!({ "challenge": challenge, "state": state });
    if let Some(to) = to {
        ask["to"] = json!(to);
    }
    let (status, body) = server.json(
        "POST",
        "/api/auth/app-handoff",
        browser.token.as_deref(),
        ask,
    );
    assert_eq!(status, 200, "{body}");
    (
        body["redirect"].as_str().unwrap().to_owned(),
        body["link"].as_str().unwrap().to_owned(),
    )
}

/// The browser seals its master key to the app's key for the link (`approveLink`).
fn seal(server: &Server, browser: &Phone, master: &[u8], link: &str, key: &str) {
    let sealed = seal_for_device(&mut OsRandom, master, link, key, None, None).unwrap();
    let (status, body) = server.json(
        "PUT",
        &format!("/api/links/{link}"),
        browser.token.as_deref(),
        json!({ "sealed": sealed }),
    );
    assert!((200..300).contains(&status), "{status} {body}");
}

fn finish(app: &mut Phone, server: &Server, redirect: &str) -> Outcome {
    let now = app.now();
    app.account(
        server,
        AccountEvent::FinishHandoff {
            now,
            url: redirect.into(),
        },
    )
}

fn sessions(server: &Server, user_id: &str) -> i64 {
    server.count(&format!(
        "select count(*) from sessions where user_id = '{user_id}'"
    ))
}

/// Signed in and unlocked from the browser, without typing anything: the app's own session, the
/// data synced down. Another sign-in's redirect leaves it waiting; the redirect is used once. The
/// account never shared, so the server knows no identity to check the key against: it's taken.
// @feature:account.app-handoff
#[test]
fn the_app_signs_in_with_the_browser_s_session_unlocked() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (web, email, master) = browser(&server, &clock, "handoff");
    let mut app = Phone::new(&clock, "handoff-app");
    let (challenge, state, key) = start(&mut app, &server);
    let (redirect, link) = hand_off(&server, &web, &challenge, &state);
    seal(&server, &web, &master, &link, &key);

    // A redirect for another sign-in (another state): not this one's, which keeps waiting.
    let other = redirect.replace(&format!("state={state}"), "state=AAAAAAAAAAAAAAAAAAAAAA");
    assert_eq!(failed(&finish(&mut app, &server, &other)), "other_login");

    let (user_id, token, named) = match finish(&mut app, &server, &redirect) {
        Outcome::HandedOver {
            user_id,
            token,
            email,
        } => (user_id, token, email),
        other => panic!("not handed over: {other:?}"),
    };
    assert_eq!(user_id, web.user_id);
    assert_eq!(named, email);
    assert_ne!(Some(token.expose()), web.token.as_deref());
    app.token = Some(token.expose().to_owned());
    app.user_id = user_id;
    assert_eq!(app.open(&server), None);
    assert_eq!(app.sync(&server), None);
    assert_eq!(app.title(TASK), Some(json!("x")));
    // Used up: the same redirect again finds no sign-in waiting.
    assert_eq!(failed(&finish(&mut app, &server, &redirect)), "no_sign_in");
}

/// The browser couldn't seal the key: the app has no locked state to wait in, so the session the
/// browser made for it ends again and the sign-in says why.
// @feature:account.app-handoff
#[test]
fn without_the_key_the_app_s_new_session_ends() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (web, _, _) = browser(&server, &clock, "handoff-nokey");
    let before = sessions(&server, &web.user_id);
    let mut app = Phone::new(&clock, "handoff-nokey-app");
    let (challenge, state, _) = start(&mut app, &server);
    let (redirect, _) = hand_off(&server, &web, &challenge, &state);
    assert_eq!(sessions(&server, &web.user_id), before + 1);
    assert_eq!(
        failed(&finish(&mut app, &server, &redirect)),
        "handoff_no_key"
    );
    assert_eq!(sessions(&server, &web.user_id), before);
}

/// The account's sharing key is known: a key the browser sealed that isn't this account's (its
/// identity differs) isn't taken, and the session ends as without one.
// @feature:account.app-handoff
#[test]
fn another_account_s_key_is_refused() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (web, _, master) = browser(&server, &clock, "handoff-wrong");
    let (status, body) = server.json(
        "PUT",
        "/api/identity",
        web.token.as_deref(),
        json!({
            "publicKey": derive_identity(&master).unwrap().public_key,
            "kemPublicKey": derive_kem_identity(&master).unwrap().public_key,
            "protocol": SYNC_PROTOCOL,
        }),
    );
    assert!((200..300).contains(&status), "{status} {body}");
    let before = sessions(&server, &web.user_id);
    let mut app = Phone::new(&clock, "handoff-wrong-app");
    let (challenge, state, key) = start(&mut app, &server);
    let (redirect, link) = hand_off(&server, &web, &challenge, &state);
    seal(&server, &web, &[9; 32], &link, &key);
    assert_eq!(
        failed(&finish(&mut app, &server, &redirect)),
        "handoff_no_key"
    );
    assert_eq!(sessions(&server, &web.user_id), before);
}

/// A code traded without this sign-in's secret is refused: a second app that asked for the same
/// page can't use the redirect, and the code is gone for the first too.
// @feature:account.app-handoff
#[test]
fn the_code_needs_the_app_s_own_secret() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (web, _, _) = browser(&server, &clock, "handoff-secret");
    let mut app = Phone::new(&clock, "handoff-secret-app");
    let mut thief = Phone::new(&clock, "handoff-secret-thief");
    let (challenge, state, _) = start(&mut app, &server);
    // Another app with a pending sign-in of its own, handed this sign-in's redirect under its
    // state: its secret doesn't hash to the challenge.
    let (_, theirs, _) = start(&mut thief, &server);
    let (redirect, _) = hand_off(&server, &web, &challenge, &state);
    let stolen = redirect.replace(&format!("state={state}"), &format!("state={theirs}"));
    assert_eq!(failed(&finish(&mut thief, &server, &stolen)), "expired");
    assert_eq!(failed(&finish(&mut app, &server, &redirect)), "expired");
}

/// A redirect without a code is a failed sign-in, whatever word it carries.
// @feature:account.app-handoff
#[test]
fn a_redirect_without_a_code_fails() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut app = Phone::new(&clock, "handoff-error-app");
    let (_, state, _) = start(&mut app, &server);
    let back = format!("com.ensydo.app://auth?login_error=denied&state={state}");
    assert_eq!(failed(&finish(&mut app, &server, &back)), "failed");
}

/// On a server with App Link login (app.ensydo.com) nothing asks for an answer bound to a package
/// name only (`t=native`, the native app before it was com.ensydo.app): any app may be installed
/// under that name. An App Link redirect counts only on the server the sign-in went to, at its
/// callback path.
// @feature:account.app-handoff
#[test]
fn with_app_link_login_a_sign_in_comes_back_only_by_the_app_link() {
    let Some(server) = Server::start_with(&[("ENSYDO_ANDROID_APP_LINK_LOGIN", "true")]) else {
        return;
    };
    let clock = Clock::new();
    let (web, _, master) = browser(&server, &clock, "handoff-applink");
    let (status, body) = server.json(
        "POST",
        "/api/auth/app-handoff",
        web.token.as_deref(),
        json!({ "challenge": "A".repeat(43), "state": "B".repeat(22), "to": "native" }),
    );
    assert_eq!(status, 400, "{body}");
    assert!(body.get("redirect").is_none(), "{body}");

    let mut app = Phone::new(&clock, "handoff-applink-app");
    let (challenge, state, key, to) = start_as(&mut app, &server, "com.ensydo.app");
    let (redirect, link) = hand_off_to(&server, &web, &challenge, &state, to.as_deref());
    seal(&server, &web, &master, &link, &key);
    let query = redirect
        .split_once("/api/auth/app-callback?")
        .expect(&redirect)
        .1;
    // The same answer on another host, or another path, isn't this sign-in's.
    for foreign in [
        format!("https://evil.test/api/auth/app-callback?{query}"),
        format!("https://ensydo.test/api/auth/app-done?{query}"),
    ] {
        assert_eq!(failed(&finish(&mut app, &server, &foreign)), "other_login");
    }
    let own = format!("https://ensydo.test/api/auth/app-callback?{query}");
    assert!(matches!(
        finish(&mut app, &server, &own),
        Outcome::HandedOver { .. }
    ));
}

/// Installed as com.ensydo.app (the switch, RnuUe3AC), the native app comes back as the Capacitor
/// app does: by the App Link where the server has it verified, by the scheme elsewhere. An intent
/// for the native app's own ID would reach no app.
// @feature:account.app-handoff
#[test]
fn as_the_capacitor_app_s_successor_it_comes_back_the_capacitor_app_s_way() {
    for (link_login, way) in [
        ("true", "/api/auth/app-callback?"),
        ("false", "com.ensydo.app://auth?"),
    ] {
        let Some(server) = Server::start_with(&[("ENSYDO_ANDROID_APP_LINK_LOGIN", link_login)])
        else {
            return;
        };
        let clock = Clock::new();
        let (web, _, master) = browser(&server, &clock, "handoff-successor");
        let mut app = Phone::new(&clock, "handoff-successor-app");
        let (challenge, state, key, to) = start_as(&mut app, &server, "com.ensydo.app");
        assert_eq!(to, None);
        let (redirect, link) = hand_off_to(&server, &web, &challenge, &state, to.as_deref());
        let (_, query) = redirect.split_once(way).expect(&redirect);
        seal(&server, &web, &master, &link, &key);
        // The test server's own address isn't the one the sign-in named: its App Link is.
        let back = if link_login == "true" {
            format!("https://ensydo.test{way}{query}")
        } else {
            redirect.clone()
        };
        assert!(matches!(
            finish(&mut app, &server, &back),
            Outcome::HandedOver { .. }
        ));
    }
}

/// The App Link's page, shown when Android didn't open an app, hands the whole answer on: the
/// device link with the code, so the key comes along.
// @feature:account.app-handoff
#[test]
fn the_callback_page_passes_the_link_on() {
    let Some(server) = Server::start() else {
        return;
    };
    let (status, body) = server
        .send(
            "GET",
            "/api/auth/app-callback?code=c1&link=L1&state=s1",
            &[],
            Vec::new(),
        )
        .unwrap();
    assert_eq!(status, 200);
    let page = String::from_utf8(body).unwrap();
    assert!(page.contains("code=c1&amp;link=L1&amp;state=s1"), "{page}");
}

/// The native app's page, for when the browser didn't open the app, hands the whole answer on to
/// the native app's package only.
// @feature:account.app-handoff
#[test]
fn the_native_page_passes_the_answer_to_the_native_app_only() {
    let Some(server) = Server::start() else {
        return;
    };
    let (status, body) = server
        .send(
            "GET",
            "/api/auth/app-native?code=c1&link=L1&state=s1",
            &[],
            Vec::new(),
        )
        .unwrap();
    assert_eq!(status, 200);
    let page = String::from_utf8(body).unwrap();
    assert!(
        page.contains(
            "intent://auth?code=c1&amp;link=L1&amp;state=s1#Intent;scheme=com.ensydo.app;package=com.ensydo.nativeapp;end"
        ),
        "{page}"
    );
    assert!(!page.contains("\"com.ensydo.app:"), "{page}");
}

/// `application/x-www-form-urlencoded`, as the intent's extras carry a URL.
fn url_encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'*' => {
                (b as char).to_string()
            }
            b' ' => "+".to_owned(),
            b => format!("%{b:02X}"),
        })
        .collect()
}
