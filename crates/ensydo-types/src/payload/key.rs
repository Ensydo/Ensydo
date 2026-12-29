use serde::{Deserialize, Serialize};

use super::PAYLOAD_SCHEMA;
use crate::js::{Hlc, Num, True};

/// `KeyPayloadSchema.from`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyFrom {
    /// A key a profile share brought: opens only that space's profile record.
    Profile,
}

/// `KeyPayloadSchema`: one version of a space's key, in the personal space. Immutable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyPayload {
    /// Always [`PAYLOAD_SCHEMA`].
    pub schema: Num<PAYLOAD_SCHEMA>,
    /// The space it's the key of.
    #[serde(rename = "spaceId")]
    pub space_id: String,
    /// The key's version (from 1).
    pub version: u32,
    /// Base64, 32 bytes.
    pub key: String,
    /// HLC of creation.
    pub t: Hlc,
    /// `"profile"` for a key a profile share brought.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub from: Option<KeyFrom>,
    /// This user's app made it, as a new version of a list's key. Not in what apps before wrote.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub made: Option<True>,
}
