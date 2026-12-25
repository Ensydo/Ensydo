//! A text or set two devices wrote alike, while a third wrote something else (`next_base`).
#![expect(clippy::unwrap_used, reason = "tests")]

use ensydo_kernel::merge::{Obj, merge_base, merge_payloads, next_base, time_of};
use serde_json::{Value, json};

fn obj(v: &Value) -> Obj {
    v.as_object().unwrap().clone()
}

/// A task with a title of time 1 and a text.
fn task(body: &str, t: &str) -> Obj {
    obj(&json!({
        "type": "item", "schema": 4, "t": "1", "ts": { "body": t },
        "fields": { "title": "x", "body": body },
    }))
}

fn settings(hidden: &Value, t: &str) -> Obj {
    obj(&json!({
        "type": "settings", "schema": 4, "t": t, "fields": { "calendarHidden": hidden },
    }))
}

/// What a device has after the server's version came in: its own, and its base.
fn receive((here, base): &(Obj, Obj), server: &Obj) -> (Obj, Obj) {
    let merged = merge_payloads(here, server, Some(base)).unwrap();
    let next = next_base(server, here, &merged, Some(base)).unwrap();
    (merged, next)
}

fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.get(name)
}

#[test]
fn a_text_written_alike_keeps_its_base_until_it_is_sent() {
    let was = (task("milk", "4"), merge_base(&task("", "1")).unwrap());
    let now = receive(&was, &task("milk", "2"));
    assert_eq!(time_of(&now.0, "body"), "4");
    assert_eq!(field(&now.1, "body"), Some(&json!("")));
    // What a third device wrote in between comes in.
    let (here, base) = receive(&now, &task("milk\nbread", "3"));
    let body = field(&here, "body").unwrap().as_str().unwrap();
    assert!(body.contains("bread") && body.contains("milk"), "{body}");
    assert_eq!(field(&base, "body"), Some(&json!("milk\nbread")));
}

#[test]
fn a_set_written_alike_keeps_its_base_until_it_is_sent() {
    let base = merge_base(&settings(&json!([]), "1")).unwrap();
    let now = receive(
        &(settings(&json!(["a"]), "4"), base),
        &settings(&json!(["a"]), "2"),
    );
    assert_eq!(field(&now.1, "calendarHidden"), Some(&json!([])));
    let (here, _) = receive(&now, &settings(&json!(["a", "c"]), "3"));
    assert_eq!(field(&here, "calendarHidden"), Some(&json!(["a", "c"])));
}

/// The server's own time won, so there's nothing left to send of the field: its base moves on. So
/// it does with another text; and only that field's stays.
#[test]
fn any_other_base_moves_on() {
    let was = (task("milk", "3"), merge_base(&task("", "1")).unwrap());
    for server in [task("milk", "3"), task("milk", "4"), task("bread", "2")] {
        assert_eq!(receive(&was, &server).1, merge_base(&server).unwrap());
    }
    let mut server = task("milk", "2");
    server.insert("t".to_owned(), json!("5"));
    let (_, base) = receive(&was, &server);
    assert_eq!(base.get("t"), Some(&json!("5")));
    // A base from before sets has none: unknown, not kept.
    let old = obj(&json!({ "type": "settings", "schema": 4, "t": "1", "fields": {} }));
    let server = settings(&json!(["a"]), "2");
    let (_, base) = receive(&(settings(&json!(["a"]), "4"), old), &server);
    assert_eq!(base, merge_base(&server).unwrap());
}

/// A server gains nothing by bringing back a version with the same text: every version after it,
/// old or new, merges as if that one had never come.
#[test]
fn a_version_written_alike_changes_no_later_merge() {
    let texts = ["", "a", "b", "a\nb", "b\na", "a\nc"];
    let times = ["1", "2", "3", "5", "7"];
    for base in texts {
        for here in texts {
            let was = (task(here, "4"), merge_base(&task(base, "1")).unwrap());
            for early in ["1", "2", "3"] {
                let now = receive(&was, &task(here, early));
                for next in texts {
                    for t in times {
                        let (with, without) =
                            (receive(&now, &task(next, t)), receive(&was, &task(next, t)));
                        assert_eq!(with, without, "{base:?} {here:?} {early} {next:?} {t}");
                    }
                }
            }
        }
    }
}
