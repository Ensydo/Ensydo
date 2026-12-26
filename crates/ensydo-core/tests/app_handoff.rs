//! "Continue with the browser": the JSON the shell sends and reads, and which links are the
//! redirect back. The flow against the server is in ensydo-sync-e2e's `app_handoff.rs`.
#![cfg(feature = "screens")]

use ensydo_core::Event;
use ensydo_core::features::account::handoff::login_redirect;
use ensydo_core::features::account::{AccountOp, Call, Event as AccountEvent, Outcome};
use serde_json::json;

// @feature:account.app-handoff
#[test]
fn the_redirect_stays_out_of_debug_and_the_shell_reads_the_outcomes() {
    let url = "com.ensydo.app://auth?code=secret-code&link=l&state=s";
    let event: Event = serde_json::from_value(
        json!({"feature":"account","event":"finishHandoff","now":1,"url":url}),
    )
    .unwrap();
    assert!(matches!(
        &event,
        Event::Account(AccountEvent::FinishHandoff { now: 1, url: u }) if u.expose() == url
    ));
    assert!(!format!("{event:?}").contains("secret-code"));
    let start: Event = serde_json::from_value(
        json!({"feature":"account","event":"startHandoff","now":2,"server":"https://ensydo.example",
               "package":"com.ensydo.nativeapp"}),
    )
    .unwrap();
    assert_eq!(
        start,
        Event::Account(AccountEvent::StartHandoff {
            now: 2,
            server: "https://ensydo.example".to_owned(),
            package: "com.ensydo.nativeapp".to_owned(),
        })
    );
    let asked = AccountOp::Done {
        call: Call::StartHandoff,
        result: Outcome::HandoffAsked {
            url: "https://ensydo.example/app-signin#c=a".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(&asked).unwrap(),
        json!({"op":"done","call":{"call":"startHandoff"},
               "result":{"outcome":"handoffAsked","url":"https://ensydo.example/app-signin#c=a"}})
    );
    let over = Outcome::HandedOver {
        user_id: "u".to_owned(),
        token: "secret-token".into(),
        email: "e@example.test".to_owned(),
    };
    assert_eq!(
        serde_json::to_value(&over).unwrap(),
        json!({"outcome":"handedOver","userId":"u","token":"secret-token","email":"e@example.test"})
    );
    assert!(!format!("{over:?}").contains("secret-token"));
}

/// The web's `isLoginRedirect` (apps/web/src/lib/native/login.ts), the desktop's loopback aside.
// @feature:account.app-handoff
#[test]
fn the_redirect_back_is_told_from_other_links() {
    for back in [
        "com.ensydo.app://auth?code=c&state=s",
        "com.ensydo.app://auth?login_error=denied&state=s",
        "https://app.ensydo.com/api/auth/app-callback?code=c&state=s",
        "https://ensydo.example:8443/api/auth/app-callback?code=c",
    ] {
        assert!(login_redirect(back), "{back}");
    }
    for other in [
        "com.ensydo.app://join?server=https://x&token=t",
        "com.ensydo.app://auth:80?code=c",
        "other.app://auth?code=c",
        "http://app.ensydo.com/api/auth/app-callback?code=c",
        "https://app.ensydo.com/api/auth/app-done?code=c",
        "http://127.0.0.1:4321/auth?code=c",
        "https://app.ensydo.com/link#a.b.c",
        "not a url",
    ] {
        assert!(!login_redirect(other), "{other}");
    }
}
