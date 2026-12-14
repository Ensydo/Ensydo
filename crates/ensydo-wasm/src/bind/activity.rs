//! `activity.ts`, on `ensydo-kernel`'s `activity`. The view is the JS one (`ViewBuilder`'s):
//! its maps are read where the kernel asks ([`JsView`]).

use ensydo_kernel::activity::{self, ActivityPrefs, ActivityView};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::shell::Received;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::sync::record_in;
use crate::convert::{call, get, json_in, json_out, uint};

/// A JS object as JSON, `None` for anything else.
fn obj_in(v: &JsValue) -> Result<Option<Obj>, JsValue> {
    if !v.is_object() {
        return Ok(None);
    }
    Ok(match json_in(v)? {
        Value::Object(o) => Some(o),
        _ => None,
    })
}

/// `Received[]` from JS.
pub(super) fn received_in(v: &JsValue) -> Result<Vec<Received>, JsValue> {
    js_sys::Array::from(v)
        .iter()
        .map(|r| {
            let seq = get(&r, "seq")?;
            Ok(Received {
                space_id: get(&r, "spaceId")?.as_string().unwrap_or_default(),
                id: get(&r, "id")?.as_string().unwrap_or_default(),
                before: obj_in(&get(&r, "before")?)?,
                after: obj_in(&get(&r, "after")?)?.unwrap_or_default(),
                seq: seq.as_f64().map(uint).transpose()?,
            })
        })
        .collect()
}

/// The JS view's `tasks`, `follows` and `notifyLevels` maps.
struct JsView<'a>(&'a JsValue);

impl JsView<'_> {
    fn lookup(&self, map: &str, key: &str) -> JsValue {
        get(self.0, map)
            .and_then(|m| call(&m, "get", &[&key.into()]))
            .unwrap_or(JsValue::UNDEFINED)
    }
}

impl ActivityView for JsView<'_> {
    fn task(&self, id: &str) -> Option<Obj> {
        obj_in(&self.lookup("tasks", id)).ok().flatten()
    }
    fn follows(&self, task_id: &str) -> Option<bool> {
        self.lookup("follows", task_id).as_bool()
    }
    fn notify_level(&self, list_id: &str) -> Option<String> {
        self.lookup("notifyLevels", list_id).as_string()
    }
}

fn prefs_in(prefs: &JsValue) -> Result<ActivityPrefs, JsValue> {
    Ok(ActivityPrefs::from_json(&json_in(prefs)?))
}

fn hlc_error(e: &ensydo_kernel::hlc::HlcError) -> JsValue {
    js_sys::Error::new(&e.to_string()).into()
}

fn list_out(events: Vec<Value>) -> Result<JsValue, JsValue> {
    json_out(&Value::Array(events))
}

/// `activity.ts` `activityPrefs`
#[wasm_bindgen(js_name = "activity__activityPrefs")]
pub fn activity_prefs(f: &JsValue) -> Result<JsValue, JsValue> {
    json_out(&activity::activity_prefs(obj_in(f)?.as_ref()).to_json())
}

/// `activity.ts` `follows`
#[wasm_bindgen(js_name = "activity__follows")]
pub fn follows(view: &JsValue, task: &JsValue, me: &str) -> Result<bool, JsValue> {
    let task = obj_in(task)?.unwrap_or_default();
    Ok(activity::follows(&JsView(view), &task, me))
}

/// `activity.ts` `activityFrom` (`since` 0 when not given)
#[wasm_bindgen(js_name = "activity__activityFrom")]
pub fn activity_from(
    received: &JsValue,
    view: &JsValue,
    me: &str,
    prefs: &JsValue,
    since: Option<f64>,
) -> Result<JsValue, JsValue> {
    let out = activity::activity_from(
        &received_in(received)?,
        &JsView(view),
        me,
        prefs_in(prefs)?,
        since.unwrap_or(0.0),
    )
    .map_err(|e| hlc_error(&e))?;
    list_out(out)
}

/// `activity.ts` `recentActivity`: `records` may be any iterable.
#[wasm_bindgen(js_name = "activity__recentActivity")]
pub fn recent_activity(
    records: &JsValue,
    view: &JsValue,
    me: &str,
    prefs: &JsValue,
    since: f64,
) -> Result<JsValue, JsValue> {
    let records = js_sys::Array::from(records)
        .iter()
        .map(|r| record_in(&r))
        .collect::<Result<Vec<_>, _>>()?;
    let out = activity::recent_activity(&records, &JsView(view), me, prefs_in(prefs)?, since)
        .map_err(|e| hlc_error(&e))?;
    list_out(out)
}

/// `activity.ts` `isSeen`: `seen` is a `Map` of space IDs to seqs.
#[wasm_bindgen(js_name = "activity__isSeen")]
pub fn is_seen(e: &JsValue, seen: &JsValue) -> Result<bool, JsValue> {
    let space = get(e, "space")?.as_string();
    let seq = get(e, "seq")?.as_f64();
    Ok(activity::is_seen(space.as_deref(), seq, |s| {
        call(seen, "get", &[&s.into()])
            .ok()
            .and_then(|v| v.as_f64())
    }))
}
