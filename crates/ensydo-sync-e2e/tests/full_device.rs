//! A device that runs full in the middle of a sync: what it had is kept, what it couldn't store
//! comes again, and nothing is there twice once there's room. The writes of a sync are gone
//! through one by one (`convergence.rs` has the random version, `Run::full`). Needs
//! `TEST_DATABASE_URL`; without it every test passes doing nothing.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::collections::BTreeMap;
use std::sync::LazyLock;

use common::{Clock, Phone, Room, Server, task};
use ensydo_server::auth::new_token;
use serde_json::{Value, json};

static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));

/// What a phone has, without its activity log (each device trims its own), and none of it
/// waiting to be sent.
fn held(phone: &Phone) -> BTreeMap<String, Value> {
    let records = phone.store.all().unwrap().into_iter();
    records
        .map(|r| {
            (
                r.id,
                json!(r.payload.expect("a record that can't be read")),
                r.dirty,
            )
        })
        .filter(|(_, p, _)| p["type"] != "log")
        .map(|(id, p, dirty)| {
            assert!(!dirty, "{id} is still to send: {p}");
            (id, p)
        })
        .collect()
}

/// Syncs until neither has anything more for the other.
fn settle(server: &Server, phones: [&mut Phone; 2]) {
    let [a, b] = phones;
    for _ in 0..2 {
        assert_eq!(a.sync(server), None);
        assert_eq!(b.sync(server), None);
    }
}

fn titled(server: &Server, phone: &mut Phone, id: &str, title: &str) {
    let fields = json!({ "title": title, "order": "a" });
    assert_eq!(phone.write(server, id, fields), None);
}

#[test]
fn a_sync_cut_short_by_a_full_device_catches_up_once_there_is_room() {
    sync_cut_short(Room::None);
}

#[test]
fn a_sync_with_a_write_that_does_not_fit_catches_up_too() {
    sync_cut_short(Room::Some);
}

fn sync_cut_short(left: Room) {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = "ana@example.test";
    let mut laptop = Phone::new(&clock, "laptop");
    laptop.sign_up(&server, email, &PW);
    assert_eq!(laptop.open(&server), None);
    titled(&server, &mut laptop, &task(1), "both change it");
    assert_eq!(laptop.sync(&server), None);
    let mut phone = Phone::new(&clock, "phone");
    phone.sign_in(&server, email, &PW);
    assert_eq!(phone.open(&server), None);
    settle(&server, [&mut laptop, &mut phone]);

    let mut fits = 0;
    loop {
        let n = 10 + 10 * u64::try_from(fits).unwrap();
        clock.advance(60_000);
        titled(&server, &mut laptop, &task(n), "from the laptop");
        titled(&server, &mut laptop, &task(1), &format!("laptop {fits}"));
        assert_eq!(laptop.sync(&server), None);
        clock.advance(1_000);
        titled(&server, &mut phone, &task(n + 1), "from the phone");
        let phones = json!({ "notes": format!("phone {fits}") });
        assert_eq!(phone.write(&server, &task(1), phones), None);

        phone.room = Some((fits, left));
        let unsaved = phone.unsaved;
        let error = phone.sync(&server);
        let cut = phone.unsaved > unsaved;
        // (Never quietly: a sync that couldn't store something says so.)
        let quiet = cut && left == Room::None && error.is_none();
        assert!(!quiet, "after {fits} writes: no error");
        assert_eq!(phone.title(&task(n + 1)), Some(json!("from the phone")));
        phone.room = None;
        phone.full = 0;

        settle(&server, [&mut laptop, &mut phone]);
        let has = held(&phone);
        assert_eq!(has, held(&laptop), "after {fits} writes");
        assert_eq!(has[&task(n)]["fields"]["title"], "from the laptop");
        assert_eq!(has[&task(1)]["fields"]["title"], format!("laptop {fits}"));
        assert_eq!(has[&task(1)]["fields"]["notes"], format!("phone {fits}"));
        if !cut {
            break;
        }
        fits += 1;
    }
    assert!(fits > 3, "a sync with only {fits} writes");
}

#[test]
fn a_first_sync_cut_short_by_a_full_device_catches_up_once_there_is_room() {
    first_sync_cut_short(Room::None);
}

#[test]
fn a_first_sync_with_a_write_that_does_not_fit_catches_up_too() {
    first_sync_cut_short(Room::Some);
}

/// The same for the first sync of a new phone.
fn first_sync_cut_short(left: Room) {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = "ana@example.test";
    let mut laptop = Phone::new(&clock, "laptop");
    laptop.sign_up(&server, email, &PW);
    assert_eq!(laptop.open(&server), None);
    for n in 1..20 {
        titled(&server, &mut laptop, &task(n), &format!("task {n}"));
    }
    assert_eq!(laptop.sync(&server), None);
    let mut fits = 0;
    loop {
        let mut phone = Phone::new(&clock, &format!("phone {fits}"));
        phone.sign_in(&server, email, &PW);
        assert_eq!(phone.open(&server), None);
        phone.room = Some((fits, left));
        let unsaved = phone.unsaved;
        let error = phone.sync(&server);
        let cut = phone.unsaved > unsaved;
        let quiet = cut && left == Room::None && error.is_none();
        assert!(!quiet, "after {fits} writes: no error");
        phone.room = None;
        phone.full = 0;
        settle(&server, [&mut phone, &mut laptop]);
        let has = held(&phone);
        assert_eq!(has, held(&laptop), "after {fits} writes");
        assert_eq!(has[&task(19)]["fields"]["title"], "task 19");
        if !cut {
            break;
        }
        fits += 1;
    }
    assert!(fits > 3, "a first sync with only {fits} writes");
}
