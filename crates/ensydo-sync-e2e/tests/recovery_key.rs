//! Unlocking with the recovery key at sign-in (`account.unlock-recovery-key`): the password signs
//! in but doesn't open the data, because an admin set a new one or a separate passphrase from
//! before wraps the key; the recovery key opens it and the password unlocks from then on.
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
use ensydo_core::features::account::device_link::{DeviceLink, device_link};
use ensydo_core::features::account::{Event as AccountEvent, Outcome, RecoverReason, Sensitive};
use ensydo_kernel::keys::{
    derive_login_keys, login_slot_kdf, recovery_wrapping_key, seal, unwrap_recovery_slot,
    wrap_master_key, wrap_with_login_key,
};
use ensydo_kernel::legacy_labels::{OLD_AAD_RECOVERY, OLD_LABELS};
use ensydo_server::auth::new_token;
use ensydo_types::keys::{KeyBlob, RecoverySlot, UnlockSlot};
use serde_json::{Value, json};

const TASK: &str = "00000000-0000-4000-8000-000000000001";
/// Test passwords: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));
static OTHER: LazyLock<String> = LazyLock::new(|| format!("other-{}", new_token()));

fn email(name: &str) -> String {
    format!("{name}@example.test")
}

fn failed(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(f) => &f.code,
        other => panic!("not failed: {other:?}"),
    }
}

/// An account with a synced task; its email and recovery key.
fn account(server: &Server, clock: &Clock, name: &str) -> (Phone, String, String) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let Outcome::SignedIn { recovery_key, .. } = phone.sign_up(server, &email, &PW) else {
        panic!("not signed up");
    };
    let recovery = recovery_key.expect("a recovery key").expose().to_owned();
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(server), None);
    (phone, email, recovery)
}

fn stored(server: &Server, phone: &Phone) -> (KeyBlob, u64) {
    let (status, body) = server.json("GET", "/api/keys", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200, "{body}");
    (
        serde_json::from_value(body["blob"].clone()).unwrap(),
        body["rev"].as_u64().unwrap(),
    )
}

/// The blob's login slot replaced: with `passphrase`, a separate passphrase's slot (as single
/// sign-on's accounts had); else a login slot the password doesn't open (as after an admin set
/// a new password without moving the data).
fn lock_away(server: &Server, phone: &Phone, recovery: &str, passphrase: bool) -> KeyBlob {
    let (blob, rev) = stored(server, phone);
    let master = unwrap_recovery_slot(&blob.recovery, recovery).unwrap();
    let UnlockSlot::Login(login) = &blob.passphrase else {
        panic!("not a login slot");
    };
    let kdf = login_slot_kdf(login);
    let slot = if passphrase {
        UnlockSlot::Passphrase(wrap_master_key(&mut OsRandom, &master, &OTHER, kdf).unwrap())
    } else {
        UnlockSlot::Login(wrap_with_login_key(&mut OsRandom, &master, &[7; 32], &kdf).unwrap())
    };
    let locked = KeyBlob {
        passphrase: slot,
        ..blob
    };
    let (status, body) = server.json(
        "PUT",
        "/api/keys",
        phone.token.as_deref(),
        json!({ "blob": locked, "rev": rev }),
    );
    assert_eq!(status, 200, "{body}");
    locked
}

fn unlock(phone: &mut Phone, server: &Server, key: &str) -> Outcome {
    let now = phone.now();
    phone.account(
        server,
        AccountEvent::UnlockWithRecoveryKey {
            now,
            recovery_key: key.into(),
        },
    )
}

fn sessions(server: &Server, user_id: &str) -> i64 {
    server.count(&format!(
        "select count(*) from sessions where user_id = '{user_id}'"
    ))
}

fn recovers(reason: RecoverReason, name: &str) {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = account(&server, &clock, name);
    let locked = lock_away(
        &server,
        &first,
        &recovery,
        reason == RecoverReason::Passphrase,
    );

    let mut phone = Phone::new(&clock, "two");
    assert_eq!(
        phone.sign_in(&server, &email, &PW),
        Outcome::NeedsRecoveryKey { reason }
    );
    // Nothing for the shell to keep yet: no token, nothing unlocked.
    assert_eq!(phone.token, None);
    let mut wrong = recovery.clone().into_bytes();
    wrong[0] = if wrong[0] == b'0' { b'1' } else { b'0' };
    let wrong = String::from_utf8(wrong).unwrap();
    assert_eq!(
        failed(&unlock(&mut phone, &server, &wrong)),
        "wrong_recovery_key"
    );
    assert_eq!(
        failed(&unlock(&mut phone, &server, "abc")),
        "malformed_recovery_key"
    );
    // The wrong keys left the blob alone; the right one opens it.
    assert_eq!(stored(&server, &first).0, locked);
    let Outcome::SignedIn {
        user_id,
        recovery_key,
        ..
    } = unlock(&mut phone, &server, &recovery)
    else {
        panic!("not signed in");
    };
    assert_eq!(user_id, first.user_id);
    assert_eq!(recovery_key.as_ref().map(Sensitive::expose), None);
    assert!(phone.token.is_some());
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));

    // A login slot now, the recovery slot as it was; the next device needs the password alone.
    let (after, _) = stored(&server, &first);
    assert!(matches!(after.passphrase, UnlockSlot::Login(_)));
    assert_eq!(after.recovery, locked.recovery);
    let mut third = Phone::new(&clock, "three");
    assert!(matches!(
        third.sign_in(&server, &email, &PW),
        Outcome::SignedIn { .. }
    ));
    assert_eq!(third.open(&server), None);
    assert_eq!(third.sync(&server), None);
    assert_eq!(third.title(TASK), Some(json!("x")));
}

// @feature:account.unlock-recovery-key
#[test]
fn after_an_admin_set_the_password_the_recovery_key_unlocks() {
    recovers(RecoverReason::PasswordReset, "reset");
}

// @feature:account.unlock-recovery-key
#[test]
fn a_passphrase_from_before_gives_way_to_the_password() {
    recovers(RecoverReason::Passphrase, "passphrase");
}

/// Putting the recovery key aside ends the session the sign-in made.
#[test]
fn dropping_the_sign_in_ends_its_session() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = account(&server, &clock, "drop");
    lock_away(&server, &first, &recovery, false);
    let before = sessions(&server, &first.user_id);
    let mut phone = Phone::new(&clock, "two");
    assert!(matches!(
        phone.sign_in(&server, &email, &PW),
        Outcome::NeedsRecoveryKey { .. }
    ));
    assert_eq!(sessions(&server, &first.user_id), before + 1);
    let now = phone.now();
    assert_eq!(
        phone.account(&server, AccountEvent::DropSignIn { now }),
        Outcome::SignedOut
    );
    assert_eq!(sessions(&server, &first.user_id), before);
    // Nothing waits any more.
    assert_eq!(
        failed(&unlock(&mut phone, &server, &recovery)),
        "no_sign_in"
    );
}

fn ask_link(phone: &mut Phone, server: &Server) -> DeviceLink {
    let now = phone.now();
    let Outcome::LinkAsked { url } = phone.account(
        server,
        AccountEvent::AskLink {
            now,
            server: "https://ensydo.test/".to_owned(),
        },
    ) else {
        panic!("no link");
    };
    assert!(url.expose().starts_with("https://ensydo.test/link#"));
    device_link(url.expose()).expect("a device link")
}

fn check_link(phone: &mut Phone, server: &Server) -> Outcome {
    let now = phone.now();
    phone.account(server, AccountEvent::CheckLink { now })
}

fn approve(phone: &mut Phone, server: &Server, link: &DeviceLink, key_hash: &str) -> Outcome {
    approve_on(phone, server, link, key_hash, "https://ensydo.test")
}

fn approve_on(
    phone: &mut Phone,
    server: &Server,
    link: &DeviceLink,
    key_hash: &str,
    home: &str,
) -> Outcome {
    let now = phone.now();
    phone.account(
        server,
        AccountEvent::ApproveLink {
            now,
            server: link.server.clone(),
            home: home.to_owned(),
            id: link.id.clone(),
            key_hash: key_hash.to_owned(),
            secret: link.secret.as_deref().map(Into::into),
        },
    )
}

/// A sign-in waiting for its recovery key asks an unlocked device instead: the link (its QR code)
/// is approved there, and the master key arrives sealed to this device's key and the link's
/// secret; the password unlocks from then on.
// @feature:account.unlock-other-device
#[test]
fn another_device_unlocks_a_sign_in_waiting_for_its_recovery_key() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut first, email, recovery) = account(&server, &clock, "link");
    let locked = lock_away(&server, &first, &recovery, false);
    let mut phone = Phone::new(&clock, "two");
    assert!(matches!(
        phone.sign_in(&server, &email, &PW),
        Outcome::NeedsRecoveryKey { .. }
    ));
    let link = ask_link(&mut phone, &server);
    assert!(link.secret.is_some());
    assert_eq!(
        check_link(&mut phone, &server),
        Outcome::LinkWaiting { expired: false }
    );
    // A link whose key isn't the one the server has: the master key goes nowhere.
    let wrong_hash = "A".repeat(43);
    assert_eq!(
        approve(&mut first, &server, &link, &wrong_hash),
        Outcome::LinkApproved { approved: false }
    );
    assert_eq!(
        check_link(&mut phone, &server),
        Outcome::LinkWaiting { expired: false }
    );
    let key_hash = link.key_hash.clone();
    assert_eq!(
        approve(&mut first, &server, &link, &key_hash),
        Outcome::LinkApproved { approved: true }
    );
    // Answered once: a second approval finds it taken.
    assert_eq!(
        approve(&mut first, &server, &link, &key_hash),
        Outcome::LinkApproved { approved: false }
    );
    let Outcome::SignedIn { user_id, .. } = check_link(&mut phone, &server) else {
        panic!("not signed in");
    };
    assert_eq!(user_id, first.user_id);
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));
    // The password's login slot took the old one's place (`moveToLoginKey`).
    let (after, _) = stored(&server, &first);
    assert_ne!(after.passphrase, locked.passphrase);
    assert_eq!(after.recovery, locked.recovery);
    let mut third = Phone::new(&clock, "three");
    assert!(matches!(
        third.sign_in(&server, &email, &PW),
        Outcome::SignedIn { .. }
    ));
}

/// A link put aside is gone on the server too: approving it finds nothing, and the sign-in still
/// waits for its recovery key.
// @feature:account.unlock-other-device
#[test]
fn a_dropped_link_is_gone() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut first, email, recovery) = account(&server, &clock, "droplink");
    lock_away(&server, &first, &recovery, true);
    let mut phone = Phone::new(&clock, "two");
    phone.sign_in(&server, &email, &PW);
    let link = ask_link(&mut phone, &server);
    let now = phone.now();
    assert_eq!(
        phone.account(&server, AccountEvent::DropLink { now }),
        Outcome::LinkWaiting { expired: true }
    );
    let key_hash = link.key_hash.clone();
    assert_eq!(
        approve(&mut first, &server, &link, &key_hash),
        Outcome::LinkApproved { approved: false }
    );
    assert_eq!(
        check_link(&mut phone, &server),
        Outcome::LinkWaiting { expired: true }
    );
    assert!(matches!(
        unlock(&mut phone, &server, &recovery),
        Outcome::SignedIn { .. }
    ));
}

/// Approving needs the master key: a core that has none is `locked`.
// @feature:account.unlock-other-device
#[test]
fn approving_without_the_master_key_is_locked() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, _, _) = account(&server, &clock, "lockedlink");
    let mut phone = Phone::new(&clock, "same");
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    let link = DeviceLink {
        server: "https://ensydo.test".to_owned(),
        id: "A".repeat(22),
        key_hash: "A".repeat(43),
        secret: None,
    };
    assert_eq!(
        failed(&approve(&mut phone, &server, &link, &link.key_hash)),
        "locked"
    );
}

fn put_blob(server: &Server, phone: &Phone, blob: &KeyBlob, rev: u64) {
    let (status, body) = server.json(
        "PUT",
        "/api/keys",
        phone.token.as_deref(),
        json!({ "blob": blob, "rev": rev }),
    );
    assert_eq!(status, 200, "{body}");
}

/// Another device moved the login slot to stronger parameters after this sign-in asked for them
/// (the web's `strengthenLogin`): the password opens it with the slot's own (`openLoginSlot`), no
/// recovery key asked, and the strong slot stays as it is (no write-back under weaker ones).
// @feature:account.unlock-password
#[test]
fn a_login_slot_strengthened_elsewhere_opens_with_its_own_parameters() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = account(&server, &clock, "strong");
    let (blob, rev) = stored(&server, &first);
    let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
    let UnlockSlot::Login(login) = &blob.passphrase else {
        panic!("not a login slot");
    };
    let mut kdf = login_slot_kdf(login);
    kdf.opslimit += 1;
    let keys = derive_login_keys(&email, &PW, &kdf).unwrap();
    let strong = KeyBlob {
        passphrase: UnlockSlot::Login(
            wrap_with_login_key(&mut OsRandom, &master, keys.wrap_key.as_slice(), &kdf).unwrap(),
        ),
        ..blob
    };
    // Straight into the table: the server takes a login slot only under the account's login
    // parameters, which here still are the ones this sign-in will ask for (the race's other half).
    let _ = rev;
    let json = serde_json::to_string(&strong).unwrap().replace('\'', "''");
    server.exec(&format!(
        "update key_blobs set blob = '{json}'::jsonb, rev = rev + 1 where user_id = '{}'",
        first.user_id
    ));

    let mut phone = Phone::new(&clock, "two");
    assert!(matches!(
        phone.sign_in(&server, &email, &PW),
        Outcome::SignedIn { .. }
    ));
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));
    assert_eq!(stored(&server, &first).0, strong);
}

/// A recovery slot sealed with todo's labels (the app's former name) is sealed anew with Ensydo's
/// while the recovery key is at hand (the web's `relabel`), and still opens with it.
// @feature:account.unlock-recovery-key
#[test]
fn the_recovery_key_seals_an_old_recovery_slot_anew() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = account(&server, &clock, "relabel");
    lock_away(&server, &first, &recovery, false);
    let (blob, rev) = stored(&server, &first);
    let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
    // todo's labels: the same seal without `labels`, as an old slot reads.
    let old = old_recovery_slot(&master, &recovery);
    assert!(unwrap_recovery_slot(&old, &recovery).is_ok());
    put_blob(
        &server,
        &first,
        &KeyBlob {
            recovery: old.clone(),
            ..blob
        },
        rev,
    );

    let mut phone = Phone::new(&clock, "two");
    assert!(matches!(
        phone.sign_in(&server, &email, &PW),
        Outcome::NeedsRecoveryKey { .. }
    ));
    assert!(matches!(
        unlock(&mut phone, &server, &recovery),
        Outcome::SignedIn { .. }
    ));
    let (after, _) = stored(&server, &first);
    assert_ne!(after.recovery, old);
    assert!(after.recovery.labels.is_some());
    assert_eq!(
        *unwrap_recovery_slot(&after.recovery, &recovery).unwrap(),
        *master
    );
}

/// A recovery slot as todo sealed it: its labels, no `labels` field.
fn old_recovery_slot(master: &[u8], recovery: &str) -> RecoverySlot {
    let key = recovery_wrapping_key(recovery, OLD_LABELS.recovery_key).unwrap();
    let sealed = seal(&mut OsRandom, key.as_slice(), master, OLD_AAD_RECOVERY).unwrap();
    RecoverySlot {
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: None,
    }
}

/// A link on another server than the account's: refused before anything is fetched, and the
/// sign-in that showed it still waits.
// @feature:account.unlock-other-device
#[test]
fn a_link_on_another_server_is_refused() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut first, email, recovery) = account(&server, &clock, "otherserver");
    lock_away(&server, &first, &recovery, false);
    let mut phone = Phone::new(&clock, "two");
    phone.sign_in(&server, &email, &PW);
    let link = ask_link(&mut phone, &server);
    let key_hash = link.key_hash.clone();
    assert_eq!(
        failed(&approve_on(
            &mut first,
            &server,
            &link,
            &key_hash,
            "https://other.test"
        )),
        "other_server"
    );
    // The same origin with a trailing slash or capitals is the account's own.
    assert_eq!(
        approve_on(
            &mut first,
            &server,
            &link,
            &key_hash,
            "https://Ensydo.test/"
        ),
        Outcome::LinkApproved { approved: true }
    );
}

/// A login slot under weaker parameters than a login may have isn't tried with its own (the
/// floor, `acceptable_login_kdf`): the recovery key is asked instead.
// @feature:account.unlock-recovery-key
#[test]
fn a_login_slot_under_too_weak_parameters_isnt_tried() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = account(&server, &clock, "weak");
    let (blob, _) = stored(&server, &first);
    let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
    let UnlockSlot::Login(login) = &blob.passphrase else {
        panic!("not a login slot");
    };
    let mut kdf = login_slot_kdf(login);
    kdf.opslimit = 1;
    kdf.memlimit = 8 * 1024 * 1024;
    let keys = derive_login_keys(&email, &PW, &kdf).unwrap();
    let weak = KeyBlob {
        passphrase: UnlockSlot::Login(
            wrap_with_login_key(&mut OsRandom, &master, keys.wrap_key.as_slice(), &kdf).unwrap(),
        ),
        ..blob
    };
    let json = serde_json::to_string(&weak).unwrap().replace('\'', "''");
    server.exec(&format!(
        "update key_blobs set blob = '{json}'::jsonb, rev = rev + 1 where user_id = '{}'",
        first.user_id
    ));
    let mut phone = Phone::new(&clock, "two");
    assert_eq!(
        phone.sign_in(&server, &email, &PW),
        Outcome::NeedsRecoveryKey {
            reason: RecoverReason::PasswordReset
        }
    );
}
