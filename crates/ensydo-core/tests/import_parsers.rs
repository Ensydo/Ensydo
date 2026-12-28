//! The phone's importers (`features::import`) read what the web's read: every case of
//! `fixtures/importers.fixture.json` (generated files of each format with the web's parsers'
//! output, written by `apps/web/src/lib/rust-import-fixtures.test.ts`), compared field by field.
//! `IMPORT_FIXTURE=<file>` reads a larger local run instead (the TS test says how).
//! The differences there are today are in [`like_the_web`] and [`KNOWN`]; anything else fails.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::print_stderr,
    clippy::disallowed_methods,
    reason = "a test: a panic fails it, it says what it left out, and reads a larger run from a file"
)]

use std::collections::BTreeMap;

use ensydo_core::features::import::file::FileError;
use ensydo_core::features::import::google::parse_google_tasks;
use ensydo_core::features::import::ics::parse_vtodo;
use ensydo_core::features::import::pasted::parse_pasted;
use ensydo_core::features::import::ticktick::parse_ticktick;
use ensydo_core::features::import::{ImportList, ImportTask, TaskKind};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::quickadd::{self, Due, Reading};
use serde_json::{Map, Value, json};

fn due(d: &Due) -> Value {
    json!({ "date": d.date, "time": d.time })
}

/// A task's fields that say something, as the TS test writes its own.
fn task(t: &ImportTask) -> Value {
    let mut out = Map::new();
    out.insert("key".into(), json!(t.key));
    out.insert("title".into(), json!(t.title));
    out.insert("order".into(), json!(t.order));
    let mut set = |name: &str, value: Option<Value>| {
        if let Some(value) = value {
            out.insert(name.into(), value);
        }
    };
    let text = |s: &str| (!s.is_empty()).then(|| json!(s));
    set("parentKey", t.parent_key.as_deref().and_then(text));
    set("body", text(&t.body));
    set("kind", (t.kind == TaskKind::Note).then(|| json!("note")));
    set("completedAt", t.completed_at.as_deref().and_then(text));
    set("cancelled", t.cancelled.then(|| json!(true)));
    set("start", t.start.as_ref().map(due));
    set(
        "reminders",
        (!t.reminders.is_empty()).then(|| json!(t.reminders)),
    );
    set("repeat", t.repeat.clone());
    set("priority", (t.priority != 0).then(|| json!(t.priority)));
    set("tags", (!t.tags.is_empty()).then(|| json!(t.tags)));
    set("section", t.section.as_deref().and_then(text));
    set("deadline", t.deadline.as_ref().map(due));
    set(
        "deadlineReminders",
        (!t.deadline_reminders.is_empty()).then(|| json!(t.deadline_reminders)),
    );
    set("evening", t.evening.then(|| json!(true)));
    set(
        "checklist",
        t.checklist.as_ref().map(|c| {
            c.iter()
                .map(|l| json!({ "text": l.text, "done": l.done }))
                .collect()
        }),
    );
    set("pinnedAt", t.pinned_at.as_deref().and_then(text));
    Value::Object(out)
}

fn lists(l: &[ImportList]) -> Value {
    l.iter()
        .map(|l| {
            json!({
                "name": l.name,
                "folder": l.folder,
                "archived": l.archived,
                "sections": l.sections,
                "tasks": l.tasks.iter().map(task).collect::<Vec<_>>(),
            })
        })
        .collect()
}

/// What the phone reads in a case's file.
fn read(format: &str, case: &Value, now: f64, tz: &Tz) -> Value {
    let input = case["input"].as_str().unwrap();
    let result: Result<Value, FileError> = match format {
        "ticktick" => parse_ticktick(input, now, tz).map(|l| json!({ "lists": lists(&l) })),
        "google" => parse_google_tasks(input, now, tz).map(|l| json!({ "lists": lists(&l) })),
        "ics" => parse_vtodo(input, case["name"].as_str().unwrap(), now, tz)
            .map(|l| json!({ "lists": lists(&[l]) })),
        "pasted" => {
            let reading = Reading {
                day_first: case["dayFirst"].as_bool(),
                ..Reading::language(case["language"].as_str().unwrap())
            };
            let zone = quickadd::Zone::new(tz.clone());
            let p = parse_pasted(input, now, &zone, &reading);
            Ok(json!({ "lists": lists(std::slice::from_ref(&p.list)), "title": p.title }))
        }
        _ => panic!("{format}"),
    };
    result.unwrap_or_else(|e| json!({ "error": e.to_string() }))
}

/// Every path at which two values differ, with both sides there.
fn differ(path: &str, web: &Value, phone: &Value, out: &mut Vec<Difference>) {
    let mut one = |p: String, a: Option<&Value>, b: Option<&Value>| match (a, b) {
        (Some(a), Some(b)) => differ(&p, a, b, out),
        _ => out.push(Difference::new(p, a, b)),
    };
    match (web, phone) {
        (Value::Object(a), Value::Object(b)) => {
            for k in a.keys().chain(b.keys().filter(|k| !a.contains_key(*k))) {
                one(format!("{path}.{k}"), a.get(k), b.get(k));
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            for i in 0..a.len().max(b.len()) {
                one(format!("{path}[{i}]"), a.get(i), b.get(i));
            }
        }
        _ if web != phone => out.push(Difference::new(path.to_owned(), Some(web), Some(phone))),
        _ => {}
    }
}

struct Difference {
    path: String,
    web: String,
    phone: String,
}

impl Difference {
    fn new(path: String, web: Option<&Value>, phone: Option<&Value>) -> Self {
        let at = |v: Option<&Value>| v.map_or_else(|| "(none)".to_owned(), Value::to_string);
        Self {
            path,
            web: at(web),
            phone: at(phone),
        }
    }

    /// Whether it's in a field a date or a time zone decides.
    fn of_a_date(&self) -> bool {
        [
            ".start",
            ".deadline",
            ".completedAt",
            ".pinnedAt",
            "eminders",
        ]
        .iter()
        .any(|field| self.path.contains(field))
    }
}

/// The known differences the phone's side of a case can be made to agree on: it reads the file
/// rewritten so that it means to it what it means to the web. What's left must still be equal.
fn like_the_web(format: &str, input: &str) -> (String, Vec<&'static str>) {
    let mut text = input.to_owned();
    let mut why = Vec::new();
    let mut rewrite = |from: &str, to: &str, reason: &'static str| {
        if text.contains(from) {
            text = text.replace(from, to);
            why.push(reason);
        }
    };
    // U+0085 is white space to Rust's `char::is_whitespace` and not to JavaScript's `trim` and
    // `\s`. A private-use character is white space to neither.
    rewrite(
        "\u{85}",
        STAND_IN,
        "U+0085: the phone trims it, the web doesn't",
    );
    if format == "ics" {
        // Folding means nothing (RFC 5545 3.1), and would hide the values below.
        for fold in ["\r\n ", "\r\n\t", "\n ", "\n\t"] {
            text = text.replace(fold, "");
        }
        let mut rewrite = |from: &str, to: &str, reason: &'static str| {
            if text.contains(from) {
                text = text.replace(from, to);
                why.push(reason);
            }
        };
        rewrite(
            ";VALUE=DATE:20260230",
            ";VALUE=DATE:20260302",
            "ics date 20260230: the web rolls it over, the phone keeps a date that doesn't exist",
        );
        rewrite(
            ";VALUE=DATE:20261301",
            ";VALUE=DATE:20270101",
            "ics date 20261301: the web rolls it over, the phone keeps a date that doesn't exist",
        );
        rewrite(
            "X-APPLE-SORT-ORDER:0x10",
            "X-APPLE-SORT-ORDER:16",
            "0x10 as a number: the web reads 16, the phone no number",
        );
    }
    (text, why)
}

const STAND_IN: &str = "\u{e085}";

/// A difference there is today that no rewriting removes: the format it's in, whether a
/// difference is it, and why.
struct Known {
    format: &'static str,
    is: fn(input: &str, difference: &Difference) -> bool,
    why: &'static str,
}

/// Whether a CSV file has a cell that is exactly `value`.
fn has_cell(input: &str, value: &str) -> bool {
    input.match_indices(value).any(|(at, _)| {
        let edge = |c: Option<char>| c.is_none_or(|c| matches!(c, ',' | '"' | '\r' | '\n'));
        edge(input.get(..at).and_then(|s| s.chars().next_back()))
            && edge(input.get(at + value.len()..).and_then(|s| s.chars().next()))
    })
}

/// Whether there's a CR that no LF follows.
fn lone_cr(input: &str) -> bool {
    input
        .match_indices('\r')
        .any(|(at, _)| !input.get(at + 1..).is_some_and(|s| s.starts_with('\n')))
}

/// An iCalendar file with its folded lines put together, however they end.
fn unfolded(input: &str) -> String {
    ["\r\n ", "\r\n\t", "\n ", "\n\t", "\r ", "\r\t"]
        .iter()
        .fold(input.to_owned(), |text, fold| text.replace(fold, ""))
}

/// Dates that JavaScript's `Date` and jiff's strict parser don't both read, or read differently.
const TICKTICK_DATES: &[&str] = &[
    "2026-10-20",
    "2026-02-30",
    "2026-02-30T10:00:00+0000",
    "2026-10-20T24:00:00+0000",
    "2026-10-20T07:30:60+0000",
    "0000-01-01T00:00:00+0000",
    "9999-12-31T23:59:59+0000",
    "20261020T073000Z",
    "March 1, 2026",
];
const GOOGLE_DATES: &[&str] = &[
    "2026-10-29T10:00:00+0530",
    "2026-10-29T24:00:00Z",
    "2026-10-29T10:00:60Z",
    "2026-02-30",
    "2026-02-30T00:00:00.000Z",
];

const KNOWN: &[Known] = &[
    Known {
        format: "ticktick",
        is: |input, d| {
            (d.path.ends_with(".body") || d.path.contains(".checklist")) && lone_cr(input)
        },
        why: "a CR alone inside Content: the web's line keeps it and isn't a checklist item",
    },
    Known {
        format: "ics",
        is: |input, d| d.path.ends_with(".body") && lone_cr(input),
        why: "a CR alone inside a value: the phone ends the line there and loses the rest",
    },
    Known {
        format: "ics",
        is: |input, d| {
            (d.path == ".lists" || d.path == ".error") && unfolded(input).contains("UNTIL=soon")
        },
        why: "an UNTIL that's no date: the web refuses the whole file",
    },
    Known {
        format: "ticktick",
        is: |input, d| {
            d.path.ends_with(".repeat.interval")
                && ["=0x", "=0o", "=0b"]
                    .iter()
                    .any(|p| input.to_lowercase().contains(&format!("interval{p}")))
        },
        why: "INTERVAL=0x10: the web reads 16, the phone 1",
    },
    Known {
        format: "ticktick",
        is: |input, d| {
            d.path.ends_with(".order") && (has_cell(input, "0x10") || has_cell(input, "0b1"))
        },
        why: "Order 0x10 or 0b1: a number to the web, none to the phone",
    },
    Known {
        format: "ticktick",
        is: |input, d| {
            d.web.contains("crash: RangeError")
                || (d.path == ".lists"
                    && d.web == "(none)"
                    && ["8640000000000001", "999999999999999999999"]
                        .iter()
                        .any(|v| has_cell(input, v)))
        },
        why: "a pin time past what a JS Date holds: the web refuses the whole file",
    },
    Known {
        format: "ticktick",
        // A repeat rule hangs on a date: without one it's not read.
        is: |input, d| {
            (d.of_a_date() || d.path.ends_with(".repeat"))
                && TICKTICK_DATES.iter().any(|v| has_cell(input, v))
        },
        why: "a date only one of JS Date and jiff reads, or each reads differently",
    },
    Known {
        format: "ticktick",
        is: |input, d| d.of_a_date() && has_cell(input, "+05:00"),
        why: "Timezone +05:00: the web applies the offset, the phone its own zone",
    },
    Known {
        format: "google",
        is: |input, d| {
            d.of_a_date()
                && GOOGLE_DATES
                    .iter()
                    .any(|v| input.contains(&format!("\"{v}\"")))
        },
        why: "a date only one of the two reads, or each reads differently",
    },
    Known {
        format: "google",
        is: |input, d| {
            (d.path == ".lists" || d.path == ".error")
                && ["\\ud800", "1e400", "[[[[[[[[[["]
                    .iter()
                    .any(|v| input.contains(v))
        },
        why: "a lone surrogate, 1e400 or deep nesting: serde_json refuses the whole file",
    },
    Known {
        format: "ics",
        is: |input, d| (d.path == ".lists" || d.path == ".error") && lone_cr(input),
        why: "lines ending in CR alone: the phone reads them, the web doesn't",
    },
    Known {
        format: "ics",
        is: |input, d| d.phone.contains("NaN-NaN-NaN") && input.contains("99991231T235959Z"),
        why: "a UTC time on 9999-12-31: year 10000 on the web, NaN-NaN-NaN on the phone",
    },
    Known {
        format: "ics",
        is: |_, d| d.web.replace("FREQ=null", "FREQ=undefined") == d.phone,
        why: "a rule without FREQ is kept as FREQ=null on the web, FREQ=undefined on the phone",
    },
];

#[test]
fn the_importers_read_what_the_webs_do() {
    let text = std::env::var("IMPORT_FIXTURE").map_or_else(
        |_| include_str!("../fixtures/importers.fixture.json").to_owned(),
        |file| std::fs::read_to_string(file).unwrap(),
    );
    let data: Value = serde_json::from_str(&text).unwrap();
    let now = data["now"].as_f64().unwrap();
    let tz = Tz::get(data["zone"].as_str().unwrap()).unwrap();
    let mut failures: Vec<String> = Vec::new();
    let mut failed = 0;
    for format in ["ticktick", "google", "ics", "pasted"] {
        let cases = data[format].as_array().unwrap();
        assert!(!cases.is_empty(), "{format}: no cases");
        let mut left: BTreeMap<&str, usize> = BTreeMap::new();
        let mut different = 0;
        for (i, case) in cases.iter().enumerate() {
            let web = &case["output"];
            let input = case["input"].as_str().unwrap();
            let mut differences = Vec::new();
            differ("", web, &read(format, case, now, &tz), &mut differences);
            if differences.is_empty() {
                continue;
            }
            let (rewritten, rewrites) = like_the_web(format, input);
            let mut again = case.clone();
            again["input"] = json!(rewritten);
            let phone = read(format, &again, now, &tz).to_string();
            let phone: Value = serde_json::from_str(&phone.replace(STAND_IN, "\u{85}")).unwrap();
            differences.clear();
            differ("", web, &phone, &mut differences);
            for why in rewrites {
                *left.entry(why).or_default() += 1;
            }
            let unknown = differences.iter().find(|d| {
                let known = KNOWN
                    .iter()
                    .find(|k| k.format == format && (k.is)(input, d));
                if let Some(k) = known {
                    *left.entry(k.why).or_default() += 1;
                }
                known.is_none()
            });
            let Some(d) = unknown else {
                continue;
            };
            different += 1;
            failures.push(format!(
                "{format} case {i} at {}\n  input: {}\n  web:   {}\n  phone: {}",
                d.path, case["input"], d.web, d.phone
            ));
        }
        failed += different;
        eprintln!(
            "{format}: {} cases, {different} differ, known: {left:?}",
            cases.len()
        );
    }
    let shown = std::env::var("IMPORT_SHOW")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(10);
    failures.truncate(shown);
    assert!(
        failed == 0,
        "{failed} cases read differently:\n{}",
        failures.join("\n")
    );
}
