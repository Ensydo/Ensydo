//! The core's boundary encoding (`crates/docs/core-pattern.md`, "Encoding"): JSON, plus one byte
//! buffer that carries every ciphertext. In the JSON a ciphertext is a marker,
//! `{"$bytes":[offset,length]}`, into that buffer. JSON can't carry bytes well (base64 or an
//! array of numbers costs several times as much), and the bindings hand a byte buffer across as
//! it is.
//!
//! The byte fields opt in with `#[serde(with = "crate::parts::bytes")]`. Outside
//! [`to_parts`] and [`from_parts`] such a field behaves exactly as `serde_bytes`, so MessagePack
//! ([`crate::wire`]) and the fixtures don't change.
//!
//! How: serde can't hand context to one field deep inside derived types (internally tagged enums
//! buffer their content first), so the buffer sits in a thread-local for the length of one call,
//! set and cleared by a guard; a call never leaves it behind, an error included.

use std::cell::RefCell;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

/// What [`to_parts`] or [`from_parts`] failed with.
#[derive(Debug, thiserror::Error)]
pub enum PartsError {
    /// The JSON didn't fit the type, or a marker pointed outside the buffer.
    #[error("bad JSON: {0}")]
    Json(#[from] serde_json::Error),
    /// A call into the encoding from inside another one.
    #[error("nested parts encoding")]
    Nested,
    /// The call's buffer was gone when it ended: its markers would point nowhere.
    #[error("the parts buffer was lost")]
    Lost,
}

enum Buffer {
    /// Bytes written so far ([`to_parts`]).
    Out(Vec<u8>),
    /// The buffer to read from ([`from_parts`]).
    In(Vec<u8>),
}

thread_local! {
    static BUFFER: RefCell<Option<Buffer>> = const { RefCell::new(None) };
}

/// Sets the thread's buffer; clears it when dropped.
struct Guard;

impl Guard {
    fn set(buffer: Buffer) -> Result<Self, PartsError> {
        BUFFER.with(|b| {
            let mut b = b.try_borrow_mut().map_err(|_| PartsError::Nested)?;
            if b.is_some() {
                return Err(PartsError::Nested);
            }
            *b = Some(buffer);
            Ok(Self)
        })
    }

    fn take(self) -> Option<Buffer> {
        BUFFER.with(|b| b.try_borrow_mut().ok()?.take())
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        BUFFER.with(|b| {
            if let Ok(mut b) = b.try_borrow_mut() {
                *b = None;
            }
        });
    }
}

/// `value` as JSON and the bytes its markers point into.
///
/// # Errors
/// When `value` doesn't serialize, or this runs inside another parts call.
pub fn to_parts<T: Serialize + ?Sized>(value: &T) -> Result<(String, Vec<u8>), PartsError> {
    let guard = Guard::set(Buffer::Out(Vec::new()))?;
    let json = serde_json::to_string(value)?;
    let Some(Buffer::Out(bytes)) = guard.take() else {
        return Err(PartsError::Lost);
    };
    Ok((json, bytes))
}

/// Reads a `T` from JSON whose markers point into `bytes`. Every marker is checked against
/// `bytes`.
///
/// # Errors
/// When `json` isn't a `T`, a marker points outside `bytes`, or this runs inside another parts
/// call.
pub fn from_parts<T: DeserializeOwned>(json: &str, bytes: &[u8]) -> Result<T, PartsError> {
    let _guard = Guard::set(Buffer::In(bytes.to_vec()))?;
    Ok(serde_json::from_str(json)?)
}

/// A byte field's marker: `{"$bytes":[offset,length]}`.
#[derive(Serialize, Deserialize)]
struct Marker {
    #[serde(rename = "$bytes")]
    at: (usize, usize),
}

/// The serde hook of a byte field (`#[serde(with = "crate::parts::bytes")]`): a marker inside
/// [`to_parts`]/[`from_parts`], `serde_bytes` everywhere else.
pub mod bytes {
    use serde::de::Error as _;
    use serde::ser::Error as _;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    use super::{BUFFER, Buffer, Marker};

    /// Writes `bytes` into the buffer and a marker into the JSON, or as `serde_bytes` does.
    ///
    /// # Errors
    /// The serializer's.
    pub fn serialize<S: Serializer>(bytes: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
        let at = BUFFER.with(|b| {
            let mut b = b.try_borrow_mut().map_err(S::Error::custom)?;
            Ok(match b.as_mut() {
                Some(Buffer::Out(out)) => {
                    let offset = out.len();
                    out.extend_from_slice(bytes);
                    Some((offset, bytes.len()))
                }
                _ => None,
            })
        })?;
        match at {
            Some(at) => Marker { at }.serialize(serializer),
            None => serde_bytes::serialize(bytes, serializer),
        }
    }

    /// Reads a marker's bytes from the buffer, or as `serde_bytes` does.
    ///
    /// # Errors
    /// The deserializer's, and a marker outside the buffer.
    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<u8>, D::Error> {
        let reading = BUFFER.with(|b| matches!(b.try_borrow().as_deref(), Ok(Some(Buffer::In(_)))));
        if !reading {
            return serde_bytes::deserialize(deserializer);
        }
        let Marker {
            at: (offset, length),
        } = Marker::deserialize(deserializer)?;
        BUFFER.with(|b| {
            let b = b.try_borrow().map_err(D::Error::custom)?;
            let Some(Buffer::In(input)) = b.as_ref() else {
                return Err(D::Error::custom("no parts buffer"));
            };
            offset
                .checked_add(length)
                .and_then(|end| input.get(offset..end))
                .map(<[u8]>::to_vec)
                .ok_or_else(|| {
                    D::Error::custom(format!(
                        "bytes [{offset}, {length}] outside a buffer of {}",
                        input.len()
                    ))
                })
        })
    }
}

#[cfg(test)]
mod tests {
    use serde::{Deserialize, Serialize};

    use super::{PartsError, from_parts, to_parts};
    use crate::protocol::ServerRecord;

    fn record(id: &str, ciphertext: &[u8]) -> ServerRecord {
        ServerRecord {
            space_id: "s1".into(),
            id: id.into(),
            key_id: "s1:1".into(),
            seq: 7,
            ciphertext: ciphertext.to_vec(),
            trashed: None,
        }
    }

    /// Internally tagged, as the core's answers are: serde buffers their content first.
    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    #[serde(tag = "answer", rename_all = "camelCase")]
    enum Tagged {
        Records { records: Vec<Option<ServerRecord>> },
    }

    #[test]
    fn ciphertexts_go_into_the_buffer_and_come_back_through_tagged_enums() {
        let value = Tagged::Records {
            records: vec![Some(record("a", &[1, 2, 3])), None, Some(record("b", &[9]))],
        };
        let (json, bytes) = to_parts(&value).unwrap();
        assert_eq!(bytes, vec![1, 2, 3, 9]);
        assert_eq!(
            json,
            r#"{"answer":"records","records":[{"space_id":"s1","id":"a","key_id":"s1:1","seq":7,"ciphertext":{"$bytes":[0,3]}},null,{"space_id":"s1","id":"b","key_id":"s1:1","seq":7,"ciphertext":{"$bytes":[3,1]}}]}"#
        );
        assert_eq!(from_parts::<Tagged>(&json, &bytes).unwrap(), value);
    }

    #[test]
    fn outside_a_parts_call_the_field_is_serde_bytes() {
        let r = record("a", &[1, 2, 3]);
        let packed = rmp_serde::to_vec_named(&r).unwrap();
        assert!(
            packed.windows(5).any(|w| w == [0xc4, 3, 1, 2, 3]),
            "MessagePack bin"
        );
        assert_eq!(rmp_serde::from_slice::<ServerRecord>(&packed).unwrap(), r);
        let json = serde_json::to_string(&r).unwrap();
        assert!(json.contains(r#""ciphertext":[1,2,3]"#));
        assert_eq!(serde_json::from_str::<ServerRecord>(&json).unwrap(), r);
    }

    #[test]
    fn a_marker_outside_the_buffer_is_an_error_and_the_buffer_is_cleared() {
        let json =
            r#"{"space_id":"s1","id":"a","key_id":"k","seq":1,"ciphertext":{"$bytes":[2,5]}}"#;
        let err = from_parts::<ServerRecord>(json, &[0; 4]).unwrap_err();
        assert!(err.to_string().contains("outside a buffer of 4"), "{err}");
        let far = r#"{"space_id":"s1","id":"a","key_id":"k","seq":1,"ciphertext":{"$bytes":[18446744073709551615,2]}}"#;
        assert!(from_parts::<ServerRecord>(far, &[0; 4]).is_err());
        // Nothing left behind: a plain parse reads serde_bytes again.
        let plain = r#"{"space_id":"s1","id":"a","key_id":"k","seq":1,"ciphertext":[5]}"#;
        assert_eq!(
            serde_json::from_str::<ServerRecord>(plain)
                .unwrap()
                .ciphertext,
            vec![5]
        );
        assert_eq!(
            from_parts::<ServerRecord>(plain, &[])
                .map(|r| r.ciphertext)
                .ok(),
            None
        );
    }

    #[test]
    fn a_parts_call_inside_another_is_refused() {
        struct Nests;
        impl Serialize for Nests {
            fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                match to_parts(&1) {
                    Err(PartsError::Nested) => s.serialize_str("refused"),
                    _ => Err(serde::ser::Error::custom("nested call ran")),
                }
            }
        }
        assert_eq!(to_parts(&Nests).unwrap().0, r#""refused""#);
    }
}
