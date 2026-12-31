//! Every comparator the kernel sorts with is a total order, also over records a broken or old
//! client wrote: a task without an `order`, or with one that isn't a string, a date without a day,
//! a priority that isn't a number (MrTKMV6A). Rust's sorts may panic on a comparator that isn't
//! one ("does not correctly implement a total order"), where JS's just return some order; a view
//! with such a task crashed the kernel. Where all the fields are strings, each order is still the
//! TS's (`view.ts` `byOrder`, `tasks.ts`, `dates.ts` `compareDue`): their tests run on the shim.
use std::cmp::Ordering;

use ensydo_kernel::dates::compare_due;
use ensydo_kernel::js::{cmp_num, cmp_text, cmp_utf16};
use ensydo_kernel::tasks::{Obj, by_due, by_touched, list_rows, pinned_tasks};
use ensydo_kernel::view::{ListOwners, Record, ViewBuilder, ViewOptions};
use indexmap::IndexMap;
use serde_json::{Value, json};

/// Asserts `cmp` is a total preorder on `xs`: antisymmetric, transitive, its ties too.
fn assert_total<T: std::fmt::Debug>(name: &str, xs: &[T], cmp: impl Fn(&T, &T) -> Ordering) {
    for a in xs {
        assert_eq!(cmp(a, a), Ordering::Equal, "{name}: {a:?} against itself");
        for b in xs {
            let ab = cmp(a, b);
            assert_eq!(ab, cmp(b, a).reverse(), "{name}: {a:?} and {b:?} both ways");
            for c in xs {
                let bc = cmp(b, c);
                if ab != Ordering::Greater && bc != Ordering::Greater {
                    // a ≤ b ≤ c: a = c when both are ties, else a < c.
                    let want = if ab == Ordering::Equal {
                        bc
                    } else {
                        Ordering::Less
                    };
                    let ac = cmp(a, c);
                    assert_eq!(ac, want, "{name}: {a:?} {ab:?} {b:?} {bc:?} {c:?}");
                }
            }
        }
    }
}

/// Values a text field may hold in a record: left out, `null`, another type, strings.
fn texts() -> Vec<Option<Value>> {
    vec![
        None,
        Some(Value::Null),
        Some(json!(3)),
        Some(json!(true)),
        Some(json!("")),
        Some(json!("a0")),
        Some(json!("a1")),
        Some(json!("Z")),
        Some(json!("\u{FF61}")),
        Some(json!("\u{1F600}")),
    ]
}

/// A task with `key` set to `v` (left out for `None`) beside `rest`.
fn task(id: &str, key: &str, v: Option<&Value>, rest: &Value) -> Obj {
    let mut t = rest.as_object().cloned().unwrap_or_default();
    t.insert("id".into(), json!(id));
    if let Some(v) = v {
        t.insert(key.into(), v.clone());
    }
    t
}

/// Tasks whose `key` takes every value of [`texts`], each twice under another ID.
fn tasks_by(key: &str, rest: &Value) -> Vec<Obj> {
    texts()
        .iter()
        .enumerate()
        .flat_map(|(i, v)| ["x", "y"].map(|id| task(&format!("{id}{i}"), key, v.as_ref(), rest)))
        .collect()
}

#[test]
fn text_and_number_orders_are_total() {
    let values = texts();
    let texts: Vec<Option<&str>> = values
        .iter()
        .map(|v| v.as_ref().and_then(Value::as_str))
        .collect();
    assert_total("cmp_text", &texts, |a, b| cmp_text(*a, *b));
    // Strings as JS's `<`, before the rest.
    assert_eq!(cmp_text(Some("a"), Some("b")), Ordering::Less);
    assert_eq!(
        cmp_text(Some("\u{1F600}"), Some("\u{FF61}")),
        Ordering::Less
    );
    assert_eq!(cmp_text(Some("z"), None), Ordering::Less);
    let nums = [
        f64::NAN,
        f64::NEG_INFINITY,
        -1.0,
        -0.0,
        0.0,
        2.5,
        f64::INFINITY,
    ];
    assert_total("cmp_num", &nums, |a, b| cmp_num(*a, *b));
    assert_eq!(cmp_num(-0.0, 0.0), Ordering::Equal);
    assert_eq!(cmp_num(f64::INFINITY, f64::NAN), Ordering::Less);
}

#[test]
fn the_task_orders_are_total_with_fields_of_any_type() {
    let by_order = tasks_by("order", &json!({}));
    assert_total("list_rows' order", &by_order, |a, b| {
        let rows = list_rows(&[], &[a, b]);
        let first = rows.first().map(|r| r.task);
        // `list_rows` shows the pair in its order: the one it puts first is the lesser.
        let o = cmp_text(
            a.get("order").and_then(Value::as_str),
            b.get("order").and_then(Value::as_str),
        )
        .then_with(|| cmp_utf16(id(a), id(b)));
        assert_eq!(
            first,
            Some(usize::from(o == Ordering::Greater)),
            "{a:?} {b:?}"
        );
        o
    });
    assert_total("by_due's order", &by_order, |a, b| {
        by_due(a, b, "2026-12-17")
    });

    let touched = tasks_by("touched", &json!({}));
    assert_total("by_touched", &touched, by_touched);

    let pinned = tasks_by("pinnedAt", &json!({}));
    let refs: Vec<&Obj> = pinned.iter().collect();
    let order = pinned_tasks(&refs);
    let keys: Vec<(Option<&str>, &str)> = order
        .iter()
        .filter_map(|&i| refs.get(i))
        .map(|t| (t.get("pinnedAt").and_then(Value::as_str), id(t)))
        .collect();
    assert!(
        keys.windows(2).all(|w| match w {
            [a, b] => cmp_text(a.0, b.0).then_with(|| cmp_utf16(a.1, b.1)) != Ordering::Greater,
            _ => true,
        }),
        "pinned_tasks: {keys:?}"
    );

    let priorities: Vec<Obj> = [
        json!(null),
        json!("x"),
        json!(2),
        json!("2"),
        json!([]),
        json!(1),
    ]
    .iter()
    .enumerate()
    .map(|(i, p)| {
        task(
            &format!("p{i}"),
            "priority",
            Some(p),
            &json!({ "order": "a0" }),
        )
    })
    .collect();
    assert_total("by_due's priority", &priorities, |a, b| {
        by_due(a, b, "2026-12-17")
    });
}

#[test]
fn due_dates_compare_totally_without_a_day() {
    let mut dues: Vec<Option<Obj>> = vec![None];
    for date in texts() {
        for time in [None, Some(json!("09:00")), Some(json!(9))] {
            let mut d = Obj::new();
            if let Some(date) = &date {
                d.insert("date".into(), date.clone());
            }
            if let Some(time) = time {
                d.insert("time".into(), time);
            }
            dues.push(Some(d));
        }
    }
    assert_total("compare_due", &dues, |a, b| {
        compare_due(a.as_ref(), b.as_ref())
    });
    let starts: Vec<Obj> = dues
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let d = d.clone().map_or(Value::Null, Value::Object);
            task(
                &format!("s{i}"),
                "start",
                Some(&d),
                &json!({ "order": "a0" }),
            )
        })
        .collect();
    assert_total("by_due's dates", &starts, |a, b| by_due(a, b, "2026-12-17"));
}

fn id(t: &Obj) -> &str {
    t.get("id").and_then(Value::as_str).unwrap_or_default()
}

/// A small deterministic random source (xorshift64*), so a failing seed replays.
struct Rng(u64);

impl Rng {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        let x = self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33;
        usize::try_from(x).unwrap_or_default() % n
    }
}

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

/// A view of lists with hundreds of tasks, a third of them without a string `order`, sorts them
/// (the sort panicked here before) as the rule says: strings by order, then the rest, each by ID.
#[test]
fn a_view_with_tasks_without_orders_is_sorted_and_does_not_panic() {
    let values = texts();
    let watched = IndexMap::new();
    let options = ViewOptions {
        inbox_name: "Inbox",
        me: Some("me"),
        watched: &watched,
        owners: &ListOwners::default(),
        german: false,
    };
    for seed in 1..=20u64 {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let mut records = vec![
            record("l1", "l1", "list", &json!({ "name": "One", "order": "a0" })),
            record("l2", "l2", "list", &json!({ "name": "Two" })),
            record("l3", "l3", "list", &json!({ "name": "Three", "order": 1 })),
        ];
        for t in 0..400 {
            let mut f = json!({ "kind": "task", "title": format!("Task {t}") });
            let pick = rng.below(values.len() + 4);
            if let Some(Some(order)) = values.get(pick) {
                f["order"] = order.clone();
            } else if pick >= values.len() {
                f["order"] = json!(format!("a{}", rng.below(50)));
            }
            match rng.below(6) {
                0 => f["completedAt"] = json!(format!("2026-12-{:02}T10:00:00Z", 1 + rng.below(9))),
                1 => f["completedAt"] = json!(5),
                2 => f["deletedAt"] = json!(true),
                _ => {}
            }
            let list = ["l1", "l2", "l3"][rng.below(3)];
            records.push(record(&format!("t{t:03}"), list, "item", &f));
        }
        let mut b = ViewBuilder::new();
        b.apply(records, [], &options);
        let v = b.view();
        assert_eq!(v.lists.len() + v.archived_lists.len(), 3, "seed {seed}");
        let mut seen = 0;
        for l in v.all_lists.values() {
            let key = |id: &String| {
                let t = v.tasks.get(id);
                let order = t.and_then(|t| t.get("order")).and_then(Value::as_str);
                (order.map(str::to_owned), id.clone())
            };
            let open: Vec<_> = l.open.iter().map(key).collect();
            assert!(
                open.windows(2).all(|w| match w {
                    [a, b] =>
                        cmp_text(a.0.as_deref(), b.0.as_deref()).then_with(|| cmp_utf16(&a.1, &b.1))
                            == Ordering::Less,
                    _ => true,
                }),
                "seed {seed}: {open:?}"
            );
            seen += l.open.len() + l.done.len() + l.trashed.len();
        }
        assert_eq!(seen, 400, "seed {seed}");
    }
}
