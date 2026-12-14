//! `backup.ts` on `ensydo-kernel`: opening a backup's master key. The zip container's reading and
//! writing (`writeBackup`, `readBackup`) is the shell's (the shim's plugin.ts SHELL).

use wasm_bindgen::prelude::*;

use crate::convert::get;

/// `openBackupKey(manifest, recoveryKey)`: the backup's master key, with the recovery key.
#[wasm_bindgen(js_name = "backup__openBackupKey")]
pub fn open_backup_key(manifest: &JsValue, recovery_key: &str) -> Result<js_sys::Promise, JsValue> {
    Ok(super::keys::unwrap_recovery_slot(
        get(manifest, "recovery")?,
        recovery_key,
    ))
}
