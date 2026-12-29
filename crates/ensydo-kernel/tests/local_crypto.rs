//! local_crypto.rs against rows local-crypto.ts sealed (`fixtures/local.fixture.json`, written by
//! `packages/kernel/test/rust-local-fixtures.test.ts`).
#![cfg(test)]

use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::js::stringify;
use ensydo_kernel::local_crypto::{LocalError, LocalKey, OpenedJson, SealedRow, is_sealed_string};
use ensydo_kernel::merge::merge_base;
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium;
use ensydo_kernel::sync::storage::{LocalRecord, Sent};
use serde_json::{Value, json};

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/local.fixture.json")).unwrap()
}

fn key() -> LocalKey {
    LocalKey::from_stored(fixtures()["key"].as_str().unwrap()).unwrap()
}

/// The nonce a row was sealed with, given back to seal it again.
struct Fixed(Vec<u8>);
impl Random for Fixed {
    fn fill(&mut self, dest: &mut [u8]) {
        dest.copy_from_slice(&self.0);
    }
}

struct Counter(u8);
impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

fn row(v: &Value) -> SealedRow {
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_owned);
    let flag = |k: &str| v.get(k).is_some_and(|f| f == 1);
    SealedRow {
        id: s("id").unwrap(),
        space_id: s("spaceId").unwrap(),
        key_id: s("keyId").unwrap(),
        seq: v["seq"].as_u64().unwrap(),
        rev: v["rev"].as_u64().unwrap(),
        dirty: v["dirty"].as_bool().unwrap(),
        d: flag("d"),
        p: flag("p"),
        c: s("c"),
        pa: s("pa"),
        l: flag("l"),
        h: s("h"),
        n: from_base64(&s("n").unwrap()).unwrap().try_into().unwrap(),
        ct: from_base64(&s("ct").unwrap()).unwrap(),
    }
}

/// A row as the fixture writes it.
fn as_json(r: &SealedRow) -> Value {
    let mut v = json!({
        "id": r.id, "spaceId": r.space_id, "keyId": r.key_id,
        "seq": r.seq, "rev": r.rev, "dirty": r.dirty,
    });
    let o = v.as_object_mut().unwrap();
    if r.d {
        o.insert("d".into(), json!(1));
    }
    if r.p {
        o.insert("p".into(), json!(1));
    }
    for (k, f) in [("c", &r.c), ("pa", &r.pa)] {
        if let Some(f) = f {
            o.insert(k.into(), json!(f));
        }
    }
    if r.l {
        o.insert("l".into(), json!(1));
    }
    if let Some(h) = &r.h {
        o.insert("h".into(), json!(h));
    }
    o.insert("v".into(), json!(1));
    o.insert("n".into(), json!(to_base64(&r.n)));
    o.insert("ct".into(), json!(to_base64(&r.ct)));
    v
}

#[test]
fn opens_what_ts_sealed_and_seals_it_to_the_same_bytes() {
    let f = fixtures();
    let k = key();
    let cases = f["records"].as_array().unwrap();
    assert!(cases.len() >= 9);
    for c in cases {
        let sealed = row(&c["row"]);
        let opened = k.open_record(&sealed).unwrap();
        let want: LocalRecord = serde_json::from_value(c["record"].clone()).unwrap();
        assert_eq!(opened, want, "{}", sealed.id);
        let again = k
            .seal_record(&mut Fixed(sealed.n.to_vec()), &opened)
            .unwrap();
        assert_eq!(as_json(&again), c["row"], "{}", sealed.id);
    }
}

#[test]
fn opens_as_json_what_open_record_opens() {
    let k = key();
    let mut as_json = 0;
    for c in fixtures()["records"].as_array().unwrap() {
        let sealed = row(&c["row"]);
        let opened = k.open_record(&sealed).unwrap();
        let mut out = String::from("before");
        let wrote = k.open_record_json(&sealed, &mut out).unwrap();
        if wrote != OpenedJson::Not {
            as_json += 1;
            let text = out.strip_prefix("before").unwrap();
            let mut read: LocalRecord = serde_json::from_str(text).unwrap();
            if wrote == OpenedJson::SyncedIsPayload {
                assert_eq!(read.synced, None);
                read.synced.clone_from(&read.payload);
            }
            assert_eq!(read, opened, "{}", sealed.id);
            // Its content to the letter, as `seal_record` writes it (numbers, the keys' order).
            let payload = opened.payload.map_or(Value::Null, Value::Object);
            assert!(text.contains(&format!("\"payload\":{}", stringify(&payload))));
        } else {
            assert!(opened.pending.is_some(), "{}", sealed.id);
            assert_eq!(out, "before");
        }
    }
    assert!(as_json >= 5, "{as_json}");
    for r in fixtures()["bad"].as_array().unwrap() {
        assert!(matches!(
            k.open_record_json(&row(r), &mut String::new()),
            Err(LocalError::Decrypt(_))
        ));
    }
}

/// A row with this content, as sealed by an app that writes it so.
fn sealed_as(k: &LocalKey, content: &str) -> SealedRow {
    let (id, space_id, n) = ("r", "s", [7; 24]);
    let aad = format!("ensydo local record v1\0{id}\0{space_id}");
    let ct = sodium::aead_encrypt(content.as_bytes(), aad.as_bytes(), &n, k.key_bytes()).unwrap();
    SealedRow {
        id: id.into(),
        space_id: space_id.into(),
        n,
        ct,
        ..SealedRow::default()
    }
}

#[test]
fn opens_content_that_is_there_twice_once() {
    let k = key();
    let p = r#"{"type":"item","fields":{"title":"a \"synced\":true"}}"#;
    let q = r#"{"type":"item","fields":{"title":"b \"synced\":true"}}"#;
    let cases = [
        (
            format!(r#""synced":{p}"#),
            OpenedJson::SyncedIsPayload,
            Some(p),
        ),
        (format!(r#""synced":{q}"#), OpenedJson::Whole, Some(q)),
        (r#""synced":null"#.to_owned(), OpenedJson::Whole, None),
    ];
    for (synced, wrote, want) in cases {
        let row = sealed_as(&k, &format!(r#"{{"payload":{p},{synced},"pending":null}}"#));
        let mut out = String::new();
        assert_eq!(
            k.open_record_json(&row, &mut out).unwrap(),
            wrote,
            "{synced}"
        );
        let read: LocalRecord = serde_json::from_str(&out).unwrap();
        let object = |text: &str| serde_json::from_str::<Value>(text).unwrap();
        assert_eq!(read.payload.map(Value::Object), Some(object(p)));
        if wrote == OpenedJson::Whole {
            assert_eq!(read.synced.map(Value::Object), want.map(object));
        }
        let opened = k.open_record(&row).unwrap();
        assert_eq!(opened.payload.map(Value::Object), Some(object(p)));
        assert_eq!(opened.synced.map(Value::Object), want.map(object));
    }
}

#[test]
fn opens_a_row_that_only_says_nothing_waits_to_be_pushed() {
    let k = key();
    let payload = json!({
        "type": "item", "schema": 4, "ts": { "title": "2", "body": "1" },
        "fields": { "title": "t", "body": "notes", "tags": ["a"] },
    });
    let row = sealed_as(
        &k,
        &format!(r#"{{"payload":{payload},"synced":true,"pending":null}}"#),
    );
    let mut out = String::new();
    assert_eq!(k.open_record_json(&row, &mut out).unwrap(), OpenedJson::Not);
    assert_eq!(out, "");
    let opened = k.open_record(&row).unwrap();
    let base = merge_base(payload.as_object().unwrap()).unwrap();
    assert_eq!(base["fields"]["body"], "notes");
    assert_eq!(opened.synced, Some(base));
    assert_eq!(opened.payload.map(Value::Object), Some(payload));
}

#[test]
fn tags_parents_as_ts_does() {
    let k = key();
    for t in fixtures()["tags"].as_array().unwrap() {
        assert_eq!(
            k.parent_tag(t["parent"].as_str().unwrap()).unwrap(),
            t["tag"].as_str().unwrap()
        );
    }
}

#[test]
fn opens_strings_ts_sealed_and_its_own() {
    let k = key();
    for s in fixtures()["strings"].as_array().unwrap() {
        let (table, id) = (s["table"].as_str().unwrap(), s["id"].as_str().unwrap());
        let sealed = s["sealed"].as_str().unwrap();
        assert!(is_sealed_string(sealed));
        assert_eq!(
            k.open_string(table, id, sealed).unwrap(),
            s["value"].as_str().unwrap()
        );
        // Sealed again with TS's nonce: the same string.
        let nonce = from_base64(sealed.strip_prefix("lk1:").unwrap()).unwrap()[..24].to_vec();
        let again = k.seal_string(&mut Fixed(nonce), table, id, s["value"].as_str().unwrap());
        assert_eq!(again.unwrap(), sealed);
        let own = k.seal_string(&mut Counter(0), table, id, "again").unwrap();
        assert_eq!(k.open_string(table, id, &own).unwrap(), "again");
        // Bound to its place
        assert!(matches!(
            k.open_string(table, "elsewhere", &own),
            Err(LocalError::Decrypt(_))
        ));
    }
    assert!(!is_sealed_string("plain"));
}

#[test]
fn refuses_rows_moved_or_changed() {
    let k = key();
    for r in fixtures()["bad"].as_array().unwrap() {
        assert!(matches!(
            k.open_record(&row(r)),
            Err(LocalError::Decrypt(_))
        ));
    }
}

#[test]
fn refuses_what_isnt_a_key() {
    assert!(LocalKey::from_stored("AAAA").is_err());
    assert!(LocalKey::from_stored("not base64!").is_err());
    let stored = LocalKey::new_stored(&mut Counter(7));
    assert!(LocalKey::from_stored(&stored).is_ok());
}

#[test]
fn a_seen_digest_tells_contents_ids_and_keys_apart_and_stays_the_same() {
    let k = key();
    let seen = k.seen_digest("a", "Grüße").unwrap();
    // Kept in stores and compared by later versions: it may never change.
    assert_eq!(
        to_base64(&seen),
        "e09d50fXmynZJEI+fxIODNz0Iv6U4fEiZcSPnviGO6U="
    );
    assert_eq!(k.seen_digest("a", "Grüße").unwrap(), seen);
    assert_ne!(k.seen_digest("a", "Grüsse").unwrap(), seen);
    assert_ne!(k.seen_digest("b", "Grüße").unwrap(), seen);
    let other = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
    assert_ne!(other.seen_digest("a", "Grüße").unwrap(), seen);
}

#[test]
fn what_was_sent_is_sealed_with_the_record() {
    let f = fixtures();
    let k = key();
    let mut r: LocalRecord = serde_json::from_value(f["records"][0]["record"].clone()).unwrap();
    let sent = |body: &str| {
        let v = json!({ "type": "item", "t": "1", "fields": { "body": body } });
        Sent {
            push: format!("push of {body}"),
            version: v.as_object().unwrap().clone(),
        }
    };
    r.sent = vec![sent("first words"), sent("second words")];
    let row = k.seal_record(&mut Fixed(vec![7; 24]), &r).unwrap();
    assert!(!as_json(&row).to_string().contains("words"));
    assert!(!row.ct.windows(5).any(|w| w == b"words"));
    assert_eq!(k.open_record(&row).unwrap(), r);
    // The quick way reads only rows without it.
    let mut out = String::new();
    assert_eq!(k.open_record_json(&row, &mut out).unwrap(), OpenedJson::Not);
}

#[test]
fn a_row_whose_sent_doesnt_read_opens_without_it() {
    let k = key();
    let payload = json!({ "type": "item", "schema": 4, "t": "1", "fields": { "title": "t" } });
    for sent in [
        "null",
        "3",
        r#""x""#,
        "{}",
        "[1]",
        r#"[{"type":"item"}]"#,
        r#"[{"push":"p","version":{}},null]"#,
        r#"[{"push":"p","version":null}]"#,
        r#"[{"push":3,"version":{}}]"#,
    ] {
        let row = sealed_as(
            &k,
            &format!(r#"{{"payload":{payload},"synced":null,"pending":null,"sent":{sent}}}"#),
        );
        let opened = k.open_record(&row).unwrap();
        assert_eq!(opened.sent, Vec::new(), "{sent}");
        assert_eq!(opened.payload.map(Value::Object), Some(payload.clone()));
    }
}
