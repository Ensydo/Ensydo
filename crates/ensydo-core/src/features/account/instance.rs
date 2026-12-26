//! What a server says about itself for its privacy note (`GET /api/instance`, the web's
//! `getInstanceInfo` and `PrivacyNote.svelte`; `InstanceInfo` in the TS core's `protocol.ts`):
//! who runs it, its diagnostics, its usage statistics, its emails and its push. Only what the note
//! shows, read leniently: a missing field reads as the note's default when it can't ask.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `InstanceInfo`, the parts the privacy note shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceInfo {
    /// Who runs it (`operator.name`), if they said.
    pub operator_name: Option<String>,
    /// Where to write to them (`operator.email`), if they said.
    pub operator_email: Option<String>,
    /// Diagnostics: `none` (not collected), `off` (only from people who turn it on), `on`.
    pub telemetry: String,
    /// It takes anonymous usage statistics from devices whose person says yes.
    pub usage_stats: bool,
    /// It sends emails (the note's Emails section).
    pub email: bool,
    /// It wakes the Android app through Firebase (else UnifiedPush only).
    pub fcm: bool,
    /// Where search by meaning's model downloads from (`models`), as the server names it: a URL
    /// or a path on the server (`crate::meaning::model::model_base` makes it whole). None: the
    /// server offers no model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub models: Option<String>,
}

/// `/api/instance`'s answer as the note reads it (`info?.x ?? default`).
#[must_use]
pub fn instance_info(json: &Value) -> InstanceInfo {
    let text = |v: Option<&Value>| {
        v.and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let operator = json.get("operator");
    let flag = |k: &str, default: bool| json.get(k).and_then(Value::as_bool).unwrap_or(default);
    let telemetry = json
        .get("telemetry")
        .and_then(Value::as_str)
        .filter(|t| matches!(*t, "none" | "on"))
        .unwrap_or("off");
    InstanceInfo {
        operator_name: text(operator.and_then(|o| o.get("name"))),
        operator_email: text(operator.and_then(|o| o.get("email"))),
        telemetry: telemetry.to_owned(),
        usage_stats: flag("usageStats", false),
        email: flag("email", true),
        fcm: flag("fcm", true),
        models: text(json.get("models")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_what_the_note_shows() {
        let info = instance_info(&json!({
            "operator": { "name": "Ada", "email": "ada@example.org" },
            "telemetry": "on", "usageStats": true, "email": false, "files": true, "fcm": false,
        }));
        assert_eq!(
            info,
            InstanceInfo {
                operator_name: Some("Ada".into()),
                operator_email: Some("ada@example.org".into()),
                telemetry: "on".into(),
                usage_stats: true,
                email: false,
                fcm: false,
                models: None,
            }
        );
        assert_eq!(
            instance_info(&json!({"models": "/api/models"}))
                .models
                .as_deref(),
            Some("/api/models")
        );
    }

    #[test]
    fn missing_fields_read_as_the_notes_defaults() {
        let info = instance_info(&json!({ "operator": { "name": "" }, "telemetry": "odd" }));
        assert_eq!(info.operator_name, None);
        assert_eq!(info.operator_email, None);
        assert_eq!(info.telemetry, "off");
        assert!(!info.usage_stats);
        assert!(info.email);
        assert!(info.fcm);
        let json = serde_json::to_value(instance_info(&json!({"telemetry": "none"}))).unwrap();
        assert_eq!(
            json,
            json!({"operatorName": null, "operatorEmail": null, "telemetry": "none",
                   "usageStats": false, "email": true, "fcm": true})
        );
    }
}
