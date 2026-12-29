//! Settings that are sets of values (`Strategy::Set`): what two devices hid at once (kSGRERfk).
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_kernel::merge::{Obj, merge_base, merge_payloads, merge_restored, merge_set};
use serde_json::{Value, json};

fn settings(hidden: &Value, time: &str) -> Obj {
    let v = json!({
        "type": "settings", "schema": 4, "t": time,
        "fields": { "calendarHidden": hidden },
    });
    v.as_object().unwrap().clone()
}

fn hidden(p: &Obj) -> &Value {
    &p["fields"]["calendarHidden"]
}

/// Both ways round, as the two devices may merge either.
fn merged(a: &Obj, b: &Obj, base: &Obj) -> Value {
    let base = merge_base(base).unwrap();
    let one = merge_payloads(a, b, Some(&base)).unwrap();
    let other = merge_payloads(b, a, Some(&base)).unwrap();
    assert_eq!(one, other);
    hidden(&one).clone()
}

#[test]
fn what_each_device_hid_or_showed_holds() {
    let base = settings(&json!(["a", "b"]), "1");
    let phone = settings(&json!(["a", "b", "habit:x"]), "2");
    let web = settings(&json!(["b", "list:y"]), "3");
    assert_eq!(
        merged(&phone, &web, &base),
        json!(["b", "list:y", "habit:x"])
    );
}

#[test]
fn the_first_hides_on_two_devices_both_hold() {
    let base = json!({ "type": "settings", "schema": 4, "t": "1", "fields": {} });
    let (phone, web) = (settings(&json!(["x"]), "2"), settings(&json!(["y"]), "3"));
    let base = base.as_object().unwrap();
    assert_eq!(merged(&phone, &web, base), json!(["y", "x"]));
}

#[test]
fn the_result_holds_on_the_device_that_pushed_first() {
    let base = settings(&json!([]), "1");
    let (phone, web) = (settings(&json!(["x"]), "2"), settings(&json!(["y"]), "3"));
    let synced = merge_base(&base).unwrap();
    let both = merge_payloads(&phone, &web, Some(&synced)).unwrap();
    // The web's own version is its base by now, and the result carries its time.
    assert_eq!(merged(&web, &both, &web), json!(["y", "x"]));
    assert_eq!(merged(&phone, &both, &phone), json!(["y", "x"]));
}

#[test]
fn an_old_version_brought_back_undoes_nothing() {
    let now = settings(&json!(["x"]), "5");
    let old = settings(&json!([]), "2");
    assert_eq!(merged(&now, &old, &now), json!(["x"]));
}

/// The phone hid a calendar and showed it again, after the web hid another: the phone changed
/// nothing, so the web's holds, also on a third device that has the phone's version (AfgZ1ESQ).
#[test]
fn a_change_taken_back_undoes_nothing_of_the_others() {
    let base = settings(&json!(["a"]), "1");
    let (web, phone) = (
        settings(&json!(["a", "b"]), "2"),
        settings(&json!(["a"]), "3"),
    );
    assert_eq!(merged(&web, &phone, &base), json!(["a", "b"]));
    let synced = merge_base(&base).unwrap();
    let both = merge_payloads(&web, &phone, Some(&synced)).unwrap();
    assert_eq!(merged(&phone, &both, &phone), json!(["a", "b"]));
    assert_eq!(merged(&web, &both, &web), json!(["a", "b"]));
}

/// The same for a description, whose time isn't the record's: something else in the task was
/// changed after it, in the base too.
#[test]
fn a_text_typed_and_taken_out_again_undoes_nothing_of_the_others() {
    let item = |body: &str, at: &str, t: &str| {
        let v = json!({
            "type": "item", "schema": 4, "t": t, "ts": { "body": at },
            "fields": { "title": "Shopping", "body": body },
        });
        v.as_object().unwrap().clone()
    };
    let body = |p: &Obj| p["fields"]["body"].clone();
    let base = item("milk", "1", "3");
    let (web, phone) = (item("milk\neggs", "2", "3"), item("milk", "4", "4"));
    let synced = merge_base(&base).unwrap();
    for (x, y) in [(&web, &phone), (&phone, &web)] {
        let both = merge_payloads(x, y, Some(&synced)).unwrap();
        assert_eq!(body(&both), json!("milk\neggs"));
        // Both devices then have the other's version as their base, or the merged one.
        for here in [&web, &phone] {
            let known = merge_base(here).unwrap();
            let next = merge_payloads(here, &both, Some(&known)).unwrap();
            assert_eq!(body(&next), json!("milk\neggs"));
        }
        // An old version the server brings back still undoes nothing.
        let known = merge_base(&both).unwrap();
        let next = merge_payloads(&both, &base, Some(&known)).unwrap();
        assert_eq!(body(&next), json!("milk\neggs"));
    }
}

#[test]
fn without_a_base_the_last_write_wins() {
    let (a, b) = (settings(&json!(["x"]), "2"), settings(&json!(["y"]), "3"));
    assert_eq!(
        hidden(&merge_payloads(&a, &b, None).unwrap()),
        &json!(["y"])
    );
}

/// A base kept by a version from before sets has none of them: it's unknown, not empty. Read as
/// empty, the first value taken out after the update came back.
#[test]
fn a_base_from_before_sets_is_no_base() {
    let old = json!({ "type": "settings", "schema": 4, "t": "1", "fields": {} });
    let (all, less) = (
        settings(&json!(["a", "b"]), "1"),
        settings(&json!(["b"]), "5"),
    );
    for (x, y) in [(&all, &less), (&less, &all)] {
        let one = merge_payloads(x, y, old.as_object()).unwrap();
        assert_eq!(hidden(&one), &json!(["b"]));
    }
}

#[test]
fn a_value_is_there_once() {
    let v = |s: &str| json!(s);
    assert_eq!(
        merge_set(&[v("x")], &[], &[v("x"), v("y"), v("y")]),
        [v("x"), v("y")]
    );
}

/// Two devices changed it at once and one of them merged both: a backup of the other one has only
/// its own change, of the same time (zrVb0iBW).
#[test]
fn a_restore_keeps_what_was_merged_since_the_backup() {
    let both = settings(&json!(["y", "x"]), "3");
    let backup = settings(&json!(["y"]), "3");
    for base in [Some(&both), Some(&backup), None] {
        for (here, from) in [(&both, &backup), (&backup, &both)] {
            let merged = merge_restored(here, from, base).unwrap();
            assert_eq!(hidden(&merged), &json!(["y", "x"]));
        }
    }
}

/// …and it was changed here again since: what the backup hadn't heard of stays, and what was taken
/// out since stays out.
#[test]
fn a_restore_keeps_what_was_merged_since_the_backup_and_changed_here() {
    let both = settings(&json!(["z", "x", "y"]), "3");
    let backup = settings(&json!(["z", "y"]), "3");
    let here = settings(&json!(["x", "y", "new"]), "4");
    let merged = merge_restored(&here, &backup, Some(&both)).unwrap();
    assert_eq!(hidden(&merged), &json!(["x", "y", "new"]));
}

#[test]
fn a_restore_keeps_the_lines_merged_since_the_backup() {
    let item = |body: &str, time: &str| {
        let v = json!({
            "type": "item", "schema": 4, "t": "1", "ts": { "body": time },
            "fields": { "title": "Shopping", "body": body },
        });
        v.as_object().unwrap().clone()
    };
    let body = |p: &Obj| p["fields"]["body"].clone();
    let both = item("milk\nbread\neggs", "3");
    let backup = item("milk\neggs", "3");
    let base = both["fields"].as_object().unwrap();
    for base in [Some(base), None] {
        for (here, from) in [(&both, &backup), (&backup, &both)] {
            let merged = merge_restored(here, from, base).unwrap();
            assert_eq!(body(&merged), json!("milk\nbread\neggs"));
        }
    }
    // Written since, or before: the newer one counts, as ever.
    let newer = item("milk", "4");
    let base = newer["fields"].as_object().unwrap();
    let merged = merge_restored(&newer, &backup, Some(base)).unwrap();
    assert_eq!(body(&merged), json!("milk"));
}
