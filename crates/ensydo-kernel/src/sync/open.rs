//! Port of the TS core's `sync/open.ts`: decrypts, unpacks and validates records. Has no
//! state, so a shell may run it in a worker ([`super::shell::Shell::open_records`]). Tested by
//! `sync/engine.test.ts` on the WASM shim.

use ensydo_types::payload::{PayloadError, parse_payload};
use serde_json::Value;

use crate::js::{stringify, write_fields};
use crate::merge::{Obj, normalize};
use crate::record_crypto::{RecordAddress, decrypt_json};

/// `OpenJob`: a server record to open. Its `Debug` shows no key.
#[derive(Clone)]
pub struct OpenJob {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// Its key ID.
    pub key_id: String,
    /// The key.
    pub key: zeroize::Zeroizing<Vec<u8>>,
    /// The ciphertext.
    pub data: Vec<u8>,
}

crate::keys::redacted_debug!(OpenJob);

/// `OpenResult`.
#[derive(Debug, Clone, PartialEq)]
pub enum OpenResult {
    /// `{ payload }`, normalized.
    Payload(Obj),
    /// `{ error: 'schema' }`: from a newer client, or not valid.
    Schema,
    /// `{ error: 'decrypt', reason }`: tampered with or corrupt.
    Decrypt(String),
}

/// `openRecords`. `now` (ms) is the time `parsePayload` checks timestamps against
/// (`Date.now()` where it runs).
#[must_use]
pub fn open_records(jobs: &[OpenJob], now: i64) -> Vec<OpenResult> {
    jobs.iter().map(|job| open_record(job, now)).collect()
}

/// `results` as JSON, one on each line, to hand from a worker to the engine as one block of bytes
/// (not in one array: around the deepest payload that opens, that would be too deep to read, and
/// one such record would fail the sync): a payload as it is, `null` for [`OpenResult::Schema`], a string (the reason) for [`OpenResult::Decrypt`].
#[must_use]
pub fn results_json(results: &[OpenResult]) -> String {
    let mut out = String::new();
    for result in results {
        match result {
            OpenResult::Payload(p) => write_fields(p, &mut out),
            OpenResult::Schema => out.push_str("null"),
            OpenResult::Decrypt(reason) => out.push_str(&stringify(&Value::from(reason.as_str()))),
        }
        out.push('\n');
    }
    out
}

/// What [`results_json`] wrote; `None` for anything else.
#[must_use]
pub fn results_from_json(json: &[u8]) -> Option<Vec<OpenResult>> {
    let json = std::str::from_utf8(json).ok()?;
    // (JSON escapes the line breaks in its strings.)
    json.split_terminator('\n')
        .map(|line| match serde_json::from_str(line).ok()? {
            Value::Object(p) => Some(OpenResult::Payload(p)),
            Value::Null => Some(OpenResult::Schema),
            Value::String(reason) => Some(OpenResult::Decrypt(reason)),
            _ => None,
        })
        .collect()
}

fn open_record(job: &OpenJob, now: i64) -> OpenResult {
    let address = RecordAddress {
        space_id: &job.space_id,
        id: &job.id,
        key_id: &job.key_id,
    };
    let value = match decrypt_json(&address, &job.key, &job.data) {
        Ok(v) => v,
        Err(e) => return OpenResult::Decrypt(e.to_string()),
    };
    // parsePayload, then the payload as valibot outputs it.
    let json = zeroize::Zeroizing::new(stringify(&value));
    let parsed = match parse_payload(&json, now) {
        Ok(p) => p,
        Err(PayloadError::Unsupported(_) | PayloadError::Invalid(_)) => return OpenResult::Schema,
    };
    match serde_json::to_value(&parsed) {
        Ok(Value::Object(p)) => normalize(&p).map_or(OpenResult::Schema, OpenResult::Payload),
        _ => OpenResult::Schema,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{OpenJob, OpenResult, results_from_json, results_json};

    #[test]
    fn the_deepest_payload_that_opens_comes_back() {
        // serde_json reads 127 levels: the object, and arrays in it.
        let json =
            |arrays: usize| format!("{{\"a\":{}{}}}", "[".repeat(arrays), "]".repeat(arrays));
        assert!(serde_json::from_str::<Value>(&json(127)).is_err());
        let Ok(Value::Object(deepest)) = serde_json::from_str(&json(126)) else {
            panic!("an object")
        };
        let results = vec![OpenResult::Payload(deepest), OpenResult::Schema];
        assert_eq!(
            results_from_json(results_json(&results).as_bytes()),
            Some(results)
        );
    }

    #[test]
    fn results_come_back_as_they_were() {
        let Value::Object(payload) = json!({
            "type": "item",
            "fields": { "title": "a \"quoted\" ü 👩‍👧\n\u{0}", "n": 1.5, "done": null },
            "t": { "title": "1766500000000-0000-a" },
        }) else {
            panic!("an object")
        };
        let results = vec![
            OpenResult::Payload(payload),
            OpenResult::Schema,
            OpenResult::Decrypt("wrong \"key\"".to_owned()),
        ];
        let json = results_json(&results);
        assert_eq!(results_from_json(json.as_bytes()), Some(results));
        assert_eq!(results_from_json(b""), Some(Vec::new()));
        for other in ["\n", "1\n", "[null]\n", "null\n{"] {
            assert_eq!(results_from_json(other.as_bytes()), None, "{other}");
        }
    }

    #[test]
    fn a_job_shows_no_key() {
        let job = OpenJob {
            space_id: "s".to_owned(),
            id: "i".to_owned(),
            key_id: "k".to_owned(),
            key: zeroize::Zeroizing::new(vec![42; 32]),
            data: Vec::new(),
        };
        assert_eq!(format!("{job:?}"), "OpenJob { .. }");
    }
}
