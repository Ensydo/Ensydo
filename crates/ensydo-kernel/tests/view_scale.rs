//! How long the view takes at account sizes (iwSTm6K1): `cargo test --release -p ensydo-kernel
//! --test view_scale -- --ignored --nocapture`. A measurement, not a check: it reads the clock,
//! which the kernel itself never does.
#![expect(
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a benchmark times itself and prints what it measured"
)]
use std::time::Instant;

use ensydo_kernel::view::{Record, ViewBuilder, ViewOptions};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn record(id: &str, space: &str, payload: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload.as_object().cloned(),
    }
}

/// An account of `tasks` tasks over 40 lists, a third of them done.
fn account(tasks: usize) -> ViewBuilder {
    let mut b = ViewBuilder::new();
    for l in 0..40 {
        let id = format!("list{l}");
        b.add(record(&id, &id, &json!({ "type": "list", "fields": { "name": format!("List {l}"), "order": format!("a{l:03}") } })));
    }
    for t in 0..tasks {
        let list = format!("list{}", t % 40);
        let done = t % 3 == 0;
        b.add(record(&format!("task{t}"), &list, &task(t, done)));
    }
    b
}

fn task(t: usize, done: bool) -> Value {
    json!({ "type": "item", "fields": {
        "title": format!("Task number {t} with a title"),
        "order": format!("b{t:07}"),
        "completedAt": if done { json!("2026-12-01T10:00:00.000Z") } else { Value::Null },
        "touched": format!("2026-12-{:02}T10:00:00.000Z", 1 + t % 28),
    } })
}

#[test]
#[ignore = "a measurement: run with --release --ignored --nocapture"]
fn view_build_by_account_size() {
    let watched = IndexMap::new();
    for n in [300, 5_000, 20_000, 100_000] {
        let mut b = account(n);
        let options = ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &watched,
        };
        let _ = b.build(&options);
        let mut times = Vec::new();
        for i in 0..7 {
            // A tick: one task done, then the view of it
            b.add(record("task1", "list1", &task(1, i % 2 == 0)));
            let t0 = Instant::now();
            let v = b.build(&options);
            times.push(t0.elapsed().as_secs_f64() * 1000.0);
            assert!(v.tasks.len() >= n);
        }
        times.sort_by(f64::total_cmp);
        println!(
            "build at {n:>6} tasks: median {:.1} ms, min {:.1} ms",
            times[3], times[0]
        );
    }
}
