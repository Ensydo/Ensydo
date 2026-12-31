//! Two devices of one user each do one or more things to the same task, list or routine while
//! offline, in every combination, and then sync in every order. Afterwards every word somebody
//! typed is still there, all devices show the same, and nothing is there twice.
//!
//! Nothing here is random or takes time: a case is named by its actions and always ends the same.
#![cfg(test)]

#[path = "pairs/actions.rs"]
mod actions;
#[path = "pairs/check.rs"]
mod check;
#[path = "pairs/known.rs"]
mod known;
#[path = "pairs/search.rs"]
mod search;
#[path = "pairs/world.rs"]
mod world;

use std::collections::{BTreeMap, BTreeSet};

use actions::{LIST, ROUTINE, TASK};
use search::{Case, ORDERS, Order, ROUTINES, TASKS, Wrong, case, start};

/// What each device types besides, unsynced: whatever there is a place for.
const ADDS: &[&str] = &["?body+", "?line+", "?comment+", "?subtask+"];
const EDITS: &[&str] = &["?body~", "?line~", "?comment~"];

type Names = Vec<&'static str>;

fn names(of: &[&[(&'static str, &str)]]) -> Names {
    of.iter().flat_map(|t| t.iter().map(|a| a.0)).collect()
}

/// What came of the cases of a start.
#[derive(Default)]
struct Came {
    ran: usize,
    /// The actions that had something to do.
    did: BTreeSet<&'static str>,
    wrong: Vec<(Wrong, Case)>,
}

/// Runs the cases of one start, on several threads.
fn all(from: &'static str, cases: &[Case]) -> Came {
    let threads = 4;
    let part = |i: usize| {
        let from = start(from);
        let mut came = Came::default();
        for c in cases.iter().skip(i).step_by(threads) {
            if let Some(wrong) = case(&from, c) {
                came.ran += 1;
                came.did.extend(c.a.iter().chain(&c.b));
                came.wrong.extend(wrong.into_iter().map(|w| (w, c.clone())));
            }
        }
        came
    };
    std::thread::scope(|s| {
        let part = &part;
        let work: Vec<_> = (0..threads).map(|i| s.spawn(move || part(i))).collect();
        let mut came = Came::default();
        for w in work {
            let some = w.join().unwrap();
            came.ran += some.ran;
            came.did.extend(some.did);
            came.wrong.extend(some.wrong);
        }
        came.wrong.sort();
        came
    })
}

/// The actions that put things elsewhere or bring them back, for longer scripts.
const DANGEROUS: &[&str] = &[
    "move",
    "move-inbox",
    "trash",
    "restore",
    "purge",
    "undo",
    "routine",
    "duplicate",
    "note",
    "nest",
    "unnest",
    "complete",
    "body+",
    "line+",
    "comment+",
    "subtask+",
    "l-trash",
    "l-restore",
    "l-purge",
];

/// Two steps on one device against one on the other, both ways round.
fn threes(from: &'static str) -> Vec<Case> {
    let mut out = Vec::new();
    for x in DANGEROUS {
        for y in DANGEROUS {
            for z in DANGEROUS {
                for order in ORDERS {
                    let (two, one) = (vec![*x, *y], vec![*z]);
                    let (a, b) = (two.clone(), one.clone());
                    out.push(Case {
                        start: from,
                        a,
                        b,
                        order,
                    });
                    out.push(Case {
                        start: from,
                        a: one,
                        b: two,
                        order,
                    });
                }
            }
        }
    }
    out
}

/// The actions whose toast offers Undo, on a task or a list.
const UNDO: &[&str] = &[
    "move",
    "move-inbox",
    "move-under",
    "trash",
    "restore",
    "complete",
    "wontdo",
    "reopen",
    "section",
    "nest",
    "unnest",
    "order",
    "duplicate",
    "note",
    "task",
    "date",
    "repeat",
    "pin",
    "priority",
    "tag",
    "assign",
    "routine",
    "line-",
    "comment-",
    "file-",
    "l-trash",
    "s-delete",
];

/// Each of these with its Undo on one device against one action on the other, both ways round.
fn undone(from: &'static str, some: &[&'static str], actions: &Names) -> Vec<Case> {
    let mut out = Vec::new();
    for x in some {
        for y in actions {
            for order in ORDERS {
                let (two, one) = (vec![*x, "undo"], vec![*y]);
                let (a, b) = (two.clone(), one.clone());
                out.push(Case {
                    start: from,
                    a,
                    b,
                    order,
                });
                out.push(Case {
                    start: from,
                    a: one,
                    b: two,
                    order,
                });
            }
        }
    }
    out
}

/// Two steps on each device, of those that switch something over.
fn fours(from: &'static str) -> Vec<Case> {
    let some = [
        "move", "trash", "restore", "undo", "routine", "nest", "unnest", "complete", "reopen",
        "body+", "line+",
    ];
    let mut twos = Vec::new();
    for x in some {
        for y in some {
            twos.push(vec![x, y]);
        }
    }
    let mut out = Vec::new();
    for a in &twos {
        for b in &twos {
            for order in [Order::First, Order::Second] {
                let (a, b) = (a.clone(), b.clone());
                out.push(Case {
                    start: from,
                    a,
                    b,
                    order,
                });
            }
        }
    }
    out
}

/// Two steps with a sync between them against one, both ways round.
fn between(from: &'static str) -> Vec<Case> {
    let mut out = threes(from);
    for c in &mut out {
        let two = if c.a.len() == 2 { &mut c.a } else { &mut c.b };
        two.insert(1, "sync");
    }
    out
}

/// The texts typed before and after the action, on both devices.
type Besides = (&'static [&'static str], &'static [&'static str]);

fn pairs(from: &'static str, actions: &Names, besides: &[Besides]) -> Vec<Case> {
    let mut out = Vec::new();
    for a in actions {
        for b in actions {
            for (before, after) in besides {
                let with = |x: &'static str| [before, &[x][..], after].concat();
                for order in ORDERS {
                    out.push(Case {
                        start: from,
                        a: with(a),
                        b: with(b),
                        order,
                    });
                }
            }
        }
    }
    out
}

/// Which cases to run of a start.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Set {
    /// The actions that switch something over, with a text typed on each device: every change.
    Quick,
    /// Every action against every other one.
    Single,
    /// With new texts, typed before or after it.
    Added,
    /// With texts that were there changed, before or after it.
    Edited,
    /// Every action and its Undo.
    Undone,
    /// Two steps against one.
    Three,
    /// Two against two.
    Four,
    /// Two against one, with a sync between the two.
    Between,
}

const NIGHTLY: &[(&str, Set)] = &[
    ("single", Set::Single),
    ("added", Set::Added),
    ("edited", Set::Edited),
    ("undone", Set::Undone),
    ("three", Set::Three),
    ("between", Set::Between),
    ("four", Set::Four),
];

fn cases(set: Set, from: &'static str) -> Vec<Case> {
    let routine = from.starts_with("routine");
    let every = if routine {
        names(&[ROUTINE])
    } else {
        names(&[TASK, LIST])
    };
    let mut cases = match set {
        Set::Quick if routine => pairs(from, &every, &[(&[], &[])]),
        Set::Quick => {
            let mut some = pairs(from, &DANGEROUS.to_vec(), &[(ADDS, &[])]);
            if matches!(from, "checklist" | "list-trash") {
                let with = vec!["move", "trash", "restore", "line-tick", "line~", "comment~"];
                some.extend(undone(
                    from,
                    &["move", "restore", "line-", "comment-"],
                    &with,
                ));
            }
            some
        }
        Set::Single => pairs(from, &every, &[(&[], &[])]),
        Set::Added => pairs(from, &every, &[(ADDS, &[]), (&[], ADDS)]),
        Set::Edited => pairs(from, &every, &[(EDITS, &[]), (&[], EDITS)]),
        // A routine's actions don't build on each other.
        Set::Undone | Set::Three | Set::Between | Set::Four if routine => Vec::new(),
        Set::Undone => undone(from, UNDO, &every),
        Set::Three => threes(from),
        Set::Between => between(from),
        Set::Four => fours(from),
    };
    // Every pair is there both ways round, so either device is once the first to sync.
    cases.retain(|c| set != Set::Quick || c.order != Order::Second);
    cases
}

/// Runs them, and fails with what isn't written down as meant to be so.
fn judge(set: Set, starts: &[&'static str]) {
    let mut report = String::new();
    let mut found: BTreeMap<String, Vec<Case>> = BTreeMap::new();
    let mut excused: BTreeMap<&str, usize> = BTreeMap::new();
    let (mut total, mut did) = (0, BTreeSet::new());
    for from in starts {
        let cases = cases(set, from);
        let came = all(from, &cases);
        assert!(came.ran > 0 || cases.is_empty(), "nothing to do in {from}");
        total += came.ran;
        did.extend(came.did);
        for (w, c) in came.wrong {
            if let Some(docs) = known::known(&c, &w) {
                *excused.entry(docs).or_default() += 1;
            } else {
                found
                    .entry(format!("{} {}", w.what, w.how))
                    .or_default()
                    .push(c);
            }
        }
    }
    // Every action has something to do somewhere, and every Undo something to put back.
    let must = match set {
        Set::Single => names(&[TASK, LIST, ROUTINE]),
        Set::Undone => UNDO.to_vec(),
        _ => Vec::new(),
    };
    if starts.len() == TASKS.len() + ROUTINES.len() {
        let must = must.into_iter().filter(|a| *a != "undo");
        let never: Vec<_> = must.filter(|a| !did.contains(a)).collect();
        assert!(never.is_empty(), "nowhere to do: {never:?}");
    }
    for (how, cases) in &found {
        report += &format!("{how}  x{}\n", cases.len());
        let mut seen = BTreeSet::new();
        for c in cases {
            if seen.insert((&c.a, &c.b)) && seen.len() < 9 {
                let (a, b) = (c.a.join(", "), c.b.join(", "));
                report += &format!("      {}: {a} | {b}: {:?}\n", c.start, c.order);
            }
        }
    }
    for (docs, n) in &excused {
        report += &format!("known {docs} x{n}\n");
    }
    let show = asked("ENSYDO_PAIRS_REPORT").is_some();
    assert!(found.is_empty() && !show, "{total} cases\n{report}");
}

#[expect(
    clippy::disallowed_methods,
    reason = "how much to run, and which case by hand"
)]
fn asked(name: &str) -> Option<&'static str> {
    let value = std::env::var(name).ok()?;
    Some(value.leak())
}

/// `ENSYDO_PAIRS=single,added,…` (the names in `NIGHTLY`) instead of the quick ones, and
/// `ENSYDO_PAIRS_STARTS=plain,…` for only some of the starts.
#[test]
fn two_devices_change_the_same_offline() {
    let mut starts: Vec<&'static str> = [TASKS, ROUTINES].concat();
    if let Some(only) = asked("ENSYDO_PAIRS_STARTS") {
        starts.retain(|s| only.split(',').any(|o| o == *s));
        assert!(!starts.is_empty(), "no such start: {only}");
    }
    let Some(sets) = asked("ENSYDO_PAIRS") else {
        return judge(Set::Quick, &starts);
    };
    for name in sets.split(',') {
        let set = NIGHTLY.iter().find(|s| s.0 == name);
        judge(
            set.unwrap_or_else(|| panic!("no such set: {name}")).1,
            &starts,
        );
    }
}

/// One case by hand, as a failure names it: `ENSYDO_PAIRS_ONE="plain: trash | body+: First"`.
#[test]
fn one_by_hand() {
    let Some(asked) = asked("ENSYDO_PAIRS_ONE") else {
        return;
    };
    let mut parts = asked.split([':', '|']).map(str::trim);
    let from = start(parts.next().unwrap());
    let mut script = || -> Names {
        let steps = parts.next().unwrap().split(',').map(str::trim);
        steps.filter(|s| !s.is_empty()).collect()
    };
    let (a, b) = (script(), script());
    let named = parts.next().unwrap_or("First");
    let order = ORDERS.into_iter().find(|o| format!("{o:?}") == named);
    let c = Case {
        start: from.name,
        a,
        b,
        order: order.unwrap(),
    };
    panic!("{:#?}\n{:#?}", search::tell(&from, &c), case(&from, &c));
}
