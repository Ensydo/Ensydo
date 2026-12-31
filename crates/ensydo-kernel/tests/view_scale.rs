//! A change to a large account costs what it costs in a small one (iwSTm6K1): the same changes at
//! 2,000 and 20,000 tasks touch the same entries of the view (their `ViewDelta`s are equal) and
//! take about as long. CI's `shim` job runs it in release (`cargo test --release -p ensydo-kernel
//! --test view_scale`); a debug build skips it. `-- --ignored --nocapture` prints the time per
//! change at 300 to 100,000 tasks. It reads the clock, which the kernel itself never does.
#![expect(
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a scale check times itself and prints what it measured"
)]
use std::time::Instant;

use ensydo_kernel::view::{
    ListOut, ListOwners, Record, ViewBuilder, ViewData, ViewDelta, ViewOptions, whole_task_json,
};
use indexmap::IndexMap;
use serde_json::{Value, json};

#[path = "../../dev/perf.rs"]
mod perf;

const LISTS: usize = 40;

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn list_of(t: usize) -> String {
    format!("list{}", t % LISTS)
}

/// Task `t` of an account: a third done, one in twenty in the trash, one in eighty a subtask of
/// the task 40 before it (in the same list).
fn task(t: usize, title: &str, done: bool) -> Record {
    let parent = (t % 80 == 49).then(|| format!("task{}", t - LISTS));
    let fields = json!({
        "kind": "task",
        "title": title,
        "order": format!("b{t:07}"),
        "completedAt": if done { json!(format!("2026-12-{:02}T10:00:00.000Z", 1 + t % 28)) } else { Value::Null },
        "deletedAt": if t % 20 == 7 { json!("2026-12-02T10:00:00.000Z") } else { Value::Null },
        "parent": parent,
    });
    record(&format!("task{t}"), &list_of(t), "item", &fields)
}

/// An account of `tasks` tasks over 40 lists (with sections), comments on one task in ten, and
/// a few habits.
fn account(tasks: usize) -> Vec<Record> {
    let mut records = Vec::new();
    for l in 0..LISTS {
        let id = format!("list{l}");
        let fields =
            json!({ "name": format!("List {l}"), "order": format!("a{l:03}"), "inbox": l == 0 });
        records.push(record(&id, &id, "list", &fields));
        let section = json!({ "name": "Later", "order": "a0" });
        records.push(record(&format!("section{l}"), &id, "section", &section));
    }
    for t in 0..tasks {
        records.push(task(t, &format!("Task number {t}"), t % 3 == 0));
        if t % 10 == 4 {
            let comment = json!({ "item": format!("task{t}"), "body": "ok", "createdAt": "2026-12-01T10:00:00.000Z" });
            records.push(record(
                &format!("comment{t}"),
                &list_of(t),
                "comment",
                &comment,
            ));
        }
    }
    for h in 0..5 {
        let habit = json!({ "name": format!("Habit {h}"), "order": format!("a{h}") });
        records.push(record(&format!("habit{h}"), "me", "habit", &habit));
    }
    records
}

/// The changes, each as the records that came and the IDs that went. `i` makes each round's
/// change new, so none is the record as it was.
fn change(kind: usize, i: usize) -> (Vec<Record>, Vec<String>) {
    let t = 41 + 3 * (i % 7);
    match kind {
        // A tick, and an edit
        0 => (vec![task(t, "Ticked", i.is_multiple_of(2))], vec![]),
        1 => (vec![task(t, &format!("Edited {i}"), false)], vec![]),
        // Moved to another list
        2 => {
            let mut r = task(t, "Moved", false);
            r.space_id = list_of(t + 1 + i % 3);
            (vec![r], vec![])
        }
        // A new task, gone again
        3 => (vec![task(9_000_000 + i, "New", false)], vec![]),
        4 => (vec![], vec![format!("task{}", 9_000_000 + i)]),
        // A comment (on a task change 2 doesn't move), and a sync of five tasks in five lists
        5 => {
            let comment = json!({ "item": format!("task{}", t + 1), "body": format!("{i}"), "createdAt": "2026-12-03T10:00:00.000Z" });
            (
                vec![record(
                    &format!("new comment{i}"),
                    &list_of(t + 1),
                    "comment",
                    &comment,
                )],
                vec![],
            )
        }
        6 => (
            (0..5)
                .map(|k| task(t + k, &format!("Synced {i}"), false))
                .collect(),
            vec![],
        ),
        // A habit's check-in, and a section renamed
        7 => {
            let log = json!({ "habit": "habit1", "days": { "2026-12-01": { "t": "00000000100aa", "fields": { "count": i } } }, "user": "me" });
            (vec![record("log1", "me", "habitLog", &log)], vec![])
        }
        _ => {
            let section = json!({ "name": format!("Later {i}"), "order": "a0" });
            (
                vec![record("section3", "list3", "section", &section)],
                vec![],
            )
        }
    }
}

const CHANGES: usize = 9;

/// The account's builder with its view up to date.
fn builder(tasks: usize, options: &ViewOptions<'_>) -> ViewBuilder {
    let mut b = ViewBuilder::new();
    b.apply(account(tasks), [], options);
    b
}

/// Each change's deltas and median time (µs), `rounds` times each, from round `first` on.
fn measure(
    b: &mut ViewBuilder,
    options: &ViewOptions<'_>,
    first: usize,
    rounds: usize,
) -> Vec<(Vec<ViewDelta>, f64)> {
    (0..CHANGES)
        .map(|kind| {
            let mut deltas = Vec::new();
            let mut times = Vec::new();
            for i in first..first + rounds {
                let (changed, removed) = change(kind, i);
                let t0 = Instant::now();
                let delta = b.apply(changed, removed, options);
                times.push(t0.elapsed().as_secs_f64() * 1e6);
                deltas.push(delta);
            }
            // The fastest round: what the change costs, without the runner's noise.
            (deltas, times.into_iter().fold(f64::INFINITY, f64::min))
        })
        .collect()
}

#[test]
#[cfg_attr(debug_assertions, ignore = "a scale check: run in release")]
fn a_change_costs_the_same_at_2k_and_20k_tasks() {
    let watched = IndexMap::new();
    let options = ViewOptions {
        inbox_name: "Inbox",
        me: Some("me"),
        watched: &watched,
        owners: &ListOwners::default(),
        german: false,
    };
    let mut small = builder(2_000, &options);
    let mut large = builder(20_000, &options);
    // Warm both up (the first round of each change finds caches cold).
    measure(&mut small, &options, 0, 3);
    measure(&mut large, &options, 0, 3);
    let at_2k = measure(&mut small, &options, 3, 15);
    let at_20k = measure(&mut large, &options, 3, 15);
    for (kind, ((d2, t2), (d20, t20))) in at_2k.iter().zip(&at_20k).enumerate() {
        println!("change {kind}: {t2:.1} µs at 2k tasks, {t20:.1} µs at 20k");
        for (a, b) in d2.iter().zip(d20) {
            if a != b {
                println!("DIFF {a:?}\n     {b:?}");
                break;
            }
        }
        assert_eq!(d2, d20, "change {kind} touched more of the larger view");
        // Each change reaches the view: a task, the habits, the sections' list.
        assert!(d2.iter().all(|d| !d.full
            && match kind {
                7 => d.habits,
                8 => d.lists.contains("list3"),
                _ => !d.tasks.is_empty(),
            }));
        // A pass over every task, even a cheap one (a few ns a task), is ~100 µs more at 20k.
        assert!(
            *t20 <= 2.0 * t2 + 40.0,
            "change {kind} took {t20:.1} µs at 20k tasks, {t2:.1} µs at 2k"
        );
    }
}

/// What the view hands the shell for `delta` (the web's binding makes objects only for what a
/// delta names): the tasks it names and the lists it names, with their task ids, as JSON bytes.
fn bridge_bytes(view: &ViewData, delta: &ViewDelta) -> usize {
    let tasks: usize = delta
        .tasks
        .iter()
        .filter_map(|c| view.tasks.get(&c.id))
        .map(task_len)
        .sum();
    let lists: usize = delta
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .map(list_len)
        .sum();
    tasks + lists
}

/// A task as the shell gets it: with every field.
fn task_len(t: &serde_json::Map<String, Value>) -> usize {
    whole_task_json(t).len()
}

fn json_len(v: &serde_json::Map<String, Value>) -> usize {
    serde_json::to_string(v).map_or(0, |s| s.len())
}

/// A list as the shell gets it: its fields and its tasks' ids.
fn list_len(l: &ListOut) -> usize {
    let ids = |ids: &[String]| ids.iter().map(|id| id.len() + 3).sum::<usize>();
    json_len(&l.fields) + ids(&l.open) + ids(&l.done) + ids(&l.trashed)
}

/// The performance guard's numbers (DR-3): the view built at once, and each change, with what
/// it hands the shell, at `PERF_SIZES` (2,000 and 20,000 tasks by default; the nightly
/// `perf.yml` runs 20,000 and 100,000).
#[test]
#[ignore = "a measurement: run with --release --ignored --nocapture"]
fn a_change_by_account_size() {
    let watched = IndexMap::new();
    let options = ViewOptions {
        inbox_name: "Inbox",
        me: Some("me"),
        watched: &watched,
        owners: &ListOwners::default(),
        german: false,
    };
    for n in perf::sizes(&[2_000, 20_000]) {
        let mut b = builder(n, &options);
        let t0 = Instant::now();
        let built = std::hint::black_box(b.build(&options));
        let full = t0.elapsed().as_secs_f64() * 1e6;
        // What the first view hands the shell: every task and list.
        let whole: usize = built.tasks.values().map(task_len).sum::<usize>()
            + built.all_lists.values().map(list_len).sum::<usize>();
        perf::note("view_scale", n, "build", full, whole);
        measure(&mut b, &options, 0, 3);
        for (kind, (deltas, t)) in measure(&mut b, &options, 3, 9).iter().enumerate() {
            let bytes = deltas.last().map_or(0, |d| bridge_bytes(b.view(), d));
            perf::note("view_scale", n, &format!("change{kind}"), *t, bytes);
        }
    }
}
