//! merge.rs and js.rs against what merge.ts and canonical.ts computed (`fixtures/merge.fixture.json`,
//! written by `packages/kernel/test/rust-merge-fixtures.test.ts`): every result as `JSON.stringify`
//! writes it, key order included.
#![cfg(test)]

use ensydo_kernel::js::{canonical_json, stringify};
use ensydo_kernel::merge::{self, Obj};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/merge.fixture.json")).unwrap()
}

fn obj(v: &Value) -> &Obj {
    v.as_object().unwrap()
}

fn cases<'f>(f: &'f Value, name: &str) -> &'f Vec<Value> {
    f[name].as_array().unwrap()
}

/// A result as TS wrote it: the value, or `{ error }` for what TS threw.
fn same(got: Result<Obj, merge::MergeError>, want: &Value, what: &str) {
    match got {
        Ok(got) => assert_eq!(stringify(&Value::Object(got)), stringify(want), "{what}"),
        Err(e) => assert!(want.get("error").is_some(), "{what}: Rust failed with {e}"),
    }
}

#[test]
fn writes_json_as_js() {
    let f = fixtures();
    for c in cases(&f, "canonical") {
        assert_eq!(stringify(&c["v"]), c["json"].as_str().unwrap());
        assert_eq!(canonical_json(&c["v"]), c["canonical"].as_str().unwrap());
    }
}

#[test]
fn merges_text_as_ts() {
    let f = fixtures();
    for c in cases(&f, "mergeText") {
        let s = |k: &str| c[k].as_str().unwrap();
        assert_eq!(
            merge::merge_text(s("older"), s("base"), s("newer")),
            s("out"),
            "{c}"
        );
    }
}

#[test]
fn normalizes_as_ts() {
    let f = fixtures();
    for c in cases(&f, "normalize") {
        let p = obj(&c["p"]);
        if let Some(out) = c.get("out") {
            same(merge::normalize(p), out, &c.to_string());
        } else {
            assert_eq!(merge::max_t(p).unwrap(), c["maxT"].as_str().unwrap());
            same(merge::merge_base(p), &c["mergeBase"], &c.to_string());
        }
    }
}

#[test]
fn merges_payloads_as_ts() {
    let f = fixtures();
    for c in cases(&f, "merge") {
        let base = c.get("base").map(obj);
        let got = merge::merge_payloads(obj(&c["a"]), obj(&c["b"]), base);
        same(got, &c["out"], &c.to_string());
    }
}

#[test]
fn sets_fields_as_ts() {
    let f = fixtures();
    for c in cases(&f, "setFields") {
        let changes: Vec<(String, Option<Value>)> = c["changes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|ch| (ch[0].as_str().unwrap().to_owned(), ch.get(1).cloned()))
            .collect();
        let mut count = 0;
        let mut next = |previous: &str| {
            let t = format!("{previous}|{count}");
            count += 1;
            t
        };
        let got = merge::set_fields(obj(&c["p"]), &changes, &mut next);
        same(got, &c["out"], &c.to_string());
    }
}

#[test]
fn keeps_moved_on_as_ts() {
    let f = fixtures();
    for c in cases(&f, "keepMovedOn") {
        let mut count = 0;
        let clock = || {
            move |previous: &str| {
                let t = format!("{previous}|c{count}");
                count += 1;
                t
            }
        };
        let got =
            merge::keep_moved_on(obj(&c["merged"]).clone(), obj(&c["a"]), obj(&c["b"]), clock);
        same(got, &c["out"], &c.to_string());
    }
}

#[test]
fn refuses_what_ts_throws_on() {
    let item: Value = serde_json::json!({"type": "item", "t": "1", "fields": {}});
    let list: Value = serde_json::json!({"type": "list", "t": "1", "fields": {}});
    assert_eq!(
        merge::merge_payloads(obj(&item), obj(&list), None),
        Err(merge::MergeError::DifferentTypes)
    );
    let odd: Value = serde_json::json!({"type": "nope", "t": "1", "fields": {}});
    assert!(merge::normalize(obj(&odd)).is_err());
}

fn parse(json: &str) -> Obj {
    serde_json::from_str(json).unwrap()
}

/// A field named `__proto__` (schema.ts keeps it as an own key) meets JS's prototype setter in
/// merge.ts. The expected values are what merge.ts returned for these inputs.
#[test]
fn proto_fields_as_ts() {
    let a = parse(
        r#"{"type":"contact","t":"2","fields":{"publicKey":"pk1","__proto__":"x"},"ts":{"__proto__":"1"}}"#,
    );
    let b = parse(r#"{"type":"contact","t":"3","fields":{"publicKey":"pk2"}}"#);
    same(
        merge::merge_payloads(&a, &b, None),
        &serde_json::from_str(
            r#"{"type":"contact","t":"3","fields":{"publicKey":"pk2","__proto__":"x"}}"#,
        )
        .unwrap(),
        "verifiedWithKey drops __proto__'s time",
    );
    let item = parse(r#"{"type":"item","t":"1","fields":{"title":"a"}}"#);
    let set = merge::set_fields(
        &item,
        &[("__proto__".to_owned(), Some(serde_json::json!({})))],
        &mut |_| "2".to_owned(),
    );
    same(
        set,
        &Value::Object(item.clone()),
        "{} equals a missing __proto__",
    );
}

/// Times compare by UTF-16 code units, as JS strings do: "\u{ffff}" sorts after "\u{10000}".
#[test]
fn text_times_compare_as_utf16() {
    let base = parse(r#"{"type":"item","t":"0","fields":{"title":"t","body":"base"}}"#);
    let a = parse(
        "{\"type\":\"item\",\"t\":\"\u{ffff}\",\"fields\":{\"title\":\"t\",\"body\":\"base\"}}",
    );
    let b = parse(
        "{\"type\":\"item\",\"t\":\"\u{10000}\",\"fields\":{\"title\":\"t\",\"body\":\"new\"}}",
    );
    // The last write wins without a base; with one, what was written holds, with the later time.
    let merged = merge::merge_payloads(&a, &b, None).unwrap();
    assert_eq!(merged["fields"]["body"], "base");
    let merged = merge::merge_payloads(&a, &b, Some(&base)).unwrap();
    assert_eq!(merged["fields"]["body"], "new");
    assert_eq!(merged["t"], "\u{ffff}");
}
