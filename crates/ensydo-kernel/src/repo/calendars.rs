//! Calendar subscriptions, records of the personal space, and what a user does with them: add one
//! by its link, change it, show and hide several. The web app and the core's Events both go
//! through these. Tests: `packages/kernel/test/repo/calendar-acts.test.ts` on the shim.

use serde_json::{Value, json};

use super::write::{fresh, update_fields, update_fields_many};
use super::{Result, fail, field_defaults, fields_of, str_field, truthy, type_of};
use crate::ids::new_id;
use crate::js::cmp_text;
use crate::merge::Obj;
use crate::order::order_between;
use crate::quickadd::text::trim;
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

/// A calendar to add by its link ([`add_calendar`]).
pub struct NewCalendar<'a> {
    /// The link, as it's stored.
    pub url: &'a str,
    /// What it can be called, the first that isn't blank: as typed, the feed's own, the host.
    pub names: &'a [String],
    /// Its colour (a palette name or `hue:…`).
    pub color: &'a str,
    /// Whether browsers may load it through the server.
    pub via_server: bool,
}

/// Adds an external calendar by its link, after the others. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn add_calendar<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    new: &NewCalendar<'_>,
) -> Result<String> {
    let name = new
        .names
        .iter()
        .map(|n| trim(n))
        .find(|n| !n.is_empty())
        .unwrap_or_default();
    // After the last one with an order that can be worked with.
    let order = engine
        .storage
        .by_space(engine.personal_space())
        .await?
        .into_iter()
        .filter_map(|r| {
            let p = r.payload.filter(|p| type_of(p) == "calendar")?;
            let f = fields_of(&p);
            let order = str_field(f, "order").filter(|_| !truthy(f.get("deletedAt")))?;
            order_between(Some(order), None).ok()
        })
        .max_by(|a, b| cmp_text(Some(a.as_str()), Some(b.as_str())));
    let order = match order {
        Some(order) => order,
        None => order_between(None, None).map_err(|e| fail(e.to_string()))?,
    };
    let mut values = Obj::new();
    values.insert("name".into(), json!(name));
    values.insert("color".into(), json!(new.color));
    values.insert("source".into(), json!({ "kind": "ics", "url": new.url }));
    values.insert("viaServer".into(), json!(new.via_server));
    values.insert("order".into(), json!(order));
    create_calendar(engine, &values).await
}

/// `updateCalendar`: changes a calendar; removing one sets `deletedAt`. A name is trimmed, an
/// empty one leaves the calendar's; values it has already are nothing to write. Returns whether
/// there was a calendar and something to set (a calendar gone for good isn't an error).
///
/// # Errors
/// The engine's.
pub async fn update_calendar<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    mut changes: Obj,
) -> Result<bool> {
    let stored = engine.storage.get(id).await?.and_then(|r| r.payload);
    let Some(stored) = stored.filter(|p| type_of(p) == "calendar") else {
        return Ok(false);
    };
    if let Some(name) = str_field(&changes, "name").map(|n| trim(n).to_owned()) {
        if name.is_empty() {
            changes.remove("name");
        } else {
            changes.insert("name".into(), json!(name));
        }
    }
    let defaults = field_defaults("calendar").unwrap_or_default();
    let has = |k: &str| fields_of(&stored).get(k).or_else(|| defaults.get(k));
    changes.retain(|k, v| has(k) != Some(&*v));
    if changes.is_empty() {
        return Ok(false);
    }
    update_fields(engine, "calendar", id, changes).await?;
    Ok(true)
}

/// Shows and hides calendars, all in one write: only those there that switch (Show all leaves the
/// shown ones as they are). Returns those written.
///
/// # Errors
/// The engine's.
pub async fn show_calendars<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    show: &[String],
    hide: &[String],
) -> Result<Vec<String>> {
    let ids: Vec<String> = show.iter().chain(hide).cloned().collect();
    let hidden = show.iter().map(|_| false).chain(hide.iter().map(|_| true));
    let records = engine.storage.get_many(&ids).await?;
    let updates: Vec<(String, Obj)> = ids
        .iter()
        .zip(hidden)
        .zip(records)
        .filter_map(|((id, hidden), record)| {
            let p = record?.payload.filter(|p| type_of(p) == "calendar")?;
            let f = fields_of(&p);
            if truthy(f.get("deletedAt")) || truthy(f.get("hidden")) == hidden {
                return None;
            }
            let mut c = Obj::new();
            c.insert("hidden".into(), json!(hidden));
            Some((id.clone(), c))
        })
        .collect();
    let written = updates.iter().map(|(id, _)| id.clone()).collect();
    if !updates.is_empty() {
        update_fields_many(engine, "calendar", updates).await?;
    }
    Ok(written)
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
