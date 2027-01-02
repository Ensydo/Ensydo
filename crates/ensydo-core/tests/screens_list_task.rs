//! The list screen and the task card, worked out of a projected view
//! (mirrors `packages/kernel/test/tasks.test.ts` `listRows` and `repeat-summary.test.ts`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::Cx;
use ensydo_core::screens::length::{Length, length_word};
use ensydo_core::screens::list::{self, ListScreen};
use ensydo_core::screens::task;
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn rec(id: &str, space: &str, payload: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload.as_object().cloned(),
    }
}

fn record(kind: &str, id: &str, space: &str, fields: &Value) -> Record {
    rec(
        id,
        space,
        &json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields }),
    )
}

fn the_list(id: &str, extra: &Value) -> Record {
    let mut f = json!({ "name": id, "inbox": id == "inbox", "order": "a0", "deletedAt": null });
    if let (Some(f), Some(e)) = (f.as_object_mut(), extra.as_object()) {
        f.extend(e.clone());
    }
    record("list", id, id, &f)
}

fn item(id: &str, list: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), fields.as_object()) {
        f.extend(e.clone());
    }
    record("item", id, list, &f)
}

fn section(id: &str, list: &str, name: &str, order: &str) -> Record {
    record(
        "section",
        id,
        list,
        &json!({ "name": name, "order": order }),
    )
}

fn view(records: Vec<Record>) -> ViewData {
    let watched = IndexMap::new();
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
        },
    )
}

fn cx() -> Cx {
    let tz = Tz::named("Europe/Berlin");
    Cx {
        now: 1_781_000_000_000.0,
        today: "2026-12-15".into(),
        tz,
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

fn screen(v: &ViewData, id: &str) -> ListScreen {
    list::build(v, &cx(), id, &list::ListLook::default()).unwrap()
}

/// With completed tasks shown, among the open ones.
fn screen_done(v: &ViewData, id: &str) -> ListScreen {
    let look = list::ListLook {
        show_done: Some(true),
        ..Default::default()
    };
    list::build(v, &cx(), id, &look).unwrap()
}

fn ids(s: &ListScreen) -> Vec<(String, Option<String>, bool, u32)> {
    s.rows
        .iter()
        .map(|r| (r.task.id.clone(), r.section.clone(), r.pinned, r.depth))
        .collect()
}

#[test]
fn no_such_list_or_task() {
    let v = view(vec![the_list("l", &json!({}))]);
    assert!(list::build(&v, &cx(), "x", &list::ListLook::default()).is_none());
    assert!(task::build(&v, &cx(), "x").is_none());
}

#[test]
fn list_facts_and_sections_in_order() {
    let v = view(vec![
        the_list("inbox", &json!({})),
        the_list(
            "l",
            &json!({ "description": "About", "archivedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        section("s2", "l", "Later", "a1"),
        section("s1", "l", "Now", "a0"),
    ]);
    let s = screen(&v, "l");
    assert_eq!(
        (s.name.as_str(), s.description.as_deref()),
        ("l", Some("About"))
    );
    assert!(s.archived && !s.inbox && !s.trashed);
    let names: Vec<_> = s.sections.iter().map(|x| x.name.as_str()).collect();
    assert_eq!(names, ["Now", "Later"]);
    let inbox = screen(&v, "inbox");
    assert!(inbox.inbox);
    assert_eq!(inbox.description, None);
    assert_eq!(inbox.name, "Inbox");
}

#[test]
fn rows_pinned_first_then_no_section_then_sections() {
    let v = view(vec![
        the_list("l", &json!({})),
        section("s1", "l", "One", "a0"),
        section("s2", "l", "Two", "a1"),
        item("a", "l", &json!({ "order": "a0", "section": "s2" })),
        item("b", "l", &json!({ "order": "a1" })),
        item("c", "l", &json!({ "order": "a2", "section": "s1" })),
        item(
            "d",
            "l",
            &json!({ "order": "a3", "pinnedAt": "0000000000001" }),
        ),
        item("e", "l", &json!({ "order": "a4", "section": "gone" })),
    ]);
    let got: Vec<_> = ids(&screen(&v, "l"))
        .into_iter()
        .map(|(id, section, pinned, _)| (id, section, pinned))
        .collect();
    let s = |x: &str| Some(x.to_owned());
    assert_eq!(
        got,
        [
            ("d".to_owned(), None, true),
            ("b".to_owned(), None, false),
            ("e".to_owned(), None, false),
            ("c".to_owned(), s("s1"), false),
            ("a".to_owned(), s("s2"), false),
        ]
    );
}

#[test]
fn subtasks_follow_their_parent_open_first_and_done_ones_show_under_it() {
    let v = view(vec![
        the_list("l", &json!({})),
        item("p", "l", &json!({ "order": "a0" })),
        item("q", "l", &json!({ "order": "a1" })),
        item(
            "k1",
            "l",
            &json!({ "order": "a0", "parent": "p", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        item("k2", "l", &json!({ "order": "a1", "parent": "p" })),
    ]);
    let s = screen_done(&v, "l");
    let got: Vec<_> = ids(&s).into_iter().map(|(id, _, _, d)| (id, d)).collect();
    assert_eq!(
        got,
        [
            ("p".into(), 0),
            ("k2".into(), 1),
            ("k1".into(), 1),
            ("q".into(), 0)
        ]
    );
    // The done subtask of an open parent isn't in the Completed list, but the chip counts it.
    assert!(s.done.is_empty());
    assert_eq!(s.done_subtasks, 1);
    // Completed tasks hidden (the default): nor done subtasks under their parents.
    let hidden: Vec<_> = ids(&screen(&v, "l"))
        .into_iter()
        .map(|(id, ..)| id)
        .collect();
    assert_eq!(hidden, ["p", "k2", "q"]);
}

#[test]
fn a_subtask_in_another_section_than_its_parent_is_apart() {
    let v = view(vec![
        the_list("l", &json!({})),
        section("s1", "l", "One", "a0"),
        item("p", "l", &json!({ "order": "a0" })),
        item(
            "k",
            "l",
            &json!({ "order": "a0", "parent": "p", "section": "s1" }),
        ),
    ]);
    let s = screen(&v, "l");
    let k = s.rows.iter().find(|r| r.task.id == "k").unwrap();
    assert_eq!(
        (k.depth, k.apart.as_deref(), k.section.as_deref()),
        (0, Some("p"), Some("s1"))
    );
}

/// Folded on this device: the tasks whose subtasks don't show (the web's `foldedSubtasks`).
fn folded(v: &ViewData, id: &str, look: list::ListLook, ids: &[&str]) -> ListScreen {
    let look = list::ListLook {
        folded_subtasks: ids.iter().map(|&i| i.to_owned()).collect(),
        ..look
    };
    list::build(v, &cx(), id, &look).unwrap()
}

#[test]
fn a_folded_parent_shows_without_its_subtasks_and_says_so() {
    let v = view(vec![
        the_list("l", &json!({})),
        section("s1", "l", "One", "a0"),
        item("p", "l", &json!({ "order": "a0" })),
        item("q", "l", &json!({ "order": "a1" })),
        item("k1", "l", &json!({ "order": "a0", "parent": "p" })),
        item("g", "l", &json!({ "order": "a0", "parent": "k1" })),
        item("k2", "l", &json!({ "order": "a1", "parent": "p" })),
        // In another section: a row of its own there, folded or not.
        item(
            "k3",
            "l",
            &json!({ "order": "a2", "parent": "p", "section": "s1" }),
        ),
    ]);
    let rows = |s: &ListScreen| -> Vec<(String, Option<bool>)> {
        s.rows.iter().map(|r| (r.task.id.clone(), r.fold)).collect()
    };
    let open = |s: &ListScreen| -> Vec<(String, Option<bool>)> {
        s.parts
            .iter()
            .flat_map(|p| p.rows.iter().map(|r| (r.task.id.clone(), r.fold)))
            .collect()
    };
    let o = |id: &str, f: Option<bool>| (id.to_owned(), f);
    let shown = screen(&v, "l");
    assert_eq!(
        rows(&shown),
        [
            o("p", Some(false)),
            o("k1", Some(false)),
            o("g", None),
            o("k2", None),
            o("q", None),
            o("k3", None),
        ]
    );
    let s = folded(&v, "l", list::ListLook::default(), &["p"]);
    let want = [o("p", Some(true)), o("q", None), o("k3", None)];
    assert_eq!(rows(&s), want);
    assert_eq!(open(&s), want);
    // Folded deeper: only that subtask's subtasks go.
    let s = folded(&v, "l", list::ListLook::default(), &["k1"]);
    let got: Vec<_> = rows(&s).into_iter().map(|(id, _)| id).collect();
    assert_eq!(got, ["p", "k1", "k2", "q", "k3"]);
    // Grouped another way, the same.
    let by_priority = list::ListLook {
        view: serde_json::from_value(
            json!({ "group": "priority", "sort": "manual", "dir": "asc" }),
        )
        .ok(),
        ..Default::default()
    };
    let s = folded(&v, "l", by_priority, &["p"]);
    let got: Vec<_> = s
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| (r.task.id.clone(), r.fold)))
        .collect();
    assert_eq!(got, [o("p", Some(true)), o("q", None)]);
}

#[test]
fn a_completed_task_offers_no_fold_and_one_without_subtasks_neither() {
    let v = view(vec![
        the_list("l", &json!({})),
        item(
            "p",
            "l",
            &json!({ "order": "a0", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        item(
            "k",
            "l",
            &json!({ "order": "a0", "parent": "p", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        item("q", "l", &json!({ "order": "a1" })),
    ]);
    let s = folded(
        &v,
        "l",
        list::ListLook {
            show_done: Some(true),
            ..Default::default()
        },
        &["q"],
    );
    assert!(s.rows.iter().all(|r| r.fold.is_none()));
}

#[test]
fn done_is_newest_first_without_done_subtasks_of_open_tasks_and_drives_progress() {
    let v = view(vec![
        the_list("l", &json!({})),
        item("open", "l", &json!({ "order": "a0" })),
        item(
            "old",
            "l",
            &json!({ "completedAt": "2026-12-10T10:00:00.000Z" }),
        ),
        item(
            "new",
            "l",
            &json!({ "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        item(
            "kid",
            "l",
            &json!({ "parent": "open", "completedAt": "2026-12-14T11:00:00.000Z" }),
        ),
        item(
            "dp",
            "l",
            &json!({ "completedAt": "2026-12-12T10:00:00.000Z" }),
        ),
        item(
            "dk",
            "l",
            &json!({ "parent": "dp", "completedAt": "2026-12-12T09:00:00.000Z" }),
        ),
    ]);
    let s = screen(&v, "l");
    let done: Vec<_> = s.done.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(done, ["new", "dp", "dk", "old"]);
    // 3 of the 4 top-level tasks are done.
    assert_eq!(s.progress, 750);
}

fn card_view(task_fields: &Value, extra: Vec<Record>) -> ViewData {
    let mut records = vec![
        the_list("l", &json!({})),
        item(
            "p",
            "l",
            &json!({ "title": "Parent", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        item("t", "l", task_fields),
    ];
    records.extend(extra);
    view(records)
}

fn card(v: &ViewData) -> task::TaskCard {
    task::build(v, &cx(), "t").unwrap()
}

#[test]
fn card_notes_checklist_subtasks_comments_attachments() {
    let v = card_view(
        &json!({
            "parent": "p", "body": "Notes", "checklistMode": true, "duration": 45,
            "createdBy": "u2", "assignedBy": "u1",
            "checklist": {
                "c2": { "fields": { "text": "two", "done": true, "order": "a0" } },
                "c1": { "fields": { "text": "one", "done": false, "order": "a1" } },
                "c3": { "fields": { "text": "gone", "deletedAt": "x", "order": "a2" } },
            },
            "attachments": {
                "f1": { "fields": { "name": "a.pdf", "size": 12, "addedAt": "2" } },
                "f0": { "fields": { "name": "b.png", "type": "image/png", "size": 5, "addedAt": "1" } },
            },
        }),
        vec![
            item("k1", "l", &json!({ "parent": "t", "order": "a1" })),
            item(
                "k0",
                "l",
                &json!({ "parent": "t", "order": "a0", "completedAt": "2026-12-14T10:00:00.000Z" }),
            ),
            record(
                "comment",
                "m2",
                "l",
                &json!({ "item": "t", "body": "second", "author": "u2", "createdAt": "2026-12-14T12:00:00.000Z" }),
            ),
            record(
                "comment",
                "m1",
                "l",
                &json!({ "item": "t", "body": "first", "author": "u1", "createdAt": "2026-12-14T11:00:00.000Z", "editedAt": "2026-12-14T11:30:00.000Z" }),
            ),
        ],
    );
    let c = card(&v);
    assert_eq!(c.body, "Notes");
    assert!(c.checklist_mode);
    let lines: Vec<_> = c
        .checklist
        .iter()
        .chain(&c.checklist_done)
        .map(|l| (l.text.as_str(), l.done))
        .collect();
    assert_eq!(lines, [("one", false), ("two", true)]);
    assert_eq!(c.checklist_done.len(), 1);
    assert!(c.checklist_allowed);
    let progress = c.checklist_progress.unwrap();
    assert_eq!((progress.done, progress.total), (1, 2));
    let subs: Vec<_> = c.subtasks.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(subs, ["k1", "k0"]);
    assert_eq!(
        c.subtask_progress,
        Some(ensydo_core::screens::row::Progress { done: 1, total: 2 })
    );
    let said: Vec<_> = c.comments.iter().map(|m| m.body.as_str()).collect();
    assert_eq!(said, ["first", "second"]);
    assert_eq!(
        c.comments[0].edited_at.as_deref(),
        Some("2026-12-14T11:30:00.000Z")
    );
    let files: Vec<_> = c
        .attachments
        .iter()
        .map(|a| (a.name.as_str(), a.media_type.as_str(), a.size))
        .collect();
    assert_eq!(
        files,
        [
            ("b.png", "image/png", Some(5)),
            ("a.pdf", "application/pdf", Some(12))
        ]
    );
    assert_eq!(c.duration, Some(45));
    assert_eq!(c.created_by.as_deref(), Some("u2"));
    assert_eq!(c.parent.as_deref(), Some("p"));
    assert_eq!(c.parent_title.as_deref(), Some("Parent"));
    assert!(c.parent_done);
    assert_eq!(c.parent_list.as_deref(), Some("l"));
    assert_eq!(c.row.id, "t");
}

#[test]
fn the_card_of_a_trashed_task_says_so_and_another_is_as_it_was() {
    let card_of = |deleted: Value| {
        let mut fields = json!({ "title": "Call the vet" });
        fields["deletedAt"] = deleted;
        card(&card_view(&fields, vec![]))
    };
    let gone = card_of(json!("2026-12-14T10:00:00.000Z"));
    assert!(gone.trashed);
    assert_eq!(gone.row.title, "Call the vet");
    assert_eq!(serde_json::to_value(&gone).unwrap()["trashed"], true);
    let there = card_of(json!(null));
    assert!(!there.trashed);
    // (Said only when it is: a card kept from before this reads as one that isn't.)
    let said = serde_json::to_value(&there).unwrap();
    assert!(said.get("trashed").is_none());
    assert!(
        !serde_json::from_value::<task::TaskCard>(said)
            .unwrap()
            .trashed
    );
}

#[test]
fn card_attachments_carry_added_at_oldest_first_as_view_ts_sorts_them() {
    // `view.ts` `attachmentsOf`: `cmpText` on `addedAt` (strings by code units, a missing one
    // after every string), a stable sort (ties keep the entries' order); removed ones left out.
    let v = card_view(
        &json!({
            "attachments": {
                "f1": { "fields": { "name": "one.png", "addedAt": "2026-03-01T00:00:00.000Z" } },
                "f2": { "fields": { "name": "none.png" } },
                "f3": { "fields": { "name": "oldest.png", "addedAt": "2026-01-01T00:00:00.000Z" } },
                "f4": { "fields": { "name": "tie.png", "addedAt": "2026-03-01T00:00:00.000Z" } },
                "f5": { "fields": { "name": "none2.png", "addedAt": null } },
                "f6": { "fields": { "name": "gone.png", "addedAt": "2025-01-01T00:00:00.000Z", "deletedAt": "x" } },
            },
        }),
        vec![],
    );
    let c = card(&v);
    let files: Vec<_> = c
        .attachments
        .iter()
        .map(|a| (a.id.as_str(), a.added_at.as_deref()))
        .collect();
    assert_eq!(
        files,
        [
            ("f3", Some("2026-01-01T00:00:00.000Z")),
            ("f1", Some("2026-03-01T00:00:00.000Z")),
            ("f4", Some("2026-03-01T00:00:00.000Z")),
            ("f2", None),
            ("f5", None),
        ]
    );
    // The shell reads it as the card's `addedAt`.
    let json = serde_json::to_value(&c.attachments[0]).unwrap();
    assert_eq!(json["addedAt"], "2026-01-01T00:00:00.000Z");
    assert!(serde_json::to_value(&c.attachments[3]).unwrap()["addedAt"].is_null());
}

#[test]
fn card_repeat_next_dates_as_the_web_steps_them() {
    let v = card_view(
        &json!({
            "start": { "date": "2026-12-15", "time": null },
            "repeat": { "freq": "weekly", "interval": 1 },
        }),
        vec![],
    );
    let c = card(&v);
    assert_eq!(c.next, ["2026-12-22", "2026-12-29", "2027-01-05"]);
    assert_eq!(c.repeat.unwrap()["freq"], "weekly");
}

// @feature:tasks.repeat-wont-do
#[test]
fn card_wont_do_is_offered_and_asks_for_an_open_repeating_one() {
    let repeating = json!({
        "start": { "date": "2026-12-15", "time": null },
        "repeat": { "freq": "weekly", "interval": 1 },
    });
    let v = card_view(&repeating, vec![]);
    let c = card(&v);
    assert!(c.wont_do && c.wont_do_asks);
    let v = card_view(&json!({}), vec![]);
    let c = card(&v);
    assert!(c.wont_do && !c.wont_do_asks);
    let v = card_view(
        &json!({ "completedAt": "2026-12-01T10:00:00.000Z", "cancelled": true }),
        vec![],
    );
    assert!(!card(&v).wont_do);
    let v = card_view(&json!({ "kind": "note" }), vec![]);
    assert!(!card(&v).wont_do);
    // Done: offered (it turns won't do), without asking.
    let mut done = repeating.clone();
    done["completedAt"] = json!("2026-12-01T10:00:00.000Z");
    let v = card_view(&done, vec![]);
    let c = card(&v);
    assert!(c.wont_do && !c.wont_do_asks);
}

#[test]
fn card_offers_skip_for_an_open_repeating_one_with_a_next() {
    let repeating = json!({
        "start": { "date": "2026-12-15", "time": null },
        "repeat": { "freq": "weekly", "interval": 1 },
    });
    assert!(card(&card_view(&repeating, vec![])).skip);
    // No repeat, done, a note, or the last one of its count: nothing to skip to.
    assert!(
        !card(&card_view(
            &json!({ "start": { "date": "2026-12-15", "time": null } }),
            vec![]
        ))
        .skip
    );
    let mut done = repeating.clone();
    done["completedAt"] = json!("2026-12-01T10:00:00.000Z");
    assert!(!card(&card_view(&done, vec![])).skip);
    let mut note = repeating.clone();
    note["kind"] = json!("note");
    assert!(!card(&card_view(&note, vec![])).skip);
    let last = json!({ "start": { "date": "2026-12-15", "time": null },
                       "repeat": { "freq": "daily", "interval": 1, "left": 1 } });
    assert!(!card(&card_view(&last, vec![])).skip);
}

#[test]
fn card_repeat_ends_by_count_or_date_and_pauses() {
    let counted = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "daily", "interval": 1, "left": 2 } }),
        vec![],
    ));
    assert_eq!(counted.next, ["2026-12-16"]);
    let until = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "daily", "interval": 1, "until": "2026-12-17" } }),
        vec![],
    ));
    assert_eq!(until.next, ["2026-12-16", "2026-12-17"]);
    let paused = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "daily", "interval": 1, "paused": true } }),
        vec![],
    ));
    assert!(paused.next.is_empty() && paused.repeat.is_some());
    let after_done = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "daily", "interval": 1, "from": "done" } }),
        vec![],
    ));
    assert!(after_done.next.is_empty());
    assert!(card(&card_view(&json!({}), vec![])).repeat.is_none());
}

#[test]
fn card_picker_offers_the_webs_days_and_a_draft_start() {
    // 2026-12-15 is a Tuesday.
    let c = card(&card_view(
        &json!({ "deadline": { "date": "2026-12-18", "time": null } }),
        vec![],
    ));
    let p = &c.picker;
    assert!(p.draft);
    assert_eq!(p.start, Some(json!({ "date": "2026-12-15", "time": null })));
    let quick: Vec<_> = p
        .quick
        .iter()
        .map(|q| (q.kind.as_str(), q.date.as_str(), q.on))
        .collect();
    // The draft's Today shows picked, as the web's `isOn` reads it.
    assert_eq!(
        quick,
        [
            ("today", "2026-12-15", true),
            ("evening", "2026-12-15", false),
            ("tomorrow", "2026-12-16", false),
            ("nextWeek", "2026-12-21", false),
        ]
    );
    let deadline: Vec<_> = p
        .deadline_quick
        .iter()
        .map(|q| (q.kind.as_str(), q.date.as_str(), q.on, q.note.as_deref()))
        .collect();
    assert_eq!(
        deadline,
        [
            ("today", "2026-12-15", false, Some("weekday")),
            ("tomorrow", "2026-12-16", false, Some("weekday")),
            ("friday", "2026-12-18", true, Some("dayMonth")),
            ("nextWeek", "2026-12-21", false, Some("dayMonth")),
        ]
    );
    assert_eq!(p.countdown, Some(3));
    assert_eq!(p.week, [1, 2, 3, 4, 5, 6, 0]);
    assert!(p.repeat.is_none());
    // Someday: no draft.
    let someday = card(&card_view(&json!({ "someday": true }), vec![]));
    assert!(someday.picker.start.is_none() && !someday.picker.draft);
}

/// On a Sunday, Tomorrow and next Monday are one day: only the first is marked.
#[test]
fn card_picker_marks_one_quick_day_on_a_sunday() {
    let sunday = Cx {
        today: "2026-12-20".into(),
        ..cx()
    };
    let monday = json!({ "date": "2026-12-21", "time": null });
    let v = card_view(&json!({ "start": &monday, "deadline": &monday }), vec![]);
    let p = task::build(&v, &sunday, "t").unwrap().picker;
    for days in [&p.quick, &p.deadline_quick] {
        assert_eq!(days.iter().filter(|q| q.date == "2026-12-21").count(), 2);
        let on: Vec<_> = days.iter().filter(|q| q.on).map(|q| &q.kind).collect();
        assert_eq!(on, ["tomorrow"]);
    }
}

#[test]
fn card_picker_offers_the_lengths_the_start_can_have() {
    let length = |fields: Value| card(&card_view(&fields, vec![])).picker.length;
    let minutes = |l: &Length| l.choices.iter().map(|c| c.minutes).collect::<Vec<_>>();
    // At a time: minutes and hours, and when it ends (past midnight here).
    let timed =
        length(json!({ "start": { "date": "2026-12-15", "time": "23:30" }, "duration": 45 }));
    assert_eq!(minutes(&timed), [15, 30, 45, 60, 120, 180]);
    let on: Vec<_> = timed.choices.iter().filter(|c| c.on).collect();
    assert_eq!(on.len(), 1);
    assert_eq!((on[0].minutes, on[0].word), (45, length_word(45)));
    assert_eq!(timed.picked, Some(length_word(45)));
    assert!(!timed.other && timed.last_day.is_none());
    assert_eq!(timed.ends.as_deref(), Some("00:15"));
    // One that isn't offered is the Custom tile's.
    let custom =
        length(json!({ "start": { "date": "2026-12-15", "time": "09:00" }, "duration": 75 }));
    assert!(custom.other && custom.choices.iter().all(|c| !c.on));
    // All day: days, and the last one.
    let days = length(json!({ "start": { "date": "2026-12-30", "time": null }, "duration": 4320 }));
    assert_eq!(minutes(&days), [2880, 4320, 7200, 10080]);
    assert_eq!(days.last_day.unwrap().date, "2027-01-01");
    assert!(days.ends.is_none());
    // A length left from a time since taken away isn't one.
    let left = length(json!({ "start": { "date": "2026-12-15", "time": null }, "duration": 60 }));
    assert!(left.picked.is_none() && !left.other && left.last_day.is_none());
    // No start: today's draft; Someday: nothing to choose.
    assert_eq!(length(json!({})).from.unwrap().date, "2026-12-15");
    assert_eq!(length(json!({ "someday": true })), Length::default());
}

#[test]
fn card_picker_says_how_a_repeat_runs() {
    let c = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null }, "evening": true,
                 "repeat": { "freq": "weekly", "interval": 1, "days": [4, 0, 2], "from": "done" },
                 "repeatEnd": { "left": 4 } }),
        vec![],
    ));
    assert!(!c.picker.draft);
    assert!(c.picker.quick.iter().any(|q| q.kind == "evening" && q.on));
    let r = c.picker.repeat.unwrap();
    assert_eq!(
        (r.unit.as_str(), r.freq.as_str(), r.interval, r.workdays),
        ("week", "weekly", 1, false)
    );
    assert_eq!(r.days, [2, 4, 0]);
    assert_eq!(
        (r.end.as_str(), r.left, r.from_done),
        ("count", Some(4), true)
    );
    assert_eq!(r.next_line, "daysAfterDone");
    assert_eq!(r.own_days, [4, 0, 2]);
    assert_eq!(r.until_day, None);
    let workdays = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "weekly", "interval": 1, "days": [1, 2, 3, 4, 5] } }),
        vec![],
    ))
    .picker
    .repeat
    .unwrap();
    assert_eq!((workdays.unit.as_str(), workdays.workdays), ("day", true));
    let monthly = card(&card_view(
        &json!({ "start": { "date": "2027-02-28", "time": null },
                 "repeat": { "freq": "monthly", "interval": 2, "day": 31, "last": true },
                 "repeatEnd": { "paused": true } }),
        vec![],
    ))
    .picker
    .repeat
    .unwrap();
    assert_eq!((monthly.month_day, monthly.last), (31, true));
    assert!(monthly.own_days.is_empty());
    let until = card(&card_view(
        &json!({ "start": { "date": "2026-12-15", "time": null },
                 "repeat": { "freq": "weekly", "interval": 1 },
                 "repeatEnd": { "until": "2027-03-01" } }),
        vec![],
    ))
    .picker
    .repeat
    .unwrap();
    // Falls on the start's day: no days of its own.
    assert!(until.own_days.is_empty());
    assert_eq!(until.days.len(), 1);
    let day = until.until_day.unwrap();
    assert_eq!(day.date, "2027-03-01");
    assert!(day.days > 0);
    assert_eq!((monthly.paused, monthly.next_line.as_str()), (true, "none"));
}

// @feature:tasks.repeat @feature:habits.create
#[test]
fn a_repeat_says_whether_a_routine_can_have_its_rhythm() {
    let can = |repeat: Value| {
        card(&card_view(
            &json!({ "start": { "date": "2026-12-15", "time": null }, "repeat": repeat }),
            vec![],
        ))
        .picker
        .repeat
        .unwrap()
        .routine
    };
    assert!(can(json!({ "freq": "daily", "interval": 3 })));
    assert!(can(
        json!({ "freq": "weekly", "interval": 1, "days": [1, 3] })
    ));
    assert!(can(json!({ "freq": "weekly", "interval": 2 })));
    assert!(can(json!({ "freq": "monthly", "interval": 1 })));
    assert!(can(json!({ "freq": "yearly", "interval": 1 })));
    // A routine has no weekdays in every second week, no last day of the month, and at most 999.
    assert!(!can(
        json!({ "freq": "weekly", "interval": 2, "days": [1, 3] })
    ));
    assert!(!can(
        json!({ "freq": "monthly", "interval": 1, "day": 31, "last": true })
    ));
    assert!(!can(json!({ "freq": "yearly", "interval": 84 })));
}

#[test]
fn card_reminders_sorted_with_when_they_fire() {
    // Berlin is UTC+1 in winter: 2026-12-20 10:00 is 09:00 UTC.
    let v = card_view(
        &json!({
            "start": { "date": "2026-12-20", "time": "10:00" },
            "reminders": [0, 60, 10],
            "deadline": { "date": "2026-12-24", "time": null },
            "deadlineReminders": [540, -1440],
        }),
        vec![],
    );
    let c = card(&v);
    let start_ms: i64 = 1_797_757_200_000; // 2026-12-20T09:00:00Z
    let mins: Vec<_> = c
        .reminders
        .iter()
        .map(|r| r.minutes.as_f64().unwrap())
        .collect();
    assert_eq!(mins, [0.0, 10.0, 60.0]);
    let at: Vec<_> = c.reminders.iter().map(|r| r.at).collect();
    assert_eq!(
        at,
        [
            Some(start_ms),
            Some(start_ms + 600_000),
            Some(start_ms + 3_600_000)
        ]
    );
    // All day: whole days and a time of day on the wall clock.
    let dl: Vec<_> = c
        .deadline_reminders
        .iter()
        .map(|r| r.minutes.as_f64().unwrap())
        .collect();
    assert_eq!(dl, [-1440.0, 540.0]);
    // 2026-12-24 09:00 Berlin = 08:00Z; the day before 00:00 Berlin = 2026-12-22T23:00Z.
    assert_eq!(c.deadline_reminders[1].at, Some(1_798_099_200_000));
    assert_eq!(c.deadline_reminders[0].at, Some(1_797_980_400_000));
    // Each says when it fires on the wall clock, and how long before.
    let fires = c.deadline_reminders[0].fires.as_ref().unwrap();
    assert_eq!(
        (fires.date.as_str(), fires.time.as_deref()),
        ("2026-12-23", Some("00:00"))
    );
    let word = &c.deadline_reminders[0].word;
    assert_eq!(
        (word.kind, word.amount),
        (task::ReminderKind::DaysBefore, 1)
    );
    let fires = c.reminders[2].fires.as_ref().unwrap();
    assert_eq!(fires.time.as_deref(), Some("11:00"));
    // The chips are said too, in their order.
    assert_eq!(
        c.reminder_choices.words.len(),
        c.reminder_choices.chips.len()
    );
    assert_eq!(c.reminder_choices.words[0].kind, task::ReminderKind::OnTime);
    // 0 is set, -5 isn't; the deadline's 9:00 on the day is.
    assert_eq!(&c.reminder_choices.on[..2], [true, false]);
    assert!(c.deadline_reminder_choices.on[0]);
    // Each says which date they're before.
    let due = c.reminder_choices.due.as_ref().unwrap();
    assert_eq!(
        (due.date.as_str(), due.time.as_deref()),
        ("2026-12-20", Some("10:00"))
    );
    assert_eq!(
        c.deadline_reminder_choices.due.as_ref().unwrap().date,
        "2026-12-24"
    );
}

#[test]
fn the_automatic_reminder_stored_as_a_float_is_pressed() {
    let c = card(&card_view(
        &json!({ "start": { "date": "2026-12-20", "time": "10:00" }, "reminders": [0.0] }),
        vec![],
    ));
    assert!(c.reminder_choices.on[0]);
}

#[test]
fn card_reminder_without_its_date_has_no_time() {
    let c = card(&card_view(&json!({ "reminders": [15] }), vec![]));
    assert_eq!(c.reminders.len(), 1);
    assert_eq!(c.reminders[0].at, None);
}

#[cfg(feature = "markdown")]
#[test]
fn card_lists_the_tasks_its_notes_link_to_that_the_device_has() {
    use ensydo_kernel::links::link_code;
    let id = "2f6c1b52-8a41-4d36-9a27-5e9d3c1b7a40";
    let done = "9b1d4e07-3c52-4f18-8e6a-0a7b2d5c9e13";
    let code = link_code(id);
    let done_code = link_code(done);
    let body = format!(
        "See [that](https://app.ensydo.com/t/{code}) and https://other.example/t/{done_code}, \
         [gone](https://app.ensydo.com/t/AbCd1234), [again](https://app.ensydo.com/t/{code}) \
         [l](https://app.ensydo.com/l/{code})"
    );
    let v = card_view(
        &json!({ "body": body }),
        vec![
            item(id, "l", &json!({ "title": "Buy [milk](https://x.y)" })),
            item(
                done,
                "l2",
                &json!({ "title": "  ", "completedAt": "2026-12-14T10:00:00.000Z" }),
            ),
        ],
    );
    let linked = card(&v).linked;
    // Each once, in order of appearance; the unknown code isn't there (it shows as its code).
    assert_eq!(
        linked,
        vec![
            task::LinkedTask {
                code,
                id: id.into(),
                title: "Buy milk".into(),
                done: false,
                list_id: "l".into()
            },
            task::LinkedTask {
                code: done_code,
                id: done.into(),
                title: String::new(),
                done: true,
                list_id: "l2".into()
            },
        ]
    );
    // A card without links has none.
    assert!(
        card(&card_view(&json!({ "body": "plain" }), vec![]))
            .linked
            .is_empty()
    );
}

#[cfg(feature = "markdown")]
#[test]
fn card_lists_the_tasks_its_title_links_to_too() {
    use ensydo_kernel::links::link_code;
    let id = "2f6c1b52-8a41-4d36-9a27-5e9d3c1b7a40";
    let code = link_code(id);
    let v = card_view(
        &json!({ "title": format!("Ask about https://app.ensydo.com/t/{code}"), "body": "" }),
        vec![item(id, "l", &json!({ "title": "Trip" }))],
    );
    let linked = card(&v).linked;
    assert_eq!(linked.len(), 1);
    assert_eq!(
        (linked[0].code.as_str(), linked[0].title.as_str()),
        (code.as_str(), "Trip")
    );
}

/// A checklist's lines say where their links are, open and ticked, and the tasks those point to
/// are in the card's too (RVjr348K).
// @feature:tasks.checklist-links
#[cfg(feature = "markdown")]
#[test]
fn card_finds_the_links_in_its_checklists_lines() {
    use ensydo_kernel::links::link_code;
    let id = "2f6c1b52-8a41-4d36-9a27-5e9d3c1b7a40";
    let url = format!("https://app.ensydo.com/t/{}", link_code(id));
    let v = card_view(
        &json!({ "checklist": {
            "c1": { "fields": { "text": "See [docs](https://x.org)", "done": false, "order": "a0" } },
            "c2": { "fields": { "text": "Milk, [no](javascript:alert(1))", "done": false, "order": "a1" } },
            "c3": { "fields": { "text": url, "done": true, "order": "a2" } },
        } }),
        vec![item(id, "l", &json!({ "title": "Trip" }))],
    );
    let c = card(&v);
    let links = |l: &task::CheckItem| -> Vec<(String, String)> {
        (l.title_links.iter())
            .map(|k| (k.text.clone(), k.url.clone()))
            .collect()
    };
    assert_eq!(c.checklist[0].text, "See [docs](https://x.org)");
    assert_eq!(
        links(&c.checklist[0]),
        [("docs".to_owned(), "https://x.org/".to_owned())]
    );
    assert!(c.checklist[1].title_links.is_empty());
    assert_eq!(links(&c.checklist_done[0])[0].1, url);
    assert_eq!(c.linked.len(), 1);
    assert_eq!(c.linked[0].title, "Trip");
}

#[cfg(feature = "markdown")]
#[test]
fn card_lists_the_tasks_its_comments_link_to_too() {
    use ensydo_kernel::links::link_code;
    let id = "2f6c1b52-8a41-4d36-9a27-5e9d3c1b7a40";
    let url = format!("https://app.ensydo.com/t/{}", link_code(id));
    let shown = |body: &str| {
        let comment = record(
            "comment",
            "c1",
            "l",
            &json!({ "item": "t", "author": "u2", "body": format!("See {url}"), "createdAt": "2026-12-14T10:00:00.000Z" }),
        );
        let trip = item(id, "l", &json!({ "title": "Trip" }));
        card(&card_view(&json!({ "body": body }), vec![trip, comment])).linked
    };
    let titles = |body: &str| -> Vec<String> { shown(body).into_iter().map(|t| t.title).collect() };
    assert_eq!(titles(""), ["Trip"]);
    // Once, when the description links to it as well.
    assert_eq!(titles(&url), ["Trip"]);
}

/// Each part as (key, its rows' ids, its open count).
fn parts(s: &ListScreen) -> Vec<(String, Vec<String>, u32)> {
    s.parts
        .iter()
        .map(|p| {
            let rows = p.rows.iter().map(|r| r.task.id.clone()).collect();
            (p.key.clone(), rows, p.open)
        })
        .collect()
}

#[test]
fn parts_by_section_pinned_then_no_section_then_every_section_then_completed() {
    let v = view(vec![
        the_list("l", &json!({})),
        section("s1", "l", "One", "a0"),
        section("s2", "l", "Two", "a1"),
        section("s3", "l", "Empty", "a2"),
        item("a", "l", &json!({ "order": "a0", "section": "s2" })),
        item("b", "l", &json!({ "order": "a1" })),
        item("bk", "l", &json!({ "order": "a0", "parent": "b" })),
        // A section that isn't the list's: without a section.
        item("e", "l", &json!({ "order": "a4", "section": "gone" })),
        // A pinned task's subtask is under it, in Pinned.
        item("dk", "l", &json!({ "order": "a0", "parent": "d" })),
        item("c", "l", &json!({ "order": "a2", "section": "s1" })),
        item(
            "d",
            "l",
            &json!({ "order": "a3", "pinnedAt": "0000000000001" }),
        ),
        // A subtask in another section than its parent goes to its own.
        item(
            "ck",
            "l",
            &json!({ "order": "a0", "parent": "b", "section": "s1" }),
        ),
        item(
            "x",
            "l",
            &json!({ "order": "a5", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
    ]);
    let look = list::ListLook {
        show_done: Some(true),
        done_section: Some(true),
        ..Default::default()
    };
    let s = list::build(&v, &cx(), "l", &look).unwrap();
    let ids = |x: &[&str]| x.iter().map(|&i| i.to_owned()).collect::<Vec<_>>();
    assert_eq!(
        parts(&s),
        [
            ("pinned".to_owned(), ids(&["d", "dk"]), 1),
            ("none".to_owned(), ids(&["b", "bk", "e"]), 2),
            ("sec:s1".to_owned(), ids(&["ck", "c"]), 2),
            ("sec:s2".to_owned(), ids(&["a"]), 1),
            ("sec:s3".to_owned(), ids(&[]), 0),
            // Completed counts its tasks.
            ("done".to_owned(), ids(&["x"]), 1),
        ]
    );
    assert_eq!(s.parts[0].head, Some(list::PartHead::Pinned));
    assert_eq!(s.parts[1].head, None);
    assert_eq!(
        s.parts[4].head,
        Some(list::PartHead::Section {
            id: "s3".into(),
            name: "Empty".into(),
            first: false,
            last: true,
            plus: true,
        })
    );
    assert_eq!(s.parts[5].head, Some(list::PartHead::Completed));
    let json = serde_json::to_value(&s.parts).unwrap();
    assert_eq!(json[1]["head"], Value::Null);
    assert_eq!(
        json[2]["head"],
        json!({ "kind": "section", "id": "s1", "name": "One", "first": true, "last": false })
    );
    assert_eq!(json[5]["head"], json!({ "kind": "completed" }));
    // Shown inline, completed tasks aren't counted as open.
    let inline = list::build(
        &v,
        &cx(),
        "l",
        &list::ListLook {
            show_done: Some(true),
            done_section: Some(false),
            ..Default::default()
        },
    )
    .unwrap();
    let none = inline.parts.iter().find(|p| p.key == "none").unwrap();
    assert!(none.rows.iter().any(|r| r.task.id == "x"));
    assert_eq!(none.open, 2);
    // Completed tasks not shown as a section: no Completed part.
    assert!(screen(&v, "l").parts.iter().all(|p| p.key != "done"));
}

#[test]
fn parts_of_another_grouping_are_its_groups() {
    let v = view(vec![
        the_list("l", &json!({})),
        item("hi", "l", &json!({ "order": "a0", "priority": 3 })),
        item("lo", "l", &json!({ "order": "a1" })),
        item(
            "p",
            "l",
            &json!({ "order": "a2", "pinnedAt": "0000000000001" }),
        ),
    ]);
    let look = list::ListLook {
        view: Some(
            serde_json::from_value(json!({ "group": "priority", "sort": "manual", "dir": "asc" }))
                .unwrap(),
        ),
        ..Default::default()
    };
    let s = list::build(&v, &cx(), "l", &look).unwrap();
    let keys: Vec<_> = s.parts.iter().map(|p| p.key.as_str()).collect();
    assert_eq!(keys.len(), s.groups.len());
    assert_eq!(s.parts[0].head, Some(list::PartHead::Pinned));
    for (p, g) in s.parts.iter().zip(&s.groups).skip(1) {
        assert_eq!(p.head, Some(list::PartHead::Group { key: g.key.clone() }));
        assert_eq!(p.rows, g.rows);
    }
    let json = serde_json::to_value(&s.parts[1]).unwrap();
    assert_eq!(json["head"]["kind"], "group");
    assert_eq!(json["head"]["key"]["kind"], "priority");
}

/// The When chip's facts, which the shell words (`DueEditor.svelte`, `dates.ts`); today is
/// 2026-12-15.
fn chip(fields: &Value) -> Option<task::WhenChip> {
    card(&card_view(fields, vec![])).when.chip
}

#[test]
fn when_chip_says_the_start_then_the_deadline() {
    let c = chip(&json!({
        "start": { "date": "2026-12-16", "time": "16:30" },
        "duration": 60,
        "deadline": { "date": "2026-12-18", "time": null },
        "repeat": { "freq": "daily", "interval": 1 },
        "deadlineReminders": [540],
    }))
    .unwrap();
    let s = c.start.unwrap();
    assert_eq!((s.date.as_str(), s.days), ("2026-12-16", 1));
    // 16:30 for an hour ends at 17:30 ("4:30 PM–5:30 PM").
    assert_eq!(c.ends.as_deref(), Some("17:30"));
    assert!(c.last_day.is_none());
    // Three days to go: "3 days left"; not "Due by" after a start.
    assert_eq!(c.left, Some(3));
    assert!(!c.due_by && !c.someday);
    assert!(c.repeat && c.bell);
}

#[test]
fn when_chip_spans_an_all_day_start_over_its_days() {
    // Two and a half days from 16 Dec: through 18 Dec. A timed start ends past midnight.
    let c = chip(&json!({ "start": { "date": "2026-12-16", "time": null }, "duration": 3600 }))
        .unwrap();
    assert_eq!(c.last_day.unwrap().date, "2026-12-18");
    assert!(c.ends.is_none());
    let late = chip(&json!({ "start": { "date": "2026-12-16", "time": "23:30" }, "duration": 90 }))
        .unwrap();
    assert_eq!(late.ends.as_deref(), Some("01:00"));
    assert!(late.last_day.is_none());
}

#[test]
fn when_chip_says_a_lone_deadline_as_due_by_past_its_last_week() {
    let far = chip(&json!({ "deadline": { "date": "2026-12-31", "time": null } })).unwrap();
    assert!(far.start.is_none() && far.due_by && far.left.is_none());
    let week = chip(&json!({ "deadline": { "date": "2026-12-22", "time": null } })).unwrap();
    assert!(!week.due_by);
    assert_eq!(week.left, Some(7));
    // Today and missed read as a date.
    let today = chip(&json!({ "deadline": { "date": "2026-12-15", "time": null } })).unwrap();
    assert!(!today.due_by && today.left.is_none());
}

#[test]
fn when_chip_is_someday_without_a_start_and_none_without_anything_or_for_a_note() {
    let s = chip(&json!({ "someday": true, "deadline": { "date": "2027-02-01", "time": null } }))
        .unwrap();
    assert!(s.someday && s.start.is_none());
    // After Someday the deadline is said as itself, not "Due by".
    assert!(!s.due_by);
    assert!(chip(&json!({})).is_none());
    assert!(
        chip(&json!({ "kind": "note", "start": { "date": "2026-12-16", "time": null } })).is_none()
    );
}

#[test]
fn when_chip_rings_only_for_the_date_its_reminders_are_on() {
    // Reminders on a start it doesn't have (Someday), or on a deadline it doesn't have: no bell.
    let s = chip(&json!({ "someday": true, "reminders": [540] })).unwrap();
    assert!(!s.bell);
    let d = chip(
        &json!({ "start": { "date": "2026-12-16", "time": null }, "deadlineReminders": [540] }),
    )
    .unwrap();
    assert!(!d.bell);
    let both =
        chip(&json!({ "start": { "date": "2026-12-16", "time": null }, "reminders": [540] }))
            .unwrap();
    assert!(both.bell);
    // A length too long for any day still ends somewhere.
    let huge = chip(&json!({ "start": { "date": "2026-12-16", "time": "10:00" }, "duration": 18_446_744_073_709_551_615_u64 })).unwrap();
    assert!(huge.ends.is_some());
}

#[test]
fn card_says_who_its_assigned_to() {
    assert!(card(&card_view(&json!({}), vec![])).assignee.is_none());
    let mine = card(&card_view(&json!({ "assignee": "u1" }), vec![]))
        .assignee
        .unwrap();
    assert_eq!((mine.id.as_str(), mine.you), ("u1", true));
    let theirs = card(&card_view(&json!({ "assignee": "u2" }), vec![]))
        .assignee
        .unwrap();
    assert_eq!((theirs.id.as_str(), theirs.you), ("u2", false));
    // No profile shared: the person glyph on a colour from their id.
    assert_eq!(theirs.avatar.letters, "");
    assert!(!theirs.avatar.color.is_empty());
    // A note shows no assignee.
    let note = card(&card_view(
        &json!({ "assignee": "u2", "kind": "note" }),
        vec![],
    ));
    assert!(note.assignee.is_none());
}

#[test]
fn a_notes_card_shows_no_subtasks() {
    let v = card_view(
        &json!({ "kind": "note" }),
        vec![item("k1", "l", &json!({ "parent": "t", "order": "a1" }))],
    );
    let c = card(&v);
    assert!(c.subtasks.is_empty());
    assert_eq!(c.subtask_progress, None);
}

/// A section's heading takes the + dragged into the list only while the section shows no rows
/// (`drop-room.svelte.ts` `measureSpots`): with rows, the + goes beside them, as a task added at
/// the heading would land at the section's end, maybe far below it (hkuvXXNi).
// @feature:tasks.add-drag-plus
#[test]
fn a_section_heading_takes_the_plus_only_while_it_shows_no_rows() {
    let v = view(vec![
        the_list("l", &json!({})),
        section("s1", "l", "Full", "a0"),
        section("s2", "l", "Empty", "a1"),
        section("s3", "l", "Done", "a2"),
        item("a", "l", &json!({ "order": "a0", "section": "s1" })),
        item(
            "x",
            "l",
            &json!({ "order": "a1", "section": "s3", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
    ]);
    let plus = |look: &list::ListLook| -> Vec<(String, bool)> {
        list::build(&v, &cx(), "l", look)
            .unwrap()
            .parts
            .into_iter()
            .filter_map(|p| match p.head {
                Some(list::PartHead::Section { plus, .. }) => Some((p.key, plus)),
                _ => None,
            })
            .collect()
    };
    let hidden = list::ListLook::default();
    assert_eq!(
        plus(&hidden),
        [
            ("sec:s1".to_owned(), false),
            ("sec:s2".to_owned(), true),
            // Its completed task hidden, it shows none.
            ("sec:s3".to_owned(), true),
        ]
    );
    let inline = list::ListLook {
        show_done: Some(true),
        done_section: Some(false),
        ..Default::default()
    };
    assert_eq!(plus(&inline)[2], ("sec:s3".to_owned(), false));
    let s = list::build(&v, &cx(), "l", &hidden).unwrap();
    let json = serde_json::to_value(&s.parts).unwrap();
    assert_eq!(json[0]["head"].get("plus"), None);
    assert_eq!(json[1]["head"]["plus"], true);
}

/// A notebook (1Gbh2nbZ): its notes' rows carry their first lines, one per line, whatever View
/// options say; its tasks don't; a list that isn't one says nothing.
#[test]
fn a_notebooks_notes_show_their_first_lines() {
    let v = view(vec![
        the_list("ideas", &json!({})),
        item(
            "n1",
            "ideas",
            &json!({ "kind": "note", "title": "Garden", "body": "# Seeds\n\nand **tools**\nthird\nfourth" }),
        ),
        item("n2", "ideas", &json!({ "kind": "note", "title": "Empty" })),
        item(
            "t1",
            "ideas",
            &json!({ "title": "Buy seeds", "body": "at the market" }),
        ),
    ]);
    let look = list::ListLook {
        notebook: Some(true),
        ..Default::default()
    };
    let s = list::build(&v, &cx(), "ideas", &look).unwrap();
    assert!(s.notebook);
    let described: Vec<(String, Option<String>)> = s
        .rows
        .iter()
        .chain(s.parts.iter().flat_map(|p| &p.rows))
        .map(|r| (r.task.id.clone(), r.description.clone()))
        .collect();
    assert!(described.contains(&("n1".into(), Some("Seeds\nand tools\nthird".into()))));
    assert!(described.contains(&("n2".into(), None)));
    assert!(described.contains(&("t1".into(), None)));
    let plain = screen(&v, "ideas");
    assert!(!plain.notebook);
    assert!(plain.rows.iter().all(|r| r.description.is_none()));
}
