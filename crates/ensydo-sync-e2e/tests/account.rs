//! The account flows of the core (sign-up, sign-in, unlock, sign-out, …) against the real server.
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
use ensydo_core::Event;
use ensydo_core::features::account::{
    EmailCodePurpose, Event as AccountEvent, Handover, Outcome, ResetStep, Sensitive, safety_code,
};
use ensydo_core::features::lists;
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_kernel::keys::{LOGIN_KDF, seal, unwrap_recovery_slot};
use ensydo_kernel::legacy_labels::{OLD_AAD_LOGIN, derive_old_login_keys};
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_server::auth::new_token;
use ensydo_types::keys::{KeyBlob, LoginSlot, UnlockSlot};
use ensydo_types::protocol::MAX_PAYLOAD_BYTES;
use serde_json::{Value, json};
use zeroize::Zeroizing;

fn signed_in(outcome: &Outcome) -> (&str, Option<&str>) {
    match outcome {
        Outcome::SignedIn {
            user_id,
            recovery_key,
            ..
        } => (user_id, recovery_key.as_ref().map(Sensitive::expose)),
        _ => panic!("not signed in"),
    }
}

fn failed(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(f) => &f.code,
        _ => panic!("not failed"),
    }
}

/// A reset's failure: its code and the step it goes back to.
fn reset_failed(outcome: &Outcome) -> (&str, Option<ResetStep>) {
    match outcome {
        Outcome::Failed(f) => (&f.code, f.step),
        _ => panic!("not failed"),
    }
}

const TASK: &str = "00000000-0000-4000-8000-000000000001";
/// Test passwords: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));
static NEW_PW: LazyLock<String> = LazyLock::new(|| format!("new-{}", new_token()));
static WRONG_PW: LazyLock<String> = LazyLock::new(|| format!("wrong-{}", new_token()));

fn email(name: &str) -> String {
    format!("{name}@example.test")
}

/// A phone that signed up, opened and wrote a task (synced when `push`).
fn signed_up(server: &Server, clock: &Clock, name: &str, push: bool) -> (Phone, String) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email, &PW);
    assert!(signed_in(&out).1.is_some(), "no recovery key");
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    if push {
        assert_eq!(phone.sync(server), None);
    }
    (phone, email)
}

#[test]
fn sign_up_opens_and_syncs() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = email("ana");
    let mut phone = Phone::new(&clock, "phone");
    let out = phone.sign_up(&server, &email, &PW);
    let (user_id, recovery) = signed_in(&out);
    assert!(recovery.is_some_and(|k| !k.is_empty()));
    let (status, me) = server.json("GET", "/api/me", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200);
    assert_eq!(me["id"], user_id);
    assert_eq!(phone.open(&server), None);
    assert_eq!(
        phone.write(&server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.store.dirty().unwrap().len(), 0);
    assert!(phone.warnings.is_empty(), "{:?}", phone.warnings);
}

#[test]
fn second_phone_signs_in_and_gets_the_task() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email) = signed_up(&server, &clock, "one", true);
    let mut second = Phone::new(&clock, "two");
    let wrong = second.sign_in(&server, &email, &WRONG_PW);
    assert_eq!(failed(&wrong), "invalid_credentials");
    let out = second.sign_in(&server, &email, &PW);
    let (user_id, recovery) = signed_in(&out);
    assert_eq!(recovery, None);
    assert_eq!(user_id, first.user_id);
    assert_eq!(second.open(&server), None);
    assert_eq!(second.sync(&server), None);
    assert_eq!(second.title(TASK), Some(json!("x")));
    assert!(
        second
            .store
            .all()
            .unwrap()
            .iter()
            .all(|r| r.payload.is_some())
    );
}

#[test]
fn unlock_uses_the_device_copy_offline() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", true);
    phone.reboot();
    phone.offline = true;
    let now = phone.now();
    let user_id = phone.user_id.clone();
    let out = phone.account(&server, AccountEvent::Unlock { now, user_id });
    assert_eq!(out, Outcome::Unlocked { unlocked: true });
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));

    // A store that never signed in stays locked (and fails closed offline).
    let mut blank = Phone::new(&clock, "blank");
    blank.offline = true;
    let now = blank.now();
    let out = blank.account(
        &server,
        AccountEvent::Unlock {
            now,
            user_id: phone.user_id.clone(),
        },
    );
    assert_eq!(out, Outcome::Unlocked { unlocked: false });
}

#[test]
fn change_password() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(out, Outcome::PasswordChanged);
    let mut other = Phone::new(&clock, "two");
    assert_eq!(
        failed(&other.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
    let out = other.sign_in(&server, &email, &NEW_PW);
    signed_in(&out);
    assert_eq!(other.open(&server), None);
    assert_eq!(other.sync(&server), None);
    assert_eq!(other.title(TASK), Some(json!("x")));
}

fn change_email(
    phone: &mut Phone,
    server: &Server,
    from: &str,
    to: &str,
    password: &str,
    code: Option<&str>,
) -> Outcome {
    let now = phone.now();
    let event = AccountEvent::ChangeEmail {
        now,
        email: from.to_owned(),
        to: to.to_owned(),
        password: password.into(),
        code: code.map(Into::into),
        locale: Some("en".to_owned()),
    };
    phone.account(server, event)
}

/// pVLrTpsi: the password is checked before a code goes out; with the code the account moves, its
/// data still opens with the same password, and the old address signs in no more.
#[test]
fn change_the_email() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, from) = signed_up(&server, &clock, "one", true);
    let (_, taken) = signed_up(&server, &clock, "neighbour", false);
    let mut stays = Phone::new(&clock, "stays");
    signed_in(&stays.sign_in(&server, &from, &PW));
    let to = email("moved");
    let typed = format!(" {} ", to.to_uppercase());

    let out = change_email(&mut phone, &server, &from, &to, &WRONG_PW, None);
    assert_eq!(failed(&out), "invalid_credentials");
    let out = change_email(&mut phone, &server, &from, &from, &PW, None);
    assert_eq!(failed(&out), "same_email");
    let out = change_email(&mut phone, &server, &from, &taken, &PW, None);
    assert_eq!(failed(&out), "email_taken");
    let out = change_email(&mut phone, &server, &from, &typed, &PW, None);
    assert_eq!(out, Outcome::CodeSent { sent: true });

    let right = server.change_code(&to, &phone.user_id);
    let wrong = if right == "000000" {
        "111111"
    } else {
        "000000"
    };
    let out = change_email(&mut phone, &server, &from, &to, &PW, Some(wrong));
    assert_eq!(failed(&out), "wrong_code");
    // Nothing moved yet.
    signed_in(&Phone::new(&clock, "before").sign_in(&server, &from, &PW));
    let out = change_email(&mut phone, &server, &from, &typed, &PW, Some(&right));
    assert_eq!(out, Outcome::EmailChanged { email: to.clone() });

    // This device stays signed in, and hears the address the server has.
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::EmailStatus { now });
    let email = Some(to.clone());
    assert_eq!(
        out,
        Outcome::EmailStatus {
            verified: true,
            email
        }
    );
    assert_eq!(phone.sync(&server), None);

    // Another device stays signed in too, and hears the new address.
    let now = stays.now();
    let out = stays.account(&server, AccountEvent::EmailStatus { now });
    assert_eq!(
        out,
        Outcome::EmailStatus {
            verified: true,
            email: Some(to.clone())
        }
    );

    let mut other = Phone::new(&clock, "two");
    let out = other.sign_in(&server, &from, &PW);
    assert_eq!(failed(&out), "invalid_credentials");
    let out = other.sign_in(&server, &to, &PW);
    assert_eq!(signed_in(&out).0, phone.user_id);
    assert_eq!(other.open(&server), None);
    assert_eq!(other.sync(&server), None);
    assert_eq!(other.title(TASK), Some(json!("x")));
}

/// A server without mail can prove no address: with the right password the account moves at once.
#[test]
fn change_the_email_on_a_server_without_mail() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, from) = signed_up(&server, &clock, "one", true);
    server.down();
    server.mail = false;
    server.up();
    let to = email("moved");
    let out = change_email(&mut phone, &server, &from, &to, &WRONG_PW, None);
    assert_eq!(failed(&out), "invalid_credentials");
    let out = change_email(&mut phone, &server, &from, &to, &PW, None);
    assert_eq!(out, Outcome::EmailChanged { email: to.clone() });
    let mut other = Phone::new(&clock, "two");
    signed_in(&other.sign_in(&server, &to, &PW));
    assert_eq!(other.open(&server), None);
}

/// Without the master key the login slot can't follow: refused, and the old address still opens
/// the account.
#[test]
fn change_the_email_without_the_master_key_is_locked() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, from) = signed_up(&server, &clock, "one", true);
    let mut phone = Phone::new(&clock, "same");
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    let to = email("moved");
    let code = server.change_code(&to, &phone.user_id);
    let out = change_email(&mut phone, &server, &from, &to, &PW, Some(&code));
    assert_eq!(failed(&out), "locked");
    signed_in(&Phone::new(&clock, "two").sign_in(&server, &from, &PW));
}

#[test]
fn sessions_and_revoking_the_others() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let mut other = Phone::new(&clock, "two");
    signed_in(&other.sign_in(&server, &email, &PW));
    let now = phone.now();
    let Outcome::Sessions { sessions, devices } =
        phone.account(&server, AccountEvent::Sessions { now })
    else {
        panic!("not sessions")
    };
    assert!(sessions.len() >= 2);
    assert_eq!(sessions.iter().filter(|s| s.current).count(), 1);
    // Settings › Devices: this device marked, the other one to log out.
    assert_eq!(devices.rows.iter().filter(|r| r.current).count(), 1);
    assert!(devices.others >= 1);
    let now = phone.now();
    let Outcome::Revoked { ended } =
        phone.account(&server, AccountEvent::RevokeOtherSessions { now })
    else {
        panic!("not revoked")
    };
    assert!(ended >= 1);
    let now = phone.now();
    let Outcome::Sessions { sessions, devices } =
        phone.account(&server, AccountEvent::Sessions { now })
    else {
        panic!("not sessions")
    };
    assert_eq!(sessions.len(), 1);
    assert_eq!(devices.others, 0);
    // The privacy note's facts about the server.
    let now = phone.now();
    let Outcome::Instance { info } = phone.account(&server, AccountEvent::Instance { now }) else {
        panic!("not instance")
    };
    assert!(["none", "off", "on"].contains(&info.telemetry.as_str()));
    assert!(sessions[0].current);
}

#[test]
fn sign_up_asks_the_server_first() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut phone = Phone::new(&clock, "new");
    // What the server offers: open sign-up here, and a reset by mail (it has SMTP).
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::Methods { now });
    assert!(
        matches!(
            out,
            Outcome::Methods {
                signup: true,
                invite_only: false,
                reset: true,
                ..
            }
        ),
        "{out:?}"
    );
    // The code for an address: this server mails (reset above), so it says sent; the mail goes
    // after the answer, which is the same for an address with an account.
    let now = phone.now();
    let event = AccountEvent::SignUpCode {
        now,
        email: email("new"),
        locale: Some("en".to_owned()),
        invite: None,
    };
    let out = phone.account(&server, event);
    assert_eq!(out, Outcome::CodeSent { sent: true });
    // An invitation whose link doesn't work, well-formed or mangled: none.
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::Invitation {
            now,
            token: "A".repeat(43).into(),
        },
    );
    assert_eq!(out, Outcome::Invitation { invitation: None });
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::Invitation {
            now,
            token: "not-a-token".into(),
        },
    );
    assert_eq!(out, Outcome::Invitation { invitation: None });
}

/// a1jkqT0O: reminder emails through the core, against the server's rules (only to a confirmed
/// address), and `/me` says what's set.
#[test]
fn reminder_emails_on_and_off() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = email("reminder-emails");
    let mut phone = Phone::new(&clock, "reminder-emails");
    let _ = signed_in(&phone.sign_up(&server, &email, &PW));
    assert_eq!(phone.open(&server), None);
    let status = |phone: &mut Phone| {
        let now = phone.now();
        phone.account(&server, AccountEvent::ReminderEmails { now })
    };
    assert_eq!(
        status(&mut phone),
        Outcome::ReminderEmails {
            available: true,
            on: false,
            verified: true,
            email: Some(email.clone()),
        }
    );
    let set = |phone: &mut Phone, on: bool| {
        let now = phone.now();
        let locale = "de".to_owned();
        phone.account(&server, AccountEvent::SetReminderEmails { now, on, locale })
    };
    assert_eq!(
        set(&mut phone, true),
        Outcome::ReminderEmailsSet { on: true }
    );
    assert!(matches!(
        status(&mut phone),
        Outcome::ReminderEmails { on: true, .. }
    ));
    assert_eq!(
        set(&mut phone, false),
        Outcome::ReminderEmailsSet { on: false }
    );
    // Not to an address that isn't confirmed.
    server.exec("update users set email_verified = false");
    assert_eq!(failed(&set(&mut phone, true)), "unverified");
    assert!(matches!(
        status(&mut phone),
        Outcome::ReminderEmails {
            on: false,
            verified: false,
            ..
        }
    ));
}

#[test]
fn confirm_the_email_address() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = email("confirm");
    let mut phone = Phone::new(&clock, "confirm");
    let user_id = signed_in(&phone.sign_up(&server, &email, &PW)).0.to_owned();
    assert_eq!(phone.open(&server), None);
    // The sign-up's code proved the address already.
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::EmailStatus { now });
    assert_eq!(
        out,
        Outcome::EmailStatus {
            verified: true,
            email: Some(email.clone())
        }
    );
    let now = phone.now();
    let code = AccountEvent::EmailCode {
        now,
        purpose: EmailCodePurpose::Confirm,
        email: None,
        locale: Some("en".to_owned()),
    };
    assert_eq!(failed(&phone.account(&server, code)), "already_verified");
    // An address from before sign-up codes: not confirmed yet.
    server.exec("update users set email_verified = false");
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::EmailStatus { now });
    assert_eq!(
        out,
        Outcome::EmailStatus {
            verified: false,
            email: Some(email.clone())
        }
    );
    let now = phone.now();
    let code = AccountEvent::EmailCode {
        now,
        purpose: EmailCodePurpose::Confirm,
        email: None,
        locale: Some("de".to_owned()),
    };
    assert_eq!(
        phone.account(&server, code),
        Outcome::CodeSent { sent: true }
    );
    let right = server.confirm_code(&email, &user_id);
    let wrong = if right == "000000" {
        "111111"
    } else {
        "000000"
    };
    let now = phone.now();
    let wrong = AccountEvent::ConfirmEmail {
        now,
        code: wrong.to_owned(),
    };
    assert_eq!(failed(&phone.account(&server, wrong)), "wrong_code");
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::ConfirmEmail { now, code: right });
    assert_eq!(out, Outcome::EmailConfirmed);
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::EmailStatus { now });
    assert_eq!(
        out,
        Outcome::EmailStatus {
            verified: true,
            email: Some(email.clone())
        }
    );
}

#[test]
fn sign_out_refuses_unsynced_changes() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", false);
    // Sign-out syncs first (the web's `end`); offline, the task stays unsynced.
    phone.offline = true;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(failed(&out), "unsynced");
    // How many, for the shell's "1 change hasn't been synced yet".
    assert!(matches!(&out, Outcome::Failed(f) if f.count.is_some_and(|n| n >= 1)));
    phone.offline = false;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(out, Outcome::SignedOut);
    // The engine stopped: nothing reaches it any more.
    assert!(phone.sync(&server).is_some());
    assert_eq!(phone.store.get_meta("sealedMasterKey").unwrap(), None);
    phone.reboot();
    phone.offline = true;
    let now = phone.now();
    let user_id = phone.user_id.clone();
    let out = phone.account(&server, AccountEvent::Unlock { now, user_id });
    assert_eq!(out, Outcome::Unlocked { unlocked: false });
}

/// `event` of the core's `feature`, as an app sends it.
fn send(phone: &mut Phone, server: &Server, feature: &str, event: &str, mut more: Value) {
    more["feature"] = json!(feature);
    more["event"] = json!(event);
    more["now"] = json!(phone.now());
    phone.run(server, serde_json::from_value(more).unwrap());
}

/// The lists the records of type `kind` are in.
fn lists_of(phone: &Phone, kind: &str) -> Vec<String> {
    let all = phone.store.all().unwrap();
    let is = |r: &LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == kind);
    all.into_iter().filter(is).map(|r| r.space_id).collect()
}

/// A routine made offline on `tablet` in a list that `phone`, signed in to the same account,
/// deletes for good meanwhile: the tablet keeps it with its next sync.
fn a_routine_to_keep(server: &Server, phone: &mut Phone, tablet: &mut Phone) {
    let list = json!({ "name": "Garden", "icon": null, "color": null, "board": false,
        "template": null, "into": null, "forRoutine": false });
    send(phone, server, "lists", "create", list);
    assert_eq!(phone.sync(server), None);
    let garden = lists_of(phone, "list").remove(0);

    assert_eq!(tablet.sync(server), None);
    let start = json!({ "zone": "Europe/Berlin", "me": tablet.user_id, "inboxName": "Inbox",
        "language": { "language": "en", "dayFirst": true } });
    send(tablet, server, "screens", "start", start);
    let routines = json!({ "key": { "screen": "routines" } });
    send(tablet, server, "screens", "show", routines);
    tablet.offline = true;
    let draft = json!({
        "id": null, "name": "Water", "description": "", "icon": null, "color": null,
        "kind": "build", "often": { "type": "times", "per": "day", "count": 1 },
        "amount": { "target": 1, "unit": "", "step": 1 }, "who": null, "reminders": [],
        "category": null, "custom": false, "shape": null, "list": garden, "mode": "each",
    });
    send(tablet, server, "routine", "save", json!({ "draft": draft }));
    assert_eq!(lists_of(tablet, "habit"), std::slice::from_ref(&garden));

    send(phone, server, "lists", "trash", json!({ "id": garden }));
    let gone = json!({ "id": garden });
    send(phone, server, "history", "purgeList", gone);
    assert_eq!(phone.sync(server), None);
    tablet.offline = false;
}

fn sign_out(phone: &mut Phone, server: &Server, force: bool) -> Outcome {
    let now = phone.now();
    phone.account(server, AccountEvent::SignOut { now, force })
}

/// A routine kept on this device: signing out asks about it as about a task, and goes on when told
/// to.
#[test]
fn sign_out_asks_about_a_kept_routine() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let mut tablet = Phone::new(&clock, "two");
    signed_in(&tablet.sign_in(&server, &email, &PW));
    assert_eq!(tablet.open(&server), None);
    a_routine_to_keep(&server, &mut phone, &mut tablet);
    assert_eq!(tablet.sync(&server), None);
    assert!(lists_of(&tablet, "habit").is_empty());

    let out = sign_out(&mut tablet, &server, false);
    assert!(matches!(&out, Outcome::Failed(f) if f.code == "unsynced" && f.count == Some(1)));
    assert_eq!(sign_out(&mut tablet, &server, true), Outcome::SignedOut);
}

/// A device's own tasks added to an account while it keeps a routine: the tasks are in the
/// account, the move is done once the routine is restored or let go, and signing out anyway gives
/// this device its own tasks back until then.
#[test]
fn a_kept_routine_and_this_devices_own_tasks() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    for (n, way) in ["sign out", "letGoDraft", "restoreDraft"]
        .iter()
        .enumerate()
    {
        let mut tablet = Phone::new(&clock, way);
        let profile = format!("00000000-0000-4000-8000-0000000000a{n}");
        let own = format!("00000000-0000-4000-8000-0000000000b{n}");
        tablet.user_id.clone_from(&profile);
        let now = tablet.now();
        let user_id = profile.clone();
        let start = AccountEvent::StartLocal {
            now,
            user_id,
            kept: false,
        };
        assert_eq!(
            tablet.account(&server, start),
            Outcome::Unlocked { unlocked: true }
        );
        assert_eq!(tablet.open(&server), None);
        let task = json!({ "title": way, "order": "a" });
        assert_eq!(tablet.write(&server, &own, task), None);
        let now = tablet.now();
        let packed = tablet.account(&server, AccountEvent::PackLocal { now, files: false });
        let Outcome::LocalPacked { bundle, .. } = packed else {
            panic!("not packed: {packed:?}");
        };
        let now = tablet.now();
        let leave = AccountEvent::LeaveLocal {
            now,
            bundle: bundle.clone(),
        };
        assert_eq!(tablet.account(&server, leave), Outcome::SignedOut);

        // The app starts a new core once the store is cleared.
        tablet.reboot();
        signed_in(&tablet.sign_in(&server, &email, &PW));
        assert_eq!(tablet.open(&server), None);
        a_routine_to_keep(&server, &mut phone, &mut tablet);
        let now = tablet.now();
        let add = AccountEvent::AddLocal {
            now,
            bundle: bundle.clone(),
            join: true,
            moved: None,
        };
        let added = tablet.account(&server, add);
        assert!(matches!(
            &added,
            Outcome::LocalAdded {
                synced: false,
                skipped: 0,
                ..
            }
        ));
        assert_eq!(phone.sync(&server), None);
        let has = |p: &Phone| {
            let all = p.store.all().unwrap();
            all.iter().any(|r| {
                r.payload
                    .as_ref()
                    .is_some_and(|p| p["fields"]["title"] == *way)
            })
        };
        assert!(has(&phone), "the account has this device's tasks");

        let out = sign_out(&mut tablet, &server, false);
        assert!(matches!(&out, Outcome::Failed(f) if f.code == "unsynced"));
        let check = |tablet: &mut Phone| {
            let now = tablet.now();
            let from = profile.clone();
            tablet.account(&server, AccountEvent::CheckLocal { now, from })
        };
        if *way == "sign out" {
            assert_eq!(sign_out(&mut tablet, &server, true), Outcome::SignedOut);
            tablet.reboot();
            tablet.user_id.clone_from(&profile);
            let now = tablet.now();
            let restore = AccountEvent::RestoreLocal {
                now,
                bundle: bundle.clone(),
                moved: None,
            };
            let back = tablet.account(&server, restore);
            assert!(matches!(back, Outcome::LocalRestored { .. }));
            assert_eq!(tablet.open(&server), None);
            let now = tablet.now();
            let add = AccountEvent::AddLocal {
                now,
                bundle,
                join: false,
                moved: None,
            };
            tablet.account(&server, add);
            assert!(has(&tablet), "this device has its tasks again");
            continue;
        }
        assert!(matches!(
            check(&mut tablet),
            Outcome::LocalAdded { synced: false, .. }
        ));
        let kept = tablet.store.get_meta("rescued").unwrap().unwrap();
        let kept: Value = serde_json::from_str(&kept).unwrap();
        let draft = json!({ "id": kept[0]["id"], "inbox": "Inbox" });
        send(&mut tablet, &server, "history", way, draft);
        assert!(matches!(
            check(&mut tablet),
            Outcome::LocalAdded { synced: true, .. }
        ));
        let restored = usize::from(*way == "restoreDraft");
        assert_eq!(lists_of(&tablet, "habit").len(), restored);
        assert_eq!(sign_out(&mut tablet, &server, false), Outcome::SignedOut);
        assert!(has(&phone));
    }
    assert_eq!(phone.sync(&server), None);
    assert_eq!(lists_of(&phone, "habit"), [phone.user_id.clone()]);
}

/// A change that can't go out though the sync works (here one too large to send) still refuses the
/// sign-out, after three syncs at most, and leaves everything as it was: the change on the device,
/// signed in, syncing, and unlocking offline after a restart (AfgZ1ESQ).
#[test]
fn a_refused_sign_out_leaves_everything_on_the_device() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", true);
    phone
        .store
        .modify(&[TASK.to_owned()], &mut |row, _| {
            let mut row = row.expect("the task");
            let payload = row.payload.as_mut().expect("its payload");
            payload["fields"]["title"] = json!("x".repeat(MAX_PAYLOAD_BYTES));
            row.dirty = true;
            Ok(Some(row))
        })
        .unwrap();
    let before = phone.store.get(TASK).unwrap();
    phone.warnings.clear();
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(failed(&out), "unsynced");
    assert!(matches!(&out, Outcome::Failed(f) if f.count == Some(1)));
    let tries = phone.warnings.iter().filter(|w| w.contains("too large"));
    assert_eq!(tries.count(), 3, "{:?}", phone.warnings);

    assert_eq!(phone.store.get(TASK).unwrap(), before);
    assert_eq!(phone.sync(&server), None, "signed in and syncing");
    // It takes changes again.
    let other = "00000000-0000-4000-8000-000000000002";
    let more = json!({ "title": "y", "order": "b" });
    assert_eq!(phone.write(&server, other, more), None);
    assert_eq!(phone.title(other), Some(json!("y")));
    phone.reboot();
    phone.offline = true;
    let now = phone.now();
    let user_id = phone.user_id.clone();
    let out = phone.account(&server, AccountEvent::Unlock { now, user_id });
    assert_eq!(out, Outcome::Unlocked { unlocked: true });
    assert_eq!(phone.store.get(TASK).unwrap(), before);
}

/// The app writes some things by itself after a sync (a new account's profile, say), also while the
/// user signs out: whichever request of the sign-out such a write comes in at, it goes along and
/// doesn't refuse the sign-out (AfgZ1ESQ).
#[test]
fn sign_out_takes_a_write_along_that_comes_in_meanwhile() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut one, email) = signed_up(&server, &clock, "one", true);
    for at in 0..200 {
        // So many log-ins in a row are more than the server lets through.
        server.exec("delete from rate_limits");
        let mut phone = Phone::new(&clock, "two");
        phone.sign_in(&server, &email, &PW);
        assert_eq!(phone.open(&server), None);
        assert_eq!(phone.sync(&server), None);
        let title = format!("written at {at}");
        let write = SyncEvent::Write {
            now: phone.now(),
            record: RecordRef {
                space_id: phone.user_id.clone(),
                id: TASK.to_owned(),
                key_id: "master".to_owned(),
            },
            fields: serde_json::Map::from_iter([("title".to_owned(), json!(title))]),
        };
        phone.meanwhile = Some((at, Event::Sync(write)));
        let now = phone.now();
        let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
        assert_eq!(out, Outcome::SignedOut, "a write at request {at}");
        assert_eq!(one.sync(&server), None);
        if one.title(TASK) != Some(json!(title)) {
            // Past the check: the sign-out is on its last requests.
            assert!(at > 10, "the write at request {at} was lost");
            return;
        }
    }
    panic!("the sign-out never ended");
}

/// A change that comes in while the user signs out, a reminder's Done say, goes along or says that
/// it wasn't saved, whichever request of the sign-out it comes in at.
#[test]
fn a_change_during_the_sign_out_goes_along_or_is_refused() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut one, email) = signed_up(&server, &clock, "one", true);
    let (mut along, mut refused) = (0, 0);
    // The last ones come in while it ends the session and clears the store, or once it's over.
    for at in 0..200 {
        // So many log-ins in a row are more than the server lets through.
        server.exec("delete from rate_limits");
        let mut phone = Phone::new(&clock, "two");
        phone.sign_in(&server, &email, &PW);
        assert_eq!(phone.open(&server), None);
        assert_eq!(phone.sync(&server), None);
        let title = format!("changed at {at}");
        phone.meanwhile = Some((at, titled(&phone, &title)));
        let before = phone.done.len();
        let now = phone.now();
        let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
        assert_eq!(out, Outcome::SignedOut, "a change at request {at}");
        assert_eq!(one.sync(&server), None);
        if one.title(TASK) == Some(json!(title)) {
            along += 1;
        } else {
            let said = phone.done[before..]
                .iter()
                .any(|(_, error)| error.is_some());
            assert!(said, "the change at request {at} was lost without a word");
            refused += 1;
        }
        if refused == 8 {
            break;
        }
    }
    assert!(
        along > 0 && refused == 8,
        "{along} along, {refused} refused"
    );
}

/// The task gets the title `title`.
fn titled(phone: &Phone, title: &str) -> Event {
    Event::Sync(SyncEvent::Write {
        now: phone.now(),
        record: RecordRef {
            space_id: phone.user_id.clone(),
            id: TASK.to_owned(),
            key_id: "master".to_owned(),
        },
        fields: serde_json::Map::from_iter([("title".to_owned(), json!(title))]),
    })
}

/// A change in a list leaves activity history waiting on the device (`history_hold_ms`): signing
/// out pushes it along and doesn't ask about it (K5EMCfye).
#[test]
fn sign_out_takes_the_waiting_history_along() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    phone.run(&server, Event::Lists(lists::Event::EnsureInbox { now }));
    let inbox = phone
        .store
        .all()
        .unwrap()
        .into_iter()
        .find(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
        .unwrap()
        .space_id;
    let now = phone.now();
    let task = SyncEvent::Write {
        now,
        record: RecordRef {
            space_id: inbox,
            id: "00000000-0000-4000-8000-000000000002".into(),
            // The list's current key.
            key_id: String::new(),
        },
        fields: serde_json::Map::from_iter([
            ("title".to_owned(), json!("y")),
            ("order".to_owned(), json!("a")),
        ]),
    };
    assert_eq!(phone.sync_call(&server, task), None);
    assert_eq!(phone.sync(&server), None);
    // The history of it is still here after a sync.
    let waiting = phone.store.dirty().unwrap();
    let kinds: Vec<_> = waiting
        .iter()
        .map(|r| r.payload.as_ref().unwrap()["type"].clone())
        .collect();
    assert_eq!(kinds, [json!("log")]);
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(out, Outcome::SignedOut);
}

fn decode_base32(text: &str) -> Vec<u8> {
    let (mut bits, mut value, mut out) = (0u32, 0u32, Vec::new());
    for c in text.bytes() {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'2'..=b'7' => c - b'2' + 26,
            _ => continue,
        };
        value = (value << 5) | u32::from(digit);
        bits += 5;
        if bits >= 8 {
            out.push(u8::try_from((value >> (bits - 8)) & 0xff).unwrap());
            bits -= 8;
        }
    }
    out
}

#[test]
fn two_step_sign_in() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let token = phone.token.clone();
    let (status, setup) = server.json("POST", "/api/two-step/setup", token.as_deref(), json!({}));
    assert_eq!(status, 200, "{setup}");
    let secret = decode_base32(setup["secret"].as_str().unwrap());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let code = ensydo_server::two_step::totp_at(&secret, step - 1);
    let (status, body) = server.json(
        "POST",
        "/api/two-step/confirm",
        token.as_deref(),
        json!({ "code": code }),
    );
    assert_eq!(status, 200, "{body}");
    let backup = body["codes"][0].as_str().unwrap().to_owned();

    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let wrong = {
        let good = ensydo_server::two_step::totp_at(&secret, step + 1);
        // Any six digits that aren't an accepted code.
        if good == "000000" { "000001" } else { "000000" }
    };
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: challenge.clone(),
            code: wrong.into(),
        },
    );
    assert_eq!(failed(&out), "wrong_code");
    let now = other.now();
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge,
            code: good.into(),
        },
    );
    signed_in(&out);
    let Outcome::SignedIn { backup_left, .. } = &out else {
        panic!("{out:?}")
    };
    assert_eq!(*backup_left, None);

    // A backup code says how many are left.
    let mut third = Phone::new(&clock, "three");
    let Outcome::TwoStep { challenge } = third.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let now = third.now();
    let out = third.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge,
            code: backup.as_str().into(),
        },
    );
    let Outcome::SignedIn { backup_left, .. } = &out else {
        panic!("{out:?}")
    };
    assert_eq!(*backup_left, Some(9));
}

/// Settings › Two-step sign-in through the core's events: an old session must confirm it's
/// the user first (`reauth_required`, then the password), then the secret, the first code, the
/// backup codes, new ones, and off.
#[test]
fn two_step_settings() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::TwoStepInfo { now });
    let Outcome::TwoStepInfo { info } = &out else {
        panic!("{out:?}")
    };
    assert!(!info.on && info.since.is_none(), "{info:?}");

    // A sign-in from long ago: every change asks first.
    server.exec("update sessions set authed_at = now() - interval '1 day'");
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::StartTwoStep { now });
    assert_eq!(failed(&out), "reauth_required");
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ReauthPassword {
            now,
            email: email.clone(),
            password: "not it".into(),
        },
    );
    assert_eq!(failed(&out), "invalid_credentials");
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ReauthPassword {
            now,
            email: email.clone(),
            password: PW.as_str().into(),
        },
    );
    assert_eq!(out, Outcome::Reauthed);

    let now = phone.now();
    let out = phone.account(&server, AccountEvent::StartTwoStep { now });
    let Outcome::TwoStepSetup { setup } = &out else {
        panic!("{out:?}")
    };
    assert!(setup.uri.expose().starts_with("otpauth://totp/"));
    assert_eq!(
        setup.grouped.expose().replace(' ', ""),
        setup.secret.expose()
    );
    let secret = decode_base32(setup.secret.expose());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step);
    let wrong = if good == "000000" { "000001" } else { "000000" };
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ConfirmTwoStep {
            now,
            code: wrong.into(),
        },
    );
    assert_eq!(failed(&out), "wrong_code");
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ConfirmTwoStep {
            now,
            code: good.into(),
        },
    );
    let Outcome::BackupCodes { codes } = &out else {
        panic!("{out:?}")
    };
    assert!(!codes.is_empty());
    let first: Vec<String> = codes.iter().map(|c| c.expose().to_owned()).collect();

    let now = phone.now();
    let out = phone.account(&server, AccountEvent::TwoStepInfo { now });
    let Outcome::TwoStepInfo { info } = &out else {
        panic!("{out:?}")
    };
    assert!(info.on && info.since.is_some(), "{info:?}");
    assert_eq!(info.backup_codes, first.len() as u64);

    let now = phone.now();
    let out = phone.account(&server, AccountEvent::NewBackupCodes { now });
    let Outcome::BackupCodes { codes } = &out else {
        panic!("{out:?}")
    };
    assert!(
        codes
            .iter()
            .all(|c| !first.contains(&c.expose().to_owned()))
    );

    let now = phone.now();
    let out = phone.account(&server, AccountEvent::TurnOffTwoStep { now });
    assert_eq!(out, Outcome::TwoStepOff);
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::TwoStepInfo { now });
    assert!(
        matches!(&out, Outcome::TwoStepInfo { info } if !info.on),
        "{out:?}"
    );
    assert!(
        phone.warnings.iter().all(|w| !w.contains(&*PW)),
        "{:?}",
        phone.warnings
    );
}

#[test]
fn delete_account() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    let lists: Vec<Handover> = Vec::new();
    let out = phone.account(
        &server,
        AccountEvent::DeleteAccount {
            now,
            email: email.clone(),
            password: PW.as_str().into(),
            lists,
        },
    );
    assert_eq!(out, Outcome::Deleted);
    let mut again = Phone::new(&clock, "two");
    assert_eq!(
        failed(&again.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
}

/// Signs `phone` up as `name` (synced, with a task); the recovery key and the master key
/// as an outside reader gets them (the server's blob, opened with the recovery key).
fn signed_up_with_keys(server: &Server, clock: &Clock, name: &str) -> (Phone, String, Key) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email, &PW);
    let recovery = signed_in(&out).1.expect("a recovery key").to_owned();
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(server), None);
    let (status, body) = server.json("GET", "/api/keys", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200, "{body}");
    let blob: KeyBlob = serde_json::from_value(body["blob"].clone()).unwrap();
    let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
    let master: [u8; 32] = master.as_slice().try_into().unwrap();
    (phone, email, Zeroizing::new(master))
}

/// The safety code Settings shows is the one of the keys the account's master key derives (the
/// same people see in its list's members).
#[test]
fn safety_code_of_the_signed_in_account() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _, master) = signed_up_with_keys(&server, &clock, "one");
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SafetyCode { now });
    assert_eq!(
        out,
        Outcome::SafetyCode {
            code: safety_code(master.as_slice()).unwrap()
        }
    );
}

#[test]
fn change_password_with_the_master_key_from_the_secrets() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, master) = signed_up_with_keys(&server, &clock, "one");
    // A core that never ran an account flow: the shell hands it the master key and the session.
    let mut phone = Phone::with_master_key(&clock, "same", Some(master));
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    assert_eq!(phone.open(&server), None);
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(out, Outcome::PasswordChanged);
    let mut other = Phone::new(&clock, "two");
    assert_eq!(
        failed(&other.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
    signed_in(&other.sign_in(&server, &email, &NEW_PW));
    assert_eq!(other.open(&server), None);
    assert_eq!(other.sync(&server), None);
    assert_eq!(other.title(TASK), Some(json!("x")));
}

#[test]
fn change_password_without_the_master_key_is_locked() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email) = signed_up(&server, &clock, "one", true);
    let mut phone = Phone::new(&clock, "same");
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(failed(&out), "locked");
    let mut other = Phone::new(&clock, "two");
    signed_in(&other.sign_in(&server, &email, &PW));
    assert_eq!(
        failed(&Phone::new(&clock, "three").sign_in(&server, &email, &NEW_PW)),
        "invalid_credentials"
    );
}

#[test]
fn sign_in_with_a_wrong_password() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (_phone, email) = signed_up(&server, &clock, "one", true);
    let mut other = Phone::new(&clock, "two");
    let out = other.sign_in(&server, &email, &WRONG_PW);
    assert_eq!(failed(&out), "invalid_credentials");
    assert_eq!(other.token, None);
}

#[test]
fn forced_sign_out_offline_clears_the_store() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", false);
    assert!(phone.title(TASK).is_some());
    phone.offline = true;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: true });
    assert_eq!(out, Outcome::SignedOut);
    assert_eq!(phone.store.get_meta("sealedMasterKey").unwrap(), None);
    assert_eq!(phone.title(TASK), None);
}

/// Turns two-step on for `phone`'s account; the secret.
fn enable_two_step(server: &Server, phone: &Phone) -> Vec<u8> {
    let token = phone.token.as_deref();
    let (status, setup) = server.json("POST", "/api/two-step/setup", token, json!({}));
    assert_eq!(status, 200, "{setup}");
    let secret = decode_base32(setup["secret"].as_str().unwrap());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let code = ensydo_server::two_step::totp_at(&secret, step - 1);
    let (status, body) = server.json(
        "POST",
        "/api/two-step/confirm",
        token,
        json!({ "code": code }),
    );
    assert_eq!(status, 200, "{body}");
    secret
}

#[test]
fn two_step_retries_after_unreachable() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let secret = enable_two_step(&server, &phone);
    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    other.offline = true;
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: challenge.clone(),
            code: good.clone().into(),
        },
    );
    assert_eq!(failed(&out), "unreachable");
    other.offline = false;
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge,
            code: good.into(),
        },
    );
    signed_in(&out);
}

#[test]
fn two_step_with_another_challenge_is_no_sign_in() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let secret = enable_two_step(&server, &phone);
    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: format!("{challenge}-other"),
            code: good.into(),
        },
    );
    assert_eq!(failed(&out), "no_sign_in");
}

/// Signs up as `name` with a synced task; the phone, the email and the recovery key.
fn signed_up_with_recovery(server: &Server, clock: &Clock, name: &str) -> (Phone, String, String) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email, &PW);
    let recovery = signed_in(&out).1.expect("a recovery key").to_owned();
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(server), None);
    (phone, email, recovery)
}

/// The recovery key with its first character changed: well-formed, but not this account's.
fn another_recovery_key(right: &str) -> String {
    let mut chars = right.chars();
    let first = chars.next().unwrap();
    let other = if first == '0' { '1' } else { '0' };
    format!("{other}{}", chars.as_str())
}

fn reset(
    phone: &mut Phone,
    server: &Server,
    token: &str,
    email: &str,
    recovery_key: Option<&str>,
    start_over: bool,
    code: Option<String>,
) -> Outcome {
    let now = phone.now();
    phone.account(
        server,
        AccountEvent::ResetPassword {
            now,
            token: token.into(),
            email: email.to_owned(),
            password: NEW_PW.as_str().into(),
            recovery_key: recovery_key.map(Into::into),
            start_over,
            code: code.map(Into::into),
            passkey: false,
        },
    )
}

fn check_reset(
    phone: &mut Phone,
    server: &Server,
    token: &str,
    email: &str,
    recovery_key: Option<&str>,
) -> Outcome {
    let now = phone.now();
    phone.account(
        server,
        AccountEvent::CheckReset {
            now,
            token: token.into(),
            email: email.to_owned(),
            recovery_key: recovery_key.map(Into::into),
        },
    )
}

#[test]
fn reset_password_keeps_the_data_with_the_recovery_key() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = signed_up_with_recovery(&server, &clock, "forgot");
    let mut phone = Phone::new(&clock, "two");
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ForgotPassword {
            now,
            email: email.clone(),
            locale: Some("de".to_owned()),
        },
    );
    assert_eq!(out, Outcome::ResetMailed);
    // An address without an account: the same answer.
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ForgotPassword {
            now,
            email: crate::email("nobody"),
            locale: None,
        },
    );
    assert_eq!(out, Outcome::ResetMailed);

    let token = server.reset_token(&email);
    // Neither `Debug` nor a trace (serde) shows the link's token or the recovery key.
    let event = AccountEvent::ResetPassword {
        now: 0,
        token: token.as_str().into(),
        email: email.clone(),
        password: NEW_PW.as_str().into(),
        recovery_key: Some(recovery.as_str().into()),
        start_over: false,
        code: None,
        passkey: false,
    };
    let shown = format!("{event:?}{}", serde_json::to_string(&event).unwrap());
    assert!(
        !shown.contains(&token) && !shown.contains(&recovery),
        "{shown}"
    );
    let bad = "A".repeat(43);
    let out = check_reset(&mut phone, &server, &bad, &email, None);
    assert_eq!(
        reset_failed(&out),
        ("invalid_token", Some(ResetStep::Forgot))
    );
    let out = check_reset(&mut phone, &server, &token, &email, None);
    assert_eq!(
        out,
        Outcome::ResetCheck {
            has_data: true,
            passkeys: 0,
            two_step: false,
            step: ResetStep::Key,
        }
    );
    let wrong = another_recovery_key(&recovery);
    let out = check_reset(&mut phone, &server, &token, &email, Some(&wrong));
    assert_eq!(
        reset_failed(&out),
        ("wrong_recovery_key", Some(ResetStep::Key))
    );
    let out = check_reset(&mut phone, &server, &token, &email, Some("not a key"));
    assert_eq!(
        reset_failed(&out),
        ("malformed_recovery_key", Some(ResetStep::Key))
    );
    let out = check_reset(&mut phone, &server, &token, &email, Some(&recovery));
    assert!(
        matches!(
            out,
            Outcome::ResetCheck {
                step: ResetStep::Password,
                ..
            }
        ),
        "not a reset check for the password"
    );

    // Nothing sent but the check: the link still works after each of these.
    let out = reset(
        &mut phone,
        &server,
        &bad,
        &email,
        Some(&recovery),
        false,
        None,
    );
    assert_eq!(failed(&out), "invalid_token");
    let out = reset(&mut phone, &server, &token, &email, None, false, None);
    assert_eq!(reset_failed(&out), ("keys_required", Some(ResetStep::Key)));
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&wrong),
        false,
        None,
    );
    assert_eq!(failed(&out), "wrong_recovery_key");

    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        None,
    );
    let (user_id, new_recovery) = signed_in(&out);
    assert_eq!(user_id, first.user_id);
    assert_eq!(new_recovery, None);
    // Unlocked: the engine opens and reads the task.
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));
    // The link is used up, and the old session ended.
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        None,
    );
    assert_eq!(failed(&out), "invalid_token");
    let (status, _) = server.json("GET", "/api/me", first.token.as_deref(), Value::Null);
    assert_eq!(status, 401);

    let mut third = Phone::new(&clock, "three");
    assert_eq!(
        failed(&third.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
    signed_in(&third.sign_in(&server, &email, &NEW_PW));
    assert_eq!(third.open(&server), None);
    assert_eq!(third.sync(&server), None);
    assert_eq!(third.title(TASK), Some(json!("x")));
    // The recovery key still opens the data (its slot came back unchanged).
    let now = third.now();
    let token = server.reset_token(&email);
    let out = third.account(
        &server,
        AccountEvent::CheckReset {
            now,
            token: token.as_str().into(),
            email: email.clone(),
            recovery_key: Some(recovery.as_str().into()),
        },
    );
    assert!(
        matches!(out, Outcome::ResetCheck { has_data: true, .. }),
        "no reset check with data"
    );
}

#[test]
fn reset_password_starting_over_empties() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, _) = signed_up_with_recovery(&server, &clock, "over");
    let mut phone = Phone::new(&clock, "two");
    let token = server.reset_token(&email);
    let out = reset(&mut phone, &server, &token, &email, None, true, None);
    let (user_id, recovery) = signed_in(&out);
    // A new, empty account under a new id, with new keys to write down.
    assert_ne!(user_id, first.user_id);
    assert!(recovery.is_some_and(|k| !k.is_empty()));
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), None);
    let mut third = Phone::new(&clock, "three");
    signed_in(&third.sign_in(&server, &email, &NEW_PW));
    assert_eq!(third.open(&server), None);
    assert_eq!(third.sync(&server), None);
    assert_eq!(third.title(TASK), None);
}

#[test]
fn starting_over_clears_the_store_only_once_the_server_took_it() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    // The phone that holds the account's data (signed in, its engine open).
    let (mut phone, email, _) = signed_up_with_recovery(&server, &clock, "clear");
    let old_id = phone.user_id.clone();
    let token = server.reset_token(&email);
    // Offline: nothing reached the server, the data stays on the phone.
    phone.offline = true;
    let out = reset(&mut phone, &server, &token, &email, None, true, None);
    assert_eq!(reset_failed(&out), ("unreachable", None));
    phone.offline = false;
    assert_eq!(phone.title(TASK), Some(json!("x")));
    // A link that doesn't work: refused, the data stays.
    let bad = "A".repeat(43);
    let out = reset(&mut phone, &server, &bad, &email, None, true, None);
    assert_eq!(
        reset_failed(&out),
        ("invalid_token", Some(ResetStep::Forgot))
    );
    assert_eq!(phone.title(TASK), Some(json!("x")));
    // Accepted: the old account's data leaves the phone, and the new account's keys bind it.
    let out = reset(&mut phone, &server, &token, &email, None, true, None);
    let (user_id, _) = signed_in(&out);
    assert_ne!(user_id, old_id);
    assert_eq!(phone.title(TASK), None);
    assert!(phone.store.get_meta("sealedMasterKey").unwrap().is_some());
}

#[test]
fn a_short_new_password_is_refused() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email, recovery) = signed_up_with_recovery(&server, &clock, "short");
    let token = server.reset_token(&email);
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ResetPassword {
            now,
            token: token.as_str().into(),
            email: email.clone(),
            password: "1".repeat(7).as_str().into(),
            recovery_key: Some(recovery.as_str().into()),
            start_over: false,
            code: None,
            passkey: false,
        },
    );
    assert_eq!(reset_failed(&out), ("password_too_short", None));
    let mut other = Phone::new(&clock, "other");
    assert_eq!(
        failed(&other.sign_up(&server, &crate::email("short2"), &"1".repeat(7))),
        "password_too_short"
    );
    assert_eq!(phone.title(TASK), Some(json!("x")));
}

#[test]
fn reset_password_with_two_step_asks_for_the_code() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, recovery) = signed_up_with_recovery(&server, &clock, "twostep");
    let secret = enable_two_step(&server, &first);
    let mut phone = Phone::new(&clock, "two");
    let token = server.reset_token(&email);
    let out = check_reset(&mut phone, &server, &token, &email, None);
    assert!(
        matches!(
            out,
            Outcome::ResetCheck {
                two_step: true,
                step: ResetStep::Key,
                ..
            }
        ),
        "no reset check with two-step"
    );
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        None,
    );
    assert_eq!(reset_failed(&out), ("code_required", Some(ResetStep::Code)));
    // A blank code is no code.
    let blank = Some("  ".to_owned());
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        blank,
    );
    assert_eq!(failed(&out), "code_required");
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    let wrong = if good == "000000" { "000001" } else { "000000" };
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        Some(wrong.to_owned()),
    );
    assert_eq!(failed(&out), "wrong_code");
    let out = reset(
        &mut phone,
        &server,
        &token,
        &email,
        Some(&recovery),
        false,
        Some(good),
    );
    signed_in(&out);
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));
}

/// The account as builds with todo's labels (the app's former name) left it: the password's hash
/// and the login slot, both from the old keys on `LOGIN_KDF`.
fn as_before_the_rename(server: &Server, phone: &Phone, email: &str, recovery: &str) {
    let old = derive_old_login_keys(email, &PW, &LOGIN_KDF).unwrap();
    let hash = server
        .rt
        .block_on(ensydo_server::passwords::hash_password(&old.auth_key))
        .unwrap();
    server.exec(&format!(
        "update users set password_labels = null, login_kdf = null, password_hash = '{hash}' where id = '{}'",
        phone.user_id
    ));
    let token = phone.token.as_deref();
    let (status, body) = server.json("GET", "/api/keys", token, Value::Null);
    assert_eq!(status, 200, "{body}");
    let blob: KeyBlob = serde_json::from_value(body["blob"].clone()).unwrap();
    let master = unwrap_recovery_slot(&blob.recovery, recovery).unwrap();
    let key = old.wrap_key.as_slice();
    let sealed = seal(&mut OsRandom, key, &master, OLD_AAD_LOGIN).unwrap();
    let UnlockSlot::Login(slot) = blob.passphrase else {
        panic!("not a login slot");
    };
    let slot = LoginSlot {
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: None,
        kdf: None,
        ..slot
    };
    let blob = KeyBlob {
        passphrase: UnlockSlot::Login(slot),
        ..blob
    };
    let body = json!({ "blob": blob, "rev": body["rev"] });
    let (status, body) = server.json("PUT", "/api/keys", token, body);
    assert_eq!(status, 200, "{body}");
}

/// Which labels the server tells a sign-in to derive (`1`: the earlier ones too).
fn labels(server: &Server, email: &str) -> Value {
    let body = json!({ "email": email });
    let (status, body) = server.json("POST", "/api/auth/password/params", None, body);
    assert_eq!(status, 200, "{body}");
    body["labels"].clone()
}

/// An account from before the rename whose password was checked (and its hash renewed) while its
/// login slot stayed the old one: the password alone still opens the data on a new device, which
/// renews the slot, with and without two-step sign-in.
#[test]
fn an_old_login_slot_opens_after_the_hash_was_renewed() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    for (name, two_step) in [("plain", false), ("twostep", true)] {
        let (mut first, email, recovery) = signed_up_with_recovery(&server, &clock, name);
        let secret = two_step.then(|| enable_two_step(&server, &first));
        as_before_the_rename(&server, &first, &email, &recovery);
        assert_eq!(labels(&server, &email), 1);

        if two_step {
            // The password was right, the code never typed.
            let out = Phone::new(&clock, "given up").sign_in(&server, &email, &PW);
            assert!(matches!(out, Outcome::TwoStep { .. }), "{out:?}");
        } else {
            // "Confirm it's you" on the device still signed in.
            let now = first.now();
            let event = AccountEvent::ReauthPassword {
                now,
                email: email.clone(),
                password: PW.as_str().into(),
            };
            assert_eq!(first.account(&server, event), Outcome::Reauthed);
        }
        let old = derive_old_login_keys(&email, &PW, &LOGIN_KDF).unwrap();
        let body = json!({ "email": email, "password": old.auth_key });
        let (status, _) = server.json("POST", "/api/auth/password/login", None, body);
        assert_eq!(status, 401, "the hash wasn't renewed");

        // The second time on the renewed slot.
        for after in [2, 2] {
            let mut fresh = Phone::new(&clock, "fresh");
            let mut out = fresh.sign_in(&server, &email, &PW);
            if let (Outcome::TwoStep { challenge }, Some(secret)) = (&out, &secret) {
                server.exec("update totp_factors set last_step = 0");
                let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
                let event = AccountEvent::TwoStep {
                    now: fresh.now(),
                    challenge: challenge.clone(),
                    code: ensydo_server::two_step::totp_at(secret, step).into(),
                };
                out = fresh.account(&server, event);
            }
            assert!(matches!(out, Outcome::SignedIn { .. }), "{name}: {out:?}");
            assert_eq!(fresh.open(&server), None);
            assert_eq!(fresh.sync(&server), None);
            assert_eq!(fresh.title(TASK), Some(json!("x")));
            assert_eq!(labels(&server, &email), after);
        }
    }
}

#[test]
fn starting_over_keeps_what_another_account_left_unsynced() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    // Ana's phone: a task that never reached the server, then her session ended.
    let (mut phone, _) = signed_up(&server, &clock, "ana", false);
    let ana = phone.user_id.clone();
    let now = phone.now();
    phone.account(&server, AccountEvent::EndSession { now, user_id: ana });
    phone.token = None;
    assert_eq!(phone.store.dirty().unwrap().len(), 1);
    // Ben starts over there from his reset link: refused like his sign-in, and nothing was sent.
    let ben = server.sign_up("ben");
    let token = server.reset_token(&ben.email);
    let out = reset(&mut phone, &server, &token, &ben.email, None, true, None);
    assert_eq!(failed(&out), "bound");
    assert_eq!(phone.store.dirty().unwrap().len(), 1);
    // Set aside, the same link still works.
    let mut free = Phone::new(&clock, "ben");
    let out = reset(&mut free, &server, &token, &ben.email, None, true, None);
    signed_in(&out);
}
