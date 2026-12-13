//! `routines.ts`, the part a habit's view needs: its routine (kind, how often, how much, who)
//! read from its fields (`routineOf`). Routines are JSON objects in the TS's key order.
//! Tests: `packages/core/src/view.test.ts`, `habits-shared.test.ts` (on the shim).

use serde_json::{Map, Value};

use crate::js::{cmp_utf16, number_to_string, to_number, truthy};
use crate::merge::time_of;

type Obj = Map<String, Value>;

/// `routines.ts` `ROUTINE_KINDS`.
pub const ROUTINE_KINDS: [&str; 3] = ["build", "avoid", "chore"];

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

/// `routines.ts` `ONCE`: a plain routine's amount.
fn once() -> Value {
    obj(vec![
        ("target", Value::from(1)),
        ("unit", Value::from("times")),
        ("step", Value::from(1)),
    ])
}

/// `routines.ts` `defaultStep`: a sensible tap step for a unit.
#[must_use]
pub fn default_step(unit: &str) -> u32 {
    match unit {
        "pages" | "min" => 5,
        "ml" => 250,
        _ => 1,
    }
}

/// `routines.ts` `oftenOfGoal`: a goal of the old shape as `often`.
#[must_use]
pub fn often_of_goal(goal: Option<&Value>) -> Value {
    let get = |k: &str| goal.and_then(|g| g.get(k));
    let per = get("per");
    let mut out = Obj::new();
    out.insert("type".into(), Value::from("times"));
    if let Some(per) = per {
        out.insert("per".into(), per.clone());
    }
    if let Some(count) = get("count") {
        out.insert("count".into(), count.clone());
    }
    if per.and_then(Value::as_str) == Some("day") && truthy(get("days")) {
        out.insert("days".into(), get("days").cloned().unwrap_or(Value::Null));
    }
    Value::Object(out)
}

fn is_period(v: Option<&Value>) -> bool {
    matches!(v.and_then(Value::as_str), Some("day" | "week" | "month"))
}

/// `[...new Set(days)].sort()`: unique, then in JS's default order (as strings).
fn unique_sorted(days: &Value) -> Value {
    let mut out: Vec<Value> = Vec::new();
    for d in days.as_array().into_iter().flatten() {
        if !out.contains(d) {
            out.push(d.clone());
        }
    }
    let key = |v: &Value| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        other => other.to_string(),
    };
    out.sort_by(|a, b| cmp_utf16(&key(a), &key(b)));
    Value::Array(out)
}

/// `readOften`: `often` as stored, checked: `None` for a shape this client doesn't know.
fn read_often(o: Option<&Value>) -> Option<Obj> {
    let o = o.filter(|o| truthy(Some(o)))?;
    let get = |k: &str| o.get(k);
    let ty = get("type").and_then(Value::as_str);
    if ty == Some("times") && is_period(get("per")) && get("count").is_some() {
        let mut out = Obj::new();
        out.insert("type".into(), Value::from("times"));
        out.insert("per".into(), get("per").cloned().unwrap_or(Value::Null));
        out.insert("count".into(), get("count").cloned().unwrap_or(Value::Null));
        if get("per").and_then(Value::as_str) == Some("day")
            && let Some(days) = get("days").filter(|d| truthy(Some(d)))
        {
            out.insert("days".into(), unique_sorted(days));
        }
        return Some(out);
    }
    if ty == Some("every") && is_period(get("unit")) && get("n").is_some() {
        let from = if get("from").and_then(Value::as_str) == Some("done") {
            "done"
        } else {
            "schedule"
        };
        let mut out = Obj::new();
        out.insert("type".into(), Value::from("every"));
        out.insert("n".into(), get("n").cloned().unwrap_or(Value::Null));
        out.insert("unit".into(), get("unit").cloned().unwrap_or(Value::Null));
        out.insert("from".into(), Value::from(from));
        return Some(out);
    }
    None
}

/// `readWho`: who does a chore.
fn read_who(w: Option<&Value>) -> Value {
    let Some(w) = w.filter(|w| truthy(Some(w))) else {
        return Value::Null;
    };
    match w.get("mode").and_then(Value::as_str) {
        Some("turns") => {
            let mut members: Vec<Value> = Vec::new();
            for m in w
                .get("members")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if !members.contains(m) {
                    members.push(m.clone());
                }
            }
            obj(vec![
                ("mode", Value::from("turns")),
                ("members", Value::Array(members)),
            ])
        }
        Some("one") if truthy(w.get("person")) => obj(vec![
            ("mode", Value::from("one")),
            ("person", w.get("person").cloned().unwrap_or(Value::Null)),
        ]),
        _ => obj(vec![("mode", Value::from("anyone"))]),
    }
}

/// `routines.ts` `routineOf`: a habit's routine from its fields (`goal`, `kind`, `often`,
/// `amount`, `who`). Missing or unknown parts take their defaults; `stamps` (the record's
/// `t`/`ts`): a Do routine's `goal` changed after its `often` wins.
#[must_use]
pub fn routine_of(f: &Obj, stamps: Option<&Obj>) -> Obj {
    let kind = f
        .get("kind")
        .and_then(Value::as_str)
        .filter(|k| ROUTINE_KINDS.contains(k))
        .unwrap_or("build");
    let mut often = read_often(f.get("often"));
    if often.is_some()
        && kind == "build"
        && let Some(stamps) = stamps
    {
        let mut s = stamps.clone();
        s.insert("fields".into(), Value::Object(f.clone()));
        if cmp_utf16(&time_of(&s, "goal"), &time_of(&s, "often")).is_gt() {
            often = None;
        }
    }
    let mut often = match often {
        Some(o) => o,
        None => match often_of_goal(f.get("goal")) {
            Value::Object(o) => o,
            _ => Obj::new(),
        },
    };
    let times = often.get("type").and_then(Value::as_str) == Some("times");
    if kind == "avoid" && !times {
        often = match obj(vec![
            ("type", Value::from("times")),
            ("per", Value::from("day")),
            ("count", Value::from(0)),
        ]) {
            Value::Object(o) => o,
            _ => Obj::new(),
        };
    } else if kind == "avoid" && times && truthy(often.get("days")) {
        often.shift_remove("days");
    }
    let times = often.get("type").and_then(Value::as_str) == Some("times");
    if kind != "avoid" && times && to_number(often.get("count")) < 1.0 {
        often.insert("count".into(), Value::from(1));
    }
    // Copies: a routine is the caller's to change.
    let amount = f
        .get("amount")
        .filter(|a| !a.is_null())
        .cloned()
        .unwrap_or_else(once);
    let who = if kind == "chore" {
        read_who(f.get("who"))
    } else {
        Value::Null
    };
    let mut out = Obj::new();
    out.insert("kind".into(), Value::from(kind));
    out.insert("often".into(), Value::Object(often));
    out.insert("amount".into(), amount);
    out.insert("who".into(), who);
    out
}
