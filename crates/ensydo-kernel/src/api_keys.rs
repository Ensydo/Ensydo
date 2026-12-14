//! `api-keys.ts`: account API keys (a key logs in as this user, for scripts, and opens all their
//! lists). The flows are the engine's and the server's (`SyncEngine` `newApiKey` and
//! `apiKeyName`, the shell's API calls); this holds what the module itself decides. Tests:
//! `packages/core/src/api-keys.test.ts` (on the shim) and the unit tests below.

use crate::quickadd::text::is_space;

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
