//! Port of the TS core's `repo/shown.ts`: what a local edit will store, worked out on the
//! records a client has in memory, with the same pure steps the writes take (`changedBy`,
//! `splitEnd`, `normalize`). Tests: `shown.test.ts` on the shim.

use serde_json::Value;

use super::items::stored_values;
use super::write::changed_by;
use super::{Result, type_of};
use crate::merge::{MERGE_STRATEGIES, Obj, normalize};
use crate::sync::storage::LocalRecord;

/// `hasFields`: a payload of a record type with fields (one `MERGE_STRATEGIES` knows).
#[must_use]
pub fn has_fields(p: Option<&Obj>) -> bool {
    p.is_some_and(|p| MERGE_STRATEGIES.iter().any(|(t, _)| *t == type_of(p)))
}

/// `withShownFields`: `rec` with the field changes `given` set as the write sets them, by the
/// user `me`; `space_id`: it goes to that list. A record without fields (a key) stays as it is.
/// (TS also takes the changes as a function of the fields; the caller works those out first,
/// and only for a record [`has_fields`].)
///
/// # Errors
/// What `changedBy` and `normalize` fail with.
pub fn with_shown_fields(
    rec: &LocalRecord,
    given: &Obj,
    space_id: Option<&str>,
    me: &str,
) -> Result<LocalRecord> {
    let Some(p) = rec.payload.as_ref().filter(|p| has_fields(Some(p))) else {
        return Ok(rec.clone());
    };
    let asked = if type_of(p) == "item" {
        stored_values(given)
    } else {
        given.clone()
    };
    // Times for values changed in memory only: the stored record gets its own.
    let payload = normalize(&changed_by(me, p, &asked, &mut |previous| {
        previous.to_owned()
    })?)?;
    let mut out = rec.clone();
    if let Some(space) = space_id.filter(|s| !s.is_empty()) {
        space.clone_into(&mut out.space_id);
    }
    out.payload = Some(payload);
    Ok(out)
}

/// `newRecord`: a new record as `engine.write` stores it (not on the server yet).
///
/// # Errors
/// What `normalize` fails with.
pub fn new_record(id: &str, space_id: &str, key_id: &str, payload: &Obj) -> Result<LocalRecord> {
    Ok(LocalRecord {
        id: id.to_owned(),
        space_id: space_id.to_owned(),
        key_id: key_id.to_owned(),
        payload: Some(normalize(payload)?),
        seq: 0,
        dirty: true,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    })
}

/// `sameShown`: two versions of a record show the same: the same space and values, whatever
/// their times (`t`, `ts`).
#[must_use]
pub fn same_shown(a: Option<&LocalRecord>, b: Option<&LocalRecord>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => {
            a.id == b.id
                && a.space_id == b.space_id
                && match (&a.payload, &b.payload) {
                    (Some(x), Some(y)) => same_obj(x, y),
                    (None, None) => true,
                    _ => false,
                }
        }
        // `a === b`: two missing ones; never the same object otherwise.
        (None, None) => true,
        _ => false,
    }
}

/// `sameValues`: deep equality, leaving out times (`t`, `ts`).
fn same_values(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(v, w)| same_values(v, w))
        }
        (Value::Object(x), Value::Object(y)) => same_obj(x, y),
        _ => a == b,
    }
}

fn same_obj(x: &Obj, y: &Obj) -> bool {
    let keys = |o: &Obj| -> usize { o.keys().filter(|k| *k != "t" && *k != "ts").count() };
    keys(x) == keys(y)
        && x.iter()
            .filter(|(k, _)| *k != "t" && *k != "ts")
            .all(|(k, v)| y.get(k).is_some_and(|w| same_values(v, w)))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{new_record, same_shown, with_shown_fields};
    use crate::merge::Obj;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    fn item() -> Obj {
        obj(json!({
            "type": "item", "schema": 1, "t": "0000000000001", "ts": { "title": "0000000000001" },
            "fields": { "title": "A", "order": "a0" },
        }))
    }

    #[test]
    fn shows_changes_with_the_times_they_had() {
        let rec = new_record("i", "s", "s:1", &item()).unwrap();
        let shown =
            with_shown_fields(&rec, &obj(json!({ "title": "B" })), Some("s2"), "me").unwrap();
        assert_eq!(shown.space_id, "s2");
        let p = shown.payload.as_ref().unwrap();
        assert_eq!(p["fields"]["title"], json!("B"));
        assert!(same_shown(Some(&shown), Some(&shown.clone())));
        assert!(!same_shown(Some(&rec), Some(&shown)));
        // An empty space ID is none.
        let here = with_shown_fields(&rec, &obj(json!({})), Some(""), "me").unwrap();
        assert_eq!(here.space_id, "s");
    }

    #[test]
    fn a_record_without_fields_stays() {
        let key = obj(
            json!({ "type": "key", "schema": 1, "spaceId": "s", "version": 1, "key": "k", "t": "x" }),
        );
        let rec = new_record("k", "p", "master", &key).unwrap();
        let shown = with_shown_fields(&rec, &obj(json!({ "title": "B" })), None, "me").unwrap();
        assert_eq!(shown, rec);
    }

    #[test]
    fn same_shown_leaves_out_times() {
        let a = new_record("i", "s", "s:1", &item()).unwrap();
        let mut other = item();
        other.insert("t".into(), json!("zzzzzzzzzzzzz"));
        other.insert("ts".into(), json!({ "title": "zzzzzzzzzzzzz" }));
        let b = new_record("i", "s", "s:1", &other).unwrap();
        assert!(same_shown(Some(&a), Some(&b)));
        assert!(same_shown(None, None));
        assert!(!same_shown(Some(&a), None));
        let mut moved = b.clone();
        moved.space_id = "s2".into();
        assert!(!same_shown(Some(&a), Some(&moved)));
    }
}
