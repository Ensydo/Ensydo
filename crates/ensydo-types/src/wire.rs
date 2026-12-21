//! The body of /sync requests and answers (`packages/kernel/src/shell/wire.ts`): MessagePack, structs as
//! maps with their field names, ciphertexts as bin.

use serde::Serialize;
use serde::de::DeserializeOwned;

/// Why a body didn't encode or decode.
#[derive(Debug, thiserror::Error)]
pub enum WireError {
    /// The value didn't encode.
    #[error("encode: {0}")]
    Encode(#[from] rmp_serde::encode::Error),
    /// The bytes aren't a valid body of this type.
    #[error("decode: {0}")]
    Decode(#[from] rmp_serde::decode::Error),
}

/// `WIRE_TYPE`: the content type of the bodies.
pub const WIRE_TYPE: &str = "application/msgpack";

/// `encodeWire`.
///
/// # Errors
/// When the value doesn't encode (it can't for this crate's types).
pub fn encode_wire<T: Serialize>(value: &T) -> Result<Vec<u8>, WireError> {
    Ok(rmp_serde::to_vec_named(value)?)
}

/// `decodeWire`, as `T`.
///
/// # Errors
/// When the bytes aren't MessagePack of `T`'s shape.
pub fn decode_wire<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, WireError> {
    Ok(rmp_serde::from_slice(bytes)?)
}
