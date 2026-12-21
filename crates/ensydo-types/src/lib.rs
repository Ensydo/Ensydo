//! The data Ensydo's apps and server exchange, typed: sync protocol messages (`protocol`), key
//! blobs (`keys`) and the plaintext payloads inside encrypted records (`payload`).
//!
//! Source of truth: the schemas in `packages/kernel/src/data/protocol.ts` and `schema.ts`. Each type
//! names the TS it mirrors. Serializing a parsed value gives the same bytes TS gives after
//! `v.parse` (field order = the valibot schema's, unknown keys dropped, absent optionals left
//! out), or after the server built it (responses: the server's order). The fixtures in
//! `fixtures/` come from TS (`packages/kernel/test/rust-fixtures.test.ts`) and prove it.
//!
//! Parsing checks the shape, HLC timestamps (`isHlc`) and the planning hours (merge.test.ts covers
//! both). The other value checks of the schemas (lengths, regexes, ranges) come with the ports of
//! the code that relies on them.
#![forbid(unsafe_code)]

pub mod js;
pub mod keys;
pub mod parts;
pub mod payload;
pub mod protocol;
pub mod wire;
