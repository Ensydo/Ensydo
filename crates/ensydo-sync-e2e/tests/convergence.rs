//! Seeded random convergence: random edits on random devices of two people, random syncs,
//! devices going offline, app restarts, lost answers and server crashes; then every device
//! syncs and each person's devices must hold the same tasks, with each last-writer-wins field
//! holding the last value written (one shared clock orders every write). [`lists`] does the same
//! with whole apps on shared lists, sharing, leaving and moving between them, [`routines`] with
//! routines moved while others check in.
//!
//! Fixed seeds by default (1 to 4, 150 steps each, as `cargo test` runs it in CI); for longer
//! runs `ENSYDO_E2E_SEEDS` (how many), `ENSYDO_E2E_SEED_BASE` (the first, 1 by default) and
//! `ENSYDO_E2E_STEPS` (nightly.yml's `core-sync`). [`lists`] takes about a minute for 300 steps:
//! 2 seeds of 100 by default, and `ENSYDO_E2E_LIST_SEEDS` says how many. A failure names its seed and shows its last
//! steps; `ENSYDO_E2E_SEED=<seed>` (with the same `ENSYDO_E2E_STEPS`) replays it alone and shows
//! all of them. Needs `TEST_DATABASE_URL`.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

mod common;
#[path = "convergence/lists.rs"]
mod lists;
#[path = "convergence/routines.rs"]
mod routines;
#[path = "convergence/typing.rs"]
mod typing;

use std::collections::BTreeMap;

use common::{Account, Clock, Device, Fault, Server, assert_converged, task};
use serde_json::{Value, json};

/// splitmix64: the test's own randomness, so a seed replays the same run.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % (n as u64)).unwrap()
    }
    fn chance(&mut self, percent: u64) -> bool {
        self.next() % 100 < percent
    }
}

#[expect(
    clippy::disallowed_methods,
    reason = "the run's size comes from the environment"
)]
fn env_number(name: &str) -> Option<u64> {
    std::env::var(name).ok().and_then(|v| v.parse().ok())
}

/// The fields a step edits; all but `body` are last-writer-wins (`body` merges as text).
const FIELDS: [&str; 5] = ["title", "order", "completedAt", "deletedAt", "body"];

fn value_for(rng: &mut Rng, field: &str, n: u64) -> Value {
    match field {
        "title" => json!(format!("title {n}")),
        "order" => json!(format!("a{}", rng.below(30))),
        "completedAt" | "deletedAt" if rng.chance(30) => Value::Null,
        "completedAt" | "deletedAt" => {
            json!(format!("2026-12-{:02}T10:00:00.000Z", 1 + rng.below(28)))
        }
        _ => json!(format!("line one\nline {n}\nline three")),
    }
}

struct Run {
    server: Server,
    clock: Clock,
    rng: Rng,
    people: Vec<(Account, Vec<Device>)>,
    /// What each last-writer-wins field of each task should end up holding, per person.
    want: Vec<BTreeMap<(String, String), Value>>,
    next_task: u64,
    log: Vec<String>,
}

impl Run {
    fn step(&mut self, i: usize) {
        let p = self.rng.below(self.people.len());
        let d = self.rng.below(self.people[p].1.len());
        let roll = self.rng.below(100);
        let Self {
            server,
            clock,
            rng,
            people,
            want,
            next_task,
            log,
        } = self;
        let device = &mut people[p].1[d];
        let name = device.name.clone();
        match roll {
            // Add a task.
            0..20 => {
                *next_task += 1;
                let id = task(*next_task);
                let title = format!("new {}", *next_task);
                let error = device.add(server, &id, &title);
                assert_eq!(error, None, "{name}: add");
                want[p].insert((id.clone(), "title".into()), json!(title));
                want[p].insert((id.clone(), "order".into()), json!("a0"));
                log.push(format!("{i}: {name} adds {id}"));
            }
            // Edit a task this device holds.
            20..55 => {
                let ids: Vec<String> = device.payloads().into_keys().collect();
                if ids.is_empty() {
                    return;
                }
                let id = ids[rng.below(ids.len())].clone();
                let field = FIELDS[rng.below(FIELDS.len())];
                let value = value_for(rng, field, i as u64);
                // Writing the value it holds changes nothing, not even its time (`setFields`):
                // an older edit from elsewhere still wins over it.
                let unchanged = device.field(&id, field).as_ref() == Some(&value);
                let error = device.write(server, &id, json!({ field: value.clone() }));
                assert_eq!(error, None, "{name}: write {field}");
                if field != "body" && !unchanged {
                    want[p].insert((id.clone(), field.into()), value.clone());
                }
                log.push(format!("{i}: {name} sets {id} {field} = {value}"));
            }
            // Sync.
            55..85 => {
                let faults = device.faults.len();
                let error = device.sync(server);
                // Offline, or an answer lost on purpose, fails it; nothing else may.
                assert!(
                    device.offline || device.faults.len() < faults || error.is_none(),
                    "{name}: sync failed online: {error:?}"
                );
                log.push(format!("{i}: {name} syncs: {error:?}"));
            }
            // Offline or back.
            85..91 => {
                device.offline = !device.offline;
                log.push(format!("{i}: {name} offline = {}", device.offline));
            }
            // The app restarts.
            91..94 => {
                device.restart(server);
                log.push(format!("{i}: {name} restarts"));
            }
            // The answer to its next push gets lost.
            94..97 => {
                device.faults.push(("/sync/push".into(), Fault::LoseAnswer));
                log.push(format!("{i}: {name} will lose its next push's answer"));
            }
            // The server crashes before its next push, and starts again.
            97..99 => {
                if device.offline {
                    return;
                }
                device.faults.push(("/sync/push".into(), Fault::Crash));
                let error = device.sync(server);
                // With nothing to push there was no push to crash on.
                device.faults.retain(|(_, f)| *f != Fault::Crash);
                if !server.is_up() {
                    server.up();
                }
                log.push(format!("{i}: {name} syncs into a crash: {error:?}"));
            }
            // Time passes.
            _ => {
                clock.advance(i64::try_from(rng.below(86_400_000)).unwrap());
                log.push(format!("{i}: time passes"));
            }
        }
    }

    /// Everyone back online, every fault gone, two rounds of syncs.
    fn settle(&mut self) {
        for (_, devices) in &mut self.people {
            for d in devices.iter_mut() {
                d.offline = false;
                d.faults.clear();
            }
        }
        for _ in 0..2 {
            for (_, devices) in &mut self.people {
                for d in devices.iter_mut() {
                    d.synced(&mut self.server);
                }
            }
        }
    }

    fn check(&self) {
        for (p, (_, devices)) in self.people.iter().enumerate() {
            let refs: Vec<&Device> = devices.iter().collect();
            assert_converged(&refs);
            let first = &devices[0];
            for ((id, field), value) in &self.want[p] {
                let got = first.field(id, field).unwrap_or(Value::Null);
                assert_eq!(&got, value, "person {p}: {id} {field}");
            }
            let tasks: Vec<&String> = self.want[p]
                .keys()
                .filter(|(_, f)| f == "title")
                .map(|(id, _)| id)
                .collect();
            assert_eq!(first.payloads().len(), tasks.len(), "no task lost or added");
        }
    }
}

fn run(seed: u64, steps: usize) {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut people = Vec::new();
    for (name, count) in [("ana", 3), ("bob", 2)] {
        let account = server.sign_up(name);
        let devices = (0..count)
            .map(|i| Device::sign_in(&mut server, &account, &format!("{name}-{i}"), &clock))
            .collect();
        people.push((account, devices));
    }
    let mut r = Run {
        server,
        clock,
        rng: Rng(seed),
        want: vec![BTreeMap::new(); people.len()],
        people,
        next_task: 0,
        log: Vec::new(),
    };
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        for i in 0..steps {
            r.step(i);
        }
        r.settle();
        r.check();
    }));
    if let Err(e) = outcome {
        // A replayed seed shows its whole run, the others their last steps.
        let tail = if env_number("ENSYDO_E2E_SEED").is_some() {
            0
        } else {
            r.log.len().saturating_sub(60)
        };
        panic!(
            "seed {seed} failed ({}); its last steps:\n{}",
            e.downcast_ref::<String>()
                .cloned()
                .or_else(|| e.downcast_ref::<&str>().map(|s| (*s).to_owned()))
                .unwrap_or_default(),
            r.log[tail..].join("\n")
        );
    }
}

#[test]
fn random_edits_converge() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(150, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run(seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_SEEDS").unwrap_or(4);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    for seed in base..base + seeds {
        run(seed, steps);
    }
}

/// Runs a generator with whole apps: `$run`'s steps, then its checks.
macro_rules! run_apps {
    ($start:expr, $seed:expr, $steps:expr) => {{
        let Some(mut r) = $start($seed) else {
            return;
        };
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            for i in 0..$steps {
                r.step(i);
            }
            r.settle();
            r.check()
        }));
        report($seed, outcome, &r.counts, &r.log);
        r.counts
    }};
}

#[expect(clippy::print_stderr, reason = "what a run did, when asked for")]
fn report(
    seed: u64,
    outcome: std::thread::Result<Vec<String>>,
    counts: &BTreeMap<String, usize>,
    log: &[String],
) {
    let problems = outcome.unwrap_or_else(|e| {
        vec![
            e.downcast_ref::<String>()
                .cloned()
                .or_else(|| e.downcast_ref::<&str>().map(|s| (*s).to_owned()))
                .unwrap_or_default(),
        ]
    });
    if env_number("ENSYDO_E2E_COUNTS").is_some() {
        eprintln!("seed {seed}: {counts:?}");
    }
    if !problems.is_empty() {
        let tail = if env_number("ENSYDO_E2E_SEED").is_some() {
            0
        } else {
            log.len().saturating_sub(60)
        };
        panic!(
            "seed {seed}: {} problem(s):\n{}\nits last steps:\n{}",
            problems.len(),
            problems.join("\n"),
            log[tail..].join("\n")
        );
    }
}

fn run_lists(seed: u64, steps: usize) {
    run_apps!(lists::Run::new, seed, steps);
}

fn run_wide(seed: u64, steps: usize) {
    run_apps!(lists::Run::wide, seed, steps);
}

fn run_full(seed: u64, steps: usize) {
    run_apps!(lists::Run::full, seed, steps);
}

fn run_routines(seed: u64, steps: usize) {
    run_apps!(routines::Run::new, seed, steps);
}

/// The same with whole apps on shared lists ([`lists`]).
#[test]
fn random_use_of_shared_lists_loses_nothing() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(100, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run_lists(seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(2);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    for seed in base..base + seeds {
        run_lists(seed, steps);
    }
}

/// A run of [`random_use_of_shared_lists_loses_nothing`] that once lost the date of a task whose
/// move the app's end had cut off. A change to what the simulation does makes another run of it,
/// which may not get there any more.
#[test]
fn a_seed_that_lost_a_date_once_loses_nothing() {
    run_lists(16063, 100);
}

/// The same with three devices each, offline for long and killed often ([`lists::Run::wide`]).
#[test]
fn many_devices_long_offline_lose_nothing() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(100, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run_wide(seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(2);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    for seed in base..base + seeds {
        run_wide(seed, steps);
    }
}

/// A run of [`many_devices_long_offline_lose_nothing`] that once lost the title of a finished
/// occurrence: ticked on three devices, renamed on one and moved to another list on another.
#[test]
fn a_seed_that_lost_a_finished_tasks_title_once_loses_nothing() {
    run_wide(189, 100);
}

/// Another that once lost the tick of a task: added as the app was killed, before its clock was
/// saved, and moved on another device. The tick had the very time the task was added at.
#[test]
fn a_seed_that_lost_a_tick_once_loses_nothing() {
    run_wide(840_208, 100);
}

/// Another that once lost a task: moved offline into a list that was deleted for good there and had
/// been handed over meanwhile.
#[test]
fn a_seed_that_lost_a_task_moved_to_a_deleted_list_once_loses_nothing() {
    run_wide(1_798_622_128, 500);
}

/// The same with devices that are full now and then ([`lists::Run::full`]).
#[test]
fn full_devices_lose_nothing_saved() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(100, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run_full(seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(1);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    for seed in base..base + seeds {
        run_full(seed, steps);
    }
}

/// The same with owners who keep changing whether someone may only look ([`lists::Run::roles`]):
/// what a new viewer hadn't sent is in their drafts.
#[test]
fn changing_roles_loses_nothing_unsent() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(100, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run_apps!(lists::Run::roles, seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(2);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    let mut unsent = 0;
    for seed in base..base + seeds {
        let counts = run_apps!(lists::Run::roles, seed, steps);
        unsent += counts.get(lists::UNSENT).unwrap_or(&0);
    }
    // A few seeds may miss it; that many can't, unless the simulation no longer gets there.
    assert!(seeds < 20 || unsent > 0, "no viewer had anything unsent");
}

/// Runs of [`full_devices_lose_nothing_saved`] that once left a task in two lists: neither its move
/// nor taking that back had room. As above, a changed simulation may not get there any more.
#[test]
fn seeds_that_left_a_task_in_two_lists_once_have_it_once() {
    for seed in [153, 166] {
        run_full(seed, 100);
    }
}

/// The same with routines moved in, out and between lists ([`routines`]).
#[test]
fn random_moves_of_routines_lose_no_check_in() {
    let steps = env_number("ENSYDO_E2E_STEPS").map_or(100, |n| usize::try_from(n).unwrap());
    if let Some(seed) = env_number("ENSYDO_E2E_SEED") {
        run_routines(seed, steps);
        return;
    }
    let seeds = env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(4);
    let base = env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1);
    for seed in base..base + seeds {
        run_routines(seed, steps);
    }
}

/// Every step of a routine's move, cut off by the app's end there.
#[test]
fn a_routines_move_cut_off_anywhere_loses_no_check_in() {
    let Some(mut r) = routines::Run::new(1) else {
        return;
    };
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        r.cut_off_every_move();
        r.settle();
        r.check()
    }));
    report(1, outcome, &r.counts, &r.log);
}

/// Runs typing seeds: the one asked for, or as many and as long as asked and then those that once
/// had a line there twice, or one back that was taken out (Zyx6h8Tk).
macro_rules! run_typing {
    ($start:path, $once_red:expr) => {
        let steps = env_number("ENSYDO_E2E_STEPS").map_or(20, |n| usize::try_from(n).unwrap());
        let (base, seeds) = match env_number("ENSYDO_E2E_SEED") {
            Some(seed) => (seed, 1),
            None => (
                env_number("ENSYDO_E2E_SEED_BASE").unwrap_or(1),
                env_number("ENSYDO_E2E_LIST_SEEDS").unwrap_or(4),
            ),
        };
        for seed in base..base + seeds {
            run_apps!($start, seed, steps);
        }
        if env_number("ENSYDO_E2E_SEED").is_none() {
            for seed in $once_red {
                run_apps!($start, seed, 20);
            }
        }
    };
}

/// Several devices typing in one description at once ([`typing`]), over a network that loses
/// answers: every device ends up with the same text, and each line is there once, as its writer
/// left it.
#[test]
fn typing_together_keeps_every_line_once() {
    run_typing!(typing::Run::new, [740_001, 740_006, 740_088]);
}

/// The same with apps closed and started again in between, a push without an answer included.
#[test]
fn typing_together_cut_off_keeps_every_line_once() {
    run_typing!(typing::Run::closing, [293]);
}
