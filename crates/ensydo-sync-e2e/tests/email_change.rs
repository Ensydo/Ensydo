//! Changing the account's address (`account.change-email`) moves the login and the key's login slot
//! together, so whatever goes wrong on the way, one address must still open the data: after every
//! case here a new device signs in with the password and reads the task, the other address is
//! refused, and the recovery key opens the data through a mailed reset link (QWh4XpM4). The mails
//! really go out, to a mail server of the test's.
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

use common::{Clock, Fault, OsRandom, Phone, Server};
use ensydo_core::Event;
use ensydo_core::features::account::{Event as AccountEvent, Outcome, RecoverReason};
use ensydo_kernel::keys::{
    LOGIN_KDF, derive_login_keys, login_slot_kdf, seal, unwrap_recovery_slot, wrap_master_key,
    wrap_with_login_key,
};
use ensydo_kernel::legacy_labels::{OLD_AAD_LOGIN, derive_old_login_keys};
use ensydo_kernel::sodium::Key;
use ensydo_server::auth::new_token;
use ensydo_server::two_step::{now_ms, step_of, totp_at};
use ensydo_types::keys::{KdfParams, KeyBlob, LoginSlot, UnlockSlot};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const TASK: &str = "00000000-0000-4000-8000-000000000001";
/// Test passwords: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));
static NEW_PW: LazyLock<String> = LazyLock::new(|| format!("new-{}", new_token()));

/// An account with a synced task on its first phone.
struct Person {
    phone: Phone,
    from: String,
    to: String,
    recovery: String,
    master: Key,
    /// Two-step sign-in's secret, once it's on.
    secret: Option<Vec<u8>>,
    clock: Clock,
}

fn failed(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(f) => &f.code,
        other => panic!("not failed: {other:?}"),
    }
}

fn stored(server: &Server, phone: &Phone) -> (KeyBlob, u64) {
    let (status, body) = server.json("GET", "/api/keys", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200, "{body}");
    (
        serde_json::from_value(body["blob"].clone()).unwrap(),
        body["rev"].as_u64().unwrap(),
    )
}

fn put_blob(server: &Server, phone: &Phone, blob: &KeyBlob, rev: u64) {
    let body = json!({ "blob": blob, "rev": rev });
    let (status, body) = server.json("PUT", "/api/keys", phone.token.as_deref(), body);
    assert_eq!(status, 200, "{body}");
}

/// What the blob's login slot was made with.
fn slot_kdf(blob: &KeyBlob) -> KdfParams {
    let UnlockSlot::Login(slot) = &blob.passphrase else {
        panic!("not a login slot");
    };
    login_slot_kdf(slot)
}

/// The digits in a mail that stand alone: its code.
fn code_in(mail: &str) -> String {
    let code = mail
        .split(|c: char| !c.is_ascii_alphanumeric())
        .find(|w| w.len() == 6 && w.bytes().all(|b| b.is_ascii_digit()));
    code.expect("no code in the mail").to_owned()
}

fn wrong_code(right: &str) -> &'static str {
    if right == "000000" {
        "111111"
    } else {
        "000000"
    }
}

impl Person {
    fn new(server: &Server, clock: &Clock, name: &str) -> Self {
        let from = format!("{name}@example.test");
        let mut phone = Phone::new(clock, name);
        let Outcome::SignedIn { recovery_key, .. } = phone.sign_up(server, &from, &PW) else {
            panic!("not signed up");
        };
        let recovery = recovery_key.expect("a recovery key").expose().to_owned();
        assert_eq!(phone.open(server), None);
        let fields = json!({ "title": "x", "order": "a" });
        assert_eq!(phone.write(server, TASK, fields), None);
        assert_eq!(phone.sync(server), None);
        let (blob, _) = stored(server, &phone);
        let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
        Self {
            phone,
            from,
            to: format!("{name}-moved@example.test"),
            recovery,
            master: Zeroizing::new(master.as_slice().try_into().unwrap()),
            secret: None,
            clock: clock.clone(),
        }
    }

    fn event(&self, code: Option<&str>) -> AccountEvent {
        AccountEvent::ChangeEmail {
            now: self.phone.now(),
            email: self.from.clone(),
            to: self.to.clone(),
            password: PW.as_str().into(),
            code: code.map(Into::into),
            locale: Some("en".to_owned()),
        }
    }

    fn change(&mut self, server: &Server, code: Option<&str>) -> Outcome {
        let event = self.event(code);
        self.phone.account(server, event)
    }

    /// Asks for the code, and reads it from mail number `n` to the new address.
    fn ask(&mut self, server: &Server, n: usize) -> String {
        assert_eq!(
            self.change(server, None),
            Outcome::CodeSent { sent: true },
            "no code"
        );
        code_in(&server.mail_to(&self.to, n))
    }

    fn moved(&self) -> Outcome {
        Outcome::EmailChanged {
            email: self.to.clone(),
        }
    }

    /// The address the server says the account has.
    fn address(&mut self, server: &Server) -> String {
        let now = self.phone.now();
        match self
            .phone
            .account(server, AccountEvent::EmailStatus { now })
        {
            Outcome::EmailStatus {
                email: Some(email), ..
            } => email,
            other => panic!("no address: {other:?}"),
        }
    }

    /// Signs `phone` in at `email`, with the second step when it's on.
    fn sign_in(&self, server: &Server, phone: &mut Phone, email: &str, password: &str) -> Outcome {
        let out = phone.sign_in(server, email, password);
        let (Outcome::TwoStep { challenge }, Some(secret)) = (&out, &self.secret) else {
            return out;
        };
        // Each code works once; the test signs in more often than every half a minute.
        server.exec("update totp_factors set last_step = 0");
        let now = phone.now();
        let event = AccountEvent::TwoStep {
            now,
            challenge: challenge.clone(),
            code: totp_at(secret, step_of(now_ms())).into(),
        };
        phone.account(server, event)
    }

    /// A new device gets in with the password at `email` and reads the task, without the recovery
    /// key; the account's other address gets nobody in.
    fn opens_at(&self, server: &Server, email: &str) {
        let mut fresh = Phone::new(&self.clock, "fresh");
        let out = self.sign_in(server, &mut fresh, email, &PW);
        let Outcome::SignedIn { user_id, .. } = &out else {
            panic!("the password at {email}: {out:?}");
        };
        assert_eq!(*user_id, self.phone.user_id);
        assert_eq!(fresh.open(server), None);
        assert_eq!(fresh.sync(server), None);
        assert_eq!(fresh.title(TASK), Some(json!("x")));
        let other = if email == self.from {
            &self.to
        } else {
            &self.from
        };
        let out = Phone::new(&self.clock, "other").sign_in(server, other, &PW);
        assert_eq!(failed(&out), "invalid_credentials", "{other}");
    }

    /// [`Self::opens_at`]; and this phone still syncs, and a link mailed to `email` sets a new
    /// password with the recovery key, which then opens the data. Last: it ends every session.
    fn still_in(mut self, server: &Server, email: &str) {
        assert_eq!(self.address(server), email);
        assert_eq!(self.phone.sync(server), None);
        self.opens_at(server, email);

        let before = server.mails.as_ref().unwrap().to(email).len();
        let mut fresh = Phone::new(&self.clock, "reset");
        let now = fresh.now();
        let event = AccountEvent::ForgotPassword {
            now,
            email: email.to_owned(),
            locale: None,
        };
        assert_eq!(fresh.account(server, event), Outcome::ResetMailed);
        // (A notice of the change may come in between.)
        let token = (before + 1..before + 4)
            .find_map(|n| {
                let mail = server.mail_to(email, n);
                let (_, rest) = mail.split_once("#token=")?;
                Some(rest.split('&').next().unwrap().to_owned())
            })
            .expect("no reset link");
        server.exec("update totp_factors set last_step = 0");
        let now = fresh.now();
        let code = self.secret.as_ref().map(|s| totp_at(s, step_of(now_ms())));
        let event = AccountEvent::ResetPassword {
            now,
            token: token.as_str().into(),
            email: email.to_owned(),
            password: NEW_PW.as_str().into(),
            recovery_key: Some(self.recovery.as_str().into()),
            start_over: false,
            code: code.map(Into::into),
            passkey: false,
        };
        let out = fresh.account(server, event);
        assert!(matches!(out, Outcome::SignedIn { .. }), "{out:?}");
        let mut last = Phone::new(&self.clock, "last");
        let out = self.sign_in(server, &mut last, email, &NEW_PW);
        assert!(matches!(out, Outcome::SignedIn { .. }), "{out:?}");
        assert_eq!(last.open(server), None);
        assert_eq!(last.sync(server), None);
        assert_eq!(last.title(TASK), Some(json!("x")));
    }

    fn still_in_at_the_old(self, server: &Server) {
        let from = self.from.clone();
        self.still_in(server, &from);
    }

    fn still_in_at_the_new(self, server: &Server) {
        let to = self.to.clone();
        self.still_in(server, &to);
    }

    /// The blob saved once more by another device: the same keys at a newer rev.
    fn touch_keys(&self) -> common::Meanwhile {
        let token = self.phone.token.clone();
        Box::new(move |server| {
            let (_, body) = server.json("GET", "/api/keys", token.as_deref(), Value::Null);
            let (status, body) = server.json("PUT", "/api/keys", token.as_deref(), body);
            assert_eq!(status, 200, "{body}");
        })
    }
}

/// The code from the real mail moves the account; the old address hears of it.
// @feature:account.change-email
#[test]
fn a_mailed_code_moves_the_account() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let mut p = Person::new(&server, &Clock::new(), "one");
    let code = p.ask(&server, 1);
    assert_eq!(p.change(&server, Some(&code)), p.moved());
    assert!(server.mail_to(&p.from, 1).contains(&p.to), "no notice");
    p.still_in_at_the_new(&server);
}

/// The mail server of these tests reads a link wrapped right before a `--` of its random token
/// whole, not as the end of the text.
#[test]
fn a_mail_wrapped_before_dashes_is_read_whole() {
    let mail = "Content-Type: text/plain; charset=utf-8\n\
        Content-Transfer-Encoding: quoted-printable\n\n\
        Set it: http://app.test/#token=3Dw3M=\n--DSU\n\nThe end.\n--k3N1\n\
        Content-Type: text/html\n";
    let text = common::MailCatcher::text(mail);
    assert_eq!(text, "Set it: http://app.test/#token=w3M--DSU\n\nThe end.");
}

/// An account whose password hash and login slot still have todo's labels (the app's former name).
// @feature:account.change-email
#[test]
fn an_old_format_login_moves() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    // Once from the old format straight on, once the change fails first.
    for (name, fails) in [("old", false), ("older", true)] {
        let mut p = Person::new(&server, &clock, name);
        let old = derive_old_login_keys(&p.from, &PW, &LOGIN_KDF).unwrap();
        let hash = server
            .rt
            .block_on(ensydo_server::passwords::hash_password(&old.auth_key))
            .unwrap();
        server.exec(&format!(
            "update users set password_labels = null, login_kdf = null, password_hash = '{hash}' where id = '{}'",
            p.phone.user_id
        ));
        let (blob, rev) = stored(&server, &p.phone);
        let key = old.wrap_key.as_slice();
        let sealed = seal(&mut OsRandom, key, p.master.as_slice(), OLD_AAD_LOGIN).unwrap();
        let UnlockSlot::Login(slot) = blob.passphrase else {
            panic!("not a login slot");
        };
        let passphrase = UnlockSlot::Login(LoginSlot {
            nonce: sealed.nonce,
            ciphertext: sealed.ciphertext,
            labels: None,
            kdf: None,
            ..slot
        });
        put_blob(&server, &p.phone, &KeyBlob { passphrase, ..blob }, rev);

        let code = p.ask(&server, 1);
        if fails {
            let out = p.change(&server, Some(wrong_code(&code)));
            assert_eq!(failed(&out), "wrong_code");
            p.still_in_at_the_old(&server);
        } else {
            assert_eq!(p.change(&server, Some(&code)), p.moved());
            p.still_in_at_the_new(&server);
        }
    }
}

/// Another device saved the keys while the change was on its way: it goes on with the new ones,
/// and the code still counts.
// @feature:account.change-email
#[test]
fn keys_changed_on_another_device_in_between() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let mut p = Person::new(&server, &Clock::new(), "keys");
    let code = p.ask(&server, 1);
    p.phone.before = Some(("/auth/email/change".into(), p.touch_keys()));
    assert_eq!(p.change(&server, Some(&code)), p.moved());
    p.still_in_at_the_new(&server);
}

/// With two-step sign-in on, the second step is still asked at the new address.
// @feature:account.change-email
#[test]
fn with_two_step_on() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let mut p = Person::new(&server, &Clock::new(), "twostep");
    let token = p.phone.token.clone();
    let (status, setup) = server.json("POST", "/api/two-step/setup", token.as_deref(), json!({}));
    assert_eq!(status, 200, "{setup}");
    let secret = decode_base32(setup["secret"].as_str().unwrap());
    let body = json!({ "code": totp_at(&secret, step_of(now_ms())) });
    let (status, body) = server.json("POST", "/api/two-step/confirm", token.as_deref(), body);
    assert_eq!(status, 200, "{body}");
    p.secret = Some(secret);
    let code = p.ask(&server, 1);
    assert_eq!(p.change(&server, Some(&code)), p.moved());
    let out = Phone::new(&p.clock, "asked").sign_in(&server, &p.to, &PW);
    assert!(matches!(out, Outcome::TwoStep { .. }), "{out:?}");
    p.still_in_at_the_new(&server);
}

fn decode_base32(text: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let (mut value, mut bits) = (0u32, 0);
    for c in text.bytes().filter(|c| *c != b'=') {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            _ => c - b'2' + 26,
        };
        value = (value << 5) | u32::from(digit);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((value >> bits) & 0xff).unwrap());
        }
    }
    out
}

/// A wrong code, one past its time, one replaced by a newer: nothing moves, and the right one
/// still does.
// @feature:account.change-email
#[test]
fn a_wrong_or_expired_code_moves_nothing() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let mut p = Person::new(&server, &Clock::new(), "codes");
    let first = p.ask(&server, 1);
    let out = p.change(&server, Some(wrong_code(&first)));
    assert_eq!(failed(&out), "wrong_code");
    p.opens_at(&server, &p.from);
    server.exec("update email_codes set expires_at = now() - interval '1 second'");
    assert_eq!(failed(&p.change(&server, Some(&first))), "expired_code");
    p.opens_at(&server, &p.from);
    let code = p.ask(&server, 2);
    if first != code {
        assert_eq!(failed(&p.change(&server, Some(&first))), "wrong_code");
        p.opens_at(&server, &p.from);
    }
    assert_eq!(p.change(&server, Some(&code)), p.moved());
    p.still_in_at_the_new(&server);

    // Out of tries.
    let mut p = Person::new(&server, &Clock::new(), "tries");
    let code = p.ask(&server, 1);
    for _ in 0..5 {
        let out = p.change(&server, Some(wrong_code(&code)));
        assert_eq!(failed(&out), "wrong_code");
    }
    assert_eq!(failed(&p.change(&server, Some(&code))), "expired_code");
    p.still_in_at_the_old(&server);
}

/// Someone has the address already, or takes it after the code went out.
// @feature:account.change-email
#[test]
fn a_taken_address_moves_nothing() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    let mut p = Person::new(&server, &clock, "wants");
    let to = std::mem::replace(&mut p.to, "neighbour@example.test".into());
    let neighbour = Person::new(&server, &clock, "neighbour");
    assert_eq!(failed(&p.change(&server, None)), "email_taken");
    p.to = to;

    let code = p.ask(&server, 1);
    // Signs up with the address in the last moment.
    let (clock, email) = (clock.clone(), p.to.clone());
    p.phone.before = Some((
        "/auth/email/change".into(),
        Box::new(move |server| {
            let other = format!("other-{}", *PW);
            let out = Phone::new(&clock, "late").sign_up(server, &email, &other);
            assert!(matches!(out, Outcome::SignedIn { .. }), "{out:?}");
        }),
    ));
    assert_eq!(failed(&p.change(&server, Some(&code))), "email_taken");
    p.still_in_at_the_old(&server);
    neighbour.still_in_at_the_old(&server);
}

/// The connection breaks right around the change. Its answer may be all that got lost, so the
/// phone asks for its address afterwards: whichever it is, it opens the data.
// @feature:account.change-email
#[test]
fn a_connection_cut_around_the_change() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    for (name, fault, moves) in [
        ("lost", Fault::LoseAnswer, true),
        ("unsent", Fault::Unsent, false),
        ("unavailable", Fault::Unavailable, false),
        ("twice", Fault::Twice, true),
        ("atonce", Fault::TwiceAtOnce, true),
    ] {
        let mut p = Person::new(&server, &clock, name);
        let code = p.ask(&server, 1);
        p.phone.faults = vec![("/auth/email/change".into(), fault)];
        let out = p.change(&server, Some(&code));
        if fault != Fault::TwiceAtOnce {
            assert!(matches!(out, Outcome::Failed(_)), "{name}: {out:?}");
        }
        assert!(p.phone.faults.is_empty(), "{name}");
        if moves {
            p.still_in_at_the_new(&server);
        } else {
            p.opens_at(&server, &p.from);
            // The code wasn't used: once more.
            assert_eq!(p.change(&server, Some(&code)), p.moved(), "{name}");
            p.still_in_at_the_new(&server);
        }
    }
}

/// The app is killed after each step of the change in turn, and started again.
// @feature:account.change-email
#[test]
fn an_app_killed_at_any_step() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    let (mut stayed, mut moved) = (0, 0);
    for step in 0.. {
        assert!(step < 100, "the change never ends");
        let mut p = Person::new(&server, &clock, &format!("killed{step}"));
        let code = p.ask(&server, 1);
        p.phone.kill_after = Some(step);
        let event = p.event(Some(&code));
        p.phone.run(&server, Event::Account(event));
        let killed = p.phone.killed;
        p.phone.reopen(p.master.clone());
        assert_eq!(p.phone.open(&server), None);
        if p.address(&server) == p.from {
            assert!(killed);
            stayed += 1;
            p.opens_at(&server, &p.from);
            // The same code still finishes it.
            assert_eq!(p.change(&server, Some(&code)), p.moved());
            p.opens_at(&server, &p.to);
        } else {
            moved += 1;
            p.still_in_at_the_new(&server);
        }
        if !killed {
            break;
        }
    }
    assert!(stayed > 0 && moved > 0, "{stayed} {moved}");
}

/// Two devices change the address at the same time, to two addresses: one wins, the other is
/// refused, and the winner's address opens the data.
// @feature:account.change-email
#[test]
fn two_devices_at_once() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    let mut p = Person::new(&server, &clock, "both");
    let first = p.ask(&server, 1);
    let winner = "both-winner@example.test";
    let mut other = Phone::new(&clock, "other");
    p.sign_in(&server, &mut other, &p.from, &PW);
    let from = p.from.clone();
    p.phone.before = Some((
        "/auth/email/change".into(),
        Box::new(move |server| {
            let change = |code: Option<String>, now| AccountEvent::ChangeEmail {
                now,
                email: from.clone(),
                to: winner.to_owned(),
                password: PW.as_str().into(),
                code: code.map(Into::into),
                locale: None,
            };
            let now = other.now();
            let out = other.account(server, change(None, now));
            assert_eq!(out, Outcome::CodeSent { sent: true });
            let code = code_in(&server.mail_to(winner, 1));
            let now = other.now();
            let out = other.account(server, change(Some(code), now));
            assert!(matches!(out, Outcome::EmailChanged { .. }), "{out:?}");
        }),
    ));
    let out = p.change(&server, Some(&first));
    assert!(matches!(out, Outcome::Failed(_)), "{out:?}");
    p.opens_at(&server, winner);
    let to = std::mem::replace(&mut p.to, winner.to_owned());
    let out = Phone::new(&clock, "loser").sign_in(&server, &to, &PW);
    assert_eq!(failed(&out), "invalid_credentials");
    p.still_in_at_the_new(&server);
}

/// The password changes on another device in between: the change from before it is refused.
// @feature:account.change-email
#[test]
fn a_password_changed_in_between() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    let mut p = Person::new(&server, &clock, "password");
    let code = p.ask(&server, 1);
    let mut other = Phone::new(&clock, "other");
    p.sign_in(&server, &mut other, &p.from, &PW);
    let email = p.from.clone();
    p.phone.before = Some((
        "/auth/email/change".into(),
        Box::new(move |server| {
            let now = other.now();
            let event = AccountEvent::ChangePassword {
                now,
                email,
                current: PW.as_str().into(),
                next: NEW_PW.as_str().into(),
            };
            assert_eq!(other.account(server, event), Outcome::PasswordChanged);
        }),
    ));
    let out = p.change(&server, Some(&code));
    assert!(matches!(out, Outcome::Failed(_)), "{out:?}");
    let mut fresh = Phone::new(&clock, "fresh");
    let out = p.sign_in(&server, &mut fresh, &p.from, &NEW_PW);
    assert!(matches!(out, Outcome::SignedIn { .. }), "{out:?}");
    assert_eq!(fresh.open(&server), None);
    assert_eq!(fresh.sync(&server), None);
    assert_eq!(fresh.title(TASK), Some(json!("x")));
    let (blob, _) = stored(&server, &fresh);
    assert!(unwrap_recovery_slot(&blob.recovery, &p.recovery).is_ok());
}

/// A phone that signed in at the old address waits for the recovery key while the account moves
/// (its login slot didn't open): what it derived from the old address mustn't become the login
/// slot, or the new address would sign in and open nothing.
// @feature:account.change-email
#[test]
fn a_sign_in_waiting_for_the_recovery_key_meanwhile() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    // When the waiting phone unlocks: after the change, or in the middle of it.
    for (name, amid) in [("waits", false), ("amid", true)] {
        let mut p = Person::new(&server, &clock, name);
        let code = p.ask(&server, 1);
        // The login slot doesn't open (as after an admin set the password): the waiting phone
        // asks for the recovery key.
        let (blob, rev) = stored(&server, &p.phone);
        let kdf = slot_kdf(&blob);
        let slot = wrap_with_login_key(&mut OsRandom, p.master.as_slice(), &[7; 32], &kdf);
        let locked = KeyBlob {
            passphrase: UnlockSlot::Login(slot.unwrap()),
            ..blob
        };
        put_blob(&server, &p.phone, &locked, rev);
        let mut waiting = Phone::new(&clock, "waiting");
        assert_eq!(
            waiting.sign_in(&server, &p.from, &PW),
            Outcome::NeedsRecoveryKey {
                reason: RecoverReason::PasswordReset
            }
        );
        let now = waiting.now();
        let unlock = AccountEvent::UnlockWithRecoveryKey {
            now,
            recovery_key: p.recovery.as_str().into(),
        };
        if amid {
            p.phone.before = Some((
                "/auth/email/change".into(),
                Box::new(move |server| {
                    let out = waiting.account(server, unlock);
                    assert!(matches!(out, Outcome::SignedIn { .. }), "{out:?}");
                }),
            ));
            assert_eq!(p.change(&server, Some(&code)), p.moved());
        } else {
            assert_eq!(p.change(&server, Some(&code)), p.moved());
            let out = waiting.account(&server, unlock);
            assert_eq!(failed(&out), "reauth_required");
        }
        p.still_in_at_the_new(&server);
    }
}

/// The same with a login slot that isn't there when the change starts (single sign-on's separate
/// passphrase): the change can't tell the server of one, and another device makes it meanwhile.
// @feature:account.change-email
#[test]
fn a_login_slot_made_on_another_device_in_between() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let clock = Clock::new();
    let mut p = Person::new(&server, &clock, "slot");
    let code = p.ask(&server, 1);
    let (blob, rev) = stored(&server, &p.phone);
    let other = new_token();
    let kdf = slot_kdf(&blob);
    let slot = wrap_master_key(&mut OsRandom, p.master.as_slice(), &other, LOGIN_KDF);
    let locked = KeyBlob {
        passphrase: UnlockSlot::Passphrase(slot.unwrap()),
        ..blob
    };
    put_blob(&server, &p.phone, &locked, rev);
    let keys = derive_login_keys(&p.from, &PW, &kdf).unwrap();
    let made = wrap_with_login_key(
        &mut OsRandom,
        p.master.as_slice(),
        keys.wrap_key.as_slice(),
        &kdf,
    )
    .unwrap();
    let made = KeyBlob {
        passphrase: UnlockSlot::Login(made),
        ..locked
    };
    let token = p.phone.token.clone();
    p.phone.before = Some((
        "/auth/email/change".into(),
        Box::new(move |server| {
            let body = json!({ "blob": made, "rev": rev + 1 });
            let (status, body) = server.json("PUT", "/api/keys", token.as_deref(), body);
            assert_eq!(status, 200, "{body}");
        }),
    ));
    assert_eq!(p.change(&server, Some(&code)), p.moved());
    p.still_in_at_the_new(&server);
}
