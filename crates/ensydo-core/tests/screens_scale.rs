//! A change to a large account costs the screens what it costs in a small one (iwSTm6K1): with
//! Today, a list and a task's card shown, a task changed and read again, and every record read
//! again with one changed (as after a sync), take about as long at 2,000 tasks as at 20,000. CI's
//! `shim` job runs it in release (`cargo test --release -p ensydo-core --features screens --test
//! screens_scale`); a debug build skips it. `-- --ignored --nocapture` prints the times at 300 to
//! 50,000 tasks.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a scale check times itself and prints what it measured; a panic fails it"
)]

use std::time::Instant;

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const LISTS: usize = 40;
const ROUNDS: usize = 12;

fn record(id: &str, space: &str, payload: &Value, rev: u64) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev,
        synced: None,
        pending: None,
    }
}

/// Task `t`, its title `title`: a third done, one in four with a start: the first 160 around
/// today (Today shows as many at every size), the others next year.
fn task(t: usize, title: &str, rev: u64) -> LocalRecord {
    let date = if t < 160 {
        format!("2026-12-{:02}", 10 + t % 10)
    } else {
        format!("2027-{:02}-{:02}", 1 + t % 12, 1 + t % 28)
    };
    let start = t
        .is_multiple_of(4)
        .then(|| json!({ "date": date, "time": null }));
    let done = (t % 3 == 1).then(|| format!("2026-12-{:02}T10:00:00.000Z", 1 + t % 14));
    record(
        &format!("task{t}"),
        // (List 0, the one shown, keeps 50 tasks: an account grows by its lists.)
        &format!(
            "list{}",
            if t < 50 * LISTS {
                t % LISTS
            } else {
                1 + t % (LISTS - 1)
            }
        ),
        &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "kind": "task", "title": title, "order": format!("b{t:07}"),
                             "start": start, "completedAt": done } }),
        rev,
    )
}

fn account(tasks: usize) -> Vec<LocalRecord> {
    let mut records: Vec<LocalRecord> = (0..LISTS)
        .map(|l| {
            let id = format!("list{l}");
            record(
                &id,
                &id,
                &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                         "fields": { "name": format!("List {l}"), "order": format!("a{l:03}") } }),
                1,
            )
        })
        .collect();
    records.extend((0..tasks).map(|t| task(t, &format!("Task {t}"), 1)));
    records
}

fn start() -> Event {
    Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
    })
}

fn asked(requests: &[Request]) -> (u32, StorageOp) {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .unwrap()
}

/// Today, list 0 and task 0's card.
fn shown() -> Vec<ScreenKey> {
    vec![
        ScreenKey::Today,
        ScreenKey::List {
            id: "list0".into(),
            look: screens::list::ListLook::default(),
        },
        ScreenKey::Task { id: "task0".into() },
    ]
}

/// A core loaded with `tasks` tasks, showing `keys`.
fn loaded(tasks: usize, keys: Vec<ScreenKey>) -> (Core, Vec<LocalRecord>) {
    let mut core = Core::new();
    let (id, _) = asked(&core.update(start()));
    for key in keys {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    let records = account(tasks);
    core.resolve(
        id,
        Answer::Records {
            records: records.clone(),
        },
    )
    .unwrap();
    (core, records)
}

/// The fastest of `ROUNDS` (µs): what it costs, without the runner's noise.
fn fastest(mut round: impl FnMut(usize)) -> f64 {
    (0..ROUNDS)
        .map(|i| {
            let t0 = Instant::now();
            round(i);
            t0.elapsed().as_secs_f64() * 1e6
        })
        .fold(f64::INFINITY, f64::min)
}

/// A task of list 0 retitled and read again; every record read again with one retitled.
fn times(tasks: usize, keys: Vec<ScreenKey>) -> (f64, f64) {
    let (mut core, mut records) = loaded(tasks, keys);
    let mut rev = 1;
    let change = fastest(|i| {
        rev += 1;
        let (id, op) = asked(&core.update(Event::Screens(screens::Event::Changed {
            ids: vec!["task40".into()],
        })));
        assert_eq!(
            op,
            StorageOp::GetMany {
                ids: vec!["task40".into()]
            }
        );
        core.resolve(
            id,
            Answer::Many {
                records: vec![Some(task(40, &format!("Changed {i}"), rev))],
            },
        )
        .unwrap();
    });
    // (Timed from the answer: the records' copy for it isn't the core's work.)
    let mut reload = f64::INFINITY;
    for i in 0..ROUNDS {
        rev += 1;
        if let Some(r) = records.get_mut(LISTS + 80) {
            *r = task(80, &format!("Synced {i}"), rev);
        }
        let (id, op) = asked(&core.update(start()));
        assert_eq!(op, StorageOp::All);
        let answer = Answer::Records {
            records: records.clone(),
        };
        let t0 = Instant::now();
        core.resolve(id, answer).unwrap();
        reload = reload.min(t0.elapsed().as_secs_f64() * 1e6);
    }
    (change, reload)
}

#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn a_change_costs_the_screens_the_same_at_2k_and_20k_tasks() {
    let (change2, reload2) = times(2_000, shown());
    let (change20, reload20) = times(20_000, shown());
    println!("change {change2:.0} → {change20:.0} µs, reload {reload2:.0} → {reload20:.0} µs");
    assert!(
        change20 <= 2.0 * change2 + 300.0,
        "a change: {change2:.0} µs at 2,000 tasks, {change20:.0} µs at 20,000"
    );
}

#[test]
#[ignore = "a measurement: run with --release --ignored --nocapture"]
fn a_change_to_the_screens_by_account_size() {
    for keys in [vec![], shown()]
        .into_iter()
        .chain(shown().into_iter().map(|k| vec![k]))
    {
        for tasks in [300, 2_000, 20_000, 50_000] {
            let (change, reload) = times(tasks, keys.clone());
            println!(
                "{:?} {tasks:>6} tasks: change {change:>8.0} µs, reload {reload:>9.0} µs",
                keys.first()
            );
        }
    }
}
