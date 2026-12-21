//! sharing.rs's checks of an opened share message against what TS makes of the same messages
//! (`fixtures/share-message.fixture.json`, written by
//! `packages/kernel/test/rust-share-fixtures.test.ts`): valibot's output, the schema's keys in its
//! order, or `BadShareError` with valibot's first issue. What sharing.ts and members.ts write runs
//! on the shim (`sharing-records.test.ts`, `sync/kem-pin.test.ts`).

#![cfg(test)]

use ensydo_kernel::js::stringify;
use ensydo_kernel::sharing::{SharingError, check_share_message, is_kem_public_key, is_public_key};
use serde_json::Value;

const FIXTURES: &str = include_str!("../fixtures/share-message.fixture.json");

#[test]
fn share_messages_check_as_ts() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let space_id = fixtures["spaceId"].as_str().unwrap();
    let cases = fixtures["cases"].as_array().unwrap();
    assert!(cases.len() > 40);
    for case in cases {
        let input = &case["input"];
        match (check_share_message(input, space_id), case.get("output")) {
            (Ok(m), Some(output)) => {
                // In the same order: what sealSpaceKey and a caller's JSON.stringify see.
                assert_eq!(
                    stringify(&Value::Object(m.json.clone())),
                    stringify(output),
                    "{input}"
                );
                assert_eq!(m.space_id, output["spaceId"].as_str().unwrap());
                assert_eq!(m.key, output["key"].as_str().unwrap());
                assert_eq!(Some(m.version), output["version"].as_u64());
                let keys: Vec<(u64, &str)> = output["keys"]
                    .as_array()
                    .map(|k| {
                        k.iter()
                            .map(|k| (k["version"].as_u64().unwrap(), k["key"].as_str().unwrap()))
                            .collect()
                    })
                    .unwrap_or_default();
                let got: Vec<(u64, &str)> = m.keys.iter().map(|(v, k)| (*v, k.as_str())).collect();
                assert_eq!(got, keys, "{input}");
            }
            (Err(e @ SharingError::BadShare(_)), None) => {
                assert_eq!(
                    format!("BadShareError: {e}"),
                    case["error"].as_str().unwrap(),
                    "{input}"
                );
            }
            (got, _) => panic!("{input}: got {got:?}, TS: {case}"),
        }
    }
}

#[test]
fn public_keys_are_recognized_as_ts_does() {
    let x = format!("{}=", "A".repeat(43));
    assert!(is_public_key(&x));
    assert!(is_public_key(&format!("+/9{}=", "a".repeat(40))));
    assert!(!is_public_key(&format!("{}==", "A".repeat(42))));
    assert!(!is_public_key(&format!("-{}=", "A".repeat(42))));
    assert!(!is_public_key(&"A".repeat(44)));
    assert!(!is_public_key(""));
    let kem = format!("{}==", "A".repeat(1622));
    assert!(is_kem_public_key(&kem));
    assert!(!is_kem_public_key(&format!("{}=", "A".repeat(1623))));
    assert!(!is_kem_public_key(&format!("_{}==", "A".repeat(1621))));
    assert!(!is_kem_public_key("bm90IGEga2V5"));
}

#[test]
fn versions_read_as_json_parse_reads_them() {
    let key = format!("{}=", "A".repeat(43));
    let message = |v: &str, older: &str| {
        serde_json::from_str::<Value>(&format!(
            r#"{{"spaceId":"list","version":{v},"key":"{key}","keys":[{{"version":{older},"key":"{key}"}}]}}"#
        ))
        .unwrap()
    };
    // 2^53 + 1 is 2^53 to JS: the same version twice.
    let twice = check_share_message(&message("9007199254740993", "9007199254740992"), "list");
    assert_eq!(
        twice.unwrap_err().to_string(),
        "This share can't be used: it names a key version twice, or one not older than its own"
    );
    // Written back as JS would: integral, without `.0`.
    let ok = check_share_message(&message("3.0", "2"), "list").unwrap();
    assert_eq!(
        (ok.version, stringify(&ok.json["version"])),
        (3, "3".into())
    );
    // Beyond 2^53: refused (TS takes it; no device makes one).
    let far = check_share_message(&message("1e300", "1"), "list");
    assert_eq!(
        far.unwrap_err().to_string(),
        "This share can't be used: Invalid value: Expected <=9007199254740991 but received 1e+300"
    );
}
