use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{Extra, PAYLOAD_SCHEMA};
use crate::js::{Hlc, JsNumber, Num};

/// `LogEntrySchema`: one change in a list's activity history (`history.ts`). A loose object:
/// unknown properties (newer clients) are kept, after the known ones.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LogEntry {
    /// Epoch ms.
    pub at: JsNumber,
    /// The task's ID (the list's, with `on: "list"`).
    pub item: String,
    /// `"list"`: about the list itself.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub on: Option<String>,
    /// What happened: created, completed, set, moved, …
    pub k: String,
    /// The field, for `set`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub f: Option<String>,
    /// The value before, for short values.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present"
    )]
    pub old: Option<Value>,
    /// The value after, for short values.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present"
    )]
    pub new: Option<Value>,
    /// The task's title (the list's name) then.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub title: Option<String>,
    /// For `moved`: the list it came from.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub from: Option<String>,
    /// For `movedOut`: the list it went to.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub to: Option<String>,
    /// What the change came through (`Via`), when not the app.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub via: Option<String>,
    /// Properties from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `LogPayloadSchema`: a chunk of a list's activity history. Written once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LogPayload {
    /// Always [`PAYLOAD_SCHEMA`].
    pub schema: Num<PAYLOAD_SCHEMA>,
    /// The user who made the changes.
    pub by: String,
    /// The changes.
    pub entries: Vec<LogEntry>,
    /// HLC of creation.
    pub t: Hlc,
}
