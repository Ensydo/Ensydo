//! sync/storage.rs's helpers (and local_crypto.rs's `is_later`) against what sync/storage.ts gives
//! for the same records (`fixtures/storage.fixture.json`, written by
//! `packages/kernel/test/rust-storage-fixtures.test.ts`). The web keeps the TS ones (the storage
//! shell's); the native stores use these, so the two mustn't drift.
#![cfg(test)]

use ensydo_kernel::js::stringify;
use ensydo_kernel::local_crypto::is_later;
use ensydo_kernel::sync::storage::{
    LocalRecord, comment_task_of, completed_at_of, is_cold, parent_of, with_start,
};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/storage.fixture.json")).unwrap()
}

#[test]
fn storage_helpers_give_what_ts_gives() {
    let f = fixtures();
    let cutoffs: Vec<&str> = f["cutoffs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c.as_str().unwrap())
        .collect();
    let cases = f["cases"].as_array().unwrap();
    assert!(cases.len() > 30, "the fixture's cases");
    for c in cases {
        let r: LocalRecord = serde_json::from_value(c["record"].clone()).unwrap();
        let what = &r.id;
        let want = &c["withStart"];
        match with_start(r.clone()) {
            Ok(out) => {
                let payload = out.payload.map_or(Value::Null, Value::Object);
                assert_eq!(
                    stringify(&payload),
                    want["payload"].as_str().unwrap(),
                    "{what}"
                );
            }
            Err(e) => assert!(want.get("error").is_some(), "{what}: Rust failed with {e}"),
        }
        assert_eq!(completed_at_of(&r), c["completedAtOf"].as_str(), "{what}");
        for (cutoff, cold) in cutoffs.iter().zip(c["isCold"].as_array().unwrap()) {
            assert_eq!(
                is_cold(&r, cutoff),
                cold.as_bool().unwrap(),
                "{what} {cutoff}"
            );
        }
        assert_eq!(is_later(&r), c["isLater"].as_bool().unwrap(), "{what}");
        assert_eq!(comment_task_of(&r), c["commentTaskOf"].as_str(), "{what}");
        assert_eq!(parent_of(&r), c["parentOf"].as_str(), "{what}");
    }
}

#[test]
fn a_last_synced_version_is_read_as_ts_reads_it() {
    let f = fixtures();
    let cases = f["synced"].as_array().unwrap();
    assert!(cases.len() > 5, "the fixture's cases");
    for c in cases {
        let r: LocalRecord = serde_json::from_value(c["record"].clone()).unwrap();
        let synced = with_start(r).unwrap().synced.map(Value::Object).unwrap();
        assert_eq!(stringify(&synced), c["synced"].as_str().unwrap());
    }
}
