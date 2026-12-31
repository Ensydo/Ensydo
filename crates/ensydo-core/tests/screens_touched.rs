//! A screen a change can't concern keeps its model without being worked out again (iwSTm6K1):
//! after each of many changes to tasks (one at a time and several together: retitled, done and
//! open again, moved, dated, put off, tagged, assigned, made a note or a subtask, trashed, new),
//! every shown screen is what a core that read all the records afresh shows. So is one hidden and
//! shown again, and a view that kept the changed task for its open card, once the card closed.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::get_unwrap,
    reason = "a test: a panic fails it"
)]

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Map, Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const LISTS: usize = 4;
const TASKS: usize = 40;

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

fn task(list: usize, fields: &Map<String, Value>, rev: u64, id: &str) -> LocalRecord {
    record(
        id,
        &format!("list{list}"),
        &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                 "fields": fields }),
        rev,
    )
}

/// Task `t`'s first fields: some done, dated around today, tagged, put off, notes.
fn first(t: usize) -> Map<String, Value> {
    let mut f = Map::new();
    f.insert(
        "kind".into(),
        json!(if t % 9 == 4 { "note" } else { "task" }),
    );
    f.insert("title".into(), json!(format!("Task {t}")));
    f.insert("order".into(), json!(format!("b{t:04}")));
    if t % 3 == 1 {
        f.insert(
            "completedAt".into(),
            json!(format!("2026-12-{:02}T10:00:00.000Z", 10 + t % 6)),
        );
    }
    if t.is_multiple_of(4) {
        f.insert(
            "start".into(),
            json!({ "date": format!("2026-12-{:02}", 12 + t % 8), "time": null }),
        );
    }
    if t % 5 == 2 {
        f.insert("tags".into(), json!(["work"]));
    }
    if t % 7 == 3 {
        f.insert("someday".into(), json!(true));
    }
    f
}

fn records(tasks: &[(usize, Map<String, Value>, u64)]) -> Vec<LocalRecord> {
    let mut out: Vec<LocalRecord> = (0..LISTS)
        .map(|l| {
            let id = format!("list{l}");
            record(
                &id,
                &id,
                &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                         "fields": { "name": format!("List {l}"), "order": format!("a{l}") } }),
                1,
            )
        })
        .collect();
    out.push(record(
        "filter0",
        "list0",
        &json!({ "type": "filter", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "name": "Work", "order": "a0",
                             "rules": { "tags": ["work"], "lists": [], "priorities": [], "status": "open" } } }),
        1,
    ));
    // A filter without rules: every open task.
    out.push(record(
        "filter1",
        "list0",
        &json!({ "type": "filter", "schema": 4, "t": "0000000070000dev1",
                 "fields": { "name": "All", "order": "a1" } }),
        1,
    ));
    out.extend(
        tasks
            .iter()
            .enumerate()
            .map(|(t, (list, f, rev))| task(*list, f, *rev, &format!("task{t}"))),
    );
    out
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
        server: None,
        email: None,
    })
}

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap()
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

fn shown() -> Vec<ScreenKey> {
    let look = screens::list::ListLook::default;
    vec![
        ScreenKey::today(),
        ScreenKey::List {
            id: "list0".into(),
            look: look(),
        },
        ScreenKey::List {
            id: "list2".into(),
            look: look(),
        },
        ScreenKey::Board {
            id: "list1".into(),
            look: look(),
        },
        ScreenKey::upcoming(),
        ScreenKey::Browse,
        ScreenKey::Bar {
            slots: vec!["list1".into()],
            opens: vec!["assigned".into(), "filter".into()],
            recent: vec!["list2".into()],
            current: None,
            favourites: Vec::new(),
        },
        ScreenKey::ListProgress,
        ScreenKey::AllDone {
            task: "task1".into(),
        },
        #[cfg(feature = "markdown")]
        ScreenKey::Mentions {
            task: "task1".into(),
        },
        ScreenKey::Tiles,
        ScreenKey::TodayCount,
        ScreenKey::Glance,
        ScreenKey::GlanceList {
            place: screens::glance_list::GlancePlace::List { id: "list1".into() },
        },
        ScreenKey::GlanceList {
            place: screens::glance_list::GlancePlace::Upcoming,
        },
        ScreenKey::GlancePlaces,
        ScreenKey::Watch,
        ScreenKey::Archive,
        ScreenKey::Trash,
        ScreenKey::Search {
            query: "task 1".into(),
            opened: Vec::new(),
            related: Vec::new(),
        },
        ScreenKey::Search {
            query: "in:list".into(),
            opened: Vec::new(),
            related: Vec::new(),
        },
        ScreenKey::Search {
            query: "is:open".into(),
            opened: Vec::new(),
            related: Vec::new(),
        },
        ScreenKey::Search {
            query: "chnaged".into(),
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
        ScreenKey::View {
            view: screens::views::ViewKind::Filter {
                id: "filter1".into(),
            },
            look: look(),
        },
        ScreenKey::Notes { look: look() },
        ScreenKey::Settings,
        ScreenKey::Selection {
            ids: vec![
                "task3".into(),
                "task7".into(),
                "task20".into(),
                "nope".into(),
            ],
        },
    ]
}

/// A core showing every screen of [`shown`], with `records` read.
fn loaded(records: Vec<LocalRecord>) -> Core {
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start()));
    for key in shown() {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    core.resolve(id, Answer::Records { records }).unwrap();
    core
}

/// A small generator, the same every run.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(self.0 >> 33).unwrap() % n
    }
}

/// Changes task `t`'s fields one of many ways.
fn change(dice: &mut Dice, t: usize, list: &mut usize, f: &mut Map<String, Value>, step: usize) {
    match dice.roll(14) {
        0 => {
            f.insert("title".into(), json!(format!("Changed {step}")));
        }
        1 => {
            f.insert("title".into(), json!(format!("Task 1{step}")));
        }
        2 => {
            f.insert(
                "completedAt".into(),
                json!(format!("2026-12-15T{:02}:00:00.000Z", step % 12)),
            );
        }
        3 => {
            f.remove("completedAt");
        }
        4 => *list = dice.roll(LISTS),
        5 => {
            let day = 10 + dice.roll(20);
            f.insert(
                "start".into(),
                json!({ "date": format!("2026-12-{day:02}"), "time": null }),
            );
        }
        6 => {
            f.remove("start");
            f.insert(
                "deadline".into(),
                json!({ "date": format!("2026-12-{:02}", 10 + dice.roll(20)), "time": null }),
            );
        }
        7 => {
            let on = f.get("someday") != Some(&json!(true));
            f.insert("someday".into(), json!(on));
        }
        8 => {
            let tags = if dice.roll(2) == 0 {
                json!(["work"])
            } else {
                json!([])
            };
            f.insert("tags".into(), tags);
        }
        9 => {
            let who = if dice.roll(2) == 0 {
                json!("u1")
            } else {
                json!(null)
            };
            f.insert("assignee".into(), who);
        }
        10 => {
            let kind = if f.get("kind") == Some(&json!("note")) {
                "task"
            } else {
                "note"
            };
            f.insert("kind".into(), json!(kind));
        }
        11 => {
            // A subtask of another task of the list (or none).
            let parent = (t + 1 + dice.roll(TASKS - 1)) % TASKS;
            let to = if dice.roll(3) == 0 {
                json!(null)
            } else {
                json!(format!("task{parent}"))
            };
            f.insert("parent".into(), to);
        }
        12 => {
            if f.contains_key("deletedAt") {
                f.remove("deletedAt");
            } else {
                f.insert("deletedAt".into(), json!("2026-12-15T11:00:00.000Z"));
            }
        }
        _ => {
            f.insert("order".into(), json!(format!("a{step:04}")));
        }
    }
}

/// `steps` changes made by dice thrown from `seed`, each checked.
fn changes(seed: u64, steps: usize) {
    let mut tasks: Vec<(usize, Map<String, Value>, u64)> =
        (0..TASKS).map(|t| (t % LISTS, first(t), 1)).collect();
    let mut core = loaded(records(&tasks));
    let mut dice = Dice(seed);
    for step in 0..steps {
        // One task mostly, sometimes a few together, sometimes a new one.
        let many = if dice.roll(5) == 0 {
            2 + dice.roll(3)
        } else {
            1
        };
        let mut ids = Vec::new();
        for _ in 0..many {
            let t = if dice.roll(25) == 0 {
                tasks.push((dice.roll(LISTS), first(tasks.len()), 1));
                tasks.len() - 1
            } else {
                dice.roll(tasks.len())
            };
            let (list, f, rev) = tasks.get_mut(t).unwrap();
            change(&mut dice, t, list, f, step);
            *rev += 1;
            let id = format!("task{t}");
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        // Half of them in the task's card.
        let card = dice.roll(2) == 0;
        if card {
            core.update(Event::Screens(screens::Event::CardTask {
                id: ids.first().cloned(),
            }));
        }
        // Some screens are away meanwhile.
        let away: Vec<ScreenKey> = shown().into_iter().filter(|_| dice.roll(8) == 0).collect();
        for key in &away {
            core.update(Event::Screens(screens::Event::Hide { key: key.clone() }));
        }
        let (id, op) =
            asked(&core.update(Event::Screens(screens::Event::Changed { ids: ids.clone() })));
        assert_eq!(op, StorageOp::GetMany { ids: ids.clone() });
        let all = records(&tasks);
        let read: Vec<Option<LocalRecord>> = ids
            .iter()
            .map(|id| all.iter().find(|r| &r.id == id).cloned())
            .collect();
        core.resolve(id, Answer::Many { records: read }).unwrap();
        for key in away {
            core.update(Event::Screens(screens::Event::Show { key }));
        }
        if card {
            core.update(Event::Screens(screens::Event::CardTask { id: None }));
        }

        let fresh = loaded(all);
        for key in shown() {
            assert_eq!(
                core.screens().shown().get(&key),
                fresh.screens().shown().get(&key),
                "seed {seed}, step {step}, {ids:?}: {key:?}"
            );
        }
    }
}

#[test]
fn every_screen_is_as_read_afresh_after_each_change() {
    for seed in [1, 3, 7] {
        changes(seed, 400);
    }
}

/// Today's count (the Android quick-add notification's): its open tasks, notes, done, someday and
/// later ones aside, and when the day changes; a task coming due is told.
#[test]
fn todays_count_is_its_open_tasks() {
    let due = |kind: &str, date: &str| {
        let mut f = Map::new();
        f.insert("kind".into(), json!(kind));
        f.insert("title".into(), json!("t"));
        f.insert("order".into(), json!("b"));
        f.insert("start".into(), json!({ "date": date, "time": null }));
        f
    };
    let mut done = due("task", "2026-12-15");
    done.insert("completedAt".into(), json!("2026-12-15T09:00:00.000Z"));
    let mut later = due("task", "2026-12-20");
    let mut tasks = vec![
        (0, due("task", "2026-12-15"), 1),
        (1, due("task", "2026-12-10"), 1),
        (0, due("note", "2026-12-15"), 1),
        (0, done, 1),
        (2, later.clone(), 1),
    ];
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start()));
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::TodayCount,
    }));
    core.resolve(
        id,
        Answer::Records {
            records: records(&tasks),
        },
    )
    .unwrap();
    let count = |core: &Core| match core.screens().shown().get(&ScreenKey::TodayCount) {
        Some(screens::Screen::TodayCount(c)) => c.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(count(&core).count, 2);
    // Midnight in Berlin.
    assert_eq!(count(&core).next_day_at, Some(1_797_375_600_000));

    later.insert(
        "start".into(),
        json!({ "date": "2026-12-15", "time": null }),
    );
    tasks[4] = (2, later, 2);
    let (id, _) = asked(&core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["task4".into()],
    })));
    let read = records(&tasks).into_iter().find(|r| r.id == "task4");
    let told = core
        .resolve(
            id,
            Answer::Many {
                records: vec![read],
            },
        )
        .unwrap();
    assert!(told.iter().any(|r| matches!(&r.effect,
        Effect::Screens { changed } if changed.contains(&ScreenKey::TodayCount))));
    assert_eq!(count(&core).count, 3);
}

/// The phone's Today widget: each day as it will look, its order, and what it leaves out.
#[test]
fn glance_has_today_and_the_days_after() {
    let task = |title: &str, start: Value, deadline: Value, priority: u8, order: &str| {
        let mut f = Map::new();
        f.insert("kind".into(), json!("task"));
        f.insert("title".into(), json!(title));
        f.insert("order".into(), json!(order));
        f.insert("priority".into(), json!(priority));
        f.insert("start".into(), start);
        f.insert("deadline".into(), deadline);
        f
    };
    let on = |date: &str| json!({ "date": date, "time": null });
    let at = |date: &str, time: &str| json!({ "date": date, "time": time });
    let mut note = task("Note", on("2026-12-15"), Value::Null, 0, "a");
    note.insert("kind".into(), json!("note"));
    let mut done = task("Done", on("2026-12-15"), Value::Null, 0, "a");
    done.insert("completedAt".into(), json!("2026-12-15T09:00:00.000Z"));
    let mut tasks = vec![
        (0, task("Low", on("2026-12-15"), Value::Null, 1, "a"), 1),
        (1, task("High", on("2026-12-15"), Value::Null, 3, "z"), 1),
        (
            0,
            task("Timed", at("2026-12-15", "14:30"), Value::Null, 0, "a"),
            1,
        ),
        (
            0,
            task("Late", at("2026-12-14", "09:00"), Value::Null, 0, "a"),
            1,
        ),
        // Starts later; its deadline comes first.
        (
            0,
            task(
                "[Pay](https://example.com)",
                on("2026-12-18"),
                on("2026-12-16"),
                0,
                "a",
            ),
            1,
        ),
        (
            0,
            task("In a week", on("2026-12-22"), Value::Null, 0, "a"),
            1,
        ),
        (0, task("After", on("2026-12-23"), Value::Null, 0, "a"), 1),
        (0, task("Someday", Value::Null, Value::Null, 0, "a"), 1),
        (0, note, 1),
        (0, done, 1),
    ];
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start()));
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Glance,
    }));
    core.resolve(
        id,
        Answer::Records {
            records: records(&tasks),
        },
    )
    .unwrap();
    let glance = |core: &Core| match core.screens().shown().get(&ScreenKey::Glance) {
        Some(screens::Screen::Glance(g)) => (**g).clone(),
        other => panic!("{other:?}"),
    };
    let g = glance(&core);
    let titles: Vec<&str> = g.tasks.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(titles, ["Late", "High", "Low", "Timed", "Pay", "In a week"]);
    let days: Vec<(&str, usize)> = g
        .days
        .iter()
        .map(|d| (d.date.as_str(), d.rows.len()))
        .collect();
    assert_eq!(
        days,
        [
            ("2026-12-15", 4),
            ("2026-12-16", 5),
            ("2026-12-17", 5),
            ("2026-12-18", 5),
            ("2026-12-19", 5),
            ("2026-12-20", 5),
            ("2026-12-21", 5),
            ("2026-12-22", 6),
        ]
    );
    // Late says when, today's its time only, and tomorrow today's are late too.
    let today = serde_json::to_value(&g.days[0].rows).unwrap();
    assert_eq!(
        today,
        json!([
            { "due": { "date": "2026-12-14", "time": "09:00", "days": -1, "word": "yesterday" }, "late": true },
            { "due": null, "late": false },
            { "due": null, "late": false },
            { "due": { "date": "2026-12-15", "time": "14:30", "days": 0, "word": "today" }, "late": false },
        ])
    );
    assert!(g.days[1].rows[..4].iter().all(|r| r.late));
    assert_eq!(g.days[1].rows[1].due.as_ref().unwrap().days, -1);
    // What the box ticks off: the start's day, not the deadline's.
    assert_eq!(g.tasks[4].occ, "2026-12-18");
    assert_eq!(g.tasks[1].priority, 3);
    assert_eq!(g.time_format, "auto");

    let mut someday = task("Someday", Value::Null, on("2026-12-15"), 0, "a");
    someday.insert("someday".into(), json!(true));
    // One without a part in it says nothing; one that gets a date comes in.
    for (fields, comes) in [
        (
            task("Still someday", Value::Null, Value::Null, 0, "a"),
            false,
        ),
        // Someday's are for no day, with a deadline too.
        (someday, false),
        (task("Now", on("2026-12-15"), Value::Null, 0, "0"), true),
    ] {
        let seq = tasks[7].2 + 1;
        tasks[7] = (0, fields, seq);
        let (id, _) = asked(&core.update(Event::Screens(screens::Event::Changed {
            ids: vec!["task7".into()],
        })));
        let read = records(&tasks).into_iter().find(|r| r.id == "task7");
        let told = core
            .resolve(
                id,
                Answer::Many {
                    records: vec![read],
                },
            )
            .unwrap();
        let said = told.iter().any(|r| {
            matches!(&r.effect,
            Effect::Screens { changed } if changed.contains(&ScreenKey::Glance))
        });
        assert_eq!(said, comes);
    }
    assert_eq!(glance(&core).tasks[3].title, "Now");
}

/// However many are due: the widget keeps the first ones, on every day.
#[test]
fn glance_keeps_its_first_tasks() {
    let tasks: Vec<_> = (0..screens::glance::MAX_TASKS + 5)
        .map(|n| {
            let mut f = Map::new();
            f.insert("kind".into(), json!("task"));
            f.insert("title".into(), json!(format!("{n}")));
            f.insert("order".into(), json!(format!("{n:03}")));
            f.insert(
                "start".into(),
                json!({ "date": "2026-12-15", "time": null }),
            );
            (0, f, 1)
        })
        .collect();
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start()));
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Glance,
    }));
    core.resolve(
        id,
        Answer::Records {
            records: records(&tasks),
        },
    )
    .unwrap();
    let Some(screens::Screen::Glance(g)) = core.screens().shown().get(&ScreenKey::Glance) else {
        panic!("no glance");
    };
    assert_eq!(g.tasks.len(), screens::glance::MAX_TASKS);
    assert_eq!(g.tasks[0].title, "0");
    assert!(
        g.days
            .iter()
            .all(|d| d.rows.len() == screens::glance::MAX_TASKS)
    );
}
