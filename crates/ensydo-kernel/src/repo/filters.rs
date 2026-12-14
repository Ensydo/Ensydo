//! Port of `packages/core/src/repo/filters.ts`: saved filters, records of the personal space.
//! Tests: `sync/engine.test.ts` on the shim.

use serde_json::json;

use super::Result;
use super::calendars::create_personal;
use crate::merge::Obj;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `createFilter`: adds a saved filter, in the personal space. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn create_filter<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
) -> Result<String> {
    let defaults = json!({ "icon": null, "description": "", "deletedAt": null });
    create_personal(engine, "filter", defaults, values).await
}
