//! Payloads (schema.ts, merge.ts): `{type, schema: 4, t, ts?, fields}`, a time per field (`ts[name]`
//! or `t`). Kept as raw JSON so fields and types this port doesn't know survive a round trip.
//! Merge: per field last-writer-wins; `entries` fields (checklist, attachments) entry by entry;
//! `text` fields (item.body, list.description) take the side that changed from the synced base
//! (a both-sides edit falls back to last-writer-wins: the TS merges lines, diff3).

use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const SCHEMA: u64 = 4;

/// merge.ts canonicalJson: keys sorted (serde_json's Map is a BTreeMap here).
pub fn canonical(v: &Value) -> String {
    serde_json::to_string(v).unwrap()
}

fn strategy(kind: &str, field: &str) -> &'static str {
    match (kind, field) {
        ("item", "body") | ("list", "description") => "text",
        (_, "checklist") | (_, "attachments") | ("habitLog", "checkins") => "entries",
        ("member", "keyVersion") | ("seen", "seq") | ("reminderSeen", "at") => "max",
        _ => "lww",
    }
}

pub fn kind(p: &Value) -> &str {
    p["type"].as_str().unwrap_or("")
}

pub fn time_of(p: &Value, name: &str) -> String {
    if p["fields"].get(name).is_none() {
        return String::new();
    }
    p["ts"].get(name).and_then(Value::as_str).or(p["t"].as_str()).unwrap_or("").to_string()
}

/// merge.ts stamp: `t` = the most common time (ties: the larger), `ts` = the others.
fn stamp(fields: Map<String, Value>, times: BTreeMap<String, String>, fallback: &str) -> (String, Map<String, Value>, Map<String, Value>) {
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for t in times.values() {
        *counts.entry(t).or_default() += 1;
    }
    let mut t = String::new();
    let mut most = 0;
    for (time, n) in counts {
        if n > most || (n == most && time > t.as_str()) {
            t = time.to_string();
            most = n;
        }
    }
    if t.is_empty() {
        t = fallback.to_string();
    }
    let ts = times.into_iter().filter(|(_, v)| *v != t).map(|(k, v)| (k, Value::String(v))).collect();
    (t, ts, fields)
}

fn with_stamp(mut p: Value, fields: Map<String, Value>, times: BTreeMap<String, String>) -> Value {
    let fallback = p["t"].as_str().unwrap_or("").to_string();
    let (t, ts, fields) = stamp(fields, times, &fallback);
    let o = p.as_object_mut().unwrap();
    o.insert("t".into(), Value::String(t));
    o.insert("fields".into(), Value::Object(fields));
    if ts.is_empty() {
        o.remove("ts");
    } else {
        o.insert("ts".into(), Value::Object(ts));
    }
    p
}

/// A new payload with these fields, all stamped `t` (repo/write.ts fresh, without the defaults).
pub fn fresh(kind: &str, t: &str, fields: Map<String, Value>) -> Value {
    serde_json::json!({ "type": kind, "schema": SCHEMA, "t": t, "fields": fields })
}

/// merge.ts setFields: changed fields get `next(previous time)`; `None` removes a field.
pub fn set_fields(p: &Value, changes: &[(&str, Option<Value>)], mut next: impl FnMut(&str) -> String) -> Value {
    let k = kind(p).to_string();
    let mut fields = p["fields"].as_object().cloned().unwrap_or_default();
    let mut changed = BTreeMap::new();
    for (name, value) in changes {
        let cur = fields.get(*name).cloned().unwrap_or(Value::Null);
        let same = match value {
            Some(v) => fields.contains_key(*name) && canonical(&cur) == canonical(v),
            None => !fields.contains_key(*name),
        };
        if same {
            continue;
        }
        if strategy(&k, name) != "entries" {
            changed.insert(name.to_string(), next(&time_of(p, name)));
        }
        match value {
            Some(v) => fields.insert(name.to_string(), v.clone()),
            None => fields.remove(*name),
        };
    }
    let mut times = BTreeMap::new();
    for name in fields.keys() {
        if strategy(&k, name) != "entries" {
            times.insert(name.clone(), changed.get(name).cloned().unwrap_or_else(|| time_of(p, name)));
        }
    }
    with_stamp(p.clone(), fields, times)
}

struct Timed<'a> {
    value: &'a Value,
    time: String,
}

fn lww<'a>(a: Timed<'a>, b: Timed<'a>) -> Timed<'a> {
    if a.time != b.time {
        return if a.time > b.time { a } else { b };
    }
    if canonical(a.value) >= canonical(b.value) { a } else { b }
}

fn merge_stamped(a: &Value, b: &Value, kind: Option<&str>, base: Option<&Value>) -> Value {
    let empty = Map::new();
    let fa = a["fields"].as_object().unwrap_or(&empty);
    let fb = b["fields"].as_object().unwrap_or(&empty);
    let names: BTreeSet<&String> = fa.keys().chain(fb.keys()).collect();
    let mut fields = Map::new();
    let mut times = BTreeMap::new();
    for name in names {
        let s = kind.map(|k| strategy(k, name)).unwrap_or("lww");
        let (x, y) = (fa.get(name), fb.get(name));
        if s == "entries" {
            let mut merged = Map::new();
            let (ea, eb) = (x.and_then(Value::as_object), y.and_then(Value::as_object));
            let ids: BTreeSet<&String> = ea.iter().flat_map(|m| m.keys()).chain(eb.iter().flat_map(|m| m.keys())).collect();
            for id in ids {
                let e = match (ea.and_then(|m| m.get(id)), eb.and_then(|m| m.get(id))) {
                    (Some(p), Some(q)) => merge_stamped(p, q, None, None),
                    (Some(p), None) | (None, Some(p)) => p.clone(),
                    _ => continue,
                };
                merged.insert(id.clone(), e);
            }
            fields.insert(name.clone(), Value::Object(merged));
            continue;
        }
        let won = match (x, y) {
            (Some(xv), None) => Timed { value: xv, time: time_of(a, name) },
            (None, Some(yv)) => Timed { value: yv, time: time_of(b, name) },
            (Some(xv), Some(yv)) => {
                let tx = Timed { value: xv, time: time_of(a, name) };
                let ty = Timed { value: yv, time: time_of(b, name) };
                let was = base.map(|f| f.get(name).cloned().unwrap_or(Value::String(String::new())));
                match (s, was) {
                    ("text", Some(was)) if xv != yv && *xv == was => if ty.time >= tx.time { ty } else { tx },
                    ("text", Some(was)) if xv != yv && *yv == was => if tx.time >= ty.time { tx } else { ty },
                    ("max", _) if xv.is_number() && yv.is_number() && xv != yv => {
                        if xv.as_f64() > yv.as_f64() { tx } else { ty }
                    }
                    _ => lww(tx, ty),
                }
            }
            (None, None) => continue,
        };
        fields.insert(name.clone(), won.value.clone());
        times.insert(name.clone(), won.time);
    }
    let fallback = std::cmp::max(a["t"].as_str().unwrap_or(""), b["t"].as_str().unwrap_or("")).to_string();
    let (t, ts, fields) = stamp(fields, times, &fallback);
    let mut out = serde_json::json!({ "t": t, "fields": fields });
    if !ts.is_empty() {
        out["ts"] = Value::Object(ts);
    }
    out
}

fn max_t(p: &Value) -> String {
    let mut m = p["t"].as_str().unwrap_or("").to_string();
    if let Some(ts) = p["ts"].as_object() {
        for t in ts.values().filter_map(Value::as_str) {
            if t > m.as_str() {
                m = t.to_string();
            }
        }
    }
    m
}

/// merge.ts mergePayloads (see the module comment for what's simplified).
pub fn merge(a: &Value, b: &Value, base: Option<&Value>) -> Value {
    let k = kind(a);
    if k == "key" || k == "log" || k != kind(b) {
        return if canonical(a) >= canonical(b) { a.clone() } else { b.clone() };
    }
    let base_fields = base.filter(|p| kind(p) == k).map(|p| &p["fields"]);
    let merged = merge_stamped(a, b, Some(k), base_fields);
    let (ta, tb) = (max_t(a), max_t(b));
    let top = if ta != tb {
        if ta > tb { a } else { b }
    } else if canonical(a) >= canonical(b) {
        a
    } else {
        b
    };
    let mut out = top.clone();
    let o = out.as_object_mut().unwrap();
    o.remove("ts");
    for (key, v) in merged.as_object().unwrap() {
        o.insert(key.clone(), v.clone());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn set_fields_restamps() {
        let p = json!({"type":"item","schema":4,"t":"a","fields":{"title":"x","order":"a0"}});
        let q = set_fields(&p, &[("completedAt", Some(json!("2026-12-13T10:00:00.000Z")))], |_| "b".into());
        assert_eq!(q["t"], "a");
        assert_eq!(q["ts"]["completedAt"], "b");
        let r = set_fields(&q, &[("title", Some(json!("y"))), ("order", Some(json!("a1")))], |_| "c".into());
        assert_eq!(r["t"], "c");
        assert_eq!(r["ts"], json!({"completedAt":"b"}));
    }

    #[test]
    fn merge_is_per_field() {
        let a = json!({"type":"item","schema":4,"t":"1","ts":{"title":"3"},"fields":{"title":"A","order":"a0","x":1}});
        let b = json!({"type":"item","schema":4,"t":"2","fields":{"title":"B","order":"a1"}});
        let m = merge(&a, &b, None);
        assert_eq!(m["fields"], json!({"title":"A","order":"a1","x":1}));
        assert_eq!(merge(&a, &b, None), merge(&b, &a, None));
    }

    #[test]
    fn text_takes_the_changed_side() {
        let base = json!({"body":"one"});
        let a = json!({"type":"item","schema":4,"t":"5","fields":{"title":"t","body":"one"}});
        let b = json!({"type":"item","schema":4,"t":"6","fields":{"title":"t","body":"two"}});
        let base = json!({"type":"item","fields": base});
        assert_eq!(merge(&a, &b, Some(&base))["fields"]["body"], "two");
    }
}
