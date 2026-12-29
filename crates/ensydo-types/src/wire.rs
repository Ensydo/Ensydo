//! The body of /sync requests and answers (`packages/kernel/src/shell/wire.ts`): MessagePack, structs as
//! maps with their field names, ciphertexts as bin.

use serde::de::DeserializeOwned;
use serde::{Deserialize as _, Serialize};

mod tree;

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

/// How deep an answer may nest: the protocol's go five deep, the rest is for unknown fields. It
/// keeps the stack a body takes small (`rmp_serde` alone allows 1024 levels).
const ANSWER_DEPTH: usize = 64;

/// [`decode_wire`] for the core, which reads the server's answers: the same result in far less
/// WASM (`wire/tree.rs`), except that a body nested deeper than 64 levels is an error. The server
/// reads requests with [`decode_wire`]: its size doesn't count, and it needs no copy of a
/// request's shape.
///
/// # Errors
/// When the bytes aren't MessagePack of `T`'s shape.
pub fn decode_answer<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, WireError> {
    let mut body = rmp_serde::Deserializer::from_read_ref(bytes);
    body.set_max_depth(ANSWER_DEPTH);
    let tree = tree::Tree::deserialize(&mut body)?;
    Ok(T::deserialize(tree::From(&tree))?)
}
