//! Quick add (`packages/core/src/quickadd.ts`), being ported: so far the dates it reads, by a
//! port of the parts of chrono-node 2.10.3 the TS uses ([`chrono`]), with JS's regular
//! expressions (`jsre`) and JS `Date` in the host's time zone (`jsdate`, its offsets from the
//! host through [`Offsets`]).
//!
//! Places in a text are byte offsets inside; what leaves the module is in UTF-16 code units, as
//! TS has them.

pub mod chrono;
mod jsdate;
mod jsre;
mod text;

#[cfg(any(test, feature = "jiff-zone"))]
pub use jsdate::tzdb;
pub use jsdate::{JsDate, Offsets, Zone};
