//! A backup restored into an account that went on being used, with the app killed after any step of
//! the restore: nothing is lost, nothing is there twice, and every device ends the same. Needs
//! `TEST_DATABASE_URL`; without it every test passes doing nothing.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use common::{Clock, Phone, Server};
use ensydo_core::Event;
use ensydo_core::features::account::{Event as AccountEvent, Outcome};
use ensydo_kernel::keys::unwrap_recovery_slot;
use ensydo_kernel::merge::Obj;
use ensydo_server::auth::new_token;
use ensydo_types::keys::RecoverySlot;
use serde_json::{Value, json};
use zeroize::Zeroizing;

static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));

/// What the user has: each task's title with where it is and how it stands.
type Held = BTreeMap<String, BTreeSet<String>>;

fn fields(payload: Option<&Obj>) -> Value {
    payload
        .and_then(|p| p.get("fields").cloned())
        .unwrap_or_default()
}

fn kind(payload: Option<&Obj>) -> Option<&str> {
    payload?.get("type")?.as_str()
}

impl Phone {
    fn tell(&mut self, server: &Server, mut event: Value) {
        if event["feature"] != "add" {
            event["now"] = self.now().into();
        }
        let before = self.done.len();
        self.run(server, serde_json::from_value::<Event>(event).unwrap());
        for (call, error) in &self.done[before..] {
            assert_eq!(*error, None, "{call:?}");
        }
    }

    /// The one record of this type whose `field` says `text`.
    fn id_of(&self, wanted: &str, field: &str, text: &str) -> String {
        let all = self.store.all().unwrap();
        let found: Vec<_> = all
            .iter()
            .filter(|r| kind(r.payload.as_ref()) == Some(wanted))
            .filter(|r| fields(r.payload.as_ref())[field] == text)
            .map(|r| r.id.clone())
            .collect();
        assert_eq!(found.len(), 1, "{wanted} {text}: {found:?}");
        found[0].clone()
    }

    fn list(&mut self, server: &Server, name: &str) -> String {
        self.tell(
            server,
            json!({ "feature": "lists", "event": "create", "name": name }),
        );
        self.id_of("list", "name", name)
    }

    fn task(&mut self, server: &Server, list: &str, title: &str) -> String {
        let now = self.now();
        self.tell(
            server,
            json!({ "feature": "add", "event": "add",
                    "input": { "text": title, "ignored": [], "now": now, "note": false },
                    "from": { "from": "list", "id": list } }),
        );
        self.id_of("item", "title", title)
    }

    fn tasks(&mut self, server: &Server, event: &str, id: &str) {
        self.tell(
            server,
            json!({ "feature": "batch", "event": event, "ids": [id] }),
        );
    }

    /// Every task as it stands, and every list that isn't in the trash, by title. Two of the same
    /// title show as `×2`.
    fn held(&self) -> Held {
        let all = self.store.all().unwrap();
        let lists: BTreeMap<&str, Value> = all
            .iter()
            .filter(|r| kind(r.payload.as_ref()) == Some("list"))
            .map(|r| (r.id.as_str(), fields(r.payload.as_ref())))
            .collect();
        let mut counted: BTreeMap<(String, String), usize> = BTreeMap::new();
        for (id, f) in &lists {
            let name = f["name"].as_str().unwrap_or_default().to_owned();
            let state = if f["deletedAt"].is_string() {
                "trash"
            } else {
                "list"
            };
            assert!(!id.is_empty());
            *counted.entry((name, state.to_owned())).or_default() += 1;
        }
        for r in &all {
            if kind(r.payload.as_ref()) != Some("item") {
                continue;
            }
            let f = fields(r.payload.as_ref());
            let list = lists
                .get(r.space_id.as_str())
                .map_or("no list", |l| l["name"].as_str().unwrap_or_default());
            let state = match (f["deletedAt"].is_string(), f["completedAt"].is_string()) {
                (true, _) => "trash",
                (false, true) => "done",
                _ => "open",
            };
            let title = f["title"].as_str().unwrap_or_default().to_owned();
            *counted
                .entry((title, format!("{state} in {list}")))
                .or_default() += 1;
        }
        let mut held = Held::new();
        for ((name, state), n) in counted {
            let state = if n == 1 {
                state
            } else {
                format!("{state} ×{n}")
            };
            held.entry(name).or_default().insert(state);
        }
        held
    }

    fn write_backup(&mut self, server: &Server) {
        let now = self.now();
        let out = self.account(
            server,
            AccountEvent::WriteBackup {
                now,
                local: false,
                manifest: "m".into(),
                records: "r".into(),
            },
        );
        assert!(
            matches!(out, Outcome::BackupWritten { skipped: 0, .. }),
            "{out:?}"
        );
    }

    fn restore_event(&self, key: &str) -> AccountEvent {
        AccountEvent::RestoreBackup {
            now: self.now(),
            manifest: "m".into(),
            records: "r".into(),
            recovery_key: key.into(),
            sync: true,
        }
    }
}

/// `titles` with `n` behind each, as they stand.
fn round(n: usize, there: &[(&str, &str)]) -> Vec<(String, String)> {
    there
        .iter()
        .map(|(title, state)| (format!("{title} {n}"), state.replace('#', &n.to_string())))
        .collect()
}

fn expect(held: &Held, want: &[(String, String)], at: &str) {
    for (title, state) in want {
        let is = held.get(title).cloned().unwrap_or_default();
        assert_eq!(is, BTreeSet::from([state.clone()]), "{title}, {at}");
    }
}

/// `offline`: the phone has no server from the restore until it's started again.
fn killed_at_any_step(offline: bool) {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut phone = Phone::new(&clock, "phone");
    let email = "backup@example.test";
    let Outcome::SignedIn { recovery_key, .. } = phone.sign_up(&server, email, &PW) else {
        panic!("not signed up");
    };
    let key = recovery_key.expect("a recovery key").expose().to_owned();
    assert_eq!(phone.open(&server), None);
    phone.tell(
        &server,
        json!({ "feature": "lists", "event": "ensureInbox" }),
    );
    assert_eq!(phone.sync(&server), None);
    let mut other = Phone::new(&clock, "other");
    let signed = other.sign_in(&server, email, &PW);
    assert!(matches!(signed, Outcome::SignedIn { .. }), "{signed:?}");
    assert_eq!(other.open(&server), None);

    // Was there before the restore and changed since the backup: stays as it is now.
    let stays = [
        ("Home", "list"),
        ("Renamed since", "open in Home #"),
        ("Untouched", "open in Home #"),
        ("Done since", "done in Home #"),
        ("In the trash", "trash in Home #"),
        ("Newer", "open in Home #"),
    ];
    // Deleted for good since the backup.
    let gone = [
        ("Deleted", "open in Home #"),
        ("Trip", "list"),
        ("Train", "open in Trip #"),
        ("Hotel", "done in Trip #"),
    ];
    let mut cut = 0;
    for step in 0.. {
        assert!(step < 400, "the restore never ends");
        let n = step;
        let home = phone.list(&server, &format!("Home {n}"));
        let trip = phone.list(&server, &format!("Trip {n}"));
        phone.task(&server, &home, &format!("Untouched {n}"));
        let renamed = phone.task(&server, &home, &format!("Before {n}"));
        let done = phone.task(&server, &home, &format!("Done since {n}"));
        let trash = phone.task(&server, &home, &format!("In the trash {n}"));
        let deleted = phone.task(&server, &home, &format!("Deleted {n}"));
        phone.task(&server, &trip, &format!("Train {n}"));
        let hotel = phone.task(&server, &trip, &format!("Hotel {n}"));
        phone.tasks(&server, "complete", &hotel);
        assert_eq!(phone.sync(&server), None);
        phone.write_backup(&server);

        phone.tell(
            &server,
            json!({ "feature": "sync", "event": "write",
                    "record": { "spaceId": home, "id": renamed, "keyId": "" },
                    "fields": { "title": format!("Renamed since {n}") } }),
        );
        phone.tasks(&server, "complete", &done);
        phone.tasks(&server, "trash", &trash);
        phone.tasks(&server, "trash", &deleted);
        phone.tell(
            &server,
            json!({ "feature": "history", "event": "purgeItems", "ids": [deleted] }),
        );
        phone.tell(
            &server,
            json!({ "feature": "lists", "event": "trash", "id": trip }),
        );
        phone.tell(
            &server,
            json!({ "feature": "history", "event": "purgeList", "id": trip }),
        );
        phone.task(&server, &home, &format!("Newer {n}"));
        // Every other time the server knows of it before the restore.
        if step % 2 == 0 {
            assert_eq!(phone.sync(&server), None);
        }
        let (stays, gone) = (round(n, &stays), round(n, &gone));
        let held = phone.held();
        expect(&held, &stays, "before the restore");
        for (title, _) in &gone {
            assert!(!held.contains_key(title), "{title}, before the restore");
        }

        phone.offline = offline;
        phone.kill_after_writes = Some(step);
        let event = phone.restore_event(&key);
        phone.run(&server, Event::Account(event));
        let killed = phone.killed;
        phone.offline = false;
        let slot: Value = serde_json::from_slice(&phone.disk["m"]).unwrap();
        let slot: RecoverySlot = serde_json::from_value(slot["recovery"].clone()).unwrap();
        let master = unwrap_recovery_slot(&slot, &key).unwrap();
        phone.reopen(Zeroizing::new(master.as_slice().try_into().unwrap()));
        assert_eq!(phone.open(&server), None);
        let at = format!("cut off after {step}");
        expect(&phone.held(), &stays, &at);

        // It may be a while until the backup is put in again: the devices sync what's there.
        for _ in 0..2 {
            assert_eq!(phone.sync(&server), None, "{at}");
            assert_eq!(other.sync(&server), None, "{at}");
        }
        let held = phone.held();
        expect(&held, &stays, &at);
        assert_eq!(other.held(), held, "the other device, {at}");

        let event = phone.restore_event(&key);
        let out = phone.account(&server, event);
        let Outcome::Restored { in_drafts: 0, .. } = out else {
            panic!("{at}: {out:?}");
        };
        for _ in 0..2 {
            assert_eq!(phone.sync(&server), None, "{at}");
            assert_eq!(other.sync(&server), None, "{at}");
        }
        let held = phone.held();
        expect(&held, &stays, &format!("restored again, {at}"));
        expect(&held, &gone, &format!("restored again, {at}"));
        assert_eq!(other.held(), held, "the other device, restored again, {at}");
        if !killed {
            break;
        }
        cut += 1;
    }
    assert!(cut >= 6, "{cut}");
}

// @feature:backup.restore
#[test]
fn a_restore_killed_at_any_step_loses_and_doubles_nothing() {
    killed_at_any_step(false);
}

// @feature:backup.restore
#[test]
fn a_restore_killed_offline_loses_and_doubles_nothing() {
    killed_at_any_step(true);
}
