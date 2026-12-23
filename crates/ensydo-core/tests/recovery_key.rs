//! Unlocking with the recovery key at sign-in: the JSON the shell sends and reads. The flow
//! against the server is in ensydo-sync-e2e's `recovery_key.rs`.
#![cfg(feature = "screens")]

use ensydo_core::Event;
use ensydo_core::features::account::{
    AccountOp, Call, Event as AccountEvent, Outcome, RecoverReason,
};
use serde_json::json;

// @feature:account.unlock-recovery-key
#[test]
fn the_shell_sends_the_key_and_it_stays_out_of_debug_and_echoes() {
    let key = "k".repeat(32);
    let event: Event = serde_json::from_value(
        json!({"feature":"account","event":"unlockWithRecoveryKey","now":1,"recoveryKey":key}),
    )
    .unwrap();
    assert!(matches!(
        &event,
        Event::Account(AccountEvent::UnlockWithRecoveryKey { now: 1, recovery_key }) if *recovery_key.0 == key
    ));
    assert!(!format!("{event:?}").contains(&key));
    assert!(!serde_json::to_string(&event).unwrap().contains(&key));
    let drop: Event =
        serde_json::from_value(json!({"feature":"account","event":"dropSignIn","now":2})).unwrap();
    assert_eq!(drop, Event::Account(AccountEvent::DropSignIn { now: 2 }));
}

// @feature:account.unlock-recovery-key
#[test]
fn the_sign_in_says_why_the_key_is_needed() {
    for (reason, word) in [
        (RecoverReason::PasswordReset, "passwordReset"),
        (RecoverReason::Passphrase, "passphrase"),
    ] {
        let op = AccountOp::Done {
            call: Call::SignIn,
            result: Outcome::NeedsRecoveryKey { reason },
        };
        assert_eq!(
            serde_json::to_value(&op).unwrap(),
            json!({"op":"done","call":{"call":"signIn"},
                   "result":{"outcome":"needsRecoveryKey","reason":word}})
        );
    }
    assert_eq!(
        serde_json::to_value(Call::UnlockWithRecoveryKey).unwrap(),
        json!({"call":"unlockWithRecoveryKey"})
    );
}

/// The web's `parseLink` cases (apps/web/src/lib/device-link.test.ts), on an https App Link.
// @feature:account.unlock-other-device
#[test]
fn a_device_link_is_read_as_the_web_reads_it() {
    use ensydo_core::features::account::device_link::device_link;
    let id = "A".repeat(22);
    let key = format!("{}_", "b".repeat(42));
    let secret = format!("{}-", "c".repeat(21));
    let link = device_link(&format!("https://ensydo.example/link#{id}.{key}.{secret}")).unwrap();
    assert_eq!(
        (
            link.server.as_str(),
            link.id.as_str(),
            link.key_hash.as_str(),
            link.secret.as_deref()
        ),
        (
            "https://ensydo.example",
            id.as_str(),
            key.as_str(),
            Some(secret.as_str())
        )
    );
    let v2 = device_link(&format!("https://other.example:8443/link#{id}.{key}")).unwrap();
    assert_eq!(v2.server, "https://other.example:8443");
    assert_eq!(v2.secret, None);
    assert!(!format!("{link:?}").contains(&secret));
    for refused in [
        format!("https://ensydo.example/other#{id}.{key}"),
        format!("https://ensydo.example/link#{id}"),
        format!("https://ensydo.example/link#{}.{key}", "A".repeat(21)),
        format!("https://ensydo.example/link#{id}.{key}x"),
        format!("https://ensydo.example/link#{id}.{key}.{secret}x"),
        format!("https://ensydo.example/link#{id}.{key}."),
        format!("https://ensydo.example/link#{id}.{key}.{secret}.{secret}"),
        format!("http://ensydo.example/link#{id}.{key}"),
        format!("https://ensydo.example/link#{id}.{key}+"),
        "http://[nonsense".to_owned(),
    ] {
        assert_eq!(device_link(&refused), None, "{refused}");
    }
}

/// A code the unlocked phone scanned or had pasted: taken only for its own account's server.
// @feature:account.unlock-other-device
#[test]
fn a_scanned_code_is_taken_only_for_this_accounts_server() {
    use ensydo_core::features::account::device_link::{Scanned, scan};
    let id = "A".repeat(22);
    let key = "b".repeat(43);
    let secret = "c".repeat(22);
    let link = format!("https://tasks.example.org/link#{id}.{key}.{secret}");
    for home in [
        "https://tasks.example.org",
        "https://tasks.example.org/",
        "https://Tasks.Example.org:443",
        " https://tasks.example.org ",
    ] {
        let Scanned::Link(got) = scan(&format!("  {link}\n"), home) else {
            panic!("{home}");
        };
        assert_eq!(
            (got.id.as_str(), got.secret.as_deref()),
            (id.as_str(), Some(secret.as_str()))
        );
    }
    for home in [
        "https://app.ensydo.com",
        "https://tasks.example.org:8443",
        "http://tasks.example.org",
        "",
    ] {
        assert_eq!(
            scan(&link, home),
            Scanned::OtherServer {
                host: "tasks.example.org".into()
            },
            "{home}"
        );
    }
    assert_eq!(
        scan(
            &format!("https://nas.example:8443/link#{id}.{key}"),
            "https://app.ensydo.com"
        ),
        Scanned::OtherServer {
            host: "nas.example:8443".into()
        }
    );
    for other in [
        "",
        "hello",
        "https://tasks.example.org/join#token=abc",
        "WIFI:S:home;T:WPA;P:secret;;",
    ] {
        assert_eq!(
            scan(other, "https://tasks.example.org"),
            Scanned::NotALink,
            "{other}"
        );
    }
    // A name before `@` isn't the host: the link is the other host's.
    assert_eq!(
        scan(
            &format!("https://tasks.example.org@evil.example/link#{id}.{key}.{secret}"),
            "https://tasks.example.org"
        ),
        Scanned::OtherServer {
            host: "evil.example".into()
        }
    );
    // An international name, typed in Unicode at sign-in, is the link's punycode host.
    assert!(matches!(
        scan(
            &format!("https://xn--bcher-kva.example/link#{id}.{key}.{secret}"),
            "https://bücher.example"
        ),
        Scanned::Link(_)
    ));
    // A host in capitals is the same host.
    assert!(matches!(
        scan(
            &format!("https://TASKS.Example.ORG/link#{id}.{key}.{secret}"),
            "https://tasks.example.org"
        ),
        Scanned::Link(_)
    ));
    // A trailing dot is another name to the URL parser: refused, not guessed at.
    assert_eq!(
        scan(
            &format!("https://tasks.example.org./link#{id}.{key}.{secret}"),
            "https://tasks.example.org"
        ),
        Scanned::OtherServer {
            host: "tasks.example.org.".into()
        }
    );
    // Only https links are device links.
    assert_eq!(
        scan(
            &format!("http://tasks.example.org/link#{id}.{key}.{secret}"),
            "http://tasks.example.org"
        ),
        Scanned::NotALink
    );
    // The secret stays out of what a log could show.
    assert!(!format!("{:?}", scan(&link, "https://tasks.example.org")).contains(&secret));
}

/// `approveLink`'s own check: origins as the URL parser reads them, failing closed.
// @feature:account.unlock-other-device
#[test]
fn the_approval_checks_the_server_by_its_origin() {
    use ensydo_core::features::account::device_link::same_server;
    for (link, home) in [
        ("https://tasks.example.org", "https://tasks.example.org/"),
        ("https://TASKS.example.org", "https://tasks.example.org"),
        ("https://tasks.example.org", "https://tasks.example.org:443"),
        ("https://xn--bcher-kva.example", "https://bücher.example"),
    ] {
        assert!(same_server(link, home), "{link} {home}");
    }
    for (link, home) in [
        (
            "https://tasks.example.org@evil.example",
            "https://tasks.example.org",
        ),
        (
            "https://tasks.example.org:8443",
            "https://tasks.example.org",
        ),
        ("http://tasks.example.org", "https://tasks.example.org"),
        ("https://tasks.example.org.", "https://tasks.example.org"),
        ("https://tasks.example.org", ""),
        ("", ""),
        ("not a url", "not a url"),
        ("data:text/plain,x", "data:text/plain,x"),
    ] {
        assert!(!same_server(link, home), "{link} {home}");
    }
}
