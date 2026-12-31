//! Port of the TS core's `backup.ts`, the backup's format (docs/architecture.md,
//! "Backups"): a zip of what the server would hold for the user, with
//!
//! - `backup.json`: the format, when it was made, the user and space IDs with their kind and the
//!   user's role, and the key blob's recovery slot;
//! - `records.msgpack`: every record as the server stores it (`[space, id, key, ciphertext]`);
//! - `files/<space>/<file>/<item>`: each attachment's ciphertext, as uploaded.
//!
//! The zip container is the shell's: it streams entries (stored, never compressed) through the
//! platform's zip library, and hands this module what goes in and what came out. Everything a
//! backup holds is read as untrusted: each entry is capped, the manifest and the records are
//! checked as `BackupManifestSchema` and `RecordTupleSchema` check them. Tests: here (the shim
//! keeps `writeBackup`/`readBackup` in the shell).

use ensydo_types::keys::RecoverySlot;
use ensydo_types::protocol::MAX_CIPHERTEXT_BYTES;
use std::fmt;

use serde::de::{self, Deserializer, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// `BACKUP_FORMAT`
pub const BACKUP_FORMAT: &str = "ensydo-backup";
/// What backups made before the rename to Ensydo say; they stay readable.
pub const OLD_BACKUP_FORMAT: &str = "todo-backup";
/// `BACKUP_VERSION`
pub const BACKUP_VERSION: f64 = 1.0;

/// The manifest's entry.
pub const MANIFEST: &str = "backup.json";
/// The records' entry.
pub const RECORDS: &str = "records.msgpack";
/// Where the attachments' entries are.
pub const FILES: &str = "files/";

/// The most the manifest's entry may hold (it's a few KiB).
pub const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
/// The most the records' entry may hold: the server's record quota (1 GiB of ciphertext) with
/// room for lists others own.
pub const MAX_RECORDS_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The most an attachment's entry may hold: the largest one an instance may take, encrypted.
pub const MAX_FILE_ENTRY_BYTES: u64 = 1024 * 1024 * 1024;

/// Why a backup can't be read: `BackupFormatError` and `BackupTooNewError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BackupError {
    /// Not a backup of this app.
    #[error("Not a backup of this app")]
    Format,
    /// Made by a newer version of the app.
    #[error("This backup was made by a newer version of the app")]
    TooNew,
}

/// `BackupRecord`: a record as the server stores it, without its seq.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupRecord {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// The key it's encrypted with.
    pub key_id: String,
    /// Its ciphertext.
    pub ciphertext: Vec<u8>,
    /// The server had it as it is here when the backup was made. Backups from before it was noted
    /// don't say: false.
    pub sent: bool,
}

/// A record as `records.msgpack` holds it: an array, the ciphertext as bin, then whether it was
/// sent (older apps read the first four).
#[derive(Serialize)]
struct Tuple(
    String,
    String,
    String,
    #[serde(with = "ensydo_types::parts::bytes")] Vec<u8>,
    bool,
);

/// A msgpack `str` and nothing else (`v.string()`: not bin, as serde's `String` would take).
struct Str(String);

impl<'de> Deserialize<'de> for Str {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl Visitor<'_> for V {
            type Value = Str;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a string")
            }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<Str, E> {
                Ok(Str(v.to_owned()))
            }
        }
        d.deserialize_str(V)
    }
}

/// A msgpack `bin` and nothing else (a `Uint8Array`: not a string or an array of numbers).
struct Bin(Vec<u8>);

impl<'de> Deserialize<'de> for Bin {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl Visitor<'_> for V {
            type Value = Bin;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("bytes")
            }
            fn visit_bytes<E: de::Error>(self, v: &[u8]) -> Result<Bin, E> {
                Ok(Bin(v.to_vec()))
            }
        }
        d.deserialize_bytes(V)
    }
}

/// A record's array as `RecordTupleSchema` reads it: its first four items typed, the fifth
/// (`sent`) false when it's missing or something else, more ignored.
struct Read(Str, Str, Str, Bin, bool);

impl<'de> Deserialize<'de> for Read {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Read;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a record's array")
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Read, A::Error> {
                let missing = || de::Error::custom("too short");
                let space = seq.next_element()?.ok_or_else(missing)?;
                let id = seq.next_element()?.ok_or_else(missing)?;
                let key = seq.next_element()?.ok_or_else(missing)?;
                let ciphertext = seq.next_element()?.ok_or_else(missing)?;
                let sent = matches!(seq.next_element::<Value>()?, Some(Value::Bool(true)));
                while seq.next_element::<de::IgnoredAny>()?.is_some() {}
                Ok(Read(space, id, key, ciphertext, sent))
            }
        }
        d.deserialize_seq(V)
    }
}

/// A space as the manifest lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupSpace {
    /// Its ID.
    pub id: String,
    /// `personal`, `list` or `profile`.
    pub kind: String,
    /// `owner`, `editor` or `viewer`.
    pub role: String,
}

/// `backup.json` as `writeBackup` writes it, `createdAt` an ISO time.
///
/// # Errors
/// None in practice (the slot is plain JSON).
pub fn manifest_json(
    user_id: &str,
    recovery: &RecoverySlot,
    spaces: &[BackupSpace],
    created_at: &str,
) -> Result<String, serde_json::Error> {
    let mut m = Map::new();
    m.insert("format".into(), BACKUP_FORMAT.into());
    m.insert("v".into(), Value::from(1));
    m.insert("createdAt".into(), created_at.into());
    m.insert("userId".into(), user_id.into());
    m.insert("recovery".into(), serde_json::to_value(recovery)?);
    let spaces = spaces
        .iter()
        .map(|s| {
            let mut o = Map::new();
            o.insert("id".into(), s.id.clone().into());
            o.insert("kind".into(), s.kind.clone().into());
            o.insert("role".into(), s.role.clone().into());
            Value::Object(o)
        })
        .collect();
    m.insert("spaces".into(), Value::Array(spaces));
    Ok(crate::js::stringify(&Value::Object(m)))
}

/// `records.msgpack` as `writeBackup` writes it.
///
/// # Errors
/// None in practice (strings and bytes always encode).
pub fn encode_records(records: &[BackupRecord]) -> Result<Vec<u8>, ensydo_types::wire::WireError> {
    let tuples: Vec<Tuple> = records
        .iter()
        .map(|r| {
            Tuple(
                r.space_id.clone(),
                r.id.clone(),
                r.key_id.clone(),
                r.ciphertext.clone(),
                r.sent,
            )
        })
        .collect();
    ensydo_types::wire::encode_wire(&tuples)
}

/// valibot's `uuid()`, any case.
fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// `UuidSchema`: a UUID, lowercased.
fn uuid(v: Option<&Value>) -> Result<String, BackupError> {
    match v.and_then(Value::as_str) {
        Some(s) if is_uuid(s) => Ok(s.to_ascii_lowercase()),
        _ => Err(BackupError::Format),
    }
}

/// `KeyIdSchema`: `master`, or a list's key: `<space>:<version>`.
fn is_key_id(s: &str) -> bool {
    if s == "master" {
        return true;
    }
    let Some((space, version)) = s.split_once(':') else {
        return false;
    };
    space.len() == 36
        && space
            .bytes()
            .all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f' | b'-'))
        && (1..=9).contains(&version.len())
        && version.bytes().all(|c| c.is_ascii_digit())
        && !version.starts_with('0')
}

/// valibot's `base64()`: padded, any case of the letters.
fn is_base64(s: &str) -> bool {
    let b = s.as_bytes();
    let alpha = |c: &u8| c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/';
    if !b.len().is_multiple_of(4) {
        return false;
    }
    let pad = b.iter().rev().take_while(|c| **c == b'=').count();
    pad <= 2 && b.iter().take(b.len() - pad).all(alpha)
}

/// `B64(max)`
fn b64(v: Option<&Value>, max: usize) -> Result<String, BackupError> {
    match v.and_then(Value::as_str) {
        Some(s) if s.encode_utf16().count() <= max && is_base64(s) => Ok(s.to_owned()),
        _ => Err(BackupError::Format),
    }
}

/// `RecoverySlotSchema`, as its output: the known fields, in its order.
fn recovery(v: Option<&Value>) -> Result<Value, BackupError> {
    let o = v.and_then(Value::as_object).ok_or(BackupError::Format)?;
    let mut out = Map::new();
    out.insert("nonce".into(), b64(o.get("nonce"), 256)?.into());
    out.insert("ciphertext".into(), b64(o.get("ciphertext"), 1024)?.into());
    match o.get("labels") {
        None => {}
        Some(l) if l.as_f64() == Some(2.0) => {
            out.insert("labels".into(), l.clone());
        }
        Some(_) => return Err(BackupError::Format),
    }
    Ok(Value::Object(out))
}

/// One of `choices`.
fn picked(v: Option<&Value>, choices: &[&str]) -> Result<String, BackupError> {
    match v.and_then(Value::as_str) {
        Some(s) if choices.contains(&s) => Ok(s.to_owned()),
        _ => Err(BackupError::Format),
    }
}

/// `parseManifest`: `backup.json`'s bytes, checked, as `BackupManifestSchema`'s output (its
/// fields in its order, IDs lowercased). A newer version than this one reads is
/// [`BackupError::TooNew`], whatever else it holds.
///
/// # Errors
/// [`BackupError`].
pub fn parse_manifest(data: &[u8]) -> Result<Value, BackupError> {
    // As `TextDecoder`: a BOM dropped, bytes that aren't UTF-8 replaced.
    let text = String::from_utf8_lossy(data);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let json: Value = serde_json::from_str(text).map_err(|_| BackupError::Format)?;
    let format = json.get("format").and_then(Value::as_str);
    if format != Some(BACKUP_FORMAT) && format != Some(OLD_BACKUP_FORMAT) {
        return Err(BackupError::Format);
    }
    let version = json.get("v").and_then(Value::as_f64);
    if version.is_some_and(|v| v > BACKUP_VERSION) {
        return Err(BackupError::TooNew);
    }
    let mut out = Map::new();
    out.insert("format".into(), format.unwrap_or_default().into());
    out.insert(
        "v".into(),
        json.get("v")
            .filter(|v| v.is_number())
            .cloned()
            .ok_or(BackupError::Format)?,
    );
    out.insert(
        "createdAt".into(),
        json.get("createdAt")
            .filter(|v| v.is_string())
            .cloned()
            .ok_or(BackupError::Format)?,
    );
    out.insert("userId".into(), uuid(json.get("userId"))?.into());
    out.insert("recovery".into(), recovery(json.get("recovery"))?);
    let spaces = json
        .get("spaces")
        .and_then(Value::as_array)
        .ok_or(BackupError::Format)?
        .iter()
        .map(|s| {
            let mut o = Map::new();
            o.insert("id".into(), uuid(s.get("id"))?.into());
            o.insert(
                "kind".into(),
                picked(s.get("kind"), &["personal", "list", "profile"])?.into(),
            );
            o.insert(
                "role".into(),
                picked(s.get("role"), &["owner", "editor", "viewer"])?.into(),
            );
            Ok(Value::Object(o))
        })
        .collect::<Result<Vec<_>, BackupError>>()?;
    out.insert("spaces".into(), Value::Array(spaces));
    Ok(Value::Object(out))
}

/// `parseRecords`: `records.msgpack`'s bytes, each record checked.
///
/// # Errors
/// [`BackupError::Format`].
pub fn parse_records(data: &[u8]) -> Result<Vec<BackupRecord>, BackupError> {
    // As @msgpack's `decode`: one value, nothing after it.
    let mut rest = data;
    let tuples: Vec<Read> = Deserialize::deserialize(&mut rmp_serde::Deserializer::new(&mut rest))
        .map_err(|_| BackupError::Format)?;
    if !rest.is_empty() {
        return Err(BackupError::Format);
    }
    tuples
        .into_iter()
        .map(
            |Read(Str(space), Str(id), Str(key_id), Bin(ciphertext), sent)| {
                let space_id = uuid(Some(&Value::from(space)))?;
                let id = uuid(Some(&Value::from(id)))?;
                if !is_key_id(&key_id)
                    || ciphertext.is_empty()
                    || ciphertext.len() > MAX_CIPHERTEXT_BYTES
                {
                    return Err(BackupError::Format);
                }
                Ok(BackupRecord {
                    space_id,
                    id,
                    key_id,
                    ciphertext,
                    sent,
                })
            },
        )
        .collect()
}

/// `parseFileName`: an attachment entry's space, file ID and item, all lowercase UUIDs.
#[must_use]
pub fn parse_file_name(name: &str) -> Option<(String, String, String)> {
    let rest = name.strip_prefix(FILES)?;
    let mut parts = rest.split('/');
    let (space, id, item) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    let ok = |s: &str| is_uuid(s) && !s.bytes().any(|c| c.is_ascii_uppercase());
    (ok(space) && ok(id) && ok(item)).then(|| (space.into(), id.into(), item.into()))
}

/// The most an entry may hold, read as it comes; 0: an entry that's skipped, not kept.
#[must_use]
pub fn entry_cap(name: &str) -> u64 {
    if name == MANIFEST {
        MAX_MANIFEST_BYTES
    } else if name == RECORDS {
        MAX_RECORDS_BYTES
    } else if parse_file_name(name).is_some() {
        MAX_FILE_ENTRY_BYTES
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "00000000-0000-4000-8000-000000000001";
    const B: &str = "00000000-0000-4000-8000-00000000000b";

    fn slot() -> RecoverySlot {
        serde_json::from_value(
            serde_json::json!({"nonce": "AAAA", "ciphertext": "AAAA", "labels": 2}),
        )
        .unwrap()
    }

    #[test]
    fn writes_and_reads_the_manifest() {
        let spaces = [BackupSpace {
            id: B.into(),
            kind: "list".into(),
            role: "owner".into(),
        }];
        let json = manifest_json(A, &slot(), &spaces, "2026-12-14T00:00:00.000Z").unwrap();
        assert_eq!(
            json,
            r#"{"format":"ensydo-backup","v":1,"createdAt":"2026-12-14T00:00:00.000Z","userId":"00000000-0000-4000-8000-000000000001","recovery":{"nonce":"AAAA","ciphertext":"AAAA","labels":2},"spaces":[{"id":"00000000-0000-4000-8000-00000000000b","kind":"list","role":"owner"}]}"#
        );
        let read = parse_manifest(json.as_bytes()).unwrap();
        assert_eq!(crate::js::stringify(&read), json);
    }

    #[test]
    fn checks_the_manifest() {
        let with = |m: &str| parse_manifest(m.as_bytes());
        assert_eq!(with("not json"), Err(BackupError::Format));
        assert_eq!(with("null"), Err(BackupError::Format));
        assert_eq!(
            with("\u{feff}{\"format\":\"ensydo-backup\",\"v\":2}"),
            Err(BackupError::TooNew),
            "a BOM is dropped"
        );
        assert_eq!(with(r#"{"format":"zip"}"#), Err(BackupError::Format));
        // A newer one says so, whatever else it holds.
        assert_eq!(
            with(r#"{"format":"ensydo-backup","v":2}"#),
            Err(BackupError::TooNew)
        );
        let base = |user: &str, nonce: &str, extra: &str| {
            format!(
                r#"{{"format":"todo-backup","v":1,"createdAt":"x","userId":"{user}","recovery":{{"nonce":"{nonce}","ciphertext":"AAAA"}},"spaces":[]{extra}}}"#
            )
        };
        let upper = A.replace("4000", "4ABC");
        let read = with(&base(&upper, "AAAA", r#","junk":1"#)).unwrap();
        assert_eq!(
            read["userId"],
            Value::from(upper.to_ascii_lowercase()),
            "lowercased"
        );
        assert!(read.get("junk").is_none(), "unknown fields dropped");
        assert_eq!(read["recovery"].get("labels"), None);
        assert_eq!(with(&base("nope", "AAAA", "")), Err(BackupError::Format));
        assert_eq!(with(&base(A, "AA*A", "")), Err(BackupError::Format));
        assert_eq!(
            with(&base(A, &"A".repeat(260), "")),
            Err(BackupError::Format)
        );
    }

    #[test]
    fn round_trips_records_as_bin() {
        let records = vec![BackupRecord {
            space_id: A.into(),
            id: B.into(),
            key_id: format!("{B}:12"),
            ciphertext: vec![1, 2, 3],
            sent: true,
        }];
        let bytes = encode_records(&records).unwrap();
        // fixarray(1), fixarray(5), str8…, bin8 (0xc4) for the ciphertext and true (0xc3), as
        // @msgpack writes.
        assert_eq!(bytes.get(..2), Some(&[0x91, 0x95][..]));
        assert_eq!(
            bytes.get(bytes.len() - 6..),
            Some(&[0xc4, 3, 1, 2, 3, 0xc3][..])
        );
        assert_eq!(parse_records(&bytes), Ok(records.clone()));
        // One from before `sent` was noted has four.
        let mut old = bytes;
        old.pop();
        old[1] = 0x94;
        let unsaid = BackupRecord {
            sent: false,
            ..records[0].clone()
        };
        assert_eq!(parse_records(&old), Ok(vec![unsaid]));
    }

    #[test]
    fn refuses_bad_records() {
        let one = |key: &str, ciphertext: Vec<u8>| {
            encode_records(&[BackupRecord {
                space_id: A.into(),
                id: B.into(),
                key_id: key.into(),
                ciphertext,
                sent: false,
            }])
            .unwrap()
        };
        assert!(parse_records(&one("master", vec![1])).is_ok());
        assert_eq!(
            parse_records(&one("master", vec![])),
            Err(BackupError::Format)
        );
        assert_eq!(
            parse_records(&one(&format!("{B}:0"), vec![1])),
            Err(BackupError::Format)
        );
        assert_eq!(
            parse_records(&one("master", vec![0; MAX_CIPHERTEXT_BYTES + 1])),
            Err(BackupError::Format)
        );
        assert_eq!(parse_records(b"\xc1"), Err(BackupError::Format));
        // Nothing after the array, as @msgpack's decode.
        let mut extra = one("master", vec![1]);
        extra.push(1);
        assert_eq!(parse_records(&extra), Err(BackupError::Format));
        // A ciphertext as str, an ID as bin: not what the writer makes.
        let uuid = |s: &str| [&[0xd9, 36][..], s.as_bytes()].concat();
        let as_str = [
            &[0x91, 0x94][..],
            &uuid(A),
            &uuid(B),
            &[0xa6],
            b"master",
            &[0xa1, b'x'],
        ]
        .concat();
        assert_eq!(parse_records(&as_str), Err(BackupError::Format));
        let id_bin = [
            &[0x91, 0x94][..],
            &[0xc4, 36],
            A.as_bytes(),
            &uuid(B),
            &[0xa6],
            b"master",
            &[0xc4, 1, 7],
        ]
        .concat();
        assert_eq!(parse_records(&id_bin), Err(BackupError::Format));
        // More items than four: ignored, as v.tuple does.
        let five = [
            &[0x91, 0x95][..],
            &uuid(A),
            &uuid(B),
            &[0xa6],
            b"master",
            &[0xc4, 1, 7, 0xc0],
        ]
        .concat();
        assert_eq!(parse_records(&five).map(|r| r.len()), Ok(1));
    }

    #[test]
    fn names_and_caps_entries() {
        let name = format!("files/{A}/{B}/{A}");
        assert_eq!(parse_file_name(&name), Some((A.into(), B.into(), A.into())));
        assert_eq!(parse_file_name(&format!("{name}/x")), None);
        assert_eq!(parse_file_name(&format!("files/{A}/{B}")), None);
        assert_eq!(parse_file_name("files/a/b/c"), None);
        assert_eq!(entry_cap(MANIFEST), MAX_MANIFEST_BYTES);
        assert_eq!(entry_cap(RECORDS), MAX_RECORDS_BYTES);
        assert_eq!(entry_cap(&name), MAX_FILE_ENTRY_BYTES);
        assert_eq!(entry_cap("notes.txt"), 0);
    }
}
