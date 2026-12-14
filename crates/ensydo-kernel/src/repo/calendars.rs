//! Port of `packages/core/src/repo/calendars.ts`: calendar subscriptions, records of the personal
//! space. Tests: `sync/engine.test.ts` on the shim.

use serde_json::{Value, json};

use super::Result;
use super::write::fresh;
use crate::ids::new_id;
use crate::merge::Obj;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `{ ...defaults, ...values }`: a value given replaces its default where it is.
fn over(defaults: Value, values: &Obj) -> Obj {
    let mut all = match defaults {
        Value::Object(o) => o,
        _ => Obj::new(),
    };
    for (k, v) in values {
        all.insert(k.clone(), v.clone());
    }
    all
}

/// Writes a new record of type `kind` with `values` (over `defaults`) to the personal space.
pub(crate) async fn create_personal<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    defaults: Value,
    values: &Obj,
) -> Result<String> {
    let id = new_id(&mut ShellRandom(&engine.shell));
    let t = engine.now();
    let all = over(defaults, values);
    let mut payload = Obj::new();
    payload.insert("type".into(), json!(kind));
    payload.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    payload.extend(fresh(&all, &t, kind));
    let r = RecordRef {
        space_id: engine.personal_space().to_owned(),
        id: id.clone(),
        key_id: "master".into(),
    };
    engine.write(&r, |_| Ok(payload.clone())).await?;
    Ok(id)
}

/// `createCalendar`: adds an external calendar, in the personal space. Returns its
/// ID.
///
/// # Errors
/// The engine's.
pub async fn create_calendar<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
) -> Result<String> {
    let defaults = json!({
        "hidden": false, "inToday": true, "notify": "off", "notifyAllDay": true,
        "viaServer": true, "deletedAt": null,
    });
    create_personal(engine, "calendar", defaults, values).await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::over;

    #[test]
    fn values_replace_defaults_in_place_and_new_ones_follow() {
        let values = json!({ "name": "N", "hidden": true });
        let all = over(
            json!({ "hidden": false, "notify": "off" }),
            values.as_object().unwrap(),
        );
        let keys: Vec<&str> = all.keys().map(String::as_str).collect();
        assert_eq!(keys, ["hidden", "notify", "name"]);
        assert_eq!(all["hidden"], json!(true));
    }
}
