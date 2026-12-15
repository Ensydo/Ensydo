//! Scenarios: the native core on SQLite, several devices and people, against the real server.
//! Needs `TEST_DATABASE_URL`; without it every test passes doing nothing.

mod common;

use common::{Clock, Device, Fault, Server, assert_converged, task};
use serde_json::json;

#[test]
fn two_devices_of_one_person_converge() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);

    assert_eq!(phone.add(&mut server, &task(1), "A"), None);
    assert_eq!(phone.add(&mut server, &task(2), "B"), None);
    phone.synced(&mut server);
    assert_eq!(phone.dirty(), 0);
    laptop.synced(&mut server);
    assert_eq!(laptop.payloads(), phone.payloads());
    assert_eq!(laptop.field(&task(1), "title"), Some(json!("A")));

    // And back: an edit on the laptop reaches the phone.
    assert_eq!(
        laptop.write(&mut server, &task(2), json!({ "title": "B2" })),
        None
    );
    laptop.synced(&mut server);
    phone.synced(&mut server);
    assert_eq!(phone.field(&task(2), "title"), Some(json!("B2")));
    assert_eq!(laptop.payloads(), phone.payloads());
}

/// Per field, the later edit wins (HLC), on both devices; edits of different fields both stay.
#[test]
fn concurrent_edits_merge_per_field() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);
    assert_eq!(phone.add(&mut server, &task(1), "start"), None);
    phone.synced(&mut server);
    laptop.synced(&mut server);

    // Both offline from each other: the phone edits first, the laptop later.
    assert_eq!(
        phone.write(
            &mut server,
            &task(1),
            json!({ "title": "phone", "body": "from the phone" }),
        ),
        None
    );
    assert_eq!(
        laptop.write(
            &mut server,
            &task(1),
            json!({ "title": "laptop", "order": "b0" }),
        ),
        None
    );
    // The earlier edit reaches the server first, then the later one, then the first device
    // hears of it.
    phone.synced(&mut server);
    laptop.synced(&mut server);
    phone.synced(&mut server);
    for d in [&phone, &laptop] {
        assert_eq!(
            d.field(&task(1), "title"),
            Some(json!("laptop")),
            "{}",
            d.name
        );
        assert_eq!(
            d.field(&task(1), "body"),
            Some(json!("from the phone")),
            "{}",
            d.name
        );
        assert_eq!(d.field(&task(1), "order"), Some(json!("b0")), "{}", d.name);
    }
    assert_converged(&[&phone, &laptop]);

    // The other way round: the later edit reaches the server first.
    assert_eq!(
        phone.write(&mut server, &task(1), json!({ "title": "phone 2" })),
        None
    );
    assert_eq!(
        laptop.write(&mut server, &task(1), json!({ "title": "laptop 2" })),
        None
    );
    laptop.synced(&mut server);
    phone.synced(&mut server);
    laptop.synced(&mut server);
    for d in [&phone, &laptop] {
        assert_eq!(
            d.field(&task(1), "title"),
            Some(json!("laptop 2")),
            "{}",
            d.name
        );
    }
    assert_converged(&[&phone, &laptop]);
}

/// A device offline for many changes loses none and duplicates none when it's back, while the
/// other device kept editing the same tasks.
#[test]
fn a_long_offline_device_catches_up() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);
    for n in 1..=5 {
        assert_eq!(phone.add(&mut server, &task(n), &format!("task {n}")), None);
    }
    phone.synced(&mut server);
    laptop.synced(&mut server);

    phone.offline = true;
    for n in 6..=60 {
        assert_eq!(
            phone.add(&mut server, &task(n), &format!("offline {n}")),
            None
        );
    }
    for n in 1..=5 {
        assert_eq!(
            phone.write(
                &mut server,
                &task(n),
                json!({ "body": format!("phone note {n}") }),
            ),
            None
        );
    }
    for _ in 0..3 {
        assert!(phone.sync(&mut server).is_some(), "an offline sync fails");
    }
    for n in 1..=5 {
        assert_eq!(
            laptop.write(
                &mut server,
                &task(n),
                json!({ "title": format!("renamed {n}") }),
            ),
            None
        );
        laptop.synced(&mut server);
    }
    clock.advance(3_600_000);

    phone.offline = false;
    phone.synced(&mut server);
    laptop.synced(&mut server);
    assert_converged(&[&phone, &laptop]);
    assert_eq!(laptop.payloads().len(), 60);
    for n in 1..=5 {
        assert_eq!(
            laptop.field(&task(n), "title"),
            Some(json!(format!("renamed {n}")))
        );
        assert_eq!(
            laptop.field(&task(n), "body"),
            Some(json!(format!("phone note {n}")))
        );
    }
    assert_eq!(
        server.count("select count(*) from records"),
        60,
        "one row per task on the server"
    );
}

/// Signing in on a new device pulls everything, edits included; a device restarted over its
/// store carries on where it was.
#[test]
fn a_new_device_pulls_everything() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    for n in 1..=250 {
        assert_eq!(phone.add(&mut server, &task(n), &format!("task {n}")), None);
    }
    for n in (1..=250).step_by(7) {
        assert_eq!(
            phone.write(
                &mut server,
                &task(n),
                json!({ "completedAt": "2026-12-15T10:00:00.000Z" }),
            ),
            None
        );
    }
    phone.synced(&mut server);

    let mut tablet = Device::sign_in(&mut server, &ana, "tablet", &clock);
    tablet.synced(&mut server);
    assert_converged(&[&phone, &tablet]);
    assert_eq!(tablet.payloads().len(), 250);

    tablet.restart(&mut server);
    assert_eq!(
        tablet.write(&mut server, &task(3), json!({ "title": "after a restart" })),
        None
    );
    tablet.synced(&mut server);
    phone.synced(&mut server);
    assert_eq!(
        phone.field(&task(3), "title"),
        Some(json!("after a restart"))
    );
    assert_converged(&[&phone, &tablet]);
}

/// The server crashes mid-sync (after the pull, before the push) and starts again: the sync
/// fails, the next one pushes, nothing is lost.
#[test]
fn a_server_restart_mid_sync() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);
    assert_eq!(phone.add(&mut server, &task(1), "before"), None);
    phone.synced(&mut server);

    assert_eq!(phone.add(&mut server, &task(2), "during"), None);
    phone.faults.push(("/sync/push".into(), Fault::Crash));
    assert!(
        phone.sync(&mut server).is_some(),
        "the push found no server"
    );
    assert_eq!(phone.dirty(), 1);
    server.up();
    phone.synced(&mut server);
    laptop.synced(&mut server);
    assert_converged(&[&phone, &laptop]);
    assert_eq!(laptop.payloads().len(), 2);

    // A restart between two devices' syncs changes nothing either.
    assert_eq!(
        laptop.write(&mut server, &task(1), json!({ "title": "after" })),
        None
    );
    laptop.synced(&mut server);
    server.restart();
    phone.synced(&mut server);
    assert_eq!(phone.field(&task(1), "title"), Some(json!("after")));
    assert_converged(&[&phone, &laptop]);
}

/// The server took a push but its answer was lost: the device pushes again and the server
/// keeps one copy of each record, with the device's latest edit.
#[test]
fn a_push_whose_answer_was_lost() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);

    // A new record (create_only) and an edit (base_seq) whose answers both get lost.
    assert_eq!(phone.add(&mut server, &task(1), "one"), None);
    phone.synced(&mut server);
    assert_eq!(phone.add(&mut server, &task(2), "two"), None);
    assert_eq!(
        phone.write(&mut server, &task(1), json!({ "title": "one, edited" })),
        None
    );
    phone.faults.push(("/sync/push".into(), Fault::LoseAnswer));
    assert!(phone.sync(&mut server).is_some());
    // Edited again before the retry.
    assert_eq!(
        phone.write(&mut server, &task(2), json!({ "title": "two, edited" })),
        None
    );
    phone.synced(&mut server);
    laptop.synced(&mut server);
    assert_converged(&[&phone, &laptop]);
    assert_eq!(laptop.field(&task(1), "title"), Some(json!("one, edited")));
    assert_eq!(laptop.field(&task(2), "title"), Some(json!("two, edited")));
    assert_eq!(server.count("select count(*) from records"), 2);
}

/// Two people's data stay apart: each one's devices see only their own tasks.
#[test]
fn people_see_only_their_own_tasks() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let bob = server.sign_up("bob");
    let mut ana_phone = Device::sign_in(&mut server, &ana, "ana-phone", &clock);
    let mut bob_phone = Device::sign_in(&mut server, &bob, "bob-phone", &clock);
    let mut bob_laptop = Device::sign_in(&mut server, &bob, "bob-laptop", &clock);
    assert_eq!(ana_phone.add(&mut server, &task(1), "ana's"), None);
    assert_eq!(bob_phone.add(&mut server, &task(2), "bob's"), None);
    for d in [&mut ana_phone, &mut bob_phone, &mut bob_laptop] {
        d.synced(&mut server);
    }
    bob_phone.synced(&mut server);
    assert_converged(&[&bob_phone, &bob_laptop]);
    assert_eq!(bob_laptop.payloads().keys().collect::<Vec<_>>(), [&task(2)]);
    assert_eq!(ana_phone.payloads().keys().collect::<Vec<_>>(), [&task(1)]);
}

/// Deleting the account removes it from the server; its other device's next sync is refused,
/// and the device keeps what it holds (the app works without a server).
#[test]
fn deleting_the_account() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    // The first account is the instance's admin, which can't go while it's the only one.
    let _admin = server.sign_up("admin");
    let ana = server.sign_up("ana");
    let bob = server.sign_up("bob");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);
    let mut bob_phone = Device::sign_in(&mut server, &bob, "bob-phone", &clock);
    assert_eq!(phone.add(&mut server, &task(1), "mine"), None);
    phone.synced(&mut server);
    laptop.synced(&mut server);
    assert_eq!(bob_phone.add(&mut server, &task(2), "bob's"), None);
    bob_phone.synced(&mut server);

    let (status, body) = server.json(
        "POST",
        "/api/me/delete",
        Some(&phone.token),
        json!({ "password": Server::auth_key(&ana), "lists": [] }),
    );
    assert!(status == 200 || status == 204, "delete: {status} {body}");
    let user = &ana.user_id;
    assert_eq!(
        server.count(&format!(
            "select count(*) from records where space_id = '{user}'"
        )),
        0
    );
    assert_eq!(
        server.count(&format!("select count(*) from users where id = '{user}'")),
        0
    );

    assert_eq!(
        laptop.write(
            &mut server,
            &task(1),
            json!({ "title": "after the deletion" }),
        ),
        None
    );
    let error = laptop.sync(&mut server);
    assert!(
        error.as_deref().is_some_and(|e| e.contains("401")),
        "a deleted account's sync is refused: {error:?}"
    );
    assert_eq!(
        laptop.field(&task(1), "title"),
        Some(json!("after the deletion"))
    );
    // Bob's data is untouched.
    bob_phone.synced(&mut server);
    assert_eq!(bob_phone.payloads().len(), 1);
    assert_eq!(server.count("select count(*) from records"), 1);
}

/// Un-completing a task (`completedAt: null`) wins over completing it earlier on another device
/// that syncs later: the null is a value with its time, not a removed field (IGMn60S7).
#[test]
fn un_completing_wins_over_an_older_completion() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let mut phone = Device::sign_in(&mut server, &ana, "phone", &clock);
    let mut laptop = Device::sign_in(&mut server, &ana, "laptop", &clock);
    assert_eq!(phone.add(&mut server, &task(1), "a task"), None);
    phone.synced(&mut server);
    laptop.synced(&mut server);

    assert_eq!(
        laptop.write(
            &mut server,
            &task(1),
            json!({ "completedAt": "2026-12-15T10:00:00.000Z" }),
        ),
        None
    );
    assert_eq!(
        phone.write(
            &mut server,
            &task(1),
            json!({ "completedAt": "2026-12-15T11:00:00.000Z" }),
        ),
        None
    );
    phone.synced(&mut server);
    assert_eq!(
        phone.write(&mut server, &task(1), json!({ "completedAt": null })),
        None
    );
    phone.synced(&mut server);
    laptop.synced(&mut server);
    phone.synced(&mut server);
    for d in [&phone, &laptop] {
        assert_eq!(
            d.field(&task(1), "completedAt"),
            Some(json!(null)),
            "{}",
            d.name
        );
    }
    assert_converged(&[&phone, &laptop]);
}
