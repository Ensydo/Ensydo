//! Upcoming's and Browse's models: what the web's Upcoming (default config) and the phone's
//! Places card show.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_core::screens::browse::{self, Browse, Count, ListIcon, Progress, SmartKind};
use ensydo_core::screens::row::Row;
use ensydo_core::screens::upcoming::{self, GroupKind, Upcoming};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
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

fn payload(kind: &str, fields: &Value) -> Value {
    json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
}

fn list(id: &str, order: &str, inbox: bool) -> Record {
    let fields = json!({ "name": id, "inbox": inbox, "order": order, "deletedAt": null });
    rec(id, id, &payload("list", &fields))
}

fn area(id: &str, order: &str) -> Record {
    let fields = json!({ "name": id, "kind": "area", "order": order, "deletedAt": null });
    rec(id, id, &payload("list", &fields))
}

fn in_area(id: &str, order: &str, parent: &str) -> Record {
    let fields = json!({ "name": id, "order": order, "parent": parent, "deletedAt": null });
    rec(id, id, &payload("list", &fields))
}

fn filter(id: &str, order: &str) -> Record {
    let fields = json!({ "name": id, "order": order, "rules": [], "deletedAt": null });
    rec(id, "local", &payload("filter", &fields))
}

fn task(id: &str, list: &str, extra: &Value) -> Record {
    let mut fields = json!({ "kind": "task", "title": id, "order": id });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    rec(id, list, &payload("item", &fields))
}

fn day(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

fn view_of(records: Vec<Record>) -> ViewData {
    let watched = IndexMap::new();
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    )
}

fn cx() -> Cx {
    Cx {
        now: 1_765_796_400_000.0,
        today: TODAY.into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
    }
}

fn upcoming_of(records: Vec<Record>) -> Upcoming {
    upcoming::build(&view_of(records), &cx())
}

fn browse_of(records: Vec<Record>) -> Browse {
    browse::build(&view_of(records), &cx(), None)
}

/// Browse with the settings record's `fields`.
fn browse_with(records: Vec<Record>, settings: &Value) -> Browse {
    browse::build(&view_of(records), &cx(), settings.as_object())
}

fn titles(rows: &[Row]) -> Vec<&str> {
    rows.iter().map(|r| r.title.as_str()).collect()
}

fn base() -> Vec<Record> {
    vec![list("inbox", "a0", true), list("work", "a1", false)]
}

#[test]
fn groups_by_day_within_the_week_then_later_then_no_date() {
    let mut r = base();
    r.push(task("in3", "inbox", &json!({ "start": day("2026-12-18") })));
    r.push(task(
        "tomorrow",
        "work",
        &json!({ "deadline": day("2026-12-16") }),
    ));
    r.push(task(
        "edge",
        "inbox",
        &json!({ "start": day("2026-12-21") }),
    ));
    r.push(task(
        "later",
        "inbox",
        &json!({ "start": day("2026-12-22") }),
    ));
    r.push(task(
        "far",
        "inbox",
        &json!({ "deadline": day("2027-03-01") }),
    ));
    // Today's and undated tasks are not in Upcoming.
    r.push(task("now", "inbox", &json!({ "start": day(TODAY) })));
    r.push(task("nodate", "inbox", &json!({})));
    let u = upcoming_of(r);
    assert_eq!(u.today, TODAY);
    let shape: Vec<_> = u
        .groups
        .iter()
        .map(|g| (g.kind, g.date.as_deref(), g.days, titles(&g.rows)))
        .collect();
    assert_eq!(
        shape,
        vec![
            (
                GroupKind::Day,
                Some("2026-12-16"),
                Some(1),
                vec!["tomorrow"]
            ),
            (GroupKind::Day, Some("2026-12-18"), Some(3), vec!["in3"]),
            (GroupKind::Day, Some("2026-12-21"), Some(6), vec!["edge"]),
            (GroupKind::Later, None, None, vec!["later", "far"]),
        ]
    );
}

#[test]
fn a_started_task_with_a_later_deadline_is_in_upcoming_on_its_deadline() {
    // Started in the future: whenOf is the earlier of start and deadline.
    let mut r = base();
    r.push(task(
        "both",
        "inbox",
        &json!({ "start": day("2026-12-20"), "deadline": day("2026-12-17") }),
    ));
    let u = upcoming_of(r);
    assert_eq!(u.groups.len(), 1);
    assert_eq!(u.groups[0].date.as_deref(), Some("2026-12-17"));
}

#[test]
fn sorts_by_priority_within_a_day_then_manual_order() {
    let mut r = base();
    r.push(task("b", "inbox", &json!({ "start": day("2026-12-16") })));
    r.push(task("a", "inbox", &json!({ "start": day("2026-12-16") })));
    r.push(task(
        "p",
        "work",
        &json!({ "start": day("2026-12-16"), "priority": 2 }),
    ));
    let u = upcoming_of(r);
    assert_eq!(titles(&u.groups[0].rows), ["p", "a", "b"]);
}

#[test]
fn pinned_tasks_come_first_by_when_pinned() {
    let mut r = base();
    r.push(task(
        "plain",
        "inbox",
        &json!({ "start": day("2026-12-16") }),
    ));
    r.push(task(
        "second",
        "inbox",
        &json!({ "start": day("2026-12-17"), "pinnedAt": "2026-12-02T00:00:00.000Z" }),
    ));
    r.push(task(
        "first",
        "work",
        &json!({ "start": day("2026-12-30"), "pinnedAt": "2026-12-01T00:00:00.000Z" }),
    ));
    let u = upcoming_of(r);
    assert_eq!(titles(&u.pinned), ["first", "second"]);
    assert_eq!(u.groups.len(), 1);
    assert_eq!(titles(&u.groups[0].rows), ["plain"]);
}

#[test]
fn done_tasks_of_upcoming_newest_first() {
    let mut r = base();
    r.push(task(
        "old",
        "inbox",
        &json!({ "start": day("2026-12-18"), "completedAt": "2026-12-10T08:00:00.000Z" }),
    ));
    r.push(task(
        "new",
        "work",
        &json!({ "start": day("2026-12-18"), "completedAt": "2026-12-12T08:00:00.000Z" }),
    ));
    r.push(task(
        "today",
        "work",
        &json!({ "start": day(TODAY), "completedAt": "2026-12-12T09:00:00.000Z" }),
    ));
    let u = upcoming_of(r);
    assert!(u.groups.is_empty());
    assert_eq!(titles(&u.done), ["new", "old"]);
}

#[test]
fn empty_upcoming() {
    let u = upcoming_of(base());
    assert!(u.pinned.is_empty() && u.groups.is_empty() && u.done.is_empty());
}

#[test]
fn browse_counts_late_in_lists_and_today_in_the_smart_view() {
    let mut r = base();
    r.push(task(
        "late1",
        "inbox",
        &json!({ "deadline": day("2026-12-10") }),
    ));
    r.push(task(
        "late2",
        "work",
        &json!({ "deadline": day("2026-12-14") }),
    ));
    r.push(task("now", "work", &json!({ "start": day(TODAY) })));
    // Started earlier (not a missed deadline), a note and a completed one don't count as late.
    r.push(task(
        "started",
        "inbox",
        &json!({ "start": day("2026-12-01") }),
    ));
    r.push(task(
        "note",
        "inbox",
        &json!({ "kind": "note", "deadline": day("2026-12-01") }),
    ));
    r.push(task(
        "done",
        "inbox",
        &json!({ "deadline": day("2026-12-01"), "completedAt": "2026-12-02T00:00:00.000Z" }),
    ));
    let b = browse_of(r);
    let inbox = b.inbox.unwrap();
    assert_eq!(
        (inbox.id.as_str(), inbox.count),
        ("inbox", Count { late: 1, today: 0 })
    );
    assert_eq!(inbox.name, "Inbox");
    assert_eq!(b.smart[0].view, SmartKind::Today);
    assert_eq!(b.smart[0].count, Count { late: 2, today: 2 });
    assert_eq!(b.smart[1].view, SmartKind::Upcoming);
    assert_eq!(b.smart[1].count, Count::default());
    assert_eq!(b.smart.len(), 2);
    let work = &b.areas[0].lists[0];
    assert_eq!(
        (work.id.as_str(), work.count),
        ("work", Count { late: 1, today: 0 })
    );
}

#[test]
fn assigned_to_me_shows_once_a_task_is() {
    let mut r = base();
    r.push(task("theirs", "work", &json!({ "assignee": "u2" })));
    assert_eq!(browse_of(r.clone()).smart.len(), 2);
    r.push(task(
        "mine",
        "work",
        &json!({ "assignee": "u1", "deadline": day("2026-12-01") }),
    ));
    let b = browse_of(r);
    assert_eq!(b.smart.len(), 3);
    assert_eq!(b.smart[2].view, SmartKind::Assigned);
    assert_eq!(b.smart[2].count, Count { late: 1, today: 0 });
}

#[test]
fn filters_in_order() {
    let mut r = base();
    r.push(filter("f2", "b"));
    r.push(filter("f1", "a"));
    let b = browse_of(r);
    let ids: Vec<_> = b.filters.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(ids, ["f1", "f2"]);
}

#[test]
fn lists_without_an_area_are_in_a_personal_one() {
    let mut r = base();
    r.push(list("home", "a2", false));
    let b = browse_of(r);
    assert!(!b.headings);
    assert_eq!(b.areas.len(), 1);
    assert_eq!(
        (b.areas[0].id.clone(), b.areas[0].name.clone()),
        (None, None)
    );
    assert!(!b.areas[0].shared);
    let names: Vec<_> = b.areas[0].lists.iter().map(|l| l.name.as_str()).collect();
    assert_eq!(names, ["work", "home"]);
}

#[test]
fn areas_hold_their_lists_and_the_first_one_takes_the_unplaced() {
    let mut r = base();
    r.push(area("home-area", "b1"));
    r.push(area("job-area", "b2"));
    r.push(in_area("garden", "c1", "home-area"));
    r.push(in_area("office", "c1", "job-area"));
    r.push(list("loose", "c2", false));
    let b = browse_of(r);
    assert!(b.headings);
    let shape: Vec<_> = b
        .areas
        .iter()
        .map(|a| {
            (
                a.id.as_deref().unwrap(),
                a.lists.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(),
            )
        })
        .collect();
    assert_eq!(
        shape,
        vec![
            ("home-area", vec!["work", "garden", "loose"]),
            ("job-area", vec!["office"])
        ]
    );
}

#[test]
fn archived_and_routine_lists_are_left_out() {
    let mut r = base();
    let fields = json!({ "name": "r", "order": "a3", "forRoutine": "x", "deletedAt": null });
    r.push(rec("routine", "routine", &payload("list", &fields)));
    let fields = json!({ "name": "old", "order": "a4", "archivedAt": "2026-01-01T00:00:00.000Z", "deletedAt": null });
    r.push(rec("old", "old", &payload("list", &fields)));
    let b = browse_of(r);
    let ids: Vec<_> = b.areas[0].lists.iter().map(|l| l.id.as_str()).collect();
    assert_eq!(ids, ["work"]);
}

#[test]
fn no_lists_at_all() {
    let b = browse_of(Vec::new());
    assert!(b.inbox.is_none() && b.areas.is_empty() && b.filters.is_empty());
    assert_eq!(b.smart.len(), 2);
}

#[test]
fn places_carry_their_icon_as_list_icon_says_and_colour_as_stored() {
    let mut r = base();
    let fields = json!({ "name": "home", "order": "a2", "icon": "lucide:house", "color": "hue:200:soft", "deletedAt": null });
    r.push(rec("home", "home", &payload("list", &fields)));
    let fields =
        json!({ "name": "trip", "order": "a3", "icon": "emoji:🏕", "color": "", "deletedAt": null });
    r.push(rec("trip", "trip", &payload("list", &fields)));
    let b = browse_of(r);
    let inbox = b.inbox.unwrap();
    let lucide = |n: &str| ListIcon::Lucide { name: n.into() };
    assert_eq!((inbox.icon, inbox.color), (lucide("inbox"), None));
    let looks: Vec<_> = b.areas[0]
        .lists
        .iter()
        .map(|l| (l.name.as_str(), l.icon.clone(), l.color.as_deref()))
        .collect();
    assert_eq!(
        looks,
        [
            ("work", lucide("list"), None),
            ("home", lucide("house"), Some("hue:200:soft")),
            (
                "trip",
                ListIcon::Emoji {
                    emoji: "🏕".into()
                },
                None
            ),
        ]
    );
    // Edit list starts from the icons as stored
    let stored: Vec<_> = b.areas[0]
        .lists
        .iter()
        .map(|l| l.icon_stored.as_deref())
        .collect();
    assert_eq!(stored, [None, Some("lucide:house"), Some("emoji:🏕")]);
    // Stored forms from before, and junk.
    assert_eq!(ListIcon::of(Some("house"), false), lucide("house"));
    assert_eq!(ListIcon::of(Some("lucide:Bad Name"), false), lucide("list"));
    assert_eq!(ListIcon::of(Some("emoji:"), false), lucide("list"));
    assert_eq!(
        serde_json::to_value(lucide("house")).unwrap(),
        json!({ "kind": "lucide", "name": "house" })
    );
}

fn colored(id: &str, order: &str, color: &str) -> Record {
    let fields =
        json!({ "name": id, "inbox": false, "order": order, "color": color, "deletedAt": null });
    rec(id, id, &payload("list", &fields))
}

#[test]
fn a_new_list_gets_the_first_colour_the_lists_have_fewest_of() {
    assert_eq!(browse_of(base()).fresh_color, "red");
    let mut r = base();
    r.push(colored("a", "b1", "red"));
    r.push(colored("b", "b2", "orange"));
    assert_eq!(browse_of(r).fresh_color, "amber");
}

#[test]
fn a_soft_colour_and_a_custom_hue_count_for_their_hue() {
    // sand shares amber's hue, hue:27 snaps to red's 25, hue:52:soft to orange's 50
    let used = [
        "sand",
        "hue:27",
        "hue:52:soft",
        "gray",
        "nonsense",
        "hue:1234",
        // Not a hue (the web's pattern takes digits only), else yellow would count.
        "hue:+100",
    ];
    assert_eq!(browse::fresh_color(used), "yellow");
    let all: Vec<&str> = [
        "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky",
        "blue", "indigo", "violet", "purple", "magenta", "pink", "rose", "mauve", "red",
    ]
    .into();
    // Every hue once, red twice: the first of those used once
    assert_eq!(browse::fresh_color(all), "orange");
}

#[test]
fn places_carry_their_sections_in_order_for_move_to() {
    let mut r = base();
    let fields = json!({ "name": "home", "order": "a2", "deletedAt": null });
    r.push(rec("home", "home", &payload("list", &fields)));
    let section =
        |name: &str, order: &str| payload("section", &json!({ "name": name, "order": order }));
    r.push(rec("s1", "home", &section("Kitchen", "b")));
    r.push(rec("s2", "home", &section("Garden", "a")));
    let b = browse_of(r);
    let home = b.areas[0].lists.iter().find(|l| l.id == "home").unwrap();
    let names: Vec<_> = home
        .sections
        .iter()
        .map(|s| (s.id.as_str(), s.name.as_str()))
        .collect();
    assert_eq!(names, [("s2", "Garden"), ("s1", "Kitchen")]);
    // None: left out of the JSON.
    let work = serde_json::to_value(&b.areas[0].lists[0]).unwrap();
    assert!(work.get("sections").is_none(), "{work}");
    assert_eq!(
        serde_json::to_value(home).unwrap()["sections"][0],
        json!({ "id": "s2", "name": "Garden" })
    );
}

/// `listProgress`' cases (packages/core `tasks.test.ts`): top-level tasks, not notes or subtasks;
/// an empty list is 0. On every list but the Inbox, while the pies show.
// @feature:lists.progress
#[test]
fn places_carry_their_progress_while_the_pies_show() {
    let done = json!({ "completedAt": "2026-10-28T10:00:00.000Z" });
    let mut r = base();
    r.push(list("empty", "a2", false));
    r.push(task("a", "work", &done));
    r.push(task("b", "work", &json!({})));
    r.push(task(
        "c",
        "work",
        &json!({ "completedAt": "2026-10-28T10:00:00.000Z", "parent": "b" }),
    ));
    r.push(task("d", "work", &json!({ "kind": "note" })));
    r.push(task("e", "work", &done));
    r.push(task("f", "work", &json!({})));
    r.push(task("g", "inbox", &done));
    let progress = |b: &Browse| -> Vec<(String, Option<Progress>)> {
        b.inbox
            .iter()
            .chain(b.areas.iter().flat_map(|a| a.lists.iter()))
            .map(|p| (p.id.clone(), p.progress))
            .collect()
    };
    // Off by default, as on the web.
    let off = browse_of(r.clone());
    assert!(!off.show_progress && off.show_counts);
    assert!(progress(&off).iter().all(|(_, p)| p.is_none()));

    let on = browse_with(r, &json!({ "showProgress": true }));
    assert!(on.show_progress);
    let half = Progress {
        thousandths: 500,
        percent: 50,
        full: false,
    };
    assert_eq!(
        progress(&on),
        [
            ("inbox".to_owned(), None),
            ("work".to_owned(), Some(half)),
            ("empty".to_owned(), Some(Progress::default())),
        ]
    );

    // All done: a full dot.
    let mut all = base();
    all.push(task("a", "work", &done));
    let b = browse_with(all, &json!({ "showProgress": true }));
    let full = Progress {
        thousandths: 1000,
        percent: 100,
        full: true,
    };
    assert_eq!(b.areas[0].lists[0].progress, Some(full));
}

/// The pie's label rounds the share once, as the web's `Math.round(p * 100)`, and only all done
/// is a full dot, however close.
// @feature:lists.progress
#[test]
fn the_pies_numbers_round_once_and_only_all_done_is_full() {
    let done = json!({ "completedAt": "2026-10-28T10:00:00.000Z" });
    let of = |finished: usize, open: usize| {
        let mut r = base();
        for i in 0..finished + open {
            let extra = if i < finished { &done } else { &json!({}) };
            r.push(task(&format!("t{i:05}"), "work", extra));
        }
        browse_with(r, &json!({ "showProgress": true })).areas[0].lists[0]
            .progress
            .unwrap()
    };
    // 1249 of 2000: 62.45 %, 62 as on the web (not 625 thousandths rounded again to 63).
    assert_eq!(of(1249, 751).percent, 62);
    let almost = of(2000, 1);
    assert_eq!(
        almost,
        Progress {
            thousandths: 999,
            percent: 100,
            full: false
        }
    );
    assert_eq!(of(1, 2).percent, 33);
    assert_eq!(Progress::of(0.6245).percent, 62);
}

/// Counts switched off in Settings: no numbers anywhere (`showCounts`); junk falls back.
// @feature:lists.progress
#[test]
fn counts_switched_off_show_none() {
    let mut r = base();
    r.push(task(
        "late",
        "work",
        &json!({ "deadline": day("2026-12-10"), "assignee": "u1" }),
    ));
    r.push(task("now", "inbox", &json!({ "start": day(TODAY) })));
    let on = browse_with(r.clone(), &json!({ "showCounts": "no" }));
    assert!(on.show_counts);
    assert_eq!(on.smart[0].count, Count { late: 1, today: 1 });
    let b = browse_with(r, &json!({ "showCounts": false }));
    assert!(!b.show_counts);
    assert_eq!(b.inbox.unwrap().count, Count::default());
    assert_eq!(b.areas[0].lists[0].count, Count::default());
    // Assigned to me still shows, without its number.
    assert_eq!(b.smart.len(), 3);
    assert!(b.smart.iter().all(|s| s.count == Count::default()));
}

/// Browse reads the two switches as Settings does (`prefs`' fallbacks).
#[test]
fn browse_reads_the_switches_as_settings_does() {
    use ensydo_core::screens::settings::prefs;
    for fields in [
        json!({}),
        json!({ "showCounts": false, "showProgress": true }),
        json!({ "showCounts": 1, "showProgress": "yes" }),
    ] {
        let p = prefs(fields.as_object()).0;
        let s = browse::Shown::of(fields.as_object());
        assert_eq!((s.counts, s.progress), (p.show_counts, p.show_progress));
    }
    let p = prefs(None).0;
    let s = browse::Shown::of(None);
    assert_eq!((s.counts, s.progress), (p.show_counts, p.show_progress));
}
