//! Upcoming's and Browse's models: what the web's Upcoming (default config) and the phone's
//! Places card show.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_core::features::batch::DropDay;
use ensydo_core::screens::browse::{self, Browse, Count, ListIcon, SmartKind};
use ensydo_core::screens::list_progress;
use ensydo_core::screens::row::Row;
use ensydo_core::screens::upcoming::{self, GroupKind, Upcoming};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use ensydo_types::protocol::SpaceInfo;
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
            owners: &ListOwners::default(),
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
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

fn upcoming_of(records: Vec<Record>) -> Upcoming {
    upcoming::build(
        &view_of(records),
        &cx(),
        &ensydo_core::screens::list::ListLook::default(),
    )
}

fn browse_of(records: Vec<Record>) -> Browse {
    browse::build(&view_of(records), &cx())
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

// @feature:tasks.drag-reorder
#[test]
fn a_drag_shows_every_day_of_the_week_later_and_no_date_where_they_go() {
    let mut r = base();
    r.push(task("in3", "inbox", &json!({ "start": day("2026-12-18") })));
    r.push(task(
        "far",
        "inbox",
        &json!({ "deadline": day("2027-03-01") }),
    ));
    let u = upcoming_of(r.clone());
    let empty: Vec<_> = u
        .empty
        .iter()
        .map(|g| (g.kind, g.date.as_deref(), g.days, g.before))
        .collect();
    // Groups: the 18th (0), Later (1). Today and the days before the 18th go before it, the
    // ones after it and No date after Later.
    assert_eq!(
        empty,
        vec![
            (GroupKind::Day, Some(TODAY), Some(0), 0),
            (GroupKind::Day, Some("2026-12-16"), Some(1), 0),
            (GroupKind::Day, Some("2026-12-17"), Some(2), 0),
            (GroupKind::Day, Some("2026-12-19"), Some(4), 1),
            (GroupKind::Day, Some("2026-12-20"), Some(5), 1),
            (GroupKind::Day, Some("2026-12-21"), Some(6), 1),
            (GroupKind::None, None, None, 2),
        ]
    );
    assert_eq!(
        u.empty.first().and_then(|g| g.drop.clone()),
        Some(DropDay::On(TODAY.into()))
    );
    assert_eq!(u.groups[1].drop, Some(DropDay::Later));
    // A pinned task's group comes first: every empty one goes a part further down.
    r.push(task(
        "pin",
        "inbox",
        &json!({ "start": day("2026-12-19"), "pinnedAt": "2026-12-02T00:00:00.000Z" }),
    ));
    let u = upcoming_of(r);
    assert_eq!(u.empty.first().map(|g| g.before), Some(1));
    assert_eq!(u.empty.last().map(|g| g.before), Some(3));
    // Nothing coming up: all nine, in order.
    let u = upcoming_of(base());
    assert_eq!(u.empty.len(), 9);
    assert!(u.empty.iter().all(|g| g.before == 0));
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
    // No icon on "Personal": it's no area (3KkysFsI).
    assert_eq!(b.areas[0].icon, None);
    let names: Vec<_> = b.areas[0].lists.iter().map(|l| l.name.as_str()).collect();
    assert_eq!(names, ["work", "home"]);
}

// Lists someone shared with the user alone (not through an area) are listed apart from the
// user's areas, under "Shared with you" after them all, someone else's area included; that
// heading has no page, menu or icon of an area's.
// @feature:views.shared-with-you
#[test]
fn lists_shared_with_the_user_alone_are_listed_apart_after_the_areas() {
    let mut r = base();
    r.push(list("chores", "a2", false));
    r.push(area("home", "b1"));
    r.push(area("club", "b2"));
    r.push(list("loose", "a3", false));
    let spaces = spaces(&json!([
        { "id": "chores", "kind": "list", "role": "editor", "members": 2 },
        { "id": "club", "kind": "list", "role": "editor", "members": 2 }
    ]));
    let b = browse::build_with(&view_of(r.clone()), &cx(), &spaces);
    assert!(b.headings);
    let shape: Vec<_> = b
        .areas
        .iter()
        .map(|a| {
            (
                a.id.as_deref(),
                a.shared,
                a.lists.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(),
            )
        })
        .collect();
    assert_eq!(
        shape,
        vec![
            (Some("home"), false, vec!["work", "loose"]),
            (Some("club"), false, vec![]),
            (None, true, vec!["chores"]),
        ]
    );
    let theirs = &b.areas[2];
    assert!(theirs.name.is_none() && theirs.icon.is_none());
    assert!(!theirs.mine && theirs.movable.is_none());
    assert_eq!(
        serde_json::to_value(theirs).unwrap()["shared"],
        Value::Bool(true)
    );
    // Without shares it's the user's own list, in their first area.
    let own = browse::build_with(&view_of(r), &cx(), &[]);
    assert!(own.areas.iter().all(|a| !a.shared));
}

#[test]
fn a_plain_list_heading_a_group_is_marked_legacy() {
    // Nesting from before areas: a list's sublists group under it (3KkysFsI: its icon is drawn
    // as a list's, an area's on a square).
    let mut r = base();
    r.push(list("home", "a2", false));
    r.push(in_area("garden", "b1", "home"));
    r.push(area("club", "a3"));
    let b = browse_of(r);
    let home = b
        .areas
        .iter()
        .find(|a| a.id.as_deref() == Some("home"))
        .unwrap();
    assert!(home.legacy);
    assert!(home.icon.is_some());
    let club = b
        .areas
        .iter()
        .find(|a| a.id.as_deref() == Some("club"))
        .unwrap();
    assert!(!club.legacy);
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

// An area carries its looks for Edit area and the lists inside it, deep, for its Archive's and
// Delete's question.
// @feature:areas.manage
#[test]
fn an_area_carries_its_looks_and_its_lists_inside() {
    let mut r = base();
    let fields = json!({ "name": "home", "kind": "area", "order": "b1", "icon": "lucide:house", "color": "teal", "deletedAt": null });
    r.push(rec("home", "home", &payload("list", &fields)));
    r.push(area("club", "b2"));
    r.push(in_area("garden", "c1", "home"));
    r.push(in_area("beds", "c1", "garden"));
    let b = browse_of(r);
    let home = &b.areas[0];
    assert_eq!(home.icon_stored.as_deref(), Some("lucide:house"));
    assert_eq!(home.color.as_deref(), Some("teal"));
    assert_eq!(home.inside, ["garden", "beds"]);
    let club = &b.areas[1];
    assert_eq!(
        (club.icon_stored.as_deref(), club.color.as_deref()),
        (None, None)
    );
    assert!(club.inside.is_empty());
    // Its icon for its heading in Browse (3KkysFsI): its own, else the default.
    assert_eq!(
        home.icon,
        Some(ListIcon::Lucide {
            name: "house".into()
        })
    );
    assert_eq!(
        club.icon,
        Some(ListIcon::Lucide {
            name: "list".into()
        })
    );
}

fn spaces(v: &Value) -> Vec<SpaceInfo> {
    serde_json::from_value(v.clone()).unwrap()
}

// The bar's places group the lists as Browse does: one someone else shared isn't the user's.
// @feature:areas.manage
#[test]
fn the_bars_places_tell_shared_lists_apart() {
    use ensydo_core::screens::bar::{self, Recent};
    let mut r = base();
    r.push(area("home", "b1"));
    let v = view_of(r);
    let spaces = spaces(&json!([{ "id": "work", "kind": "list", "role": "editor", "members": 2 }]));
    let bar = |spaces| {
        let recent = Recent {
            ids: &[],
            current: None,
        };
        serde_json::to_value(bar::build(&v, &cx(), spaces, &[], &[], &recent, &[])).unwrap()
    };
    let browse = browse::build_with(&v, &cx(), &spaces);
    let recent = Recent {
        ids: &[],
        current: None,
    };
    let want = bar::from_browse(&browse, Some(&v), &[], &[], &recent, &[]);
    assert_eq!(bar(&spaces), serde_json::to_value(want).unwrap());
    assert_ne!(bar(&spaces), bar(&[]));
}

// A member's area between the user's own: it can't be moved or archived by them, and the own
// areas' places skip it, as the core's `moveArea` counts them; the loose lists go to the first
// own area no one else is in.
// @feature:areas.manage
#[test]
fn only_the_users_own_areas_move_and_loose_lists_go_to_the_first_unshared_one() {
    let mut r = base();
    r.push(area("club", "b0"));
    r.push(area("home", "b1"));
    r.push(area("theirs", "b2"));
    r.push(area("job", "b3"));
    let spaces = spaces(&json!([
        { "id": "club", "kind": "list", "role": "owner", "members": 2 },
        { "id": "theirs", "kind": "list", "role": "editor", "members": 2 }
    ]));
    let b = browse::build_with(&view_of(r), &cx(), &spaces);
    let shape: Vec<_> = b
        .areas
        .iter()
        .map(|a| {
            (
                a.id.as_deref().unwrap(),
                a.mine,
                a.movable.map(|m| (m.at, m.last)),
                a.lists.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(),
            )
        })
        .collect();
    assert_eq!(
        shape,
        vec![
            ("club", true, Some((0, false)), vec![]),
            ("home", true, Some((1, false)), vec!["work"]),
            ("theirs", false, None, vec![]),
            ("job", true, Some((2, true)), vec![]),
        ]
    );
}

// Move to area offers every live area, the one it shows in marked; a move that changes who sees
// a list the user owns asks first (AreaMoveDialog): into an area shared with others "Share",
// out of the shared area that shares it "Stop sharing" (naming that area). A list the user
// doesn't own isn't asked about.
// @feature:areas.move-list
// @feature:areas.share-confirm
#[test]
fn move_to_area_asks_about_the_moves_that_change_who_sees_the_list() {
    let mut r = base();
    r.push(area("home", "b1"));
    r.push(area("club", "b2"));
    r.push(in_area("garden", "c1", "home"));
    let fields = json!({ "name": "chess", "order": "c2", "parent": "club", "sharedParent": "club", "deletedAt": null });
    r.push(rec("chess", "chess", &payload("list", &fields)));
    r.push(list("lent", "c3", false));
    let spaces = spaces(&json!([
        { "id": "club", "kind": "list", "role": "owner", "members": 3 },
        { "id": "chess", "kind": "list", "role": "owner", "members": 3 },
        { "id": "lent", "kind": "list", "role": "editor", "members": 2 }
    ]));
    let v = view_of(r);
    let targets = |id: &str| -> Vec<(String, bool, Option<browse::AreaAsk>)> {
        browse::move_targets(&v, &spaces, id)
            .into_iter()
            .map(|t| (t.id, t.here, t.ask))
            .collect()
    };
    let share = Some(browse::AreaAsk::Share);
    let unshare = Some(browse::AreaAsk::Unshare {
        area: "club".to_owned(),
    });
    assert_eq!(
        targets("garden"),
        [
            ("home".to_owned(), true, None),
            ("club".to_owned(), false, share)
        ]
    );
    assert_eq!(
        targets("chess"),
        [
            ("home".to_owned(), false, unshare),
            ("club".to_owned(), true, None)
        ]
    );
    assert_eq!(
        targets("lent"),
        [
            ("home".to_owned(), false, None),
            ("club".to_owned(), false, None)
        ]
    );
    assert!(targets("home").is_empty());
    assert!(targets("inbox").is_empty());
}

// An area the user may only look at takes no list of theirs: its people would get it. Someone
// else's list only moves in the user's own sidebar.
// @feature:share.look-only
#[test]
fn an_area_only_to_look_at_is_offered_to_no_list_of_ones_own() {
    let mut r = base();
    r.push(area("home", "b1"));
    r.push(area("club", "b2"));
    r.push(in_area("garden", "c1", "home"));
    r.push(list("lent", "c3", false));
    let spaces = spaces(&json!([
        { "id": "club", "kind": "list", "role": "viewer", "members": 3 },
        { "id": "lent", "kind": "list", "role": "editor", "members": 2 }
    ]));
    let v = view_of(r);
    let targets = |id: &str| -> Vec<String> {
        browse::move_targets(&v, &spaces, id)
            .into_iter()
            .map(|t| t.id)
            .collect()
    };
    assert_eq!(targets("garden"), ["home"]);
    assert_eq!(targets("lent"), ["home", "club"]);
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

// Where Arrange may drag each list (area-drag's `mayGo`): the user's own anywhere but "Shared
// with you", each drop that changes who sees it with its question (`asks`, as Move to area's):
// into a shared area "Share", their own out of the shared area that shares it "Stop sharing"
// (naming that area), "Personal" too; someone else's shared through its area stays; someone
// else's loose one goes anywhere.
// @feature:views.phone-arrange
// @feature:areas.share-confirm
#[test]
fn each_list_says_where_arrange_may_drag_it() {
    let mut r = base();
    r.push(area("theirs", "b0"));
    r.push(area("club", "b1"));
    let shared = |id: &str, order: &str, parent: &str| {
        let fields = json!({ "name": id, "order": order, "parent": parent, "sharedParent": parent, "deletedAt": null });
        rec(id, id, &payload("list", &fields))
    };
    r.push(shared("beds", "c0", "theirs"));
    r.push(shared("books", "c1", "club"));
    r.push(list("loose", "c2", false));
    let spaces = spaces(&json!([
        { "id": "theirs", "kind": "list", "role": "editor", "members": 2 },
        { "id": "beds", "kind": "list", "role": "editor", "members": 2 },
        { "id": "loose", "kind": "list", "role": "editor", "members": 2 },
        { "id": "club", "kind": "list", "role": "owner", "members": 2 }
    ]));
    let b = browse::build_with(&view_of(r), &cx(), &spaces);
    let reach = |id: &str| {
        b.areas
            .iter()
            .flat_map(|a| &a.lists)
            .find(|l| l.id == id)
            .map(|l| {
                let asks = l.asks.iter().map(|d| (d.area.clone(), d.ask.clone()));
                (l.reach, asks.collect::<Vec<_>>())
            })
            .unwrap()
    };
    let (own, share) = (browse::Reach::Own, browse::AreaAsk::Share);
    let unshare = browse::AreaAsk::Unshare {
        area: "club".to_owned(),
    };
    let at = |id: &str| Some(id.to_owned());
    assert_eq!(
        reach("work"),
        (
            own,
            vec![(at("theirs"), share.clone()), (at("club"), share.clone())]
        )
    );
    assert_eq!(
        reach("books"),
        (own, vec![(None, unshare), (at("theirs"), share)])
    );
    assert_eq!(reach("beds"), (browse::Reach::Stays, Vec::new()));
    assert_eq!(reach("loose"), (browse::Reach::Others, Vec::new()));
}

/// The pies beside Browse's lists: the share of a list's own tasks that are done, without notes
/// and subtasks; the Inbox has none.
#[test]
fn a_lists_progress_counts_its_own_tasks() {
    let done = json!({ "completedAt": "2026-12-14T10:00:00.000Z" });
    let v = view_of(vec![
        list("inbox", "a", true),
        list("garden", "b", false),
        list("empty", "c", false),
        list("finished", "d", false),
        task("i1", "inbox", &done),
        task("g1", "garden", &json!({})),
        task("g2", "garden", &json!({})),
        task("g3", "garden", &done),
        task(
            "sub",
            "garden",
            &json!({ "parent": "g1", "completedAt": "2026-12-14T10:00:00.000Z" }),
        ),
        task("note", "garden", &json!({ "kind": "note" })),
        task("f1", "finished", &done),
    ]);
    let got: Vec<(String, u32)> = list_progress::build(&v).lists.into_iter().collect();
    let want = [("empty", 0), ("finished", 100), ("garden", 33)];
    assert_eq!(got, want.map(|(id, p)| (id.to_owned(), p)));
}

/// The review card's moment (the web's `isAllDone`): the ticked task's list has nothing open.
#[test]
fn a_list_is_all_done_when_only_notes_are_open() {
    let done = json!({ "completedAt": "2026-12-14T10:00:00.000Z" });
    let v = view_of(vec![
        list("inbox", "a", true),
        list("garden", "b", false),
        list("finished", "c", false),
        task("i1", "inbox", &done),
        task("g1", "garden", &json!({})),
        task("g2", "garden", &done),
        task("f1", "finished", &done),
        task("note", "finished", &json!({ "kind": "note" })),
    ]);
    let all_done = |id| list_progress::all_done(&v, id).done;
    assert!(all_done("i1"), "the Inbox too");
    assert!(all_done("f1"), "a note doesn't count");
    assert!(!all_done("g2"), "another is open");
    assert!(!all_done("g1"), "it is open itself, or again");
    assert!(!all_done("gone"));
}
