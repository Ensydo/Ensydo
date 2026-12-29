//! A change to a large account costs the screens what it costs in a small one (iwSTm6K1): with
//! Today, a list, a task's card, Upcoming, Browse, a search, Someday, a saved filter, Notes and
//! the calendar's month shown, a task changed and read again takes about as long at 2,000 tasks as at 20,000 (the
//! screens it can't concern keep their models; those it does pick only from its list again).
//! Every record read again with one changed (as after a sync) is timed too. CI's `shim` job runs
//! it in release (`cargo test --release -p ensydo-core --features screens --test screens_scale`);
//! a debug build skips it. `-- --ignored --nocapture` prints each screen alone at 2,000 and 20,000
//! tasks (`HUGE=1`: all in one list; `ONLY=<key>`, `PERF_SIZES=<n,n>`, `CHANGE=<task>`), with the JSON the shell reads.
//! A screen that shows every task (Anytime, a list of thousands) still costs what it shows.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a scale check times itself and prints what it measured; a panic fails it"
)]

use std::sync::{Mutex, PoisonError};
use std::time::Instant;

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

#[path = "../../dev/perf.rs"]
mod perf;

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const LISTS: usize = 40;
const ROUNDS: usize = 12;
/// How often a check measures before it says that something got slow ([`steady`]).
const GOES: usize = 5;
/// The items of a long screen a phone draws at once, and some.
const WINDOW: u32 = 60;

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
        sent: Vec::new(),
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

/// Task `t`'s title; with `links`, a task of list 0 links to task 1001 + t, of list 1 (a chip:
/// `task1001`… are link codes, 8 characters).
fn title(t: usize, links: bool) -> String {
    if links && t.is_multiple_of(LISTS) {
        format!("Task {t} after https://app.ensydo.com/t/task{}", 1001 + t)
    } else {
        format!("Task {t}")
    }
}

/// The account: `LISTS` lists, a saved filter and `tasks` tasks; `links`: list 0's titles link to
/// tasks ([`title`]).
fn account_with(tasks: usize, huge: bool, links: bool) -> Vec<LocalRecord> {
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
    records.extend((0..tasks).map(|t| task_in(t, &title(t, links), 1, huge)));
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

/// The start, signed in to `server`.
fn start_on(server: Option<&str>) -> Event {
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
        server: server.map(str::to_owned),
        email: None,
    })
}

/// The read of records asked for (the stored spaces are read next to it).
fn asked(requests: &[Request]) -> (u32, StorageOp) {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), _) => None,
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .unwrap()
}

/// The screens the check shows.
fn shown() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    vec![
        ScreenKey::today(),
        ScreenKey::List {
            id: "list0".into(),
            look: look(),
        },
        ScreenKey::Task { id: "task0".into() },
        ScreenKey::upcoming(),
        ScreenKey::Browse,
        ScreenKey::ListProgress,
        ScreenKey::Tiles,
        ScreenKey::Search {
            query: "Task 1".into(),
            opened: Vec::new(),
            related: Vec::new(),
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
/// `windowed`: as the Android shell, each long screen read by its first window ([`WINDOW`] items).
fn loaded_with(
    tasks: usize,
    keys: Vec<ScreenKey>,
    huge: bool,
    links: bool,
    windowed: bool,
) -> (Core, Vec<LocalRecord>) {
    let mut core = Core::new();
    let server = links.then_some("https://app.ensydo.com");
    let (id, _) = asked(&started(&mut core, start_on(server)));
    for key in keys {
        if windowed {
            core.update(Event::Screens(screens::Event::Window {
                key: key.clone(),
                from: 0,
                to: WINDOW,
                all_tags: false,
                done: screens::window::DoneKind::All,
            }));
        }
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    let records = account_with(tasks, huge, links);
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
    /// What the shell reads of the screens shown, as JSON (bytes).
    bytes: usize,
}

fn times(tasks: usize, keys: Vec<ScreenKey>) -> Times {
    times_in(tasks, keys, false, 40)
}

/// [`times`]; `huge`: every task in list 0.
fn times_in(tasks: usize, keys: Vec<ScreenKey>, huge: bool, changed: usize) -> Times {
    times_with(tasks, keys, huge, changed, false, false)
}

/// [`times_in`]; `links`: list 0's titles link to tasks (each shown screen read once first, so
/// it keeps what its chips name), and the task changed is one they link to.
fn times_with(
    tasks: usize,
    keys: Vec<ScreenKey>,
    huge: bool,
    changed: usize,
    links: bool,
    windowed: bool,
) -> Times {
    let task_id = format!("task{changed}");
    let read = if links { keys.clone() } else { Vec::new() };
    let all = keys.clone();
    let (mut core, mut records) = loaded_with(tasks, keys, huge, links, windowed);
    for key in &read {
        let json = core.screens().shell_json(key).unwrap().unwrap();
        if *key == list0() {
            assert!(
                json.contains(r#""linkedTasks":[{"code":"task1001""#),
                "{json}"
            );
        }
    }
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
        let server = links.then_some("https://app.ensydo.com");
        let (id, op) = asked(&started(&mut core, start_on(server)));
        assert_eq!(op, StorageOp::All);
        let answer = Answer::Records {
            records: records.clone(),
        };
        let t0 = Instant::now();
        core.resolve(id, answer).unwrap();
        reload = reload.min(t0.elapsed().as_secs_f64() * 1e6);
    }
    let bytes = all
        .iter()
        .map(|key| core.screens().shell_json(key).unwrap().unwrap().len())
        .sum();
    Times {
        change,
        publish,
        reload,
        bytes,
    }
}

/// Measures until `holds`, at most [`GOES`] times, and keeps the fastest of each. One go's rounds
/// are over in a few ms, so a runner busy with something else slows them all; it isn't that busy
/// every time, and what really costs more does each time. One check measures at a time.
fn steady<const N: usize>(
    measure: impl Fn() -> [Times; N],
    holds: impl Fn(&[Times; N]) -> bool,
) -> [Times; N] {
    static ALONE: Mutex<()> = Mutex::new(());
    let _alone = ALONE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut best = measure();
    for _ in 1..GOES {
        if holds(&best) {
            break;
        }
        for (best, again) in best.iter_mut().zip(measure()) {
            best.change = best.change.min(again.change);
            best.publish = best.publish.min(again.publish);
            best.reload = best.reload.min(again.reload);
        }
    }
    best
}

#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn a_change_costs_the_screens_the_same_at_2k_and_20k_tasks() {
    let holds = |[small, large]: &[Times; 2]| large.change <= 2.0 * small.change + 300.0;
    let best = steady(|| [times(2_000, shown()), times(20_000, shown())], holds);
    let [small, large] = &best;
    let (change2, change20) = (small.change, large.change);
    println!(
        "change {change2:.0} → {change20:.0} µs, its JSON {:.0} → {:.0} µs, reload {:.0} → {:.0} µs",
        small.publish, large.publish, small.reload, large.reload
    );
    assert!(
        holds(&best),
        "a change: {change2:.0} µs at 2,000 tasks, {change20:.0} µs at 20,000"
    );
}

/// What opening and closing costs over the pages kept (µs), each the fastest of its rounds.
struct Opening {
    /// The card's people asked and answered ([`ScreenKey::Members`]).
    members: f64,
    /// The card closed ([`screens::Event::CardTask`]).
    close: f64,
    /// The bar with another page current.
    bar: f64,
    /// Browse and Today each shown again (Upcoming shows every dated task: it costs what it shows).
    pages: Vec<(ScreenKey, f64)>,
}

fn opening(tasks: usize) -> Opening {
    let ev = |e| Event::Screens(e);
    let (mut core, _) = loaded_with(tasks, shown(), false, false, true);
    let people = ScreenKey::Members {
        list: "list0".into(),
    };
    let members = fastest(|_| {
        core.update(ev(screens::Event::Show {
            key: people.clone(),
        }));
        core.update(ev(screens::Event::Hide {
            key: people.clone(),
        }));
    });
    let close = fastest(|_| {
        core.update(ev(screens::Event::CardTask {
            id: Some("task0".into()),
        }));
        core.update(ev(screens::Event::CardTask { id: None }));
    });
    let bar = fastest(|i| {
        let key = ScreenKey::Bar {
            slots: Vec::new(),
            opens: Vec::new(),
            recent: Vec::new(),
            current: Some(format!("list{i}")),
            favourites: Vec::new(),
        };
        core.update(ev(screens::Event::Show { key: key.clone() }));
        core.update(ev(screens::Event::Hide { key }));
    });
    let pages = [ScreenKey::Browse, ScreenKey::today()]
        .into_iter()
        .map(|key| {
            let again = fastest(|_| {
                core.update(ev(screens::Event::Hide { key: key.clone() }));
                core.update(ev(screens::Event::Show { key: key.clone() }));
            });
            (key, again)
        })
        .collect();
    Opening {
        members,
        close,
        bar,
        pages,
    }
}

/// Opening and closing a card and going from page to page doesn't walk the account (cVCdAUvf):
/// only the screens that read what changed are worked out again.
#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn opening_costs_the_same_at_2k_and_20k_tasks() {
    let (small, large) = (opening(2_000), opening(20_000));
    let mut all = vec![
        ("the people".to_owned(), small.members, large.members),
        ("closing the card".to_owned(), small.close, large.close),
        ("the bar".to_owned(), small.bar, large.bar),
    ];
    for ((key, at2), (_, at20)) in small.pages.iter().zip(&large.pages) {
        all.push((format!("{} again", name(key)), *at2, *at20));
    }
    for (what, at2, at20) in &all {
        println!("{what}: {at2:.0} → {at20:.0} µs");
    }
    for (what, at2, at20) in all {
        assert!(
            at20 <= 2.0 * at2 + 300.0,
            "{what}: {at2:.0} µs at 2,000 tasks, {at20:.0} µs at 20,000"
        );
    }
}

/// List 0 shown as in [`shown`].
fn list0() -> ScreenKey {
    ScreenKey::List {
        id: "list0".into(),
        look: screens::list::ListLook::default(),
    }
}

/// Links in titles (AhwwSInz): with list 0's titles linking to tasks, a change to a task they
/// link to costs what a change costs without links, at 2,000 tasks as at 20,000; writing the
/// screens it tells again (those whose chips name it: their JSON read again for `linkedTasks`)
/// costs the same at both sizes.
#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
#[cfg(feature = "markdown")]
fn title_links_cost_the_same_at_2k_and_20k_tasks() {
    // Task 1041 is in list 1; task 40, in list 0, links to it.
    let change_holds = |[small, large, plain]: &[Times; 3]| {
        large.change <= 2.0 * small.change + 300.0 && large.change <= 2.0 * plain.change + 300.0
    };
    let publish_holds =
        |[small, large, _]: &[Times; 3]| large.publish <= 2.0 * small.publish + 300.0;
    let best = steady(
        || {
            [(2_000, true), (20_000, true), (20_000, false)]
                .map(|(tasks, links)| times_with(tasks, shown(), false, 1041, links, false))
        },
        |best| change_holds(best) && publish_holds(best),
    );
    let [small, large, plain] = &best;
    println!(
        "with links: change {:.0} → {:.0} µs (without {:.0}), the JSON of what it tells {:.0} → {:.0} µs",
        small.change, large.change, plain.change, small.publish, large.publish
    );
    assert!(
        change_holds(&best),
        "a change: {:.0} µs at 2,000 tasks, {:.0} µs at 20,000, {:.0} without links",
        small.change,
        large.change,
        plain.change
    );
    assert!(
        publish_holds(&best),
        "its JSON: {:.0} µs at 2,000 tasks, {:.0} µs at 20,000",
        small.publish,
        large.publish
    );
}

/// Every screen measured, one at a time.
fn every() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    vec![
        ScreenKey::today(),
        ScreenKey::List {
            id: "list0".into(),
            look: look(),
        },
        ScreenKey::Task { id: "task0".into() },
        ScreenKey::upcoming(),
        ScreenKey::Browse,
        ScreenKey::ListProgress,
        ScreenKey::Tiles,
        ScreenKey::Search {
            query: "Task 1".into(),
            opened: Vec::new(),
            related: Vec::new(),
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

/// A screen's name in the performance guard's keys.
fn name(key: &ScreenKey) -> String {
    let debug = format!("{key:?}");
    match key {
        ScreenKey::View { view, .. } => format!("{view:?}")
            .split([' ', '{'])
            .next()
            .unwrap_or_default()
            .to_owned(),
        _ => debug
            .split([' ', '{', '('])
            .next()
            .unwrap_or_default()
            .to_owned(),
    }
    .to_lowercase()
}

/// Each screen alone, read by windows as the Android shell does (`HUGE=1`: all in one list;
/// `ONLY=<key>`, `PERF_SIZES=<n,n>`, `CHANGE=<task>`): a change, its JSON, a reload, and the
/// bytes the shell reads. With `PERF_OUT`, the performance guard's numbers (DR-3).
#[test]
#[ignore = "a measurement: run with --release --ignored --nocapture"]
fn a_change_to_the_screens_by_account_size() {
    let huge = std::env::var("HUGE").is_ok();
    let only = std::env::var("ONLY").unwrap_or_default();
    let changed = std::env::var("CHANGE")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(40);
    for &tasks in &perf::sizes(&[2_000, 20_000]) {
        for key in every()
            .into_iter()
            .filter(|k| format!("{k:?}").contains(&only))
        {
            let t = times_with(tasks, vec![key.clone()], huge, changed, false, true);
            let screen = format!("{}{}", name(&key), if huge { "-huge" } else { "" });
            perf::note(
                "screens_scale",
                tasks,
                &format!("{screen}/change"),
                t.change,
                t.bytes,
            );
            perf::note(
                "screens_scale",
                tasks,
                &format!("{screen}/publish"),
                t.publish,
                t.bytes,
            );
            perf::note(
                "screens_scale",
                tasks,
                &format!("{screen}/reload"),
                t.reload,
                t.bytes,
            );
        }
    }
}

/// An account dense where each screen that crosses the bridge whole looks: `tasks` open items
/// over the lists, a quarter each notes, tasks starting today, Someday tasks and tasks next week
/// with one of 2,000 tags.
fn dense(tasks: usize) -> Vec<LocalRecord> {
    let mut records = account_with(0, false, false);
    records.extend((0..tasks).map(|t| {
        let (kind, start, someday, tags) = match t % 4 {
            0 => ("note", Value::Null, false, json!([])),
            1 => ("task", json!({ "date": "2026-12-15", "time": null }), false, json!([])),
            2 => ("task", Value::Null, true, json!([])),
            _ => (
                "task",
                json!({ "date": format!("2026-12-{:02}", 16 + t % 6), "time": null }),
                false,
                json!([format!("tag{}", t % 2_000)]),
            ),
        };
        record(
            &format!("task{t}"),
            &format!("list{}", t % LISTS),
            &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "kind": kind, "title": format!("Task {t}"),
                                 "body": "A note's first line\nand its second", "order": format!("b{t:07}"),
                                 "start": start, "someday": someday, "tags": tags } }),
            1,
        )
    }));
    records
}

/// The screens the shell reads whole or by windows, each with the most it may hand the shell
/// (bytes of JSON, its window's at most for a long one) at any account size (zQK6zDIE).
fn capped() -> Vec<(ScreenKey, usize)> {
    let look = screens::list::ListLook::default;
    let view = |view| ScreenKey::View { view, look: look() };
    vec![
        (ScreenKey::today(), 48_000),
        (ScreenKey::upcoming(), 48_000),
        (ScreenKey::Browse, 16_000),
        (ScreenKey::ListProgress, 4_000),
        (
            ScreenKey::AllDone {
                task: "task1".into(),
            },
            100,
        ),
        (ScreenKey::Tiles, 1_000),
        (
            ScreenKey::Search {
                query: "Task".into(),
                opened: Vec::new(),
                related: Vec::new(),
            },
            40_000,
        ),
        (view(screens::views::ViewKind::Anytime), 48_000),
        (view(screens::views::ViewKind::Someday), 48_000),
        (ScreenKey::Notes { look: look() }, 48_000),
        (ScreenKey::Calendar { month: None }, 24_000),
    ]
}

/// What the shell reads of each capped screen, read by windows as the Android shell does, on
/// the dense account of `tasks` tasks.
fn crossing(tasks: usize) -> Vec<(ScreenKey, usize, usize)> {
    capped()
        .into_iter()
        .map(|(key, cap)| {
            let mut core = Core::new();
            let (id, _) = asked(&started(&mut core, start_on(None)));
            core.update(Event::Screens(screens::Event::Window {
                key: key.clone(),
                from: 0,
                to: WINDOW,
                all_tags: false,
                done: screens::window::DoneKind::All,
            }));
            core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
            core.resolve(
                id,
                Answer::Records {
                    records: dense(tasks),
                },
            )
            .unwrap();
            let bytes = core.screens().shell_json(&key).unwrap().unwrap().len();
            (key, bytes, cap)
        })
        .collect()
}

/// Every screen that crosses the bridge whole stays under its cap however large the account
/// (zQK6zDIE): a long one by its window, the others by what they show.
#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn screens_crossing_the_bridge_stay_under_their_caps() {
    let small = crossing(2_000);
    let large = crossing(20_000);
    for ((key, b2, cap), (_, b20, _)) in small.iter().zip(&large) {
        println!(
            "{}: {b2} B at 2,000 tasks, {b20} B at 20,000 (cap {cap})",
            name(key)
        );
    }
    for (key, bytes, cap) in small.iter().chain(&large) {
        assert!(
            bytes <= cap,
            "{} hands the shell {bytes} B, over its cap of {cap}",
            name(key)
        );
    }
}
