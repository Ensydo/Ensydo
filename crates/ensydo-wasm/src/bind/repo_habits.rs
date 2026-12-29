//! `repo/habits.ts` on `ensydo-kernel`'s `repo::habits`.

use ensydo_kernel::repo::{habits, write};
use serde_json::json;
use wasm_bindgen::prelude::*;

use super::repo::{changes_in, obj_in, obj_out, on, opt_strings, run, strings_out};
use super::repo_comments::now_iso;
use super::sync::{SyncEngineJs, records_from_js};
use crate::convert::json_in;

/// `createHabit(engine, values, listId = null)`
#[wasm_bindgen(js_name = "repo_habits__createHabit")]
pub fn create_habit(
    engine: &SyncEngineJs,
    values: &JsValue,
    list_id: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = habits::create_habit(&e, &values, list_id.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateHabit(engine, id, changes, was?)`
#[wasm_bindgen(js_name = "repo_habits__updateHabit")]
pub fn update_habit(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
    was: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    // `splitHabit` drops what's `undefined`, as `obj_in` does.
    let changes = obj_in(changes)?;
    Ok(run(engine, |e| async move {
        match was {
            Some(was) => habits::update_habit_typed(&e, &id, &changes, &was).await,
            None => habits::update_habit(&e, &id, &changes).await,
        }
        .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setCheckin(engine, id, date, change)`
#[wasm_bindgen(js_name = "repo_habits__setCheckin")]
pub fn set_checkin(
    engine: &SyncEngineJs,
    id: String,
    date: String,
    change: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let change = obj_in(change)?;
    Ok(run(engine, |e| async move {
        habits::set_checkin(&e, &id, &date, &change)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setHabitDay(engine, habit, date, change)`
#[wasm_bindgen(js_name = "repo_habits__setHabitDay")]
pub fn set_habit_day(
    engine: &SyncEngineJs,
    habit: &JsValue,
    date: String,
    change: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let habit = obj_in(habit)?;
    let change = obj_in(change)?;
    Ok(run(engine, |e| async move {
        habits::set_habit_day(&e, &habit, &date, &change)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `joinHabit(engine, id, on)`
#[wasm_bindgen(js_name = "repo_habits__joinHabit")]
pub fn join_habit(
    engine: &SyncEngineJs,
    id: String,
    on_: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let joined = json_in(on_)?;
    let now = crate::host::now();
    Ok(run(engine, |e| async move {
        habits::join_habit(&e, &id, joined, now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `foldOldHabits(engine, records?)`
#[wasm_bindgen(js_name = "repo_habits__foldOldHabits")]
pub fn fold_old_habits(
    engine: &SyncEngineJs,
    records: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let records = records_from_js(records)?;
    Ok(run(engine, |e| async move {
        let wrote = habits::fold_old_habits(&e, records.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(wrote.into())
    }))
}

/// `habitOf(engine, id)`
#[wasm_bindgen(js_name = "repo_habits__habitOf")]
pub fn habit_of(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let h = habits::habit_of(&e, &id).await.map_err(on(&e))?;
        // (JSON.parse of the kernel's own JSON.)
        Ok(h.map_or(JsValue::NULL, |h| obj_out(h).unwrap_or(JsValue::NULL)))
    })
}

/// `checkInOnce(engine, id, date)`
#[wasm_bindgen(js_name = "repo_habits__checkInOnce")]
pub fn check_in_once(engine: &SyncEngineJs, id: String, date: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let did = habits::check_in_once(&e, &id, &date)
            .await
            .map_err(on(&e))?;
        Ok(did.into())
    })
}

/// `moveHabit(engine, id, listId, mode = 'together')`
#[wasm_bindgen(js_name = "repo_habits__moveHabit")]
pub fn move_habit(
    engine: &SyncEngineJs,
    id: String,
    list_id: Option<String>,
    mode: Option<String>,
) -> js_sys::Promise {
    let mode = mode.unwrap_or_else(|| "together".into());
    let now = crate::host::now();
    run(engine, |e| async move {
        let copy = habits::move_habit(&e, &id, list_id.as_deref(), &mode, now)
            .await
            .map_err(on(&e))?;
        Ok(copy.into())
    })
}

/// `habitRecordsOf(engine, ids, records?)`
#[wasm_bindgen(js_name = "repo_habits__habitRecordsOf")]
pub fn habit_records_of(
    engine: &SyncEngineJs,
    ids: &JsValue,
    records: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let ids = opt_strings(ids).unwrap_or_default();
    let records = records_from_js(records)?;
    Ok(run(engine, |e| async move {
        let found = habits::habit_records_of(&e, &ids, records.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(strings_out(&found))
    }))
}

/// `createHabitCategory(engine, values)`
#[wasm_bindgen(js_name = "repo_habits__createHabitCategory")]
pub fn create_habit_category(
    engine: &SyncEngineJs,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = habits::create_habit_category(&e, &values)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateHabitCategory(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_habits__updateHabitCategory")]
pub fn update_habit_category(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        write::update_fields(&e, "habitCategory", &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `deleteHabitCategory(engine, id)`
#[wasm_bindgen(js_name = "repo_habits__deleteHabitCategory")]
pub fn delete_habit_category(
    engine: &SyncEngineJs,
    id: String,
) -> Result<js_sys::Promise, JsValue> {
    let now = now_iso()?;
    Ok(run(engine, |e| async move {
        let mut changes = ensydo_kernel::merge::Obj::new();
        changes.insert("deletedAt".into(), json!(now));
        write::update_fields(&e, "habitCategory", &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}
