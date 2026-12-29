//! What a large account costs the core in memory (DR-4, zQK6zDIE): the records read at a start
//! and the core holding them (its view, the screens' rows and models, Today and the Inbox shown),
//! as the process's resident memory (`/proc/self/status`: `VmRSS` now, `VmHWM` its peak) at
//! 20,000 and 100,000 tasks (`PERF_SIZES`). Linux only; a measurement, run with
//! `cargo test --release -p ensydo-core --features screens --test memory -- --ignored --nocapture
//! --test-threads 1`. With `PERF_OUT`, its numbers go to the nightly performance guard
//! (`.github/workflows/perf.yml`): bytes are what the core holds after the start, µs the start.
//! The numbers are in docs/decisions/2026-12-21-memory-ceiling.md.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a measurement reads the clock and the process's memory and prints them"
)]

use std::time::Instant;

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::json;

#[path = "../../dev/perf.rs"]
mod perf;

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const LISTS: usize = 40;

/// A field of `/proc/self/status` in bytes (`VmRSS`, `VmHWM`).
fn status(field: &str) -> usize {
    let text = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    text.lines()
        .find_map(|l| l.strip_prefix(field)?.strip_prefix(':'))
        .and_then(|v| {
            v.trim()
                .trim_end_matches(" kB")
                .trim()
                .parse::<usize>()
                .ok()
        })
        .map_or(0, |kb| kb * 1024)
}

/// An account as a long-used one: 40 lists, `tasks` tasks with a title of some words, a third
/// done, one in four with a start, one in five tagged, one in ten with a note.
fn account(tasks: usize) -> Vec<LocalRecord> {
    let record = |id: String, space: String, fields: serde_json::Value| {
        let kind = if fields.get("name").is_some() {
            "list"
        } else {
            "item"
        };
        LocalRecord {
            id,
            space_id: space,
            key_id: "k1".into(),
            payload:
                json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
                    .as_object()
                    .cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }
    };
    let mut out: Vec<LocalRecord> = (0..LISTS)
        .map(|l| {
            let name = if l == 0 {
                "Inbox".to_owned()
            } else {
                format!("List {l}")
            };
            record(
                format!("list{l}"),
                format!("list{l}"),
                json!({ "name": name, "order": format!("a{l:03}") }),
            )
        })
        .collect();
    out.extend((0..tasks).map(|t| {
        let start = t.is_multiple_of(4).then(|| {
            json!({ "date": format!("2027-{:02}-{:02}", 1 + t % 12, 1 + t % 28), "time": null })
        });
        record(
            format!("task{t:07}"),
            format!("list{}", t % LISTS),
            json!({ "kind": "task", "title": format!("Call the plumber about the sink {t}"),
                    "order": format!("b{t:07}"), "start": start,
                    "completedAt": (t % 3 == 1).then(|| format!("2026-12-{:02}T10:00:00.000Z", 1 + t % 14)),
                    "tags": if t % 5 == 0 { json!(["home"]) } else { json!([]) },
                    "notes": if t % 10 == 0 { json!("Ask about the pipe under the sink, and the tap.") } else { json!(null) } }),
        )
    }));
    out
}

/// The core started with Today and the Inbox shown, every record read; how long the read took.
fn loaded(records: Vec<LocalRecord>) -> (Core, f64) {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    }));
    let id = |out: &[ensydo_core::Request], all: bool| {
        out.iter()
            .find_map(|r| match (&r.effect, r.id) {
                (Effect::Storage(StorageOp::All), Some(id)) if all => Some(id),
                (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) if !all => Some(id),
                _ => None,
            })
            .unwrap()
    };
    let out = core
        .resolve(id(&out, false), Answer::Meta { value: None })
        .unwrap();
    for key in [
        ScreenKey::today(),
        ScreenKey::List {
            id: "list0".into(),
            look: screens::list::ListLook::default(),
        },
    ] {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    let t0 = Instant::now();
    core.resolve(id(&out, true), Answer::Records { records })
        .unwrap();
    (core, t0.elapsed().as_secs_f64() * 1e6)
}

#[test]
#[ignore = "a measurement: run in release with --ignored --nocapture --test-threads 1"]
fn what_a_large_account_costs_in_memory() {
    for tasks in perf::sizes(&[20_000, 100_000]) {
        let before = status("VmRSS");
        let records = account(tasks);
        let read = status("VmRSS").saturating_sub(before);
        let (core, us) = loaded(records);
        let held = status("VmRSS").saturating_sub(before);
        let peak = status("VmHWM").saturating_sub(before);
        let tasks_in_view = core.screens().view().tasks.len();
        println!(
            "{tasks} tasks: the records read {} MB; the core holds {} MB ({tasks_in_view} tasks in its view), {} MB at the peak; the start {:.0} ms",
            read >> 20,
            held >> 20,
            peak >> 20,
            us / 1e3
        );
        perf::note("memory", tasks, "core", us, held);
        perf::note("memory", tasks, "peak", us, peak);
        drop(core);
    }
}
