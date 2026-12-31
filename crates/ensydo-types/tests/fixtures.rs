//! The fixtures TS writes (`packages/kernel/test/rust-fixtures.test.ts`) parse and come back byte
//! for byte. A file's name says its type: `<type>.<case>.<json|msgpack>`.

use std::path::PathBuf;

use ensydo_types::keys::{LoginParams, PutKeys};
use ensydo_types::payload::{PAYLOAD_TYPES, Payload, parse_payload};
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullRequest, PullResponse, PushRequest, PushResponse,
};
use ensydo_types::wire::{decode_wire, encode_wire};
use serde::Serialize;
use serde::de::DeserializeOwned;

type Error = Box<dyn std::error::Error>;

fn json<T: DeserializeOwned + Serialize>(bytes: &[u8]) -> Result<Vec<u8>, Error> {
    Ok(serde_json::to_vec(&serde_json::from_slice::<T>(bytes)?)?)
}

fn msgpack<T: DeserializeOwned + Serialize>(bytes: &[u8]) -> Result<Vec<u8>, Error> {
    Ok(encode_wire(&decode_wire::<T>(bytes)?)?)
}

/// The time now, in ms, as `Date.now()`: the fixtures' timestamps are from when they were made.
#[expect(clippy::disallowed_methods, reason = "a test reads the clock itself")]
fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Parses a fixture as its type and writes it again.
fn round_trip(name: &str, bytes: &[u8]) -> Result<Vec<u8>, Error> {
    let kind = name.split('.').next().unwrap_or_default();
    match kind {
        "payload" => Ok(serde_json::to_vec(&parse_payload(
            std::str::from_utf8(bytes)?,
            now(),
        )?)?),
        "PutKeys" => json::<PutKeys>(bytes),
        "LoginParams" => json::<LoginParams>(bytes),
        "PullRequest" => msgpack::<PullRequest>(bytes),
        "PullResponse" => msgpack::<PullResponse>(bytes),
        "PushRequest" => msgpack::<PushRequest>(bytes),
        "PushResponse" => msgpack::<PushResponse>(bytes),
        "ForgetRequest" => msgpack::<ForgetRequest>(bytes),
        "ForgetResponse" => msgpack::<ForgetResponse>(bytes),
        _ => Err(format!("no type for fixture {name}: add it to round_trip").into()),
    }
}

#[expect(clippy::disallowed_methods, reason = "a test reads its fixture files")]
fn read_fixtures() -> std::io::Result<Vec<(String, Vec<u8>)>> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    let mut out = Vec::new();
    for kind in ["json", "msgpack"] {
        for entry in std::fs::read_dir(dir.join(kind))? {
            let path = entry?.path();
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            out.push((name, std::fs::read(&path)?));
        }
    }
    out.sort();
    Ok(out)
}

fn shown(name: &str, bytes: &[u8]) -> String {
    if name.ends_with(".json") {
        String::from_utf8_lossy(bytes).into_owned()
    } else {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}

#[test]
fn every_fixture_comes_back_byte_for_byte() {
    let all = read_fixtures().unwrap();
    assert!(
        all.len() > 60,
        "the fixtures are missing: run the TS test with UPDATE_RUST_FIXTURES=1"
    );
    let mut wrong = Vec::new();
    for (name, bytes) in &all {
        match round_trip(name, bytes) {
            Ok(out) if out == *bytes => {}
            Ok(out) => wrong.push(format!(
                "{name}\n  TS:   {}\n  Rust: {}",
                shown(name, bytes),
                shown(name, &out)
            )),
            Err(e) => wrong.push(format!("{name}: {e}")),
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn every_payload_type_has_a_fixture() {
    let all = read_fixtures().unwrap();
    let missing: Vec<_> = PAYLOAD_TYPES
        .iter()
        .filter(|t| {
            !all.iter().any(|(name, bytes)| {
                name.starts_with("payload.")
                    && serde_json::from_slice::<serde_json::Value>(bytes).unwrap()["type"] == **t
            })
        })
        .collect();
    assert!(
        missing.is_empty(),
        "payload types without a fixture: {missing:?}"
    );
}

/// The check above can fail: a payload whose keys came in another order is written in the
/// schema's order, unknown keys last.
#[test]
fn key_order_counts() {
    let swapped = r#"{"type":"list","schema":4,"t":"0mfxb1ib5000dev1","fields":{"later":1,"order":"a","name":"n"}}"#;
    let out = serde_json::to_string(&parse_payload(swapped, now()).unwrap()).unwrap();
    assert_eq!(
        out,
        r#"{"type":"list","schema":4,"t":"0mfxb1ib5000dev1","fields":{"name":"n","order":"a","later":1}}"#
    );
}

/// The times in `broughtAt` count for a record's newest one, so one that isn't a time makes only
/// that record unreadable, instead of stopping every sync that merges it.
#[test]
fn the_times_values_were_brought_over_at_are_checked() {
    for (kind, name) in [
        ("item", r#""title":"a","order":"a0""#),
        (
            "habit",
            r#""name":"a","goal":{"per":"day","count":1},"order":"a0","startDate":"2026-01-01""#,
        ),
    ] {
        let of = |t: &str| {
            let text = format!(
                r#"{{"type":"{kind}","schema":4,"t":"0mfxb1ib5000dev1","fields":{{{name},"broughtAt":{{"title":{{"t":"{t}","fields":{{"at":"0mfxb1ib4000dev2"}}}}}}}}}}"#
            );
            parse_payload(&text, now()).map(|p| serde_json::to_string(&p).unwrap() == text)
        };
        assert!(of("0mfxb1ib5000dev1").unwrap());
        assert!(of("zzz").is_err());
        // Well formed, but far in the future.
        assert!(of("zzzzzzzzz000a").is_err());
    }
}

#[test]
fn payload_enum_reads_what_parse_payload_reads() {
    for (name, bytes) in read_fixtures().unwrap() {
        if name.starts_with("payload.") {
            let typed: Payload = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(serde_json::to_vec(&typed).unwrap(), bytes, "{name}");
        }
    }
}

/// Every field of a task (`ItemFields`).
const ITEM: &[&str] = &[
    "kind",
    "title",
    "body",
    "completedAt",
    "order",
    "deletedAt",
    "start",
    "due",
    "reminders",
    "snoozedUntil",
    "repeat",
    "repeatEnd",
    "priority",
    "section",
    "parent",
    "tags",
    "checklistMode",
    "checklist",
    "pinnedAt",
    "assignee",
    "deadline",
    "deadlineReminders",
    "someday",
    "duration",
    "evening",
    "attachments",
    "createdBy",
    "assignedBy",
    "completedBy",
    "cancelled",
    "occurrence",
    "formerIds",
    "broughtAt",
];
/// Every field of a list (`ListFields`).
const LIST: &[&str] = &[
    "name",
    "inbox",
    "order",
    "deletedAt",
    "color",
    "tint",
    "icon",
    "layout",
    "archivedAt",
    "parent",
    "kind",
    "view",
    "description",
    "idKey",
    "forRoutine",
];

/// `empty_value` for every field of a task and a list, by the table TS is tested with too
/// (`packages/kernel/test/empty-values.test.ts`).
#[test]
fn empty_values_are_the_tables() {
    use ensydo_types::payload::{empty_value, parse_payload};
    use serde_json::{Map, Value, json};
    const NOW: i64 = 1_797_418_800_000;
    let table: Value = serde_json::from_str(include_str!("../fixtures/empty-values.json")).unwrap();
    let payload = |kind: &str, name: &str, v: &Value| {
        let mut fields = match kind {
            "item" => json!({ "title": "x", "order": "a0" }),
            _ => json!({ "name": "x", "order": "a0" }),
        };
        fields[name] = v.clone();
        json!({ "type": kind, "schema": 4, "t": "0mfxb1ib5000dev1", "fields": fields }).to_string()
    };
    for (kind, fields) in [("item", ITEM), ("list", LIST)] {
        let of_kind: &Map<String, Value> = table[kind].as_object().unwrap();
        assert!(
            of_kind.keys().all(|k| fields.contains(&k.as_str())),
            "{kind}"
        );
        for &name in fields {
            let empty = empty_value(kind, name);
            assert_eq!(empty.as_ref(), of_kind.get(name), "{kind}.{name}");
            let read = parse_payload(&payload(kind, name, &Value::Null), NOW);
            if let Some(empty) = empty {
                // Read as the empty value.
                let same = parse_payload(&payload(kind, name, &empty), NOW).unwrap();
                assert_eq!(read.unwrap(), same, "{kind}.{name}");
            }
        }
    }
    for name in [
        "title",
        "order",
        "checklist",
        "attachments",
        "occurrence",
        "formerIds",
    ] {
        let read = parse_payload(&payload("item", name, &Value::Null), NOW);
        assert!(read.is_err(), "{name}");
    }
    // What a template holds of a list and its tasks too.
    let template = |tags: Value, description: Value| {
        json!({ "type": "template", "schema": 4, "t": "0mfxb1ib5000dev1", "fields": {
            "name": "x", "order": "a0",
            "content": { "base": "x", "sections": [], "description": description, "tasks": [{ "id": "1", "fields": {
                "title": "x", "order": "a0", "tags": tags, "start": null } }] } } })
        .to_string()
    };
    assert_eq!(
        parse_payload(&template(Value::Null, Value::Null), NOW).unwrap(),
        parse_payload(&template(json!([]), json!("")), NOW).unwrap()
    );
}
