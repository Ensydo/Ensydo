//! A view's model patched with what a change touched (`screens/views_patch.rs`), and Upcoming's
//! (`screens/upcoming_patch.rs`), is the model laid out again: random changes to tasks (titles, completing, orders, starts, Someday, priorities,
//! deadlines, tags, pinning, subtasks, moving between lists, the trash, notes), one to three at
//! a time, each compared with a core that reads every record at once, for Anytime, Someday and
//! saved filters by several View options, and Upcoming (and Search, whose tasks' texts are kept
//! between computes). A screen is told it changed exactly when its model
//! did.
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

/// Only what carries the tag `home`.
fn tagged() -> screens::list::ListLook {
    use screens::list_filter::{FilterPick, ListFilter};
    screens::list::ListLook {
        filter: Some(ListFilter {
            tags: BTreeMap::from([("home".into(), FilterPick::In)]),
            ..ListFilter::default()
        }),
        ..screens::list::ListLook::default()
    }
}

/// The keys shown: views by their own options (patched) and by others, and Upcoming.
fn keys() -> Vec<ScreenKey> {
    use screens::arrange::{Dir, Grouping, Sorting, ViewConfig};
    use screens::list::ListLook;
    use screens::views::ViewKind;
    let by = |group, sort, dir| ListLook {
        view: Some(ViewConfig {
            group,
            sort,
            dir,
            done: None,
            lines: None,
            notes: None,
            cards: None,
            card: None,
            overdue: None,
            picked: None,
        }),
        ..ListLook::default()
    };
    let done = |look: ListLook, section| ListLook {
        show_done: Some(true),
        done_section: Some(section),
        ..look
    };
    let view = |view, look| ScreenKey::View { view, look };
    let filter = |id: &str| ViewKind::Filter { id: id.into() };
    vec![
        view(ViewKind::Anytime, ListLook::default()),
        view(
            ViewKind::Anytime,
            done(by(Grouping::None, Sorting::Due, Dir::Asc), true),
        ),
        view(
            ViewKind::Anytime,
            by(Grouping::Priority, Sorting::Title, Dir::Desc),
        ),
        view(
            ViewKind::Anytime,
            by(Grouping::Due, Sorting::Changed, Dir::Asc),
        ),
        view(
            ViewKind::Anytime,
            by(Grouping::Tag, Sorting::Manual, Dir::Asc),
        ),
        view(ViewKind::Anytime, done(ListLook::default(), false)),
        view(ViewKind::Someday, ListLook::default()),
        view(filter("f1"), ListLook::default()),
        view(
            filter("f1"),
            done(by(Grouping::List, Sorting::Priority, Dir::Asc), true),
        ),
        view(filter("f2"), by(Grouping::Due, Sorting::Manual, Dir::Desc)),
        view(filter("f3"), by(Grouping::List, Sorting::Due, Dir::Desc)),
        view(filter("f4"), ListLook::default()),
        view(
            ViewKind::Anytime,
            by(Grouping::Section, Sorting::Manual, Dir::Asc),
        ),
        view(
            ViewKind::Someday,
            done(by(Grouping::None, Sorting::Manual, Dir::Asc), true),
        ),
        ScreenKey::upcoming(),
        // Filtered by a tag: a task shows for one deep below it too.
        view(ViewKind::Anytime, tagged()),
        view(ViewKind::Someday, tagged()),
        ScreenKey::Upcoming { look: tagged() },
        // Search keeps each task's folded text between computes: a changed task's goes.
        ScreenKey::Search {
            query: "t3".into(),
            opened: Vec::new(),
            related: Vec::new(),
        },
        ScreenKey::Search {
            query: "1 is:open".into(),
            opened: Vec::new(),
            related: Vec::new(),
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
    // (Around today, and later: next year.)
    let day = |d: &mut Dice| {
        let date = if d.one_in(4) {
            format!("2027-0{}-{:02}", 1 + d.below(3), 1 + d.below(28))
        } else {
            format!("2026-12-{:02}", 10 + d.below(10))
        };
        json!({ "date": date, "time": null })
    };
    // (`l4` is archived: no view shows its tasks.)
    let mut list = ["l1", "l1", "l2", "l3", "l4"][d.below(5)].to_owned();
    match d.below(17) {
        0 => f["title"] = json!(format!("{id} {}", d.next() % 100)),
        1..=3 => {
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
        4 => f["order"] = json!(order(d)),
        5 => f["start"] = if d.one_in(3) { Value::Null } else { day(d) },
        6 => f["deadline"] = if d.one_in(3) { Value::Null } else { day(d) },
        7 => f["someday"] = json!(!f["someday"].as_bool().unwrap_or(false)),
        8 | 9 => f["priority"] = json!(d.below(4)),
        10 => {
            let tag = ["Work", "home", "work", "home/garden"][d.below(4)];
            f["tags"] = if d.one_in(4) { json!([]) } else { json!([tag]) };
        }
        11 => {
            f["pinnedAt"] = if f["pinnedAt"].is_string() {
                Value::Null
            } else {
                json!(format!("2026-12-{:02}T09:00:00.000Z", 1 + d.below(14)))
            }
        }
        12 => {
            f["parent"] = if d.one_in(2) || ids.is_empty() {
                Value::Null
            } else {
                json!(ids[d.below(ids.len())])
            }
        }
        13 => {
            f["deletedAt"] = if f["deletedAt"].is_string() {
                Value::Null
            } else {
                json!("2026-12-14T10:00:00.000Z")
            }
        }
        // (What the filter bar's Assigned to counts.)
        15 => {
            f["assignee"] = if d.one_in(3) {
                Value::Null
            } else {
                json!(["u1", "u2", "u3"][d.below(3)])
            }
        }
        14 => f["kind"] = json!(if d.one_in(3) { "note" } else { "task" }),
        _ => f["touched"] = json!(format!("00000000{:05}0dev1", d.below(99_999))),
    }
    if old.is_some() && !d.one_in(5) {
        // Mostly in the list it was in.
        list = String::new();
    }
    (list, f)
}

#[test]
fn a_patched_view_is_the_view_laid_out_again() {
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
    for l in ["l1", "l2", "l3"] {
        records.insert(l.into(), list(l));
    }
    records.insert(
        "l4".into(),
        record(
            "l4",
            "l4",
            &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "name": "l4", "order": "l4",
                                 "archivedAt": "2026-12-01T10:00:00.000Z" } }),
            1,
        ),
    );
    for (id, rules) in [
        (
            "f1",
            json!({ "tags": [], "lists": [], "priorities": [1, 2, 3], "status": "open" }),
        ),
        (
            "f2",
            json!({ "tags": ["work"], "lists": [], "priorities": [], "status": "all" }),
        ),
        (
            "f3",
            json!({ "tags": [], "lists": [], "priorities": [], "status": "done" }),
        ),
        ("f4", Value::Null),
    ] {
        records.insert(
            id.into(),
            record(
                id,
                "l1",
                &json!({ "type": "filter", "schema": 4, "t": "0000000070000dev1",
                         "fields": { "name": id, "order": id, "rules": rules } }),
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
    for n in 0..60 {
        let id = format!("t{n:02}");
        let space = ["l1", "l2", "l3"][d.below(3)];
        let done = d
            .one_in(4)
            .then(|| format!("2026-12-{:02}T10:00:00.000Z", 1 + d.below(9)));
        let tag = ["Work", "home"][d.below(2)];
        let f = json!({ "kind": "task", "title": id, "order": format!("m{:03}", d.below(1000)),
                        "completedAt": done, "priority": d.below(4),
                        "tags": [tag], "someday": d.one_in(5) });
        records.insert(id.clone(), item(&id, space, &f, 1));
        fields.insert(id.clone(), (space.into(), f));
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

/// Filtered by a tag, a task shows for one two levels below it: that one gaining the tag brings
/// it into every view, though the change is neither its nor its subtask's (78NKy952).
#[test]
fn a_tag_deep_below_a_task_brings_it_into_the_filtered_views() {
    use screens::views::ViewKind;
    let item = |id: &str, fields: Value, rev| {
        let payload =
            json!({ "type": "item", "schema": 4, "t": "0000000070000dev1", "fields": fields });
        record(id, "l1", &payload, rev)
    };
    let task = |id: &str, parent: Option<&str>, tags: Value| json!({ "kind": "task", "title": id, "order": id, "parent": parent, "tags": tags });
    let tag = |t: &str| ViewKind::Tag { tag: t.into() };
    for (key, top) in [
        (
            ScreenKey::Upcoming { look: tagged() },
            json!({ "start": { "date": "2026-12-17", "time": null } }),
        ),
        (
            ScreenKey::View {
                view: ViewKind::Anytime,
                look: tagged(),
            },
            json!({}),
        ),
        (
            ScreenKey::View {
                view: ViewKind::Someday,
                look: tagged(),
            },
            json!({ "someday": true }),
        ),
        (
            ScreenKey::View {
                view: ViewKind::Assigned,
                look: tagged(),
            },
            json!({ "assignee": "u1" }),
        ),
        (
            ScreenKey::View {
                view: tag("work"),
                look: tagged(),
            },
            json!({ "tags": ["work"] }),
        ),
    ] {
        let mut p = task("p", None, json!([]));
        p.as_object_mut()
            .unwrap()
            .extend(top.as_object().cloned().unwrap());
        let list = json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                           "fields": { "name": "l1", "order": "l1" } });
        let mut records = BTreeMap::from([
            ("l1".to_owned(), record("l1", "l1", &list, 1)),
            ("p".to_owned(), item("p", p, 1)),
            (
                "m".to_owned(),
                item("m", task("m", Some("p"), json!([])), 1),
            ),
            (
                "s".to_owned(),
                item("s", task("s", Some("m"), json!([])), 1),
            ),
        ]);
        let shown = |core: &mut Core| {
            core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
            core.screen(&key).cloned().unwrap()
        };
        let mut core = loaded(&records);
        let was = shown(&mut core);
        let s = item("s", task("s", Some("m"), json!(["home"])), 2);
        records.insert("s".into(), s.clone());
        let out = core.update(Event::Screens(screens::Event::Changed {
            ids: vec!["s".into()],
        }));
        let read = asked(&out, |o| matches!(o, StorageOp::GetMany { .. }));
        core.resolve(
            read,
            Answer::Many {
                records: vec![Some(s)],
            },
        )
        .unwrap();
        let fresh = shown(&mut loaded(&records));
        assert_ne!(was, fresh, "{key:?}: the test shows nothing");
        assert_eq!(core.screen(&key).cloned().unwrap(), fresh, "{key:?}");
    }
}
