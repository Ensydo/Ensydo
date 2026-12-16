//! Seeded random records for the view's tests: few IDs, so records collide, replace one another,
//! name each other as parents, loop, and go; IDs past U+FFFF, where UTF-16 order differs from
//! byte order.

use indexmap::IndexMap;
use serde_json::{Value, json};

use super::{Record, ViewBuilder, ViewData, ViewOptions, reference};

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
    // (Required on every kind that sorts by it: `schema.ts`. Without one, `byOrder` isn't a
    // total order and a sort's result depends on where each task started.)
    f.insert("order".into(), json!(rng.pick(ORDERS)));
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
            let parent = if rng.one_in(6) {
                json!("")
            } else {
                json!(rng.pick(TASKS))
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
            (
                "item",
                task,
                if rng.one_in(8) { ME.to_owned() } else { list },
            )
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
                json!({ day: { "t": "00000000100aa", "v": rng.below(3) } }),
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
                "seen",
                "looked",
                "reminderSeen",
                "device",
            ]);
            let (k, v) = match kind {
                "follow" => ("item", json!(rng.one_in(2))),
                "notify" => ("list", json!(rng.pick(&["all", "none"]))),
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
        keys(&v.seen),
        keys(&v.looked),
        keys(&v.reminders_seen),
        keys(&v.devices),
    ]
}

/// Random options: who the user is, which lists they watch.
pub(super) fn options(rng: &mut Rng) -> (Option<&'static str>, IndexMap<String, Option<String>>) {
    let me = *rng.pick(&[None, Some(ME), Some("la")]);
    let mut watched = IndexMap::new();
    if rng.one_in(2) {
        watched.insert("lb".to_owned(), rng.one_in(2).then(|| "u1".to_owned()));
    }
    (me, watched)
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
            let (me, watched) = options(&mut rng);
            let options = ViewOptions {
                inbox_name: "Eingang",
                me,
                watched: &watched,
            };
            let records: Vec<&Record> = b.ids().filter_map(|id| b.get(id)).collect();
            let old = reference::build(&records, &options);
            let new = b.build(&options);
            assert_eq!(new, old, "seed {seed}, step {step}");
            assert_eq!(orders(&new), orders(&old), "seed {seed}, step {step}");
        }
        let ids: Vec<String> = b.ids().map(str::to_owned).collect();
        for id in ids {
            b.remove(&id);
        }
        assert!(super::index::is_empty(&b.index), "seed {seed}");
    }
}
