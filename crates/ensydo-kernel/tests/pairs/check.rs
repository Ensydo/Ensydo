//! What a device shows, and what's wrong once every device has heard of everything.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::repo::drafts::drafts;
use ensydo_kernel::sync::storage::{LocalRecord, StorageAdapter};
use serde_json::Value;

use super::world::{Engine, Obj, me, run};

/// A piece of text a device holds: where it is, and why nobody can get at it, if so.
pub struct Piece {
    pub place: String,
    pub text: String,
    pub hidden: Option<&'static str>,
    pub record: String,
    /// The list it's in, of a task that isn't in the trash.
    pub list: Option<String>,
}

pub fn records(e: &Engine) -> Vec<LocalRecord> {
    run(e.storage.all()).unwrap()
}

fn kind_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn text<'a>(f: &'a Value, name: &str) -> &'a str {
    f[name].as_str().unwrap_or("")
}

fn on(f: &Value, name: &str) -> bool {
    !matches!(f[name], Value::Null | Value::Bool(false))
}

/// All the text in the records here, in the trash too: it can be had back there.
pub fn pieces(all: &[LocalRecord]) -> Vec<Piece> {
    let of = |kind: &str| -> BTreeSet<&str> {
        let here = all.iter().filter(|r| {
            let p = r.payload.as_ref();
            p.is_some_and(|p| kind_of(p) == kind)
        });
        here.map(|r| r.id.as_str()).collect()
    };
    let (lists, items, habits) = (of("list"), of("item"), of("habit"));
    let mut out = Vec::new();
    for r in all {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let (kind, f) = (kind_of(p), p.get("fields").unwrap_or(&Value::Null));
        let open = kind == "item" && !on(f, "deletedAt");
        let mut put = |what: &str, text: &str, hidden: Option<&'static str>| {
            let place = format!("{what} of {kind} {}", r.id);
            let text = text.to_owned();
            out.push(Piece {
                place,
                text,
                hidden,
                record: r.id.clone(),
                list: open.then(|| r.space_id.clone()),
            });
        };
        let no_list = (!lists.contains(r.space_id.as_str())).then_some("its list isn't there");
        match kind {
            "item" => {
                put("title", text(f, "title"), no_list);
                put("notes", text(f, "body"), no_list);
                let shown = on(f, "checklistMode") && f["kind"] != "note";
                for (_, line) in f["checklist"].as_object().into_iter().flatten() {
                    let line = &line["fields"];
                    let why = if on(line, "deletedAt") {
                        Some("a deleted line")
                    } else if shown {
                        no_list
                    } else if f["kind"] == "note" {
                        Some("a line of a note's checklist")
                    } else {
                        Some("a line of a checklist that doesn't show")
                    };
                    put("line", text(line, "text"), why);
                }
                for (_, file) in f["attachments"].as_object().into_iter().flatten() {
                    let why = on(&file["fields"], "deletedAt").then_some("a removed file");
                    put("file", text(&file["fields"], "name"), why.or(no_list));
                }
            }
            "comment" => {
                let why = if on(f, "deletedAt") {
                    Some("a deleted comment")
                } else if items.contains(text(f, "item")) {
                    no_list
                } else {
                    Some("a comment on no task")
                };
                put("text", text(f, "body"), why);
            }
            "list" => {
                put("name", text(f, "name"), None);
                put("description", text(f, "description"), None);
            }
            "section" => {
                let why = on(f, "deletedAt").then_some("a deleted section");
                put("name", text(f, "name"), why.or(no_list));
            }
            "habit" => {
                let why = no_list.filter(|_| r.space_id != me());
                put("name", text(f, "name"), why);
                put("description", text(f, "description"), why);
            }
            "habitLog" => {
                let why = (!habits.contains(text(f, "habit"))).then_some("a day of no routine");
                for (day, d) in f["days"].as_object().into_iter().flatten() {
                    let count = &d["fields"]["count"];
                    if count.as_f64().is_some_and(|c| c > 0.0) {
                        put("day", day, why);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// The text in this device's drafts.
pub fn drafted(e: &Engine) -> String {
    let (kept, all) = (run(e.rescued()).unwrap(), records(e));
    let (mut shown, mut left) = (BTreeSet::new(), BTreeSet::new());
    for d in drafts(&kept, &all) {
        shown.insert(d.id);
        shown.extend(d.with);
        left.extend(d.left);
    }
    // The comments that are still here on a kept task come back with it.
    let here = all.iter().filter(|r| left.contains(&r.id));
    let here = here.filter_map(|r| Some(Value::Object(r.payload.clone()?).to_string()));
    let of = kept.iter().filter(|k| shown.contains(&k.id));
    of.map(|k| Value::Object(k.payload.clone()).to_string())
        .chain(here)
        .collect()
}

/// Where the devices don't hold the same, as the records' kinds and fields.
pub fn differences(devices: &[&Engine]) -> Vec<String> {
    let all: Vec<BTreeMap<String, (String, Value)>> = devices
        .iter()
        .map(|e| {
            let with = records(e).into_iter().filter_map(|r| {
                let p = r.payload?;
                let f = p.get("fields").cloned().unwrap_or(Value::Null);
                Some((r.id, (format!("{} {}", r.space_id, kind_of(&p)), f)))
            });
            with.collect()
        })
        .collect();
    let mut out = BTreeSet::new();
    for (i, other) in all.iter().enumerate().skip(1) {
        let ids: BTreeSet<&String> = all[0].keys().chain(other.keys()).collect();
        for id in ids {
            match (all[0].get(id), other.get(id)) {
                (Some(a), Some(b)) if a == b => {}
                (Some((kind, a)), Some((other, b))) => {
                    if kind != other {
                        out.insert(format!("the list of a record on 0 and {i}"));
                    }
                    let (Some(a), Some(b)) = (a.as_object(), b.as_object()) else {
                        continue;
                    };
                    let names: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
                    let names = names.into_iter().filter(|n| a.get(*n) != b.get(*n));
                    let names: Vec<&str> = names.map(String::as_str).collect();
                    let kind = kind.split(' ').next_back().unwrap_or("");
                    out.insert(format!("{kind}.{} on 0 and {i}", names.join("+")));
                }
                (a, b) => {
                    let kind = a
                        .or(b)
                        .and_then(|x| x.0.split(' ').next_back())
                        .unwrap_or("");
                    out.insert(format!(
                        "{kind} only on {}",
                        if a.is_some() { 0 } else { i }
                    ));
                }
            }
        }
    }
    for (i, e) in devices.iter().enumerate() {
        if records(e).iter().any(|r| r.dirty || r.pending.is_some()) {
            out.insert(format!("unsent on {i}"));
        }
    }
    out.into_iter().collect()
}
