//! The kernel's view keeps a task without the fields that are their defaults (zQK6zDIE,
//! docs/decisions/2026-12-21-memory-ceiling.md). A screen has to read a missing one as its
//! default: each screen of random accounts is the same made from the tasks whole.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a panic fails it"
)]

use ensydo_core::screens::views::ViewKind;
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{
    Cx, Language, area, bins, board, browse, list, notes, search, selection, settings, tag_picker,
    task, today, upcoming, views,
};
use ensydo_kernel::export::{export_task, list_tasks};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project, whole_task};
use indexmap::IndexMap;
use serde::Serialize;
use serde_json::{Value, json};

/// xorshift: the same accounts on every run.
struct Dice(u64);

impl Dice {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }

    /// One of these, or the field left out of the record.
    fn field(&mut self, of: &[Value]) -> Option<Value> {
        let n = u64::try_from(of.len()).unwrap();
        // (Left out about half the time.)
        let i = self.below(2 * n);
        of.get(usize::try_from(i).unwrap()).cloned()
    }
}

const TASKS: u64 = 60;

fn account(seed: u64) -> ViewData {
    let mut d = Dice(seed);
    let record = |id: &str, space: &str, kind: &str, fields: Value| Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
    };
    let mut records = vec![
        record(
            "l1",
            "l1",
            "list",
            json!({ "name": "Inbox", "order": "a", "inbox": true }),
        ),
        record("l2", "l2", "list", json!({ "name": "Home", "order": "b" })),
        record(
            "s1",
            "l2",
            "section",
            json!({ "name": "Soon", "order": "a" }),
        ),
        record(
            "f1",
            "l1",
            "filter",
            json!({ "name": "Unset", "order": "a",
                    "rules": { "status": "all", "priorities": [0, 3] } }),
        ),
        record(
            "c1",
            "l2",
            "comment",
            json!({ "item": "t3", "body": "Hi", "author": "u2", "createdAt": "2026-12-14T08:00:00Z" }),
        ),
        record(
            "r1",
            "l1",
            "read",
            json!({ "item": "t3", "at": "2026-12-14T09:00:00Z" }),
        ),
    ];
    let day = |date: &str| json!({ "date": date, "time": null });
    for i in 0..TASKS {
        let mut f = json!({ "kind": "task", "order": format!("b{:03}", d.below(1000)),
                            "title": format!("Task {i}") });
        let mut set = |d: &mut Dice, key: &str, of: &[Value]| {
            if let Some(v) = d.field(of) {
                f[key] = v;
            }
        };
        set(
            &mut d,
            "kind",
            &[json!("note"), json!("task"), json!("task"), json!(null)],
        );
        set(
            &mut d,
            "body",
            &[json!(""), json!("Some text"), json!(null)],
        );
        set(
            &mut d,
            "completedAt",
            &[
                json!(null),
                json!("2026-12-14T10:00:00Z"),
                json!("2026-12-15T09:00:00Z"),
            ],
        );
        set(&mut d, "cancelled", &[json!(true), json!(false)]);
        set(
            &mut d,
            "deletedAt",
            &[
                json!(null),
                json!(null),
                json!(null),
                json!("2026-12-13T10:00:00Z"),
            ],
        );
        set(
            &mut d,
            "start",
            &[
                json!(null),
                day("2026-12-15"),
                day("2026-12-12"),
                day("2026-12-18"),
                json!({ "date": "2026-12-15", "time": "18:30" }),
            ],
        );
        set(
            &mut d,
            "deadline",
            &[json!(null), day("2026-12-15"), day("2026-12-20")],
        );
        set(&mut d, "reminders", &[json!([]), json!([0, 30])]);
        set(&mut d, "deadlineReminders", &[json!([]), json!([60])]);
        set(
            &mut d,
            "repeat",
            &[json!(null), json!({ "freq": "daily", "interval": 1 })],
        );
        set(&mut d, "someday", &[json!(true), json!(false)]);
        set(&mut d, "duration", &[json!(null), json!(45)]);
        set(&mut d, "evening", &[json!(true), json!(false)]);
        set(
            &mut d,
            "priority",
            &[json!(0), json!(1), json!(3), json!(null)],
        );
        set(
            &mut d,
            "tags",
            &[json!([]), json!(["home"]), json!(["Home/garden", "work"])],
        );
        set(&mut d, "section", &[json!(null), json!("s1")]);
        set(
            &mut d,
            "parent",
            &[json!(null), json!(null), json!("t0"), json!("t1")],
        );
        set(&mut d, "checklistMode", &[json!(true), json!(false)]);
        set(
            &mut d,
            "pinnedAt",
            &[json!(null), json!(null), json!("2026-12-13T10:00:00Z")],
        );
        set(&mut d, "assignee", &[json!(null), json!("u1"), json!("u2")]);
        set(&mut d, "createdBy", &[json!(null), json!("u2")]);
        let list = if d.below(2) == 0 { "l1" } else { "l2" };
        records.push(record(&format!("t{i}"), list, "item", f));
    }
    let watched = IndexMap::new();
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    )
}

fn cx() -> Cx {
    Cx {
        now: 1_797_332_400_000.0,
        today: "2026-12-15".into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

/// Every screen that reads tasks, by name.
fn screens(v: &ViewData) -> Vec<(String, Value)> {
    let cx = cx();
    let mut out: Vec<(String, Value)> = Vec::new();
    let mut add = |name: String, screen: &dyn erased::Json| out.push((name, screen.json()));
    let ids: Vec<String> = (0..TASKS).map(|i| format!("t{i}")).collect();
    for group in [
        "none", "section", "priority", "tag", "due", "list", "changed",
    ] {
        for sort in ["manual", "due", "priority", "title", "changed"] {
            let view = json!({ "group": group, "sort": sort, "dir": "asc" });
            let view = serde_json::from_value(view).unwrap();
            let look = list::ListLook {
                view: Some(view),
                default_view: Some(view),
                show_done: Some(true),
                ..list::ListLook::default()
            };
            let at = format!("by {group}, {sort}");
            for l in ["l1", "l2"] {
                add(format!("list {l} {at}"), &list::build(v, &cx, l, &look));
                add(format!("board {l} {at}"), &board::build(v, &cx, l, &look));
            }
            add(format!("notes {at}"), &notes::build(v, &cx, &look));
            add(format!("upcoming {at}"), &upcoming::build(v, &cx, &look));
            add(
                format!("today {at}"),
                &today::build(v, &cx, &|_| None, &look),
            );
            for kind in [
                ViewKind::Anytime,
                ViewKind::Someday,
                ViewKind::Assigned,
                ViewKind::Filter { id: "f1".into() },
            ] {
                add(
                    format!("{kind:?} {at}"),
                    &views::build(v, &cx, &kind, &look),
                );
            }
        }
    }
    let mut add = |name: String, screen: &dyn erased::Json| out.push((name, screen.json()));
    add("browse".into(), &browse::build(v, &cx));
    let plain = list::ListLook::default();
    add("area".into(), &area::build(v, &cx, &[], "l2", &plain));
    add(
        "area board".into(),
        &area::build_board(v, &cx, &[], "l2", &plain),
    );
    add("settings".into(), &settings::build(v, None));
    add(
        "trash".into(),
        &bins::build(v, &cx, &[], bins::Which::Trash),
    );
    add("search".into(), &search::build(v, &cx, "task", &ids[..3]));
    add("search text".into(), &search::build(v, &cx, "some", &[]));
    add("selection".into(), &selection::build(v, &cx, &ids));
    add(
        "tags".into(),
        &tag_picker::build(v, None, &[], &ids, "", None, true),
    );
    for id in &ids {
        add(format!("task {id}"), &task::build(v, &cx, id));
    }
    for l in ["l1", "l2"] {
        let tasks: Vec<Value> = list_tasks(v, v.all_lists.get(l).unwrap())
            .iter()
            .map(export_task)
            .collect();
        add(format!("export {l}"), &tasks);
    }
    out
}

mod erased {
    use super::{Serialize, Value};

    pub trait Json {
        fn json(&self) -> Value;
    }

    impl<T: Serialize> Json for T {
        fn json(&self) -> Value {
            serde_json::to_value(self).unwrap()
        }
    }
}

#[test]
fn a_screen_reads_a_left_out_field_as_its_default() {
    for seed in 1..=12 {
        let kept = account(seed);
        let mut whole = kept.clone();
        for t in whole.tasks.values_mut() {
            *t = whole_task(t);
        }
        assert!(kept.tasks.values().all(|t| t.len() < 33));
        for ((name, a), (_, b)) in screens(&kept).into_iter().zip(screens(&whole)) {
            assert_eq!(a, b, "{name}, seed {seed}");
        }
    }
}
