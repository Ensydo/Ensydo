//! The old meta values that are lists of what waits to be done.

use ensydo_kernel::sync::engine::meta as kept;
use serde_json::Value;

use crate::{Result, failed};

/// Text typed in the old app that no record has yet (the shell's, `Mover.TYPED`).
const TYPED: &str = "typedEdits";

/// The values that are lists: each entry counts by itself, and is noted as taken by itself.
pub(super) const LISTS: [&str; 14] = [
    kept::PURGES,
    kept::SPACE_DELETES,
    kept::FORGETS,
    kept::RESCUED,
    kept::MOVE_BASES,
    kept::MOVES_TO_CHECK,
    kept::MADE_TWICE,
    kept::CUT_MOVES,
    kept::FILES_TO_CHECK,
    kept::BROUGHT,
    kept::PURGE_LOG,
    kept::SPACE_DELETE_LOG,
    kept::SPACES,
    TYPED,
];

/// A list value's entries.
pub(super) fn entries(value: &str) -> Result<Vec<Value>> {
    // (Never the parser's message: it may quote the value.)
    serde_json::from_str(value).map_err(|_| failed("A list value isn't a list"))
}
