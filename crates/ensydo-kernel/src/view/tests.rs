//! Seeded random records for the view's tests: few IDs, so records collide, replace one another,
//! name each other as parents, loop, and go; IDs past U+FFFF, where UTF-16 order differs from
//! byte order.

use indexmap::IndexMap;
use serde_json::{Value, json};

use ensydo_types::protocol::{SpaceInfo, SpaceRole};

use super::{
    ListOwners, Record, ViewBuilder, ViewData, ViewOptions, compact, project, reference,
    whole_task, whole_task_json,
};

/// A small deterministic random source (xorshift64*), so a failing seed replays.
pub(super) struct Rng(u64);

impl Rng {
    pub(super) fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    pub(super) fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// A number below `n`.
    pub(super) fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % (n as u64)).unwrap_or(0)
    }

    /// True one time in `n`.
    pub(super) fn one_in(&mut self, n: usize) -> bool {
        self.below(n) == 0
    }

    pub(super) fn pick<'a, T>(&mut self, of: &'a [T]) -> &'a T {
        &of[self.below(of.len())]
    }
}

pub(super) const LISTS: &[&str] = &["la", "lb", "lc", "l\u{FF61}", "l\u{1F600}"];
pub(super) const TASKS: &[&str] = &["ta", "tb", "tc", "td", "te", "t\u{FF61}", "t\u{1F600}"];
pub(super) const ME: &str = "me";
const ORDERS: &[&str] = &["a0", "a1", "a1", "b0", "Z"];
const TIMES: &[&str] = &[
    "2026-01-01T00:00:00Z",
    "2026-02-01T00:00:00Z",
    "2026-02-01T00:00:00Z",
];

/// A field's value, or none (a field left out), or `null`.
fn maybe(rng: &mut Rng, v: Value) -> Option<Value> {
    match rng.below(5) {
        0 => None,
        1 => Some(Value::Null),
        _ => Some(v),
    }
}

/// A random record of any kind the view reads (and a few it doesn't).
#[expect(clippy::too_many_lines, reason = "one arm per kind")]
pub(super) fn record(rng: &mut Rng) -> Record {
    let list = (*rng.pick(LISTS)).to_owned();
    let task = (*rng.pick(TASKS)).to_owned();
    let n = rng.below(4);
    let mut f = serde_json::Map::new();
    let set = |f: &mut serde_json::Map<String, Value>, rng: &mut Rng, k: &str, v: Value| {
        if let Some(v) = maybe(rng, v) {
            f.insert(k.into(), v);
        }
    };
    // (Required on every kind that sorts by it, `schema.ts`, but an old or broken client may
    // leave it out or write another type: the order stays total (MrTKMV6A).)
    match rng.below(10) {
        0 => {}
        1 => {
            f.insert("order".into(), Value::Null);
        }
        2 => {
            f.insert("order".into(), json!(rng.below(3)));
        }
        _ => {
            f.insert("order".into(), json!(rng.pick(ORDERS)));
        }
    }
    let gone = json!(rng.pick(TIMES));
    if rng.one_in(4) {
        f.insert("deletedAt".into(), gone);
    }
    let (kind, id, space) = match rng.below(22) {
        0..=2 => {
            let parent = json!(rng.pick(LISTS));
            set(&mut f, rng, "parent", parent);
            f.insert("inbox".into(), json!(rng.one_in(3)));
            f.insert("name".into(), json!(format!("List {n}")));
            if rng.one_in(4) {
                f.insert("archivedAt".into(), json!(rng.pick(TIMES)));
            }
            ("list", list.clone(), list)
        }
        3..=8 => {
            let kind = match rng.below(8) {
                0 => json!("note"),
                1 => json!("weird"),
                2 => Value::Null,
                _ => json!("task"),
            };
            f.insert("kind".into(), kind);
            f.insert("title".into(), json!(format!("Task {n}")));
            // (Mostly among a few tasks, so parents loop, through three or more too.)
            let parent = if rng.one_in(6) {
                json!("")
            } else if rng.one_in(3) {
                json!(rng.pick(TASKS))
            } else {
                json!(rng.pick(&TASKS[..3]))
            };
            set(&mut f, rng, "parent", parent);
            if rng.one_in(3) {
                f.insert("completedAt".into(), json!(rng.pick(TIMES)));
                f.insert("cancelled".into(), json!(rng.one_in(2)));
            }
            if rng.one_in(4) {
                f.insert("formerIds".into(), json!([rng.pick(TASKS)]));
            }
            if rng.one_in(4) {
                f.insert(
                    "checklist".into(),
                    json!({ "x": { "fields": { "text": "a", "done": rng.one_in(2), "order": "a0" } } }),
                );
            }
            // (Mostly in two lists, so a parent is in its task's list.)
            let list = match rng.below(8) {
                0 => ME.to_owned(),
                1..=2 => list,
                _ => (*rng.pick(&LISTS[..2])).to_owned(),
            };
            ("item", task, list)
        }
        9..=10 => {
            f.insert("item".into(), json!(task));
            f.insert("body".into(), json!("hi"));
            // (Required, as `order` is: `schema.ts`.)
            f.insert("createdAt".into(), json!(rng.pick(TIMES)));
            ("comment", format!("c{n}"), list)
        }
        11 => {
            f.insert("item".into(), json!(task));
            let at = json!(rng.pick(TIMES));
            set(&mut f, rng, "at", at);
            let id = *rng.pick(&["r0", "r1", "r\u{FF61}", "r\u{1F600}"]);
            ("read", id.to_owned(), ME.to_owned())
        }
        12 => {
            f.insert("name".into(), json!(format!("Section {n}")));
            ("section", format!("s{n}"), list)
        }
        13 => {
            f.insert("list".into(), json!(list));
            let parent = json!(rng.pick(LISTS));
            set(&mut f, rng, "parent", parent);
            let id = *rng.pick(&["p0", "p1", "p\u{FF61}", "p\u{1F600}"]);
            ("placement", id.to_owned(), ME.to_owned())
        }
        14 => {
            f.insert("name".into(), json!(format!("Habit {n}")));
            f.insert("category".into(), json!(format!("cat{}", rng.below(2))));
            if rng.one_in(3) {
                f.insert("archivedAt".into(), json!(rng.pick(TIMES)));
            }
            let mode = *rng.pick(&["together", "each", "anyone"]);
            f.insert("mode".into(), json!(mode));
            (
                "habit",
                format!("h{}", rng.below(3)),
                if rng.one_in(2) { ME.to_owned() } else { list },
            )
        }
        15 => {
            f.insert("habit".into(), json!(format!("h{}", rng.below(3))));
            if rng.one_in(2) {
                f.remove("order");
            }
            ("habitPrefs", format!("hp{n}"), ME.to_owned())
        }
        16 => {
            f.insert("habit".into(), json!(format!("h{}", rng.below(3))));
            let day = format!("2026-01-0{}", n + 1);
            f.insert(
                "days".into(),
                json!({ day: { "t": "00000000100aa", "fields": { "count": rng.below(3) } } }),
            );
            f.insert("user".into(), json!(rng.pick(&[ME, "u1"])));
            (
                "habitLog",
                format!("hl{n}"),
                if rng.one_in(2) { ME.to_owned() } else { list },
            )
        }
        17 => {
            f.insert("name".into(), json!(format!("Cat {n}")));
            (
                "habitCategory",
                format!("cat{}", rng.below(2)),
                ME.to_owned(),
            )
        }
        18 => {
            let kind = *rng.pick(&["template", "filter", "calendar"]);
            f.insert("name".into(), json!(format!("{kind} {n}")));
            (kind, format!("{kind}{}", rng.below(2)), ME.to_owned())
        }
        19 => {
            let space = (*rng.pick(&["u1", "u2", ME])).to_owned();
            f.insert("name".into(), json!(format!("Person {n}")));
            ("profile", space.clone(), space)
        }
        20 => {
            f.insert("userId".into(), json!(rng.pick(&["u1", "u2"])));
            let profile = json!(rng.pick(&["pa", "pb"]));
            set(&mut f, rng, "profile", profile);
            let id = *rng.pick(&["k0", "k1", "k\u{1F600}"]);
            ("contact", id.to_owned(), ME.to_owned())
        }
        _ => {
            let kind = *rng.pick(&[
                "follow",
                "notify",
                "listLayout",
                "seen",
                "looked",
                "reminderSeen",
                "device",
            ]);
            let (k, v) = match kind {
                "follow" => ("item", json!(rng.one_in(2))),
                "notify" => ("list", json!(rng.pick(&["all", "none"]))),
                "listLayout" => ("list", json!(rng.pick(&["board", "notebook"]))),
                "seen" | "looked" => ("space", json!(rng.pick(&[-3, 0, 4, 4, 9]))),
                "reminderSeen" => ("at", json!(rng.pick(&[-1, 5, 5, 7]))),
                _ => ("device", json!("ua")),
            };
            let (k, v) = if kind == "reminderSeen" {
                f.insert("item".into(), json!(task));
                ("at", v)
            } else {
                f.insert(k.into(), json!(rng.pick(&["x", "y"])));
                (
                    match kind {
                        "follow" => "on",
                        "notify" => "level",
                        "listLayout" => "layout",
                        "device" => "ua",
                        _ => "seq",
                    },
                    v,
                )
            };
            set(&mut f, rng, k, v);
            (kind, format!("{kind}{n}"), ME.to_owned())
        }
    };
    let payload = if rng.one_in(40) {
        None
    } else {
        json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": f })
            .as_object()
            .cloned()
    };
    Record {
        id,
        space_id: space,
        payload,
    }
}

/// What a view's maps hold in which order (`ViewData`'s `==` doesn't look at it).
fn orders(v: &ViewData) -> Vec<Vec<String>> {
    let keys = |m: &IndexMap<String, Value>| m.keys().cloned().collect();
    vec![
        v.tasks.keys().cloned().collect(),
        v.subtasks.keys().cloned().collect(),
        v.all_lists.keys().cloned().collect(),
        v.profiles.keys().cloned().collect(),
        keys(&v.profile_spaces),
        keys(&v.follows),
        keys(&v.notify_levels),
        keys(&v.list_layouts),
        keys(&v.seen),
        keys(&v.looked),
        keys(&v.reminders_seen),
        keys(&v.devices),
    ]
}

/// Asserts two views are the same, field by field (so a failure names the field).
pub(super) fn same(a: &ViewData, b: &ViewData, at: &str) {
    macro_rules! fields {
        ($($f:ident),*) => { $(assert_eq!(a.$f, b.$f, "{} at {at}", stringify!($f));)* };
    }
    fields!(
        tasks,
        subtasks,
        all_lists,
        inbox,
        lists,
        archived_lists,
        trashed_lists,
        trashed_tasks,
        habits,
        archived_habits,
        habit_categories,
        calendars,
        filters,
        templates,
        profiles,
        profile_spaces,
        follows,
        notify_levels,
        list_layouts,
        seen,
        looked,
        reminders_seen,
        devices
    );
}

/// A list's space, as a pull says.
pub(super) fn space(id: &str, role: SpaceRole, members: u32) -> SpaceInfo {
    let space = json!({ "id": id, "kind": "list", "role": role, "members": members });
    serde_json::from_value(space).unwrap()
}

/// Random options: who the user is, which lists they watch, whose the lists are.
pub(super) fn options(
    rng: &mut Rng,
) -> (
    Option<&'static str>,
    IndexMap<String, Option<String>>,
    ListOwners,
) {
    let me = *rng.pick(&[None, Some(ME), Some("la")]);
    let mut watched = IndexMap::new();
    if rng.one_in(2) {
        watched.insert("lb".to_owned(), rng.one_in(2).then(|| "u1".to_owned()));
    }
    let mut spaces = Vec::new();
    if !rng.one_in(3) {
        for id in LISTS {
            let role = *rng.pick(&[SpaceRole::Owner, SpaceRole::Owner, SpaceRole::Editor]);
            let members = if rng.one_in(2) { 1 } else { 2 };
            if !rng.one_in(3) {
                spaces.push(space(id, role, members));
            }
        }
    }
    (me, watched, ListOwners::of(&spaces))
}

#[test]
fn the_indexed_build_is_the_old_one() {
    for seed in 0..150 {
        let mut rng = Rng::new(seed);
        let mut b = ViewBuilder::new();
        for step in 0..60 {
            if rng.one_in(6) {
                let ids: Vec<String> = b.ids().map(str::to_owned).collect();
                if !ids.is_empty() {
                    b.remove(rng.pick(&ids));
                }
            } else {
                for _ in 0..=rng.below(3) {
                    b.add(record(&mut rng));
                }
            }
            let (me, watched, owners) = options(&mut rng);
            let options = ViewOptions {
                inbox_name: "Eingang",
                me,
                watched: &watched,
                owners: &owners,
            };
            let records: Vec<&Record> = b.ids().filter_map(|id| b.get(id)).collect();
            let old = reference::build(&records, &options);
            let mut new = b.build(&options);
            // The old one has each task whole.
            for (id, t) in &mut new.tasks {
                let whole = whole_task(t);
                assert_eq!(
                    whole_task_json(t),
                    crate::js::stringify(&Value::Object(whole.clone()))
                );
                // (In the same order too.)
                assert!(
                    old.tasks.get(id).is_some_and(|o| o.keys().eq(whole.keys())),
                    "seed {seed}, step {step}"
                );
                *t = whole;
            }
            same(&new, &old, &format!("seed {seed}, step {step}"));
            assert_eq!(orders(&new), orders(&old), "seed {seed}, step {step}");
        }
        let ids: Vec<String> = b.ids().map(str::to_owned).collect();
        for id in ids {
            b.remove(&id);
        }
        assert!(super::index::is_empty(&b.index), "seed {seed}");
    }
}

/// What changed between two views, as a [`super::ViewDelta`] names it.
fn changes(a: &ViewData, b: &ViewData) -> super::ViewDelta {
    let keys = |x: &IndexMap<String, Value>, y: &IndexMap<String, Value>| x != y;
    let mut d = super::ViewDelta::default();
    let mut ids: Vec<&String> = a.tasks.keys().chain(b.tasks.keys()).collect();
    ids.sort();
    ids.dedup();
    for id in ids {
        if a.tasks.get(id) != b.tasks.get(id) {
            d.tasks.push(super::TaskChange {
                id: id.clone(),
                before: None,
                after: None,
                was: a.tasks.get(id).cloned(),
            });
        }
    }
    for id in a.subtasks.keys().chain(b.subtasks.keys()) {
        if a.subtasks.get(id) != b.subtasks.get(id) {
            d.subtasks.insert(id.clone());
        }
    }
    for id in a.all_lists.keys().chain(b.all_lists.keys()) {
        if a.all_lists.get(id) != b.all_lists.get(id) {
            d.lists.insert(id.clone());
        }
    }
    d.list_order = (&a.inbox, &a.lists, &a.archived_lists, &a.trashed_lists)
        != (&b.inbox, &b.lists, &b.archived_lists, &b.trashed_lists);
    d.trashed_tasks = a.trashed_tasks != b.trashed_tasks;
    d.habits = (&a.habits, &a.archived_habits, &a.habit_categories)
        != (&b.habits, &b.archived_habits, &b.habit_categories);
    d.calendars = a.calendars != b.calendars;
    d.filters = a.filters != b.filters;
    d.templates = a.templates != b.templates;
    d.profiles = a.profiles != b.profiles;
    d.profile_spaces = keys(&a.profile_spaces, &b.profile_spaces);
    d.follows = keys(&a.follows, &b.follows);
    d.notify_levels = keys(&a.notify_levels, &b.notify_levels);
    d.list_layouts = keys(&a.list_layouts, &b.list_layouts);
    d.seen = keys(&a.seen, &b.seen);
    d.looked = keys(&a.looked, &b.looked);
    d.reminders_seen = keys(&a.reminders_seen, &b.reminders_seen);
    d.devices = keys(&a.devices, &b.devices);
    d
}

#[test]
fn the_patched_view_is_the_view_built_at_once() {
    for seed in 0..400 {
        let mut rng = Rng::new(seed);
        let mut b = ViewBuilder::new();
        let (mut me, mut watched, mut owners) = options(&mut rng);
        let mut inbox = "Inbox";
        for step in 0..80 {
            let ids: Vec<String> = b.ids().map(str::to_owned).collect();
            let most = if rng.one_in(5) { 12 } else { 2 };
            for _ in 0..=rng.below(most) {
                if !ids.is_empty() && rng.one_in(6) {
                    b.remove(rng.pick(&ids));
                } else {
                    b.add(record(&mut rng));
                }
            }
            if rng.one_in(8) {
                (me, watched, owners) = options(&mut rng);
            }
            if rng.one_in(10) {
                inbox = *rng.pick(&["Inbox", "Eingang"]);
            }
            let guess = b.personal_guess().map(str::to_owned);
            let options = ViewOptions {
                inbox_name: inbox,
                me: me.or(guess.as_deref()),
                watched: &watched,
                owners: &owners,
            };
            let before = b.view().clone();
            let delta = b.update(&options);
            let records: Vec<Record> = b.ids().filter_map(|id| b.get(id)).cloned().collect();
            let at_once = project(records, &options);
            same(b.view(), &at_once, &format!("seed {seed}, step {step}"));
            if delta.full {
                continue;
            }
            // Everything that changed is named, each task once.
            let named: Vec<&String> = delta.tasks.iter().map(|t| &t.id).collect();
            let mut unique = named.clone();
            unique.sort();
            unique.dedup();
            assert_eq!(named.len(), unique.len(), "seed {seed}, step {step}");
            let want = changes(&before, b.view());
            for t in &want.tasks {
                assert!(
                    named.contains(&&t.id),
                    "task {} seed {seed}, step {step}",
                    t.id
                );
            }
            for t in &delta.tasks {
                assert_eq!(t.before.is_some(), before.tasks.contains_key(&t.id));
                assert_eq!(t.after.is_some(), b.view().tasks.contains_key(&t.id));
                assert_eq!(t.was.as_ref(), before.tasks.get(&t.id));
            }
            assert!(
                want.subtasks.is_subset(&delta.subtasks),
                "seed {seed}, step {step}"
            );
            assert!(
                want.lists.is_subset(&delta.lists),
                "seed {seed}, step {step}"
            );
            let flags = |d: &super::ViewDelta| {
                [
                    d.list_order,
                    d.trashed_tasks,
                    d.habits,
                    d.calendars,
                    d.filters,
                    d.templates,
                    d.profiles,
                    d.profile_spaces,
                    d.follows,
                    d.notify_levels,
                    d.list_layouts,
                    d.seen,
                    d.looked,
                    d.reminders_seen,
                    d.devices,
                ]
            };
            for (i, (w, got)) in flags(&want).into_iter().zip(flags(&delta)).enumerate() {
                assert!(!w || got, "flag {i} seed {seed}, step {step}");
            }
        }
    }
}

/// A task as the loop test makes it.
fn looped(id: &str, parent: &str) -> Record {
    let fields = json!({ "kind": "task", "title": id, "order": "a0", "parent": parent });
    Record {
        id: id.into(),
        space_id: "la".into(),
        payload: json!({ "type": "item", "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

#[test]
fn breaking_a_loop_moves_the_task_that_was_on_top() {
    let watched = IndexMap::new();
    let options = ViewOptions {
        inbox_name: "Inbox",
        me: None,
        watched: &watched,
        owners: &ListOwners::default(),
    };
    let mut b = ViewBuilder::new();
    // a → b → c → a: a, the smallest, is on top.
    b.apply(
        [looped("a", "b"), looped("b", "c"), looped("c", "a")],
        [],
        &options,
    );
    let parent = |b: &ViewBuilder, id: &str| {
        b.view()
            .tasks
            .get(id)
            .and_then(|t| whole_task(t).get("parent").cloned())
    };
    assert_eq!(parent(&b, "a"), Some(Value::Null));
    // c leaves the loop: a shows under b again, though only c's record changed.
    let delta = b.apply([looped("c", "")], [], &options);
    assert_eq!(parent(&b, "a"), Some(json!("b")));
    assert!(delta.tasks.iter().any(|t| t.id == "a"));
    assert_eq!(b.view().subtasks.get("b"), Some(&vec!["a".to_owned()]));
    // And back.
    b.apply([looped("c", "a")], [], &options);
    assert_eq!(parent(&b, "a"), Some(Value::Null));
}

#[test]
fn a_tree_that_loops_and_unloops_patches_as_built() {
    let watched = IndexMap::new();
    let options = ViewOptions {
        inbox_name: "Inbox",
        me: None,
        watched: &watched,
        owners: &ListOwners::default(),
    };
    let ids = ["a", "b", "c", "d"];
    for seed in 0..200 {
        let mut rng = Rng::new(seed);
        let mut b = ViewBuilder::new();
        for step in 0..60 {
            let id = *rng.pick(&ids);
            let parent = if rng.one_in(5) { "" } else { *rng.pick(&ids) };
            b.apply([looped(id, parent)], [], &options);
            let records: Vec<Record> = b.ids().filter_map(|id| b.get(id)).cloned().collect();
            same(
                b.view(),
                &project(records, &options),
                &format!("seed {seed}, step {step}"),
            );
        }
    }
}

#[test]
fn compacts_a_task_to_what_the_view_reads() {
    let record = |kind: &str| Record {
        id: "r".into(),
        space_id: "l".into(),
        payload: json!({
            "type": kind, "schema": 4, "t": "1",
            "fields": { "title": null, "order": "a", "body": "notes", "due": null, "parent": null },
            "ts": { "title": "2", "due": "5", "body": "3" },
        })
        .as_object()
        .cloned(),
    };
    assert_eq!(
        compact(record("item")).payload.map(Value::Object),
        Some(json!({
            "type": "item", "schema": 4, "t": "5",
            "fields": { "title": null, "order": "a", "body": "notes" },
        }))
    );
    // (Its view is the whole record's.)
    let view = |r: Record| {
        let mut b = ViewBuilder::new();
        b.add(r);
        b.update(&ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &IndexMap::new(),
            owners: &ListOwners::default(),
        });
        b.view().tasks.get("r").cloned()
    };
    assert_eq!(view(compact(record("item"))), view(record("item")));
    // Anything else stays whole.
    for kind in ["settings", "log"] {
        assert_eq!(compact(record(kind)), record(kind));
    }
}

#[test]
fn hands_back_every_record_whole() {
    // (The native apps' screens read them back: history its entries, Updates a task's field times.)
    let mut b = ViewBuilder::new();
    for kind in ["item", "log"] {
        let r = Record {
            id: kind.into(),
            space_id: "l".into(),
            payload: json!({
                "type": kind, "t": "1", "fields": { "due": null }, "ts": { "due": "5" },
                "entries": [{ "at": 1, "item": "t", "k": "created" }],
            })
            .as_object()
            .cloned(),
        };
        b.add(r.clone());
        assert_eq!(b.get(kind), Some(&r));
    }
}

#[test]
fn tasks_of_a_list_one_may_only_look_at_are_marked_and_in_no_today() {
    use crate::tasks::{done_today, in_today, in_upcoming, overdue_task};
    let item = |id: &str, list: &str, start: &str, done: Value| Record {
        id: id.into(),
        space_id: list.into(),
        payload: json!({
            "type": "item", "t": "1",
            "fields": { "title": id, "order": id, "start": { "date": start, "time": null },
                        "completedAt": done },
        })
        .as_object()
        .cloned(),
    };
    let list = |id: &str| Record {
        id: id.into(),
        space_id: id.into(),
        payload: json!({ "type": "list", "t": "1", "fields": { "name": id, "order": id } })
            .as_object()
            .cloned(),
    };
    let records = [
        list("seen"),
        list("own"),
        item("late", "seen", "2026-10-01", Value::Null),
        item("later", "seen", "2026-11-01", Value::Null),
        item(
            "done",
            "seen",
            "2026-10-01",
            json!("2026-10-12T08:00:00.000Z"),
        ),
        item("mine", "own", "2026-10-01", Value::Null),
    ];
    let none = IndexMap::new();
    let viewed = IndexMap::from([("seen".to_owned(), None)]);
    let owners = ListOwners::default();
    let options = |watched| ViewOptions {
        inbox_name: "Inbox",
        me: None,
        watched,
        owners: &owners,
    };
    let today = "2026-10-12";
    // Which are in Today, overdue, coming up, or done today.
    let planned = |b: &ViewBuilder| -> Vec<String> {
        (b.view().tasks.iter())
            .filter(|(_, t)| {
                in_today(t, today)
                    || overdue_task(t, today)
                    || in_upcoming(t, today)
                    || done_today(t, today, &|iso| iso.get(..10).unwrap_or("").to_owned())
            })
            .map(|(id, _)| id.clone())
            .collect()
    };
    let mut b = ViewBuilder::new();
    b.apply(records.clone(), [], &options(&none));
    assert_eq!(planned(&b).len(), 4);
    assert!(b.view().tasks.values().all(|t| !t.contains_key("lookOnly")));
    // Made a viewer: no record changed, but the tasks did.
    let delta = b.apply([], [], &options(&viewed));
    assert_eq!(delta.tasks.len(), 3);
    assert_eq!(planned(&b), ["mine"]);
    assert_eq!(b.view().tasks["late"].get("lookOnly"), Some(&json!(true)));
    assert!(delta.lists.contains("seen"));
    let marked = |b: &ViewBuilder| -> Vec<String> {
        (b.view().all_lists.iter())
            .filter(|(_, l)| l.fields.contains_key("lookOnly"))
            .map(|(id, _)| id.clone())
            .collect()
    };
    assert_eq!(marked(&b), ["seen"]);
    same(
        b.view(),
        &project(records.clone(), &options(&viewed)),
        "viewer",
    );
    // May change it again.
    b.apply([], [], &options(&none));
    assert_eq!(planned(&b).len(), 4);
    assert!(marked(&b).is_empty());
    same(b.view(), &project(records, &options(&none)), "editor");
}
