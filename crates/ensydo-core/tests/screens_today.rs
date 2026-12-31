//! Today's model: what the web's Today shows with its default config.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_core::features::batch::TodayDrop;
use ensydo_core::screens::Cx;
use ensydo_core::screens::arrange::{Dir, Grouping, OverduePlace, Sorting, ViewConfig};
use ensydo_core::screens::browse::ListIcon;
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::row::TaskRow;
use ensydo_core::screens::today::{Today, build};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

const TODAY: &str = "2026-12-15";

fn rec(id: &str, space: &str, payload: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload.as_object().cloned(),
    }
}

fn list(id: &str, order: &str, inbox: bool, deleted: bool) -> Record {
    let deleted_at = if deleted {
        json!("2026-12-01T00:00:00.000Z")
    } else {
        Value::Null
    };
    let fields = json!({ "name": id, "inbox": inbox, "order": order, "deletedAt": deleted_at });
    rec(
        id,
        id,
        &json!({ "type": "list", "schema": 4, "t": "00000000100aa", "fields": fields }),
    )
}

fn task(id: &str, list: &str, extra: &Value) -> Record {
    let mut fields = json!({ "kind": "task", "title": id, "order": id });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    rec(
        id,
        list,
        &json!({ "type": "item", "schema": 4, "t": "00000000100aa", "fields": fields }),
    )
}

fn day(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

/// Today by list, by date: what most of these tests look at (the web's default; the native one
/// until chosen is by date, the most important first, 6zRmgfRH).
fn by_list() -> ListLook {
    serde_json::from_value(
        json!({ "view": { "group": "list", "sort": "due", "dir": "asc", "picked": 7 } }),
    )
    .unwrap()
}

fn today_of(records: Vec<Record>) -> Today {
    today_looking(records, &by_list())
}

fn today_looking(records: Vec<Record>, look: &ListLook) -> Today {
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let cx = Cx {
        // 2026-12-15 12:00 in Berlin is 11:00 UTC.
        now: 1_765_796_400_000.0,
        today: TODAY.into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    };
    build(&view, &cx, &|_| None, look)
}

fn titles(rows: &[TaskRow]) -> Vec<&str> {
    rows.iter().map(|r| r.title.as_str()).collect()
}

fn base() -> Vec<Record> {
    vec![
        list("inbox", "a0", true, false),
        list("work", "a1", false, false),
    ]
}

#[test]
fn starts_today_past_and_future() {
    let mut r = base();
    r.push(task("now", "inbox", &json!({ "start": day(TODAY) })));
    r.push(task(
        "past",
        "inbox",
        &json!({ "start": day("2026-12-10") }),
    ));
    r.push(task(
        "later",
        "inbox",
        &json!({ "start": day("2026-12-20") }),
    ));
    r.push(task("nodate", "inbox", &json!({})));
    let t = today_of(r);
    assert_eq!(t.today, TODAY);
    assert!(t.next_day_at.is_some());
    assert_eq!(titles(&t.overdue), ["past"]);
    assert_eq!(t.groups.len(), 1);
    assert_eq!(titles(&t.groups[0].rows), ["now"]);
}

#[test]
fn deadline_today_is_the_day_and_a_missed_one_is_overdue() {
    let mut r = base();
    r.push(task("due", "inbox", &json!({ "deadline": day(TODAY) })));
    r.push(task(
        "missed",
        "inbox",
        &json!({ "deadline": day("2026-12-14") }),
    ));
    let t = today_of(r);
    assert_eq!(titles(&t.groups[0].rows), ["due"]);
    assert_eq!(titles(&t.overdue), ["missed"]);
}

/// Until chosen on this device, Today is by date, the most important first, whatever the list
/// (6zRmgfRH).
// @feature:views.today-default
#[test]
fn until_chosen_today_is_by_date_the_most_important_first() {
    let mut r = base();
    r.push(task(
        "low",
        "inbox",
        &json!({ "start": day(TODAY), "priority": 1 }),
    ));
    r.push(task(
        "high",
        "work",
        &json!({ "start": day(TODAY), "priority": 3 }),
    ));
    r.push(task(
        "mid",
        "inbox",
        &json!({ "start": day(TODAY), "priority": 2 }),
    ));
    let t = today_looking(r, &ListLook::default());
    assert_eq!(
        (t.options.group, t.options.sort),
        (Grouping::Due, Sorting::Priority)
    );
    let all: Vec<&str> = t.groups.iter().flat_map(|g| titles(&g.rows)).collect();
    assert_eq!(all, ["high", "mid", "low"]);
}

#[test]
fn overdue_by_priority_then_longest_first() {
    let mut r = base();
    r.push(task(
        "recent",
        "inbox",
        &json!({ "start": day("2026-12-14") }),
    ));
    r.push(task(
        "oldest",
        "inbox",
        &json!({ "start": day("2026-12-01") }),
    ));
    r.push(task(
        "deadline",
        "work",
        &json!({ "deadline": day("2026-12-05") }),
    ));
    r.push(task(
        "tie_hi",
        "work",
        &json!({ "start": day("2026-12-05"), "priority": 3 }),
    ));
    let t = today_of(r);
    // 12-01, then the two on 12-05 with the higher priority first, then 12-14.
    assert_eq!(
        titles(&t.overdue),
        ["oldest", "tie_hi", "deadline", "recent"]
    );
}

#[test]
fn pinned_leave_the_other_groups_in_pinned_order() {
    let mut r = base();
    r.push(task(
        "p2",
        "inbox",
        &json!({ "start": day(TODAY), "pinnedAt": "2026-12-02T10:00:00.000Z" }),
    ));
    r.push(task(
        "p1",
        "work",
        &json!({ "start": day("2026-12-01"), "pinnedAt": "2026-12-01T10:00:00.000Z" }),
    ));
    r.push(task("plain", "inbox", &json!({ "start": day(TODAY) })));
    let t = today_of(r);
    assert_eq!(titles(&t.pinned), ["p1", "p2"]);
    assert!(t.overdue.is_empty());
    assert_eq!(titles(&t.groups[0].rows), ["plain"]);
    assert_eq!(t.groups.len(), 1);
}

#[test]
fn evening_is_its_own_group() {
    let mut r = base();
    r.push(task(
        "eve",
        "inbox",
        &json!({ "start": day(TODAY), "evening": true }),
    ));
    r.push(task("day", "inbox", &json!({ "start": day(TODAY) })));
    // The flag only counts on the day itself: an earlier start is overdue.
    r.push(task(
        "old_eve",
        "inbox",
        &json!({ "start": day("2026-12-14"), "evening": true }),
    ));
    let t = today_of(r);
    assert_eq!(titles(&t.evening), ["eve"]);
    assert_eq!(titles(&t.groups[0].rows), ["day"]);
    assert_eq!(titles(&t.overdue), ["old_eve"]);
}

#[test]
fn done_today_but_not_yesterday_newest_first() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        &json!({ "start": day(TODAY), "completedAt": "2026-12-15T08:00:00.000Z" }),
    ));
    r.push(task(
        "b",
        "work",
        &json!({ "start": day(TODAY), "completedAt": "2026-12-15T09:00:00.000Z" }),
    ));
    r.push(task(
        "yesterday",
        "inbox",
        &json!({ "start": day(TODAY), "completedAt": "2026-12-14T09:00:00.000Z" }),
    ));
    // Not in Today: started later.
    r.push(task(
        "other",
        "inbox",
        &json!({ "start": day("2026-12-20"), "completedAt": "2026-12-15T09:00:00.000Z" }),
    ));
    let t = today_of(r);
    assert_eq!(titles(&t.done), ["b", "a"]);
    assert!(t.groups.is_empty());
}

#[test]
fn done_follows_the_local_day() {
    // 23:30 UTC on the 14th is 00:30 on the 15th in Berlin.
    let mut r = base();
    r.push(task(
        "late",
        "inbox",
        &json!({ "start": day(TODAY), "completedAt": "2026-12-14T23:30:00.000Z" }),
    ));
    let t = today_of(r);
    assert_eq!(titles(&t.done), ["late"]);
}

#[test]
fn groups_follow_the_lists_order_and_sort_by_date_then_priority() {
    let mut r = vec![
        list("work", "a2", false, false),
        list("inbox", "a0", true, false),
        list("home", "a1", false, false),
    ];
    r.push(task("w1", "work", &json!({ "start": day(TODAY) })));
    r.push(task("h_dead", "home", &json!({ "deadline": day(TODAY) })));
    r.push(task(
        "h_pri",
        "home",
        &json!({ "start": day(TODAY), "priority": 2 }),
    ));
    r.push(task("i1", "inbox", &json!({ "start": day(TODAY) })));
    let t = today_of(r);
    let ids: Vec<&str> = t
        .groups
        .iter()
        .map(|g| g.list.as_ref().unwrap().list_id.as_str())
        .collect();
    assert_eq!(ids, ["inbox", "home", "work"]);
    assert_eq!(t.groups[1].list.as_ref().unwrap().name, "home");
    assert_eq!(titles(&t.groups[1].rows), ["h_pri", "h_dead"]);
}

#[test]
fn tasks_of_lists_that_are_not_shown_stay_out() {
    let mut r = base();
    r.push(list("gone", "a9", false, true));
    r.push(task("hidden", "gone", &json!({ "start": day(TODAY) })));
    r.push(task("shown", "work", &json!({ "start": day(TODAY) })));
    let t = today_of(r);
    assert_eq!(t.groups.len(), 1);
    assert_eq!(titles(&t.groups[0].rows), ["shown"]);
}

#[test]
fn a_lists_group_carries_its_icon_and_colour_for_its_heading() {
    let mut r = base();
    let mut fields =
        json!({ "name": "Agents", "order": "a2", "icon": "lucide:bot", "color": "violet" });
    fields["inbox"] = json!(false);
    r.push(rec(
        "agents",
        "agents",
        &json!({ "type": "list", "schema": 4, "t": "00000000100aa", "fields": fields }),
    ));
    r.push(task("a1", "agents", &json!({ "start": day(TODAY) })));
    r.push(task("i1", "inbox", &json!({ "start": day(TODAY) })));
    let t = today_of(r);
    let list = |id: &str| {
        t.groups
            .iter()
            .filter_map(|g| g.list.as_ref())
            .find(|l| l.list_id == id)
            .unwrap()
    };
    let agents = list("agents");
    assert_eq!(agents.icon, ListIcon::Lucide { name: "bot".into() });
    assert_eq!(agents.color.as_deref(), Some("violet"));
    let inbox = list("inbox");
    assert_eq!(
        inbox.icon,
        ListIcon::Lucide {
            name: "inbox".into()
        }
    );
    assert_eq!(inbox.color, None);
    assert!(inbox.inbox && !agents.inbox);
}

// @feature:tasks.drag-reorder
#[test]
fn a_drag_shows_the_lists_without_tasks_and_the_evening_where_they_go() {
    let mut records = vec![
        list("l1", "a", true, false),
        list("l2", "b", false, false),
        list("l3", "c", false, false),
    ];
    records.push(task(
        "late",
        "l1",
        &json!({ "deadline": day("2026-12-10") }),
    ));
    records.push(task("b", "l2", &json!({ "start": day(TODAY) })));
    let t = today_of(records);
    // Parts: Overdue (0), l2 (1). l1 goes before l2's group, l3 and This Evening after it.
    assert_eq!(t.groups.len(), 1);
    assert_eq!(t.groups[0].drop, Some(TodayDrop::List("l2".into())));
    let empty: Vec<(Option<&str>, &TodayDrop, u32)> = t
        .empty
        .iter()
        .map(|e| {
            (
                e.list.as_ref().map(|l| l.list_id.as_str()),
                &e.drop,
                e.before,
            )
        })
        .collect();
    assert_eq!(
        empty,
        vec![
            (Some("l1"), &TodayDrop::List("l1".into()), 1),
            (Some("l3"), &TodayDrop::List("l3".into()), 2),
            (None, &TodayDrop::Evening, 2),
        ]
    );
    assert!(t.empty[0].list.as_ref().unwrap().inbox);
    // With this evening's tasks, no empty Evening.
    let mut records = vec![list("l1", "a", true, false)];
    records.push(task(
        "e",
        "l1",
        &json!({ "evening": true, "start": day(TODAY) }),
    ));
    let t = today_of(records);
    assert_eq!(t.empty.len(), 1);
    assert_eq!(t.empty[0].drop, TodayDrop::List("l1".into()));
}

// @feature:tasks.drag-reorder
#[test]
fn grouped_otherwise_a_drag_shows_only_the_evening_before_an_overdue_at_the_bottom() {
    let mut records = vec![list("l1", "a", true, false), list("l2", "b", false, false)];
    records.push(task(
        "late",
        "l1",
        &json!({ "deadline": day("2026-12-10") }),
    ));
    records.push(task(
        "b",
        "l2",
        &json!({ "start": day(TODAY), "priority": 2 }),
    ));
    let look = ListLook {
        view: Some(ViewConfig {
            group: Grouping::Priority,
            sort: Sorting::Due,
            dir: Dir::Asc,
            done: None,
            lines: None,
            notes: None,
            cards: None,
            card: None,
            overdue: Some(OverduePlace::Bottom),
            picked: None,
        }),
        ..ListLook::default()
    };
    let t = today_looking(records, &look);
    // Parts: the priority's group (0), Overdue at the bottom (1). Its groups take no drop yet,
    // and no list shows empty; This Evening goes before Overdue.
    assert_eq!(t.groups.len(), 1);
    assert_eq!(t.groups[0].drop, None);
    assert_eq!(t.empty.len(), 1);
    assert_eq!(
        (&t.empty[0].drop, t.empty[0].before),
        (&TodayDrop::Evening, 1)
    );
}

/// Overdue's Reschedule moves the tasks Today shows overdue, pinned ones too, not notes.
// @feature:tasks.reschedule
#[test]
fn reschedule_counts_the_overdue_tasks_pinned_too_not_notes() {
    let mut r = base();
    r.push(task("late", "work", &json!({ "start": day("2026-12-01") })));
    r.push(task(
        "pinned",
        "work",
        &json!({ "deadline": day("2026-12-14"), "pinnedAt": "2026-12-01T00:00:00.000Z" }),
    ));
    r.push(task(
        "note",
        "work",
        &json!({ "kind": "note", "start": day("2026-12-01") }),
    ));
    r.push(task("now", "work", &json!({ "start": day(TODAY) })));
    assert_eq!(today_of(r).reschedule, 2);
    assert_eq!(today_of(base()).reschedule, 0);
}
