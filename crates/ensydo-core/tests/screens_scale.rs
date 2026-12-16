//! A change to a large account costs the screens what it costs in a small one (iwSTm6K1): with
//! Today, a list, a task's card, Upcoming, Browse, a search, Someday, a saved filter, Notes and
//! the calendar's month shown, a task changed and read again takes about as long at 2,000 tasks as at 20,000 (the
//! screens it can't concern keep their models; those it does pick only from its list again).
//! Every record read again with one changed (as after a sync) is timed too. CI's `shim` job runs
//! it in release (`cargo test --release -p ensydo-core --features screens --test screens_scale`);
//! a debug build skips it. `-- --ignored --nocapture` prints each screen alone at 2,000 and 20,000
//! tasks (`HUGE=1`: all in one list; `ONLY=<key>`, `SIZES=<n,n>`, `CHANGE=<task>`), with the JSON the shell reads.
//! A screen that shows every task (Anytime, a list of thousands) still costs what it shows.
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
/// today (Today and the month show as many at every size), the others next year from February
/// (past the month's last week).
/// `huge`: every task in list 0 (one huge list, as an Inbox can be).
fn task_in(t: usize, title: &str, rev: u64, huge: bool) -> LocalRecord {
    let date = if t < 160 {
        format!("2026-12-{:02}", 10 + t % 10)
    } else {
        format!("2027-{:02}-{:02}", 2 + t % 11, 1 + t % 28)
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
            if huge {
                0
            } else if t < 50 * LISTS {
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

fn account(tasks: usize, huge: bool) -> Vec<LocalRecord> {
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
    records.push(record(
        "filter0",
        "list0",
        &json!({ "type": "filter", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "name": "List 0", "order": "a0",
                             "rules": { "tags": [], "lists": ["list0"], "priorities": [], "status": "open" } } }),
        1,
    ));
    records.extend((0..tasks).map(|t| task_in(t, &format!("Task {t}"), 1, huge)));
    records
}

/// `start` sent and the kept screens' read answered (nothing kept): the requests that follow, the
/// read of every record among them.
fn started(core: &mut Core, start: Event) -> Vec<Request> {
    let out = core.update(start);
    let id = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap();
    core.resolve(id, Answer::Meta { value: None }).unwrap()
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
        email: None,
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

/// The screens the check shows.
fn shown() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    vec![
        ScreenKey::Today,
        ScreenKey::List {
            id: "list0".into(),
            look: look(),
        },
        ScreenKey::Task { id: "task0".into() },
        ScreenKey::Upcoming,
        ScreenKey::Browse,
        ScreenKey::Search {
            query: "Task 1".into(),
        },
        ScreenKey::View {
            view: screens::views::ViewKind::Someday,
            look: look(),
        },
        ScreenKey::View {
            view: screens::views::ViewKind::Filter {
                id: "filter0".into(),
            },
            look: look(),
        },
        ScreenKey::Notes { look: look() },
        ScreenKey::Calendar { month: None },
    ]
}

/// A core loaded with `tasks` tasks, showing `keys`.
fn loaded(tasks: usize, keys: Vec<ScreenKey>, huge: bool) -> (Core, Vec<LocalRecord>) {
    let mut core = Core::new();
    let (id, _) = asked(&started(&mut core, start()));
    for key in keys {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    let records = account(tasks, huge);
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

/// What a change and a reload cost (µs).
struct Times {
    /// A task of list 0 retitled and read again.
    change: f64,
    /// The changed screens written out for the shell, as `publish` does (a long one by its
    /// window).
    publish: f64,
    /// Every record read again with one retitled.
    reload: f64,
}

fn times(tasks: usize, keys: Vec<ScreenKey>) -> Times {
    times_in(tasks, keys, false, 40)
}

/// [`times`]; `huge`: every task in list 0.
fn times_in(tasks: usize, keys: Vec<ScreenKey>, huge: bool, changed: usize) -> Times {
    let task_id = format!("task{changed}");
    let (mut core, mut records) = loaded(tasks, keys, huge);
    let mut rev = 1;
    let mut told = Vec::new();
    let change = fastest(|i| {
        rev += 1;
        let (id, op) = asked(&core.update(Event::Screens(screens::Event::Changed {
            ids: vec![task_id.clone()],
        })));
        assert_eq!(
            op,
            StorageOp::GetMany {
                ids: vec![task_id.clone()]
            }
        );
        told = core
            .resolve(
                id,
                Answer::Many {
                    records: vec![Some(task_in(changed, &format!("Changed {i}"), rev, huge))],
                },
            )
            .unwrap();
    });
    let changed: Vec<ScreenKey> = told
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect();
    let publish = fastest(|_| {
        for key in &changed {
            std::hint::black_box(core.screens().shell_json(key).unwrap().unwrap());
        }
    });
    // (Timed from the answer: the records' copy for it isn't the core's work.)
    let mut reload = f64::INFINITY;
    for i in 0..ROUNDS {
        rev += 1;
        if let Some(r) = records.get_mut(LISTS + 81) {
            *r = task_in(80, &format!("Synced {i}"), rev, huge);
        }
        let (id, op) = asked(&started(&mut core, start()));
        assert_eq!(op, StorageOp::All);
        let answer = Answer::Records {
            records: records.clone(),
        };
        let t0 = Instant::now();
        core.resolve(id, answer).unwrap();
        reload = reload.min(t0.elapsed().as_secs_f64() * 1e6);
    }
    Times {
        change,
        publish,
        reload,
    }
}

#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn a_change_costs_the_screens_the_same_at_2k_and_20k_tasks() {
    let small = times(2_000, shown());
    let large = times(20_000, shown());
    let (change2, change20) = (small.change, large.change);
    println!(
        "change {change2:.0} → {change20:.0} µs, its JSON {:.0} → {:.0} µs, reload {:.0} → {:.0} µs",
        small.publish, large.publish, small.reload, large.reload
    );
    assert!(
        change20 <= 2.0 * change2 + 300.0,
        "a change: {change2:.0} µs at 2,000 tasks, {change20:.0} µs at 20,000"
    );
}

/// Every screen measured, one at a time.
fn every() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    vec![
        ScreenKey::Today,
        ScreenKey::List {
            id: "list0".into(),
            look: look(),
        },
        ScreenKey::Task { id: "task0".into() },
        ScreenKey::Upcoming,
        ScreenKey::Browse,
        ScreenKey::Search {
            query: "Task 1".into(),
        },
        ScreenKey::View {
            view: screens::views::ViewKind::Anytime,
            look: look(),
        },
        ScreenKey::View {
            view: screens::views::ViewKind::Someday,
            look: look(),
        },
        ScreenKey::View {
            view: screens::views::ViewKind::Filter {
                id: "filter0".into(),
            },
            look: look(),
        },
        ScreenKey::Notes { look: look() },
        ScreenKey::Calendar { month: None },
    ]
}

#[test]
#[ignore = "a measurement: run with --release --ignored --nocapture"]
fn a_change_to_the_screens_by_account_size() {
    let huge = std::env::var("HUGE").is_ok();
    let only = std::env::var("ONLY").unwrap_or_default();
    let changed = std::env::var("CHANGE")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(40);
    let sizes: Vec<usize> = std::env::var("SIZES").map_or_else(
        |_| vec![2_000, 20_000],
        |s| s.split(',').filter_map(|n| n.parse().ok()).collect(),
    );
    for key in every()
        .into_iter()
        .filter(|k| format!("{k:?}").contains(&only))
    {
        for &tasks in &sizes {
            let t = times_in(tasks, vec![key.clone()], huge, changed);
            println!(
                "{key:?} {tasks:>6}{}: change {:>8.0} µs, publish {:>8.0} µs, reload {:>9.0} µs",
                if huge { " in one list" } else { "" },
                t.change,
                t.publish,
                t.reload
            );
        }
    }
}
