//! `repo/settings.ts` on `ensydo-kernel`'s `repo::settings`.

use ensydo_kernel::repo::settings;
use wasm_bindgen::prelude::*;

use super::repo::{changes_in, obj_in, obj_out, on, run};
use super::repo_comments::opt_json;
use super::sync::SyncEngineJs;
use crate::convert::json_out;

/// `updateSettings(engine, changes)`
#[wasm_bindgen(js_name = "repo_settings__updateSettings")]
pub fn update_settings(
    engine: &SyncEngineJs,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        settings::update_settings(&e, &changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `withDefaultReminder(task, changes, minutes)`: `changes` itself when it adds nothing.
#[wasm_bindgen(js_name = "repo_settings__withDefaultReminder")]
pub fn with_default_reminder(
    task: &JsValue,
    changes: &JsValue,
    minutes: &JsValue,
) -> Result<JsValue, JsValue> {
    let task = if task.is_object() {
        Some(obj_in(task)?)
    } else {
        None
    };
    let given = obj_in(changes)?;
    let out = settings::with_default_reminder(task.as_ref(), &given, opt_json(minutes)?.as_ref());
    if out == given {
        return Ok(changes.clone());
    }
    obj_out(out)
}

/// `defaultReminderOf(fields)`
#[wasm_bindgen(js_name = "repo_settings__defaultReminderOf")]
pub fn default_reminder_of(fields: &JsValue) -> Result<JsValue, JsValue> {
    let fields = if fields.is_object() {
        Some(obj_in(fields)?)
    } else {
        None
    };
    json_out(&settings::default_reminder_of(fields.as_ref()))
}

/// `defaultReminder(engine)`
#[wasm_bindgen(js_name = "repo_settings__defaultReminder")]
pub fn default_reminder(engine: &SyncEngineJs) -> js_sys::Promise {
    run(engine, |e| async move {
        let v = settings::default_reminder(&e).await.map_err(on(&e))?;
        json_out(&v).map_err(|thrown| (e.clone(), super::sync::carry(&e, thrown)))
    })
}

/// `ownAvatar(engine)`
#[wasm_bindgen(js_name = "repo_settings__ownAvatar")]
pub fn own_avatar(engine: &SyncEngineJs) -> js_sys::Promise {
    run(engine, |e| async move {
        let v = settings::own_avatar(&e).await.map_err(on(&e))?;
        json_out(&v).map_err(|thrown| (e.clone(), super::sync::carry(&e, thrown)))
    })
}

/// `settingsFields(engine)`: `null` without a settings record.
#[wasm_bindgen(js_name = "repo_settings__settingsFields")]
pub fn settings_fields(engine: &SyncEngineJs) -> js_sys::Promise {
    run(engine, |e| async move {
        let Some(fields) = settings::settings_fields(&e).await.map_err(on(&e))? else {
            return Ok(JsValue::NULL);
        };
        json_out(&serde_json::Value::Object(fields))
            .map_err(|thrown| (e.clone(), super::sync::carry(&e, thrown)))
    })
}
