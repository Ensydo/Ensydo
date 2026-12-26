//! Search by meaning (n232y15P; the native app's rOhEQvBu): the tasks related to what's typed in
//! search, found by an embedding model on the device. The web's `apps/web/src/lib/meaning/`,
//! ported for the native apps (the web keeps its own, in TS):
//!
//! - [`model`]: which model, its files' SHA-256 and sizes (`model.ts`), in one place;
//! - [`rules`]: how related tasks are picked (`rules.ts`);
//! - [`pieces`]: what of a task gets a vector, and the key of those texts (`chunks.ts`);
//! - [`vectors`]: the int8 vectors in blocks, scanning them, picking the related (`vectors.ts`);
//! - [`index`]: the index in memory, its blocks sealed with the device's storage key
//!   (`index-store.ts`, `docs/crypto-details.md`, "Search by meaning's index");
//! - [`page`]: the tasks' texts a page at a time, for the shell's indexing rounds.
//!
//! The model itself runs in the binding (`ensydo-core-uniffi`'s `meaning` module): the core does
//! no IO and links no runtime. The search screen shows the hits the shell passes in its key
//! (`ScreenKey::Search`'s `related`, `screens::search`).

pub mod index;
pub mod model;
pub mod page;
pub mod pieces;
pub mod rules;
pub mod vectors;
