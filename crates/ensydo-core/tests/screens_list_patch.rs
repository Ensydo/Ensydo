//! A list's model patched with what a change touched (`screens/list_patch.rs`) is the model laid
//! out again: random changes to a list's tasks (titles, completing, orders, sections, pinning,
//! subtasks, moving between lists, the trash, notes), one to three at a
//! time, each compared with a core that reads every record at once. A screen is told it changed
//! exactly when its model did.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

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
        server: None,
        email: None,
    })
}

/// The id of the storage request `op` picks among `requests`.
fn asked(requests: &[Request], op: impl Fn(&StorageOp) -> bool) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(o), Some(id)) if op(o) => Some(id),
            _ => None,
        })
        .unwrap()
}

fn told(requests: &[Request]) -> Vec<ScreenKey> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

/// The keys shown: list `l1` as a new list shows (patched), with its completed tasks (laid out
/// again), and list `l2`.
fn keys() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    let done = screens::list::ListLook {
        show_done: Some(true),
        ..look()
    };
    vec![
        ScreenKey::List {
            id: "l1".into(),
            look: look(),
        },
        ScreenKey::List {
            id: "l1".into(),
            look: done,
        },
        ScreenKey::List {
            id: "l2".into(),
            look: look(),
        },
    ]
}

/// A core that read `records` at its start, showing [`keys`].
fn loaded(records: &BTreeMap<String, LocalRecord>) -> Core {
    let mut core = Core::new();
    let out = core.update(start());
    let meta = asked(&out, |o| matches!(o, StorageOp::GetMeta { .. }));
    for key in keys() {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    let out = core.resolve(meta, Answer::Meta { value: None }).unwrap();
    let all = asked(&out, |o| *o == StorageOp::All);
    core.resolve(
        all,
        Answer::Records {
            records: records.values().cloned().collect(),
        },
    )
    .unwrap();
    core
}

/// xorshift: the same changes on every run.
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(n).unwrap()).unwrap()
    }

    fn one_in(&mut self, n: usize) -> bool {
        self.below(n) == 0
    }
}

/// A task's fields, as the dice make them (`old`: its fields before, changed in one thing).
fn changed(d: &mut Dice, ids: &[String], id: &str, old: Option<&Value>) -> (String, Value) {
    let mut f = old.cloned().unwrap_or_else(
        || json!({ "kind": "task", "title": id, "order": format!("m{}", d.below(1000)) }),
    );
    let order = |d: &mut Dice| format!("{}{}", ["a", "m", "t"][d.below(3)], d.below(1000));
    let space = |d: &mut Dice| ["l1", "l1", "l1", "l2"][d.below(4)].to_owned();
    let mut list = space(d);
    match d.below(15) {
        0 | 1 => f["title"] = json!(format!("{id} {}", d.next() % 100)),
        2 | 3 => {
            f["completedAt"] = if f["completedAt"].is_string() {
                Value::Null
            } else {
                json!(format!(
                    "2026-12-{:02}T10:{:02}:00.000Z",
                    1 + d.below(14),
                    d.below(3)
                ))
            }
        }
        4 | 5 => f["order"] = json!(order(d)),
        6 => f["section"] = json!(["s1", "s2", "gone"][d.below(3)]),
        7 => f["section"] = Value::Null,
        8 => {
            f["pinnedAt"] = if f["pinnedAt"].is_string() {
                Value::Null
            } else {
                json!(format!("2026-12-{:02}T09:00:00.000Z", 1 + d.below(14)))
            }
        }
        9 => {
            f["parent"] = if d.one_in(2) || ids.is_empty() {
                Value::Null
            } else {
                json!(ids[d.below(ids.len())])
            }
        }
        10 => {
            f["deletedAt"] = if f["deletedAt"].is_string() {
                Value::Null
            } else {
                json!("2026-12-14T10:00:00.000Z")
            }
        }
        // (The filter chips count these: list_chips.rs. "Home" beside "home" now and then: one
        // tag, offered as the first task spells it.)
        11 | 12 => {
            let tag = |d: &mut Dice| match d.below(40) {
                0 => "Home",
                n => ["home", "work", "work/a", "work/b"][n % 4],
            };
            f["tags"] = match d.below(3) {
                0 => json!([]),
                1 => json!([tag(d)]),
                _ => json!([tag(d), tag(d)]),
            }
        }
        13 => f["assignee"] = [Value::Null, json!("u1"), json!("u2")][d.below(3)].clone(),
        _ => {
            // (Not without an order: the view's sort of a list's tasks isn't a total order then.)
            if d.one_in(3) {
                f["kind"] = json!("note");
            } else {
                list = "l2".to_owned();
            }
        }
    }
    if old.is_some() && !d.one_in(5) {
        // Mostly in the list it was in.
        list = String::new();
    }
    (list, f)
}

#[test]
fn a_patched_list_is_the_list_laid_out_again() {
    for seed in [
        0x9e37_79b9_7f4a_7c15,
        0x2545_f491_4f6c_dd1d,
        0x1234_5678_9abc_def1,
        7,
    ] {
        random_changes(seed);
    }
}

fn random_changes(seed: u64) {
    let mut d = Dice(seed);
    let mut records: BTreeMap<String, LocalRecord> = BTreeMap::new();
    let list = |id: &str| {
        record(
            id,
            id,
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "name": id, "order": id } }),
            1,
        )
    };
    for l in ["l1", "l2"] {
        records.insert(l.into(), list(l));
    }
    for (s, order) in [("s1", "a"), ("s2", "b")] {
        records.insert(
            s.into(),
            record(
                s,
                "l1",
                &json!({ "type": "section", "schema": 4, "t": "0000000070000dev1",
                         "fields": { "name": s, "order": order } }),
                1,
            ),
        );
    }
    let mut ids: Vec<String> = Vec::new();
    let mut fields: BTreeMap<String, (String, Value)> = BTreeMap::new();
    let item = |id: &str, space: &str, f: &Value, rev: u64| {
        record(
            id,
            space,
            &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1", "fields": f }),
            rev,
        )
    };
    for n in 0..40 {
        let id = format!("t{n:02}");
        let section = [Value::Null, json!("s1"), json!("s2")][d.below(3)].clone();
        let f = json!({ "kind": "task", "title": id, "order": format!("m{:03}", d.below(1000)),
                        "completedAt": d.one_in(4).then_some("2026-12-10T10:00:00.000Z"),
                        "section": section });
        records.insert(id.clone(), item(&id, "l1", &f, 1));
        fields.insert(id.clone(), ("l1".into(), f));
        ids.push(id);
    }
    let mut core = loaded(&records);
    let mut rev = 1;
    let (mut patched, mut steps) = (0, 0);
    for step in 0..400 {
        rev += 1;
        let mut touched: Vec<String> = Vec::new();
        for _ in 0..1 + usize::from(d.one_in(4)) + usize::from(d.one_in(8)) {
            let id = if d.one_in(15) {
                let id = format!("n{step}");
                ids.push(id.clone());
                id
            } else {
                ids[d.below(ids.len())].clone()
            };
            let old = fields.get(&id).cloned();
            let (list, f) = changed(&mut d, &ids, &id, old.as_ref().map(|o| &o.1));
            let list = if list.is_empty() {
                old.map_or_else(|| "l1".to_owned(), |o| o.0)
            } else {
                list
            };
            records.insert(id.clone(), item(&id, &list, &f, rev));
            fields.insert(id.clone(), (list, f));
            if !touched.contains(&id) {
                touched.push(id);
            }
        }
        let before: Vec<Option<Screen>> = keys().iter().map(|k| core.screen(k).cloned()).collect();
        let out = core.update(Event::Screens(screens::Event::Changed {
            ids: touched.clone(),
        }));
        let many = asked(&out, |o| matches!(o, StorageOp::GetMany { .. }));
        let out = core
            .resolve(
                many,
                Answer::Many {
                    records: touched.iter().map(|id| records.get(id).cloned()).collect(),
                },
            )
            .unwrap();
        let told = told(&out);
        let fresh = loaded(&records);
        for (key, before) in keys().iter().zip(before) {
            let now = core.screen(key);
            assert_eq!(
                now,
                fresh.screen(key),
                "seed {seed} step {step}: {key:?} after {touched:?}"
            );
            assert_eq!(
                told.contains(key),
                now != before.as_ref(),
                "seed {seed} step {step}: {key:?} told or not after {touched:?}"
            );
        }
        steps += 1;
        patched += usize::from(!told.is_empty());
    }
    assert!(steps == 400 && patched > 100, "{patched} of {steps}");
}

// @feature:views.options
#[test]
fn a_shown_description_follows_an_edit_of_the_task_body() {
    let key = ScreenKey::List {
        id: "l1".into(),
        look: screens::list::ListLook {
            view: serde_json::from_value(
                json!({ "group": "section", "sort": "manual", "dir": "asc", "notes": true }),
            )
            .ok(),
            ..Default::default()
        },
    };
    let item = |body: &str, rev| {
        record(
            "t1",
            "l1",
            &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "kind": "task", "title": "t1", "order": "a0", "body": body } }),
            rev,
        )
    };
    let list = record(
        "l1",
        "l1",
        &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "name": "l1", "order": "l1" } }),
        1,
    );
    let mut core = Core::new();
    let out = core.update(start());
    let meta = asked(&out, |o| matches!(o, StorageOp::GetMeta { .. }));
    core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    let out = core.resolve(meta, Answer::Meta { value: None }).unwrap();
    let all = asked(&out, |o| *o == StorageOp::All);
    core.resolve(
        all,
        Answer::Records {
            records: vec![list, item("- first", 1)],
        },
    )
    .unwrap();
    let description = |core: &Core| match core.screen(&key) {
        Some(Screen::List(s)) => s.rows[0].description.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(description(&core).as_deref(), Some("first"));

    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["t1".into()],
    }));
    let many = asked(&out, |o| matches!(o, StorageOp::GetMany { .. }));
    let out = core
        .resolve(
            many,
            Answer::Many {
                records: vec![Some(item("## second\n> third", 2))],
            },
        )
        .unwrap();
    assert!(told(&out).contains(&key));
    assert_eq!(description(&core).as_deref(), Some("second · third"));
}
