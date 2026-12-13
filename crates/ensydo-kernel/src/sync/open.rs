//! Port of `packages/core/src/sync/open.ts`: decrypts, unpacks and validates records. Has no
//! state, so a shell may run it in a worker ([`super::shell::Shell::open_records`]). Tested by
//! `sync/engine.test.ts` on the WASM shim.

use ensydo_types::payload::{PayloadError, parse_payload};
use serde_json::Value;

use crate::js::stringify;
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
    use super::OpenJob;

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
