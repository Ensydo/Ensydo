//! `api-keys.ts`: account API keys (a key logs in as this user, for scripts, and opens all their
//! lists). The keys are the engine's (`SyncEngine` `newApiKey` and `apiKeyName`), the server
//! calls the shell's ([`ApiKeysApi`]); [`add_api_key`] is the flow both apps run (the web through
//! `ensydo-wasm`, Android through the core's `access::AddApiKey`). Tests:
//! `packages/kernel/test/api-keys.test.ts` and the unit tests below.

use zeroize::Zeroizing;

use crate::keys::SealedKey;
use crate::quickadd::text::is_space;
use crate::repo::Result;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `API_KEY_NAME_MAX`: most characters (UTF-16 code units) in a key's name.
pub const API_KEY_NAME_MAX: usize = 100;

/// The name `addApiKey` seals: `name.trim().slice(0, API_KEY_NAME_MAX)`. A character that would
/// be cut in half (a surrogate pair across the limit) is left out, where JS keeps its first half.
#[must_use]
pub fn api_key_name(name: &str) -> String {
    let mut out = String::new();
    let mut len = 0;
    for c in name.trim_matches(is_space).chars() {
        len += c.len_utf16();
        if len > API_KEY_NAME_MAX {
            break;
        }
        out.push(c);
    }
    out
}

/// What the server keeps of a new key (POST /api/api-keys, POST /api/agents/:id/keys): never the
/// key itself.
pub struct KeyRequest<'a> {
    /// Its ID.
    pub id: &'a str,
    /// What proves the key at login.
    pub auth: &'a str,
    /// The master key (or an agent's pairing), sealed with the key's other half.
    pub sealed: &'a SealedKey,
    /// Its name, sealed.
    pub name: &'a SealedKey,
}

/// `ApiKeysApi`: the server call [`add_api_key`] makes (packages/client implements it).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait ApiKeysApi {
    /// `create(key)`: keeps the new key (`too_many_api_keys` past the server's limit).
    ///
    /// # Errors
    /// What the call threw.
    async fn create(&self, key: KeyRequest<'_>) -> Result<()>;
}

/// `addApiKey(engine, api, name)`: makes a key named `name` (trimmed and cut as
/// [`api_key_name`]), gives the server what it keeps, and returns its ID and the key (show it
/// once: it can't be had again).
///
/// # Errors
/// `Locked` while locked; the API's.
pub async fn add_api_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl ApiKeysApi,
    name: &str,
) -> Result<(String, Zeroizing<String>)> {
    let mut key = engine.new_api_key(&api_key_name(name))?;
    let api_key = Zeroizing::new(std::mem::take(&mut key.api_key));
    api.create(KeyRequest {
        id: &key.id,
        auth: &key.auth,
        sealed: &key.sealed,
        name: &key.name,
    })
    .await?;
    Ok((key.id, api_key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_and_cuts_names_as_js() {
        assert_eq!(api_key_name("  backup\u{FEFF}\n"), "backup");
        assert_eq!(api_key_name(&"a".repeat(150)), "a".repeat(100));
        let emoji = format!("{}😀", "a".repeat(99));
        assert_eq!(api_key_name(&emoji), "a".repeat(99));
        assert_eq!(api_key_name("\u{85}x"), "\u{85}x");
    }
}
